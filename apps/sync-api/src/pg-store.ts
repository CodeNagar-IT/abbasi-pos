import { Pool, type PoolClient } from 'pg';
import {
  calculateKhataBalancePaisa,
  mergeBatchMetadataLWW,
  mergeCustomerMetadataLWW,
  mergeProductMetadataLWW,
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
import {
  extractClientUuid,
  isAfterSince,
  roundQty,
  type DailyStockSnapshotRow,
  type HealthMetrics,
  type PullResponsePayload,
  type PushBatchSummary,
  type PushEventResult,
  type SyncAuditEntry,
  type SyncStoreAdapter,
} from './store.js';

/**
 * Production PostgreSQL / Neon persistence adapter for `apps/sync-api`.
 *
 * Features:
 * - Automatic idempotent schema/table creation on startup (`ensureSchema()`).
 * - Transactional idempotency keyed by `client_uuid` in `sync_processed_events`.
 * - Incremental `/api/sync/pull` cursors across container restarts and cold starts.
 * - Persistent daily stock snapshots in `sync_daily_snapshots`.
 */
export class PgSyncStore implements SyncStoreAdapter {
  private readonly pool: Pool;
  private schemaReady: Promise<void> | null = null;

  constructor(databaseUrl: string) {
    const needsSsl =
      databaseUrl.includes('neon.tech') ||
      databaseUrl.includes('sslmode=require') ||
      process.env.PGSSLMODE === 'require';

    this.pool = new Pool({
      connectionString: databaseUrl,
      max: Number(process.env.PG_POOL_MAX ?? 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }

  async ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = this.createSchema().catch((err) => {
        this.schemaReady = null;
        throw err;
      });
    }
    await this.schemaReady;
  }

  private async createSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS sync_processed_events (
        client_uuid TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        outcome TEXT NOT NULL,
        reason TEXT NOT NULL,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_products (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_batches (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_supplier_returns (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_customers (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_sales (
        id TEXT PRIMARY KEY,
        client_uuid TEXT UNIQUE NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_khata_entries (
        id TEXT PRIMARY KEY,
        client_uuid TEXT UNIQUE NOT NULL,
        customer_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_stock_movements (
        id TEXT PRIMARY KEY,
        client_uuid TEXT UNIQUE NOT NULL,
        product_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sync_daily_snapshots (
        snapshot_date DATE NOT NULL,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        opening_stock NUMERIC NOT NULL,
        purchases_qty NUMERIC NOT NULL,
        sales_qty NUMERIC NOT NULL,
        adjustments_qty NUMERIC NOT NULL,
        closing_stock NUMERIC NOT NULL,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (snapshot_date, product_id)
      );

      CREATE INDEX IF NOT EXISTS idx_sync_khata_customer ON sync_khata_entries (customer_id);
      CREATE INDEX IF NOT EXISTS idx_sync_movements_product ON sync_stock_movements (product_id);
      CREATE INDEX IF NOT EXISTS idx_sync_processed_at ON sync_processed_events (processed_at DESC);
    `);
  }

  async pushBatch(events: readonly OutboxEvent[]): Promise<PushBatchSummary> {
    await this.ensureSchema();
    const serverTime = new Date().toISOString();
    let accepted = 0;
    let deduplicated = 0;
    let rejected = 0;
    const results: PushEventResult[] = [];

    const client = await this.pool.connect();
    try {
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

        await client.query('BEGIN');
        try {
          const check = await client.query(
            `SELECT client_uuid FROM sync_processed_events WHERE client_uuid = $1`,
            [clientUuid],
          );

          if (check.rowCount && check.rowCount > 0) {
            await client.query('ROLLBACK');
            deduplicated++;
            results.push({
              clientUuid,
              status: 'duplicate',
              reason: 'Already processed.',
            });
            continue;
          }

          await this.applyEvent(client, raw, clientUuid);
          await client.query(
            `INSERT INTO sync_processed_events
               (client_uuid, entity_type, entity_id, operation, outcome, reason, processed_at)
             VALUES ($1, $2, $3, $4, 'accepted', $5, $6)
             ON CONFLICT (client_uuid) DO NOTHING`,
            [
              clientUuid,
              raw.entityType,
              raw.entityId,
              raw.operation,
              `Applied ${raw.entityType}:${raw.operation}.`,
              serverTime,
            ],
          );
          await client.query('COMMIT');
          accepted++;
          results.push({ clientUuid, status: 'accepted' });
        } catch (err) {
          await client.query('ROLLBACK');
          rejected++;
          results.push({
            clientUuid,
            status: 'rejected',
            reason: err instanceof Error ? err.message : 'Failed to apply event.',
          });
        }
      }
    } finally {
      client.release();
    }

    return { accepted, deduplicated, rejected, serverTime, results };
  }

  private async applyEvent(
    client: PoolClient,
    event: OutboxEvent,
    clientUuid: string,
  ): Promise<void> {
    const payload = event.payload as Record<string, unknown> | null | undefined;
    if (!payload || typeof payload !== 'object') {
      throw new Error(`Event ${clientUuid} has invalid payload.`);
    }

    switch (event.entityType) {
      case 'sale': {
        const sale = payload as unknown as Sale;
        if (!sale.id) throw new Error('Sale payload missing id.');
        await client.query(
          `INSERT INTO sync_sales (id, client_uuid, payload, created_at)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (client_uuid) DO NOTHING`,
          [sale.id, sale.clientUuid ?? clientUuid, JSON.stringify(sale), sale.createdAt],
        );
        return;
      }
      case 'sale_item':
        return;
      case 'khata_ledger_entry': {
        const entry = payload as unknown as KhataLedgerEntry;
        if (!entry.id || !entry.customerId || !entry.entryType) {
          throw new Error('KhataLedgerEntry payload missing required fields.');
        }
        await client.query(
          `INSERT INTO sync_khata_entries (id, client_uuid, customer_id, payload, created_at)
           VALUES ($1, $2, $3, $4::jsonb, $5)
           ON CONFLICT (client_uuid) DO NOTHING`,
          [
            entry.id,
            entry.clientUuid ?? clientUuid,
            entry.customerId,
            JSON.stringify(entry),
            entry.createdAt ?? entry.occurredAt,
          ],
        );
        return;
      }
      case 'stock_movement': {
        const movement = payload as unknown as StockMovement;
        if (!movement.id || !movement.productId || !Number.isFinite(movement.deltaQuantity)) {
          throw new Error('StockMovement payload missing required fields.');
        }
        await client.query(
          `INSERT INTO sync_stock_movements (id, client_uuid, product_id, payload, created_at)
           VALUES ($1, $2, $3, $4::jsonb, $5)
           ON CONFLICT (client_uuid) DO NOTHING`,
          [
            movement.id,
            movement.clientUuid ?? clientUuid,
            movement.productId,
            JSON.stringify(movement),
            movement.createdAt ?? movement.occurredAt,
          ],
        );
        return;
      }
      case 'product': {
        const incoming = payload as unknown as Product;
        if (!incoming.id || !incoming.name) throw new Error('Product payload missing id/name.');
        const existingRes = await client.query<{ payload: Product }>(
          `SELECT payload FROM sync_products WHERE id = $1`,
          [incoming.id],
        );
        const merged =
          existingRes.rows[0]
            ? mergeProductMetadataLWW(existingRes.rows[0].payload, incoming).merged
            : incoming;
        await client.query(
          `INSERT INTO sync_products (id, payload, updated_at)
           VALUES ($1, $2::jsonb, $3)
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
          [merged.id, JSON.stringify(merged), merged.updatedAt ?? merged.metadataUpdatedAt],
        );
        return;
      }
      case 'product_batch': {
        const incoming = payload as unknown as ProductBatch;
        if (!incoming.id || !incoming.productId) {
          throw new Error('ProductBatch payload missing id/productId.');
        }
        const existingRes = await client.query<{ payload: ProductBatch }>(
          `SELECT payload FROM sync_batches WHERE id = $1`,
          [incoming.id],
        );
        const merged =
          existingRes.rows[0]
            ? mergeBatchMetadataLWW(existingRes.rows[0].payload, incoming).merged
            : incoming;
        await client.query(
          `INSERT INTO sync_batches (id, product_id, payload, updated_at)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
          [
            merged.id,
            merged.productId,
            JSON.stringify(merged),
            merged.updatedAt ?? merged.metadataUpdatedAt,
          ],
        );
        return;
      }
      case 'customer': {
        const incoming = payload as unknown as Customer;
        if (!incoming.id || !incoming.name) throw new Error('Customer payload missing id/name.');
        const existingRes = await client.query<{ payload: Customer }>(
          `SELECT payload FROM sync_customers WHERE id = $1`,
          [incoming.id],
        );
        const merged =
          existingRes.rows[0]
            ? mergeCustomerMetadataLWW(existingRes.rows[0].payload, incoming).merged
            : incoming;
        await client.query(
          `INSERT INTO sync_customers (id, payload, updated_at)
           VALUES ($1, $2::jsonb, $3)
           ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
          [merged.id, JSON.stringify(merged), merged.updatedAt ?? merged.metadataUpdatedAt],
        );
        return;
      }
      case 'supplier_return': {
        const incoming = payload as unknown as SupplierReturnBucketEntry;
        if (!incoming.id || !incoming.batchId || !incoming.productId) {
          throw new Error('SupplierReturnBucketEntry payload missing required fields.');
        }
        const existingRes = await client.query<{ payload: SupplierReturnBucketEntry }>(
          `SELECT payload FROM sync_supplier_returns WHERE id = $1`,
          [incoming.id],
        );
        const merged =
          existingRes.rows[0]
            ? mergeSupplierReturnBucketLWW(existingRes.rows[0].payload, incoming).merged
            : incoming;
        await client.query(
          `INSERT INTO sync_supplier_returns (id, batch_id, product_id, status, payload, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)
           ON CONFLICT (id) DO UPDATE
             SET status = EXCLUDED.status, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
          [
            merged.id,
            merged.batchId,
            merged.productId,
            merged.status,
            JSON.stringify(merged),
            merged.updatedAt ?? merged.createdAt,
          ],
        );
        return;
      }
      default:
        throw new Error(`Unsupported entityType: ${String(event.entityType)}`);
    }
  }

  async pullSince(since: string | null): Promise<PullResponsePayload> {
    await this.ensureSchema();
    const serverTime = new Date().toISOString();
    let sinceMs: number | null = null;
    if (since) {
      const parsed = Date.parse(since);
      if (Number.isNaN(parsed)) {
        throw new RangeError(`Invalid "since" ISO timestamp: "${since}".`);
      }
      sinceMs = parsed;
    }

    const [
      productsRes,
      batchesRes,
      srRes,
      customersRes,
      salesRes,
      khataRes,
      movementsRes,
      auditsRes,
      processedCountRes,
    ] = await Promise.all([
      this.pool.query<{ payload: Product }>(`SELECT payload FROM sync_products`),
      this.pool.query<{ payload: ProductBatch }>(`SELECT payload FROM sync_batches`),
      this.pool.query<{ payload: SupplierReturnBucketEntry }>(
        `SELECT payload FROM sync_supplier_returns`,
      ),
      this.pool.query<{ payload: Customer }>(`SELECT payload FROM sync_customers`),
      this.pool.query<{ payload: Sale }>(`SELECT payload FROM sync_sales`),
      this.pool.query<{ payload: KhataLedgerEntry }>(`SELECT payload FROM sync_khata_entries`),
      this.pool.query<{ payload: StockMovement }>(`SELECT payload FROM sync_stock_movements`),
      this.pool.query<{
        client_uuid: string;
        entity_type: string;
        entity_id: string;
        operation: string;
        outcome: 'accepted' | 'duplicate' | 'rejected';
        reason: string;
        processed_at: Date;
      }>(
        `SELECT client_uuid, entity_type, entity_id, operation, outcome, reason, processed_at
         FROM sync_processed_events ORDER BY processed_at DESC LIMIT 20`,
      ),
      this.pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM sync_processed_events`,
      ),
    ]);

    const allProducts = productsRes.rows.map((r) => r.payload);
    const allBatches = batchesRes.rows.map((r) => r.payload);
    const allSupplierReturns = srRes.rows.map((r) => r.payload);
    const allCustomers = customersRes.rows.map((r) => r.payload);
    const allSales = salesRes.rows.map((r) => r.payload);
    const allKhata = khataRes.rows.map((r) => r.payload);
    const allMovements = movementsRes.rows.map((r) => r.payload);

    const customersWithBalance: CustomerWithBalance[] = allCustomers.map((c) => ({
      ...c,
      balancePaisa: calculateKhataBalancePaisa(allKhata, c.id),
    }));

    const totalKhataReceivablePaisa = customersWithBalance.reduce(
      (sum, c) => sum + c.balancePaisa,
      0,
    );

    const recentAudits: SyncAuditEntry[] = auditsRes.rows
      .map((r) => ({
        clientUuid: r.client_uuid,
        entityType: r.entity_type,
        entityId: r.entity_id,
        operation: r.operation,
        outcome: r.outcome,
        reason: r.reason,
        processedAt:
          r.processed_at instanceof Date
            ? r.processed_at.toISOString()
            : String(r.processed_at),
      }))
      .reverse();

    return {
      serverTime,
      since: since ?? null,
      products: allProducts.filter((p) => isAfterSince(p.updatedAt ?? p.metadataUpdatedAt, sinceMs)),
      batches: allBatches.filter((b) => isAfterSince(b.updatedAt ?? b.metadataUpdatedAt, sinceMs)),
      supplierReturns: allSupplierReturns.filter((s) =>
        isAfterSince(s.updatedAt ?? s.createdAt, sinceMs),
      ),
      customers: customersWithBalance,
      sales: allSales.filter((s) => isAfterSince(s.updatedAt ?? s.createdAt, sinceMs)),
      khataEntries: allKhata.filter((e) => isAfterSince(e.createdAt ?? e.occurredAt, sinceMs)),
      stockMovements: allMovements.filter((m) =>
        isAfterSince(m.createdAt ?? m.occurredAt, sinceMs),
      ),
      auditSummaries: {
        totalProcessedEvents: Number(processedCountRes.rows[0]?.count ?? 0),
        totalProducts: allProducts.length,
        totalCustomers: allCustomers.length,
        totalPendingSupplierReturns: allSupplierReturns.filter(
          (s) => s.status === 'pending_return',
        ).length,
        totalKhataReceivablePaisa,
        recentAudits,
      },
    };
  }

  async recordDailyStockSnapshot(dateInput?: string): Promise<DailyStockSnapshotRow[]> {
    await this.ensureSchema();
    const date = dateInput?.trim() || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RangeError(`Invalid date "${date}". Expected YYYY-MM-DD.`);
    }

    const dayStartMs = Date.parse(`${date}T00:00:00.000Z`);
    const dayEndMs = dayStartMs + 86_400_000;
    const recordedAt = new Date().toISOString();

    const [productsRes, movementsRes] = await Promise.all([
      this.pool.query<{ payload: Product }>(`SELECT payload FROM sync_products`),
      this.pool.query<{ payload: StockMovement }>(`SELECT payload FROM sync_stock_movements`),
    ]);

    const productIds = new Set<string>();
    const productNames = new Map<string, string>();
    for (const { payload: p } of productsRes.rows) {
      productIds.add(p.id);
      productNames.set(p.id, p.name);
    }
    const movements = movementsRes.rows.map((r) => r.payload);
    for (const m of movements) {
      productIds.add(m.productId);
    }

    const rows: DailyStockSnapshotRow[] = [];
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const productId of [...productIds].sort()) {
        let opening = 0;
        let purchases = 0;
        let sales = 0;
        let adjustments = 0;

        for (const m of movements) {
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
        const row: DailyStockSnapshotRow = {
          date,
          product_id: productId,
          product_name: productNames.get(productId) ?? productId,
          opening_stock: roundQty(opening),
          purchases_qty: roundQty(purchases),
          sales_qty: roundQty(sales),
          adjustments_qty: roundQty(adjustments),
          closing_stock: roundQty(closing),
          recorded_at: recordedAt,
        };

        await client.query(
          `INSERT INTO sync_daily_snapshots
             (snapshot_date, product_id, product_name, opening_stock, purchases_qty, sales_qty, adjustments_qty, closing_stock, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (snapshot_date, product_id) DO UPDATE SET
             product_name = EXCLUDED.product_name,
             opening_stock = EXCLUDED.opening_stock,
             purchases_qty = EXCLUDED.purchases_qty,
             sales_qty = EXCLUDED.sales_qty,
             adjustments_qty = EXCLUDED.adjustments_qty,
             closing_stock = EXCLUDED.closing_stock,
             recorded_at = EXCLUDED.recorded_at`,
          [
            row.date,
            row.product_id,
            row.product_name,
            row.opening_stock,
            row.purchases_qty,
            row.sales_qty,
            row.adjustments_qty,
            row.closing_stock,
            row.recorded_at,
          ],
        );
        rows.push(row);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return rows;
  }

  async getDailyStockSnapshot(date: string): Promise<DailyStockSnapshotRow[] | null> {
    await this.ensureSchema();
    const res = await this.pool.query<{
      snapshot_date: string;
      product_id: string;
      product_name: string;
      opening_stock: string;
      purchases_qty: string;
      sales_qty: string;
      adjustments_qty: string;
      closing_stock: string;
      recorded_at: Date;
    }>(
      `SELECT snapshot_date::text, product_id, product_name, opening_stock, purchases_qty,
              sales_qty, adjustments_qty, closing_stock, recorded_at
       FROM sync_daily_snapshots
       WHERE snapshot_date = $1
       ORDER BY product_id ASC`,
      [date],
    );

    if (res.rowCount === 0) return null;

    return res.rows.map((r) => ({
      date: r.snapshot_date,
      product_id: r.product_id,
      product_name: r.product_name,
      opening_stock: Number(r.opening_stock),
      purchases_qty: Number(r.purchases_qty),
      sales_qty: Number(r.sales_qty),
      adjustments_qty: Number(r.adjustments_qty),
      closing_stock: Number(r.closing_stock),
      recorded_at:
        r.recorded_at instanceof Date ? r.recorded_at.toISOString() : String(r.recorded_at),
    }));
  }

  async getHealthMetrics(): Promise<HealthMetrics> {
    await this.ensureSchema();
    const res = await this.pool.query<{
      processed: string;
      products: string;
      customers: string;
      sales: string;
      supplier_returns: string;
      snapshots: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::text FROM sync_processed_events) AS processed,
        (SELECT COUNT(*)::text FROM sync_products) AS products,
        (SELECT COUNT(*)::text FROM sync_customers) AS customers,
        (SELECT COUNT(*)::text FROM sync_sales) AS sales,
        (SELECT COUNT(*)::text FROM sync_supplier_returns) AS supplier_returns,
        (SELECT COUNT(DISTINCT snapshot_date)::text FROM sync_daily_snapshots) AS snapshots
    `);

    const row = res.rows[0];
    return {
      storageMode: 'postgres',
      processedEvents: Number(row?.processed ?? 0),
      productsCount: Number(row?.products ?? 0),
      customersCount: Number(row?.customers ?? 0),
      salesCount: Number(row?.sales ?? 0),
      supplierReturnsCount: Number(row?.supplier_returns ?? 0),
      snapshotsCount: Number(row?.snapshots ?? 0),
    };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
