export type AudioCueKind =
  | 'FILL'
  | 'TP'
  | 'BREAK_EVEN'
  | 'COPILOT'
  | 'RISK_BREAKER'
  | 'INFO'
  | 'ALERT'
  | 'CRITICAL';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine'
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + startOffsetSec;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

/**
 * Pure Web Audio API harmonic chime synthesizer for ATHEER Trading Pro.
 * Zero external audio assets required; respects user mute & master volume.
 */
export function playHarmonicCue(kind: AudioCueKind, volumePct = 65): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const gain = Math.min(1, Math.max(0.02, volumePct / 100)) * 0.14;

    switch (kind) {
      case 'TP':
        // Bright ascending major triad (C5 - E5 - G5 - C6)
        scheduleTone(ctx, 523.25, 0.0, 0.16, gain, 'triangle');
        scheduleTone(ctx, 659.25, 0.07, 0.18, gain, 'triangle');
        scheduleTone(ctx, 783.99, 0.14, 0.2, gain, 'triangle');
        scheduleTone(ctx, 1046.5, 0.21, 0.28, gain * 0.9, 'sine');
        break;
      case 'BREAK_EVEN':
        // Crisp 2-note protective lock chime (G5 -> B5)
        scheduleTone(ctx, 783.99, 0.0, 0.14, gain, 'sine');
        scheduleTone(ctx, 987.77, 0.08, 0.2, gain, 'sine');
        break;
      case 'COPILOT':
        // Soft inquisitive fifth interval (D5 -> A5)
        scheduleTone(ctx, 587.33, 0.0, 0.15, gain, 'sine');
        scheduleTone(ctx, 880.0, 0.09, 0.22, gain * 0.9, 'sine');
        break;
      case 'RISK_BREAKER':
      case 'CRITICAL':
        // Urgent low descending double-pulse
        scheduleTone(ctx, 311.13, 0.0, 0.16, gain * 1.1, 'sawtooth');
        scheduleTone(ctx, 233.08, 0.16, 0.26, gain * 1.1, 'sawtooth');
        break;
      case 'FILL':
        scheduleTone(ctx, 659.25, 0.0, 0.12, gain, 'sine');
        scheduleTone(ctx, 987.77, 0.06, 0.18, gain * 0.95, 'sine');
        break;
      case 'ALERT':
        scheduleTone(ctx, 520, 0.0, 0.2, gain, 'triangle');
        break;
      case 'INFO':
      default:
        scheduleTone(ctx, 622.25, 0.0, 0.16, gain * 0.85, 'sine');
        break;
    }
  } catch {
    // Browser may block AudioContext prior to user interaction
  }
}
