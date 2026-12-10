import os
import httpx
from typing import Optional


class TelegramNotifier:
    """
    وحدة إرسال التنبيهات اللحظية إلى تطبيق تيليجرام.
    تعمل بشكل غير متزامن (Non-Blocking) لضمان عدم تأخير تنفيذ الصفقات.
    """

    def __init__(self, bot_token: Optional[str] = None, chat_id: Optional[str] = None):
        self.bot_token = bot_token or os.getenv("TELEGRAM_BOT_TOKEN", "")
        self.chat_id = chat_id or os.getenv("TELEGRAM_CHAT_ID", "")
        self.enabled = bool(self.bot_token and self.chat_id)
        self.api_url = f"https://telegram.org{self.bot_token}/sendMessage"

    async def send_message(self, text: str) -> bool:
        """إرسال رسالة نصية منسقة بصيغة HTML إلى حسابك على تيليجرام"""
        if not self.enabled:
            return False

        payload = {
            "chat_id": self.chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }

        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                res = await client.post(self.api_url, json=payload)
                return res.status_code == 200
        except Exception:
            return False

    async def notify_trade_opened(
        self,
        symbol: str,
        direction: str,
        entry_price: float,
        stop_loss: float,
        take_profit: float,
        size: float,
        is_flip: bool = False,
    ):
        """إشعار فتح صفقة جديدة أو تنفيذ حركة ذهاب وإياب (Flip)"""
        emoji = "🔄" if is_flip else ("🟢" if direction == "BUY" else "🔴")
        title = "انقلاب فوري (ذهاب وإياب)" if is_flip else "صفقة جديدة"

        msg = (
            f"{emoji} <b>ATHEER PRO — {title}</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"📊 <b>الأصل:</b> <code>{symbol}</code>\n"
            f"🧭 <b>الاتجاه:</b> <b>{direction}</b>\n"
            f"📦 <b>حجم العقد:</b> <code>{size}</code>\n"
            f"🎯 <b>سعر الدخول:</b> <code>{entry_price}</code>\n"
            f"🛑 <b>وقف الخسارة:</b> <code>{stop_loss}</code>\n"
            f"💰 <b>جني الأرباح:</b> <code>{take_profit}</code>"
        )
        await self.send_message(msg)

    async def notify_break_even(self, symbol: str, new_sl: float, current_pips: float):
        """إشعار تأمين الصفقة ونقل الوقف لنقطة الدخول"""
        msg = (
            f"🛡️ <b>تأمين الصفقة (Break-Even)</b>\n"
            f"الأصل: <code>{symbol}</code> | الربح الحالي: <b>+{current_pips} Pips</b>\n"
            f"تم نقل وقف الخسارة إلى: <code>{new_sl}</code>"
        )
        await self.send_message(msg)

    async def notify_trade_closed(self, symbol: str, pips_earned: float, total_daily_pips: float, reason: str):
        """إشعار إغلاق الصفقة وتحديث عداد النقاط اليومي"""
        status_emoji = "✅" if pips_earned >= 0 else "❌"
        sign = "+" if pips_earned >= 0 else ""
        daily_sign = "+" if total_daily_pips >= 0 else ""

        msg = (
            f"{status_emoji} <b>إغلاق صفقة — {symbol}</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"📈 <b>نتيجة الصفقة:</b> <b>{sign}{pips_earned} Pips</b>\n"
            f"🏆 <b>حصيلة اليوم الإجمالية:</b> <b>{daily_sign}{total_daily_pips} Pips</b>\n"
            f"📝 <b>السبب:</b> {reason}"
        )
        await self.send_message(msg)
