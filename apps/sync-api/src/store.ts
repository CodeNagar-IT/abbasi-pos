import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  calculateKhataBalancePaisa,
  mergeBatchMetadataLWW,
  mergeCustomerMetadataLWW,
  mergeKhataLedger,
  mergeProductMetadataLWW,
  mergeStockMovements,
  mergeSupplierReturnBucketLWW,
  type Customer,
  type CustomerWithBalance,
  type KhataLedgerEntry,
  type OutboxEvent,
  type Product,
  type ProductBatch,
  type Sale,
  type StockMovement,
  type SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';

export interface DailyStockSnapshotRow {
  readonly date: string;
  readonly product_id: string;
  readonly product_name: string;
  readonly opening_stock: number;
  readonly purchases_qty: number;
  readonly sales_qty: number;
  readonly adjustments_qty: number;
  readonly closing_stock: number;
  readonly recorded_at: string;
}

export interface SyncAuditEntry {
  readonly clientUuid: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly operation: string;
  readonly outcome: 'accepted' | 'duplicate' | 'rejected';
  readonly reason: string;
  readonly processedAt: string;
}

export interface PushEventResult {
  readonly clientUuid: string;
  readonly status: 'accepted' | 'duplicate' | 'rejected';
  readonly reason?: string;
}

export interface PushBatchSummary {
  readonly accepted: number;
  readonly deduplicated: number;
  readonly rejected: number;
  readonly serverTime: string;
  readonly results: PushEventResult[];
}

export interface PullResponsePayload {
  readonly serverTime: string;
  readonly since: string | null;
  readonly products: Product[];
  readonly batches: ProductBatch[];
  readonly supplierReturns: SupplierReturnBucketEntry[];
  readonly customers: CustomerWithBalance[];
  readonly sales: Sale[];
  readonly khataEntries: KhataLedgerEntry[];
  readonly stockMovements: StockMovement[];
  readonly auditSummaries: {
    readonly totalProcessedEvents: number;
    readonly totalProducts: number;
    readonly totalCustomers: number;
    readonly totalPendingSupplierReturns: number;
    readonly totalKhataReceivablePaisa: number;
    readonly recentAudits: SyncAuditEntry[];
  };
}

export interface HealthMetrics {
  readonly storageMode: 'postgres' | 'file';
  readonly processedEvents: number;
  readonly productsCount: number;
  readonly customersCount: number;
  readonly salesCount: number;
  readonly supplierReturnsCount: number;
  readonly snapshotsCount: number;
}

export interface SyncStoreAdapter {
  pushBatch(events: readonly OutboxEvent[]): Promise<PushBatchSummary> | PushBatchSummary;
  pullSince(since: string | null): Promise<PullResponsePayload> | PullResponsePayload;
  recordDailyStockSnapshot(
    dateInput?: string,
  ): Promise<DailyStockSnapshotRow[]> | DailyStockSnapshotRow[];
  getDailyStockSnapshot(
    date: string,
  ): Promise<DailyStockSnapshotRow[] | null> | DailyStockSnapshotRow[] | null;
  getHealthMetrics(): Promise<HealthMetrics> | HealthMetrics;
}

interface PersistedState {
  processedClientUuids: string[];
  products: Product[];
  batches: ProductBatch[];
  supplierReturns: SupplierReturnBucketEntry[];
  customers: Customer[];
  sales: Sale[];
  khataEntries: KhataLedgerEntry[];
  stockMovements: StockMovement[];
  snapshots: Record<string, DailyStockSnapshotRow[]>;
  audits: SyncAuditEntry[];
}

const MAX_AUDIT_HISTORY = 500;

function emptyState(): PersistedState {
  return {
    processedClientUuids: [],
    products: [],
    batches: [],
    supplierReturns: [],
    customers: [],
    sales: [],
    khataEntries: [],
    stockMovements: [],
    snapshots: {},
    audits: [],
  };
}

export function isAfterSince(timestamp: string | undefined, sinceMs: number | null): boolean {
  if (sinceMs === null) return true;
  if (!timestamp) return false;
  const ms = Date.parse(timestamp);
  return !Number.isNaN(ms) && ms > sinceMs;
}

