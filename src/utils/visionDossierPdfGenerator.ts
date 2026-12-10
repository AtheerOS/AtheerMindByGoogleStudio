import { jsPDF } from 'jspdf';
import type { WorkstationSnapshot } from '../types/trading.ts';

interface LogoPayload {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
}

interface ColorSwatchRow {
  token: string;
  darkHex: string;
  darkRgb: [number, number, number];
  lightHex: string;
  lightRgb: [number, number, number];
  role: string;
}

const COLOR_TOKENS: ColorSwatchRow[] = [
  {
    token: '--bg-canvas',
    darkHex: '#0B0E14',
    darkRgb: [11, 14, 20],
    lightHex: '#F4F6F9',
    lightRgb: [244, 246, 249],
    role: 'Primary matte viewport backdrop (60% canvas ratio)',
  },
  {
    token: '--bg-surface',
    darkHex: '#131722',
    darkRgb: [19, 23, 34],
    lightHex: '#FFFFFF',
    lightRgb: [255, 255, 255],
    role: 'Workstation cards, sidebar navigation, order tickets',
  },
  {
    token: '--bg-surface-elevated',
    darkHex: '#181D2B',
    darkRgb: [24, 29, 43],
    lightHex: '#F8FAFC',
    lightRgb: [248, 250, 252],
    role: 'Active nav selection, hover rows, modal panels',
  },
  {
    token: '--bg-input',
    darkHex: '#0E121A',
    darkRgb: [14, 18, 26],
    lightHex: '#F1F5F9',
    lightRgb: [241, 245, 249],
    role: 'Recessed numeric fields, formula blocks, code wells',
  },
  {
    token: '--border-subtle',
    darkHex: '#1E2433',
    darkRgb: [30, 36, 51],
    lightHex: '#E2E8F0',
    lightRgb: [226, 232, 240],
    role: 'Single-elevation 1px hairline structural dividers',
  },
  {
    token: '--text-primary',
    darkHex: '#EEF2F7',
    darkRgb: [238, 242, 247],
    lightHex: '#0F172A',
    lightRgb: [15, 23, 42],
    role: 'High-contrast headlines, live price readouts, labels',
  },
  {
    token: '--accent-teal / --positive',
    darkHex: '#00C896',
    darkRgb: [0, 200, 150],
    lightHex: '#0D9488',
    lightRgb: [13, 148, 136],
    role: 'Bullish polarity, BUY actions, compliant risk checks',
  },
  {
    token: '--accent-gold / --demo-blue',
    darkHex: '#3B82F6',
    darkRgb: [59, 130, 246],
    lightHex: '#C89222',
    lightRgb: [200, 146, 34],
    role: 'Primary CTA focus, DEMO environment badge',
  },
  {
    token: '--negative / --live-crimson',
    darkHex: '#FF4976',
    darkRgb: [255, 73, 118],
    lightHex: '#DC2626',
    lightRgb: [220, 38, 38],
    role: 'SELL polarity, Stop-Loss boundaries, LIVE alerts',
  },
  {
    token: '--accent-violet',
    darkHex: '#8B5CF6',
    darkRgb: [139, 92, 246],
    lightHex: '#7C3AED',
    lightRgb: [124, 58, 237],
    role: 'SMC Order Blocks, FVG annotations, AI diagnostics',
  },
  {
    token: '--warning',
    darkHex: '#F59E0B',
    darkRgb: [245, 158, 11],
    lightHex: '#D97706',
    lightRgb: [217, 119, 6],
    role: 'SIGNAL_ONLY status, Co-Pilot sign-off, spread guard',
  },
];

