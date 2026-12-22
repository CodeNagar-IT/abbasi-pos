import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  calculateKhataBalancePaisa,
  calculateStockOnHand,
  mergeBatchMetadataLWW,
  mergeCustomerMetadataLWW,
  mergeKhataLedger,
  mergeProductMetadataLWW,
  mergeStockMovements,
  mergeSupplierReturnBucketLWW,
  type Customer,
  type Product,
  type ProductBatch,
  type Sale,
  type SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import type { MobileAppState, SyncRunResult } from './types';
import { createInitialMobileState } from './seed';

const STORAGE_KEY = 'abbasi_khata_mobile_state_v1';
const SYNC_TIMEOUT_MS = 20_000;

export async function loadMobileState(): Promise<MobileAppState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = createInitialMobileState();
      await saveMobileState(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw) as MobileAppState;
    if (parsed && Array.isArray(parsed.customers)) {
      return {
        ...parsed,
        supplierReturnBucket: Array.isArray(parsed.supplierReturnBucket)
          ? parsed.supplierReturnBucket
          : [],
      };
    }
  } catch {
    // Fall back to fresh seed on corrupted storage
  }
  const seeded = createInitialMobileState();
  await saveMobileState(seeded);
  return seeded;
}

export async function saveMobileState(state: MobileAppState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Keep app usable even if storage write fails transiently
  }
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
 * Pushes pending local outbox events and pulls incremental changes from apps/sync-api.
 * Safe against cold starts and offline states: local records are never lost on failure.
 */
