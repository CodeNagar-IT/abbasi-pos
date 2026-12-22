import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { OutboxEvent } from '@abbasi-pos/shared';
import type { SyncStoreAdapter } from './store.js';

export interface SyncHandlerOptions {
  store: SyncStoreAdapter;
  apiKey?: string | undefined;
  corsOrigin?: string | undefined;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB free-tier friendly cap

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  corsOrigin = '*',
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request payload exceeds 2MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });

    req.on('error', reject);
  });
}

function extractApiKey(req: IncomingMessage): string | null {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

function isAuthorized(req: IncomingMessage, expectedKey: string | undefined): {
  ok: boolean;
  status: number;
  error?: string;
} {
  if (!expectedKey) {
    return {
      ok: false,
      status: 500,
      error: 'SYNC_API_KEY is not configured on the server.',
    };
  }
  const provided = extractApiKey(req);
  if (!provided) {
    return { ok: false, status: 401, error: 'Missing API key (x-api-key or Bearer token).' };
  }

  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expectedKey, 'utf-8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 403, error: 'Invalid API key.' };
  }
  return { ok: true, status: 200 };
}

function resolveCorsOrigin(req: IncomingMessage, configured: string): string {
  const allowedList = configured
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';

  if (allowedList.length === 0) return 'http://localhost:3000';
  if (allowedList.includes('*')) return reqOrigin || '*';
  if (reqOrigin && allowedList.includes(reqOrigin)) return reqOrigin;
  // Default to first explicitly allowed origin
  return allowedList[0] ?? 'http://localhost:3000';
}

/**
 * Creates a lightweight, serverless-friendly HTTP request handler for sync-api.
 * Mountable on Node's `http.createServer` or Vercel serverless functions.
 */
export function createSyncHandler(options: SyncHandlerOptions) {
  const { store } = options;
  const configuredCors = options.corsOrigin ?? 'http://localhost:3000';
  const startedAt = Date.now();

  return async function handleSyncRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');

    // Recover original pathname when rewritten by Vercel (/api/index?__path=/api/...)
    const rewrittenPath = url.searchParams.get('__path');
    if (rewrittenPath) {
      url.searchParams.delete('__path');
    }
    const headerPath =
      typeof req.headers['x-invoke-path'] === 'string' && req.headers['x-invoke-path'] !== '/api/index'
        ? req.headers['x-invoke-path']
        : typeof req.headers['x-matched-path'] === 'string' && req.headers['x-matched-path'] !== '/api/index'
          ? req.headers['x-matched-path']
          : null;
    const rawPathname = rewrittenPath ?? headerPath ?? url.pathname;
    const pathname = rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`;

    const corsOrigin = resolveCorsOrigin(req, configuredCors);

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
      });
      res.end();
      return;
    }

    // Public health check endpoint reporting DB connection status (ok / error)
    if (pathname === '/api/health' && method === 'GET') {
      try {
        const metrics = await store.getHealthMetrics();
        sendJson(
          res,
          200,
          {
            status: 'ok',
            dbStatus: 'ok',
            service: 'abbasi-sync-api',
            uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
            serverTime: new Date().toISOString(),
            ...metrics,
          },
          corsOrigin,
        );
      } catch (err) {
        sendJson(
          res,
          503,
          {
            status: 'error',
            dbStatus: 'error',
            service: 'abbasi-sync-api',
            serverTime: new Date().toISOString(),
            error: err instanceof Error ? err.message : 'Database connection check failed.',
          },
          corsOrigin,
        );
      }
      return;
    }

    // All sync & snapshot endpoints require API key auth
    const auth = isAuthorized(req, options.apiKey);
    if (!auth.ok) {
      sendJson(res, auth.status, { error: auth.error }, corsOrigin);
      return;
    }

    // Batch push endpoint with idempotency checks on clientUuid
    if (pathname === '/api/sync/push' && method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const events = Array.isArray(body)
          ? (body as OutboxEvent[])
          : body &&
              typeof body === 'object' &&
              Array.isArray((body as { events?: unknown }).events)
            ? ((body as { events: OutboxEvent[] }).events)
            : null;

        if (!events) {
          sendJson(
            res,
            400,
            { error: 'Expected JSON array of OutboxEvent[] or { events: OutboxEvent[] }.' },
            corsOrigin,
          );
          return;
        }

        const summary = await store.pushBatch(events);
        sendJson(res, 200, summary, corsOrigin);
      } catch (err) {
        sendJson(
          res,
          400,
          { error: err instanceof Error ? err.message : 'Failed to process push batch.' },
          corsOrigin,
        );
      }
      return;
    }

    // Incremental pull endpoint (?since=ISO_TIMESTAMP)
    if (pathname === '/api/sync/pull' && method === 'GET') {
      try {
        const since = url.searchParams.get('since');
        const payload = await store.pullSince(since);
        sendJson(res, 200, payload, corsOrigin);
      } catch (err) {
        sendJson(
          res,
          400,
          { error: err instanceof Error ? err.message : 'Invalid pull query.' },
          corsOrigin,
        );
      }
      return;
    }

    // Daily stock snapshot job / query
    if (pathname === '/api/snapshots/daily') {
      if (method === 'POST') {
        try {
          const body = (await readJsonBody(req)) as { date?: string };
          const date = url.searchParams.get('date') ?? body?.date;
          const rows = await store.recordDailyStockSnapshot(date);
          sendJson(
            res,
            200,
            {
              date: date ?? new Date().toISOString().slice(0, 10),
              count: rows.length,
              rows,
            },
            corsOrigin,
          );
        } catch (err) {
          sendJson(
            res,
            400,
            { error: err instanceof Error ? err.message : 'Failed to record daily snapshot.' },
            corsOrigin,
          );
        }
        return;
      }

      if (method === 'GET') {
        const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
        const rows = await store.getDailyStockSnapshot(date);
        if (!rows) {
          sendJson(
            res,
            404,
            { error: `No snapshot recorded for date "${date}".` },
            corsOrigin,
          );
          return;
        }
        sendJson(res, 200, { date, count: rows.length, rows }, corsOrigin);
        return;
      }
    }

    sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` }, corsOrigin);
  };
}