const LANGUAGES_TABLE: Array<[string, string, string]> = [
  [
    'TypeScript 7.0 (ESM)',
    'src/**, server/**, tests/**',
    'Unified strict full-stack core: Express API, OMS, Risk, GL, React UI',
  ],
  [
    'React 19 + TSX',
    'src/views/**, src/components/**',
    '28 modular workstation screens, Drag & Dock & Zen Cockpit',
  ],
  [
    'Tailwind CSS v4 + CSS3',
    'src/index.css',
    'Semantic CSS custom properties, self-hosted WOFF2 & tabular-nums',
  ],
  [
    'Markdown Skill DSL (.md)',
    'server/skills/*.md',
    'Hot-swappable Plug-and-Play strategy profiles & JSON schemas',
  ],
  [
    'PostgreSQL SQL DDL',
    'server/db/schema.sql',
    'ACID relational migration schema with NUMERIC(18,6) & JSONB',
  ],
  [
    'Zod v4 + JSON Schema',
    'server/validation.ts, aiProvider.ts',
    'Runtime REST contract enforcement & Gemini structured output',
  ],
  [
    'Canvas2D + Glyph Atlas',
    'CandlestickChart.tsx, glyphAtlas.ts',
    '60fps hardware-accelerated charts & pre-rasterized ASCII blitting',
  ],
  [
    'Mermaid + SVG + jsPDF',
    'manualDiagrams.ts, pdf generators',
    'Interactive system flowcharts, vector anatomy & PDF publishing',
  ],
];

const ROADMAP_TABLE: Array<[string, string, string]> = [
  [
    'Near-Term',
    'PostgreSQL Double-Entry Persistence',
    'Schema ready in server/db/schema.sql for SERIALIZABLE GL batches & JSONB dossiers',
  ],
  [
    'Mid-Term',
    'Local Apple Silicon LLM Parity',
    'AIProvider contract swaps cloud Gemini & local quantized models seamlessly',
  ],
  [
    'Mid-Term',
    'Multi-Broker Adapter Expansion',
    'ExecutionAdapter decouples Capital.com REST/WS for future FIX/REST brokers',
  ],
  [
    'Long-Term',
    'Walk-Forward Self-Calibration',
    'Out-of-sample stress gates, Monte Carlo bounds & SHA-256 config rollback',
  ],
];

async function fetchBrowserLogo(): Promise<LogoPayload | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const res = await fetch('/assets/aistudio/Atheer_Trading_Pro_Logo_fdd618b1.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Logo read error'));
      reader.readAsDataURL(blob);
    });
    return {
      dataUrl,
      format: dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG',
    };
  } catch {
    return null;
  }
}

