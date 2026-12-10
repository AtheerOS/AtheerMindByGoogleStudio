import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { getCachedCandles, putCachedCandles } from '../lib/candleCache.ts';
import { bindGlyphAtlasFontSync, drawAtlasText, measureAtlasTextWidth } from '../lib/glyphAtlas.ts';
import { api } from '../services/apiClient.ts';
import type { Candle, CandleResolution, Position } from '../types/trading.ts';
import {
  computeChartOverlaysSync,
  type ChartComputeRequest,
  type ChartComputeResult,
} from '../workers/chartCompute.worker.ts';
import { InfoTip, Tooltip } from './Tooltip.tsx';

function formatPrice(p: number): string {
  const abs = Math.abs(p);
  const decimals = abs < 0.05 ? 7 : abs < 5 ? 4 : abs < 200 ? 3 : 2;
  return p.toFixed(decimals);
}

interface CandlestickChartProps {
  epic: string;
  height?: number;
  compact?: boolean;
}

const RESOLUTIONS: { value: CandleResolution; label: string }[] = [
  { value: 'MINUTE', label: '1m' },
  { value: 'MINUTE_5', label: '5m' },
  { value: 'MINUTE_15', label: '15m' },
  { value: 'HOUR', label: '1h' },
  { value: 'HOUR_4', label: '4h' },
  { value: 'DAY', label: '1D' },
];

const PAD_LEFT = 12;
const PAD_RIGHT = 82;
const PAD_TOP = 26;
const PAD_BOTTOM = 26;

type DragMode = 'PLOT' | 'PRICE_AXIS' | 'TIME_AXIS' | 'SL_HANDLE' | 'TP_HANDLE';

interface DraggingLevelState {
  positionId: string;
  field: 'SL' | 'TP';
  price: number;
  stopLoss: number | null;
  takeProfit: number | null;
  brokerEpic: string;
}

