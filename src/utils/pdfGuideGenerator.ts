import { jsPDF } from 'jspdf';
import mermaid from 'mermaid';
import architectureHeroUrl from '../assets/images/atheer_architecture_hero_1796633454351.jpg';
import candlestickBattleUrl from '../assets/images/candlestick_battle_diagram_1796633452765.jpg';
import activeEvCurveUrl from '../assets/images/active_ev_curve_diagram_1796633452226.jpg';
import type { WorkstationSnapshot } from '../types/trading.ts';
import { MANUAL_MERMAID_DIAGRAMS } from './manualDiagrams.ts';

interface RasterImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

const ASSET_SPECS_TABLE: Array<[string, string, string, string, string, string]> = [
  ['CURRENCY (FX)', '1.5x ATR', '50%', '0.35', '+0.90R', '0.25R'],
  ['COMMODITY', '1.8x ATR', '50%', '0.30', '+0.90R', '0.25R'],
  ['CRYPTO', '2.2x ATR', '40%', '0.25', '+1.00R', '0.30R'],
  ['INDEX', '1.6x ATR', '50%', '0.30', '+0.90R', '0.25R'],
  ['INTEREST_RATE', '1.4x ATR', '50%', '0.30', '+0.85R', '0.22R'],
  ['EQUITY', '1.7x ATR', '50%', '0.25', '+0.90R', '0.25R'],
  ['ETF', '1.6x ATR', '50%', '0.28', '+0.90R', '0.25R'],
  ['BOND', '1.3x ATR', '50%', '0.30', '+0.85R', '0.22R'],
];

async function loadImageAsset(url: string): Promise<RasterImage | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('FileReader error'));
      reader.readAsDataURL(blob);
    });
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || 1280, height: img.naturalHeight || 720 });
      img.onerror = () => resolve({ width: 1280, height: 720 });
      img.src = dataUrl;
    });
    const format: 'PNG' | 'JPEG' = dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    return { dataUrl, format, width: dims.width, height: dims.height };
  } catch {
    return null;
  }
}

async function svgStringToPng(svgText: string, targetWidth = 1360): Promise<RasterImage | null> {
  try {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(svgText, 'image/svg+xml');
    const svgEl = parsed.documentElement;
    if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg') return null;

    let vbWidth = 960;
    let vbHeight = 520;
    const viewBox = svgEl.getAttribute('viewBox');
    if (viewBox) {
      const parts = viewBox.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0 && Number.isFinite(parts[3]) && parts[3] > 0) {
        vbWidth = parts[2];
        vbHeight = parts[3];
      }
    } else {
      const wAttr = parseFloat(svgEl.getAttribute('width') || '');
      const hAttr = parseFloat(svgEl.getAttribute('height') || '');
      if (Number.isFinite(wAttr) && wAttr > 0) vbWidth = wAttr;
      if (Number.isFinite(hAttr) && hAttr > 0) vbHeight = hAttr;
    }

    const scale = Math.min(2.2, Math.max(1.2, targetWidth / Math.max(vbWidth, 1)));
    const canvasW = Math.round(vbWidth * scale);
    const canvasH = Math.round(vbHeight * scale);

    svgEl.setAttribute('width', String(canvasW));
    svgEl.setAttribute('height', String(canvasH));
    if (!svgEl.getAttribute('xmlns')) {
      svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }

    const serialized = new XMLSerializer().serializeToString(svgEl);
    const dataSvgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;

    const pngUrl = await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvasW;
          canvas.height = canvasH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvasW, canvasH);
          ctx.drawImage(img, 0, 0, canvasW, canvasH);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = dataSvgUrl;
    });

    if (!pngUrl) return null;
    return { dataUrl: pngUrl, format: 'PNG', width: canvasW, height: canvasH };
  } catch {
    return null;
  }
}

