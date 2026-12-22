import type { ReceiptWidth } from './types';

function readReceiptWidth(): ReceiptWidth {
  const raw = (
    process.env.NEXT_PUBLIC_RECEIPT_WIDTH ??
    process.env.RECEIPT_WIDTH ??
    '80mm'
  )
    .trim()
    .toLowerCase();
  return raw === '58mm' ? '58mm' : '80mm';
}

/**
 * Centralized environment config for `apps/pos-desktop`.
 * Reads `NEXT_PUBLIC_*` on both client and server, with server-side fallbacks
 * to the matching keys in `.env.example` so there is zero drift.
 *
 * Dev/mock seed data is strictly disabled unless ENABLE_DEV_SEED=true
 * (or NEXT_PUBLIC_ENABLE_DEV_SEED=true) is explicitly set.
 */
export const POS_ENV = {
  storeName:
    process.env.NEXT_PUBLIC_STORE_NAME ??
    process.env.STORE_NAME ??
    'Abbasi Karyana Store and General Store',
  receiptWidth: readReceiptWidth(),
  syncApiUrl: (
    process.env.NEXT_PUBLIC_SYNC_API_URL ??
    process.env.SYNC_API_URL ??
    ''
  )
    .trim()
    .replace(/\/+$/, ''),
  syncApiKey: (
    process.env.NEXT_PUBLIC_SYNC_API_KEY ??
    process.env.SYNC_API_KEY ??
    ''
  ).trim(),
  ownerOverridePin: (process.env.NEXT_PUBLIC_OWNER_OVERRIDE_PIN ?? '').trim(),
  enableDevSeed:
    process.env.NEXT_PUBLIC_ENABLE_DEV_SEED === 'true' ||
    process.env.ENABLE_DEV_SEED === 'true',
} as const;
