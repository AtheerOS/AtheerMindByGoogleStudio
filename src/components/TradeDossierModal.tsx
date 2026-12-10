import React from 'react';
import { Download, Printer, ShieldCheck, X } from 'lucide-react';
import type { TradeDossier } from '../types/trading.ts';

interface TradeDossierModalProps {
  dossier: TradeDossier;
  onClose: () => void;
}

function downloadBlob(filename: string, mime: string, text: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportDossierJson(dossier: TradeDossier): void {
  downloadBlob(
    `ATHEER_Dossier_${dossier.brokerEpic}_${dossier.dossierId}.json`,
    'application/json',
    JSON.stringify(dossier, null, 2)
  );
}

export function exportDossierCsv(dossier: TradeDossier): void {
  const headers = [
    'dossierId',
    'environment',
    'brokerEpic',
    'direction',
    'skillId',
    'conflictPolicy',
    'sizeMultiplier',
    'requestedSize',
    'executedPrice',
    'stopLoss',
    'takeProfit',
    'realizedPips',
    'maxFavorablePips',
    'maxAdversePips',
    'entrySpreadPips',
    'slippagePips',
    'status',
    'openedAt',
    'closedAt',
  ];
  const values = [
    dossier.dossierId,
    dossier.environment,
    dossier.brokerEpic,
    dossier.direction,
    dossier.skillId,
    dossier.conflictPolicy,
    dossier.sizeMultiplier,
    dossier.requestedSize,
    dossier.executedPrice,
    dossier.stopLoss ?? '',
    dossier.takeProfit ?? '',
    dossier.realizedPips,
    dossier.maxFavorablePips,
    dossier.maxAdversePips,
    dossier.entrySpreadPips,
    dossier.slippagePips,
    dossier.status,
    dossier.openedAt,
    dossier.closedAt ?? '',
  ];
  const csv = `${headers.join(',')}\n${values.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')}`;
  downloadBlob(
    `ATHEER_Dossier_${dossier.brokerEpic}_${dossier.dossierId}.csv`,
    'text/csv',
    csv
  );
}

export function TradeDossierModal({ dossier, onClose }: TradeDossierModalProps) {
  const realizedUsd = dossier.realizedPnlScaled / 1e8;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dossier-modal-title"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--accent-teal)]" />
              <h2 id="dossier-modal-title" className="font-display text-sm font-semibold">
                Forensic Trade Dossier · {dossier.brokerEpic} ({dossier.direction})
              </h2>
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
              {dossier.dossierId} · {dossier.environment} · {dossier.skillId} · {dossier.status}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportDossierJson(dossier)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>
            <button
              type="button"
              onClick={() => exportDossierCsv(dossier)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] hover:border-[var(--accent-gold)] whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dossier modal"
              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Quantitative Excursion & Execution Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 font-mono tabular-nums">
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Entry / Size</div>
              <div className="font-semibold mt-0.5">
                {dossier.executedPrice} · {dossier.requestedSize}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">SL / TP</div>
              <div className="font-semibold mt-0.5">
                {dossier.stopLoss ?? '—'} / {dossier.takeProfit ?? '—'}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Realized</div>
              <div
                className={`font-semibold mt-0.5 ${
                  dossier.realizedPips >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {dossier.realizedPips >= 0 ? '+' : ''}
                {dossier.realizedPips.toFixed(1)}p (${realizedUsd.toFixed(2)})
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">MFE / MAE (pips)</div>
              <div className="font-semibold mt-0.5">
                <span className="text-[var(--positive)]">+{dossier.maxFavorablePips.toFixed(1)}</span>
                {' / '}
                <span className="text-[var(--negative)]">-{dossier.maxAdversePips.toFixed(1)}</span>
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Spread / Slip</div>
              <div className="font-semibold mt-0.5">
                {dossier.entrySpreadPips.toFixed(1)}p / {dossier.slippagePips.toFixed(1)}p
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Size Mult</div>
              <div className="font-semibold mt-0.5 text-[var(--accent-gold)]">
                {(dossier.sizeMultiplier * 100).toFixed(0)}% ({dossier.origin})
              </div>
            </div>
          </div>

          <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
            <div className="text-[10px] font-mono uppercase text-[var(--text-muted)]">
              Entry Thesis &amp; Rationale
            </div>
            <p className="mt-1 text-[var(--text-primary)] leading-relaxed">{dossier.entryRationale}</p>
          </div>

          {/* 4-Stage Conflict Adjudication Snapshot */}
          {dossier.adjudicationSnapshot && (
            <div className="p-3.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display font-semibold">
                  4-Stage Conflict Adjudication ({dossier.adjudicationSnapshot.policyApplied})
                </span>
                <span className="font-mono text-[11px] text-[var(--accent-teal)]">
                  Regime: {dossier.adjudicationSnapshot.regime} · Winner: {dossier.adjudicationSnapshot.winningSkillId ?? 'MANUAL'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">1. Horizon Triage</div>
                  <div className="mt-0.5">{dossier.adjudicationSnapshot.stageNotes.stage1HorizonTriage}</div>
                </div>
                <div className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">2. Regime Weighting</div>
                  <div className="mt-0.5">{dossier.adjudicationSnapshot.stageNotes.stage2RegimeWeighting}</div>
                </div>
                <div className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">3. Cross-Asset Critique</div>
                  <div className="mt-0.5">{dossier.adjudicationSnapshot.stageNotes.stage3CrossAssetCritique}</div>
                </div>
                <div className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">4. Policy Resolution</div>
                  <div className="mt-0.5">{dossier.adjudicationSnapshot.stageNotes.stage4PolicyResolution}</div>
                </div>
              </div>
            </div>
          )}

          {/* Ghosted Suppressed Theses */}
          {dossier.suppressedTheses.length > 0 && (
            <div className="p-3.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2">
              <div className="font-display font-semibold text-[var(--accent-violet)]">
                Suppressed Competing Theses ({dossier.suppressedTheses.length})
              </div>
              <div className="space-y-1.5">
                {dossier.suppressedTheses.map((th) => (
                  <div
                    key={th.thesisId}
                    className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div>
                      <span className="font-mono font-semibold">{th.skillId}</span> ·{' '}
                      <span className={th.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}>
                        {th.direction}
                      </span>{' '}
                      @ {th.entryPrice} (SL {th.stopLoss} / TP {th.takeProfit})
                    </div>
                    <span className="font-mono text-[var(--text-muted)]">
                      Score {th.regimeWeightedScore} · {th.suppressionReason}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* RiskWarden Preflight Checks & Supervision Timeline */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-3.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2">
              <div className="font-display font-semibold">
                RiskWarden Preflight Checks ({dossier.riskChecksSummary.length})
              </div>
              {dossier.riskChecksSummary.length === 0 ? (
                <div className="text-[var(--text-muted)]">No check log captured.</div>
              ) : (
                <div className="space-y-1">
                  {dossier.riskChecksSummary.map((chk, idx) => (
                    <div
                      key={`${chk.name}-${idx}`}
                      className="flex items-start justify-between gap-2 p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]"
                    >
                      <div>
                        <div className="font-semibold">{chk.name}</div>
                        <div className="text-[var(--text-muted)]">{chk.detail}</div>
                      </div>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          chk.status === 'PASS'
                            ? 'text-[var(--positive)]'
                            : chk.status === 'WARN'
                            ? 'text-[var(--warning)]'
                            : 'text-[var(--negative)]'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2">
              <div className="font-display font-semibold">
                Supervision &amp; Lifecycle Timeline ({dossier.supervisionTimeline.length})
              </div>
              {dossier.supervisionTimeline.length === 0 ? (
                <div className="text-[var(--text-muted)]">No lifecycle events recorded yet.</div>
              ) : (
                <div className="space-y-1 max-h-56 overflow-y-auto">
                  {dossier.supervisionTimeline.map((ev, idx) => (
                    <div
                      key={`${ev.timestamp}-${idx}`}
                      className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]"
                    >
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="font-semibold text-[var(--accent-teal)]">{ev.action}</span>
                        <span className="text-[var(--text-muted)]">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[var(--text-secondary)]">{ev.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