async function renderMermaidForPdf(chartCode: string, key: string): Promise<RasterImage | null> {
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      flowchart: { htmlLabels: false, curve: 'basis' },
      themeVariables: {
        background: '#ffffff',
        primaryColor: '#f8fafc',
        primaryTextColor: '#0f172a',
        primaryBorderColor: '#94a3b8',
        lineColor: '#0d9488',
        secondaryColor: '#f1f5f9',
        tertiaryColor: '#fefce8',
        noteBkgColor: '#fef9c3',
        noteTextColor: '#0f172a',
        actorBkg: '#f8fafc',
        actorBorder: '#0f172a',
        actorTextColor: '#0f172a',
        signalColor: '#0f172a',
        signalTextColor: '#0f172a',
        fontFamily: 'Helvetica, Arial, sans-serif',
        fontSize: '13px',
      },
    });
    const renderId = `pdf-mmd-${key}-${Date.now()}`;
    const { svg } = await mermaid.render(renderId, chartCode);
    return await svgStringToPng(svg, 1400);
  } catch {
    return null;
  }
}

function buildCandlestickVectorSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 270">
    <rect width="920" height="270" fill="#f8fafc" rx="10"/>
    <text x="24" y="28" font-family="Helvetica, Arial, sans-serif" font-size="14" font-weight="bold" fill="#0f172a">Causal Candlestick Buyer-Seller Battle Anatomy (Zero Future-Bar Leakage)</text>

    <!-- Left candle: Buyer Absorption / Bull Sweep -->
    <rect x="24" y="46" width="424" height="202" rx="8" fill="#ffffff" stroke="#cbd5e1"/>
    <text x="40" y="70" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="bold" fill="#047857">BUYER_ABSORPTION (BULL_SWEEP_REJECT)</text>
    <line x1="60" y1="196" x2="220" y2="196" stroke="#94a3b8" stroke-dasharray="4 4"/>
    <text x="60" y="212" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#64748b">Prior 12-bar Swing Low Swept</text>
    <line x1="140" y1="86" x2="140" y2="226" stroke="#059669" stroke-width="3"/>
    <rect x="122" y="96" width="36" height="44" fill="#10b981" stroke="#047857" stroke-width="2" rx="2"/>
    <text x="176" y="108" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#0f172a">Close near High (>= 58%)</text>
    <text x="176" y="128" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#0f172a">Body Ratio = |C - O| / (H - L)</text>
    <text x="176" y="154" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#047857">Lower Wick >= 42% of Range</text>
    <text x="176" y="172" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#475569">Buyers absorbed sell stop-run</text>
    <text x="40" y="236" font-family="Helvetica, Arial, sans-serif" font-size="10" font-weight="bold" fill="#0d9488">Momentum Boost: +18 · Favors BUY Hold / Trail</text>

    <!-- Right candle: Seller Absorption / Bear Sweep -->
    <rect x="472" y="46" width="424" height="202" rx="8" fill="#ffffff" stroke="#cbd5e1"/>
    <text x="488" y="70" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="bold" fill="#b91c1c">SELLER_ABSORPTION (BEAR_SWEEP_REJECT)</text>
    <line x1="510" y1="104" x2="670" y2="104" stroke="#94a3b8" stroke-dasharray="4 4"/>
    <text x="510" y="96" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#64748b">Prior 12-bar Swing High Swept</text>
    <line x1="590" y1="78" x2="590" y2="216" stroke="#dc2626" stroke-width="3"/>
    <rect x="572" y="162" width="36" height="44" fill="#ef4444" stroke="#b91c1c" stroke-width="2" rx="2"/>
    <text x="626" y="128" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#b91c1c">Upper Wick >= 42% of Range</text>
    <text x="626" y="148" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#475569">Sellers rejected breakout</text>
    <text x="626" y="176" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#0f172a">ClosePosInRange &lt;= 42%</text>
    <text x="488" y="236" font-family="Helvetica, Arial, sans-serif" font-size="10" font-weight="bold" fill="#b91c1c">Triggers PARTIAL_CLOSE or EARLY_EXIT on Longs</text>
  </svg>`;
}

export async function generatePlatformPdfGuide(snapshot: WorkstationSnapshot | null): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;

  const [
    logoImg,
    heroImg,
    battleImg,
    evImg,
    candleSvgImg,
    archMmd,
    onboardMmd,
    regimeMmd,
    activeMmd,
  ] = await Promise.all([
    loadImageAsset('/assets/aistudio/Atheer_Trading_Pro_Logo_fdd618b1.png'),
    loadImageAsset(architectureHeroUrl),
    loadImageAsset(candlestickBattleUrl),
    loadImageAsset(activeEvCurveUrl),
    svgStringToPng(buildCandlestickVectorSvg(), 1320),
    renderMermaidForPdf(MANUAL_MERMAID_DIAGRAMS[0].code, 'arch'),
    renderMermaidForPdf(MANUAL_MERMAID_DIAGRAMS[1].code, 'onboard'),
    renderMermaidForPdf(MANUAL_MERMAID_DIAGRAMS[2].code, 'regime'),
    renderMermaidForPdf(MANUAL_MERMAID_DIAGRAMS[3].code, 'active'),
  ]);

  let pageNumber = 1;
  let y = 24;

  const addHeaderFooter = (sectionLabel: string) => {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(margin, 14, pageW - margin, 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text('ATHEER TRADING PRO — COMPLETE TECHNICAL & OPERATIONAL GUIDE', margin, 11);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(sectionLabel, pageW - margin, 11, { align: 'right' });

    doc.line(margin, pageH - 13, pageW - margin, pageH - 13);
    doc.setFontSize(7.5);
    doc.text('Document ID: ATP-GUIDE-2.0 · Capital.com 7-Asset-Class CFD Workstation', margin, pageH - 8.5);
    doc.text(`Page ${pageNumber}`, pageW - margin, pageH - 8.5, { align: 'right' });
  };

  const ensureSpace = (neededMm: number, sectionLabel: string) => {
    if (y + neededMm <= pageH - 18) return;
    doc.addPage();
    pageNumber += 1;
    addHeaderFooter(sectionLabel);
    y = 22;
  };

  const drawSectionHeading = (num: string, title: string, subtitle?: string) => {
    ensureSpace(18, title);
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(margin, y, 8, 6.5, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(229, 184, 92);
    doc.text(num, margin + 4, y + 4.5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin + 11, y + 5);
    y += 8.5;

    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      const lines = doc.splitTextToSize(subtitle, contentW);
      doc.text(lines, margin, y);
      y += lines.length * 4.2 + 2;
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageW - margin, y);
    y += 4.5;
  };

  const drawParagraph = (heading: string, body: string, sectionLabel: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const bodyLines = doc.splitTextToSize(body, contentW - 4);
    const blockH = (heading ? 5.5 : 0) + bodyLines.length * 4.1 + 3;
    ensureSpace(blockH, sectionLabel);
    if (heading) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(13, 148, 136);
      doc.text(heading, margin, y);
      y += 4.6;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(bodyLines, margin + 1, y);
    y += bodyLines.length * 4.1 + 3;
  };

  const drawCallout = (title: string, body: string, sectionLabel: string) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    const lines = doc.splitTextToSize(body, contentW - 8);
    const boxH = 9 + lines.length * 4.0;
    ensureSpace(boxH + 3, sectionLabel);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(200, 146, 34);
    doc.setLineWidth(0.4);
    doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(146, 64, 14);
    doc.text(title, margin + 4, y + 5.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(lines, margin + 4, y + 10);
    y += boxH + 4;
  };

  const drawImageFit = (
    img: RasterImage | null,
    caption: string,
    maxHeightMm: number,
    sectionLabel: string
  ) => {
    if (!img) return;
    const ratio = img.height / Math.max(img.width, 1);
    let drawW = contentW;
    let drawH = drawW * ratio;
    if (drawH > maxHeightMm) {
      drawH = maxHeightMm;
      drawW = drawH / Math.max(ratio, 0.1);
    }
    const totalH = drawH + 9;
    ensureSpace(totalH, sectionLabel);
    const xOffset = margin + (contentW - drawW) / 2;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.rect(xOffset - 0.5, y - 0.5, drawW + 1, drawH + 1);
    doc.addImage(img.dataUrl, img.format, xOffset, y, drawW, drawH, undefined, 'FAST');
    y += drawH + 4;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const capLines = doc.splitTextToSize(caption, contentW);
    doc.text(capLines, pageW / 2, y, { align: 'center' });
    y += capLines.length * 3.6 + 3.5;
  };

  // ================= PAGE 1: COVER PAGE =================
  doc.setFillColor(10, 14, 20);
  doc.rect(0, 0, pageW, 108, 'F');
  doc.setFillColor(229, 184, 92);
  doc.rect(0, 108, pageW, 1.8, 'F');

  if (logoImg) {
    doc.addImage(logoImg.dataUrl, logoImg.format, margin, 18, 22, 22, undefined, 'FAST');
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(28, 200, 200);
  doc.text('INSTITUTIONAL ALGORITHMIC CFD WORKSTATION', margin + (logoImg ? 27 : 0), 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(248, 250, 252);
  doc.text('ATHEER Trading Pro', margin + (logoImg ? 27 : 0), 37);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(203, 213, 225);
  doc.text(
    'Complete Architecture, Login-to-AI Workflow, Candlestick Microstructure,\n24/7 Active Trade Management & Execution Safety Manual',
    margin,
    56
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Document ID: ATP-GUIDE-2.0   |   Generated: ${new Date().toISOString().slice(0, 19)} UTC`, margin, 94);

  y = 120;
  const activeEnv = snapshot?.activeEnvironment ?? 'DEMO';
  const activeAcc = snapshot?.accounts.find((a) => a.environment === activeEnv);
  const atieCfg = snapshot?.atieConfig;
  drawCallout(
    'Live Workstation Snapshot Context',
    `Environment: ${activeEnv} · Account: ${activeAcc?.accountName ?? 'N/A'} · Equity: $${(
      activeAcc?.equity ?? 0
    ).toFixed(2)} · Capital Mode: ${
      snapshot?.capitalAllocation?.allocationMode ?? 'FLEXIBLE_POOL'
    } · ATIE Scanner: ${atieCfg?.enabled ? 'ON' : 'OFF'} · Auto-Trade: ${
      atieCfg?.autoExecute ? 'ON' : 'SIGNAL_ONLY'
    } · Active Trade Mgmt: ${atieCfg?.activeTradeManagementEnabled !== false ? 'ON' : 'OFF'}.`,
    'Cover'
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Table of Contents', margin, y);
  y += 6;

  const tocItems = [
    ['1. Platform Objectives & Decoupled Architecture (ADR-001)', 'Architecture Blueprint + Mermaid Diagram'],
    ['2. Login, Vault Authentication & Sub-Account Onboarding', 'Sequence Flow + Multi-Account Sync'],
    ['3. Small-Account Sizing & 100% Flexible Capital Allocation', 'Broker minDealSize + Pool vs Budgets'],
    ['4. Inside Atheer Mind / ATIE (9 Agents, 5 Skills, 12-Point Gate)', 'Regime State Machine + Z-Score/EV'],
    ['5. Causal Candlestick Buyer–Seller Battle Microstructure', 'Anatomy Diagram + Absorption Equations'],
    ['6. 24/7 Adaptive Active Trade Management (Hold EV vs Opp Cost)', 'Decision Flowchart + 7-Asset Parameters'],
    ['7. Walk-Forward Backtesting, OMS Outbox Safety & Troubleshooting', 'Hedging Guard + Diagnostic Matrix'],
  ];
  for (const [left, right] of tocItems) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(left, margin + 2, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(right, pageW - margin - 2, y, { align: 'right' });
    doc.setDrawColor(241, 245, 249);
    doc.line(margin + 2, y + 1.8, pageW - margin - 2, y + 1.8);
    y += 6.8;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('ATHEER Trading Pro Technical Guide · Page 1', pageW / 2, pageH - 8.5, { align: 'center' });

  // ================= PAGE 2: ARCHITECTURE =================
  doc.addPage();
  pageNumber = 2;
  addHeaderFooter('1. Architecture');
  y = 22;

  drawSectionHeading(
    '1',
    'Platform Objectives & Architectural Separation (ADR-001)',
    'Built to operate like a disciplined quantitative desk across all 7 Capital.com CFD asset classes: Currencies, Commodities, Cryptocurrencies, Indices, Interest Rates, Equities/ETFs, and Bonds.'
  );
  drawParagraph(
    'Zero AI Direct-Broker Coupling',
    'ATHEER strictly decouples probabilistic market intelligence (ATIE 9-Agent Engine and Gemini Executive Briefs) from deterministic broker execution. AI discovers regimes, microstructure edge, and active position probabilities; every order must pass the single RiskAndOmsEngine pipeline with full idempotency and hash-chained audit logging.',
    '1. Architecture'
  );
  drawParagraph(
    'Single Unified Execution Pipeline',
    'Manual operator tickets, armed quantitative strategies, and autonomous ATIE signals execute through the exact same preflight checks, authentic broker dealing bounds (minDealSize, sizeIncrement, tickSize), and outbox reconciliation. No secondary approval queues or synthetic delays impede compliant execution.',
    '1. Architecture'
  );
  drawImageFit(
    heroImg,
    'Figure 1.1 — 4-Tier Quantitative Trading Architecture: Market Feeds -> Atheer Mind AI -> Risk Authority -> Execution Outbox & Broker.',
    78,
    '1. Architecture'
  );
  drawImageFit(
    archMmd,
    'Figure 1.2 — Live Mermaid Architecture Flow connecting UI, Vault, ATIE, Active Trade Manager, Risk Preflight, and Capital.com Adapter.',
    74,
    '1. Architecture'
  );

  // ================= PAGE 3: ONBOARDING, SUB-ACCOUNTS & SIZING =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('2–3. Onboarding & Capital');
  y = 22;

  drawSectionHeading(
    '2',
    'End-to-End Onboarding: Login -> Vault -> Sub-Accounts -> ATIE Activation',
    'Step-by-step operational sequence required before dispatching live or demo algorithmic trades.'
  );
  drawImageFit(
    onboardMmd,
    'Figure 2.1 — Complete Sequence Diagram from Operator Passcode Unlock through Sub-Account Sync and 25s Autonomous Loops.',
    88,
    '2–3. Onboarding & Capital'
  );
  drawParagraph(
    'Step 1 & 2: Operator Session & Encrypted Capital.com Vault',
    'Unlock the workstation using your operator passcode, then open Operations -> API Credentials Vault to authenticate Capital.com DEMO or LIVE credentials. Server-side encryption stores API secrets so raw keys never leave the server.',
    '2–3. Onboarding & Capital'
  );
  drawParagraph(
    'Step 3: Multi Sub-Account Synchronization & Isolation',
    'When a Capital.com login manages multiple sub-accounts, ATHEER synchronizes equity, free margin, open positions, and working orders for every linked sub-account independently. Operators can switch active sub-accounts from the top bar, Portfolio & Capital, or per Order Entry ticket.',
    '2–3. Onboarding & Capital'
  );

  drawSectionHeading(
    '3',
    'Small-Account Freedom, minDealSize & 100% Capital Allocation',
    'ATHEER imposes zero artificial dollar minimums; trade size scales strictly with equity, broker step rules, and risk policy.'
  );
  drawParagraph(
    'Authentic Broker Minimums & Dual Capital Modes',
    'Every CFD enforces Capital.com exact minDealSize (e.g., 0.0001 BTCUSD, 0.01 GOLD, 0.1 FX). Under FLEXIBLE_POOL mode (default 0% reserve cash = 100% deployable), you can allocate up to your entire deployable equity into a single asset class or diversify freely. Switch to ASSET_CLASS_BUDGETS only when you want rigid per-class caps.',
    '2–3. Onboarding & Capital'
  );

  // ================= PAGE 4: ATHEER MIND / ATIE =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('4. Atheer Mind (ATIE)');
  y = 22;

  drawSectionHeading(
    '4',
    'Inside Atheer Mind / ATIE: 9 Agents, 5 Intelligence Skills & 12-Point Gate',
    'How ATIE scans 24/7 markets, quantifies edge net of spread/slippage friction, and converts analysis into SIGNAL_ONLY or EXECUTED orders.'
  );
  drawParagraph(
    'Multi-Agent Consensus & Regime Classification',
    'Each 25-second cycle runs 9 specialist analytical lenses: Regime Classifier, Trend Alignment Agent, Mean-Reversion Z-Score Agent, Microstructure Battle Agent, Spread/Liquidity Agent, Macro Calendar Agent, Higher-Timeframe Validator, Portfolio Correlation Guard, and Kelly/Risk Sizing Agent. Only setups with >= 1.5R asymmetric payoff and positive Expected Value net of spread proceed.',
    '4. Atheer Mind (ATIE)'
  );
  drawImageFit(
    regimeMmd,
    'Figure 4.1 — ATIE Regime State Machine routing setups exclusively into regime-compatible strategies or abstaining.',
    84,
    '4. Atheer Mind (ATIE)'
  );
  drawCallout(
    'Why Does ATIE Log SIGNAL_ONLY vs EXECUTED?',
    'Scanner (enabled = ON) continuously computes signals; Auto-Trade (autoExecute) controls order dispatch. When Auto-Trade is OFF, valid setups log as SIGNAL_ONLY for human review. Enabling Auto-Trade routes compliant proposals directly through RiskAndOmsEngine automatically sizing down to broker minDealSize whenever needed.',
    '4. Atheer Mind (ATIE)'
  );

  // ================= PAGE 5: CANDLESTICK MICROSTRUCTURE =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('5. Candlestick Microstructure');
  y = 22;

  drawSectionHeading(
    '5',
    'Causal Candlestick Buyer–Seller Battle Microstructure',
    'Reads every completed bar as a real-time order-flow contest between buyers and sellers without future-bar lookahead bias.'
  );
  drawImageFit(
    battleImg,
    'Figure 5.1 — Bullish lower-wick buyer absorption (sweep rejection) vs bearish upper-wick seller distribution.',
    78,
    '5. Candlestick Microstructure'
  );
  drawImageFit(
    candleSvgImg,
    'Figure 5.2 — Quantitative candle geometry ratios computed causally on completed index t <= N - 2.',
    64,
    '5. Candlestick Microstructure'
  );
  drawParagraph(
    'Exact Causal Equations',
    'For completed bar t with range R = max(High - Low, 1e-8): bodyRatio = |Close - Open| / R; upperWickRatio = (High - max(Open, Close)) / R; lowerWickRatio = (min(Open, Close) - Low) / R; closePosInRange = (Close - Low) / R; signedBodyAtr = (Close - Open) / ATR14. A BULL_SWEEP_REJECT triggers when Low < Prior12Low AND Close >= Prior12Low AND closePosInRange >= 0.55. Resulting momentumScore (-100 to +100) feeds entry gates and live exit scoring.',
    '5. Candlestick Microstructure'
  );

  // ================= PAGE 6: 24/7 ACTIVE TRADE MANAGEMENT =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('6. Active Trade Management');
  y = 22;

  drawSectionHeading(
    '6',
    '24/7 Adaptive Active Trade Management (Hold EV vs Opportunity Cost)',
    'Moves beyond passive Entry + static SL/TP by continuously re-pricing whether holding or rotating capital maximizes expected return.'
  );
  drawImageFit(
    evImg,
    'Figure 6.1 — Ascending profit staircase with monotonic ATR trailing stop, partial scale-out, and EV Hold vs Opportunity Cost cross-over.',
    64,
    '6. Active Trade Management'
  );
  drawImageFit(
    activeMmd,
    'Figure 6.2 — 8-State Active Position Action Tree: EMERGENCY_EXIT, STRUCTURAL_EXIT, OPPORTUNITY_ROTATION, EARLY_EXIT, PARTIAL_CLOSE, TRAIL_STOP, PROTECT_PROFIT, HOLD.',
    72,
    '6. Active Trade Management'
  );
  drawCallout(
    'Expected Value Hold Equation vs Opportunity Cost',
    'EV_hold = P(Target) * RemainingUpside(R) - P(Stop) * DownsideRisk(R) - SpreadDrag(R) - HoldingDrag(R). If a feasible competing setup offers NetAltEV(R) such that OpportunityCost exceeds the asset-class switch threshold while profit >= +0.55R, ATIE executes OPPORTUNITY_ROTATION to reallocate capital cleanly.',
    '6. Active Trade Management'
  );

  // 7-Asset-Class Parameter Table
  ensureSpace(64, '6. Active Trade Management');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Table 6.1 — Capital.com 7-Asset-Class Active Management Calibration', margin, y);
  y += 4;

  const colWidths = [34, 24, 24, 28, 34, 38];
  const headers = ['Asset Class', 'ATR Trail', 'Partial %', 'Max Sprd/ATR', 'Trail Min R', 'OppCost Switch'];
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y, contentW, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(248, 250, 252);
  let cx = margin + 2;
  headers.forEach((h, i) => {
    doc.text(h, cx, y + 4.4);
    cx += colWidths[i];
  });
  y += 6.5;

  ASSET_SPECS_TABLE.forEach((row, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentW, 5.8, 'FD');
    doc.setFont(idx === 0 ? 'helvetica' : 'helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 41, 59);
    let rx = margin + 2;
    row.forEach((cell, i) => {
      doc.text(cell, rx, y + 4);
      rx += colWidths[i];
    });
    y += 5.8;
  });
  y += 4;

  // ================= PAGE 7: BACKTESTING, OMS SAFETY & TROUBLESHOOTING =================
  doc.addPage();
  pageNumber += 1;
  addHeaderFooter('7. Backtesting, OMS Safety & Troubleshooting');
  y = 22;

  drawSectionHeading(
    '7',
    'Walk-Forward Backtesting, Protective OMS Execution & Troubleshooting',
    'Institutional operational resilience protecting open capital during high volatility, broker constraints, or emergency halts.'
  );
  drawParagraph(
    'Protective Exit Precedence (ADR-001)',
    'PROTECT_PROFIT, TRAIL_STOP, step-quantized PARTIAL_CLOSE, EARLY_EXIT, OPPORTUNITY_ROTATION, STRUCTURAL_EXIT, and EMERGENCY_EXIT are classified as risk-reducing or capital-protecting actions. They bypass new-entry Emergency Halts or Daily Loss Caps—while strictly enforcing an active broker session, TRADEABLE market status, VALID quote quality, and confirmed broker settlement.',
    '7. Backtesting, OMS Safety & Troubleshooting'
  );
  drawParagraph(
    'Capital.com Hedging vs Netting Partial-Close Protection',
    'In PAPER mode, partial closes directly reduce position units, prorate usedMargin, and realize proportional P&L into account balance; remainders below broker minDealSize cleanly roll up into a full close so zero dust units strand. On Capital.com DEMO/LIVE, if account preferences have hedgingMode = true, ATHEER blocks opposing legs to prevent unintended hedged double exposure (offering full close or ATR trailing instead).',
    '7. Backtesting, OMS Safety & Troubleshooting'
  );
  drawParagraph(
    'Walk-Forward Validation & Hash-Chained Audit Ledger',
    'Quantitative strategies undergo rolling out-of-sample Walk-Forward testing, 1x–3x spread/slippage stress multipliers, and Monte Carlo drawdown bands before arming. Every configuration revision, risk preflight decision, and outbox command writes to an immutable SHA-256 hash-chained audit ledger.',
    '7. Backtesting, OMS Safety & Troubleshooting'
  );
  drawCallout(
    'Quick Diagnostic Resolution Checklist',
    '• SIGNAL_ONLY -> Enable Auto-Trade in Atheer AI (ATIE).\n• RISK_BLOCKED: Max exposure -> Lower size toward minDealSize or adjust Max Portfolio Exposure %.\n• CAPITAL_ALLOCATION_EXCEEDED -> Use Flexible Pool (100% deployable) or assign 100% preset.\n• Hedging mode active -> Switch Capital.com account to netting mode or use Trail Stop / Full Close.',
    '7. Backtesting, OMS Safety & Troubleshooting'
  );

  doc.save('ATHEER-Trading-Pro-Complete-Technical-Guide.pdf');
}
