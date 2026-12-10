import React, { useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Globe,
  Lock,
  Maximize2,
  Minimize2,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import { NAV_ITEMS, type NavItemDef, type ScreenId } from '../types/trading.ts';
import { Tooltip } from './Tooltip.tsx';

const PRIMARY_WORKSPACES: Array<{
  id: ScreenId;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'ai_intelligence', label: 'Live Workstation', shortcut: 'Alt+1', icon: Activity },
  { id: 'market_watch', label: 'Markets', icon: Globe },
  { id: 'portfolio', label: 'Positions & Ledger', shortcut: 'Alt+3', icon: Briefcase },
  { id: 'strategies', label: 'Skills & Studio', shortcut: 'Alt+2', icon: Cpu },
  { id: 'risk_center', label: 'Risk & Health', icon: ShieldCheck },
  { id: 'settings_application', label: 'Settings', icon: Settings },
];

const GROUPS: Array<{ key: NavItemDef['group']; label: string }> = [
  { key: 'WORKSPACE', label: 'Workspace' },
  { key: 'TRADING', label: 'Trading' },
  { key: 'INTELLIGENCE', label: 'Intelligence' },
  { key: 'OPERATIONS', label: 'Operations' },
  { key: 'PREFERENCES', label: 'Preferences' },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const {
    snapshot,
    wsConnected,
    screen,
    setScreen,
    theme,
    toggleTheme,
    zenMode,
    toggleZenMode,
    isOperatorAuthenticated,
    setAuthModalOpen,
    logoutOperator,
    setCommandPaletteOpen,
    runAction,
    toasts,
  } = useTrading();

  const [collapsed, setCollapsed] = useState(false);

  const env = snapshot?.activeEnvironment ?? 'DEMO';
  const activeAccount = snapshot?.accounts.find((a) => a.environment === env);
  const subAccounts = activeAccount?.subAccounts ?? [];
  const liveArmed = Boolean(
    snapshot?.accounts.find((a) => a.environment === 'LIVE')?.liveArmed
  );
  const unreadAlerts = (snapshot?.notifications ?? []).filter((n) => !n.acknowledged).length;
  const activeItem = NAV_ITEMS.find((n) => n.id === screen);
  const dailyPips = snapshot?.skillRuntime?.dailyPipsCollected ?? 0;
  const ledgerIntegral = snapshot?.ledgerIntegral !== false;
  const audioMuted = Boolean(snapshot?.audioAlerts?.muted);

  return (
    <div className="h-screen overflow-hidden flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Workstation Sidebar */}
      {!zenMode && (
        <aside
          className={`${
            collapsed ? 'w-16' : 'w-64'
          } h-full shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col transition-[width] duration-150`}
        >
          <div className="h-14 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
            <button
              type="button"
              onClick={() => setScreen('ai_intelligence')}
              className="flex items-center gap-2.5 min-w-0 text-left"
            >
              <img
                src="/assets/aistudio/Atheer_Trading_Pro_Logo_fdd618b1.png"
                alt="ATHEER Trading Pro"
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded object-cover shrink-0"
              />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm tracking-tight truncate">
                    ATHEER
                  </div>
                  <div className="text-[10px] font-medium text-[var(--accent-gold)] tracking-wider uppercase truncate">
                    Quant Workstation
                  </div>
                </div>
              )}
            </button>
            <Tooltip
              title={collapsed ? 'Expand Navigation' : 'Collapse Navigation'}
              content="Shrinks the left sidebar to maximize horizontal chart space."
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => setCollapsed((v) => !v)}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-input)]"
              >
                {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              </button>
            </Tooltip>
          </div>

          <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-5 overscroll-contain">
            {/* 6 Core Workstation Pillars */}
            <div>
              {!collapsed && (
                <div className="px-2.5 pb-1.5 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  Core Workspaces
                </div>
              )}
              <div className="space-y-0.5">
                {PRIMARY_WORKSPACES.map((ws) => {
                  const Icon = ws.icon;
                  const active = screen === ws.id;
                  return (
                    <button
                      key={`primary-${ws.id}`}
                      type="button"
                      onClick={() => setScreen(ws.id)}
                      title={collapsed ? ws.label : undefined}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-teal)] font-semibold border border-[var(--border-subtle)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-input)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        {!collapsed && <span className="truncate">{ws.label}</span>}
                      </span>
                      {!collapsed && ws.shortcut && (
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          {ws.shortcut}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {GROUPS.map((grp) => {
              const items = NAV_ITEMS.filter((i) => i.group === grp.key);
              return (
                <div key={grp.key}>
                  {!collapsed && (
                    <div className="px-2.5 pb-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                      {grp.label}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const active = screen === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setScreen(item.id)}
                          title={collapsed ? item.label : undefined}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)] font-semibold border border-[var(--border-subtle)]'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-input)]'
                          }`}
                        >
                          <span className="truncate">
                            {collapsed ? item.label.slice(0, 2) : item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          {!collapsed && (
            <div className="p-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 shrink-0">
              <div className="flex items-center justify-between">
                <span>Stream</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {wsConnected ? 'Connected' : 'Reconnecting'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Mode</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {snapshot?.activeMode ?? 'CAPITAL_DEMO'}
                </span>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 h-full flex flex-col relative">
        {zenMode && (
          <div className="absolute top-3 right-4 z-40 flex items-center gap-2">
            <button
              type="button"
              onClick={toggleZenMode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-gold)] shadow-lg whitespace-nowrap"
            >
              <Minimize2 className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
              Exit Zen Mode
            </button>
          </div>
        )}

        {/* Clean Contextual Top Bar */}
        {!zenMode && (
          <header className="h-14 px-5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">
                {activeItem?.group ?? 'WORKSPACE'} /
              </span>
              <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                {activeItem?.label ?? 'Live Workstation'}
              </span>
              <span className="hidden xl:inline-block min-w-[18ch] text-xs font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                · {dailyPips >= 0 ? '+' : ''}
                {dailyPips.toFixed(1)} pips today
              </span>
              <span
                className={`hidden xl:inline-block min-w-[13ch] text-xs font-mono whitespace-nowrap ${
                  ledgerIntegral ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                · {ledgerIntegral ? 'GL Balanced' : 'GL Imbalance'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Tooltip
                title="Capital.com CFD Symbol Search"
                content="Search the entire Capital.com CFD index across FX, Commodities, Indices, Crypto, and Shares."
                dismissHint="Press Esc or click outside to close. Shortcut: Cmd+K or /"
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-teal)] whitespace-nowrap"
                >
                  <Search className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                  <span>Search CFDs</span>
                  <kbd className="hidden md:inline font-mono text-[10px] text-[var(--text-muted)]">
                    Cmd+K
                  </kbd>
                </button>
              </Tooltip>

              {subAccounts.length > 0 &&
                (env === 'PAPER' || snapshot?.vaultStatus[env]?.sessionActive) && (
                  <Tooltip
                    title="Active Capital.com Sub-Account"
                    content="Switch between your primary and linked Capital.com sub-accounts."
                    placement="bottom"
                  >
                    <select
                      aria-label="Active Capital.com Sub-Account"
                      value={activeAccount?.accountId ?? ''}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        const chosen = subAccounts.find((s) => s.accountId === nextId);
                        void runAction(
                          () => api.switchSubAccount(env, nextId),
                          `Switched ${env} to ${chosen?.accountName ?? nextId}`
                        );
                      }}
                      className="w-[200px] shrink-0 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-teal)]"
                    >
                      {subAccounts.map((sa) => (
                        <option key={sa.accountId} value={sa.accountId}>
                          {sa.accountName} (${(sa.equity ?? sa.balance).toFixed(2)})
                        </option>
                      ))}
                    </select>
                  </Tooltip>
                )}

              <Tooltip
                title="Trading Environment"
                content="Shows whether you are operating in PAPER, Capital.com DEMO, or LIVE."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={() => setScreen('environment_selector')}
                  className={`min-w-[148px] text-center px-3 py-1.5 text-xs font-mono tabular-nums font-semibold rounded-md border whitespace-nowrap ${
                    env === 'PAPER'
                      ? 'bg-[var(--paper-cyan)]/15 border-[var(--paper-cyan)] text-[var(--paper-cyan)]'
                      : env === 'LIVE'
                      ? liveArmed
                        ? 'bg-[var(--live-crimson)]/15 border-[var(--live-crimson)] text-[var(--live-crimson)]'
                        : 'bg-[var(--warning)]/15 border-[var(--warning)] text-[var(--warning)]'
                      : snapshot?.vaultStatus.DEMO.sessionActive
                      ? 'bg-[var(--demo-blue)]/15 border-[var(--demo-blue)] text-[var(--demo-blue)]'
                      : 'bg-[var(--warning)]/15 border-[var(--warning)] text-[var(--warning)]'
                  }`}
                >
                  {env === 'PAPER'
                    ? 'PAPER · VIRTUAL'
                    : env === 'LIVE'
                    ? liveArmed
                      ? 'LIVE · ARMED'
                      : 'LIVE · DISARMED'
                    : snapshot?.vaultStatus.DEMO.sessionActive
                    ? 'DEMO · CONNECTED'
                    : 'DEMO · DISCONNECTED'}
                </button>
              </Tooltip>

              {snapshot?.emergency.globalNewEntriesBlocked && (
                <button
                  type="button"
                  onClick={() => setScreen('emergency_controls')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono font-semibold rounded-md bg-[var(--negative)] text-white whitespace-nowrap"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  HALT ACTIVE
                </button>
              )}

              <Tooltip
                title={audioMuted ? 'Unmute Audio Cues' : 'Mute Audio Cues'}
                content="Toggle Web Audio harmonic chimes for fills, break-even locks, Co-Pilot alerts, and risk breakers."
                placement="bottom"
              >
                <button
                  type="button"
                  aria-label={audioMuted ? 'Unmute audio cues' : 'Mute audio cues'}
                  onClick={() =>
                    runAction(
                      () =>
                        api.applyConfig({
                          scope: 'AUDIO_ALERTS',
                          payload: { muted: !audioMuted },
                          summary: audioMuted ? 'Unmuted audio cues' : 'Muted audio cues',
                        }),
                      audioMuted ? 'Audio cues enabled' : 'Audio cues muted'
                    )
                  }
                  className={`p-2 rounded-md border bg-[var(--bg-input)] transition-colors ${
                    audioMuted
                      ? 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                      : 'border-[var(--border-subtle)] text-[var(--accent-teal)]'
                  }`}
                >
                  {audioMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </Tooltip>

              <Tooltip
                title="Notifications Center"
                content="Displays order fills, strategy triggers, and broker trade closure alerts."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={() => setScreen('notifications')}
                  aria-label="Notifications"
                  className="relative p-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Bell className="w-4 h-4" />
                  {unreadAlerts > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] text-[10px] font-mono font-bold flex items-center justify-center">
                      {unreadAlerts}
                    </span>
                  )}
                </button>
              </Tooltip>

              <Tooltip
                title="Platform Manual"
                content="Open the comprehensive ATHEER Operations & Configuration Manual."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={() => setScreen('platform_manual')}
                  aria-label="Platform Manual"
                  className={`p-2 rounded-md border bg-[var(--bg-input)] transition-colors ${
                    screen === 'platform_manual'
                      ? 'border-[var(--accent-gold)] text-[var(--accent-gold)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                </button>
              </Tooltip>

              <Tooltip
                title="Zen Focus Mode"
                content="Collapses sidebars and top navigation to maximize chart viewport."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={toggleZenMode}
                  aria-label="Toggle Zen Mode"
                  className="p-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </Tooltip>

              <Tooltip
                title="Display Theme"
                content="Switch between Obsidian Dark and Light workstation themes."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Toggle Theme"
                  className="p-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </Tooltip>

              <Tooltip
                title={isOperatorAuthenticated ? 'Operator Unlocked' : 'Operator Session Locked'}
                content="Protects order placement, strategy arming, and settings changes."
                placement="bottom"
              >
                <button
                  type="button"
                  onClick={() =>
                    isOperatorAuthenticated ? logoutOperator() : setAuthModalOpen(true)
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                    isOperatorAuthenticated
                      ? 'border-[var(--positive)]/40 text-[var(--positive)] bg-[var(--positive)]/10'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-primary)]'
                  }`}
                >
                  {isOperatorAuthenticated ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      Unlocked
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Unlock
                    </>
                  )}
                </button>
              </Tooltip>
            </div>
          </header>
        )}

        {/* Scrollable Content Viewport */}
        <main
          className={`flex-1 overflow-y-auto overscroll-contain mx-auto w-full ${
            zenMode ? 'p-3 max-w-none' : 'p-6 max-w-[1600px]'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg px-4 py-3 shadow-xl text-xs"
          >
            <div
              className={`font-semibold ${
                t.kind === 'ERROR'
                  ? 'text-[var(--negative)]'
                  : t.kind === 'SUCCESS'
                  ? 'text-[var(--positive)]'
                  : t.kind === 'WARNING'
                  ? 'text-[var(--warning)]'
                  : 'text-[var(--accent-teal)]'
              }`}
            >
              {t.title}
            </div>
            {t.detail && <div className="text-[var(--text-secondary)] mt-0.5">{t.detail}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
