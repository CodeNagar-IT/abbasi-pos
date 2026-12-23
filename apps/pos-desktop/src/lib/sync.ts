import {
  mergeBatchMetadataLWW,
  mergeCustomerMetadataLWW,
  mergeKhataLedger,
  mergeProductMetadataLWW,
  mergeStockMovements,
  mergeSupplierReturnBucketLWW,
  type Customer,
  type KhataLedgerEntry,
  type OutboxEvent,
  type Product,
  type ProductBatch,
  type Sale,
  type StockMovement,
  type SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import { POS_ENV } from './env';
import type { PosDatabaseSnapshot } from './types';

const SYNC_TIMEOUT_MS = 25_000;
const PUSH_BATCH_SIZE = 50;

export interface DesktopSyncResult {
  ok: boolean;
  url: string;
  httpStatus?: number;
  pushedAccepted: number;
  pushedDeduplicated: number;
  pushedRejected: number;
  pulledCount: number;
  syncedAt: string | null;
  message: string;
  errorDetail?: string;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes a real cloud sync cycle against `apps/sync-api` (Neon PostgreSQL):
 *   1. Pushes pending OutboxEvent[] batches via POST /api/sync/push
 *   2. Marks an event `synced` ONLY after a verified HTTP 2xx response reports
 *      status `accepted` or `duplicate` for that exact `clientUuid`.
 *   3. Pulls incremental server changes via GET /api/sync/pull?since=...
 *   4. Merges using deterministic @abbasi-pos/shared rules.
 *
 * Never simulates success. On failure, failed/pending items remain `pending`
 * with `lastError` populated and exact HTTP status + URL + error text returned.
 */
export async function runDesktopCloudSync(
  snapshot: PosDatabaseSnapshot,
  options?: { forceFullPull?: boolean },
): Promise<{ nextSnapshot: PosDatabaseSnapshot; result: DesktopSyncResult }> {
  const baseUrl = POS_ENV.syncApiUrl;
  const apiKey = POS_ENV.syncApiKey;

  if (!baseUrl) {
    return {
      nextSnapshot: snapshot,
      result: {
        ok: false,
        url: '',
        pushedAccepted: 0,
        pushedDeduplicated: 0,
        pushedRejected: 0,
        pulledCount: 0,
        syncedAt: null,
        message: 'Sync URL not configured (NEXT_PUBLIC_SYNC_API_URL missing).',
        errorDetail: 'Set NEXT_PUBLIC_SYNC_API_URL in apps/pos-desktop/.env.local and rebuild.',
      },
    };
  }

  if (!apiKey) {
    return {
      nextSnapshot: snapshot,
      result: {
        ok: false,
        url: baseUrl,
        pushedAccepted: 0,
        pushedDeduplicated: 0,
        pushedRejected: 0,
        pulledCount: 0,
        syncedAt: null,
        message: 'Sync API key not configured (NEXT_PUBLIC_SYNC_API_KEY missing).',
        errorDetail: 'Set NEXT_PUBLIC_SYNC_API_KEY in apps/pos-desktop/.env.local and rebuild.',
      },
    };
  }

  const pushUrl = `${baseUrl}/api/sync/push`;
  const pending = snapshot.outbox.filter((e) => e.status === 'pending' || e.status === 'failed');
  let pushedAccepted = 0;
  let pushedDeduplicated = 0;
  let pushedRejected = 0;
  const syncedUuids = new Set<string>();
  const rejectedErrors = new Map<string, string>();
  const attemptedUuids = new Set<string>();

  // 1) Push pending outbox events in safe batches
  for (let i = 0; i < pending.length; i += PUSH_BATCH_SIZE) {
    const batch = pending.slice(i, i + PUSH_BATCH_SIZE);
    for (const ev of batch) attemptedUuids.add(ev.clientUuid);

    let res: Response;
    try {
      res = await fetchWithTimeout(pushUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({ events: batch }),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[AbbasiSync] Network error on POST ${pushUrl}:`, detail);
      const nextOutbox = snapshot.outbox.map((ev) =>
        attemptedUuids.has(ev.clientUuid) && !syncedUuids.has(ev.clientUuid)
          ? { ...ev, status: 'pending' as const, attempts: ev.attempts + 1, lastError: detail }
          : ev,
      );
      return {
        nextSnapshot: { ...snapshot, outbox: nextOutbox },
        result: {
          ok: false,
          url: pushUrl,
          pushedAccepted,
          pushedDeduplicated,
          pushedRejected,
          pulledCount: 0,
          syncedAt: null,
          message: `Sync failed (network error) contacting ${pushUrl}`,
          errorDetail: detail,
        },
      };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const detail = `HTTP ${res.status} from ${pushUrl}: ${errText || res.statusText}`;
      console.error(`[AbbasiSync] ${detail}`);
      const nextOutbox = snapshot.outbox.map((ev) =>
        attemptedUuids.has(ev.clientUuid) && !syncedUuids.has(ev.clientUuid)
          ? { ...ev, status: 'pending' as const, attempts: ev.attempts + 1, lastError: detail }
          : ev,
      );
      return {
        nextSnapshot: { ...snapshot, outbox: nextOutbox },
        result: {
          ok: false,
          url: pushUrl,
          httpStatus: res.status,
          pushedAccepted,
          pushedDeduplicated,
          pushedRejected,
          pulledCount: 0,
          syncedAt: null,
          message: `Push failed (HTTP ${res.status}). Items kept pending.`,
          errorDetail: detail,
        },
      };
    }

    const summary = (await res.json()) as {
      accepted?: number;
      deduplicated?: number;
      rejected?: number;
      results?: Array<{ clientUuid: string; status: string; reason?: string }>;
    };

    pushedAccepted += summary.accepted ?? 0;
    pushedDeduplicated += summary.deduplicated ?? 0;
    pushedRejected += summary.rejected ?? 0;

    for (const r of summary.results ?? []) {
      if (r.status === 'accepted' || r.status === 'duplicate') {
        syncedUuids.add(r.clientUuid);
      } else {
        rejectedErrors.set(r.clientUuid, r.reason ?? 'Rejected by server');
      }
    }
  }

  // 2) Incremental pull from cloud (full pull when forceFullPull or never synced)
  const since = options?.forceFullPull ? null : (snapshot.settings.lastSyncedAt ?? null);
  const pullUrl = since
    ? `${baseUrl}/api/sync/pull?since=${encodeURIComponent(since)}`
    : `${baseUrl}/api/sync/pull`;

  let pullRes: Response;
  try {
    pullRes = await fetchWithTimeout(pullUrl, {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`[AbbasiSync] Network error on GET ${pullUrl}:`, detail);
    const nowErr = new Date().toISOString();
    const nextOutbox = snapshot.outbox.map((ev) =>
      syncedUuids.has(ev.clientUuid)
        ? { ...ev, status: 'synced' as const, syncedAt: nowErr, lastError: null }
        : ev,
    );
    return {
      nextSnapshot: { ...snapshot, outbox: nextOutbox },
      result: {
        ok: false,
        url: pullUrl,
        pushedAccepted,
        pushedDeduplicated,
        pushedRejected,
        pulledCount: 0,
        syncedAt: null,
        message: `Pull failed (network error) contacting ${pullUrl}`,
        errorDetail: detail,
      },
    };
  }

  if (!pullRes.ok) {
    const errText = await pullRes.text().catch(() => '');
    const detail = `HTTP ${pullRes.status} from ${pullUrl}: ${errText || pullRes.statusText}`;
    console.error(`[AbbasiSync] ${detail}`);
    const nowErr = new Date().toISOString();
    const nextOutbox = snapshot.outbox.map((ev) =>
      syncedUuids.has(ev.clientUuid)
        ? { ...ev, status: 'synced' as const, syncedAt: nowErr, lastError: null }
        : ev,
    );
    return {
      nextSnapshot: { ...snapshot, outbox: nextOutbox },
      result: {
        ok: false,
        url: pullUrl,
        httpStatus: pullRes.status,
        pushedAccepted,
        pushedDeduplicated,
        pushedRejected,
        pulledCount: 0,
        syncedAt: null,
        message: `Pull failed (HTTP ${pullRes.status}).`,
        errorDetail: detail,
      },
    };
  }

  const pulled = (await pullRes.json()) as {
    serverTime?: string;
    products?: Product[];
    batches?: ProductBatch[];
    supplierReturns?: SupplierReturnBucketEntry[];
    customers?: Customer[];
    sales?: Sale[];
    khataEntries?: KhataLedgerEntry[];
    stockMovements?: StockMovement[];
  };

  const serverTime = pulled.serverTime ?? new Date().toISOString();

  // Deterministic merges via @abbasi-pos/shared
  const productMap = new Map(snapshot.products.map((p) => [p.id, p]));
  for (const remote of pulled.products ?? []) {
    const local = productMap.get(remote.id);
    productMap.set(remote.id, local ? mergeProductMetadataLWW(local, remote).merged : remote);
  }

  const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));
  for (const remote of pulled.batches ?? []) {
    const local = batchMap.get(remote.id);
    batchMap.set(remote.id, local ? mergeBatchMetadataLWW(local, remote).merged : remote);
  }

  const returnMap = new Map(snapshot.supplierReturnBucket.map((r) => [r.id, r]));
  for (const remote of pulled.supplierReturns ?? []) {
    const local = returnMap.get(remote.id);
    returnMap.set(
      remote.id,
      local ? mergeSupplierReturnBucketLWW(local, remote).merged : remote,
    );
  }

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  for (const remote of pulled.customers ?? []) {
    const local = customerMap.get(remote.id);
    customerMap.set(remote.id, local ? mergeCustomerMetadataLWW(local, remote).merged : remote);
  }

  const saleUuidSet = new Set(snapshot.sales.map((s) => s.clientUuid));
  const nextSales = [...snapshot.sales];
  for (const remoteSale of pulled.sales ?? []) {
    if (!saleUuidSet.has(remoteSale.clientUuid)) {
      saleUuidSet.add(remoteSale.clientUuid);
      nextSales.push(remoteSale);
    }
  }

  const nextKhata = mergeKhataLedger(snapshot.khataEntries, pulled.khataEntries ?? []).merged;
  const nextMovements = mergeStockMovements(
    snapshot.stockMovements,
    pulled.stockMovements ?? [],
  ).merged;

  const nextOutbox: OutboxEvent[] = snapshot.outbox.map((ev) => {
    if (syncedUuids.has(ev.clientUuid)) {
      return { ...ev, status: 'synced', syncedAt: serverTime, lastError: null };
    }
    if (rejectedErrors.has(ev.clientUuid)) {
      return {
        ...ev,
        status: 'pending',
        attempts: ev.attempts + 1,
        lastError: rejectedErrors.get(ev.clientUuid) ?? 'Rejected',
      };
    }
    return ev;
  });

  const pulledCount =
    (pulled.products?.length ?? 0) +
    (pulled.batches?.length ?? 0) +
    (pulled.supplierReturns?.length ?? 0) +
    (pulled.khataEntries?.length ?? 0) +
    (pulled.stockMovements?.length ?? 0) +
    (pulled.sales?.length ?? 0);

  const nextSnapshot: PosDatabaseSnapshot = {
    ...snapshot,
    settings: { ...snapshot.settings, lastSyncedAt: serverTime },
    products: [...productMap.values()],
    batches: [...batchMap.values()],
    supplierReturnBucket: [...returnMap.values()],
    customers: [...customerMap.values()],
    sales: nextSales,
    khataEntries: nextKhata,
    stockMovements: nextMovements,
    outbox: nextOutbox,
  };

  return {
    nextSnapshot,
    result: {
      ok: pushedRejected === 0,
      url: baseUrl,
      httpStatus: 200,
      pushedAccepted,
      pushedDeduplicated,
      pushedRejected,
      pulledCount,
      syncedAt: serverTime,
      message:
        pushedRejected > 0
          ? `Synced with warnings: ${pushedAccepted} pushed, ${pushedRejected} rejected, ${pulledCount} pulled.`
          : `Synced: ${pushedAccepted} pushed (${pushedDeduplicated} dupes), ${pulledCount} pulled.`,
    },
  };
}
