import { createServer } from 'node:http';
import { createSyncHandler } from './handler.js';
import { PgSyncStore } from './pg-store.js';
import { SyncStore, type SyncStoreAdapter } from './store.js';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '0.0.0.0';
const SYNC_API_KEY = process.env.SYNC_API_KEY;
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:3000';
const DATABASE_URL = process.env.DATABASE_URL?.trim();
const SYNC_STORAGE_MODE = (process.env.SYNC_STORAGE_MODE ?? '').trim().toLowerCase();
const SYNC_DB_PATH = process.env.SYNC_DB_PATH ?? './data/sync-state.json';

function createConfiguredStore(): { store: SyncStoreAdapter; label: string } {
  if (SYNC_STORAGE_MODE === 'file') {
    console.warn(
      '[abbasi-sync-api] Running with explicit local file fallback (SYNC_STORAGE_MODE=file). Do NOT use ephemeral disk in production.',
    );
    return {
      store: new SyncStore(SYNC_DB_PATH),
      label: `file (${SYNC_DB_PATH})`,
    };
  }

  if (!DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is required for persistent PostgreSQL/Neon storage. ' +
        'Set DATABASE_URL, or explicitly set SYNC_STORAGE_MODE=file for local development.',
    );
  }

  return {
    store: new PgSyncStore(DATABASE_URL),
    label: 'postgres (DATABASE_URL)',
  };
}

async function start(): Promise<void> {
  const { store, label } = createConfiguredStore();
  if (store instanceof PgSyncStore) {
    await store.ensureSchema();
  }

  const handler = createSyncHandler({
    store,
    apiKey: SYNC_API_KEY,
    corsOrigin: CORS_ORIGIN,
  });

  const server = createServer((req, res) => {
    void handler(req, res).catch((err) => {
      console.error('[sync-api] Unhandled error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      }
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `[abbasi-sync-api] Listening on http://${HOST}:${PORT} (storage: ${label}, cors: ${CORS_ORIGIN})`,
    );
    if (!SYNC_API_KEY) {
      console.warn(
        '[abbasi-sync-api] WARNING: SYNC_API_KEY is not set; authenticated endpoints will return 500 until configured.',
      );
    }
  });
}

void start().catch((err) => {
  console.error('[abbasi-sync-api] Fatal startup error:', err);
  process.exit(1);
});
