import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  RefreshCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type { Candle, CandleResolution } from '../types/trading.ts';
import { InfoTip, Tooltip } from './Tooltip.tsx';

function formatPrice(p: number): string {
  const abs = Math.abs(p);
  const decimals = abs < 0.05 ? 7 : abs < 5 ? 4 : abs < 200 ? 2 : 1;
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
const PAD_RIGHT = 76;
const PAD_TOP = 18;
const PAD_BOTTOM = 26;

function calcSMA(values: number[], period: number): (number | null)[] {
  return values.map((_, i) => {
    if (i + 1 < period) return null;
    let sum = 0;
    for (let k = i - period + 1; k <= i; k++) sum += values[k];
    return sum / period;
  });
}

function calcEMA(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcBB(values: number[], period: number, mult: number) {
  const sma = calcSMA(values, period);
  return values.map((_, i) => {
    const m = sma[i];
    if (m === null || i + 1 < period) return null;
    let sq = 0;
    for (let k = i - period + 1; k <= i; k++) sq += Math.pow(values[k] - m, 2);
    const sd = Math.sqrt(sq / period);
    return { mid: m, upper: m + mult * sd, lower: m - mult * sd };
  });
}

type DragMode = 'PLOT' | 'PRICE_AXIS' | 'TIME_AXIS';

export function CandlestickChart({ epic, height = 400, compact = false }: CandlestickChartProps) {
  const {
    snapshot,
    selectedResolution,
    setSelectedResolution,
    setScreen,
    theme,
    notify,
  } = useTrading();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('DISCONNECTED');
  const [feedError, setFeedError] = useState<string | null>(null);
  const [priceSide, setPriceSide] = useState<'BID' | 'ASK'>('BID');
  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showBb, setShowBb] = useState(false);

  // 2D TradingView-style viewport state
  const [visibleCount, setVisibleCount] = useState(84);
  const [panOffset, setPanOffset] = useState(0);
  const [autoScale, setAutoScale] = useState(true);
  const [yZoom, setYZoom] = useState(1);
  const [yPanRatio, setYPanRatio] = useState(0);
  const [hoverPos, setHoverPos] = useState<{ idx: number | null; x: number; y: number } | null>(null);
  const [cursorZone, setCursorZone] = useState<DragMode>('PLOT');
  const [isDragging, setIsDragging] = useState(false);

  const [loading, setLoading] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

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
  } | null>(null);

  const requestSeqRef = useRef(0);

  const loadCandles = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    if (!epic) {
      setCandles([]);
      setSourceLabel('DISCONNECTED');
      setFeedError('Connect Capital.com API credentials in Vault to select an instrument.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.getCandles(epic, selectedResolution);
      if (seq !== requestSeqRef.current) return;
      setCandles(Array.isArray(res?.candles) ? res.candles : []);
      setSourceLabel(res?.source ?? 'DISCONNECTED');
      setFeedError(res?.error ?? null);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setFeedError(err instanceof Error ? err.message : 'Unable to load Capital.com bars');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [epic, selectedResolution]);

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
    setHoverPos(null);
    loadCandles();
    const timer = setInterval(loadCandles, 5000);
    return () => {
      clearInterval(timer);
    };
  }, [
    loadCandles,
    snapshot?.activeEnvironment,
    snapshot?.vaultStatus.DEMO.sessionActive,
    snapshot?.vaultStatus.LIVE.sessionActive,
  ]);

  // Keep canvas responsive when container resizes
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

  // Isolate mouse wheel inside chart so surrounding dashboard UI NEVER scrolls in tandem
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

  // Live tick update on the rightmost candle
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
  const openPositions = useMemo(
    () =>
      (snapshot?.positions ?? []).filter(
        (p) => p.brokerEpic === epic && p.status === 'OPEN' && p.environment === snapshot?.activeEnvironment
      ),
    [epic, snapshot?.activeEnvironment, snapshot?.positions]
  );

  const visibleSlice = useMemo(() => {
    if (!Array.isArray(mergedCandles) || mergedCandles.length === 0) return { data: [], startIndex: 0 };
    const clampedPan = Math.max(0, Math.min(Math.max(0, mergedCandles.length - 12), panOffset));
    const end = Math.max(12, mergedCandles.length - clampedPan);
    const start = Math.max(0, end - visibleCount);
    return { data: mergedCandles.slice(start, end), startIndex: start };
  }, [mergedCandles, panOffset, visibleCount]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = containerWidth || container.clientWidth;
    if (width <= 0) return;
    const h = height;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${h}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const isDark = theme === 'dark';
    const bgColor = isDark ? '#091522' : '#FFFFFF';
    const axisBg = isDark ? '#07101A' : '#F8FAFC';
    const gridColor = isDark ? 'rgba(30, 50, 72, 0.55)' : 'rgba(226, 232, 240, 0.85)';
    const textColor = isDark ? '#94A3B8' : '#475569';
    const upColor = isDark ? '#10B981' : '#16A34A';
    const downColor = isDark ? '#EF4444' : '#DC2626';
    const goldColor = isDark ? '#E5B85C' : '#C89222';
    const tealColor = isDark ? '#1CC8C8' : '#0D9488';

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, h);

    const slice = visibleSlice.data;
    if (slice.length === 0) {
      return;
    }

    const plotW = Math.max(100, width - PAD_LEFT - PAD_RIGHT);
    const hasVolume = slice.some((c) => typeof c.lastTradedVolume === 'number' && c.lastTradedVolume > 0);
    const volH = hasVolume ? Math.min(44, Math.floor((h - PAD_TOP - PAD_BOTTOM) * 0.16)) : 0;
    const totalInnerH = Math.max(80, h - PAD_TOP - PAD_BOTTOM);
    const plotH = Math.max(70, totalInnerH - (volH > 0 ? volH + 6 : 0));

    const allCloses = mergedCandles.map((c) => (priceSide === 'BID' ? c.closeBid : c.closeAsk));
    const smaArr = calcSMA(allCloses, indicatorCfg?.smaPeriod ?? 20);
    const emaFastArr = calcEMA(allCloses, indicatorCfg?.emaFast ?? 20);
    const emaSlowArr = calcEMA(allCloses, indicatorCfg?.emaSlow ?? 50);
    const bbArr = calcBB(allCloses, indicatorCfg?.bbPeriod ?? 20, indicatorCfg?.bbStdDev ?? 2.0);

    let baseMinP = Infinity;
    let baseMaxP = -Infinity;
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const hi = priceSide === 'BID' ? c.highBid : c.highAsk;
      const lo = priceSide === 'BID' ? c.lowBid : c.lowAsk;
      baseMinP = Math.min(baseMinP, lo);
      baseMaxP = Math.max(baseMaxP, hi);
      if (showBb) {
        const bb = bbArr[visibleSlice.startIndex + i];
        if (bb) {
          baseMinP = Math.min(baseMinP, bb.lower);
          baseMaxP = Math.max(baseMaxP, bb.upper);
        }
      }
    }

    const rawSpan = Math.max(0.000001, baseMaxP - baseMinP);
    const paddedSpan = rawSpan * 1.16;
    const centerBase = (baseMinP + baseMaxP) / 2;

    // Apply 2D vertical zoom and vertical pan when autoScale is released (or default 1x/0)
    const effectiveSpan = autoScale ? paddedSpan : paddedSpan / yZoom;
    const effectiveCenter = autoScale ? centerBase : centerBase + yPanRatio * paddedSpan;
    const minP = effectiveCenter - effectiveSpan / 2;
    const maxP = effectiveCenter + effectiveSpan / 2;

    const priceToY = (p: number) => PAD_TOP + ((maxP - p) / Math.max(1e-9, maxP - minP)) * plotH;
    const yToPrice = (y: number) => maxP - ((y - PAD_TOP) / plotH) * (maxP - minP);
    const stepX = plotW / slice.length;
    const candleW = Math.max(2, Math.min(14, stepX * 0.65));

    // Clip main plot + overlays so manual vertical/horizontal panning stays strictly inside plot frame
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_LEFT, PAD_TOP, plotW, totalInnerH);
    ctx.clip();

    // Horizontal & vertical grid lines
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

    // Bollinger Bands
    if (showBb) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(28, 200, 200, 0.4)' : 'rgba(13, 148, 136, 0.45)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      let startedU = false;
      for (let i = 0; i < slice.length; i++) {
        const bb = bbArr[visibleSlice.startIndex + i];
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
        const bb = bbArr[visibleSlice.startIndex + i];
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

    // Candlesticks
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const o = priceSide === 'BID' ? c.openBid : c.openAsk;
      const hi = priceSide === 'BID' ? c.highBid : c.highAsk;
      const lo = priceSide === 'BID' ? c.lowBid : c.lowAsk;
      const cl = priceSide === 'BID' ? c.closeBid : c.closeAsk;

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

    // Real Capital.com Volume Histogram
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
        const cl = priceSide === 'BID' ? c.closeBid : c.closeAsk;
        const o = priceSide === 'BID' ? c.openBid : c.openAsk;
        ctx.fillStyle =
          cl >= o
            ? isDark
              ? 'rgba(16, 185, 129, 0.32)'
              : 'rgba(22, 163, 74, 0.28)'
            : isDark
            ? 'rgba(239, 68, 68, 0.32)'
            : 'rgba(220, 38, 38, 0.28)';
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
        const val = arr[visibleSlice.startIndex + i];
        if (val === null) continue;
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

    if (showSma) drawLine(smaArr, goldColor);
    if (showEma) {
      drawLine(emaFastArr, tealColor);
      drawLine(emaSlowArr, isDark ? '#60A5FA' : '#2563EB');
    }

    // Open position Entry / SL / TP lines
    for (const pos of openPositions) {
      const drawLevel = (price: number | null, label: string, color: string) => {
        if (price === null || price < minP || price > maxP) return;
        const y = priceToY(price);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, y);
        ctx.lineTo(width - PAD_RIGHT, y);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.fillText(`${label} ${formatPrice(price)}`, PAD_LEFT + 6, y - 4);
        ctx.restore();
      };
      drawLevel(pos.entryPrice, `${pos.direction} ${pos.size}`, tealColor);
      drawLevel(pos.stopLoss, 'SL', downColor);
      drawLevel(pos.takeProfit, 'TP', upColor);
    }

    // Live Price Dashed Marker
    const latestPrice =
      liveQuote && (priceSide === 'BID' ? liveQuote.bid : liveQuote.ask);
    if (latestPrice !== undefined && latestPrice >= minP && latestPrice <= maxP) {
      const ly = priceToY(latestPrice);
      ctx.save();
      ctx.strokeStyle = 'rgba(28, 200, 200, 0.5)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, ly);
      ctx.lineTo(width - PAD_RIGHT, ly);
      ctx.stroke();
      ctx.restore();
    }

    // 2D Crosshair inside plot area
    if (hoverPos && hoverPos.x >= PAD_LEFT && hoverPos.x <= width - PAD_RIGHT && hoverPos.y >= PAD_TOP && hoverPos.y <= h - PAD_BOTTOM) {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(241,245,249,0.34)' : 'rgba(15,23,42,0.32)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverPos.x, PAD_TOP);
      ctx.lineTo(hoverPos.x, h - PAD_BOTTOM);
      ctx.moveTo(PAD_LEFT, hoverPos.y);
      ctx.lineTo(width - PAD_RIGHT, hoverPos.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end plot clip

    // Right Price Axis Strip
    ctx.fillStyle = axisBg;
    ctx.fillRect(width - PAD_RIGHT, 0, PAD_RIGHT, h - PAD_BOTTOM);
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(width - PAD_RIGHT, 0);
    ctx.lineTo(width - PAD_RIGHT, h - PAD_BOTTOM);
    ctx.stroke();

    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = textColor;
    for (let r = 0; r <= rows; r++) {
      const y = PAD_TOP + (plotH * r) / rows;
      const pVal = maxP - ((maxP - minP) * r) / rows;
      ctx.fillText(formatPrice(pVal), width - PAD_RIGHT + 6, y + 3);
    }

    // Highlighted Live Price Badge on Right Axis
    if (latestPrice !== undefined) {
      const ly = Math.max(PAD_TOP + 8, Math.min(h - PAD_BOTTOM - 8, priceToY(latestPrice)));
      ctx.fillStyle = tealColor;
      ctx.fillRect(width - PAD_RIGHT + 2, ly - 8, PAD_RIGHT - 4, 16);
      ctx.fillStyle = '#07101A';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(formatPrice(latestPrice), width - PAD_RIGHT + 6, ly + 3);
    }

    // Crosshair Y-Axis Price Pill
    if (hoverPos && hoverPos.y >= PAD_TOP && hoverPos.y <= h - PAD_BOTTOM) {
      const hoveredPrice = yToPrice(hoverPos.y);
      const hy = Math.max(PAD_TOP + 8, Math.min(h - PAD_BOTTOM - 8, hoverPos.y));
      ctx.fillStyle = goldColor;
      ctx.fillRect(width - PAD_RIGHT + 2, hy - 8, PAD_RIGHT - 4, 16);
      ctx.fillStyle = '#091522';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(formatPrice(hoveredPrice), width - PAD_RIGHT + 6, hy + 3);
    }

    // Bottom Time Axis Strip
    ctx.fillStyle = axisBg;
    ctx.fillRect(0, h - PAD_BOTTOM, width, PAD_BOTTOM);
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(0, h - PAD_BOTTOM);
    ctx.lineTo(width, h - PAD_BOTTOM);
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.font = '10px "JetBrains Mono", monospace';
    for (let i = 0; i < slice.length; i += labelEvery) {
      const dt = new Date(slice[i].timestamp);
      const lbl =
        selectedResolution === 'DAY'
          ? dt.toISOString().slice(5, 10)
          : dt.toISOString().slice(11, 16);
      const x = PAD_LEFT + i * stepX;
      ctx.fillText(lbl, x, h - 9);
    }

    // Crosshair X-Axis Timestamp Pill
    if (hoverPos && hoverPos.idx !== null && slice[hoverPos.idx]) {
      const dt = new Date(slice[hoverPos.idx].timestamp);
      const lbl = `${dt.toISOString().slice(5, 10)} ${dt.toISOString().slice(11, 16)}`;
      const pillW = 84;
      const px = Math.max(PAD_LEFT, Math.min(width - PAD_RIGHT - pillW, hoverPos.x - pillW / 2));
      ctx.fillStyle = goldColor;
      ctx.fillRect(px, h - PAD_BOTTOM + 2, pillW, PAD_BOTTOM - 4);
      ctx.fillStyle = '#091522';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(lbl, px + 5, h - 9);
    }
  }, [
    visibleSlice,
    mergedCandles,
    height,
    containerWidth,
    theme,
    priceSide,
    showSma,
    showEma,
    showBb,
    openPositions,
    indicatorCfg,
    selectedResolution,
    hoverPos,
    autoScale,
    yZoom,
    yPanRatio,
    liveQuote,
  ]);

  const inspectedCandle =
    hoverPos?.idx !== null && hoverPos?.idx !== undefined && visibleSlice.data[hoverPos.idx]
      ? visibleSlice.data[hoverPos.idx]
      : visibleSlice.data[visibleSlice.data.length - 1];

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

  const detectZone = (relX: number, relY: number, width: number, h: number): DragMode => {
    if (relX >= width - PAD_RIGHT) return 'PRICE_AXIS';
    if (relY >= h - PAD_BOTTOM) return 'TIME_AXIS';
    return 'PLOT';
  };

  const cursorClass =
    cursorZone === 'PRICE_AXIS'
      ? 'cursor-ns-resize'
      : cursorZone === 'TIME_AXIS'
      ? 'cursor-ew-resize'
      : isDragging
      ? 'cursor-grabbing'
      : 'cursor-crosshair';

  return (
    <div className="flex flex-col select-none">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-display font-semibold text-sm text-[var(--text-primary)] whitespace-nowrap">
            {epic}
          </span>
          <span className="text-xs text-[var(--text-muted)] font-mono whitespace-nowrap">
            {sourceLabel} · {priceSide}
          </span>
          {liveQuote && (
            <span className="text-xs font-mono tabular-nums text-[var(--accent-teal)] whitespace-nowrap">
              B {liveQuote.bid} / A {liveQuote.ask} · Spr {liveQuote.spread}
            </span>
          )}
          <InfoTip
            title="TradingView-Style Chart Controls"
            content="Drag inside chart to pan left, right, up, or down. Scroll wheel zooms time; drag the right price scale (or Shift+Wheel) to stretch/compress price. Drag the bottom time axis to rescale bars."
            dismissHint="Double-click the chart or click Reset/Auto to return to live bars."
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Timeframes */}
          <Tooltip
            title="Candle Resolution"
            content="Switch timeframe using authentic Capital.com completed and live bars."
          >
            <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setSelectedResolution(r.value)}
                  className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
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
          <Tooltip
            title="Bid / Ask Side"
            content="Toggle between Capital.com Bid (sell) and Ask (buy) candlestick prices."
          >
            <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
              {(['BID', 'ASK'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setPriceSide(side)}
                  className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                    priceSide === side
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {side}
                </button>
              ))}
            </div>
          </Tooltip>

          {/* Pan & Zoom Navigation Buttons */}
          <div className="flex items-center bg-[var(--bg-input)] rounded-md p-0.5 border border-[var(--border-subtle)]">
            <Tooltip title="Pan Left (Earlier)" content="Shift chart left into earlier historical bars.">
              <button
                type="button"
                onClick={() => panByBars(12)}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip title="Pan Right (Newer)" content="Shift chart right toward latest market price.">
              <button
                type="button"
                onClick={() => panByBars(-12)}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip title="Zoom Out" content="Show more candlesticks horizontally.">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => Math.min(280, Math.round(prev * 1.2)))}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip title="Zoom In" content="Focus closely on fewer recent candlesticks.">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => Math.max(14, Math.round(prev * 0.82)))}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip
              title="Auto-Scale Price Axis"
              content="Automatically fits high/low candles into view. Dragging vertically or scaling the price axis switches to manual mode."
              dismissHint="Click Auto to re-lock vertical auto-scaling."
            >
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
            </Tooltip>
            <Tooltip
              title="Reset Chart View"
              content="Resets zoom, vertical pan, and jumps straight to the newest live candle."
            >
              <button
                type="button"
                onClick={resetView}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--accent-gold)]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>

          {!compact && (
            <>
              <Tooltip
                title="Simple Moving Average"
                content="Plots SMA overlay from Indicator Defaults."
                dismissHint="Click SMA again to hide/put away this overlay."
              >
                <button
                  type="button"
                  onClick={() => setShowSma((v) => !v)}
                  className={`px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 ${
                    showSma
                      ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  SMA
                </button>
              </Tooltip>
              <Tooltip
                title="Exponential Moving Averages"
                content="Plots Fast & Slow EMA trend ribbons."
                dismissHint="Click EMA again to hide/put away this overlay."
              >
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
              </Tooltip>
              <Tooltip
                title="Bollinger Bands"
                content="Displays volatility envelope around SMA."
                dismissHint="Click BB again to hide/put away the bands."
              >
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
              </Tooltip>
              <Tooltip title="Export Chart Snapshot" content="Downloads a high-resolution PNG of the current chart.">
                <button
                  type="button"
                  onClick={handleExportPng}
                  className="p-1.5 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
              <Tooltip title="Refresh Bars" content="Fetches latest Capital.com bars immediately.">
                <button
                  type="button"
                  onClick={loadCandles}
                  className="p-1.5 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </Tooltip>
            </>
          )}
        </div>
      </div>

      {/* Fixed-height OHLCV strip — never resizes or shifts parent layout */}
      <div className="h-7 flex items-center justify-between gap-3 px-1 text-[11px] font-mono tabular-nums text-[var(--text-secondary)] overflow-hidden whitespace-nowrap">
        {inspectedCandle ? (
          <div className="flex items-center gap-3.5 overflow-hidden">
            <span className="truncate">
              {new Date(inspectedCandle.timestamp).toUTCString().slice(5, 22)} UTC
            </span>
            <span>
              O {formatPrice(priceSide === 'BID' ? inspectedCandle.openBid : inspectedCandle.openAsk)}
            </span>
            <span>
              H {formatPrice(priceSide === 'BID' ? inspectedCandle.highBid : inspectedCandle.highAsk)}
            </span>
            <span>
              L {formatPrice(priceSide === 'BID' ? inspectedCandle.lowBid : inspectedCandle.lowAsk)}
            </span>
            <span>
              C {formatPrice(priceSide === 'BID' ? inspectedCandle.closeBid : inspectedCandle.closeAsk)}
            </span>
            <span className="hidden sm:inline text-[var(--text-muted)]">
              Vol {inspectedCandle.lastTradedVolume ?? 'N/A'}
            </span>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">Awaiting real Capital.com OHLCV bars...</span>
        )}
        <span className="hidden md:inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] shrink-0">
          <Crosshair className="w-3 h-3" />
          {autoScale ? 'Auto-Scale' : `Manual Y ${yZoom.toFixed(1)}x`}
          {panOffset > 0 ? ` · -${panOffset} bars` : ' · Live'}
        </span>
      </div>

      {/* Strictly fixed-height, scroll-isolated Canvas Stage */}
      <div
        ref={containerRef}
        className={`relative w-full overflow-hidden rounded border border-[var(--border-subtle)] overscroll-contain touch-none ${cursorClass}`}
        style={{ height: `${height}px`, minHeight: `${height}px`, maxHeight: `${height}px` }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left;
          const relY = e.clientY - rect.top;
          const mode = detectZone(relX, relY, rect.width, rect.height);
          const plotW = Math.max(100, rect.width - PAD_LEFT - PAD_RIGHT);
          const plotH = Math.max(70, rect.height - PAD_TOP - PAD_BOTTOM);
          setIsDragging(true);
          dragRef.current = {
            mode,
            startX: e.clientX,
            startY: e.clientY,
            startPanOffset: panOffset,
            startVisibleCount: visibleCount,
            startYZoom: yZoom,
            startYPanRatio: yPanRatio,
            plotW,
            plotH,
            sliceLen: Math.max(1, visibleSlice.data.length),
          };
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          dragRef.current = null;
          setIsDragging(false);
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setIsDragging(false);
        }}
        onPointerLeave={() => {
          if (!dragRef.current) {
            setHoverPos(null);
          }
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left;
          const relY = e.clientY - rect.top;
          const plotW = Math.max(100, rect.width - PAD_LEFT - PAD_RIGHT);
          setCursorZone(detectZone(relX, relY, rect.width, rect.height));

          const drag = dragRef.current;
          if (drag) {
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (drag.mode === 'PLOT') {
              const stepX = drag.plotW / drag.sliceLen;
              const barDelta = Math.round(dx / Math.max(4, stepX));
              const maxOffset = Math.max(0, mergedCandles.length - 12);
              setPanOffset(Math.max(0, Math.min(maxOffset, drag.startPanOffset + barDelta)));
              if (Math.abs(dy) > 4 || !autoScale) {
                setAutoScale(false);
                // Dragging down moves viewport up (higher prices), dragging up moves lower prices
                const ratioShift = (dy / drag.plotH) / Math.max(0.25, drag.startYZoom);
                setYPanRatio(Math.max(-3, Math.min(3, drag.startYPanRatio + ratioShift)));
              }
            } else if (drag.mode === 'PRICE_AXIS') {
              setAutoScale(false);
              const factor = Math.exp(-dy / 140);
              setYZoom(Math.max(0.25, Math.min(4.5, Number((drag.startYZoom * factor).toFixed(3)))));
            } else if (drag.mode === 'TIME_AXIS') {
              const factor = Math.exp(-dx / 160);
              setVisibleCount(Math.max(14, Math.min(280, Math.round(drag.startVisibleCount * factor))));
            }
          }

          if (relX >= PAD_LEFT && relX <= rect.width - PAD_RIGHT && relY >= PAD_TOP && relY <= rect.height - PAD_BOTTOM) {
            const idx = Math.floor(((relX - PAD_LEFT) / plotW) * visibleSlice.data.length);
            setHoverPos({
              idx: idx >= 0 && idx < visibleSlice.data.length ? idx : null,
              x: relX,
              y: relY,
            });
          } else {
            setHoverPos(null);
          }
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const mode = detectZone(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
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
        {visibleSlice.data.length === 0 && (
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
}
