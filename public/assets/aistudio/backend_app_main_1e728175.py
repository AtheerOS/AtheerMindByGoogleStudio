import asyncio
import os
from contextlib import asynccontextmanager
from typing import Dict, Any, Optional
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.brokers.capital_rest import CapitalComClient
from app.engines.smc_detector import SMCMarketDetector
from app.engines.ai_brain_adapter import SkillRepository, GeminiBrainAdapter
from app.engines.risk_guardrails import RiskConfig, RiskGuardrailsEngine
from app.engines.trade_manager import ATHEERTradeManager


# =========================================================
# 1. حالة النظام المشتركة (Global Orchestrator State)
# =========================================================
class ATHEEROrchestrator:
    """المنسق المركزي الذي يربط الوسيط، محرك التحليل، الذكاء الاصطناعي، ومدير الصفقات"""

    def __init__(self):
        self.is_running: bool = False
        self.active_skill: str = "usoil_pingpong"
        self.target_epic: str = "OIL_CRUDE"
        self.last_ai_reasoning: str = "النظام جاهز وفي انتظار أمر التشغيل..."
        self.bg_task: Optional[asyncio.Task] = None

        # تهيئة المكونات الأساسية (Dependency Injection)
        self.broker = CapitalComClient(
            api_key=os.getenv("CAPITAL_API_KEY", ""),
            identifier=os.getenv("CAPITAL_IDENTIFIER", ""),
            password=os.getenv("CAPITAL_PASSWORD", ""),
            is_demo=os.getenv("CAPITAL_IS_DEMO", "true").lower() == "true",
        )
        self.skill_repo = SkillRepository(skills_dir="app/skills")
        self.detector = SMCMarketDetector(fvg_min_size=0.015, swing_lookback=3)
        self.ai_brain = GeminiBrainAdapter(
            api_key=os.getenv("GEMINI_API_KEY", ""),
            skill_repo=self.skill_repo,
            model_name="gemini-2.5-flash",
        )
        self.risk_engine = RiskGuardrailsEngine(
            config=RiskConfig(
                lot_mode="FIXED_MIN_LOT",
                max_spread_pips=3.5,
                max_daily_trades=50,
            )
        )
        self.trade_manager = ATHEERTradeManager(
            broker=self.broker,
            risk_engine=self.risk_engine,
        )

    async def initialize(self):
        """تسجيل الدخول وتفعيل وضع التحوط للذهاب والإياب"""
        if os.getenv("CAPITAL_API_KEY"):
            await self.broker.authenticate()
            await self.broker.enable_hedging_mode()
            accounts = await self.broker.get_all_accounts()
            if accounts:
                equity = float(accounts[0].get("balance", {}).get("balance", 0))
                self.risk_engine.reset_daily_counters(equity)

    async def _fetch_candles_df(self, epic: str, resolution: str = "MINUTE", limit: int = 50) -> pd.DataFrame:
        """سحب أحدث الشموع من Capital.com وتحويلها إلى DataFrame"""
        await self.broker.keep_alive()
        url = f"{self.broker.base_url}/prices/{epic}?resolution={resolution}&max={limit}"
        res = await self.broker.client.get(url, headers=self.broker._get_headers())
        res.raise_for_status()
        prices = res.json().get("prices", [])

        rows = []
        for p in prices:
            rows.append({
                "timestamp": p["snapshotTime"],
                "open": float(p["openPrice"]["bid"]),
                "high": float(p["highPrice"]["bid"]),
                "low": float(p["lowPrice"]["bid"]),
                "close": float(p["closePrice"]["bid"]),
            })
        return pd.DataFrame(rows)

    async def trading_loop(self):
        """الحلقة الرئيسية للتداول الحي وإدارة الصفقات"""
        while self.is_running:
            try:
                # 1. قراءة مواصفات الأصل اللحظية (الفواصل العشرية + السبريد + الحد الأدنى للعقد)
                market_specs = await self.broker.get_market_specs(self.target_epic)
                decimals = market_specs["decimal_places"]

                # 2. مراقبة الصفقات المفتوحة حالياً (تأمين نقطة الدخول Break-Even أو الإغلاق الزمني)
                live_prices = {
                    self.target_epic: {
                        "bid": market_specs["bid"],
                        "offer": market_specs["offer"],
                    }
                }
                await self.trade_manager.monitor_active_positions(live_prices, decimal_places=decimals)

                # 3. سحب الشموع وتحليل هيكل السوق (SMC & Ping-Pong Pivots)
                df = await self._fetch_candles_df(self.target_epic, resolution="MINUTE", limit=50)
                if len(df) >= 15:
                    smc_signals = self.detector.analyze(df, decimal_places=decimals)

                    # 4. جلب بيانات الحساب الحالية
                    accounts = await self.broker.get_all_accounts()
                    active_acc = next((a for a in accounts if a.get("preferred")), accounts[0])
                    balance_info = active_acc.get("balance", {})
                    account_info = {
                        "equity": float(balance_info.get("balance", 0)) + float(balance_info.get("profitLoss", 0)),
                        "used_margin": float(balance_info.get("deposit", 0)),
                    }

                    # 5. تجميع السياق المضغوط وإرساله لعقل أثير (Gemini AI)
                    market_context = {
                        "skill_id": self.active_skill,
                        "market_specs": market_specs,
                        "smc_signals": smc_signals,
                        "account_state": account_info,
                        "has_open_position": self.target_epic in self.trade_manager.active_positions,
                    }

                    ai_decision = await self.ai_brain.evaluate_market(
                        skill_name=self.active_skill,
                        market_context=market_context,
                    )
                    self.last_ai_reasoning = ai_decision.get("reasoning_ar", "تم تحليل السوق.")

                    # 6. تمرير القرار على جدار الحماية ثم التنفيذ (شراء / بيع / انقلاب ذهاب وإياب)
                    if ai_decision.get("action") != "HOLD":
                        trade_mode = "PINGPONG_SCALP" if self.active_skill == "usoil_pingpong" else "SWING_RUNNER"
                        await self.trade_manager.execute_ai_signal(
                            ai_decision=ai_decision,
                            account_info=account_info,
                            market_specs=market_specs,
                            is_news_window=False,
                            trade_mode=trade_mode,
                        )

            except Exception as e:
                self.last_ai_reasoning = f"تنبيه تقني (إعادة محاولة تلقائية): {str(e)}"

            # فاصل زمني 5 ثوانٍ بين كل دورة فحص (مثالي للسكالبينج وحماية حدود الـ API)
            await asyncio.sleep(5)


