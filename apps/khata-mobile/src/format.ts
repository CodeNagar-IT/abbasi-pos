import type { MoneyPaisa } from '@abbasi-pos/shared';

export function formatPkr(paisa: MoneyPaisa): string {
  const negative = paisa < 0;
  const absPkr = Math.abs(paisa) / 100;
  const hasFraction = Math.abs(paisa) % 100 !== 0;
  const formatted = absPkr.toLocaleString('en-PK', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${negative ? '-' : ''}Rs. ${formatted}`;
}

export function pkrToPaisa(raw: string): MoneyPaisa {
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createClientUuid(): string {
  const rand = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  return `${rand()}-${rand().slice(0, 4)}-4${rand().slice(1, 4)}-a${rand().slice(1, 4)}-${rand()}${rand().slice(0, 4)}`;
}

export function shortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function shortDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-PK', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
