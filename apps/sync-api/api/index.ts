import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSyncHandler } from '../src/handler.js';
import { PgSyncStore } from '../src/pg-store.js';
import { SyncStore, type SyncStoreAdapter } from '../src/store.js';

let cachedHandler: ReturnType<typeof createSyncHandler> | null = null;

function buildHandler() {
  const mode = (process.env.SYNC_STORAGE_MODE ?? 'postgres').trim().toLowerCase();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const apiKey = process.env.SYNC_API_KEY;
  const corsOrigin =
    process.env.CORS_ORIGIN ??
    'http://localhost:3000,https://api-abbasi.codenagar.com';

  let store: SyncStoreAdapter;
  if (mode === 'file') {
    store = new SyncStore(process.env.SYNC_DB_PATH ?? './data/sync-state.json');
  } else {
    if (!databaseUrl) {
      throw new Error(
        'DATABASE_URL must be configured in Vercel environment variables when SYNC_STORAGE_MODE=postgres.',
      );
    }
    store = new PgSyncStore(databaseUrl);
  }

  return createSyncHandler({ store, apiKey, corsOrigin });
}

export async function dispatchVercelRoute(
  req: IncomingMessage,
  res: ServerResponse,
  fixedPath: string,
): Promise<void> {
  if (!cachedHandler) {
    cachedHandler = buildHandler();
  }
  const origUrl = req.url ?? '/';
  const qIdx = origUrl.indexOf('?');
  const search = qIdx >= 0 ? origUrl.slice(qIdx) : '';
  req.url = `${fixedPath}${search}`;
  await cachedHandler(req, res);
}

/**
 * Vercel Serverless Function fallback entry point.
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (!cachedHandler) {
    cachedHandler = buildHandler();
  }
  await cachedHandler(req, res);
}
