/**
 * Production-first environment configuration for `apps/khata-mobile` (Expo).
 * Never falls back to `localhost` or `10.0.2.2` in production builds.
 */
export const MOBILE_ENV = {
  storeName:
    process.env.EXPO_PUBLIC_STORE_NAME ??
    'Abbasi Karyana Store and General Store',
  syncApiUrl: (
    process.env.EXPO_PUBLIC_SYNC_API_URL ??
    'https://api-abbasi.codenagar.com'
  )
    .trim()
    .replace(/\/+$/, ''),
  syncApiKey: (process.env.EXPO_PUBLIC_SYNC_API_KEY ?? '').trim(),
  enableDevSeed: process.env.EXPO_PUBLIC_ENABLE_DEV_SEED === 'true',
} as const;
