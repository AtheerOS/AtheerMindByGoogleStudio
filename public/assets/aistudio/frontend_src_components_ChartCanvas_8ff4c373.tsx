import React, { useEffect, useRef } from 'react';
import { createChart, ColorType, IChartApi, ISeriesApi, CandlestickData } from 'lightweight-charts';

interface TradeLevels {
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  direction?: 'BUY' | 'SELL';
}

interface ChartCanvasProps {
  candles: CandlestickData[];
  symbol: string;
  decimalPlaces?: number;
  activeTrade?: TradeLevels | null;
}

export const ChartCanvas: React.FC<ChartCanvasProps> = ({
  candles,
  symbol,
  decimalPlaces = 3,
  activeTrade,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    // 1. تهيئة الشارت بالهوية البصرية الداكنة (Institutional Dark Theme)
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E14' },
        textColor: '#94A3B8',
      },
      grid: {
        vertLines: { color: '#1E293B', style: 1 },
        horzLines: { color: '#1E293B', style: 1 },
      },
      crosshair: {
        mode: 1,
      },
      rightPriceScale: {
        borderColor: '#1E293B',
      },
      timeScale: {
        borderColor: '#1E293B',
        timeVisible: true,
        secondsVisible: true,
      },
      width: chartContainerRef.current.clientWidth,
      height: chartContainerRef.current.clientHeight,
    });

    // 2. إضافة سلسلة الشموع اليابانية بدقة 3 منازل عشرية للنفط
    const candlestickSeries = chart.addCandlestickSeries({
      upColor: '#10B981',       // أخضر زمردي للشموع الصاعدة
      downColor: '#F43F5E',     // أحمر قرمزي للشموع الهابطة
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#F43F5E',
      priceFormat: {
        type: 'price',
        precision: decimalPlaces,
        minMove: Number((1 / Math.pow(10, decimalPlaces)).toFixed(decimalPlaces)),
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candlestickSeries;

    // 3. استجابة تلقائية لتغيير حجم الشاشة (عند طي القوائم أو تفعيل Zen Mode)
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: chartContainerRef.current.clientHeight,
        });
      }
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, [decimalPlaces]);

  // 4. تحديث الشموع لحظياً
  useEffect(() => {
    if (candleSeriesRef.current && candles.length > 0) {
      candleSeriesRef.current.setData(candles);
    }
  }, [candles]);

  // 5. رسم خطوط الصفقة المفتوحة (الدخول، الوقف، الهدف) على الشارت
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || !activeTrade) return;

    const lines: any[] = [];
    if (activeTrade.entryPrice) {
      lines.push(
        series.createPriceLine({
          price: activeTrade.entryPrice,
          color: '#38BDF8',
          lineWidth: 2,
          lineStyle: 0,
          axisLabelVisible: true,
          title: `دخول (${activeTrade.direction})`,
        })
      );
    }
    if (activeTrade.stopLoss) {
      lines.push(
        series.createPriceLine({
          price: activeTrade.stopLoss,
          color: '#F43F5E',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'وقف الخسارة (SL)',
        })
      );
    }
    if (activeTrade.takeProfit) {
      lines.push(
        series.createPriceLine({
          price: activeTrade.takeProfit,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'الهدف (TP)',
        })
      );
    }

    return () => {
      lines.forEach((line) => series.removePriceLine(line));
    };
  }, [activeTrade]);

  return (
    <div className="relative w-full h-full">
      {/* شارة اسم الأصل والفريم أعلى يسار الشارت */}
      <div className="absolute top-3 right-4 z-10 flex items-center gap-2 bg-[#111622]/80 backdrop-blur-sm px-3 py-1 rounded-md border border-slate-800 pointer-events-none">
        <span className="font-mono font-bold text-sm text-emerald-400">{symbol}</span>
        <span className="text-xs text-slate-400">• 1M Live Feed</span>
      </div>
      <div ref={chartContainerRef} className="w-full h-full" />
    </div>
  );
};
