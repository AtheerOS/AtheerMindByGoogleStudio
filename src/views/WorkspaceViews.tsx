import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { CandlestickChart } from '../components/CandlestickChart.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type { AssetClass } from '../types/trading.ts';

export function OverviewView() {
  const { snapshot, selectedEpic, setScreen, setSelectedEpic, runAction } = useTrading();
  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const account = snapshot.accounts.find((a) => a.environment === env) ?? snapshot.accounts[0];
  const subAccounts = account?.subAccounts ?? [];
  const totalEnvEquity =
    subAccounts.length > 0
      ? subAccounts.reduce((sum, sa) => sum + (sa.equity ?? sa.balance + sa.profitLoss), 0)
      : account?.equity ?? 0;
  const openPositions = snapshot.positions.filter(
    (p) => p.environment === env && p.status === 'OPEN'
  );
  const policy = snapshot.riskPolicy[env];
  const marginPct =
    account && account.equity > 0
      ? ((account.availableMargin / account.equity) * 100).toFixed(1)
      : '0.0';
  const utilPct =
    account && account.equity > 0
      ? ((account.usedMargin / account.equity) * 100).toFixed(1)
      : '0.0';
  const totalPnlToday = (account?.realizedPnlToday ?? 0) + (account?.unrealizedPnl ?? 0);

  const watchInstruments = snapshot.instruments.filter((i) => i.inWatchlist);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Overview Dashboard</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            {env} Environment · {account?.accountName}
            {subAccounts.length > 1
              ? ` (${subAccounts.length} synchronized sub-accounts · Total $${totalEnvEquity.toFixed(2)})`
              : ''}{' '}
            · Mode {snapshot.activeMode}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subAccounts.length > 1 && (env === 'PAPER' || snapshot.vaultStatus[env]?.sessionActive) && (
            <select
              value={account?.accountId ?? ''}
              onChange={(e) => {
                const chosen = subAccounts.find((s) => s.accountId === e.target.value);
                void runAction(
                  () => api.switchSubAccount(env, e.target.value),
                  `Switched ${env} to ${chosen?.accountName ?? e.target.value}`
                );
              }}
              className="px-3 py-2 text-xs font-mono rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
              {subAccounts.map((sa) => (
                <option key={sa.accountId} value={sa.accountId}>
                  {sa.accountName} (${(sa.equity ?? sa.balance).toFixed(2)})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setScreen('trading_workspace')}
            className="px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            Open Trading Workspace
          </button>
          <button
            type="button"
            onClick={() => setScreen('order_entry')}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            New Order Ticket
          </button>
        </div>
      </div>

      {env !== 'PAPER' && !snapshot.vaultStatus[env].sessionActive && (
        <div className="bg-[var(--bg-surface)] border border-[var(--warning)]/50 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-[var(--warning)]">
              Capital.com {env} Session Disconnected
            </div>
            <div className="text-[var(--text-secondary)] mt-0.5">
              All quotes, balances, charts, and orders come directly from Capital.com with zero synthetic data. Authenticate your {env} API credentials to stream live markets.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScreen('api_credentials')}
            className="px-3.5 py-2 rounded-md font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] shrink-0"
          >
            Connect Capital.com Vault
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Account Equity</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            ${(account?.equity ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono">
            Balance ${(account?.balance ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} · {account?.currency}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Today P&L (Realized + Open)</div>
          <div
            className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
              totalPnlToday >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
            }`}
          >
            {totalPnlToday >= 0 ? '+' : ''}${totalPnlToday.toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
            Unrealized {account && account.unrealizedPnl >= 0 ? '+' : ''}$
            {(account?.unrealizedPnl ?? 0).toFixed(2)}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Open Positions</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {String(openPositions.length).padStart(2, '0')}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono">
            Cap {policy.maxConcurrentPositions} concurrent · {policy.maxRiskPerTradePct}% risk/trade
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Free Margin & Utilization</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{marginPct}%</div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
            Used {utilPct}% · Min reserve {policy.marginReserveMinPct}%
          </div>
        </div>
      </div>

      {/* Main Split: Chart Preview + Market Watch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 flex flex-col">
          <CandlestickChart epic={selectedEpic} height={290} compact />
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <h2 className="font-display text-sm font-semibold">Market Overview</h2>
            <button
              type="button"
              onClick={() => setScreen('market_watch')}
              className="text-xs text-[var(--accent-teal)] hover:underline"
            >
              All Markets
            </button>
          </div>
          <div className="overflow-x-auto flex-1 mt-2">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                  <th className="py-2 font-medium">Instrument</th>
                  <th className="py-2 font-medium text-right">Bid</th>
                  <th className="py-2 font-medium text-right">Ask</th>
                  <th className="py-2 font-medium text-right">24h</th>
                </tr>
              </thead>
              <tbody>
                {watchInstruments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-[var(--text-muted)]">
                      No watchlist CFDs loaded yet. Connect Capital.com API or sync Capital.com CFDs.
                    </td>
                  </tr>
                ) : (
                  watchInstruments.map((inst) => {
                    const q = snapshot.quotes[inst.brokerEpic];
                    return (
                      <tr
                        key={inst.instrumentId}
                        onClick={() => setSelectedEpic(inst.brokerEpic)}
                        className="cursor-pointer border-b border-[var(--border-subtle)]/50 hover:bg-[var(--bg-surface-elevated)]"
                      >
                        <td className="py-2.5">
                          <div className="font-medium text-[var(--text-primary)]">{inst.brokerEpic}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {inst.assetClass} · {inst.contractType}
                          </div>
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{q?.bid ?? '—'}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{q?.ask ?? '—'}</td>
                        <td
                          className={`py-2.5 text-right font-mono tabular-nums ${
                            (q?.changePct24h ?? 0) >= 0
                              ? 'text-[var(--positive)]'
                              : 'text-[var(--negative)]'
                          }`}
                        >
                          {q ? `${q.changePct24h >= 0 ? '+' : ''}${q.changePct24h}%` : '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Bottom Split: Open Positions + Operational Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <h2 className="font-display text-sm font-semibold">Open Positions ({env})</h2>
            <button
              type="button"
              onClick={() => setScreen('positions')}
              className="text-xs text-[var(--accent-teal)] hover:underline"
            >
              Manage Positions
            </button>
          </div>
          {openPositions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No open positions in {env}. Open Order Entry to submit a risk-checked trade.
            </div>
          ) : (
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                    <th className="py-2 font-medium">Instrument</th>
                    <th className="py-2 font-medium">Account</th>
                    <th className="py-2 font-medium">Side</th>
                    <th className="py-2 font-medium text-right">Size</th>
                    <th className="py-2 font-medium text-right">Entry</th>
                    <th className="py-2 font-medium text-right">Unrealized P&L</th>
                    <th className="py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {openPositions.map((pos) => {
                    const posSubName =
                      pos.accountName ??
                      subAccounts.find((s) => s.accountId === pos.accountId)?.accountName ??
                      account?.accountName ??
                      pos.accountId;
                    return (
                    <tr key={pos.positionId} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2.5 font-medium">{pos.brokerEpic}</td>
                      <td className="py-2.5 text-[11px] font-mono text-[var(--text-secondary)]">
                        {posSubName}
                      </td>
                      <td
                        className={`py-2.5 font-mono font-semibold ${
                          pos.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {pos.direction}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{pos.size}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{pos.entryPrice}</td>
                      <td
                        className={`py-2.5 text-right font-mono tabular-nums ${
                          pos.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => runAction(() => api.closePosition(pos.positionId), `Closed ${pos.brokerEpic}`)}
                          className="px-2.5 py-1 text-[11px] rounded border border-[var(--border-strong)] hover:border-[var(--negative)] hover:text-[var(--negative)]"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <h2 className="font-display text-sm font-semibold">Operational Attention</h2>
            <button
              type="button"
              onClick={() => setScreen('system_health')}
              className="text-xs text-[var(--accent-teal)] hover:underline"
            >
              System Health
            </button>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] mt-1">
            {snapshot.serviceHealth.slice(0, 5).map((svc) => (
              <div key={svc.service} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium truncate">{svc.service}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{svc.detail}</div>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold shrink-0 ${
                    svc.status === 'HEALTHY'
                      ? 'text-[var(--positive)]'
                      : svc.status === 'DEGRADED'
                      ? 'text-[var(--negative)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {svc.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type CfdCategory = 'ALL' | AssetClass;

const CFD_CATEGORY_TABS: Array<{ id: CfdCategory; label: string }> = [
  { id: 'ALL', label: 'All CFDs' },
  { id: 'COMMODITY', label: 'Commodity CFDs' },
  { id: 'CRYPTO', label: 'Crypto CFDs' },
  { id: 'INTEREST_RATE', label: 'Interest Rate CFDs' },
  { id: 'CURRENCY', label: 'Currency CFDs' },
  { id: 'INDEX', label: 'Index CFDs' },
  { id: 'EQUITY', label: 'Share CFDs' },
  { id: 'BOND', label: 'Bond CFDs' },
  { id: 'ETF', label: 'ETF CFDs' },
];

function formatAssetClassLabel(assetClass: AssetClass): string {
  switch (assetClass) {
    case 'COMMODITY':
      return 'Commodities';
    case 'CRYPTO':
      return 'Crypto';
    case 'INTEREST_RATE':
      return 'Interest Rates';
    case 'CURRENCY':
      return 'Currencies';
    case 'INDEX':
      return 'Indices';
    case 'EQUITY':
      return 'Shares';
    case 'BOND':
      return 'Bonds';
    case 'ETF':
      return 'ETFs';
  }
}

type MarketWatchColId =
  | 'WATCH'
  | 'EPIC'
  | 'CLASS'
  | 'BID'
  | 'ASK'
  | 'SPREAD'
  | 'LEVERAGE'
  | 'VOLUME'
  | 'SYNTH_CVD'
  | 'CHANGE'
  | 'STATUS'
  | 'ACTIONS';

interface MarketWatchColPref {
  id: MarketWatchColId;
  label: string;
  visible: boolean;
  alignRight?: boolean;
}

const DEFAULT_MW_COLS: MarketWatchColPref[] = [
  { id: 'WATCH', label: 'Watch', visible: true },
  { id: 'EPIC', label: 'Epic / Instrument', visible: true },
  { id: 'CLASS', label: 'Asset Class / Wrapper', visible: true },
  { id: 'BID', label: 'Bid', visible: true, alignRight: true },
  { id: 'ASK', label: 'Ask', visible: true, alignRight: true },
  { id: 'SPREAD', label: 'Spread', visible: true, alignRight: true },
  { id: 'LEVERAGE', label: 'Lev / Margin', visible: true, alignRight: true },
  { id: 'VOLUME', label: 'Volume', visible: true, alignRight: true },
  { id: 'SYNTH_CVD', label: 'Synth CVD', visible: true, alignRight: true },
  { id: 'CHANGE', label: '24h', visible: true, alignRight: true },
  { id: 'STATUS', label: 'Status', visible: true },
  { id: 'ACTIONS', label: 'Actions', visible: true, alignRight: true },
];

const MW_STORAGE_KEY = 'atheer_market_watch_cols_v4';

export function MarketWatchView() {
  const {
    snapshot,
    selectedEpic,
    setSelectedEpic,
    setScreen,
    setCommandPaletteOpen,
    runAction,
    safeCopyText,
  } = useTrading();
  const [filter, setFilter] = useState<'ALL' | 'WATCHLIST'>('ALL');
  const [category, setCategory] = useState<CfdCategory>('ALL');
  const [search, setSearch] = useState('');
  const [customiseOpen, setCustomiseOpen] = useState(false);
  const [rowDensity, setRowDensity] = useState<'compact' | 'comfortable'>(() => {
    try {
      const raw = localStorage.getItem(MW_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { density?: string };
        return parsed.density === 'compact' ? 'compact' : 'comfortable';
      }
    } catch {
      // ignore storage errors
    }
    return 'comfortable';
  });
  const [columns, setColumns] = useState<MarketWatchColPref[]>(() => {
    try {
      const raw = localStorage.getItem(MW_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { cols?: MarketWatchColPref[] };
        if (Array.isArray(parsed.cols) && parsed.cols.length === DEFAULT_MW_COLS.length) {
          return parsed.cols;
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_MW_COLS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        MW_STORAGE_KEY,
        JSON.stringify({ density: rowDensity, cols: columns })
      );
    } catch {
      // ignore storage errors
    }
  }, [rowDensity, columns]);

  const counts = useMemo(() => {
    const instruments = snapshot?.instruments ?? [];
    const map: Record<string, number> = { ALL: instruments.length };
    for (const inst of instruments) {
      map[inst.assetClass] = (map[inst.assetClass] || 0) + 1;
    }
    return map;
  }, [snapshot?.instruments]);

  if (!snapshot) return null;

  const visibleColumns = columns.filter((c) => c.visible);
  const cellPad = rowDensity === 'compact' ? 'py-1.5 px-2.5' : 'py-2.5 px-3';

  const moveColumn = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= columns.length) return;
    setColumns((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rows = snapshot.instruments.filter((inst) => {
    if (filter === 'WATCHLIST' && !inst.inWatchlist) return false;
    if (category !== 'ALL' && inst.assetClass !== category) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      inst.brokerEpic.toLowerCase().includes(q) ||
      inst.displayName.toLowerCase().includes(q) ||
      inst.assetClass.toLowerCase().includes(q) ||
      formatAssetClassLabel(inst.assetClass).toLowerCase().includes(q)
    );
  });

  const exportCsv = () => {
    const header = 'Epic,Name,AssetClass,Category,ContractType,Provider,Bid,Ask,Spread,SynthCVD,Status';
    const lines = rows.map((i) => {
      const q = snapshot.quotes[i.brokerEpic];
      const flow = snapshot.syntheticFlow?.[i.brokerEpic];
      return `${i.brokerEpic},"${i.displayName}",${i.assetClass},"${formatAssetClassLabel(i.assetClass)}",${i.contractType},Capital.com,${q?.bid ?? ''},${q?.ask ?? ''},${q?.spread ?? ''},${flow ? flow.synthCvd.toFixed(2) : ''},${i.marketStatus}`;
    });
    safeCopyText('Capital.com CFDs CSV', [header, ...lines].join('\n'));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Capital.com CFDs — Market Watch</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Exclusive Capital.com CFD bid/ask quotes across {rows.length} of {snapshot.instruments.length} live CFD instruments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCustomiseOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-gold)] whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
            Customise
          </button>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] bg-[var(--bg-surface)] hover:bg-[var(--accent-teal)]/10 whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" />
            Search Full Index
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy CSV
          </button>
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.syncInstruments(search.trim() || undefined, category === 'ALL' ? 'CFD' : category),
                'Refreshed Capital.com CFDs'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync Capital.com CFDs
          </button>
        </div>
      </div>

      <div className="space-y-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[var(--bg-input)] p-1 rounded-md border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                filter === 'ALL'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              All CFDs ({snapshot.instruments.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('WATCHLIST')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                filter === 'WATCHLIST'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Watchlist ({snapshot.instruments.filter((i) => i.inWatchlist).length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter CFD epic, name, or asset class..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-teal)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]/60">
          {CFD_CATEGORY_TABS.map((tab) => {
            const count = counts[tab.id] ?? 0;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                  active
                    ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-teal)] text-[var(--accent-teal)]'
                    : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label} <span className="font-mono opacity-75">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                {visibleColumns.map((col) => (
                  <th
                    key={col.id}
                    className={`${cellPad} font-medium ${col.alignRight ? 'text-right' : ''} whitespace-nowrap`}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, visibleColumns.length)}
                    className="py-10 text-center text-[var(--text-muted)]"
                  >
                    No Capital.com CFDs match the current filter. Connect API Vault and click Sync Capital.com CFDs to load real CFD markets.
                  </td>
                </tr>
              ) : (
                rows.map((inst) => {
                  const q = snapshot.quotes[inst.brokerEpic];
                  const flow = snapshot.syntheticFlow?.[inst.brokerEpic];
                  return (
                    <tr
                      key={inst.instrumentId}
                      className={`border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-surface-elevated)]/60 ${
                        selectedEpic === inst.brokerEpic ? 'bg-[var(--bg-surface-elevated)]' : ''
                      }`}
                    >
                      {visibleColumns.map((col) => {
                        switch (col.id) {
                          case 'WATCH':
                            return (
                              <td key={col.id} className={cellPad}>
                                <button
                                  type="button"
                                  onClick={() => runAction(() => api.toggleWatchlist(inst.instrumentId))}
                                  className={
                                    inst.inWatchlist ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]'
                                  }
                                >
                                  <Star className="w-4 h-4" fill={inst.inWatchlist ? 'currentColor' : 'none'} />
                                </button>
                              </td>
                            );
                          case 'EPIC':
                            return (
                              <td key={col.id} className={cellPad}>
                                <div className="font-semibold text-[var(--text-primary)]">{inst.brokerEpic}</div>
                                <div className="text-[11px] text-[var(--text-muted)]">{inst.displayName}</div>
                              </td>
                            );
                          case 'CLASS':
                            return (
                              <td key={col.id} className={`${cellPad} text-[var(--text-secondary)]`}>
                                {formatAssetClassLabel(inst.assetClass)} · {inst.contractType}
                              </td>
                            );
                          case 'BID':
                            return (
                              <td key={col.id} className={`${cellPad} text-right font-mono tabular-nums min-w-[10ch]`}>
                                {q?.bid ?? '—'}
                              </td>
                            );
                          case 'ASK':
                            return (
                              <td key={col.id} className={`${cellPad} text-right font-mono tabular-nums min-w-[10ch]`}>
                                {q?.ask ?? '—'}
                              </td>
                            );
                          case 'SPREAD':
                            return (
                              <td
                                key={col.id}
                                className={`${cellPad} text-right font-mono tabular-nums min-w-[9ch] text-[var(--text-secondary)]`}
                              >
                                {q?.spread ?? '—'}
                              </td>
                            );
                          case 'LEVERAGE':
                            return (
                              <td key={col.id} className={`${cellPad} text-right font-mono tabular-nums min-w-[12ch] text-[11px]`}>
                                {inst.spec.leverageMax}:1 ({inst.spec.marginFactorPct.toFixed(2)}%)
                              </td>
                            );
                          case 'VOLUME':
                            return (
                              <td
                                key={col.id}
                                className={`${cellPad} text-right font-mono tabular-nums min-w-[9ch] text-[11px] text-[var(--text-secondary)]`}
                              >
                                {q?.lastTradedVolume != null ? q.lastTradedVolume : '—'}
                              </td>
                            );
                          case 'SYNTH_CVD':
                            return (
                              <td
                                key={col.id}
                                className={`${cellPad} text-right font-mono tabular-nums min-w-[9ch] text-[11px] ${
                                  !flow
                                    ? 'text-[var(--text-muted)]'
                                    : flow.synthCvd >= 0
                                    ? 'text-[var(--positive)]'
                                    : 'text-[var(--negative)]'
                                }`}
                              >
                                {flow ? `${flow.synthCvd >= 0 ? '+' : ''}${flow.synthCvd.toFixed(1)}` : '—'}
                              </td>
                            );
                          case 'CHANGE':
                            return (
                              <td
                                key={col.id}
                                className={`${cellPad} text-right font-mono tabular-nums min-w-[8ch] ${
                                  (q?.changePct24h ?? 0) >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                                }`}
                              >
                                {q ? `${q.changePct24h >= 0 ? '+' : ''}${q.changePct24h.toFixed(2)}%` : '—'}
                              </td>
                            );
                          case 'STATUS':
                            return (
                              <td key={col.id} className={`${cellPad} font-mono text-[11px]`}>
                                <span
                                  className={
                                    inst.marketStatus === 'TRADEABLE'
                                      ? 'text-[var(--positive)]'
                                      : 'text-[var(--warning)]'
                                  }
                                >
                                  {inst.marketStatus}
                                </span>
                              </td>
                            );
                          case 'ACTIONS':
                            return (
                              <td key={col.id} className={`${cellPad} text-right space-x-2 whitespace-nowrap`}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedEpic(inst.brokerEpic);
                                    setScreen('ai_intelligence');
                                  }}
                                  className="px-2 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                                >
                                  Chart
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedEpic(inst.brokerEpic);
                                    setScreen('order_entry');
                                  }}
                                  className="px-2.5 py-1 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-medium"
                                >
                                  Trade
                                </button>
                              </td>
                            );
                        }
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customise Slide-Out Right Drawer */}
      {customiseOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] flex flex-col shadow-2xl">
            <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <div className="font-display text-sm font-semibold">Customise Market Watch</div>
              <button
                type="button"
                onClick={() => setCustomiseOpen(false)}
                aria-label="Close Customise Drawer"
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div>
                <div className="font-mono text-[10px] uppercase text-[var(--text-muted)] mb-2">
                  Row Density
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['comfortable', 'compact'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setRowDensity(d)}
                      className={`py-2 rounded border font-mono capitalize ${
                        rowDensity === d
                          ? 'border-[var(--accent-teal)] text-[var(--accent-teal)] bg-[var(--bg-surface-elevated)] font-semibold'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    Columns &amp; Order
                  </span>
                  <button
                    type="button"
                    onClick={() => setColumns(DEFAULT_MW_COLS)}
                    className="text-[11px] font-mono text-[var(--accent-teal)] hover:underline"
                  >
                    Reset Default
                  </button>
                </div>
                <div className="space-y-1.5">
                  {columns.map((col, idx) => (
                    <div
                      key={col.id}
                      className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                    >
                      <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={col.visible}
                          onChange={(e) =>
                            setColumns((prev) =>
                              prev.map((c) =>
                                c.id === col.id ? { ...c, visible: e.target.checked } : c
                              )
                            )
                          }
                        />
                        <span className="truncate">{col.label}</span>
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveColumn(idx, -1)}
                          aria-label={`Move ${col.label} up`}
                          className="p-1 rounded border border-[var(--border-subtle)] disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === columns.length - 1}
                          onClick={() => moveColumn(idx, 1)}
                          aria-label={`Move ${col.label} down`}
                          className="p-1 rounded border border-[var(--border-subtle)] disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdvancedChartingView() {
  const {
    snapshot,
    selectedEpic,
    setSelectedEpic,
    setScreen,
    setCommandPaletteOpen,
    zenMode,
    toggleZenMode,
  } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Advanced Charting</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Side-explicit Bid/Ask candlesticks, indicator studies, and broker position overlays.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] bg-[var(--bg-surface)] hover:bg-[var(--accent-teal)]/10 whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" />
            Search CFDs
          </button>
          {snapshot.instruments.length > 0 ? (
            <select
              value={selectedEpic}
              onChange={(e) => setSelectedEpic(e.target.value)}
              className="px-3 py-1.5 text-xs font-mono rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
            >
              {snapshot.instruments.map((i) => (
                <option key={i.instrumentId} value={i.brokerEpic}>
                  {i.brokerEpic} — {i.displayName}
                </option>
              ))}
            </select>
          ) : (
            <button
              type="button"
              onClick={() => setScreen('api_credentials')}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)]"
            >
              Connect API Vault
            </button>
          )}
          <button
            type="button"
            onClick={toggleZenMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-gold)] whitespace-nowrap"
          >
            {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {zenMode ? 'Exit Zen' : 'Zen Chart'}
          </button>
          <button
            type="button"
            disabled={snapshot.instruments.length === 0}
            onClick={() => setScreen('order_entry')}
            className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40 whitespace-nowrap"
          >
            Trade {selectedEpic}
          </button>
        </div>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
        <CandlestickChart epic={snapshot.instruments.length > 0 ? selectedEpic : ''} height={zenMode ? 680 : 500} />
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
        <span>
          Chart Data Provenance: Source {snapshot.quotes[selectedEpic]?.source ?? snapshot.activeMode} · Volume labeled VOLUME_UNCLASSIFIED unless exchange-verified · No synthetic Level II depth displayed.
        </span>
        <span className="font-mono text-[var(--text-muted)]">
          Drag plot to pan 2D · Wheel or drag bottom axis to zoom X · Drag price scale (or Shift+Wheel) to zoom Y · Double-click to reset
        </span>
      </div>
    </div>
  );
}

export function WorkspaceManagerView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const [newName, setNewName] = useState('');

  if (!snapshot) return null;

  const createPreset = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const base = snapshot.workspaces[0];
    const layoutId = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const res = await runAction(
      () =>
        api.saveWorkspace({
          ...base,
          layoutId,
          name: trimmed,
          description: 'Custom operator workspace preset',
          isDefault: false,
          updatedAt: new Date().toISOString(),
        }),
      `Created workspace "${trimmed}"`
    );
    if (res) {
      setNewName('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Workspace Manager</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Manage, activate, and customize saved multi-panel workstation layouts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New workspace name..."
            className="px-3 py-1.5 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] outline-none"
          />
          <button
            type="button"
            onClick={createPreset}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            Create Layout
          </button>
        </div>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
              <th className="py-2.5 px-4 font-medium">Workspace Name</th>
              <th className="py-2.5 px-4 font-medium">Description</th>
              <th className="py-2.5 px-4 font-medium text-right">Widgets</th>
              <th className="py-2.5 px-4 font-medium">Updated</th>
              <th className="py-2.5 px-4 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.workspaces.map((ws) => {
              const active = ws.layoutId === snapshot.activeWorkspaceId;
              return (
                <tr key={ws.layoutId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-3 px-4 font-semibold">
                    {ws.name}
                    {active && (
                      <span className="ml-2 font-mono text-[10px] text-[var(--accent-gold)]">ACTIVE</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-[var(--text-secondary)]">{ws.description}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{ws.widgets.length}</td>
                  <td className="py-3 px-4 font-mono text-[var(--text-muted)]">
                    {new Date(ws.updatedAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        runAction(() => api.activateWorkspace(ws.layoutId), `Activated "${ws.name}"`);
                        setScreen('trading_workspace');
                      }}
                      className="px-2.5 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        runAction(() => api.activateWorkspace(ws.layoutId));
                        setScreen('workspace_editor');
                      }}
                      className="px-2.5 py-1 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                    >
                      Edit Drag & Dock
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
