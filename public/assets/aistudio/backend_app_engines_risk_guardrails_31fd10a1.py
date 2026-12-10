import time
from dataclasses import dataclass
from typing import Dict, Any, Optional


@dataclass
class RiskConfig:
    """إعدادات المخاطر القابلة للتخصيص لكل مهارة"""
    lot_mode: str = "FIXED_MIN_LOT"        # "FIXED_MIN_LOT" للنفط ذهاب وإياب | "COMPOUNDING" للفائدة المركبة
    risk_per_trade_pct: float = 1.0        # نسبة المخاطرة في حال تفعيل الفائدة المركبة
    min_margin_level_pct: float = 150.0    # الحد الأدنى الآمن لمستوى الهامش
    max_spread_pips: float = 3.5           # أقصى سبريد مسموح به للدخول (0.035 في النفط)
    max_daily_loss_pct: float = 2.5        # إيقاف التداول لليوم عند بلوغ هذه الخسارة
    max_consecutive_losses: int = 2        # قاعدة الخسارتين المتتاليتين
    cooldown_minutes: int = 60             # مدة التبريد بعد الخسارتين المتتاليتين
    max_daily_trades: int = 50             # مفتوح للسكالبينج (50) أو محدود (6) للقناص المتزن


class RiskGuardrailsEngine:
    """
    محرك جدار الحماية الصارم (Hard-Coded Risk Firewall).
    يعمل بشكل مستقل عن الذكاء الاصطناعي لحماية الحساب من التصفية والإفراط في التداول.
    """

    def __init__(self, config: RiskConfig):
        self.config = config
        self.consecutive_losses: int = 0
        self.cooldown_until: float = 0.0
        self.daily_trades_count: int = 0
        self.daily_start_equity: Optional[float] = None
        self.equity_high_water_mark: float = 0.0

    def reset_daily_counters(self, current_equity: float):
        """إعادة ضبط عدادات اليوم عند بداية جلسة تداول جديدة"""
        self.daily_start_equity = current_equity
        self.daily_trades_count = 0
        self.consecutive_losses = 0
        self.cooldown_until = 0.0
        if current_equity > self.equity_high_water_mark:
            self.equity_high_water_mark = current_equity

    def record_trade_outcome(self, profit_loss: float, current_equity: float):
        """تحديث سجل الأداء بعد إغلاق كل صفقة لتفعيل قواطع الدائرة إذا لزم الأمر"""
        self.daily_trades_count += 1
        if current_equity > self.equity_high_water_mark:
            self.equity_high_water_mark = current_equity

        if profit_loss < 0:
            self.consecutive_losses += 1
            if self.consecutive_losses >= self.config.max_consecutive_losses:
                self.cooldown_until = time.time() + (self.config.cooldown_minutes * 60)
        else:
            self.consecutive_losses = 0  # صفقة رابحة تصفر عداد الخسائر المتتالية

    def calculate_position_size(
        self,
        account_equity: float,
        min_deal_size: float,
        entry_price: float,
        stop_loss: float,
        pip_value_per_unit: float = 1.0,
    ) -> float:
        """
        حساب حجم العقد الدقيق:
        - في أسلوبك للنفط (FIXED_MIN_LOT): يثبت العقد عند الحد الأدنى للوسيط دائماً.
        - في أسلوب الفائدة المركبة (COMPOUNDING): يحسب العقد بناءً على نسبة المخاطرة من الرصيد الحي.
        """
        if self.config.lot_mode == "FIXED_MIN_LOT":
            return min_deal_size

        # حساب الفائدة المركبة الديناميكية (Anti-Martingale)
        risk_amount = account_equity * (self.config.risk_per_trade_pct / 100.0)
        sl_distance = abs(entry_price - stop_loss)
        if sl_distance <= 0:
            return min_deal_size

        calculated_size = risk_amount / (sl_distance * pip_value_per_unit)
        return max(min_deal_size, round(calculated_size, 2))

    def validate_trade_request(
        self,
        ai_decision: Dict[str, Any],
        account_info: Dict[str, Any],
        market_specs: Dict[str, Any],
        is_news_window: bool = False,
    ) -> tuple[bool, str, float]:
        """
        الفحص الأمني الشامل قبل إرسال أي أمر إلى Capital.com.
        يعيد: (مسموح/مرفوض، سبب القرار، حجم العقد المعتمد)
        """
        action = ai_decision.get("action", "HOLD")
        if action == "HOLD":
            return False, "قرار الذكاء الاصطناعي هو الانتظار (HOLD).", 0.0

        # 1. فحص نافذة الأخبار الاقتصادية (مثل مخزونات النفط EIA)
        if is_news_window:
            return False, "تم الحظر: نافذة أخبار اقتصادية عالية التأثير نشطة حالياً.", 0.0

        # 2. فحص فترة التبريد (Cool-Down) بعد الخسارتين المتتاليتين
        if time.time() < self.cooldown_until:
            remaining = int((self.cooldown_until - time.time()) / 60)
            return False, f"تم الحظر: النظام في فترة تبريد لمدة {remaining} دقيقة بعد خسارتين متتاليتين.", 0.0

        # 3. فحص الحد الأقصى للصفقات اليومية
        if self.daily_trades_count >= self.config.max_daily_trades:
            return False, f"تم الحظر: تم الوصول للحد الأقصى للصفقات اليومية ({self.config.max_daily_trades}).", 0.0

        # 4. فحص الخسارة اليومية القصوى (Daily Drawdown Guard)
        equity = float(account_info.get("equity", 0))
        if self.daily_start_equity and self.daily_start_equity > 0:
            daily_loss_pct = ((self.daily_start_equity - equity) / self.daily_start_equity) * 100
            if daily_loss_pct >= self.config.max_daily_loss_pct:
                return False, f"تم الحظر: تجاوز حد الخسارة اليومي ({daily_loss_pct:.2f}%).", 0.0

        # 5. فحص مستوى الهامش لحماية الحساب من التصفية (Margin Closeout)
        used_margin = float(account_info.get("used_margin", 0))
        if used_margin > 0:
            margin_level = (equity / used_margin) * 100
            if margin_level < self.config.min_margin_level_pct:
                return False, f"تم الحظر: مستوى الهامش منخفض جداً ({margin_level:.1f}%).", 0.0

        # 6. فحص السبريد اللحظي (Spread Filter)
        raw_spread = float(market_specs.get("spread", 0))
        # في النفط (3 منازل عشرية)، 0.030 تعادل 3 Pips (3 سنتات)
        spread_in_cents = raw_spread * 100
        if spread_in_cents > self.config.max_spread_pips:
            return False, f"تم الحظر: السبريد مرتفع حالياً ({spread_in_cents:.1f} Pips).", 0.0

        # 7. فحص الانفجار السعري لمنع صفقات الإياب العكسية
        filters = ai_decision.get("filters_status", {})
        if filters.get("is_trend_explosion", False):
            return False, "تم الحظر: رصد انفجار سعري حاد، تم تأمين الحساب ضد الدخول العكسي.", 0.0

        # 8. حساب حجم العقد النهائي المعتمد
        levels = ai_decision.get("levels", {})
        entry_price = float(levels.get("entry_price") or market_specs.get("offer", 0))
        stop_loss = float(levels.get("stop_loss") or 0)
        min_deal_size = float(market_specs.get("min_deal_size", 1.0))

        approved_size = self.calculate_position_size(
            account_equity=equity,
            min_deal_size=min_deal_size,
            entry_price=entry_price,
            stop_loss=stop_loss,
        )

        return True, "تم اجتياز كافة فحوصات الأمان بنجاح.", approved_size
