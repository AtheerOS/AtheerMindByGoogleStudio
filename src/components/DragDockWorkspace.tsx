import React, { useEffect, useMemo, useState } from 'react';
import {
  FileCode2,
  GripVertical,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Pin,
  Play,
  Plus,
  Save,
  Square,
  X,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { saveCloudWorkspaceLayout } from '../lib/firebase.ts';
import { api } from '../services/apiClient.ts';
import type {
  WorkspaceLayout,
  WorkspaceWidgetConfig,
} from '../types/trading.ts';
import { CandlestickChart } from './CandlestickChart.tsx';
import { SkillEditor } from './SkillEditor.tsx';
import { InfoTip, Tooltip } from './Tooltip.tsx';

const WIDGET_LIBRARY: Array<{
  type: WorkspaceWidgetConfig['type'];
  title: string;
  defaultZone: WorkspaceWidgetConfig['zone'];
}> = [
  { type: 'MARKET_WATCH', title: 'Market Watch', defaultZone: 'left' },
  { type: 'CHART', title: 'Price Chart', defaultZone: 'center' },
  { type: 'ORDER_TICKET', title: 'Quick Order Ticket', defaultZone: 'right' },
  { type: 'POSITIONS', title: 'Open Positions', defaultZone: 'bottom' },
  { type: 'SIGNALS', title: 'Strategy Signals', defaultZone: 'bottom' },
  { type: 'RISK_SUMMARY', title: 'Risk Guardrails', defaultZone: 'right' },
  { type: 'EXECUTION_FEED', title: 'Execution Feed', defaultZone: 'bottom' },
  { type: 'CALENDAR', title: 'Economic Calendar', defaultZone: 'bottom' },
];

export function DragDockWorkspace({ startInEditMode = false }: { startInEditMode?: boolean }) {
  const {
    snapshot,
    selectedEpic,
    setSelectedEpic,
    setScreen,
    runAction,
    notify,
    firebaseUser,
    zenMode,
    toggleZenMode,
  } = useTrading();

  const activeLayout = useMemo(() => {
    if (!snapshot) return null;
    return (
      snapshot.workspaces.find((w) => w.layoutId === snapshot.activeWorkspaceId) ??
      snapshot.workspaces[0] ??
      null
    );
  }, [snapshot]);

  const [editMode, setEditMode] = useState(startInEditMode);
  const [draftLayout, setDraftLayout] = useState<WorkspaceLayout | null>(null);
  const [draggedWidgetId, setDraggedWidgetId] = useState<string | null>(null);
  const [draggedNewType, setDraggedNewType] = useState<WorkspaceWidgetConfig['type'] | null>(null);
  const [hoveredZone, setHoveredZone] = useState<WorkspaceWidgetConfig['zone'] | null>(null);
  const [skillEditorOpen, setSkillEditorOpen] = useState(false);

  useEffect(() => {
    setEditMode(startInEditMode);
    setDraftLayout(null);
  }, [startInEditMode]);

  const layout = draftLayout ?? activeLayout;

  const beginEdit = (next: WorkspaceLayout) => {
    setDraftLayout(next);
  };

  if (!snapshot || !layout) return null;

  const updateWidget = (widgetId: string, patch: Partial<WorkspaceWidgetConfig>) => {
    beginEdit({
      ...layout,
      widgets: layout.widgets.map((w) =>
        w.widgetId === widgetId ? { ...w, ...patch } : w
      ),
    });
  };

  const removeWidget = (widgetId: string) => {
    beginEdit({
      ...layout,
      widgets: layout.widgets.filter((w) => w.widgetId !== widgetId),
    });
  };

  const addOrMoveToZone = (zone: WorkspaceWidgetConfig['zone']) => {
    if (draggedWidgetId) {
      beginEdit({
        ...layout,
        widgets: layout.widgets.map((w) =>
          w.widgetId === draggedWidgetId ? { ...w, zone, minimized: false } : w
        ),
      });
      setDraggedWidgetId(null);
    } else if (draggedNewType) {
      const def = WIDGET_LIBRARY.find((d) => d.type === draggedNewType);
      const newWidget: WorkspaceWidgetConfig = {
        widgetId: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: draggedNewType,
        title: def ? (draggedNewType === 'CHART' ? `Chart · ${selectedEpic}` : def.title) : draggedNewType,
        zone,
        order: layout.widgets.filter((w) => w.zone === zone).length,
        widthPct: 33,
        heightPx: zone === 'bottom' ? 240 : 420,
        minimized: false,
        maximized: false,
        pinned: false,
        epic: draggedNewType === 'CHART' ? selectedEpic : undefined,
      };
      beginEdit({
        ...layout,
        widgets: [...layout.widgets, newWidget],
      });
      setDraggedNewType(null);
    }
    setHoveredZone(null);
  };

  const handleSaveLayout = async () => {
    const res = await runAction(() => api.saveWorkspace(layout), `Saved workspace "${layout.name}"`);
    if (res) {
      if (firebaseUser) {
        void saveCloudWorkspaceLayout(
          firebaseUser.uid,
          layout,
          snapshot.activeEnvironment
        ).catch(() => {});
      }
      setDraftLayout(null);
      setEditMode(false);
    }
  };

  const env = snapshot.activeEnvironment;
  const activeAccount = snapshot.accounts.find((a) => a.environment === env);
  const openPositions = snapshot.positions.filter(
    (p) => p.environment === env && p.status === 'OPEN'
  );
  const policy = snapshot.riskPolicy[env];

  const renderWidgetBody = (w: WorkspaceWidgetConfig) => {
    if (w.type === 'MARKET_WATCH') {
      const watchRows = snapshot.instruments
        .filter((i) => i.inWatchlist || i.assetClass === 'COMMODITY')
        .slice(0, 10);
      if (watchRows.length === 0) {
        return (
          <div className="py-6 text-center space-y-2 text-xs text-[var(--text-muted)]">
            <div>No Capital.com markets synced for {env}.</div>
            <button
              type="button"
              onClick={() => setScreen('api_credentials')}
              className="px-3 py-1.5 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold"
            >
              Connect Capital.com Vault
            </button>
          </div>
        );
      }
      return (
        <div className="overflow-auto max-h-[340px]">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                <th className="py-1.5 font-medium">Instrument</th>
                <th className="py-1.5 font-medium text-right">Bid</th>
                <th className="py-1.5 font-medium text-right">Ask</th>
                <th className="py-1.5 font-medium text-right">24h</th>
              </tr>
            </thead>
            <tbody>
              {watchRows.map((inst) => {
                const q = snapshot.quotes[inst.brokerEpic];
                const isSel = selectedEpic === inst.brokerEpic;
                return (
                  <tr
                    key={inst.instrumentId}
                    onClick={() => setSelectedEpic(inst.brokerEpic)}
                    className={`cursor-pointer border-b border-[var(--border-subtle)]/50 transition-colors ${
                      isSel
                        ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)]'
                        : 'hover:bg-[var(--bg-surface-elevated)]/60'
                    }`}
                  >
                    <td className="py-2 font-medium">{inst.brokerEpic}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{q?.bid ?? '—'}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{q?.ask ?? '—'}</td>
                    <td
                      className={`py-2 text-right font-mono tabular-nums ${
                        (q?.changePct24h ?? 0) >= 0
                          ? 'text-[var(--positive)]'
                          : 'text-[var(--negative)]'
                      }`}
                    >
                      {q ? `${q.changePct24h >= 0 ? '+' : ''}${q.changePct24h}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    if (w.type === 'CHART') {
      return (
        <CandlestickChart
          epic={snapshot.instruments.length > 0 ? selectedEpic : ''}
          height={w.maximized ? 520 : 320}
          compact={!w.maximized}
        />
      );
    }

    if (w.type === 'ORDER_TICKET') {
      const q = snapshot.quotes[selectedEpic];
      const inst = snapshot.instruments.find((i) => i.brokerEpic === selectedEpic);
      if (!inst) {
        return (
          <div className="py-6 text-center space-y-2 text-xs text-[var(--text-muted)]">
            <div>Connect Capital.com {env} session to route orders.</div>
            <button
              type="button"
              onClick={() => setScreen('api_credentials')}
              className="px-3 py-1.5 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold"
            >
              Open API Vault
            </button>
          </div>
        );
      }
      return (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between py-1.5 px-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
            <span className="font-medium">{inst.displayName}</span>
            <span className="font-mono text-[var(--accent-teal)]">
              {env} · {activeAccount?.accountName}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
            <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[11px] text-[var(--text-muted)]">SELL (Bid)</div>
              <div className="text-sm font-semibold text-[var(--negative)]">{q?.bid ?? '—'}</div>
            </div>
            <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[11px] text-[var(--text-muted)]">BUY (Ask)</div>
              <div className="text-sm font-semibold text-[var(--positive)]">{q?.ask ?? '—'}</div>
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">
            All orders pass Central Risk Preflight ({policy.maxRiskPerTradePct}% max risk/trade) before Capital.com OMS submission.
          </p>
          <button
            type="button"
            onClick={() => setScreen('order_entry')}
            className="w-full py-2 px-3 rounded-md font-medium bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] hover:opacity-90 transition-opacity"
          >
            Open Full Order Ticket & Preflight
          </button>
        </div>
      );
    }

    if (w.type === 'POSITIONS') {
      return (
        <div className="overflow-auto max-h-[220px]">
          {openPositions.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              No open positions in {env}.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                  <th className="py-1.5">Instrument</th>
                  <th className="py-1.5">Side</th>
                  <th className="py-1.5 text-right">Size</th>
                  <th className="py-1.5 text-right">Entry</th>
                  <th className="py-1.5 text-right">P&L</th>
                  <th className="py-1.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {openPositions.map((p) => (
                  <tr key={p.positionId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2 font-medium">{p.brokerEpic}</td>
                    <td
                      className={`py-2 font-mono ${
                        p.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                      }`}
                    >
                      {p.direction}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums">{p.size}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{p.entryPrice}</td>
                    <td
                      className={`py-2 text-right font-mono tabular-nums ${
                        p.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                      }`}
                    >
                      {p.unrealizedPnl >= 0 ? '+' : ''}${p.unrealizedPnl.toFixed(2)}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => runAction(() => api.closePosition(p.positionId), `Closed ${p.brokerEpic}`)}
                        className="px-2 py-0.5 text-[11px] rounded border border-[var(--border-strong)] hover:border-[var(--negative)] hover:text-[var(--negative)]"
                      >
                        Close
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      );
    }

    if (w.type === 'SIGNALS') {
      const sigs = snapshot.signals.slice(0, 6);
      return (
        <div className="space-y-2 max-h-[220px] overflow-auto text-xs">
          {sigs.length === 0 ? (
            <div className="py-6 text-center text-[var(--text-muted)]">
              Armed strategies scanning completed bars. Next signal will appear here.
            </div>
          ) : (
            sigs.map((s) => (
              <div
                key={s.signalId}
                className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              >
                <div>
                  <div className="font-medium">
                    {s.brokerEpic} · {s.direction} · {s.status}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">{s.strategyId}</div>
                </div>
                {s.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => runAction(() => api.executeSignal(s.signalId), `Executed ${s.brokerEpic} signal`)}
                    className="px-2.5 py-1 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-medium whitespace-nowrap"
                  >
                    Execute
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      );
    }

    if (w.type === 'RISK_SUMMARY') {
      return (
        <div className="space-y-2 text-xs font-mono tabular-nums">
          <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
            <span className="text-[var(--text-secondary)]">Max Risk / Trade</span>
            <span>{policy.maxRiskPerTradePct}%</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
            <span className="text-[var(--text-secondary)]">Daily Loss Cap</span>
            <span>{policy.dailyLossCapPct}%</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
            <span className="text-[var(--text-secondary)]">Margin Reserve Min</span>
            <span>{policy.marginReserveMinPct}%</span>
          </div>
          <div className="flex justify-between py-1">
            <span className="text-[var(--text-secondary)]">New Entries</span>
            <span className={snapshot.emergency.globalNewEntriesBlocked ? 'text-[var(--negative)]' : 'text-[var(--positive)]'}>
              {snapshot.emergency.globalNewEntriesBlocked ? 'BLOCKED' : 'PERMITTED'}
            </span>
          </div>
        </div>
      );
    }

    if (w.type === 'EXECUTION_FEED') {
      return (
        <div className="space-y-1.5 max-h-[220px] overflow-auto text-xs font-mono">
          {snapshot.orders.length === 0 ? (
            <div className="py-6 text-center text-[var(--text-muted)] font-sans">
              No orders recorded yet.
            </div>
          ) : (
            snapshot.orders.slice(0, 6).map((o) => (
              <div key={o.commandId} className="flex items-center justify-between py-1.5 border-b border-[var(--border-subtle)]/50">
                <span>
                  {o.brokerEpic} {o.direction} {o.size}
                </span>
                <span className="text-[var(--accent-teal)]">{o.state}</span>
              </div>
            ))
          )}
        </div>
      );
    }

    return (
      <div className="space-y-1.5 max-h-[220px] overflow-auto text-xs">
        {snapshot.economicCalendar.length === 0 ? (
          <div className="py-6 text-center text-[var(--text-muted)]">
            No licensed economic calendar feed configured (Capital.com API does not expose macro releases).
          </div>
        ) : (
          snapshot.economicCalendar.map((ev) => (
            <div key={ev.eventId} className="flex items-center justify-between py-1.5 border-b border-[var(--border-subtle)]/50">
              <span>
                {ev.currency} · {ev.title}
              </span>
              <span className="font-mono text-[var(--text-muted)]">{ev.impact}</span>
            </div>
          ))
        )}
      </div>
    );
  };

  const renderWidgetCard = (w: WorkspaceWidgetConfig) => (
    <div
      key={w.widgetId}
      draggable={editMode}
      onDragStart={() => {
        setDraggedWidgetId(w.widgetId);
        setDraggedNewType(null);
      }}
      onDragEnd={() => {
        setDraggedWidgetId(null);
        setHoveredZone(null);
      }}
      className={`bg-[var(--bg-surface)] border rounded-lg flex flex-col ${
        editMode
          ? 'border-[var(--accent-teal)]/70'
          : 'border-[var(--border-subtle)]'
      } ${w.maximized ? 'fixed inset-6 z-40 shadow-2xl' : ''}`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          {editMode && <GripVertical className="w-3.5 h-3.5 text-[var(--accent-teal)] cursor-grab shrink-0" />}
          <span className="font-display text-xs font-semibold truncate">{w.title}</span>
          {w.pinned && <span className="text-[10px] text-[var(--accent-gold)] font-mono">PINNED</span>}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {editMode && (
            <select
              value={w.zone}
              onChange={(e) => updateWidget(w.widgetId, { zone: e.target.value as WorkspaceWidgetConfig['zone'] })}
              className="text-[10px] font-mono bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded px-1 py-0.5"
            >
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
              <option value="bottom">Bottom</option>
              <option value="floating">Float</option>
            </select>
          )}
          <Tooltip
            title={w.pinned ? 'Unpin Widget' : 'Pin Widget'}
            content="Pins important panels so you recognize anchored modules when editing."
          >
            <button
              type="button"
              onClick={() => updateWidget(w.widgetId, { pinned: !w.pinned })}
              className={`p-1 rounded hover:bg-[var(--bg-input)] ${w.pinned ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]'}`}
            >
              <Pin className="w-3 h-3" />
            </button>
          </Tooltip>
          <Tooltip
            title={w.minimized ? 'Expand Widget' : 'Put Away / Collapse'}
            content={w.minimized ? 'Restores this panel content.' : 'Collapses this panel down to its title bar to save screen space.'}
            dismissHint="Click again anytime to expand or put away."
          >
            <button
              type="button"
              onClick={() => updateWidget(w.widgetId, { minimized: !w.minimized })}
              className="p-1 rounded hover:bg-[var(--bg-input)] text-[var(--text-muted)]"
            >
              <Minimize2 className="w-3 h-3" />
            </button>
          </Tooltip>
          <Tooltip
            title={w.maximized ? 'Restore Panel Size' : 'Focus Fullscreen'}
            content={w.maximized ? 'Returns this widget back into its docked layout slot.' : 'Expands this widget across the full workspace stage.'}
          >
            <button
              type="button"
              onClick={() => updateWidget(w.widgetId, { maximized: !w.maximized, minimized: false })}
              className="p-1 rounded hover:bg-[var(--bg-input)] text-[var(--text-muted)]"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </Tooltip>
          {editMode && (
            <Tooltip
              title="Remove Widget"
              content="Removes this module from your active workspace layout."
              dismissHint="Re-add it anytime from the Widget Library on the left."
            >
              <button
                type="button"
                onClick={() => removeWidget(w.widgetId)}
                className="p-1 rounded hover:bg-[var(--bg-input)] text-[var(--negative)]"
              >
                <X className="w-3 h-3" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
      {!w.minimized && <div className="p-3 flex-1">{renderWidgetBody(w)}</div>}
    </div>
  );

  const zoneWidgets = (zone: WorkspaceWidgetConfig['zone']) =>
    layout.widgets.filter((w) => w.zone === zone);

  const DropZone = ({
    zone,
    label,
    className,
  }: {
    zone: WorkspaceWidgetConfig['zone'];
    label: string;
    className?: string;
  }) => {
    const items = zoneWidgets(zone);
    const activeDrop = editMode && hoveredZone === zone;
    return (
      <div
        onDragOver={(e) => {
          if (!editMode) return;
          e.preventDefault();
          setHoveredZone(zone);
        }}
        onDragLeave={() => setHoveredZone(null)}
        onDrop={(e) => {
          if (!editMode) return;
          e.preventDefault();
          addOrMoveToZone(zone);
        }}
        className={`space-y-3 rounded-lg transition-colors ${
          editMode
            ? activeDrop
              ? 'ring-2 ring-[var(--accent-teal)] bg-[var(--accent-teal)]/5 p-2'
              : 'ring-1 ring-dashed ring-[var(--border-strong)] p-2'
            : ''
        } ${className ?? ''}`}
      >
        {editMode && (
          <div className="text-[10px] font-mono text-[var(--accent-teal)] uppercase tracking-wider px-1">
            {label} · Drop zone
          </div>
        )}
        {items.length === 0 && editMode ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            Drag widget here to dock in {label}
          </div>
        ) : (
          items.map(renderWidgetCard)
        )}
      </div>
    );
  };

  const skillsList = snapshot.skills ?? [];
  const skillRt = snapshot.skillRuntime;
  const activeSkillProfile = skillsList.find((s) => s.skillId === skillRt?.activeSkillId);

  return (
    <div dir="ltr" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="font-display text-xl font-bold text-[var(--text-primary)]">
            {editMode
              ? 'Workspace Customization — Drag & Dock'
              : `Trading Workspace · ${layout.name}`}
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            {layout.description} · Layout state stored independently of financial/risk policies.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={layout.layoutId}
            onChange={(e) => {
              setDraftLayout(null);
              runAction(() => api.activateWorkspace(e.target.value));
            }}
            className="px-3 py-1.5 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            {snapshot.workspaces.map((ws) => (
              <option key={ws.layoutId} value={ws.layoutId}>
                {ws.name}
              </option>
            ))}
          </select>

          <InfoTip
            title="How Drag & Dock Works"
            content="Click Customize Layout to rearrange panels by dragging them between Left, Center, Right, or Bottom docks, or add tools from the Widget Library."
            dismissHint="Click Exit Edit Mode or Save Layout to put away the editor drawer."
            placement="bottom"
          />

          <button
            type="button"
            onClick={toggleZenMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-gold)] whitespace-nowrap"
          >
            {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {zenMode ? 'Exit Zen' : 'Zen Focus'}
          </button>

          <Tooltip
            title={editMode ? 'Close Layout Editor' : 'Customize Workspace'}
            content="Opens the Drag & Dock editor and Widget Library drawer."
            dismissHint="Click Exit Edit Mode to close without saving, or Save Layout to persist."
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => {
                setEditMode((v) => !v);
                if (editMode) setDraftLayout(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                editMode
                  ? 'border-[var(--accent-teal)] text-[var(--accent-teal)] bg-[var(--accent-teal)]/10'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {editMode ? 'Exit Edit Mode' : 'Customize Layout'}
            </button>
          </Tooltip>

          {(editMode || draftLayout) && (
            <button
              type="button"
              onClick={handleSaveLayout}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              Save Layout
            </button>
          )}
        </div>
      </div>

      {/* Live Skill & Daily Pips Cockpit Strip */}
      {skillRt && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <span className="text-[var(--text-muted)] whitespace-nowrap">Skill:</span>
              <select
                value={skillRt.activeSkillId}
                onChange={(e) =>
                  runAction(
                    () => api.selectSkill({ skillId: e.target.value }),
                    `Switched active skill to ${e.target.value}`
                  )
                }
                className="px-2.5 py-1 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono text-xs"
              >
                {skillsList.map((sk) => (
                  <option key={sk.skillId} value={sk.skillId}>
                    {sk.title} ({sk.targetAsset})
                  </option>
                ))}
              </select>
            </label>

            <span className="font-mono text-[var(--text-secondary)] tabular-nums">
              Daily Pips:{' '}
              <strong
                className={
                  skillRt.dailyPipsCollected >= 0
                    ? 'text-[var(--positive)]'
                    : 'text-[var(--negative)]'
                }
              >
                {skillRt.dailyPipsCollected >= 0 ? '+' : ''}
                {skillRt.dailyPipsCollected.toFixed(1)} Pips
              </strong>
            </span>

            <span className="font-mono text-[var(--text-muted)] tabular-nums">
              Trades {skillRt.dailyTradesCount}/{skillRt.maxDailyTrades} · {skillRt.lotMode}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSkillEditorOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent-teal)] whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
              Edit Skill
            </button>

            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.toggleSkillBot(!skillRt.isBotActive),
                  skillRt.isBotActive ? 'Paused Skill Bot' : 'Activated Skill Bot'
                )
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded font-semibold whitespace-nowrap ${
                skillRt.isBotActive
                  ? 'bg-[var(--negative)]/15 border border-[var(--negative)] text-[var(--negative)]'
                  : 'bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]'
              }`}
            >
              {skillRt.isBotActive ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {skillRt.isBotActive ? 'Stop Bot' : 'Start Bot'}
            </button>
          </div>

          {skillRt.lastAiReasoning && (
            <div className="w-full pt-2 border-t border-[var(--border-subtle)]/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-secondary)]">
                <strong className="text-[var(--accent-gold)] font-mono mr-1.5">
                  [{skillRt.lastDecisionAction}]
                </strong>
                {skillRt.lastAiReasoning}
              </span>
              {skillRt.lastSmcSummary && (
                <span className="font-mono text-[var(--text-muted)] tabular-nums">
                  Spread {skillRt.lastSmcSummary.spreadPips}p · FVG {skillRt.lastSmcSummary.fvgs.length} · OB{' '}
                  {skillRt.lastSmcSummary.orderBlocks.length}
                  {skillRt.lastSmcSummary.pivots.isTrendExplosion ? ' · TREND EXPLOSION LOCK' : ''}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {editMode && (
          <div className="lg:col-span-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3 space-y-2">
            <div className="text-xs font-display font-semibold">Widget Library</div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Drag any module onto a drop zone or click + to dock.
            </p>
            <div className="space-y-1.5 pt-1">
              {WIDGET_LIBRARY.map((item) => (
                <div
                  key={item.type}
                  draggable
                  onDragStart={() => {
                    setDraggedNewType(item.type);
                    setDraggedWidgetId(null);
                  }}
                  className="flex items-center justify-between px-2.5 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] cursor-grab hover:border-[var(--accent-teal)] text-xs"
                >
                  <span>{item.title}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const newWidget: WorkspaceWidgetConfig = {
                        widgetId: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                        type: item.type,
                        title: item.type === 'CHART' ? `Chart · ${selectedEpic}` : item.title,
                        zone: item.defaultZone,
                        order: layout.widgets.length,
                        widthPct: 33,
                        heightPx: 320,
                        minimized: false,
                        maximized: false,
                        pinned: false,
                      };
                      beginEdit({ ...layout, widgets: [...layout.widgets, newWidget] });
                      notify('INFO', `Added ${item.title} to ${item.defaultZone} zone`);
                    }}
                    className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--accent-teal)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={editMode ? 'lg:col-span-9 space-y-4' : 'lg:col-span-12 space-y-4'}>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {(zoneWidgets('left').length > 0 || editMode) && (
              <DropZone zone="left" label="Left Dock" className="xl:col-span-3" />
            )}
            <DropZone
              zone="center"
              label="Center Stage"
              className={
                zoneWidgets('left').length === 0 && zoneWidgets('right').length === 0 && !editMode
                  ? 'xl:col-span-12'
                  : zoneWidgets('left').length > 0 && zoneWidgets('right').length > 0
                  ? 'xl:col-span-6'
                  : editMode
                  ? 'xl:col-span-6'
                  : 'xl:col-span-9'
              }
            />
            {(zoneWidgets('right').length > 0 || editMode) && (
              <DropZone zone="right" label="Right Dock" className="xl:col-span-3" />
            )}
          </div>

          <DropZone zone="bottom" label="Bottom Dock" />

          {zoneWidgets('floating').length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {zoneWidgets('floating').map(renderWidgetCard)}
            </div>
          )}
        </div>
      </div>

      {skillEditorOpen && skillRt && (
        <SkillEditor
          skillId={skillRt.activeSkillId}
          initialSkill={activeSkillProfile}
          onClose={() => setSkillEditorOpen(false)}
        />
      )}
    </div>
  );
}
