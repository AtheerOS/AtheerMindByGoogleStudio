import React, { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type { BrokerEnvironment } from '../types/trading.ts';

export function BrokerConnectionsView() {
  const { snapshot, setScreen, runAction } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-bold">Broker Connections & Accounts</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Capital.com Demo and Live endpoints are strictly isolated at adapter, session, and account levels.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.reconcileBrokerNow(),
                'Synchronized primary & all sub-accounts with Capital.com'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync All Accounts
          </button>
          <button
            type="button"
            onClick={() => setScreen('api_credentials')}
            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            Manage API Vault
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
        {snapshot.accounts.map((acc) => {
          const isPaper = acc.environment === 'PAPER';
          const isDemo = acc.environment === 'DEMO';
          const vault = acc.environment === 'PAPER' ? null : snapshot.vaultStatus[acc.environment];
          const isLiveSessionActive = isPaper ? true : Boolean(vault?.sessionActive && acc.connected);
          const subAccounts = acc.subAccounts ?? [];
          const envTotalEquity =
            subAccounts.length > 0
              ? subAccounts.reduce((sum, sa) => sum + (sa.equity ?? sa.balance + sa.profitLoss), 0)
              : acc.equity;

          return (
            <div
              key={acc.environment}
              className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--accent-teal)]">
                    {isPaper ? 'PAPER · VIRTUAL LEDGER' : `${acc.environment} · ACTIVE SUB-ACCOUNT`}
                  </div>
                  <h2 className="font-display text-lg font-bold">{acc.accountName}</h2>
                </div>
                <span
                  className={`font-mono text-xs font-semibold text-right ${
                    !isLiveSessionActive
                      ? 'text-[var(--negative)]'
                      : isPaper
                      ? 'text-[var(--paper-cyan)]'
                      : isDemo
                      ? 'text-[var(--demo-blue)]'
                      : acc.liveArmed
                      ? 'text-[var(--live-crimson)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {isPaper
                    ? 'ISOLATED SANDBOX · ACTIVE'
                    : !isLiveSessionActive
                    ? 'SESSION INACTIVE'
                    : isDemo
                    ? 'CONNECTED · CAPITAL DEMO'
                    : acc.liveArmed
                    ? 'SESSION ACTIVE · LIVE ARMED'
                    : 'SESSION ACTIVE · DISARMED'}
                </span>
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] break-all">
                Host: {acc.apiHost}
              </div>
              {!isLiveSessionActive && vault?.lastError && (
                <div className="text-[11px] text-[var(--negative)] bg-[var(--negative)]/10 border border-[var(--negative)]/30 rounded p-2">
                  {vault.lastError}
                </div>
              )}
              <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isLiveSessionActive ? 'Active Equity' : 'Cached Equity'}
                  </div>
                  <div className="font-semibold">${acc.equity.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isLiveSessionActive ? 'Avail Margin' : 'Cached Margin'}
                  </div>
                  <div className="font-semibold">${acc.availableMargin.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Combined Total</div>
                  <div className="font-semibold">${envTotalEquity.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">Currency</div>
                  <div className="font-semibold">{acc.currency}</div>
                </div>
              </div>

              {subAccounts.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      Linked Sub-Accounts ({subAccounts.length})
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {isLiveSessionActive ? 'Synchronized' : 'Cached Snapshot'}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {subAccounts.map((sa) => {
                      const isActiveSub = sa.accountId === acc.accountId;
                      const saEquity = sa.equity ?? sa.balance + sa.profitLoss;
                      const maskedId =
                        sa.accountId.length > 6
                          ? `${sa.accountId.slice(0, 4)}***${sa.accountId.slice(-3)}`
                          : sa.accountId;
                      return (
                        <div
                          key={sa.accountId}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border text-xs ${
                            isActiveSub
                              ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-teal)]/60'
                              : 'bg-[var(--bg-input)] border-[var(--border-subtle)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-[var(--text-primary)]">
                                {sa.accountName}
                              </span>
                              {sa.preferred && (
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  · PRIMARY
                                </span>
                              )}
                              {isActiveSub && (
                                <span className="font-mono text-[10px] text-[var(--accent-teal)] font-semibold">
                                  · ACTIVE
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                              ID {maskedId} · {sa.currency} · {sa.openPositionCount ?? 0} open ·{' '}
                              {sa.workingOrderCount ?? 0} working
                            </div>
                          </div>
                          <div className="flex items-center gap-3 font-mono tabular-nums">
                            <div className="text-right">
                              <div className="font-semibold">${saEquity.toFixed(2)}</div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                Avail ${sa.available.toFixed(2)} · P&amp;L{' '}
                                {sa.profitLoss >= 0 ? '+' : ''}${sa.profitLoss.toFixed(2)}
                              </div>
                            </div>
                            {isLiveSessionActive && !isActiveSub && (
                              <button
                                type="button"
                                onClick={() =>
                                  runAction(
                                    () => api.switchSubAccount(acc.environment, sa.accountId),
                                    `Switched ${acc.environment} to ${sa.accountName}`
                                  )
                                }
                                className="px-2.5 py-1 text-[11px] font-semibold rounded border border-[var(--border-strong)] hover:border-[var(--accent-teal)] text-[var(--text-primary)]"
                              >
                                Select Active
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isPaper && (
                <button
                  type="button"
                  onClick={() =>
                    runAction(
                      () => api.resetPaperAccount(100000),
                      'Reset Paper virtual account to $100,000.00'
                    )
                  }
                  className="w-full py-1.5 text-[11px] font-semibold rounded border border-[var(--paper-cyan)]/40 text-[var(--paper-cyan)] hover:bg-[var(--paper-cyan)]/10"
                >
                  Reset Paper Virtual Ledger ($100,000)
                </button>
              )}

              {!isPaper && !isLiveSessionActive && (
                <button
                  type="button"
                  onClick={() => setScreen('api_credentials')}
                  className="w-full py-1.5 text-[11px] font-semibold rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-input)] text-[var(--text-primary)]"
                >
                  Authenticate {acc.environment} Credentials in API Vault
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ApiCredentialsView() {
  const { snapshot, runAction } = useTrading();
  const [targetEnv, setTargetEnv] = useState<'DEMO' | 'LIVE'>('DEMO');
  const [label, setLabel] = useState('Capital.com · Demo');
  const [apiKey, setApiKey] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  if (!snapshot) return null;
  const vault = snapshot.vaultStatus[targetEnv];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await runAction(
      () =>
        api.saveVaultCredentials({
          environment: targetEnv,
          label,
          apiKey,
          identifier,
          password,
        }),
      `Verified & vaulted Capital.com ${targetEnv} credentials`
    );
    if (res) {
      setApiKey('');
      setPassword('');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">API Credentials & Permissions Vault</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Credentials are encrypted server-side with AES-256-GCM and never echoed, logged, or exposed to the browser.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--accent-gold)]" />
              <h2 className="font-display text-sm font-semibold">Broker Credential Vault</h2>
            </div>
            <div className="flex bg-[var(--bg-input)] p-1 rounded border border-[var(--border-subtle)]">
              {(['DEMO', 'LIVE'] as const).map((env) => (
                <button
                  key={env}
                  type="button"
                  onClick={() => {
                    setTargetEnv(env);
                    setLabel(`Capital.com · ${env}`);
                    setApiKey('');
                    setPassword('');
                  }}
                  className={`px-3 py-1 text-xs font-mono rounded ${
                    targetEnv === env
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)] font-semibold'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {env}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Friendly Label</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              />
            </div>
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Capital.com Identifier (Email)</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Account email"
                className="w-full px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              />
            </div>
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">API Key (X-CAP-API-KEY)</label>
              <input
                type="password"
                required
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Entered directly into server vault"
                className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              />
            </div>
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">API Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Capital.com API key password"
                className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              />
            </div>
            <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px] text-[var(--text-secondary)] leading-relaxed">
              Use the <strong className="text-[var(--text-primary)]">API Key Custom Password</strong> set under Capital.com{' '}
              <em>Settings &rarr; API integrations</em> (not your main login password). {targetEnv} requires an API key created under your{' '}
              <strong className="text-[var(--text-primary)]">{targetEnv}</strong> profile with 2FA enabled.
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              Host: {vault.apiHost}
            </span>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Store & Authenticate {targetEnv}
            </button>
          </div>
        </form>

        <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <h2 className="font-display text-sm font-semibold">
              Verified API Capabilities ({targetEnv})
            </h2>
            <span
              className={`font-mono text-xs font-semibold ${
                vault.sessionActive
                  ? 'text-[var(--positive)]'
                  : vault.lastError
                  ? 'text-[var(--negative)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {vault.sessionActive
                ? 'SESSION ACTIVE'
                : vault.lastError
                ? 'AUTH FAILED (RE-ENTER)'
                : vault.hasCredentials
                ? 'STAGED'
                : 'NOT STAGED'}
            </span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {[
              ['Read account', vault.capabilities.readAccount],
              ['Read market data', vault.capabilities.readMarketData],
              ['Create order', vault.capabilities.createOrder],
              ['Amend / cancel working order', vault.capabilities.amendCancel],
              ['Read deals / positions', vault.capabilities.readDealsPositions],
            ].map(([cap, status]) => (
              <div key={cap} className="py-2.5 flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">{cap}</span>
                <span
                  className={`font-mono font-semibold ${
                    status === 'ENABLED'
                      ? 'text-[var(--positive)]'
                      : status === 'DISABLED'
                      ? 'text-[var(--negative)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {status}
                </span>
              </div>
            ))}
          </div>

          {vault.lastError && (
            <div className="text-xs text-[var(--negative)] bg-[var(--negative)]/10 border border-[var(--negative)]/30 rounded p-2.5">
              {vault.lastError}
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={!vault.hasCredentials}
              onClick={() =>
                runAction(() => api.testVaultCredentials(targetEnv), `Tested ${targetEnv} session`)
              }
              className="flex-1 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
            >
              Test Authentication
            </button>
            <button
              type="button"
              disabled={!vault.hasCredentials}
              onClick={() =>
                runAction(() => api.revokeVaultCredentials(targetEnv), `Revoked ${targetEnv} credentials`)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--negative)] text-white disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Revoke Key
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EnvironmentSelectorView() {
  const { snapshot, runAction, setScreen } = useTrading();
  if (!snapshot) return null;

  const paperAcc = snapshot.accounts.find((a) => a.environment === 'PAPER');
  const liveAcc = snapshot.accounts.find((a) => a.environment === 'LIVE');
  const liveVault = snapshot.vaultStatus.LIVE;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">Paper / Demo / Live Environment Selector</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Explicit three-environment isolation. Paper uses an internal $100,000 virtual ledger with live market quotes; Live execution requires an active Capital.com LIVE session and owner activation.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-[var(--bg-surface)] border border-[var(--paper-cyan)]/50 rounded-lg p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="font-mono text-xs font-bold text-[var(--paper-cyan)]">
              PAPER ENVIRONMENT · VIRTUAL LEDGER
            </div>
            <h2 className="font-display text-lg font-bold">
              Isolated Paper Sandbox (${(paperAcc?.equity ?? 100000).toLocaleString('en-US', { minimumFractionDigits: 2 })})
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Internal deterministic PaperExecutionAdapter with $100,000 virtual capital, bid/ask fills, margin tracking, and automatic tick SL/TP triggers. Zero broker orders dispatched.
            </p>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.switchEnvironment({ environment: 'PAPER' }),
                  'Switched workstation to PAPER virtual environment'
                )
              }
              className="w-full py-2 text-xs font-semibold rounded-md bg-[var(--paper-cyan)] text-[#07090D]"
            >
              {snapshot.activeEnvironment === 'PAPER' ? 'PAPER Active' : 'Switch to PAPER'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction(() => api.resetPaperAccount(100000), 'Reset PAPER balance to $100,000.00')
              }
              className="w-full py-1.5 text-[11px] font-mono rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Reset $100,000 Balance
            </button>
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--demo-blue)]/50 rounded-lg p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="font-mono text-xs font-bold text-[var(--demo-blue)]">DEMO ENVIRONMENT</div>
            <h2 className="font-display text-lg font-bold">
              Capital.com Demo ({snapshot.vaultStatus.DEMO.sessionActive ? 'CONNECTED' : 'DISCONNECTED'})
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Pinned to https://demo-api-capital.backend-capital.com/api/v1. Streams real Capital.com market prices and routes Demo buy/sell orders directly to your Capital.com Demo account.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.switchEnvironment({ environment: 'DEMO' }),
                'Switched workstation to DEMO'
              )
            }
            className="w-full py-2 text-xs font-semibold rounded-md bg-[var(--demo-blue)] text-white"
          >
            {snapshot.activeEnvironment === 'DEMO' ? 'DEMO Active' : 'Switch to DEMO'}
          </button>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--live-crimson)]/50 rounded-lg p-5 space-y-3">
          <div className="font-mono text-xs font-bold text-[var(--live-crimson)]">
            LIVE ENVIRONMENT · REAL CAPITAL
          </div>
          <h2 className="font-display text-lg font-bold">
            Live-Primary ({liveVault.sessionActive ? (liveAcc?.liveArmed ? 'ACTIVE & ARMED' : 'SESSION ACTIVE · READY TO ARM') : 'SESSION OFFLINE'})
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Pinned to https://api-capital.backend-capital.com/api/v1. Vault session:{' '}
            <strong className="font-mono">{liveVault.sessionActive ? 'ACTIVE' : 'NOT AUTHENTICATED'}</strong> · Risk policy automated & manual trading:{' '}
            <strong className="font-mono">{snapshot.riskPolicy.LIVE.allowAutomatedTrading ? 'ENABLED' : 'DISABLED'}</strong>. Arming authorizes both manual tickets and policy-gated automated strategies/ATIE on LIVE.
          </p>

          {!liveVault.sessionActive && (
            <div className="rounded border border-[var(--negative)]/30 bg-[var(--negative)]/10 p-3 text-[11px] space-y-2">
              <div className="text-[var(--negative)] leading-relaxed">
                {liveVault.lastError ?? 'Capital.com LIVE Vault session is not currently active.'}
              </div>
              <div className="text-[var(--text-secondary)]">
                Re-enter fresh LIVE credentials (login email, Live API key, and API Key Custom Password) in the API Vault below to establish a new Capital.com LIVE session.
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setScreen('api_credentials')}
                  className="px-3 py-1.5 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold"
                >
                  Open API Vault (Enter LIVE Credentials)
                </button>
                {liveVault.hasCredentials && (
                  <button
                    type="button"
                    onClick={() =>
                      runAction(() => api.testVaultCredentials('LIVE'), 'Reconnected Capital.com LIVE session')
                    }
                    className="px-3 py-1.5 rounded bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-semibold"
                  >
                    Retry Stored Credentials
                  </button>
                )}
              </div>
            </div>
          )}

          {!liveAcc?.liveArmed ? (
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.switchEnvironment({
                      environment: 'LIVE',
                      armLive: true,
                    }),
                  'LIVE execution armed and selected'
                )
              }
              className="w-full py-2 text-xs font-semibold rounded-md bg-[var(--live-crimson)] text-white"
            >
              Arm & Switch to LIVE
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.switchEnvironment({ environment: 'DEMO', armLive: false }),
                  'Disarmed LIVE execution and returned to DEMO'
                )
              }
              className="w-full py-2 text-xs font-semibold rounded-md bg-[var(--negative)] text-white"
            >
              Disarm LIVE & Return to DEMO
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function SystemHealthOperationsView({ mode }: { mode: 'HEALTH' | 'DIAGNOSTICS' | 'DATA_QUALITY' }) {
  const { snapshot } = useTrading();
  if (!snapshot) return null;

  if (mode === 'DIAGNOSTICS') {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-xl font-bold">Connection Diagnostics & History</h1>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-4 font-medium">Time</th>
                <th className="py-2.5 px-4 font-medium">Env</th>
                <th className="py-2.5 px-4 font-medium">Channel</th>
                <th className="py-2.5 px-4 font-medium">Event</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Latency</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.diagnostics.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No connection diagnostic events recorded yet.
                  </td>
                </tr>
              ) : (
                snapshot.diagnostics.map((d) => (
                  <tr key={d.id} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2.5 px-4 font-mono">{new Date(d.timestamp).toLocaleTimeString()}</td>
                    <td className="py-2.5 px-4 font-mono">{d.environment}</td>
                    <td className="py-2.5 px-4 font-mono">{d.channel}</td>
                    <td className="py-2.5 px-4">{d.event}</td>
                    <td className="py-2.5 px-4 font-mono">{d.status}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{d.latencyMs} ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'DATA_QUALITY') {
    const quotes = Object.values(snapshot.quotes);
    return (
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold">Market Data Quality Monitor</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Source provenance, quote freshness age, and volume classification audit.
          </p>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Epic</th>
                <th className="py-2.5 px-3 font-medium">Source</th>
                <th className="py-2.5 px-3 font-medium">Quality</th>
                <th className="py-2.5 px-3 font-medium">Volume Semantics</th>
                <th className="py-2.5 px-3 font-medium text-right">Last Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {quotes.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                    No Capital.com quotes ingested yet for {snapshot.activeEnvironment}. Authenticate in API Vault to stream live prices.
                  </td>
                </tr>
              ) : (
                quotes.map((q) => (
                  <tr key={q.brokerEpic} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2 px-3 font-mono font-semibold">{q.brokerEpic}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{q.source}</td>
                    <td className={`py-2 px-3 font-mono text-[11px] ${q.quality === 'VALID' ? 'text-[var(--positive)]' : 'text-[var(--warning)]'}`}>
                      {q.quality}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-[var(--text-muted)]">{q.volumeSemantics}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {new Date(q.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">System Health & Operations</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Always-on backend runtime services independent of browser session state.
        </p>
      </div>
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
              <th className="py-2.5 px-4 font-medium">Subsystem</th>
              <th className="py-2.5 px-4 font-medium">Status</th>
              <th className="py-2.5 px-4 font-medium text-right">Latency</th>
              <th className="py-2.5 px-4 font-medium">Detail</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.serviceHealth.map((svc) => (
              <tr key={svc.service} className="border-b border-[var(--border-subtle)]/50">
                <td className="py-3 px-4 font-semibold">{svc.service}</td>
                <td
                  className={`py-3 px-4 font-mono font-semibold ${
                    svc.status === 'HEALTHY'
                      ? 'text-[var(--positive)]'
                      : svc.status === 'DEGRADED'
                      ? 'text-[var(--negative)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {svc.status}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {svc.latencyMs !== null ? `${svc.latencyMs} ms` : '—'}
                </td>
                <td className="py-3 px-4 text-[var(--text-secondary)]">{svc.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NotificationsView() {
  const { snapshot, runAction } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-bold">Notification Center</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Order confirmations, risk blocks, strategy events, and broker alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => runAction(() => api.ackAllNotifications(), 'Marked all notifications read')}
          className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          Acknowledge All
        </button>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg divide-y divide-[var(--border-subtle)]">
        {snapshot.notifications.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            No notifications recorded yet.
          </div>
        ) : (
          snapshot.notifications.map((n) => (
            <div key={n.notificationId} className="p-4 flex items-start justify-between gap-4 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono font-semibold ${
                      n.severity === 'CRITICAL'
                        ? 'text-[var(--negative)]'
                        : n.severity === 'WARNING'
                        ? 'text-[var(--warning)]'
                        : 'text-[var(--accent-teal)]'
                    }`}
                  >
                    {n.severity}
                  </span>
                  <span className="font-semibold text-[var(--text-primary)]">{n.title}</span>
                  {!n.acknowledged && (
                    <span className="font-mono text-[10px] text-[var(--accent-gold)]">UNREAD</span>
                  )}
                </div>
                <p className="text-[var(--text-secondary)] mt-1">{n.message}</p>
              </div>
              <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                {new Date(n.createdAt).toLocaleTimeString()}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function IncidentsAndAuditView({
  mode,
}: {
  mode: 'INCIDENTS' | 'AUDIT' | 'SESSIONS' | 'EMERGENCY' | 'BACKUPS';
}) {
  const { snapshot, runAction, isOperatorAuthenticated } = useTrading();
  const [sessions, setSessions] = useState<
    Array<{ sessionId: string; actor: string; device: string; createdAt: string; lastActiveAt: string }>
  >([]);
  const [chainReport, setChainReport] = useState<{
    valid: boolean;
    checkedCount: number;
    brokenAtAuditId?: string;
    reason?: string;
    totalAuditEntries: number;
    verifiedAt: string;
  } | null>(null);

  useEffect(() => {
    if (mode === 'SESSIONS' && isOperatorAuthenticated) {
      api
        .getSessions()
        .then((res) => setSessions(Array.isArray(res?.sessions) ? res.sessions : []))
        .catch(() => {});
    }
  }, [mode, isOperatorAuthenticated]);

  if (!snapshot) return null;

  if (mode === 'INCIDENTS') {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-xl font-bold">Error & Incident Center</h1>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-4 font-medium">ID</th>
                <th className="py-2.5 px-4 font-medium">Severity</th>
                <th className="py-2.5 px-4 font-medium">Summary</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.incidents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                    No open or historical incidents recorded.
                  </td>
                </tr>
              ) : (
                snapshot.incidents.map((inc) => (
                  <tr key={inc.incidentId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2.5 px-4 font-mono">{inc.incidentId}</td>
                    <td className="py-2.5 px-4 font-mono">{inc.severity}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold">{inc.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{inc.summary}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono">{inc.status}</td>
                    <td className="py-2.5 px-4 text-right">
                      {inc.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => api.resolveIncident(inc.incidentId), `Resolved ${inc.incidentId}`)
                          }
                          className="px-2.5 py-1 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold"
                        >
                          Resolve
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'AUDIT') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold">Audit Trail & Governance Ledger</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Tamper-evident SHA-256 hash chain over execution, risk, configuration, and security events.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {chainReport && (
              <span
                className={`font-mono text-xs font-semibold ${
                  chainReport.valid ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {chainReport.valid
                  ? `SHA-256 VERIFIED (${chainReport.checkedCount}/${chainReport.totalAuditEntries})`
                  : `TAMPER DETECTED AT ${chainReport.brokenAtAuditId ?? 'HEAD'}: ${chainReport.reason ?? ''}`}
              </span>
            )}
            <button
              type="button"
              onClick={async () => {
                const res = await runAction(
                  () => api.verifyAuditChain(),
                  'Verified SHA-256 audit hash chain'
                );
                if (res) setChainReport(res);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10"
            >
              Verify SHA-256 Chain
            </button>
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Time</th>
                <th className="py-2.5 px-3 font-medium">Actor</th>
                <th className="py-2.5 px-3 font-medium">Domain</th>
                <th className="py-2.5 px-3 font-medium">Env</th>
                <th className="py-2.5 px-3 font-medium">Action</th>
                <th className="py-2.5 px-3 font-medium">Summary</th>
                <th className="py-2.5 px-3 font-medium text-right">Hash</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.auditLog.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[var(--text-muted)]">
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                snapshot.auditLog.map((ev) => (
                  <tr key={ev.auditId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2 px-3 font-mono tabular-nums">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2 px-3">{ev.actor}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{ev.domain}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{ev.environment}</td>
                    <td className="py-2 px-3 font-mono text-[11px] text-[var(--accent-teal)]">{ev.action}</td>
                    <td className="py-2 px-3 text-[var(--text-secondary)]">{ev.summary}</td>
                    <td className="py-2 px-3 text-right font-mono text-[10px] text-[var(--text-muted)]">
                      {ev.hash ? ev.hash.slice(0, 10) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'SESSIONS') {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-xl font-bold">Active Sessions & Security</h1>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3 text-xs">
          {!isOperatorAuthenticated ? (
            <p className="text-[var(--text-secondary)]">
              Unlock your operator session in the top bar to view and revoke active control-plane sessions.
            </p>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                  <th className="py-2 font-medium">Session ID</th>
                  <th className="py-2 font-medium">Actor</th>
                  <th className="py-2 font-medium">Last Active</th>
                  <th className="py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[var(--text-muted)]">
                      No active control-plane sessions found.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.sessionId} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2 font-mono">{s.sessionId}</td>
                      <td className="py-2">{s.actor}</td>
                      <td className="py-2 font-mono">{new Date(s.lastActiveAt).toLocaleTimeString()}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await runAction(
                              () => api.revokeSession(s.sessionId),
                              'Session revoked'
                            );
                            if (res) {
                              setSessions((prev) =>
                                prev.filter((item) => item.sessionId !== s.sessionId)
                              );
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-[var(--negative)] text-white"
                        >
                          Revoke
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'EMERGENCY') {
    const em = snapshot.emergency;
    return (
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold">Emergency Controls</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Every emergency operation executes independently and creates an immutable audit record.
          </p>
        </div>

        <div className="space-y-3">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-display font-bold text-sm">
                1. {em.globalNewEntriesBlocked ? 'Resume New Entries' : 'Suspend All New Entries'}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Blocks manual and algorithmic entries immediately while preserving position monitoring and exits.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.triggerEmergency({ action: em.globalNewEntriesBlocked ? 'RESUME_ALL' : 'SUSPEND_ALL' }),
                  em.globalNewEntriesBlocked ? 'Resumed trading entries' : 'Suspended all new entries'
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--negative)] text-white"
            >
              <ShieldAlert className="w-4 h-4" />
              {em.globalNewEntriesBlocked ? 'Lift Global Halt' : 'Suspend New Entries'}
            </button>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-display font-bold text-sm">2. Cancel All Working Orders</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Requests cancellation of active LIMIT/STOP working orders across the active environment.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.triggerEmergency({ action: 'CANCEL_WORKING_ORDERS' }),
                  'Cancelled working orders'
                )
              }
              className="px-4 py-2 text-xs font-semibold rounded-md border border-[var(--negative)] text-[var(--negative)]"
            >
              Cancel Working Orders
            </button>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-display font-bold text-sm">
                3. Flatten Open Positions ({snapshot.activeEnvironment})
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Submits explicit close orders for open positions and reconciles broker confirmation.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.triggerEmergency({ action: 'CLOSE_ALL_POSITIONS' }),
                  'Flattened open positions'
                )
              }
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--negative)] text-white"
            >
              Close Open Positions
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-bold">Backup & Recovery</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Verified full-state snapshots covering instruments, positions, risk policies, and audit ledger.
          </p>
        </div>
        <button
          type="button"
          onClick={() => runAction(() => api.createBackup(), 'Created verified backup snapshot')}
          className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
        >
          Create Verified Snapshot
        </button>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
              <th className="py-2.5 px-4 font-medium">Snapshot ID</th>
              <th className="py-2.5 px-4 font-medium">Scope</th>
              <th className="py-2.5 px-4 font-medium">Created</th>
              <th className="py-2.5 px-4 font-medium">Integrity</th>
              <th className="py-2.5 px-4 font-medium text-right">Size</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.backups.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                  No verified backup snapshots created yet.
                </td>
              </tr>
            ) : (
              snapshot.backups.map((b) => (
                <tr key={b.snapshotId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-2.5 px-4 font-mono font-semibold">{b.snapshotId}</td>
                  <td className="py-2.5 px-4">{b.scope}</td>
                  <td className="py-2.5 px-4 font-mono">{new Date(b.createdAt).toLocaleString()}</td>
                  <td className="py-2.5 px-4 font-mono text-[var(--positive)]">{b.integrityStatus}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {(b.sizeBytes / 1024).toFixed(1)} KB
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
