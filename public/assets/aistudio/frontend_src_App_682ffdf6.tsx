import React, { useState, useEffect, useCallback } from 'react';
import { CandlestickData, Time } from 'lightweight-charts';
import { Settings, FileEdit } from 'lucide-react';

import { CockpitLayout } from './components/CockpitLayout';
import { ChartCanvas } from './components/ChartCanvas';
import { AdminVault } from './pages/AdminVault';
import { SkillEditor } from './components/SkillEditor';

const API_BASE_URL = 'http://localhost:8000/api';

type ActivePage = 'COCKPIT' | 'VAULT';

export function App() {
  // 1. إدارة التنقل بين الشاشات والنوافذ
  const [currentPage, setCurrentPage] = useState<ActivePage>('COCKPIT');
  const [isSkillEditorOpen, setIsSkillEditorOpen] = useState<boolean>(false);

  // 2. حالة النظام والبيانات الحية القادمة من الباك إند
  const [isBotRunning, setIsBotRunning] = useState<boolean>(false);
  const [activeSkill, setActiveSkill] = useState<string>('usoil_pingpong');
  const [targetEpic, setTargetEpic] = useState<string>('OIL_CRUDE');
  const [dailyPips, setDailyPips] = useState<number>(0);
  const [accountBalance, setAccountBalance] = useState<number>(1000.0);
  const [aiReasoning, setAiReasoning] = useState<string>('جاري الاتصال بمحرك أثير...');

  // 3. بيانات الشارت ومحتوى المهارة
  const [candles, setCandles] = useState<CandlestickData[]>([]);
  const [skillContent, setSkillContent] = useState<string>('');
  const [activeTrade, setActiveTrade] = useState<{
    entryPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    direction?: 'BUY' | 'SELL';
  } | null>(null);

  // ---------------------------------------------------------
  // جلب حالة النظام الحية من الباك إند كل 3 ثوانٍ
  // ---------------------------------------------------------
  const fetchSystemStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/status`);
      if (!response.ok) return;
      const data = await response.json();

      setIsBotRunning(data.is_running);
      setActiveSkill(data.active_skill);
      setTargetEpic(data.target_epic);
      setDailyPips(data.daily_pips);
      setAccountBalance(data.account_balance);
      setAiReasoning(data.ai_reasoning);
    } catch {
      // في حال عدم تشغيل الباك إند محلياً بعد، نبقي الواجهة تعمل بسلاسة
      setAiReasoning('في انتظار تشغيل خادم الباك إند (FastAPI على المنفذ 8000)...');
    }
  }, []);

  useEffect(() => {
    fetchSystemStatus();
    const interval = setInterval(fetchSystemStatus, 3000);
    return () => clearInterval(interval);
  }, [fetchSystemStatus]);

  // ---------------------------------------------------------
  // توليد شموع تجريبية أولية للنفط (3 منازل عشرية) لحين وصول البث الحي
  // ---------------------------------------------------------
  useEffect(() => {
    const now = Math.floor(Date.now() / 1000);
    const initialCandles: CandlestickData[] = [];
    let basePrice = 68.500;

    for (let i = 60; i >= 0; i--) {
      const open = Number(basePrice.toFixed(3));
      const change = (Math.random() - 0.48) * 0.08;
      const close = Number((open + change).toFixed(3));
      const high = Number((Math.max(open, close) + Math.random() * 0.03).toFixed(3));
      const low = Number((Math.min(open, close) - Math.random() * 0.03).toFixed(3));

      initialCandles.push({
        time: (now - i * 60) as Time,
        open,
        high,
        low,
        close,
      });
      basePrice = close;
    }
    setCandles(initialCandles);
  }, [targetEpic]);

  // ---------------------------------------------------------
  // أوامر التحكم (تشغيل/إيقاف البوت، تبديل المهارة، حفظ المهارة)
  // ---------------------------------------------------------
  const handleToggleBot = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/bot/toggle`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setIsBotRunning(data.is_running);
      }
    } catch {
      setIsBotRunning(!isBotRunning);
    }
  };

  const handleSkillChange = async (newSkill: string) => {
    setActiveSkill(newSkill);
    try {
      const res = await fetch(`${API_BASE_URL}/skills/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skill_name: newSkill }),
      });
      if (res.ok) {
        const data = await res.json();
        setTargetEpic(data.target_epic);
      }
    } catch {
      setTargetEpic(newSkill === 'usoil_pingpong' ? 'OIL_CRUDE' : 'GOLD');
    }
  };

  const handleOpenSkillEditor = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/skills/${activeSkill}`);
      if (res.ok) {
        const data = await res.json();
        setSkillContent(data.content);
      } else {
        setSkillContent(`# Skill Profile: ${activeSkill}\n\nاكتب تعليمات الاستراتيجية هنا...`);
      }
    } catch {
      setSkillContent(`# Skill Profile: ${activeSkill}\n\n# تعديل قواعد الذهاب والإياب والسبريد...`);
    }
    setIsSkillEditorOpen(true);
  };

  const handleSaveSkill = async (skillName: string, updatedContent: string) => {
    await fetch(`${API_BASE_URL}/skills/${skillName}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: updatedContent }),
    });
    setSkillContent(updatedContent);
  };

  // ---------------------------------------------------------
  // العرض الشرطي للشاشات (خزنة API أو قمرة القيادة)
  // ---------------------------------------------------------
  if (currentPage === 'VAULT') {
    return <AdminVault onBackToCockpit={() => setCurrentPage('COCKPIT')} />;
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      {/* أزرار سريعة عائمة للوصول لخزنة API ومحرر المهارات */}
      <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2" dir="rtl">
        <button
          onClick={handleOpenSkillEditor}
          className="flex items-center gap-1.5 bg-[#1A2234]/90 hover:bg-slate-800 text-emerald-400 border border-slate-700 px-3 py-2 rounded-xl text-xs font-medium shadow-lg backdrop-blur-sm transition"
        >
          <FileEdit className="w-4 h-4" />
          <span>تعديل المهارة (.md)</span>
        </button>

        <button
          onClick={() => setCurrentPage('VAULT')}
          className="flex items-center gap-1.5 bg-[#1A2234]/90 hover:bg-slate-800 text-sky-400 border border-slate-700 px-3 py-2 rounded-xl text-xs font-medium shadow-lg backdrop-blur-sm transition"
        >
          <Settings className="w-4 h-4" />
          <span>خزنة API والحسابات</span>
        </button>
      </div>

      {/* قمرة القيادة الرئيسية وبداخلها محرك الشموع اليابانية */}
      <CockpitLayout
        activeSkill={activeSkill}
        onSkillChange={handleSkillChange}
        isBotRunning={isBotRunning}
        onToggleBot={handleToggleBot}
        dailyPips={dailyPips}
        aiReasoning={aiReasoning}
        accountBalance={accountBalance}
      >
        <ChartCanvas
          candles={candles}
          symbol={targetEpic}
          decimalPlaces={targetEpic === 'OIL_CRUDE' ? 3 : 2}
          activeTrade={activeTrade}
        />
      </CockpitLayout>

      {/* نافذة محرر المهارات الحي */}
      {isSkillEditorOpen && (
        <SkillEditor
          skillName={activeSkill}
          initialContent={skillContent}
          onSaveSkill={handleSaveSkill}
          onClose={() => setIsSkillEditorOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
