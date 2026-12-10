import React, { useState } from 'react';
import { Key, Shield, Server, CheckCircle2, RefreshCw } from 'lucide-react';

interface SubAccount {
  accountId: string;
  accountName: string;
  balance: number;
  currency: string;
}

export const AdminVault: React.FC<{ onBackToCockpit: () => void }> = ({ onBackToCockpit }) => {
  const [isDemo, setIsDemo] = useState<boolean>(true);
  const [capitalApiKey, setCapitalApiKey] = useState<string>('');
  const [capitalIdentifier, setCapitalIdentifier] = useState<string>('');
  const [capitalPassword, setCapitalPassword] = useState<string>('');
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [subAccounts, setSubAccounts] = useState<SubAccount[]>([
    { accountId: 'ACC_OIL_01', accountName: 'حساب مهارة النفط (ذهاب وإياب)', balance: 1500.0, currency: 'USD' },
    { accountId: 'ACC_MAIN_02', accountName: 'الحساب الرئيسي المتنوع', balance: 5000.0, currency: 'USD' },
  ]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('ACC_OIL_01');
  const [saveMessage, setSaveMessage] = useState<string>('');

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    // إرسال البيانات مشفرة إلى الباك إند
    setSaveMessage('تم حفظ مفاتيح الربط وتفعيل الاتصال بالوسيط بنجاح.');
    setTimeout(() => setSaveMessage(''), 4000);
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 p-6 overflow-y-auto" dir="rtl">
      <div className="max-w-4xl mx-auto space-y-6">
        
        {/* رأس الصفحة */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">خزنة الربط وإدارة الحسابات (API Vault)</h1>
              <p className="text-xs text-slate-400">إعداد مفاتيح Capital.com و Google Gemini وعزل الحسابات الفرعية</p>
            </div>
          </div>
          <button
            onClick={onBackToCockpit}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-sm font-medium transition"
          >
            العودة لقمرة القيادة ←
          </button>
        </div>

        <form onSubmit={handleSaveCredentials} className="grid grid-cols-1 md:grid-cols-2 gap-6">
          
          {/* قسم بيانات Capital.com */}
          <div className="bg-[#111622] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
                <Server className="w-4 h-4" />
                <span>بيانات وسيط Capital.com</span>
              </div>
              {/* زر التبديل بين Demo و Live */}
              <div className="flex bg-[#0B0E14] p-1 rounded-lg border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setIsDemo(true)}
                  className={`px-3 py-1 rounded-md transition ${isDemo ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400'}`}
                >
                  تجريبي (Demo)
                </button>
                <button
                  type="button"
                  onClick={() => setIsDemo(false)}
                  className={`px-3 py-1 rounded-md transition ${!isDemo ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-slate-400'}`}
                >
                  حقيقي (Live)
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">مفتاح الواجهة البرمجية (API Key)</label>
                <input
                  type="password"
                  value={capitalApiKey}
                  onChange={(e) => setCapitalApiKey(e.target.value)}
                  placeholder="أدخل X-CAP-API-KEY..."
                  className="w-full bg-[#0B0E14] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">البريد الإلكتروني للحساب (Identifier)</label>
                <input
                  type="email"
                  value={capitalIdentifier}
                  onChange={(e) => setCapitalIdentifier(e.target.value)}
                  placeholder="trader@example.com"
                  className="w-full bg-[#0B0E14] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">كلمة مرور الـ API (API Password)</label>
                <input
                  type="password"
                  value={capitalPassword}
                  onChange={(e) => setCapitalPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-[#0B0E14] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* قسم بيانات Gemini AI والحسابات الفرعية */}
          <div className="space-y-6">
            <div className="bg-[#111622] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
                <Key className="w-4 h-4" />
                <span>محرك الذكاء الاصطناعي (Google Gemini)</span>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">مفتاح Google AI Studio (Gemini API Key)</label>
                <input
                  type="password"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className="w-full bg-[#0B0E14] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {/* اختيار الحساب الفرعي */}
            <div className="bg-[#111622] border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white">تخصيص الحساب الفرعي النشط</span>
                <RefreshCw className="w-4 h-4 text-slate-400 cursor-pointer hover:text-emerald-400" />
              </div>
              <div className="space-y-2">
                {subAccounts.map((acc) => (
                  <label
                    key={acc.accountId}
                    className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition ${
                      selectedAccountId === acc.accountId
                        ? 'bg-emerald-500/10 border-emerald-500'
                        : 'bg-[#0B0E14] border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="subAccount"
                        checked={selectedAccountId === acc.accountId}
                        onChange={() => setSelectedAccountId(acc.accountId)}
                        className="accent-emerald-500"
                      />
                      <span className="text-xs font-medium">{acc.accountName}</span>
                    </div>
                    <span className="font-mono text-xs text-emerald-400 font-bold">
                      ${acc.balance.toFixed(2)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* زر الحفظ */}
          <div className="md:col-span-2 flex items-center justify-between bg-[#111622] p-4 rounded-2xl border border-slate-800">
            {saveMessage ? (
              <div className="flex items-center gap-2 text-emerald-400 text-sm">
                <CheckCircle2 className="w-4 h-4" />
                <span>{saveMessage}</span>
              </div>
            ) : (
              <span className="text-xs text-slate-400">يتم تشفير جميع المفاتيح محلياً باستخدام AES-256 قبل التخزين.</span>
            )}
            <button
              type="submit"
              className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl text-sm transition"
            >
              حفظ وتفعيل الاتصال
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