export function roundQty(value: number): number {
  return Number(value.toFixed(4));
}

export function extractClientUuid(raw: OutboxEvent): string {
  const aliasUuid = (raw as unknown as { client_uuid?: unknown }).client_uuid;
  if (typeof raw?.clientUuid === 'string') return raw.clientUuid.trim();
  if (typeof aliasUuid === 'string') return aliasUuid.trim();
  return '';
}

/**
 * Local JSON file store fallback (use ONLY when `SYNC_STORAGE_MODE=file` is explicitly set).
 * For production hosting, use `PgSyncStore` backed by Neon / PostgreSQL.
 */
export class SyncStore implements SyncStoreAdapter {
  private readonly filePath: string | null;
  private state: PersistedState;
  private processedSet: Set<string>;

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
    this.state = this.load();
    this.processedSet = new Set(this.state.processedClientUuids);
  }

  private load(): PersistedState {
    if (!this.filePath) return emptyState();
    try {
      const raw = readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        processedClientUuids: Array.isArray(parsed.processedClientUuids)
          ? parsed.processedClientUuids
          : [],
        products: Array.isArray(parsed.products) ? parsed.products : [],
        batches: Array.isArray(parsed.batches) ? parsed.batches : [],
        supplierReturns: Array.isArray(parsed.supplierReturns)
          ? parsed.supplierReturns
          : [],
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        khataEntries: Array.isArray(parsed.khataEntries) ? parsed.khataEntries : [],
        stockMovements: Array.isArray(parsed.stockMovements) ? parsed.stockMovements : [],
        snapshots:
          parsed.snapshots && typeof parsed.snapshots === 'object'
            ? parsed.snapshots
            : {},
        audits: Array.isArray(parsed.audits) ? parsed.audits : [],
      };
    } catch {
      return emptyState();
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
    renameSync(tmpPath, this.filePath);
  }

  private pushAudit(entry: SyncAuditEntry): void {
    this.state.audits.push(entry);
    if (this.state.audits.length > MAX_AUDIT_HISTORY) {
      this.state.audits.splice(0, this.state.audits.length - MAX_AUDIT_HISTORY);
    }
  }

  pushBatch(events: readonly OutboxEvent[]): PushBatchSummary {
    const serverTime = new Date().toISOString();
    let accepted = 0;
    let deduplicated = 0;
    let rejected = 0;
    const results: PushEventResult[] = [];
    let dirty = false;

    for (const raw of events) {
      const clientUuid = extractClientUuid(raw);
      if (!clientUuid) {
        rejected++;
        results.push({
          clientUuid: '',
          status: 'rejected',
          reason: 'Missing required clientUuid/client_uuid.',
        });
        continue;
      }

      if (this.processedSet.has(clientUuid)) {
        deduplicated++;
        this.pushAudit({
          clientUuid,
          entityType: raw.entityType ?? 'unknown',
          entityId: raw.entityId ?? 'unknown',
          operation: raw.operation ?? 'unknown',
          outcome: 'duplicate',
          reason: 'Duplicate clientUuid ignored safely (idempotent retry).',
          processedAt: serverTime,
        });
        results.push({
          clientUuid,
          status: 'duplicate',
          reason: 'Already processed.',
        });
        continue;
      }

      try {
        this.applyEvent(raw, clientUuid);
        this.processedSet.add(clientUuid);
        this.state.processedClientUuids.push(clientUuid);
        accepted++;
        dirty = true;
        this.pushAudit({
          clientUuid,
          entityType: raw.entityType,
          entityId: raw.entityId,
          operation: raw.operation,
          outcome: 'accepted',
          reason: `Applied ${raw.entityType}:${raw.operation}.`,
          processedAt: serverTime,
        });
        results.push({ clientUuid, status: 'accepted' });
      } catch (err) {
        rejected++;
        const reason = err instanceof Error ? err.message : 'Failed to apply event.';
        this.pushAudit({
          clientUuid,
          entityType: raw.entityType ?? 'unknown',
          entityId: raw.entityId ?? 'unknown',
          operation: raw.operation ?? 'unknown',
          outcome: 'rejected',
          reason,
          processedAt: serverTime,
        });
        results.push({ clientUuid, status: 'rejected', reason });
      }
    }

    if (dirty || results.length > 0) {
      this.persist();
    }

    return { accepted, deduplicated, rejected, serverTime, results };
  }

  private applyEvent(event: OutboxEvent, clientUuid: string): void {
    const payload = event.payload as Record<string, unknown> | null | undefined;
    if (!payload || typeof payload !== 'object') {
      throw new Error(`Event ${clientUuid} has invalid payload.`);
    }

    switch (event.entityType) {
      case 'sale': {
        const sale = payload as unknown as Sale;
        if (!sale.id) throw new Error('Sale payload missing id.');
        if (!this.state.sales.some((s) => s.clientUuid === sale.clientUuid || s.id === sale.id)) {
          this.state.sales.push(sale);
        }
        return;
      }
      case 'sale_item':
        return;
      case 'khata_ledger_entry': {
        const entry = payload as unknown as KhataLedgerEntry;
        if (!entry.id || !entry.customerId || !entry.entryType) {
          throw new Error('KhataLedgerEntry payload missing required fields.');
        }
        this.state.khataEntries = mergeKhataLedger(this.state.khataEntries, [entry]).merged;
        return;
      }
      case 'stock_movement': {
        const movement = payload as unknown as StockMovement;
        if (!movement.id || !movement.productId || !Number.isFinite(movement.deltaQuantity)) {
          throw new Error('StockMovement payload missing required fields.');
        }
        this.state.stockMovements = mergeStockMovements(this.state.stockMovements, [movement]).merged;
        return;
      }
      case 'product': {
        const product = payload as unknown as Product;
        if (!product.id || !product.name) throw new Error('Product payload missing id/name.');
        const idx = this.state.products.findIndex((p) => p.id === product.id);
        if (idx < 0) this.state.products.push(product);
        else this.state.products[idx] = mergeProductMetadataLWW(this.state.products[idx]!, product).merged;
        return;
      }
      case 'product_batch': {
        const batch = payload as unknown as ProductBatch;
        if (!batch.id || !batch.productId) {
          throw new Error('ProductBatch payload missing id/productId.');
        }
        const idx = this.state.batches.findIndex((b) => b.id === batch.id);
        if (idx < 0) this.state.batches.push(batch);
        else this.state.batches[idx] = mergeBatchMetadataLWW(this.state.batches[idx]!, batch).merged;
        return;
      }
      case 'customer': {
        const customer = payload as unknown as Customer;
        if (!customer.id || !customer.name) throw new Error('Customer payload missing id/name.');
        const idx = this.state.customers.findIndex((c) => c.id === customer.id);
        if (idx < 0) this.state.customers.push(customer);
        else this.state.customers[idx] = mergeCustomerMetadataLWW(this.state.customers[idx]!, customer).merged;
        return;
      }
      case 'supplier_return': {
        const entry = payload as unknown as SupplierReturnBucketEntry;
        if (!entry.id || !entry.batchId || !entry.productId) {
          throw new Error('SupplierReturnBucketEntry payload missing required fields.');
        }
        const idx = this.state.supplierReturns.findIndex((s) => s.id === entry.id);
        if (idx < 0) this.state.supplierReturns.push(entry);
        else {
          this.state.supplierReturns[idx] = mergeSupplierReturnBucketLWW(
            this.state.supplierReturns[idx]!,
            entry,
          ).merged;
        }
        return;
      }
      default:
        throw new Error(`Unsupported entityType: ${String(event.entityType)}`);
    }
  }

  pullSince(since: string | null): PullResponsePayload {
    const serverTime = new Date().toISOString();
    let sinceMs: number | null = null;
    if (since) {
      const parsed = Date.parse(since);
      if (Number.isNaN(parsed)) {
        throw new RangeError(`Invalid "since" ISO timestamp: "${since}".`);
      }
      sinceMs = parsed;
    }

    const products = this.state.products.filter((p) =>
      isAfterSince(p.updatedAt ?? p.metadataUpdatedAt, sinceMs),
    );
    const batches = this.state.batches.filter((b) =>
      isAfterSince(b.updatedAt ?? b.metadataUpdatedAt, sinceMs),
    );
    const supplierReturns = this.state.supplierReturns.filter((s) =>
      isAfterSince(s.updatedAt ?? s.createdAt, sinceMs),
    );
    const sales = this.state.sales.filter((s) =>
      isAfterSince(s.updatedAt ?? s.createdAt, sinceMs),
    );
    const khataEntries = this.state.khataEntries.filter((e) =>
      isAfterSince(e.createdAt ?? e.occurredAt, sinceMs),
    );
    const stockMovements = this.state.stockMovements.filter((m) =>
      isAfterSince(m.createdAt ?? m.occurredAt, sinceMs),
    );

    const customersWithBalance: CustomerWithBalance[] = this.state.customers.map((c) => ({
      ...c,
      balancePaisa: calculateKhataBalancePaisa(this.state.khataEntries, c.id),
    }));

    const totalKhataReceivablePaisa = customersWithBalance.reduce(
      (sum, c) => sum + c.balancePaisa,
      0,
    );
    const totalPendingSupplierReturns = this.state.supplierReturns.filter(
      (s) => s.status === 'pending_return',
    ).length;

    return {
      serverTime,
      since: since ?? null,
      products,
      batches,
      supplierReturns,
      customers: customersWithBalance,
      sales,
      khataEntries,
      stockMovements,
      auditSummaries: {
        totalProcessedEvents: this.state.processedClientUuids.length,
        totalProducts: this.state.products.length,
        totalCustomers: this.state.customers.length,
        totalPendingSupplierReturns,
        totalKhataReceivablePaisa,
        recentAudits: this.state.audits.slice(-20),
      },
    };
  }

  recordDailyStockSnapshot(dateInput?: string): DailyStockSnapshotRow[] {
    const date = dateInput?.trim() || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RangeError(`Invalid date "${date}". Expected YYYY-MM-DD.`);
    }

    const dayStartMs = Date.parse(`${date}T00:00:00.000Z`);
    const dayEndMs = dayStartMs + 86_400_000;
    const recordedAt = new Date().toISOString();

    const productIds = new Set<string>();
    const productNames = new Map<string, string>();
    for (const p of this.state.products) {
      productIds.add(p.id);
      productNames.set(p.id, p.name);
    }
    for (const m of this.state.stockMovements) {
      productIds.add(m.productId);
    }

    const rows: DailyStockSnapshotRow[] = [];

    for (const productId of [...productIds].sort()) {
      let opening = 0;
      let purchases = 0;
      let sales = 0;
      let adjustments = 0;

      for (const m of this.state.stockMovements) {
        if (m.productId !== productId) continue;
        const ts = Date.parse(m.occurredAt || m.createdAt);
        if (Number.isNaN(ts)) continue;

        if (ts < dayStartMs) {
          opening += m.deltaQuantity;
        } else if (ts >= dayStartMs && ts < dayEndMs) {
          if (m.reason === 'purchase' || m.reason === 'opening_stock') {
            purchases += m.deltaQuantity;
          } else if (m.reason === 'sale') {
            sales += Math.abs(m.deltaQuantity);
          } else {
            adjustments += m.deltaQuantity;
          }
        }
      }

      const closing = opening + purchases - sales + adjustments;
      rows.push({
        date,
        product_id: productId,
        product_name: productNames.get(productId) ?? productId,
        opening_stock: roundQty(opening),
        purchases_qty: roundQty(purchases),
        sales_qty: roundQty(sales),
        adjustments_qty: roundQty(adjustments),
        closing_stock: roundQty(closing),
        recorded_at: recordedAt,
      });
    }

    this.state.snapshots[date] = rows;
    this.persist();
    return rows;
  }

  getDailyStockSnapshot(date: string): DailyStockSnapshotRow[] | null {
    return this.state.snapshots[date] ?? null;
  }

  getHealthMetrics(): HealthMetrics {
    return {
      storageMode: 'file',
      processedEvents: this.state.processedClientUuids.length,
      productsCount: this.state.products.length,
      customersCount: this.state.customers.length,
      salesCount: this.state.sales.length,
      supplierReturnsCount: this.state.supplierReturns.length,
      snapshotsCount: Object.keys(this.state.snapshots).length,
    };
  }
}
