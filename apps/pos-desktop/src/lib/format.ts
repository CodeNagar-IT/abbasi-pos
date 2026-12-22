import type { MoneyPaisa } from '@abbasi-pos/shared';
import type { DiscountMode } from './types';

/** Formats integer paisa into PKR display string (e.g. `Rs. 1,250` or `Rs. 1,250.50`). */
export function formatPkr(paisa: MoneyPaisa, showDecimals = false): string {
  const negative = paisa < 0;
  const absPkr = Math.abs(paisa) / 100;
  const hasFraction = Math.abs(paisa) % 100 !== 0;
  const formatted = absPkr.toLocaleString('en-PK', {
    minimumFractionDigits: showDecimals || hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${negative ? '-' : ''}Rs. ${formatted}`;
}

/** Converts user-entered PKR string/number into safe integer paisa. */
export function pkrToPaisa(value: string | number): MoneyPaisa {
  const parsed = typeof value === 'number' ? value : Number(value.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

/** Computes integer paisa discount from fixed paisa or percentage (0-100). */
export function computeDiscountPaisa(
  grossPaisa: MoneyPaisa,
  mode: DiscountMode,
  value: number,
): MoneyPaisa {
  if (!Number.isFinite(value) || value <= 0 || grossPaisa <= 0) return 0;
  if (mode === 'percent') {
    const pct = Math.min(100, Math.max(0, value));
    return Math.round((grossPaisa * pct) / 100);
  }
  return Math.min(grossPaisa, Math.round(value));
}

export function createId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function createClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `uuid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function createInvoiceNumber(sequence: number, isReturn = false): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = String(sequence).padStart(4, '0');
  return `${isReturn ? 'CRN' : 'INV'}-${y}${m}${d}-${seq}`;
}

/**
 * Generates crisp Web Audio feedback tones for Speedex SP 8600 scanning & checkout.
 * Zero external sound files needed; fails silently if browser blocks audio.
 */
export function playTone(kind: 'scan' | 'error' | 'checkout' | 'hold'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (kind === 'scan') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.09);
    } else if (kind === 'error') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(165, now + 0.08);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (kind === 'checkout') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(659, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
      osc.frequency.setValueAtTime(1174, now + 0.16);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    setTimeout(() => {
      void ctx.close();
    }, 450);
  } catch {
    // Ignore audio initialization errors on restricted kiosks
  }
}
