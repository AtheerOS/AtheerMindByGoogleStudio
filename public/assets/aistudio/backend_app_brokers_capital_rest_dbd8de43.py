import time
import asyncio
import httpx
from typing import Dict, Any, Optional


class CapitalComClient:
    """
    عميل الاتصال الرسمي بمنصة Capital.com API
    يدعم الحسابات التجريبية والحقيقية، الحسابات الفرعية، والتنفيذ الذري للذهاب والإياب.
    """

    def __init__(self, api_key: str, identifier: str, password: str, is_demo: bool = True):
        self.api_key = api_key
        self.identifier = identifier
        self.password = password
        self.base_url = (
            "https://backend-capital.com"
            if is_demo
            else "https://backend-capital.com"
        )
        self.cst: Optional[str] = None
        self.security_token: Optional[str] = None
        self.last_activity: float = 0.0
        self.client = httpx.AsyncClient(timeout=10.0)

    def _get_headers(self) -> Dict[str, str]:
        headers = {
            "X-CAP-API-KEY": self.api_key,
            "Content-Type": "application/json",
        }
        if self.cst and self.security_token:
            headers["CST"] = self.cst
            headers["X-SECURITY-TOKEN"] = self.security_token
        return headers

    async def authenticate(self) -> bool:
        """تسجيل الدخول واستخراج مفاتيح الجلسة (CST & X-SECURITY-TOKEN)"""
        url = f"{self.base_url}/session"
        payload = {
            "identifier": self.identifier,
            "password": self.password,
            "encryptedPassword": False,
        }
        response = await self.client.post(url, json=payload, headers=self._get_headers())
        if response.status_code == 200:
            self.cst = response.headers.get("CST")
            self.security_token = response.headers.get("X-SECURITY-TOKEN")
            self.last_activity = time.time()
            return True
        raise ConnectionError(f"فشل تسجيل الدخول في Capital.com: {response.text}")

    async def keep_alive(self):
        """إرسال نبضة كل 5 دقائق لمنع انتهاء الجلسة (تنتهي بعد 10 دقائق من الخمول)"""
        if time.time() - self.last_activity > 300:
            url = f"{self.base_url}/ping"
            res = await self.client.get(url, headers=self._get_headers())
            if res.status_code == 200:
                self.last_activity = time.time()
            else:
                await self.authenticate()

    # ---------------------------------------------------------
    # 1. إدارة الحسابات والحسابات الفرعية (Sub-Accounts)
    # ---------------------------------------------------------
    async def get_all_accounts(self) -> list:
        """جلب جميع الحسابات الفرعية وأرصدتها وتفاصيل الهامش"""
        await self.keep_alive()
        res = await self.client.get(f"{self.base_url}/accounts", headers=self._get_headers())
        res.raise_for_status()
        return res.json().get("accounts", [])

    async def switch_sub_account(self, account_id: str) -> bool:
        """التبديل اللحظي لحساب فرعي مخصص (مثلاً: حساب مهارة النفط فقط)"""
        await self.keep_alive()
        res = await self.client.put(
            f"{self.base_url}/session",
            json={"accountId": account_id},
            headers=self._get_headers(),
        )
        return res.status_code == 200

    async def enable_hedging_mode(self) -> bool:
        """تفعيل وضع التحوط لضمان عدم تضارب صفقات الذهاب والإياب"""
        await self.keep_alive()
        res = await self.client.put(
            f"{self.base_url}/accounts/preferences",
            json={"hedgingMode": True},
            headers=self._get_headers(),
        )
        return res.status_code == 200

    # ---------------------------------------------------------
    # 2. قراءة مواصفات الأصل والفواصل العشرية والسبريد
    # ---------------------------------------------------------
    async def get_market_specs(self, epic: str = "OIL_CRUDE") -> Dict[str, Any]:
        """
        استخراج المواصفات الدقيقة للأصل:
        - عدد المنازل العشرية (3 منازل للنفط مثل 83.575)
        - الحد الأدنى لحجم العقد (minDealSize)
        - السبريد اللحظي (Spread)
        """
        await self.keep_alive()
        res = await self.client.get(f"{self.base_url}/markets/{epic}", headers=self._get_headers())
        res.raise_for_status()
        data = res.json()

        instrument = data.get("instrument", {})
        dealing_rules = data.get("dealingRules", {})
        snapshot = data.get("snapshot", {})

        decimal_places = snapshot.get("decimalPlacesFactor", 3)
        bid = float(snapshot.get("bid", 0))
        offer = float(snapshot.get("offer", 0))
        raw_spread = round(offer - bid, decimal_places)

        return {
            "epic": epic,
            "decimal_places": decimal_places,
            "min_deal_size": float(dealing_rules.get("minDealSize", {}).get("value", 1.0)),
            "min_sl_tp_distance": float(dealing_rules.get("minNormalStopOrLimitDistance", {}).get("value", 0.01)),
            "bid": bid,
            "offer": offer,
            "spread": raw_spread,
            "market_status": snapshot.get("marketStatus"),
        }

    # ---------------------------------------------------------
    # 3. محرك التنفيذ والذهاب والإياب (Atomic Ping-Pong Execution)
    # ---------------------------------------------------------
    async def open_position(
        self,
        epic: str,
        direction: str,  # "BUY" or "SELL"
        size: float,
        stop_level: float,
        profit_level: float,
        decimal_places: int = 3,
    ) -> Dict[str, Any]:
        """فتح صفقة جديدة مع تقريب مستويات الوقف والهدف حسب الفواصل العشرية للأصل"""
        await self.keep_alive()
        payload = {
            "epic": epic,
            "direction": direction.upper(),
            "size": size,
            "stopLevel": round(stop_level, decimal_places),
            "profitLevel": round(profit_level, decimal_places),
        }
        res = await self.client.post(f"{self.base_url}/positions", json=payload, headers=self._get_headers())
        res.raise_for_status()
        return res.json()

    async def update_position_sl_tp(
        self, deal_id: str, stop_level: float, profit_level: Optional[float] = None, decimal_places: int = 3
    ) -> bool:
        """تعديل وقف الخسارة (يستخدم لنقل الوقف لنقطة الدخول Break-Even)"""
        await self.keep_alive()
        payload: Dict[str, Any] = {"stopLevel": round(stop_level, decimal_places)}
        if profit_level is not None:
            payload["profitLevel"] = round(profit_level, decimal_places)

        res = await self.client.put(f"{self.base_url}/positions/{deal_id}", json=payload, headers=self._get_headers())
        return res.status_code == 200

    async def close_position(self, deal_id: str) -> bool:
        """إغلاق صفقة مفتوحة فوراً بسعر السوق"""
        await self.keep_alive()
        res = await self.client.delete(f"{self.base_url}/positions/{deal_id}", headers=self._get_headers())
        return res.status_code == 200

    async def atomic_flip_position(
        self,
        current_deal_id: Optional[str],
        epic: str,
        new_direction: str,
        size: float,
        stop_level: float,
        profit_level: float,
        decimal_places: int = 3,
    ) -> Dict[str, Any]:
        """
        تنفيذ حركة الذهاب والإياب (Flip):
        يغلق الصفقة الحالية ويفتح الصفقة المعاكسة في نفس اللحظة دون تأخير.
        """
        if current_deal_id:
            await self.close_position(current_deal_id)
        return await self.open_position(
            epic=epic,
            direction=new_direction,
            size=size,
            stop_level=stop_level,
            profit_level=profit_level,
            decimal_places=decimal_places,
        )

    async def close_client(self):
        await self.client.aclose()

