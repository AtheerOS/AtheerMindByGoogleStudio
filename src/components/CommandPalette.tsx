import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Star, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import {
  type AssetClass,
  type Instrument,
  type MarketQuote,
  NAV_ITEMS,
} from '../types/trading.ts';

type SearchCategory = 'ALL' | AssetClass;

const SEARCH_CATEGORIES: Array<{ id: SearchCategory; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'COMMODITY', label: 'Commodities' },
  { id: 'INDEX', label: 'Indices' },
  { id: 'CURRENCY', label: 'Forex' },
  { id: 'CRYPTO', label: 'Cryptos' },
  { id: 'EQUITY', label: 'Shares' },
  { id: 'ETF', label: 'ETF' },
  { id: 'BOND', label: 'Bonds' },
  { id: 'INTEREST_RATE', label: 'Interest rates' },
];

function categoryLabel(assetClass: AssetClass): string {
  switch (assetClass) {
    case 'COMMODITY':
      return 'Commodities';
    case 'INDEX':
      return 'Indices';
    case 'CURRENCY':
      return 'Forex';
    case 'CRYPTO':
      return 'Cryptos';
    case 'EQUITY':
      return 'Shares';
    case 'ETF':
      return 'ETF';
    case 'BOND':
      return 'Bonds';
    case 'INTEREST_RATE':
      return 'Interest rates';
  }
}