export async function buildVisionDossierPdf(options?: {
  snapshot?: WorkstationSnapshot | null;
  logoOverride?: LogoPayload | null;
}): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;

  const logo = options?.logoOverride ?? (await fetchBrowserLogo());
  const snapshot = options?.snapshot ?? null;

  let pageNumber = 1;
  let y = 24;

  const addHeaderFooter = (sectionLabel: string) => {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(margin, 14, pageW - margin, 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text('ATHEER TRADING PRO — VISION, DESIGN SYSTEM, LANGUAGES & UX DOSSIER', margin, 11);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(sectionLabel, pageW - margin, 11, { align: 'right' });

    doc.line(margin, pageH - 13, pageW - margin, pageH - 13);
    doc.setFontSize(7.5);
    doc.text('Document ID: ATP-MASTER-DOSSIER-4.0 · Institutional Blueprint', margin, pageH - 8.5);
    doc.text(`Page ${pageNumber}`, pageW - margin, pageH - 8.5, { align: 'right' });
  };

  const ensureSpace = (neededMm: number, sectionLabel: string) => {
    if (y + neededMm <= pageH - 18) return;
    doc.addPage();
    pageNumber += 1;
    addHeaderFooter(sectionLabel);
    y = 22;
  };

  const drawSectionHeading = (num: string, title: string, subtitle: string, sectionLabel: string) => {
    ensureSpace(20, sectionLabel);
    doc.setFillColor(11, 14, 20);
    doc.roundedRect(margin, y, 8.5, 6.8, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(0, 200, 150);
    doc.text(num, margin + 4.25, y + 4.7, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin + 11.5, y + 5.1);
    y += 9;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(subtitle, contentW);
    doc.text(subLines, margin, y);
    y += subLines.length * 4 + 2;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageW - margin, y);
    y += 4.5;
  };

  const drawBlock = (heading: string, body: string, sectionLabel: string, accent: 'teal' | 'blue' = 'teal') => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    const lines = doc.splitTextToSize(body, contentW - 3);
    const blockH = (heading ? 5.2 : 0) + lines.length * 4.0 + 3.2;
    ensureSpace(blockH, sectionLabel);

    if (heading) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.4);
      if (accent === 'teal') {
        doc.setTextColor(13, 148, 136);
      } else {
        doc.setTextColor(37, 99, 235);
      }
      doc.text(heading, margin, y);
      y += 4.6;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(30, 41, 59);
    doc.text(lines, margin + 1, y);
    y += lines.length * 4.0 + 3.2;
  };

  const drawCallout = (title: string, body: string, sectionLabel: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    const lines = doc.splitTextToSize(body, contentW - 8);
    const boxH = 9.5 + lines.length * 4.0;
    ensureSpace(boxH + 4, sectionLabel);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(59, 130, 246);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.9);
    doc.setTextColor(30, 64, 175);
    doc.text(title, margin + 4, y + 5.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    doc.setTextColor(51, 65, 85);
    doc.text(lines, margin + 4, y + 10);
    y += boxH + 4;
  };

  // ================= PAGE 1: COVER =================
  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageW, 114, 'F');
  doc.setFillColor(0, 200, 150);
  doc.rect(0, 114, pageW, 1.8, 'F');

  if (logo) {
    doc.addImage(logo.dataUrl, logo.format, margin, 18, 22, 22, undefined, 'FAST');
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(0, 200, 150);
  doc.text('INSTITUTIONAL QUANTITATIVE TRADING WORKSTATION · v4.0.0', margin + (logo ? 27 : 0), 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  doc.setTextColor(238, 242, 247);
  doc.text('ATHEER Trading Pro', margin + (logo ? 27 : 0), 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(152, 162, 179);
  doc.text(
    'Master Vision, Strategic Goals, Design System,\nLanguages, Quantitative Architecture & UX Insights Dossier',
    margin,
    54
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(102, 112, 133);
  doc.text(
    `Document ID: ATP-MASTER-DOSSIER-4.0   |   Canonical Edition: en-US   |   Capital.com 7-Asset CFD + Paper Sim`,
    margin,
    102
  );

  y = 126;

  const activeEnv = snapshot?.activeEnvironment ?? 'DEMO';
  const activeAcc = snapshot?.accounts.find((a) => a.environment === activeEnv);
  const activeSkillName =
    snapshot?.skills?.find((s) => s.skillId === snapshot?.skillRuntime?.activeSkillId)?.title ??
    'USOIL Ping-Pong Wave Harvester';
  drawCallout(
    'Platform Identity & Baseline Summary',
    snapshot
      ? `Live Context: ${activeEnv} (${activeAcc?.accountName ?? 'Workstation'}) · Equity: $${(activeAcc?.equity ?? 0).toFixed(2)} · Active Skill: ${activeSkillName} · GL Integrity: ${snapshot.ledgerIntegral !== false ? 'BALANCED (10^8)' : 'REVIEW'}.`
      : 'Full-stack TypeScript 7 + React 19 + Tailwind CSS v4 workstation combining Obsidian Institutional UI ergonomics, pre-rasterized JetBrains Mono Canvas2D charting, Plug-and-Play Markdown skills, LocalAIGatekeeper + Gemini fallback, and 10^8 fixed-point Double-Entry ledger accounting.',
    'Cover'
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Dossier Contents', margin, y);
  y += 6.5;

  const toc = [
    ['1. Vision, Core Problem & Strategic Goals', 'Institutional reliability, AI/Risk separation & pillars'],
    ['2. Design Style & Visual Philosophy', 'Obsidian Institutional Dark & Precision Light 60-30-10 system'],
    ['3. UI Design System: Color Tokens & Typography', 'Exact hex swatches, self-hosted WOFF2 & anti-jitter ch locking'],
    ['4. Canvas2D Glyph Atlas & Component Geometry', '60fps GPU-blitted charts, 1px hairlines & zero-slop discipline'],
    ['5. Languages, Runtime Stack & Architecture', 'TypeScript ESM, Markdown DSL, SQL DDL, Gatekeeper & 10^8 GL'],
    ['6. UX Insights & Trader Workflow Ergonomics', 'Zen Mode, draggable SL/TP, Co-Pilot sign-off, Dossiers & Audio'],
    ['7. Long-Term Aspirations & Engineering Charter', 'PostgreSQL ACID, local Apple Silicon LLMs & multi-broker path'],
  ];

  for (const [left, right] of toc) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(left, margin + 2, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(100, 116, 139);
    doc.text(right, pageW - margin - 2, y, { align: 'right' });
    doc.setDrawColor(241, 245, 249);
    doc.line(margin + 2, y + 1.8, pageW - margin - 2, y + 1.8);
    y += 7;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('ATHEER Trading Pro — Vision, Design System, Languages & UX Dossier · Page 1', pageW / 2, pageH - 8.5, {
    align: 'center',
  });

  // ================= PAGE 2: VISION & GOALS =================
  doc.addPage();
  pageNumber = 2;
  addHeaderFooter('1. Vision & Strategic Goals');
  y = 22;

  drawSectionHeading(
    '1',
    'Executive Vision & Strategic Goals',
    'Delivering institutional-grade quantitative trading infrastructure where probabilistic AI discovers context and deterministic software exclusively enforces math, risk, and ledger integrity.',
    '1. Vision & Strategic Goals'
  );

  drawBlock(
    'Core Mission Statement',
    'ATHEER Trading Pro bridges the divide between opaque retail signal bots and institutional quantitative desks. Operating on Capital.com 7-asset-class CFDs and isolated Paper Simulation, ATHEER unifies explainable market intelligence, 60fps Canvas2D interaction, and exact 10^8 Double-Entry General Ledger auditing in one cohesive workstation.',
    '1. Vision & Strategic Goals'
  );
  drawBlock(
    'Goal 1 — Single Deterministic Risk Firewall (ADR-001)',
    'Every execution origin—manual operator tickets, quantitative strategies, Plug-and-Play Skills, and autonomous ATIE signals—passes through the exact same RiskAndOmsEngine preflight checks: mandatory Stop-Loss validation, 2,000 ms stale-quote lockout for AI agents, margin reserve protection, consecutive-loss cooling windows, and authentic Capital.com dealing rules (minDealSize, sizeIncrement, tickSize, hedgingMode).',
    '1. Vision & Strategic Goals'
  );
  drawBlock(
    'Goal 2 — Cost-Zero Pre-Filtering & Automatic Quant Fallback',
    'The 4-stage LocalAIGatekeeper eliminates wasteful API polling by filtering idle cycles locally using rate-limit cooldowns, spread ceilings, news blackout schedules, and SMC structure readiness before invoking Google Gemini. If cloud quota tightens (429 RESOURCE_EXHAUSTED) or connectivity drops, ATIEDeterministicQuant takes over automatically with zero interruption.',
    '1. Vision & Strategic Goals'
  );
  drawBlock(
    'Goal 3 — Plug-and-Play Markdown Skill Architecture',
    'Trading strategy mandates are decoupled from TypeScript execution code into hot-editable Markdown skill files inside server/skills/: USOIL Ping-Pong Wave Harvester (usoil_pingpong.md with FIXED_MIN_LOT, FLIP reversals & Wednesday EIA blackouts), Multi-Asset Sniper (multi_sniper.md), and General SMC Scanner (general_smc.md).',
    '1. Vision & Strategic Goals'
  );
  drawBlock(
    'Goal 4 — Exact Double-Entry Financial Integrity & Forensic Dossiers',
    'Using GL_SCALE = 100,000,000 (10^8 fixed-point integer precision), every fill, margin lock, swap, spread cost, and settlement enforces SUM(debitScaled) === SUM(creditScaled) across accounts 1010–5030, paired with an immutable TradeDossier capturing entry telemetry and conflict adjudication logs.',
    '1. Vision & Strategic Goals'
  );

  // ================= PAGE 3: DESIGN STYLE & COLOR TOKENS =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('2–3. Design Style & Color System');
  y = 22;

  drawSectionHeading(
    '2',
    'Design Style & Obsidian Institutional Color System',
    'A disciplined 60-30-10 luminance hierarchy with 1px hairline separation, single-elevation matte surfaces, and semantic signal polarity.',
    '2–3. Design Style & Color System'
  );

  drawBlock(
    'Visual Philosophy & Anti-Slop Discipline',
    'Designed for 12+ hour trading sessions without eye fatigue: 60% deep matte obsidian canvas (#0B0E14), 30% recessed and elevated card surfaces (#131722 / #181D2B), and 10% purposeful directional accents. Heavy drop shadows, frosted glass fog, pulsing status dots, and decorative pill clutter are strictly prohibited. Precision Light (:root) provides full daylight contrast parity.',
    '2–3. Design Style & Color System',
    'blue'
  );

  ensureSpace(95, '2–3. Design Style & Color System');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Table 2.1 — Semantic CSS Color Token Specification (src/index.css)', margin, y);
  y += 4;

  const swColW = [42, 30, 30, 80];
  doc.setFillColor(11, 14, 20);
  doc.rect(margin, y, contentW, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(238, 242, 247);
  doc.text('CSS Token', margin + 2, y + 4.4);
  doc.text('Dark Theme', margin + swColW[0] + 2, y + 4.4);
  doc.text('Light Theme', margin + swColW[0] + swColW[1] + 2, y + 4.4);
  doc.text('Functional Role', margin + swColW[0] + swColW[1] + swColW[2] + 2, y + 4.4);
  y += 6.5;

  COLOR_TOKENS.forEach((row, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentW, 6.2, 'FD');

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(15, 23, 42);
    doc.text(row.token, margin + 2, y + 4.2);

    // Dark Swatch
    doc.setFillColor(row.darkRgb[0], row.darkRgb[1], row.darkRgb[2]);
    doc.setDrawColor(148, 163, 184);
    doc.rect(margin + swColW[0] + 2, y + 1.4, 4, 3.4, 'FD');
    doc.setFont('courier', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(row.darkHex, margin + swColW[0] + 7.5, y + 4.2);

    // Light Swatch
    doc.setFillColor(row.lightRgb[0], row.lightRgb[1], row.lightRgb[2]);
    doc.rect(margin + swColW[0] + swColW[1] + 2, y + 1.4, 4, 3.4, 'FD');
    doc.text(row.lightHex, margin + swColW[0] + swColW[1] + 7.5, y + 4.2);

    // Role
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(row.role, margin + swColW[0] + swColW[1] + swColW[2] + 2, y + 4.2);
    y += 6.2;
  });
  y += 5;

  drawSectionHeading(
    '3',
    'Anti-Jitter Typography & GPU Glyph Atlas',
    'Dual self-hosted WOFF2 fonts, OpenType tabular lining numerals, fixed ch-unit locking, and pre-rasterized Canvas2D text blitting.',
    '2–3. Design Style & Color System'
  );
  drawBlock(
    'Self-Hosted Dual-Font Stack (Zero CDN Latency & Zero FOUT)',
    'UI Controls & Headers (--font-sans): "Plus Jakarta Sans" (variable 200-800) with "DM Sans" fallback. Streaming Tickers, Axes & Order Tickets (--font-mono): "JetBrains Mono" (variable 100-800) with "IBM Plex Mono" fallback. All four WOFF2 files preload locally from /public/fonts/ with font-display: block to eliminate menu flickering.',
    '2–3. Design Style & Color System'
  );
  drawBlock(
    'Tabular Numerals, ch-Locking & Canvas2D Glyph Atlas (src/lib/glyphAtlas.ts)',
    'Global CSS applies font-variant-numeric: tabular-nums lining-nums and font-feature-settings: "tnum" 1, "lnum" 1 across all UI controls, coupled with fixed ch-width containers (min-w-[14ch] equity, min-w-[12ch] daily pips, w-[11ch] OHLC) to stop horizontal number jitter. On the chart, glyphAtlas.ts pre-bakes printable ASCII + financial glyphs into HiDPI offscreen sheets blitted via ctx.drawImage() with zero React pointermove re-renders.',
    '2–3. Design Style & Color System',
    'blue'
  );

  // ================= PAGE 4: LANGUAGES & ARCHITECTURE =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('4. Languages & Architecture');
  y = 22;

  drawSectionHeading(
    '4',
    'Languages, Runtime Stack & Quantitative Engines',
    'A cohesive TypeScript ESM core augmented by Markdown Strategy DSLs, PostgreSQL DDL, Zod runtime validation, and GPU Canvas2D graphics.',
    '4. Languages & Architecture'
  );

  ensureSpace(64, '4. Languages & Architecture');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Table 4.1 — Complete Languages & Specifications Matrix', margin, y);
  y += 4;

  const langColW = [42, 48, 92];
  doc.setFillColor(11, 14, 20);
  doc.rect(margin, y, contentW, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(238, 242, 247);
  doc.text('Language / DSL', margin + 2, y + 4.4);
  doc.text('Primary Files', margin + langColW[0] + 2, y + 4.4);
  doc.text('Engineering Purpose', margin + langColW[0] + langColW[1] + 2, y + 4.4);
  y += 6.5;

  LANGUAGES_TABLE.forEach((row, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentW, 6.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(15, 23, 42);
    doc.text(row[0], margin + 2, y + 4.2);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.0);
    doc.setTextColor(13, 148, 136);
    doc.text(row[1], margin + langColW[0] + 2, y + 4.2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(30, 41, 59);
    doc.text(row[2], margin + langColW[0] + langColW[1] + 2, y + 4.2);
    y += 6.2;
  });
  y += 5;

  drawBlock(
    'Backend Engine Pipeline (Express + WebSockets + Vitest Verified)',
    '• CapitalComAdapter (server/capitalAdapter.ts): Dynamic /markets/{epic} discovery (decimalPlacesFactor, minDealSize, sizeIncrement), multi-sub-account switching (PUT /session), hedgingMode safety, and keep-alive pings.\n• SMCMarketDetector (server/smcDetector.ts): Causal (t <= N - 2) FVG, Order Blocks, Swing Pivots, Sweep Rejections, synthCvd, and isTrendExplosion breakout veto.\n• ConflictAdjudicator (server/conflictAdjudicator.ts): 4-stage resolution across SCALP, INTRADAY, and SWING theses with automatic STRICT_CONSENSUS_FLAT override during HIGH_VOL_NEWS_SHOCK or Laser Focus.\n• PositionManager & NewsSentinel: 24/7 Hold EV vs Opportunity Cost evaluation, Auto Break-Even (Entry + Spread), monotonic ATR trailing, quantized partial closes, and Wednesday EIA Crude Oil blackouts.',
    '4. Languages & Architecture'
  );
  drawCallout(
    'Verified Engineering Integrity (13 Suites · 69 Automated Tests)',
    'Vitest suite continuously verifies 10^8 Double-Entry GL balancing invariants, 2,000 ms RiskWarden AI_AGENT stale-quote lockout, 4-stage ConflictAdjudicator policy precedence, causal no-lookahead skill rules, and synthetic CVD accuracy.',
    '4. Languages & Architecture'
  );

  // ================= PAGE 5: UX INSIGHTS & LONG-TERM ASPIRATIONS =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('5–6. UX Insights & Roadmap');
  y = 22;

  drawSectionHeading(
    '5',
    'User Experience (UX) Insights & Workflow Ergonomics',
    'Every interface choice reduces cognitive friction under fast market velocity while preserving transparent human oversight.',
    '5–6. UX Insights & Roadmap'
  );

  drawBlock(
    '1. Direct Chart Manipulation (Draggable SL/TP & 60fps RAF)',
    'Traders drag Stop-Loss and Take-Profit handles directly on CandlestickChart.tsx at 60fps via mutable requestAnimationFrame refs with zero React re-renders, committing step-quantized broker modifications immediately on pointer release.',
    '5–6. UX Insights & Roadmap'
  );
  drawBlock(
    '2. Collapsible Cockpit & Zen Focus Mode',
    'One click collapses the 256px sidebar to a 64px icon rail or toggles full-screen Zen Mode so price action commands maximum viewport width, complemented by Alt+1..3 navigation hotkeys and Cmd+K instant CFD search.',
    '5–6. UX Insights & Roadmap',
    'blue'
  );
  drawBlock(
    '3. Co-Pilot Sign-Off, AI Reasoning & Forensic Black Box Dossiers',
    'Live AI Reasoning cards explain every BUY, SELL, FLIP, or HOLD verdict in concise technical language. Co-Pilot mode stages timed execution proposals for 1-click sign-off, while TradeDossierModal.tsx preserves full entry telemetry, suppressed theses, and GL batch references.',
    '5–6. UX Insights & Roadmap'
  );
  drawBlock(
    '4. QuickCalc Proportional Sizing, Harmonic Audio & Telegram Ops',
    'QuickCalc converts % Equity or fixed USD risk into valid Capital.com minDealSize units in real time. Subtle Web Audio harmonic cues (with 1-click mute) and bidirectional Telegram alerts (/status, /halt, /resume) maintain awareness away from the desk.',
    '5–6. UX Insights & Roadmap',
    'blue'
  );

  drawSectionHeading(
    '6',
    'Long-Term Aspirations & Architectural Roadmap',
    'Evolutionary milestones cleanly enabled by current dependency-inverted interfaces.',
    '5–6. UX Insights & Roadmap'
  );

  ensureSpace(45, '5–6. UX Insights & Roadmap');
  const roadColW = [28, 56, 98];
  doc.setFillColor(11, 14, 20);
  doc.rect(margin, y, contentW, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(238, 242, 247);
  doc.text('Horizon', margin + 2, y + 4.4);
  doc.text('Strategic Aspiration', margin + roadColW[0] + 2, y + 4.4);
  doc.text('Architectural Foundation Already In Place', margin + roadColW[0] + roadColW[1] + 2, y + 4.4);
  y += 6.5;

  ROADMAP_TABLE.forEach((row, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentW, 6.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(13, 148, 136);
    doc.text(row[0], margin + 2, y + 4.2);
    doc.setTextColor(15, 23, 42);
    doc.text(row[1], margin + roadColW[0] + 2, y + 4.2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(row[2], margin + roadColW[0] + roadColW[1] + 2, y + 4.2);
    y += 6.2;
  });

  return doc;
}

export async function downloadVisionDossierPdf(snapshot: WorkstationSnapshot | null): Promise<void> {
  const doc = await buildVisionDossierPdf({ snapshot });
  doc.save('ATHEER-Trading-Pro-Vision-Design-Dossier.pdf');
}