orchestrator = ATHEEROrchestrator()


# =========================================================
# 2. دورة حياة التطبيق (FastAPI Lifespan)
# =========================================================
@asynccontextmanager
async def lifespan(app: FastAPI):
    await orchestrator.initialize()
    yield
    orchestrator.is_running = False
    await orchestrator.broker.close_client()


app = FastAPI(title="ATHEER Trading Pro Engine", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# =========================================================
# 3. واجهات التحكم للواجهة الأمامية (API Endpoints)
# =========================================================
class SkillUpdatePayload(BaseModel):
    skill_name: str
    target_epic: Optional[str] = None


class SubAccountPayload(BaseModel):
    account_id: str


@app.get("/api/status")
async def get_system_status():
    """تغذية واجهة CockpitLayout بالبيانات الحية (عداد النقاط، الرصيد، ومنطق الذكاء الاصطناعي)"""
    accounts = await orchestrator.broker.get_all_accounts()
    active_acc = next((a for a in accounts if a.get("preferred")), accounts[0]) if accounts else {}
    balance = float(active_acc.get("balance", {}).get("balance", 0))

    return {
        "is_running": orchestrator.is_running,
        "active_skill": orchestrator.active_skill,
        "target_epic": orchestrator.target_epic,
        "daily_pips": orchestrator.trade_manager.daily_pips_collected,
        "account_balance": balance,
        "ai_reasoning": orchestrator.last_ai_reasoning,
        "open_positions_count": len(orchestrator.trade_manager.active_positions),
    }


@app.post("/api/bot/toggle")
async def toggle_bot():
    """تشغيل أو إيقاف حلقة التداول الآلي"""
    if orchestrator.is_running:
        orchestrator.is_running = False
        return {"status": "STOPPED", "is_running": False}
    else:
        orchestrator.is_running = True
        orchestrator.bg_task = asyncio.create_task(orchestrator.trading_loop())
        return {"status": "STARTED", "is_running": True}


@app.post("/api/skills/select")
async def select_skill(payload: SkillUpdatePayload):
    """تبديل المهارة (مثلاً: من صائد موجات النفط إلى القناص المتزن)"""
    if orchestrator.is_running:
        raise HTTPException(status_code=400, detail="يرجى إيقاف البوت أولاً قبل تغيير المهارة.")

    available = orchestrator.skill_repo.list_available_skills()
    if payload.skill_name not in available:
        raise HTTPException(status_code=404, detail="ملف المهارة المطلوب غير موجود.")

    orchestrator.active_skill = payload.skill_name

    # ضبط إعدادات المخاطر والأصل تلقائياً حسب المهارة المختارة
    if payload.skill_name == "usoil_pingpong":
        orchestrator.target_epic = "OIL_CRUDE"
        orchestrator.risk_engine.config.lot_mode = "FIXED_MIN_LOT"
        orchestrator.risk_engine.config.max_daily_trades = 50
    else:
        orchestrator.target_epic = payload.target_epic or "GOLD"
        orchestrator.risk_engine.config.lot_mode = "COMPOUNDING"
        orchestrator.risk_engine.config.max_daily_trades = 6

    return {