export const CandlestickChart = memo(function CandlestickChart({
  epic,
  height = 400,
  compact = false,
}: CandlestickChartProps) {
  const {
    snapshot,
    selectedResolution,
    setSelectedResolution,
    setScreen,
    theme,
    notify,
    runAction,
  } = useTrading();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerReqSeqRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const backingSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 0,
    height: 0,
    dpr: 1,
  });

  const [candles, setCandles] = useState<Candle[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('DISCONNECTED');
  const [feedError, setFeedError] = useState<string | null>(null);
  const [priceSide, setPriceSide] = useState<'BID' | 'ASK'>('BID');
  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showBb, setShowBb] = useState(false);
  const [showSmc, setShowSmc] = useState(true);
  const [showGhostTheses, setShowGhostTheses] = useState(true);
  const [overlayData, setOverlayData] = useState<ChartComputeResult | null>(null);

  // Committed viewport state (synced after drag/wheel so React tree never churns per-pixel)
  const [visibleCount, setVisibleCount] = useState(84);
  const [panOffset, setPanOffset] = useState(0);
  const [autoScale, setAutoScale] = useState(true);
  const [yZoom, setYZoom] = useState(1);
  const [yPanRatio, setYPanRatio] = useState(0);
  const [loading, setLoading] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  // Ephemeral canvas-only interaction refs (ZERO React re-render on pointermove)
  const hoverPosRef = useRef<{ idx: number | null; x: number; y: number } | null>(null);
  const hoveredHandleRef = useRef<{ positionId: string; field: 'SL' | 'TP' } | null>(null);
  const draggingLevelRef = useRef<DraggingLevelState | null>(null);
  const liveViewportRef = useRef({
    visibleCount: 84,
    panOffset: 0,
    autoScale: true,
    yZoom: 1,
    yPanRatio: 0,
  });

  liveViewportRef.current = { visibleCount, panOffset, autoScale, yZoom, yPanRatio };

  const activeEnv = snapshot?.activeEnvironment ?? 'DEMO';

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startPanOffset: number;
    startVisibleCount: number;
    startYZoom: number;
    startYPanRatio: number;
    plotW: number;
    plotH: number;
    sliceLen: number;
    minP: number;
    maxP: number;
    targetPosition?: Position;
  } | null>(null);

  const boundsRef = useRef<{ minP: number; maxP: number; plotH: number }>({
    minP: 0,
    maxP: 1,
    plotH: Math.max(70, height - PAD_TOP - PAD_BOTTOM),
  });

  const requestSeqRef = useRef(0);

  // Spawn off-thread chart compute worker (falls back cleanly to sync calculation)
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../workers/chartCompute.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<ChartComputeResult>) => {
        if (event.data && event.data.requestId === workerReqSeqRef.current) {
          setOverlayData(event.data);
        }
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      workerRef.current = null;
    }
  }, []);

  const loadCandles = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    if (!epic) {
      setCandles([]);
      setSourceLabel('DISCONNECTED');
      setFeedError('Connect Capital.com API credentials in Vault to select an instrument.');
      return;
    }

    void getCachedCandles(activeEnv, epic, selectedResolution).then((cached) => {
      if (seq === requestSeqRef.current && cached && cached.length > 0) {
        setCandles((prev) => (prev.length === 0 ? cached : prev));
      }
    });

    setLoading(true);
    try {
      const res = await api.getCandles(epic, selectedResolution);
      if (seq !== requestSeqRef.current) return;
      const incoming = Array.isArray(res?.candles) ? res.candles : [];
      setCandles(incoming);
      setSourceLabel(res?.source ?? 'DISCONNECTED');
      setFeedError(res?.error ?? null);
      if (incoming.length > 0) {
        void putCachedCandles(activeEnv, epic, selectedResolution, incoming);
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setFeedError(err instanceof Error ? err.message : 'Unable to load Capital.com bars');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [activeEnv, epic, selectedResolution]);

  const resetView = useCallback(() => {
    setVisibleCount(84);
    setPanOffset(0);
    setAutoScale(true);
    setYZoom(1);
    setYPanRatio(0);
  }, []);

  useEffect(() => {
    setPanOffset(0);
    setAutoScale(true);
    setYZoom(1);
    setYPanRatio(0);
    hoverPosRef.current = null;
    loadCandles();
    const timer = setInterval(loadCandles, 5000);
    return () => clearInterval(timer);
  }, [
    loadCandles,
    snapshot?.activeEnvironment,
    snapshot?.vaultStatus.DEMO.sessionActive,
    snapshot?.vaultStatus.LIVE.sessionActive,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setContainerWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number' && w > 0) {
        setContainerWidth(Math.floor(w));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const overPriceAxis = e.clientX - rect.left >= rect.width - PAD_RIGHT;
      if (overPriceAxis || e.shiftKey || e.altKey) {
        setAutoScale(false);
        setYZoom((prev) => {
          const factor = e.deltaY > 0 ? 0.9 : 1.11;
          return Math.max(0.25, Math.min(4.5, Number((prev * factor).toFixed(3))));
        });
      } else {
        setVisibleCount((prev) => {
          const step = Math.max(2, Math.round(prev * 0.1));
          return Math.max(14, Math.min(280, prev + (e.deltaY > 0 ? step : -step)));
        });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const liveQuote = snapshot?.quotes[epic];
  const mergedCandles = useMemo(() => {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    if (!liveQuote) return candles;
    const copy = [...candles];
    const last = { ...copy[copy.length - 1] };
    last.closeBid = liveQuote.bid;
    last.highBid = Math.max(last.highBid, liveQuote.bid);
    last.lowBid = Math.min(last.lowBid, liveQuote.bid);
    last.closeAsk = liveQuote.ask;
    last.highAsk = Math.max(last.highAsk, liveQuote.ask);
    last.lowAsk = Math.min(last.lowAsk, liveQuote.ask);
    copy[copy.length - 1] = last;
    return copy;
  }, [candles, liveQuote]);

  const indicatorCfg = snapshot?.indicatorDefaults;

  useEffect(() => {
    if (mergedCandles.length === 0) {
      setOverlayData(null);
      return;
    }
    const req: ChartComputeRequest = {
      requestId: ++workerReqSeqRef.current,
      candles: mergedCandles,
      priceSide,
      smaPeriod: indicatorCfg?.smaPeriod ?? 20,
      emaFast: indicatorCfg?.emaFast ?? 20,
      emaSlow: indicatorCfg?.emaSlow ?? 50,
      bbPeriod: indicatorCfg?.bbPeriod ?? 20,
      bbStdDev: indicatorCfg?.bbStdDev ?? 2.0,
    };
    if (workerRef.current) {
      workerRef.current.postMessage(req);
    } else {
      setOverlayData(computeChartOverlaysSync(req));
    }
  }, [
    mergedCandles,
    priceSide,
    indicatorCfg?.smaPeriod,
    indicatorCfg?.emaFast,
    indicatorCfg?.emaSlow,
    indicatorCfg?.bbPeriod,
    indicatorCfg?.bbStdDev,
  ]);

  const openPositions = useMemo(
    () =>
      (snapshot?.positions ?? []).filter(
        (p) => p.brokerEpic === epic && p.status === 'OPEN' && p.environment === snapshot?.activeEnvironment
      ),
    [epic, snapshot?.activeEnvironment, snapshot?.positions]
  );

  const suppressedTheses = useMemo(() => {
    const list = snapshot?.skillRuntime?.lastAdjudication;
    if (!list || list.epic !== epic) return [];
    return list.suppressedTheses ?? [];
  }, [epic, snapshot?.skillRuntime?.lastAdjudication]);

  const latestRenderDataRef = useRef({
    mergedCandles,
    overlayData,
    height,
    containerWidth,
    theme,
    priceSide,
    showSma,
    showEma,
    showBb,
    showSmc,
    showGhostTheses,
    openPositions,
    suppressedTheses,
    indicatorCfg,
    selectedResolution,
    liveQuote,
  });

  latestRenderDataRef.current = {
    mergedCandles,
    overlayData,
    height,
    containerWidth,
    theme,
    priceSide,
    showSma,
    showEma,
    showBb,
    showSmc,
    showGhostTheses,
    openPositions,
    suppressedTheses,
    indicatorCfg,
    selectedResolution,
    liveQuote,
  };

  const paintCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const st = latestRenderDataRef.current;
    const vp = liveViewportRef.current;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const width = st.containerWidth || container.clientWidth;
    if (width <= 0) return;
    const h = st.height;

    // Resize canvas GPU backing store ONLY when physical dimensions or DPR actually change
    if (
      backingSizeRef.current.width !== width ||
      backingSizeRef.current.height !== h ||
      backingSizeRef.current.dpr !== dpr
    ) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${h}px`;
      backingSizeRef.current = { width, height: h, dpr };
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = st.theme === 'dark';
    const bgColor = isDark ? '#0B0E14' : '#FFFFFF';
    const axisBg = isDark ? '#0E121A' : '#F8FAFC';
    const hudBg = isDark ? '#0D1119' : '#F1F5F9';
    const gridColor = isDark ? 'rgba(30, 36, 51, 0.72)' : 'rgba(226, 232, 240, 0.85)';
    const textColor = isDark ? '#94A3B8' : '#475569';
    const textBright = isDark ? '#EEF2F7' : '#0F172A';
    const upColor = isDark ? '#00C896' : '#16A34A';
    const downColor = isDark ? '#FF4976' : '#DC2626';
    const primaryBlue = isDark ? '#3B82F6' : '#2563EB';
    const amberColor = isDark ? '#F59E0B' : '#D97706';
    const violetColor = isDark ? '#8B5CF6' : '#7C3AED';

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, h);

    if (st.mergedCandles.length === 0) return;

    const clampedPan = Math.max(0, Math.min(Math.max(0, st.mergedCandles.length - 12), vp.panOffset));
    const end = Math.max(12, st.mergedCandles.length - clampedPan);
    const start = Math.max(0, end - vp.visibleCount);
    const slice = st.mergedCandles.slice(start, end);
    if (slice.length === 0) return;

    const plotW = Math.max(100, width - PAD_LEFT - PAD_RIGHT);
    const hasVolume = slice.some((c) => typeof c.lastTradedVolume === 'number' && c.lastTradedVolume > 0);
    const volH = hasVolume ? Math.min(44, Math.floor((h - PAD_TOP - PAD_BOTTOM) * 0.16)) : 0;
    const totalInnerH = Math.max(80, h - PAD_TOP - PAD_BOTTOM);
    const plotH = Math.max(70, totalInnerH - (volH > 0 ? volH + 6 : 0));

    const computed =
      st.overlayData ??
      computeChartOverlaysSync({
        requestId: 0,
        candles: st.mergedCandles,
        priceSide: st.priceSide,
        smaPeriod: st.indicatorCfg?.smaPeriod ?? 20,
        emaFast: st.indicatorCfg?.emaFast ?? 20,
        emaSlow: st.indicatorCfg?.emaSlow ?? 50,
        bbPeriod: st.indicatorCfg?.bbPeriod ?? 20,
        bbStdDev: st.indicatorCfg?.bbStdDev ?? 2.0,
      });

    let baseMinP = Infinity;
    let baseMaxP = -Infinity;
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const hi = st.priceSide === 'BID' ? c.highBid : c.highAsk;
      const lo = st.priceSide === 'BID' ? c.lowBid : c.lowAsk;
      baseMinP = Math.min(baseMinP, lo);
      baseMaxP = Math.max(baseMaxP, hi);
      if (st.showBb) {
        const bb = computed.bb[start + i];
        if (bb) {
          baseMinP = Math.min(baseMinP, bb.lower);
          baseMaxP = Math.max(baseMaxP, bb.upper);
        }
      }
    }

    const rawSpan = Math.max(0.000001, baseMaxP - baseMinP);
    const paddedSpan = rawSpan * 1.16;
    const centerBase = (baseMinP + baseMaxP) / 2;
    const effectiveSpan = vp.autoScale ? paddedSpan : paddedSpan / vp.yZoom;
    const effectiveCenter = vp.autoScale ? centerBase : centerBase + vp.yPanRatio * paddedSpan;
    const minP = effectiveCenter - effectiveSpan / 2;
    const maxP = effectiveCenter + effectiveSpan / 2;
    boundsRef.current = { minP, maxP, plotH };

    const priceToY = (p: number) => PAD_TOP + ((maxP - p) / Math.max(1e-9, maxP - minP)) * plotH;
    const yToPrice = (y: number) => maxP - ((y - PAD_TOP) / plotH) * (maxP - minP);
    const stepX = plotW / slice.length;
    const candleW = Math.max(2, Math.min(14, stepX * 0.65));

    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_LEFT, PAD_TOP, plotW, totalInnerH);
    ctx.clip();

    // Grid
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    const rows = 5;
    for (let r = 0; r <= rows; r++) {
      const y = PAD_TOP + (plotH * r) / rows;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, y);
      ctx.lineTo(width - PAD_RIGHT, y);
      ctx.stroke();
    }

    const labelEvery = Math.max(1, Math.floor(slice.length / 6));
    for (let i = 0; i < slice.length; i += labelEvery) {
      const x = PAD_LEFT + i * stepX + stepX / 2;
      ctx.beginPath();
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, h - PAD_BOTTOM);
      ctx.stroke();
    }

    // Layer 2: SMC Order Blocks & Fair Value Gaps
    if (st.showSmc) {
      for (const fvg of computed.fvgs) {
        const yTop = priceToY(fvg.top);
        const yBot = priceToY(fvg.bottom);
        const boxH = Math.max(2, Math.abs(yBot - yTop));
        const boxY = Math.min(yTop, yBot);
        ctx.fillStyle =
          fvg.direction === 'BULLISH' ? 'rgba(0, 200, 150, 0.08)' : 'rgba(255, 73, 118, 0.08)';
        ctx.fillRect(PAD_LEFT, boxY, plotW, boxH);
        ctx.strokeStyle =
          fvg.direction === 'BULLISH' ? 'rgba(0, 200, 150, 0.25)' : 'rgba(255, 73, 118, 0.25)';
        ctx.strokeRect(PAD_LEFT, boxY, plotW, boxH);
      }
      for (const ob of computed.orderBlocks) {
        const yTop = priceToY(ob.high);
        const yBot = priceToY(ob.low);
        const boxH = Math.max(3, Math.abs(yBot - yTop));
        const boxY = Math.min(yTop, yBot);
        ctx.fillStyle =
          ob.direction === 'BULLISH' ? 'rgba(59, 130, 246, 0.12)' : 'rgba(245, 158, 11, 0.12)';
        ctx.fillRect(PAD_LEFT, boxY, plotW, boxH);
        drawAtlasText(ctx, ob.direction === 'BULLISH' ? 'OB+' : 'OB-', width - PAD_RIGHT - 30, boxY + 10, {
          fontSize: 9,
          bold: true,
          color: ob.direction === 'BULLISH' ? primaryBlue : amberColor,
          dpr,
        });
      }
      if (computed.swingHigh !== null && computed.swingHigh >= minP && computed.swingHigh <= maxP) {
        const sy = priceToY(computed.swingHigh);
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, sy);
        ctx.lineTo(width - PAD_RIGHT, sy);
        ctx.stroke();
        ctx.restore();
      }
      if (computed.swingLow !== null && computed.swingLow >= minP && computed.swingLow <= maxP) {
        const sy = priceToY(computed.swingLow);
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, sy);
        ctx.lineTo(width - PAD_RIGHT, sy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Bollinger Bands
    if (st.showBb) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(59, 130, 246, 0.4)' : 'rgba(37, 99, 235, 0.45)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      let startedU = false;
      for (let i = 0; i < slice.length; i++) {
        const bb = computed.bb[start + i];
        if (!bb) continue;
        const x = PAD_LEFT + i * stepX + stepX / 2;
        const y = priceToY(bb.upper);
        if (!startedU) {
          ctx.moveTo(x, y);
          startedU = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.beginPath();
      let startedL = false;
      for (let i = 0; i < slice.length; i++) {
        const bb = computed.bb[start + i];
        if (!bb) continue;
        const x = PAD_LEFT + i * stepX + stepX / 2;
        const y = priceToY(bb.lower);
        if (!startedL) {
          ctx.moveTo(x, y);
          startedL = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Layer 1: Candlesticks
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const o = st.priceSide === 'BID' ? c.openBid : c.openAsk;
      const hi = st.priceSide === 'BID' ? c.highBid : c.highAsk;
      const lo = st.priceSide === 'BID' ? c.lowBid : c.lowAsk;
      const cl = st.priceSide === 'BID' ? c.closeBid : c.closeAsk;

      const xCenter = PAD_LEFT + i * stepX + stepX / 2;
      const isUp = cl >= o;
      ctx.strokeStyle = isUp ? upColor : downColor;
      ctx.fillStyle = isUp ? upColor : downColor;

      ctx.beginPath();
      ctx.moveTo(xCenter, priceToY(hi));
      ctx.lineTo(xCenter, priceToY(lo));
      ctx.stroke();

      const yOpen = priceToY(o);
      const yClose = priceToY(cl);
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillRect(xCenter - candleW / 2, bodyTop, candleW, bodyH);
    }

    // Volume Histogram
    if (hasVolume && volH > 0) {
      const maxVol = Math.max(
        1,
        ...slice.map((c) => (typeof c.lastTradedVolume === 'number' ? c.lastTradedVolume : 0))
      );
      const volBaseY = h - PAD_BOTTOM;
      for (let i = 0; i < slice.length; i++) {
        const c = slice[i];
        const v = c.lastTradedVolume ?? 0;
        if (v <= 0) continue;
        const barH = Math.max(1, (v / maxVol) * volH);
        const xCenter = PAD_LEFT + i * stepX + stepX / 2;
        const cl = st.priceSide === 'BID' ? c.closeBid : c.closeAsk;
        const o = st.priceSide === 'BID' ? c.openBid : c.openAsk;
        ctx.fillStyle = cl >= o ? 'rgba(0, 200, 150, 0.25)' : 'rgba(255, 73, 118, 0.25)';
        ctx.fillRect(xCenter - candleW / 2, volBaseY - barH, candleW, barH);
      }
    }

    // SMA & EMA Overlays
    const drawLine = (arr: (number | null)[], color: string) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < slice.length; i++) {
        const val = arr[start + i];
        if (val === null || val === undefined) continue;
        const x = PAD_LEFT + i * stepX + stepX / 2;
        const y = priceToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (st.showSma) drawLine(computed.sma, amberColor);
    if (st.showEma) {
      drawLine(computed.emaFast, upColor);
      drawLine(computed.emaSlow, primaryBlue);
    }

    // Layer 3: Ghosted Suppressed Theses Blueprints
    if (st.showGhostTheses && st.suppressedTheses.length > 0) {
      for (const th of st.suppressedTheses) {
        if (th.entryPrice >= minP && th.entryPrice <= maxP) {
          const gy = priceToY(th.entryPrice);
          ctx.save();
          ctx.strokeStyle = 'rgba(139, 92, 246, 0.65)';
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(PAD_LEFT + plotW * 0.35, gy);
          ctx.lineTo(width - PAD_RIGHT, gy);
          ctx.stroke();
          ctx.restore();
          drawAtlasText(
            ctx,
            `GHOST ${th.direction} (${th.skillId.replace('.md', '')}) · ${formatPrice(th.entryPrice)}`,
            PAD_LEFT + plotW * 0.36,
            gy - 5,
            { fontSize: 10, color: violetColor, dpr }
          );
        }
      }
    }

    // Layer 4: Open Position Entry + Interactive Draggable SL/TP Badges (Canvas2D Glyph Atlas only)
    const draggingLevel = draggingLevelRef.current;
    const hoveredHandle = hoveredHandleRef.current;

    for (const pos of st.openPositions) {
      const effectiveSl =
        draggingLevel && draggingLevel.positionId === pos.positionId && draggingLevel.field === 'SL'
          ? draggingLevel.price
          : pos.stopLoss;
      const effectiveTp =
        draggingLevel && draggingLevel.positionId === pos.positionId && draggingLevel.field === 'TP'
          ? draggingLevel.price
          : pos.takeProfit;

      const drawLevel = (
        price: number | null,
        label: string,
        color: string,
        draggableField?: 'SL' | 'TP'
      ) => {
        if (price === null || price < minP || price > maxP) return;
        const y = priceToY(price);
        const isActiveDrag =
          draggingLevel?.positionId === pos.positionId && draggingLevel?.field === draggableField;
        const isHovered =
          hoveredHandle?.positionId === pos.positionId && hoveredHandle?.field === draggableField;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = isActiveDrag || isHovered ? 2 : 1.2;
        ctx.setLineDash(isActiveDrag ? [3, 2] : [5, 4]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, y);
        ctx.lineTo(width - PAD_RIGHT, y);
        ctx.stroke();
        ctx.restore();

        const suffix = draggableField ? (isActiveDrag ? ' [RELEASE]' : ' [DRAG]') : '';
        const badgeText = `${label} ${formatPrice(price)}${suffix}`;
        const badgeW = measureAtlasTextWidth(badgeText, 10, true) + 10;
        ctx.fillStyle = isDark ? 'rgba(11, 14, 20, 0.88)' : 'rgba(255, 255, 255, 0.92)';
        ctx.fillRect(PAD_LEFT + 4, y - 15, badgeW, 14);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(PAD_LEFT + 4, y - 15, badgeW, 14);

        drawAtlasText(ctx, badgeText, PAD_LEFT + 9, y - 4, {
          fontSize: 10,
          bold: true,
          color,
          dpr,
        });
        if (draggableField) {
          ctx.fillStyle = color;
          ctx.fillRect(width - PAD_RIGHT - 10, y - 4, 8, 8);
        }
      };
      drawLevel(pos.entryPrice, `${pos.direction} ${pos.size}`, primaryBlue);
      drawLevel(effectiveSl, 'SL', downColor, 'SL');
      drawLevel(effectiveTp, 'TP', upColor, 'TP');
    }

    // Live Price Dashed Marker
    const latestPrice = st.liveQuote && (st.priceSide === 'BID' ? st.liveQuote.bid : st.liveQuote.ask);
    if (latestPrice !== undefined && latestPrice >= minP && latestPrice <= maxP) {
      const ly = priceToY(latestPrice);
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 200, 150, 0.55)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, ly);
      ctx.lineTo(width - PAD_RIGHT, ly);
      ctx.stroke();
      ctx.restore();
    }

    // Crosshair lines
    const hoverPos = hoverPosRef.current;
    if (
      hoverPos &&
      hoverPos.x >= PAD_LEFT &&
      hoverPos.x <= width - PAD_RIGHT &&
      hoverPos.y >= PAD_TOP &&
      hoverPos.y <= h - PAD_BOTTOM
    ) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(241,245,249,0.32)' : 'rgba(15,23,42,0.28)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverPos.x, PAD_TOP);
      ctx.lineTo(hoverPos.x, h - PAD_BOTTOM);
      ctx.moveTo(PAD_LEFT, hoverPos.y);
      ctx.lineTo(width - PAD_RIGHT, hoverPos.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // Top HUD OHLCV + Scale Bar rendered directly in Canvas2D via JetBrains Mono Glyph Atlas (Zero DOM updates!)
    ctx.fillStyle = hudBg;
    ctx.fillRect(0, 0, width - PAD_RIGHT, PAD_TOP);
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(0, PAD_TOP);
    ctx.lineTo(width - PAD_RIGHT, PAD_TOP);
    ctx.stroke();

    const inspected =
      hoverPos?.idx !== null && hoverPos?.idx !== undefined && slice[hoverPos.idx]
        ? slice[hoverPos.idx]
        : slice[slice.length - 1];
    if (inspected) {
      const oVal = st.priceSide === 'BID' ? inspected.openBid : inspected.openAsk;
      const hVal = st.priceSide === 'BID' ? inspected.highBid : inspected.highAsk;
      const lVal = st.priceSide === 'BID' ? inspected.lowBid : inspected.lowAsk;
      const cVal = st.priceSide === 'BID' ? inspected.closeBid : inspected.closeAsk;
      const tsStr = new Date(inspected.timestamp).toISOString().slice(0, 16).replace('T', ' ');
      const hudText = `${tsStr} UTC  O ${formatPrice(oVal)}  H ${formatPrice(hVal)}  L ${formatPrice(
        lVal
      )}  C ${formatPrice(cVal)}  Vol ${inspected.lastTradedVolume ?? 'N/A'}`;
      drawAtlasText(ctx, hudText, PAD_LEFT, 16, {
        fontSize: 10,
        color: cVal >= oVal ? upColor : downColor,
        dpr,
      });

      const scaleLbl = `${vp.autoScale ? 'AUTO' : `Y ${vp.yZoom.toFixed(1)}x`}${
        vp.panOffset > 0 ? ` · -${vp.panOffset}b` : ' · LIVE'
      }`;
      if (width > 560) {
        drawAtlasText(ctx, scaleLbl, width - PAD_RIGHT - 8, 16, {
          fontSize: 10,
          color: textColor,
          align: 'right',
          dpr,
        });
      }
    }

    // Right Price Axis
    ctx.fillStyle = axisBg;
    ctx.fillRect(width - PAD_RIGHT, 0, PAD_RIGHT, h - PAD_BOTTOM);
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(width - PAD_RIGHT, 0);
    ctx.lineTo(width - PAD_RIGHT, h - PAD_BOTTOM);
    ctx.stroke();

    for (let r = 0; r <= rows; r++) {
      const y = PAD_TOP + (plotH * r) / rows;
      const pVal = maxP - ((maxP - minP) * r) / rows;
      drawAtlasText(ctx, formatPrice(pVal), width - PAD_RIGHT + 6, y + 3, {
        fontSize: 10,
        color: textColor,
        dpr,
      });
    }

    if (latestPrice !== undefined) {
      const ly = Math.max(PAD_TOP + 8, Math.min(h - PAD_BOTTOM - 8, priceToY(latestPrice)));
      ctx.fillStyle = upColor;
      ctx.fillRect(width - PAD_RIGHT + 2, ly - 8, PAD_RIGHT - 4, 16);
      drawAtlasText(ctx, formatPrice(latestPrice), width - PAD_RIGHT + 6, ly + 3, {
        fontSize: 10,
        bold: true,
        color: '#06120E',
        dpr,
      });
    }

    if (hoverPos && hoverPos.y >= PAD_TOP && hoverPos.y <= h - PAD_BOTTOM) {
      const hoveredPrice = yToPrice(hoverPos.y);
      const hy = Math.max(PAD_TOP + 8, Math.min(h - PAD_BOTTOM - 8, hoverPos.y));
      ctx.fillStyle = primaryBlue;
      ctx.fillRect(width - PAD_RIGHT + 2, hy - 8, PAD_RIGHT - 4, 16);
      drawAtlasText(ctx, formatPrice(hoveredPrice), width - PAD_RIGHT + 6, hy + 3, {
        fontSize: 10,
        bold: true,
        color: '#FFFFFF',
        dpr,
      });
    }

    // Bottom Time Axis
    ctx.fillStyle = axisBg;
    ctx.fillRect(0, h - PAD_BOTTOM, width, PAD_BOTTOM);
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(0, h - PAD_BOTTOM);
    ctx.lineTo(width, h - PAD_BOTTOM);
    ctx.stroke();

    for (let i = 0; i < slice.length; i += labelEvery) {
      const dt = new Date(slice[i].timestamp);
      const lbl =
        st.selectedResolution === 'DAY' ? dt.toISOString().slice(5, 10) : dt.toISOString().slice(11, 16);
      const x = PAD_LEFT + i * stepX;
      drawAtlasText(ctx, lbl, x, h - 9, {
        fontSize: 10,
        color: textColor,
        dpr,
      });
    }

    if (hoverPos && hoverPos.idx !== null && slice[hoverPos.idx]) {
      const dt = new Date(slice[hoverPos.idx].timestamp);
      const lbl = `${dt.toISOString().slice(5, 10)} ${dt.toISOString().slice(11, 16)}`;
      const pillW = 86;
      const px = Math.max(PAD_LEFT, Math.min(width - PAD_RIGHT - pillW, hoverPos.x - pillW / 2));
      ctx.fillStyle = primaryBlue;
      ctx.fillRect(px, h - PAD_BOTTOM + 2, pillW, PAD_BOTTOM - 4);
      drawAtlasText(ctx, lbl, px + 6, h - 9, {
        fontSize: 10,
        bold: true,
        color: '#FFFFFF',
        dpr,
      });
    }

    // Subtle chart watermark / title lock in top-right of plot when empty
    if (st.openPositions.length === 0 && !hoverPos) {
      drawAtlasText(ctx, `${epic} · ${st.selectedResolution}`, PAD_LEFT, PAD_TOP + 13, {
        fontSize: 9,
        color: textBright,
        dpr,
      });
    }
  }, [epic]);

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      paintCanvas();
    });
  }, [paintCanvas]);

  // Rebuild glyph atlas and trigger redraw once self-hosted JetBrains Mono finishes loading
  useEffect(() => {
    const unbind = bindGlyphAtlasFontSync(scheduleDraw);
    return () => {
      unbind();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [scheduleDraw]);

  // Schedule redraw when underlying market data, viewport, or indicators change
  useEffect(() => {
    scheduleDraw();
  }, [
    scheduleDraw,
    mergedCandles,
    overlayData,
    height,
    containerWidth,
    theme,
    priceSide,
    showSma,
    showEma,
    showBb,
    showSmc,
    showGhostTheses,
    openPositions,
    suppressedTheses,
    indicatorCfg,
    selectedResolution,
    liveQuote,
    visibleCount,
    panOffset,
    autoScale,
    yZoom,
    yPanRatio,
  ]);

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `ATHEER_${epic}_${selectedResolution}.png`;
    a.click();
    notify('SUCCESS', `Exported ${epic} chart PNG`);
  };

  const panByBars = (deltaBars: number) => {
    const maxOffset = Math.max(0, mergedCandles.length - 12);
    setPanOffset((prev) => Math.max(0, Math.min(maxOffset, prev + deltaBars)));
  };

  const hitTestHandle = (relY: number): { position: Position; field: 'SL' | 'TP' } | null => {
    const { minP, maxP, plotH } = boundsRef.current;
    if (maxP <= minP || plotH <= 0) return null;
    const priceToY = (p: number) => PAD_TOP + ((maxP - p) / (maxP - minP)) * plotH;
    for (const pos of openPositions) {
      if (pos.stopLoss !== null && Math.abs(priceToY(pos.stopLoss) - relY) <= 7) {
        return { position: pos, field: 'SL' };
      }
      if (pos.takeProfit !== null && Math.abs(priceToY(pos.takeProfit) - relY) <= 7) {
        return { position: pos, field: 'TP' };
      }
    }
    return null;
  };

  const detectZone = (relX: number, relY: number, width: number, h: number): DragMode => {
    if (relX >= width - PAD_RIGHT) return 'PRICE_AXIS';
    if (relY >= h - PAD_BOTTOM) return 'TIME_AXIS';
    const hit = hitTestHandle(relY);
    if (hit) return hit.field === 'SL' ? 'SL_HANDLE' : 'TP_HANDLE';
    return 'PLOT';
  };

  const updateCursorDirect = (mode: DragMode, dragging: boolean) => {
    const el = containerRef.current;
    if (!el) return;
    if (mode === 'PRICE_AXIS' || mode === 'SL_HANDLE' || mode === 'TP_HANDLE') {
      el.style.cursor = 'ns-resize';
    } else if (mode === 'TIME_AXIS') {
      el.style.cursor = 'ew-resize';
    } else if (dragging) {
      el.style.cursor = 'grabbing';
    } else {
      el.style.cursor = 'crosshair';
    }
  };

  const getCurrentSliceLen = () => {
    const vp = liveViewportRef.current;
    const clampedPan = Math.max(0, Math.min(Math.max(0, mergedCandles.length - 12), vp.panOffset));
    const end = Math.max(12, mergedCandles.length - clampedPan);
    const start = Math.max(0, end - vp.visibleCount);
    return Math.max(0, end - start);
  };

  return (
    <div className="flex flex-col select-none">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-display font-semibold text-sm text-[var(--text-primary)] whitespace-nowrap min-w-[9ch]">
            {epic}
          </span>
          <span className="text-xs text-[var(--text-muted)] font-mono whitespace-nowrap min-w-[17ch]">
            {sourceLabel} · {priceSide}
          </span>
          {liveQuote && (
            <span className="text-xs font-mono tabular-nums text-[var(--accent-teal)] whitespace-nowrap min-w-[30ch]">
              B {formatPrice(liveQuote.bid)} / A {formatPrice(liveQuote.ask)} · Spr{' '}
              {formatPrice(liveQuote.spread)}
            </span>
          )}
          <InfoTip
            title="4-Layer Institutional Chart Controls"
            content="Drag inside chart to pan 2D, scroll wheel to zoom time, or drag open-position SL/TP handles vertically to amend live broker protection levels."
            dismissHint="Double-click the chart or click Reset/Auto to return to live bars."
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Timeframes */}
          <Tooltip
            title="Candle Resolution"
            content="Switch timeframe using Capital.com completed and live bars."
          >
            <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setSelectedResolution(r.value)}
                  className={`px-2 py-1 text-xs font-mono tabular-nums rounded transition-colors whitespace-nowrap shrink-0 min-w-[3.4ch] text-center ${
                    selectedResolution === r.value
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </Tooltip>

          {/* BID / ASK */}
          <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
            {(['BID', 'ASK'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setPriceSide(side)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 min-w-[4.5ch] text-center ${
                  priceSide === side
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {side}
              </button>
            ))}
          </div>

          {/* Pan & Zoom Navigation Buttons */}
          <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => panByBars(12)}
              aria-label="Pan left"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => panByBars(-12)}
              aria-label="Pan right"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => Math.min(280, Math.round(prev * 1.2)))}
              aria-label="Zoom out"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => Math.max(14, Math.round(prev * 0.82)))}
              aria-label="Zoom in"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoScale((prev) => !prev);
                if (!autoScale) {
                  setYZoom(1);
                  setYPanRatio(0);
                }
              }}
              className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                autoScale
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-teal)] font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Auto
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset chart view"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--accent-gold)]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {!compact && (
            <>
              <button
                type="button"
                onClick={() => setShowSmc((v) => !v)}
                className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showSmc
                    ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                SMC
              </button>
              <button
                type="button"
                onClick={() => setShowGhostTheses((v) => !v)}
                className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showGhostTheses
                    ? 'border-[var(--accent-violet)] text-[var(--accent-violet)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                Ghosts
              </button>
              <button
                type="button"
                onClick={() => setShowSma((v) => !v)}
                className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showSma
                    ? 'border-[#F59E0B] text-[#F59E0B]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                SMA
              </button>
              <button
                type="button"
                onClick={() => setShowEma((v) => !v)}
                className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showEma
                    ? 'border-[var(--accent-teal)] text-[var(--accent-teal)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                EMA
              </button>
              <button
                type="button"
                onClick={() => setShowBb((v) => !v)}
                className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showBb
                    ? 'border-[var(--demo-blue)] text-[var(--demo-blue)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                BB
              </button>
              <button
                type="button"
                onClick={handleExportPng}
                aria-label="Export Chart PNG"
                className="p-1.5 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={loadCandles}
                aria-label="Refresh candles"
                className="p-1.5 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Pure Canvas2D Stage (Zero DOM text overlays rendered over ticks/crosshair) */}
      <div
        ref={containerRef}
        className="relative w-full overflow-hidden rounded border border-[var(--border-subtle)] overscroll-contain touch-none cursor-crosshair"
        style={{ height: `${height}px`, minHeight: `${height}px`, maxHeight: `${height}px` }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left;
          const relY = e.clientY - rect.top;
          const hit =
            relX < rect.width - PAD_RIGHT && relY < rect.height - PAD_BOTTOM
              ? hitTestHandle(relY)
              : null;
          const mode = hit
            ? hit.field === 'SL'
              ? 'SL_HANDLE'
              : 'TP_HANDLE'
            : detectZone(relX, relY, rect.width, rect.height);
          const plotW = Math.max(100, rect.width - PAD_LEFT - PAD_RIGHT);
          const plotH = boundsRef.current.plotH;
          const vp = liveViewportRef.current;
          updateCursorDirect(mode, true);
          dragRef.current = {
            mode,
            startX: e.clientX,
            startY: e.clientY,
            startPanOffset: vp.panOffset,
            startVisibleCount: vp.visibleCount,
            startYZoom: vp.yZoom,
            startYPanRatio: vp.yPanRatio,
            plotW,
            plotH,
            sliceLen: Math.max(1, getCurrentSliceLen()),
            minP: boundsRef.current.minP,
            maxP: boundsRef.current.maxP,
            targetPosition: hit?.position,
          };
          if (hit) {
            draggingLevelRef.current = {
              positionId: hit.position.positionId,
              field: hit.field,
              price:
                hit.field === 'SL'
                  ? hit.position.stopLoss ?? hit.position.entryPrice
                  : hit.position.takeProfit ?? hit.position.entryPrice,
              stopLoss: hit.position.stopLoss,
              takeProfit: hit.position.takeProfit,
              brokerEpic: hit.position.brokerEpic,
            };
            scheduleDraw();
          }
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          const drag = dragRef.current;
          const committed = draggingLevelRef.current;
          dragRef.current = null;
          draggingLevelRef.current = null;
          updateCursorDirect('PLOT', false);

          // Commit interactive viewport state once at pointer release
          const vp = liveViewportRef.current;
          setPanOffset(vp.panOffset);
          setVisibleCount(vp.visibleCount);
          setAutoScale(vp.autoScale);
          setYZoom(vp.yZoom);
          setYPanRatio(vp.yPanRatio);
          scheduleDraw();

          if (committed && drag && (drag.mode === 'SL_HANDLE' || drag.mode === 'TP_HANDLE')) {
            const newSl = committed.field === 'SL' ? committed.price : committed.stopLoss;
            const newTp = committed.field === 'TP' ? committed.price : committed.takeProfit;
            void runAction(
              () => api.amendPosition(committed.positionId, newSl, newTp),
              `Amended ${committed.brokerEpic} ${committed.field} to ${formatPrice(committed.price)}`
            );
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          draggingLevelRef.current = null;
          updateCursorDirect('PLOT', false);
          scheduleDraw();
        }}
        onPointerLeave={() => {
          if (!dragRef.current) {
            hoverPosRef.current = null;
            hoveredHandleRef.current = null;
            scheduleDraw();
          }
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left;
          const relY = e.clientY - rect.top;
          const plotW = Math.max(100, rect.width - PAD_LEFT - PAD_RIGHT);
          const drag = dragRef.current;

          if (!drag) {
            const mode = detectZone(relX, relY, rect.width, rect.height);
            updateCursorDirect(mode, false);
            const hit =
              relX < rect.width - PAD_RIGHT && relY < rect.height - PAD_BOTTOM
                ? hitTestHandle(relY)
                : null;
            hoveredHandleRef.current = hit
              ? { positionId: hit.position.positionId, field: hit.field }
              : null;
          } else {
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (drag.mode === 'SL_HANDLE' || drag.mode === 'TP_HANDLE') {
              const clampedY = Math.max(PAD_TOP, Math.min(PAD_TOP + drag.plotH, relY));
              const rawPrice =
                drag.maxP -
                ((clampedY - PAD_TOP) / Math.max(1, drag.plotH)) * (drag.maxP - drag.minP);
              const decimals = Math.abs(rawPrice) < 5 ? 4 : Math.abs(rawPrice) < 200 ? 3 : 2;
              const roundedPrice = Number(rawPrice.toFixed(decimals));
              if (draggingLevelRef.current) {
                draggingLevelRef.current = { ...draggingLevelRef.current, price: roundedPrice };
              }
            } else if (drag.mode === 'PLOT') {
              const stepX = drag.plotW / drag.sliceLen;
              const barDelta = Math.round(dx / Math.max(4, stepX));
              const maxOffset = Math.max(0, mergedCandles.length - 12);
              liveViewportRef.current.panOffset = Math.max(
                0,
                Math.min(maxOffset, drag.startPanOffset + barDelta)
              );
              if (Math.abs(dy) > 4 || !liveViewportRef.current.autoScale) {
                liveViewportRef.current.autoScale = false;
                const ratioShift = dy / Math.max(1, drag.plotH) / Math.max(0.25, drag.startYZoom);
                liveViewportRef.current.yPanRatio = Math.max(
                  -3,
                  Math.min(3, drag.startYPanRatio + ratioShift)
                );
              }
            } else if (drag.mode === 'PRICE_AXIS') {
              liveViewportRef.current.autoScale = false;
              const factor = Math.exp(-dy / 140);
              liveViewportRef.current.yZoom = Math.max(
                0.25,
                Math.min(4.5, Number((drag.startYZoom * factor).toFixed(3)))
              );
            } else if (drag.mode === 'TIME_AXIS') {
              const factor = Math.exp(-dx / 160);
              liveViewportRef.current.visibleCount = Math.max(
                14,
                Math.min(280, Math.round(drag.startVisibleCount * factor))
              );
            }
          }

          const sliceLen = getCurrentSliceLen();
          if (
            relX >= PAD_LEFT &&
            relX <= rect.width - PAD_RIGHT &&
            relY >= PAD_TOP &&
            relY <= rect.height - PAD_BOTTOM &&
            sliceLen > 0
          ) {
            const idx = Math.floor(((relX - PAD_LEFT) / plotW) * sliceLen);
            hoverPosRef.current = {
              idx: idx >= 0 && idx < sliceLen ? idx : null,
              x: relX,
              y: relY,
            };
          } else {
            hoverPosRef.current = null;
          }
          scheduleDraw();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const mode = detectZone(
            e.clientX - rect.left,
            e.clientY - rect.top,
            rect.width,
            rect.height
          );
          if (mode === 'PRICE_AXIS') {
            setAutoScale(true);
            setYZoom(1);
            setYPanRatio(0);
          } else {
            resetView();
          }
        }}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />
        {mergedCandles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[var(--bg-canvas)]/70">
            <div className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {loading ? 'Fetching authentic Capital.com bars...' : 'No Real Market Bars Loaded'}
            </div>
            <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
              {feedError ||
                'Connect your Capital.com Demo or Live credentials in API Vault to stream real Bid/Ask candlesticks and volume.'}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setScreen('api_credentials')}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
              >
                Open API Vault
              </button>
              <button
                type="button"
                onClick={loadCandles}
                className="px-3 py-1.5 text-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
              >
                Retry
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
