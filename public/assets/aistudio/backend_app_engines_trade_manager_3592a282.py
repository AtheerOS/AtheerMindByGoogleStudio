import time
from dataclasses import dataclass, field
from typing import Dict, Any, Optional, List
from app.brokers.capital_rest import CapitalComClient
from app.engines.risk_guardrails import RiskGuardrailsEngine


@dataclass
class ManagedPosition:
    """يمثل صفقة نشطة تحت مراقبة عقل أثير"""
    deal_id: str
    epic: str
    direction: str          # "BUY" or "SELL"
    entry_price: float
    stop_loss: float
    take_profit: float
    size: float
    opened_at: float = field(default_factory=time.time)
    is_break_even_set: bool = False
    is_partial_closed: bool = False
    mode: str = "PINGPONG_SCALP"  # "PINGPONG_SCALP" أو "SWING_RUNNER"


class ATHEERTradeManager:
    """
    عقل أثير لإدارة الصفقات الحية (Active Trade Manager).
    يدير التأمين السريع، الإغلاق الزمني، الإغلاق الجزئي، والانقلاب الذري (ذهاب وإياب).
    """

    def __init__(self, broker: CapitalComClient, risk_engine: RiskGuardrailsEngine):
        self.broker = broker
        self.risk_engine = risk_engine
        self.active_positions: Dict[str, ManagedPosition] = {}
        self.daily_pips_collected: float = 0.0  # عداد النقاط اليومي المجمع

    def _calculate_pips(self, epic: str, entry: float, current: float, direction: str) -> float:
        """حساب الربح أو الخسارة بالنقاط (Pips) بدقة حسب تسعير Capital.com"""
        diff = (current - entry) if direction == "BUY" else (entry - current)
        if "OIL" in epic or "USOIL" in epic:
            # في النفط: كل 0.01 دولار (سنت) = 1 Pip
            return round(diff * 100, 1)
        elif "JPY" in epic:
            return round(diff * 100, 1)
        else:
            return round(diff * 10000, 1)

    async def execute_ai_signal(
        self,
        ai_decision: Dict[str, Any],
        account_info: Dict[str, Any],
        market_specs: Dict[str, Any],
        is_news_window: bool = False,
        trade_mode: str = "PINGPONG_SCALP",
    ) -> Dict[str, Any]:
        """استقبال قرار الذكاء الاصطناعي وتمريره على جدار الحماية ثم التنفيذ"""
        is_allowed, reason, approved_size = self.risk_engine.validate_trade_request(
            ai_decision=ai_decision,
            account_info=account_info,
            market_specs=market_specs,
            is_news_window=is_news_window,
        )

        if not is_allowed:
            return {"status": "REJECTED", "reason": reason}

        action = ai_decision["action"]
        epic = market_specs["epic"]
        decimals = market_specs["decimal_places"]
        levels = ai_decision["levels"]

        entry_price = float(levels["entry_price"])
        stop_loss = float(levels["stop_loss"])
        take_profit = float(levels["take_profit"])

        # التحقق مما إذا كان هناك صفقة مفتوحة حالياً على نفس الأصل
        existing_pos = self.active_positions.get(epic)

        # حالة 1: تنفيذ انقلاب فوري (ذهاب وإياب: FLIP_TO_SELL أو FLIP_TO_BUY)
        if action in ("FLIP_TO_SELL", "FLIP_TO_BUY"):
            new_dir = "SELL" if action == "FLIP_TO_SELL" else "BUY"
            old_deal_id = existing_pos.deal_id if existing_pos else None

            if existing_pos:
                current_price = market_specs["bid"] if existing_pos.direction == "BUY" else market_specs["offer"]
                pips_earned = self._calculate_pips(epic, existing_pos.entry_price, current_price, existing_pos.direction)
                self.daily_pips_collected = round(self.daily_pips_collected + pips_earned, 1)
                del self.active_positions[epic]

            res = await self.broker.atomic_flip_position(
                current_deal_id=old_deal_id,
                epic=epic,
                new_direction=new_dir,
                size=approved_size,
                stop_level=stop_loss,
                profit_level=take_profit,
                decimal_places=decimals,
            )

            deal_ref = res.get("dealReference", f"FLIP_{int(time.time())}")
            self.active_positions[epic] = ManagedPosition(
                deal_id=deal_ref,
                epic=epic,
                direction=new_dir,
                entry_price=entry_price,
                stop_loss=stop_loss,
                take_profit=take_profit,
                size=approved_size,
                mode=trade_mode,
            )
            return {"status": "FLIPPED", "direction": new_dir, "size": approved_size, "deal_ref": deal_ref}

        # حالة 2: فتح صفقة جديدة عادية (BUY أو SELL)
        if action in ("BUY", "SELL") and not existing_pos:
            res = await self.broker.open_position(
                epic=epic,
                direction=action,
                size=approved_size,
                stop_level=stop_loss,
                profit_level=take_profit,
                decimal_places=decimals,
            )
            deal_ref = res.get("dealReference", f"OPEN_{int(time.time())}")
            self.active_positions[epic] = ManagedPosition(
                deal_id=deal_ref,
                epic=epic,
                direction=action,
                entry_price=entry_price,
                stop_loss=stop_loss,
                take_profit=take_profit,
                size=approved_size,
                mode=trade_mode,
            )
            return {"status": "OPENED", "direction": action, "size": approved_size, "deal_ref": deal_ref}

        return {"status": "IGNORED", "reason": "توجد صفقة مفتوحة بالفعل في نفس الاتجاه."}

    async def monitor_active_positions(self, live_prices: Dict[str, Dict[str, float]], decimal_places: int = 3):
        """
        مراقبة الصفقات المفتوحة لحظة بلحظة (تعمل مع كل Tick من WebSocket):
        - تأمين نقطة الدخول (Auto Break-Even)
        - الإغلاق الزمني للصفقات المتجمدة (Time-Based Exit)
        - جني الأرباح الجزئي للصفقات الممتدة
        """
        for epic, pos in list(self.active_positions.items()):
            price_data = live_prices.get(epic)
            if not price_data:
                continue

            current_price = price_data["bid"] if pos.direction == "BUY" else price_data["offer"]
            spread = abs(price_data["offer"] - price_data["bid"])
            current_pips = self._calculate_pips(epic, pos.entry_price, current_price, pos.direction)
            elapsed_minutes = (time.time() - pos.opened_at) / 60.0

            # ---------------------------------------------------------
            # القاعدة 1: التأمين السريع لنقطة الدخول (Auto Break-Even)
            # ---------------------------------------------------------
            be_trigger_pips = 10.0 if pos.mode == "PINGPONG_SCALP" else 20.0
            if not pos.is_break_even_set and current_pips >= be_trigger_pips:
                # نقل الوقف لسعر الدخول + السبريد لضمان عدم الخسارة
                new_sl = (
                    pos.entry_price + spread
                    if pos.direction == "BUY"
                    else pos.entry_price - spread
                )
                success = await self.broker.update_position_sl_tp(
                    deal_id=pos.deal_id,
                    stop_level=new_sl,
                    decimal_places=decimal_places,
                )
                if success:
                    pos.stop_loss = new_sl
                    pos.is_break_even_set = True

            # ---------------------------------------------------------
            # القاعدة 2: الإغلاق الزمني في الصفقات السريعة (Time-Based Exit)
            # إذا مرت 20 دقيقة ولم تتحرك الصفقة بوضوح، أغلقها لتحرير السيولة
            # ---------------------------------------------------------
            if pos.mode == "PINGPONG_SCALP" and elapsed_minutes >= 20.0 and abs(current_pips) < 5.0:
                closed = await self.broker.close_position(pos.deal_id)
                if closed:
                    self.daily_pips_collected = round(self.daily_pips_collected + current_pips, 1)
                    del self.active_positions[epic]
                    continue

            # ---------------------------------------------------------
            # القاعدة 3: الوقف المتحرك الهيكلي لحجز الأرباح عند القمم/القيعان
            # ---------------------------------------------------------
            if pos.is_break_even_set and current_pips >= 22.0:
                locked_profit_offset = 0.12 if "OIL" in epic else 0.0012
                trailing_sl = (
                    current_price - locked_profit_offset
                    if pos.direction == "BUY"
                    else current_price + locked_profit_offset
                )
                # تحريك الوقف للأمام فقط (لا يعود للخلف أبداً)
                if (pos.direction == "BUY" and trailing_sl > pos.stop_loss) or (
                    pos.direction == "SELL" and trailing_sl < pos.stop_loss
                ):
                    if await self.broker.update_position_sl_tp(pos.deal_id, trailing_sl, decimal_places=decimal_places):
                        pos.stop_loss = trailing_sl
