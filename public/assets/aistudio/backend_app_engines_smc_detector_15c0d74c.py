from abc import ABC, abstractmethod
from dataclasses import dataclass, asdict
from typing import List, Dict, Any, Optional
import pandas as pd


@dataclass
class FairValueGap:
    direction: str  # "BULLISH" or "BEARISH"
    top: float
    bottom: float
    is_mitigated: bool = False


@dataclass
class OrderBlock:
    direction: str  # "BULLISH" or "BEARISH"
    high: float
    low: float
    strength: float


@dataclass
class SwingPivot:
    pivot_type: str  # "HIGH" or "LOW"
    price: float
    index: int


class BaseMarketDetector(ABC):
    """واجهة مجردة (Interface) لتحقيق مبدأ Dependency Inversion"""

    @abstractmethod
    def analyze(self, df: pd.DataFrame, decimal_places: int = 3) -> Dict[str, Any]:
        pass


class SMCMarketDetector(BaseMarketDetector):
    """
    محرك استخراج مفاهيم الأموال الذكية (SMC) ونقاط الانعكاس اللحظية (Ping-Pong Pivots).
    """

    def __init__(self, fvg_min_size: float = 0.015, swing_lookback: int = 3):
        self.fvg_min_size = fvg_min_size
        self.swing_lookback = swing_lookback

    def _detect_fvgs(self, df: pd.DataFrame, decimals: int) -> List[FairValueGap]:
        fvgs: List[FairValueGap] = []
        if len(df) < 3:
            return fvgs

        for i in range(2, len(df)):
            c1, c2, c3 = df.iloc[i - 2], df.iloc[i - 1], df.iloc[i]

            # فجوة صاعدة (Bullish FVG): قاع الشمعة الثالثة أعلى من قمة الشمعة الأولى
            if c3["low"] > c1["high"]:
                gap_size = round(c3["low"] - c1["high"], decimals)
                if gap_size >= self.fvg_min_size:
                    fvgs.append(
                        FairValueGap(
                            direction="BULLISH",
                            top=round(float(c3["low"]), decimals),
                            bottom=round(float(c1["high"]), decimals),
                        )
                    )

            # فجوة هابطة (Bearish FVG): قمة الشمعة الثالثة أقل من قاع الشمعة الأولى
            elif c3["high"] < c1["low"]:
                gap_size = round(c1["low"] - c3["high"], decimals)
                if gap_size >= self.fvg_min_size:
                    fvgs.append(
                        FairValueGap(
                            direction="BEARISH",
                            top=round(float(c1["low"]), decimals),
                            bottom=round(float(c3["high"]), decimals),
                        )
                    )
        return fvgs[-5:]  # إرجاع أحدث 5 فجوات فقط لتقليل استهلاك التوكنز

    def _detect_order_blocks(self, df: pd.DataFrame, decimals: int) -> List[OrderBlock]:
        obs: List[OrderBlock] = []
        if len(df) < 4:
            return obs

        for i in range(1, len(df) - 1):
            prev_c = df.iloc[i]
            curr_c = df.iloc[i + 1]
            body_curr = abs(curr_c["close"] - curr_c["open"])
            body_prev = abs(prev_c["close"] - prev_c["open"])

            # Bullish OB: شمعة هابطة تليها شمعة ابتلاعية صاعدة قوية
            if prev_c["close"] < prev_c["open"] and curr_c["close"] > curr_c["open"]:
                if body_curr > body_prev * 1.5 and curr_c["close"] > prev_c["high"]:
                    obs.append(
                        OrderBlock(
                            direction="BULLISH",
                            high=round(float(prev_c["high"]), decimals),
                            low=round(float(prev_c["low"]), decimals),
                            strength=round(body_curr / max(body_prev, 0.001), 2),
                        )
                    )

            # Bearish OB: شمعة صاعدة تليها شمعة ابتلاعية هابطة قوية
            elif prev_c["close"] > prev_c["open"] and curr_c["close"] < curr_c["open"]:
                if body_curr > body_prev * 1.5 and curr_c["close"] < prev_c["low"]:
                    obs.append(
                        OrderBlock(
                            direction="BEARISH",
                            high=round(float(prev_c["high"]), decimals),
                            low=round(float(prev_c["low"]), decimals),
                            strength=round(body_curr / max(body_prev, 0.001), 2),
                        )
                    )
        return obs[-4:]

    def _detect_pingpong_pivots(self, df: pd.DataFrame, decimals: int) -> Dict[str, Optional[float]]:
        """تحديد آخر قمة وقاع لحظي (Swing High/Low) وقياس زخم الانفجار السعري"""
        if len(df) < self.swing_lookback * 2 + 1:
            return {"last_swing_high": None, "last_swing_low": None, "is_trend_explosion": False}

        recent = df.tail(15)
        swing_high = round(float(recent["high"].max()), decimals)
        swing_low = round(float(recent["low"].min()), decimals)

        # كشف الانفجار السعري (Trend Explosion) لمنع صفقات الإياب العكسية وقت الأخبار
        last_3 = df.tail(3)
        consecutive_bull = all(row["close"] > row["open"] for _, row in last_3.iterrows())
        consecutive_bear = all(row["close"] < row["open"] for _, row in last_3.iterrows())
        total_move = abs(float(last_3.iloc[-1]["close"]) - float(last_3.iloc[0]["open"]))

        is_explosion = (consecutive_bull or consecutive_bear) and total_move > 0.250

        return {
            "last_swing_high": swing_high,
            "last_swing_low": swing_low,
            "is_trend_explosion": is_explosion,
        }

    def analyze(self, df: pd.DataFrame, decimal_places: int = 3) -> Dict[str, Any]:
        """تجميع كافة الإشارات في حزمة JSON مضغوطة جاهزة للعقل الذكي"""
        fvgs = [asdict(f) for f in self._detect_fvgs(df, decimal_places)]
        obs = [asdict(o) for o in self._detect_order_blocks(df, decimal_places)]
        pivots = self._detect_pingpong_pivots(df, decimal_places)

        current_price = round(float(df.iloc[-1]["close"]), decimal_places)
        return {
            "current_price": current_price,
            "fvgs": fvgs,
            "order_blocks": obs,
            "pivots": pivots,
        }
