import React, { useEffect, useState } from 'react';
import { FileCode2, Save, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type { SkillAutonomyMode, SkillProfileSummary } from '../types/trading.ts';

interface SkillEditorProps {
  skillId: string;
  initialSkill?: SkillProfileSummary;
  onClose: () => void;
}

const AUTONOMY_MODES: SkillAutonomyMode[] = ['OFF', 'SHADOW', 'CO_PILOT', 'AUTO'];

export function SkillEditor({ skillId, initialSkill, onClose }: SkillEditorProps) {
  const { runAction, notify } = useTrading();
  const [skill, setSkill] = useState<SkillProfileSummary | null>(initialSkill ?? null);
  const [activeSkillId, setActiveSkillId] = useState(skillId);
  const [content, setContent] = useState(initialSkill?.content ?? '');
  const [loading, setLoading] = useState(!initialSkill);
  const [saving, setSaving] = useState(false);

  // Natural-Language Skill Architect state
  const [architectPrompt, setArchitectPrompt] = useState('');
  const [architectHorizon, setArchitectHorizon] = useState<'SCALP' | 'INTRADAY' | 'SWING'>('SCALP');
  const [architectAsset, setArchitectAsset] = useState(initialSkill?.targetAsset ?? 'OIL_CRUDE');
  const [architecting, setArchitecting] = useState(false);

  useEffect(() => {
    setActiveSkillId(skillId);
  }, [skillId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getSkill(activeSkillId)
      .then((res) => {
        if (!active) return;
        setSkill(res.skill);
        setContent(res.skill.content);
        setArchitectHorizon(res.skill.horizon);
        setArchitectAsset(res.skill.targetAsset);
      })
      .catch(() => {
        // Keep initial draft when creating a brand-new skill via Architect
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSkillId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleArchitectDraft = async () => {
    const prompt = architectPrompt.trim();
    if (prompt.length < 10) {
      notify('WARNING', 'Architect prompt too short', 'Describe the strategy logic, asset, and exit rules (min 10 chars).');
      return;
    }
    setArchitecting(true);
    try {
      const res = await api.architectSkillDraft({
        prompt,
        skillId: activeSkillId,
        targetAsset: architectAsset.trim().toUpperCase() || undefined,
        horizon: architectHorizon,
      });
      setContent(res.content);
      notify(
        'SUCCESS',
        `Drafted ${res.skillId}.md`,
        res.usedGemini ? 'Synthesized with Gemini 4 Hydrogen' : 'Synthesized with deterministic quant blueprint'
      );
    } catch (err) {
      notify('ERROR', 'Skill Architect failed', err instanceof Error ? err.message : undefined);
    } finally {
      setArchitecting(false);
    }
  };

  const handleSave = async () => {
    if (content.trim().length < 20) {
      notify('WARNING', 'Skill Markdown too short', 'Provide valid strategy instructions (at least 20 characters).');
      return;
    }
    setSaving(true);
    try {
      const res = await runAction(
        () => api.saveSkill(activeSkillId, content),
        `Saved skill ${activeSkillId}.md to live repository`
      );
      if (res) {
        setSkill(res.skill);
        if (res.skill.quarantined) {
          notify(
            'WARNING',
            'Skill Quarantined by Anti-Lookahead Guard',
            res.skill.quarantineReason ?? res.skill.antiLookaheadIssues.join('; ')
          );
        } else {
          onClose();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skill-editor-title"
    >
      <div className="w-full max-w-4xl bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileCode2 className="w-4 h-4 text-[var(--accent-gold)] shrink-0" />
            <div className="min-w-0">
              <h2 id="skill-editor-title" className="font-display text-sm font-semibold truncate">
                ATHEER Studio IDE · {activeSkillId}.md
              </h2>
              <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                {skill
                  ? `${skill.title} · Asset ${skill.targetAsset} · ${skill.horizon} · ${skill.lotMode} · Max ${skill.maxDailyTrades}/day`
                  : 'Hot-reloaded Markdown strategy specification'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close skill editor"
            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-input)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 flex flex-col gap-3 min-h-0 overflow-y-auto">
          {/* Autonomy + Anti-Lookahead Status Bar */}
          <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {skill?.quarantined || skill?.antiLookaheadPassed === false ? (
                <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[var(--negative)]">
                  <ShieldAlert className="w-4 h-4" />
                  QUARANTINED · {skill.quarantineReason ?? skill.antiLookaheadIssues.join('; ')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[var(--positive)]">
                  <ShieldCheck className="w-4 h-4" />
                  Anti-Lookahead Check: PASS
                </span>
              )}
            </div>

            {skill && (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">Autonomy:</span>
                {AUTONOMY_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.setSkillAutonomy(activeSkillId, mode),
                        `Set ${activeSkillId} autonomy to ${mode}`
                      ).then((res) => {
                        if (res?.skill) setSkill(res.skill);
                      })
                    }
                    className={`px-2 py-1 rounded font-mono text-[11px] font-semibold border whitespace-nowrap ${
                      skill.autonomyMode === mode
                        ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-teal)] text-[var(--accent-teal)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Natural-Language Skill Architect */}
          <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display font-semibold text-[var(--accent-violet)]">
                <Sparkles className="w-3.5 h-3.5" />
                Natural-Language Skill Architect
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                Generates strictly causal Markdown rules (zero future lookahead)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={architectPrompt}
                onChange={(e) => setArchitectPrompt(e.target.value)}
                placeholder="Describe strategy thesis, entry triggers, break-even & exit rules..."
                className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-violet)]"
              />
              <input
                type="text"
                value={architectAsset}
                onChange={(e) => setArchitectAsset(e.target.value)}
                placeholder="OIL_CRUDE"
                className="w-28 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono"
              />
              <select
                value={architectHorizon}
                onChange={(e) => setArchitectHorizon(e.target.value as 'SCALP' | 'INTRADAY' | 'SWING')}
                className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono"
              >
                <option value="SCALP">SCALP</option>
                <option value="INTRADAY">INTRADAY</option>
                <option value="SWING">SWING</option>
              </select>
              <button
                type="button"
                disabled={architecting}
                onClick={handleArchitectDraft}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--accent-violet)] text-white font-semibold disabled:opacity-40 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {architecting ? 'Drafting...' : 'Draft with AI'}
              </button>
            </div>
          </div>

          {loading ? (
            <div className="flex-1 min-h-[320px] flex items-center justify-center text-xs font-mono text-[var(--text-muted)] bg-[var(--bg-input)] rounded-md border border-[var(--border-subtle)]">
              Loading {activeSkillId}.md...
            </div>
          ) : (
            <textarea
              dir="ltr"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[340px] w-full p-3.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] focus:border-[var(--accent-teal)] outline-none font-mono text-xs leading-relaxed text-[var(--text-primary)] resize-none"
            />
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
            {content.length} chars · {content.split('\n').length} lines · Hard-coded Risk Firewall always enforced
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={loading || saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save & Hot-Reload'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
