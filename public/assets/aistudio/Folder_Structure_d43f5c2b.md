ATHEER-Trading-Pro/
├── backend/                          # الخادم والمحرك الكمي (Python 3.11+)
│   ├── app/
│   │   ├── core/                     # الإعدادات الأساسية والأمان
│   │   │   ├── config.py             # قراءة مفاتيح API من ملف البيئة
│   │   │   └── vault.py              # تشفير وفك تشفير مفاتيح Capital.com و Gemini
│   │   ├── brokers/                  # طبقة الاتصال بالوسيط
│   │   │   ├── capital_rest.py       # الاتصال بـ REST API (الحسابات، الفواصل، التنفيذ)
│   │   │   └── capital_ws.py         # البث اللحظي عبر WebSocket للأسعار والشموع
│   │   ├── engines/                  # المحركات التحليلية والتنفيذية
│   │   │   ├── smc_detector.py       # استخراج FVG و Order Blocks وكسر الهيكل
│   │   │   ├── ai_brain_adapter.py   # ربط Google Gemini وتحميل المهارة المختارة
│   │   │   ├── risk_guardrails.py    # جدار حماية الهامش وحساب الحد الأدنى للعقد
│   │   │   └── trade_manager.py      # عقل أثير لإدارة الصفقات (Break-Even & Flip)
│   │   ├── services/                 # الخدمات المساعدة
│   │   │   └── news_sentinel.py      # مراقب الأجندة الاقتصادية وأخبار النفط (EIA)
│   │   ├── skills/                   # مكتبة المهارات القابلة للتبديل (Markdown)
│   │   │   ├── usoil_pingpong.md     # مهارة صيد موجات النفط (ذهاب وإياب)
│   │   │   ├── multi_sniper.md       # مهارة القناص المتزن (صفقات قليلة)
│   │   │   └── general_smc.md        # المهارة العامة الافتراضية
│   │   ├── api/                      # نقاط الاتصال بالواجهة الأمامية (Endpoints)
│   │   │   └── routes.py             # مسارات التحكم بالبوت وتعديل المهارات
│   │   └── main.py                   # نقطة انطلاق السيرفر وحلقة التداول الرئيسية
│   ├── .env.example                  # نموذج متغيرات البيئة (API Keys)
│   └── requirements.txt              # المكتبات المطلوبة (fastapi, httpx, websockets, pandas)
│
├── frontend/                         # قمرة القيادة والواجهة الأمامية (React + TypeScript)
│   ├── src/
│   │   ├── components/
│   │   │   ├── CockpitLayout.tsx     # الهيكل المرن القابل للطي + وضع التركيز Zen Mode
│   │   │   ├── ChartCanvas.tsx       # محرك الشارت وعرض مناطق FVG والصفقات الحية
│   │   │   ├── SkillSelector.tsx     # قائمة اختيار المهارة + محرر ملفات .md
│   │   │   └── AccountSwitcher.tsx   # التبديل بين الحسابات الفرعية وعرض عداد الـ Pips
│   │   ├── pages/
│   │   │   ├── Dashboard.tsx         # الشاشة الرئيسية للتداول الحي
│   │   │   └── AdminVault.tsx        # لوحة الإعدادات وإدخال مفاتيح الربط
│   │   └── App.tsx
│   └── package.json
│
└── docker-compose.yml                # تشغيل المنصة بالكامل (Backend + Frontend + Redis)
