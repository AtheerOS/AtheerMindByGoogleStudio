import React, { useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Play,
  Square,
  ShieldCheck,
  Activity,
  Sliders,
  Layers,
  TrendingUp,
} from 'lucide-react';

interface CockpitProps {
  children: React.ReactNode; // مكون الشارت (ChartCanvas)
  activeSkill: string;
  onSkillChange: (skill: string) => void;
  isBotRunning: boolean;
  onToggleBot: () => void;
  dailyPips: number;
  aiReasoning: string;
  accountBalance: number;
}

export const CockpitLayout: React.FC<CockpitProps> = ({
  children,
  activeSkill,
  onSkillChange,
  isBotRunning,
  onToggleBot,
  dailyPips,
  aiReasoning,
  accountBalance,
}) => {
  const [isZenMode, setIsZenMode] = useState<boolean>(false);
  const [isRightPanelOpen, setIsRightPanelOpen] = useState<boolean>(true);

  return (
    <div className="flex flex-col h-screen bg-[#0B0E14] text-slate-100 font-sans select-none overflow-hidden" dir="rtl">
      
      {/* 1. الشريط العلوي (يختفي تلقائياً في وضع Zen Mode) */}
      {!isZenMode && (
        <header className="h-14 border-b border-slate-800 bg-[#111622] px-4 flex items-center justify-between">
          {/* الهوية واختيار المهارة */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
              <span className="font-bold text-lg tracking-wide text-white">
                ATHEER <span className="text-emerald-400 text-xs font-mono">PRO</span>
              </span>
            </div>

            {/* قائمة تبديل المهارات (Plug-and-Play Skills) */}
            <div className="flex items-center gap-2 bg-[#1A2234] px-3 py-1.5 rounded-lg border border-slate-700">
              <Layers className="w-4 h-4 text-emerald-400" />
              <select
                value={activeSkill}
                onChange={(e) => onSkillChange(e.target.value)}
                disabled={isBotRunning}
                className="bg-transparent text-sm text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="usoil_pingpong" className="bg-[#111622]">
                  🛢️ صائد موجات النفط (ذهاب وإياب)
                </option>
                <option value="multi_sniper" className="bg-[#111622]">
                  🎯 القناص المتزن (صفقات قليلة)
                </option>
                <option value="general_smc" className="bg-[#111622]">
                  🛡️ التحليل العام (SMC Standard)
                </option>
              </select>
            </div>
          </div>

          {/* عداد النقاط والرصيد (Pips & Equity Monitor) */}
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1 rounded-md">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span className="text-xs text-slate-400">حصيلة اليوم:</span>
              <span className={`font-mono font-bold text-sm ${dailyPips >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {dailyPips >= 0 ? `+${dailyPips}` : dailyPips} Pips
              </span>
            </div>

            <div className="text-sm font-mono">
              <span className="text-slate-400 ml-1">الرصيد:</span>
              <span className="text-white font-semibold">${accountBalance.toFixed(2)}</span>
            </div>

            {/* أزرار التحكم (تشغيل البوت + Zen Mode) */}
            <div className="flex items-center gap-2">
              <button
                onClick={onToggleBot}
                className={`flex items-center gap-2 px-4 py-1.5 rounded-lg font-medium text-sm transition ${
                  isBotRunning
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold'
                }`}
              >
                {isBotRunning ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isBotRunning ? 'إيقاف البوت' : 'تشغيل أثير'}
              </button>

              <button
                onClick={() => setIsRightPanelOpen(!isRightPanelOpen)}
                title="طي/إظهار لوحة التحليل"
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <Sliders className="w-4 h-4" />
              </button>

              <button
                onClick={() => setIsZenMode(true)}
                title="وضع التركيز الكامل (Zen Mode)"
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* 2. منطقة العمل الرئيسية (الشارت + اللوحة الجانبية القابلة للطي) */}
      <div className="flex flex-1 overflow-hidden relative">
        
        {/* مساحة الرسم البياني (Chart Canvas) */}
        <main className="flex-1 relative bg-[#0B0E14]">
          {children}

          {/* زر عائم للخروج من وضع التركيز Zen Mode */}
          {isZenMode && (
            <button
              onClick={() => setIsZenMode(false)}
              className="absolute top-4 left-4 z-50 flex items-center gap-2 bg-slate-900/90 border border-slate-700 px-3 py-1.5 rounded-lg text-xs text-emerald-400 hover:bg-slate-800 shadow-lg"
            >
              <Minimize2 className="w-4 h-4" />
              إنهاء وضع التركيز
            </button>
          )}
        </main>

        {/* اللوحة الجانبية لعقل أثير وإدارة المخاطر */}
        {!isZenMode && isRightPanelOpen && (
          <aside className="w-80 border-r border-slate-800 bg-[#111622] p-4 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              {/* بطاقة منطق الذكاء الاصطناعي */}
              <div className="bg-[#1A2234] p-3.5 rounded-xl border border-slate-700/70">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold mb-2">
                  <Activity className="w-4 h-4" />
                  <span>قراءة عقل أثير اللحظية</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {aiReasoning || 'في انتظار اكتمال شروط موجة الذهاب أو الإياب على النفط...'}
                </p>
              </div>

              {/* حالة حواجز الحماية (OMS Guardrails) */}
              <div className="bg-[#1A2234] p-3.5 rounded-xl border border-slate-700/70 space-y-2.5">
                <div className="flex items-center gap-2 text-sky-400 text-xs font-bold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>حواجز الحماية النشطة</span>
                </div>
                <div className="flex justify-between text-xs text-slate-400">
                  <span>حجم العقد:</span>
                  <span className="text-slate-200 font-mono">الحد الأدنى (Fixed Min)</span>
                </div>
                <div className="flex justify-between text-xs text-slate-400">
                  <span>فلتر أخبار النفط (EIA):</span>
                  <span className="text-emerald-400">مُفعّل (آمن)</span>
                </div>
                <div className="flex justify-between text-xs text-slate-400">
                  <span>التأمين السريع (Break-Even):</span>
                  <span className="text-emerald-400">عند +10 Pips</span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 text-center pt-4 border-t border-slate-800">
              ATHEER Quantitative Engine • Capital.com Connected
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