export async function runSyncCycle(
  state: MobileAppState,
): Promise<{ nextState: MobileAppState; result: SyncRunResult }> {
  const baseUrl = state.settings.syncApiUrl.trim().replace(/\/+$/, '');
  const apiKey = state.settings.syncApiKey.trim();

  if (!baseUrl || !apiKey) {
    return {
      nextState: state,
      result: {
        ok: false,
        pushedAccepted: 0,
        pushedDeduplicated: 0,
        pulledCount: 0,
        message: 'Configure Sync API URL and API Key in the Sync tab first.',
      },
    };
  }

  try {
    const pending = state.outbox.filter((e) => e.status === 'pending');
    let pushedAccepted = 0;
    let pushedDeduplicated = 0;
    const syncedUuids = new Set<string>();

    if (pending.length > 0) {
      const pushRes = await fetchWithTimeout(`${baseUrl}/api/sync/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({ events: pending }),
      });
      if (!pushRes.ok) {
        throw new Error(`Push failed (${pushRes.status}). Outbox preserved offline.`);
      }
      const summary = (await pushRes.json()) as {
        accepted: number;
        deduplicated: number;
        results: Array<{ clientUuid: string; status: string }>;
      };
      pushedAccepted = summary.accepted ?? 0;
      pushedDeduplicated = summary.deduplicated ?? 0;
      for (const r of summary.results ?? []) {
        if (r.status === 'accepted' || r.status === 'duplicate') {
          syncedUuids.add(r.clientUuid);
        }
      }
    }

    const sinceQuery = state.settings.lastSyncedAt
      ? `?since=${encodeURIComponent(state.settings.lastSyncedAt)}`
      : '';
    const pullRes = await fetchWithTimeout(`${baseUrl}/api/sync/pull${sinceQuery}`, {
      method: 'GET',
      headers: { 'x-api-key': apiKey },
    });
    if (!pullRes.ok) {
      throw new Error(`Pull failed (${pullRes.status}).`);
    }

    const pulled = (await pullRes.json()) as {
      serverTime: string;
      products?: Product[];
      batches?: ProductBatch[];
      supplierReturns?: SupplierReturnBucketEntry[];
      customers?: Customer[];
      sales?: Sale[];
      khataEntries?: MobileAppState['khataEntries'];
      stockMovements?: MobileAppState['stockMovements'];
    };

    // Deterministic merge using @abbasi-pos/shared rules
    const nextKhata = mergeKhataLedger(state.khataEntries, pulled.khataEntries ?? []).merged;
    const nextMovements = mergeStockMovements(
      state.stockMovements,
      pulled.stockMovements ?? [],
    ).merged;

    const productMap = new Map(state.products.map((p) => [p.id, p]));
    for (const remote of pulled.products ?? []) {
      const local = productMap.get(remote.id);
      productMap.set(
        remote.id,
        local ? mergeProductMetadataLWW(local, remote).merged : remote,
      );
    }

    const batchMap = new Map(state.batches.map((b) => [b.id, b]));
    for (const remote of pulled.batches ?? []) {
      const local = batchMap.get(remote.id);
      batchMap.set(remote.id, local ? mergeBatchMetadataLWW(local, remote).merged : remote);
    }

    const returnMap = new Map(state.supplierReturnBucket.map((r) => [r.id, r]));
    for (const remote of pulled.supplierReturns ?? []) {
      const local = returnMap.get(remote.id);
      returnMap.set(
        remote.id,
        local ? mergeSupplierReturnBucketLWW(local, remote).merged : remote,
      );
    }

    const customerMap = new Map(state.customers.map((c) => [c.id, c]));
    for (const remote of pulled.customers ?? []) {
      const local = customerMap.get(remote.id);
      customerMap.set(
        remote.id,
        local ? mergeCustomerMetadataLWW(local, remote).merged : remote,
      );
    }

    const saleUuidSet = new Set(state.sales.map((s) => s.clientUuid));
    const nextSales = [...state.sales];
    for (const remoteSale of pulled.sales ?? []) {
      if (!saleUuidSet.has(remoteSale.clientUuid)) {
        saleUuidSet.add(remoteSale.clientUuid);
        nextSales.push(remoteSale);
      }
    }

    const now = pulled.serverTime ?? new Date().toISOString();
    const nextOutbox = state.outbox.map((ev) =>
      syncedUuids.has(ev.clientUuid)
        ? { ...ev, status: 'synced' as const, syncedAt: now }
        : ev,
    );

    const pulledCount =
      (pulled.products?.length ?? 0) +
      (pulled.batches?.length ?? 0) +
      (pulled.supplierReturns?.length ?? 0) +
      (pulled.khataEntries?.length ?? 0) +
      (pulled.stockMovements?.length ?? 0) +
      (pulled.sales?.length ?? 0);

    const nextState: MobileAppState = {
      ...state,
      settings: { ...state.settings, lastSyncedAt: now },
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
      nextState,
      result: {
        ok: true,
        pushedAccepted,
        pushedDeduplicated,
        pulledCount,
        message: `Synced: ${pushedAccepted} pushed (${pushedDeduplicated} dupes), ${pulledCount} pulled.`,
      },
    };
  } catch (err) {
    return {
      nextState: state,
      result: {
        ok: false,
        pushedAccepted: 0,
        pushedDeduplicated: 0,
        pulledCount: 0,
        message:
          err instanceof Error
            ? err.message
            : 'Sync failed — saved safely in local outbox.',
      },
    };
  }
}

/** Builds a compact CSV executive summary of Khata balances & Stock on hand. */
export function buildSummaryCsv(state: MobileAppState): string {
  const lines: string[] = [
    `Store,"${state.settings.storeName}"`,
    `ExportedAt,${new Date().toISOString()}`,
    '',
    'KHATA CUSTOMERS',
    'Customer,Phone,Balance_PKR,CreditLimit_PKR',
  ];

  for (const c of state.customers) {
    const balPaisa = calculateKhataBalancePaisa(state.khataEntries, c.id);
    lines.push(
      `"${c.name}","${c.phone ?? ''}",${(balPaisa / 100).toFixed(2)},${(c.creditLimitPaisa / 100).toFixed(2)}`,
    );
  }

  lines.push('');
  lines.push('INVENTORY STOCK');
  lines.push('Product,Unit,Code,StockOnHand,ReorderLevel');
  for (const p of state.products) {
    const qty = calculateStockOnHand(state.stockMovements, { productId: p.id });
    lines.push(
      `"${p.name}",${p.unit},"${p.pluCode ?? p.barcode ?? ''}",${qty},${p.reorderLevel}`,
    );
  }

  return lines.join('\n');
}