function monogramStyle(assetClass: AssetClass): string {
  switch (assetClass) {
    case 'COMMODITY':
      return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
    case 'INDEX':
      return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
    case 'CURRENCY':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'CRYPTO':
      return 'bg-orange-500/15 text-orange-400 border-orange-500/30';
    case 'EQUITY':
      return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30';
    case 'ETF':
      return 'bg-teal-500/15 text-teal-400 border-teal-500/30';
    case 'BOND':
      return 'bg-purple-500/15 text-purple-400 border-purple-500/30';
    case 'INTEREST_RATE':
      return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
  }
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    snapshot,
    screen,
    setScreen,
    setSelectedEpic,
    refreshSnapshot,
    runAction,
  } = useTrading();

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<SearchCategory>('ALL');
  const [remoteInstruments, setRemoteInstruments] = useState<Instrument[]>([]);
  const [remoteQuotes, setRemoteQuotes] = useState<Record<string, MarketQuote | undefined>>({});
  const [searching, setSearching] = useState(false);
  const [searchSource, setSearchSource] = useState<string>('');
  const [warning, setWarning] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (!commandPaletteOpen) {
      setQuery('');
      setCategory('ALL');
      setRemoteInstruments([]);
      setRemoteQuotes({});
      setWarning(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  // Debounced live search against the full Capital.com CFD index
  useEffect(() => {
    if (!commandPaletteOpen) return;
    const seq = ++reqSeqRef.current;
    setSearching(true);
    const delay = query.trim().length > 0 ? 220 : 60;
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchMarkets(query.trim(), category);
        if (reqSeqRef.current !== seq) return;
        setRemoteInstruments(Array.isArray(res?.instruments) ? res.instruments : []);
        setRemoteQuotes(res?.quotes && typeof res.quotes === 'object' ? res.quotes : {});
        setSearchSource(res?.source ?? '');
        setWarning(res?.warning ?? null);
      } catch (err) {
        if (reqSeqRef.current !== seq) return;
        setWarning(err instanceof Error ? err.message : 'Live Capital.com index query failed');
      } finally {
        if (reqSeqRef.current === seq) {
          setSearching(false);
        }
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [commandPaletteOpen, query, category]);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = snapshot?.instruments ?? [];
    return list.filter((i) => {
      if (category !== 'ALL' && i.assetClass !== category) return false;
      if (!q) return true;
      return (
        i.brokerEpic.toLowerCase().includes(q) ||
        i.displayName.toLowerCase().includes(q) ||
        i.assetClass.toLowerCase().includes(q) ||
        categoryLabel(i.assetClass).toLowerCase().includes(q)
      );
    });
  }, [query, category, snapshot?.instruments]);

  const instruments = useMemo(() => {
    const byEpic = new Map<string, Instrument>();
    for (const item of remoteInstruments) {
      byEpic.set(item.brokerEpic, item);
    }
    for (const item of localMatches) {
      if (!byEpic.has(item.brokerEpic)) {
        byEpic.set(item.brokerEpic, item);
      }
    }
    return Array.from(byEpic.values());
  }, [remoteInstruments, localMatches]);

  const matchingScreens = useMemo(() => {
    if (category !== 'ALL') return [];
    const q = query.trim().toLowerCase();
    return NAV_ITEMS.filter(
      (n) =>
        !q ||
        n.label.toLowerCase().includes(q) ||
        n.specRef.toLowerCase().includes(q) ||
        n.keywords.some((k) => k.includes(q))
    ).slice(0, q ? 6 : 4);
  }, [query, category]);

  if (!commandPaletteOpen) return null;

  const selectInstrument = (epic: string, targetScreen?: 'charting' | 'order_entry') => {
    setSelectedEpic(epic);
    if (targetScreen) {
      setScreen(targetScreen);
    } else if (screen !== 'order_entry' && screen !== 'charting' && screen !== 'ai_intelligence') {
      setScreen('charting');
    }
    setCommandPaletteOpen(false);
    // Hydrate real Capital.com dealing bounds (minDealSize, leverage, marginFactor) & stream immediately
    void api
      .getInstrumentDetails(epic)
      .then(() => refreshSnapshot())
      .catch(() => {});
  };

  const env = snapshot?.activeEnvironment ?? 'DEMO';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-start justify-center pt-12 sm:pt-16 px-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-3xl bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Search Header */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--accent-teal)] shrink-0" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search entire Capital.com CFD index (e.g. EURUSD, GOLD, BTCUSD, US500, AAPL, US10Y)..."
              className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {searching && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-teal)]" />
                Indexing
              </span>
            )}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(false)}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Close Symbol Search"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs (matching Capital.com CFD index classes) */}
        <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] flex items-center gap-1.5 overflow-x-auto">
          {SEARCH_CATEGORIES.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[var(--bg-surface)] border-[var(--accent-teal)] text-[var(--accent-teal)] font-semibold'
                    : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-input)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Status / Provenance Strip */}
        <div className="px-4 py-1.5 border-b border-[var(--border-subtle)]/70 flex items-center justify-between text-[11px] text-[var(--text-muted)] bg-[var(--bg-canvas)]/40">
          <span>
            Capital.com {env} CFD Index · <strong className="text-[var(--text-secondary)]">{instruments.length}</strong>{' '}
            {instruments.length === 1 ? 'instrument' : 'instruments'}
            {searchSource ? ` · ${searchSource}` : ''}
          </span>
          {warning ? (
            <span className="text-[var(--warning)] truncate max-w-[55%]">{warning}</span>
          ) : (
            <span className="font-mono hidden sm:inline">Esc to close · Enter or click to load real specs</span>
          )}
        </div>

        {/* Scrollable Results List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {instruments.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-[var(--text-muted)]">
              {searching
                ? 'Searching live Capital.com CFD markets...'
                : 'No Capital.com CFD instruments matched your search. Try another ticker or asset class.'}
            </div>
          ) : (
            <div className="p-2 space-y-0.5">
              {instruments.map((inst) => {
                const quote = remoteQuotes[inst.brokerEpic] ?? snapshot?.quotes[inst.brokerEpic];
                const knownInSnapshot = snapshot?.instruments.find(
                  (i) => i.brokerEpic === inst.brokerEpic
                );
                const badge = inst.brokerEpic.slice(0, 3).toUpperCase();
                return (
                  <div
                    key={inst.brokerEpic}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-md hover:bg-[var(--bg-surface-elevated)] transition-colors group"
                  >
                    <button
                      type="button"
                      onClick={() => selectInstrument(inst.brokerEpic)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div
                        className={`w-8 h-8 rounded border flex items-center justify-center font-mono text-[10px] font-bold shrink-0 ${monogramStyle(
                          inst.assetClass
                        )}`}
                      >
                        {badge}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-xs text-[var(--text-primary)]">
                            {inst.brokerEpic}
                          </span>
                          <span className="text-xs text-[var(--text-secondary)] truncate">
                            {inst.displayName}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                          <span>{categoryLabel(inst.assetClass)}</span>
                          <span>·</span>
                          <span className="font-mono">{inst.quoteCurrency}</span>
                          <span>·</span>
                          <span className="font-mono text-[var(--accent-teal)]">
                            {inst.spec.leverageMax}:1
                          </span>
                          <span>·</span>
                          <span
                            className={
                              inst.marketStatus === 'TRADEABLE'
                                ? 'text-[var(--positive)]'
                                : 'text-[var(--warning)]'
                            }
                          >
                            {inst.marketStatus}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right font-mono tabular-nums text-xs hidden sm:block min-w-[115px]">
                        {quote ? (
                          <div>
                            <span className="text-[var(--text-primary)]">{quote.bid}</span>
                            <span className="text-[var(--text-muted)] mx-1">/</span>
                            <span className="text-[var(--text-primary)]">{quote.ask}</span>
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)]">Select to stream</span>
                        )}
                      </div>

                      {knownInSnapshot && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void runAction(() => api.toggleWatchlist(knownInSnapshot.instrumentId));
                          }}
                          className={`p-1 rounded ${
                            knownInSnapshot.inWatchlist
                              ? 'text-[var(--accent-gold)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                          title={
                            knownInSnapshot.inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'
                          }
                        >
                          <Star
                            className="w-3.5 h-3.5"
                            fill={knownInSnapshot.inWatchlist ? 'currentColor' : 'none'}
                          />
                        </button>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => selectInstrument(inst.brokerEpic, 'charting')}
                          className="px-2 py-1 text-[11px] rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
                        >
                          Chart
                        </button>
                        <button
                          type="button"
                          onClick={() => selectInstrument(inst.brokerEpic, 'order_entry')}
                          className="px-2.5 py-1 text-[11px] rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold whitespace-nowrap"
                        >
                          Trade
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {matchingScreens.length > 0 && (
            <div className="p-2 bg-[var(--bg-surface-elevated)]/40">
              <div className="px-2 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                Workstation Screens
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {matchingScreens.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setScreen(item.id);
                      setCommandPaletteOpen(false);
                    }}
                    className="flex items-center justify-between px-3 py-1.5 rounded text-left text-xs hover:bg-[var(--bg-surface-elevated)]"
                  >
                    <span className="font-medium text-[var(--text-primary)] truncate">{item.label}</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0 ml-2">
                      {item.specRef}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
