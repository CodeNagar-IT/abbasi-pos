/**
 * Domain entities for Abbasi Karyana Store and General Store POS & Khata system.
 *
 * Financial convention:
 * - All monetary amounts use integer minor units (`paisa`, where 1 PKR = 100 paisa)
 *   to eliminate floating-point rounding drift across devices and ledgers.
 * - Timestamps use ISO-8601 UTC strings (e.g., `2026-12-22T04:15:00.000Z`).
 * - Calendar dates (expiry / manufacturing) use ISO date strings (`YYYY-MM-DD`).
 */

/** ISO-8601 UTC timestamp string. */
export type ISOTimestamp = string;

/** ISO-8601 calendar date string (`YYYY-MM-DD`). */
export type ISODateString = string;

/** Unique identifier (UUID v4/v7 or ULID). */
export type EntityId = string;

/** Idempotency UUID generated on the originating client device. */
export type ClientUuid = string;

/** Originating terminal/device identifier (e.g., `pos-counter-1`, `mobile-owner-1`). */
export type DeviceId = string;

/** Integer monetary amount in paisa (1 PKR = 100 paisa). */
export type MoneyPaisa = number;

/** Supported selling/inventory units for packaged and loose karyana items. */
export type ProductUnit = 'pcs' | 'kg' | 'g' | 'l' | 'ml' | 'pack';

/** Payment method used on a POS sale. */
export type SalePaymentMethod = 'cash' | 'khata' | 'split';

/** Lifecycle status of a completed POS sale. */
export type SaleStatus = 'completed' | 'voided' | 'refunded';

/** Append-only Khata ledger entry types. */
export type KhataEntryType = 'debit' | 'credit' | 'reversal';

/** Stock movement reasons explaining inventory deltas. */
export type StockMovementReason =
  | 'opening_stock'
  | 'purchase'
  | 'sale'
  | 'return'
  | 'adjustment'
  | 'expiry_writeoff'
  | 'reversal';

/** Entities tracked in the transactional outbox. */
export type SyncEntityType =
  | 'product'
  | 'product_batch'
  | 'sale'
  | 'sale_item'
  | 'customer'
  | 'khata_ledger_entry'
  | 'stock_movement'
  | 'supplier_return';

/** Audit lifecycle status for expired batches moved into the supplier return bucket. */
export type SupplierReturnStatus =
  | 'pending_return'
  | 'returned_to_supplier'
  | 'written_off';

/** Sync operation types stored in the outbox. */
export type OutboxOperation = 'create' | 'update' | 'append' | 'delta';

/** Delivery lifecycle of an outbox event. */
export type OutboxStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'failed'
  | 'conflict_resolved';

/**
 * Store catalog item.
 * Supports both barcoded packaged goods and unbarcoded loose items via `pluCode`.
 * Descriptive fields may merge via LWW metadata rules; stock quantity is ALWAYS
 * derived from `StockMovement` deltas.
 */
export interface Product {
  readonly id: EntityId;
  name: string;
  sku?: string;
  barcode?: string | null;
  /** Numeric PLU code for unbarcoded loose items (e.g., 2kg/5kg sugar, pulses). */
  pluCode?: string | null;
  category?: string;
  unit: ProductUnit;
  /** True for loose/weighed items sold by weight or preset loose packs. */
  isLooseItem: boolean;
  /** Selling price per `unit` in integer paisa. */
  unitPricePaisa: MoneyPaisa;
  /** Default cost price per `unit` in integer paisa. */
  costPricePaisa?: MoneyPaisa;
  /** Minimum stock threshold before flagging low stock. Defaults to `2`. */
  reorderLevel: number;
  /** Whether batches require expiry date tracking (FEFO). */
  trackExpiry: boolean;
  isActive: boolean;
  /** Timestamp used for LWW merge of non-financial product metadata. */
  metadataUpdatedAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  deviceId: DeviceId;
}

/**
 * Inventory batch for FEFO (First-Expired, First-Out) expiry tracking.
 *
 * Quantity changes must be recorded as `StockMovement` deltas referencing `batchId`;
 * `quantityOnHand` represents the materialized projection for quick POS display.
 */
export interface ProductBatch {
  readonly id: EntityId;
  readonly productId: EntityId;
  batchNumber: string;
  /** Expiry calendar date (`YYYY-MM-DD`). `null` for non-perishable stock. */
  expiryDate: ISODateString | null;
  manufacturedDate?: ISODateString | null;
  /** Materialized quantity on hand (derived from deltas, never overwritten via LWW). */
  quantityOnHand: number;
  unitCostPaisa: MoneyPaisa;
  readonly receivedAt: ISOTimestamp;
  metadataUpdatedAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  deviceId: DeviceId;
}

/**
 * Immutable POS sale header.
 * Corrections must be recorded via void/refund flows and compensating entries.
 */
export interface Sale {
  readonly id: EntityId;
  readonly clientUuid: ClientUuid;
  readonly receiptNumber: string;
  readonly customerId?: EntityId | null;
  readonly paymentMethod: SalePaymentMethod;
  readonly subtotalPaisa: MoneyPaisa;
  readonly discountPaisa: MoneyPaisa;
  readonly taxPaisa: MoneyPaisa;
  readonly totalPaisa: MoneyPaisa;
  readonly paidPaisa: MoneyPaisa;
  /** Portion billed to customer Khata (must equal `totalPaisa - paidPaisa`). */
  readonly khataAmountPaisa: MoneyPaisa;
  readonly status: SaleStatus;
  readonly notes?: string;
  readonly cashierId?: string;
  readonly createdAt: ISOTimestamp;
  readonly updatedAt: ISOTimestamp;
  readonly deviceId: DeviceId;
}

/**
 * Immutable line item belonging to a `Sale`.
 * Captures snapshots of product name, code, and unit price at time of sale.
 */
export interface SaleItem {
  readonly id: EntityId;
  readonly saleId: EntityId;
  readonly productId: EntityId;
  readonly batchId?: EntityId | null;
  readonly productNameSnapshot: string;
  readonly barcodeOrPluSnapshot?: string | null;
  readonly quantity: number;
  readonly unit: ProductUnit;
  readonly unitPricePaisa: MoneyPaisa;
  readonly discountPaisa: MoneyPaisa;
  readonly lineTotalPaisa: MoneyPaisa;
  readonly createdAt: ISOTimestamp;
}

/**
 * Khata customer profile.
 * Balance is NEVER stored as an authoritative mutable field; compute it
 * deterministically from append-only `KhataLedgerEntry` records.
 */
export interface Customer {
  readonly id: EntityId;
  name: string;
  phone?: string | null;
  address?: string | null;
  /** Optional last 4 digits of CNIC for identification without storing full PII. */
  cnicLast4?: string | null;
  /** Maximum allowed Khata receivable in paisa. `0` means no credit limit set. */
  creditLimitPaisa: MoneyPaisa;
  isActive: boolean;
  notes?: string;
  /** Timestamp used for LWW merge of non-financial customer metadata. */
  metadataUpdatedAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  deviceId: DeviceId;
}

/**
 * Convenience projection pairing a `Customer` with their computed Khata balance.
 */
export interface CustomerWithBalance extends Customer {
  /** Derived receivable in paisa (positive = customer owes store). */
  balancePaisa: MoneyPaisa;
}

/**
 * Append-only Khata ledger record.
 *
 * Rules:
 * - Entries are NEVER updated or deleted after creation.
 * - `amountPaisa` is always a positive integer.
 * - `debit`: customer owes more (e.g., credit sale).
 * - `credit`: customer pays down balance (e.g., cash payment).
 * - `reversal`: negates the effect of `reversesEntryId`.
 */
export interface KhataLedgerEntry {
  readonly id: EntityId;
  readonly clientUuid: ClientUuid;
  readonly customerId: EntityId;
  readonly entryType: KhataEntryType;
  /** Strictly positive integer amount in paisa. */
  readonly amountPaisa: MoneyPaisa;
  readonly saleId?: EntityId | null;
  /** Required when `entryType === 'reversal'`. Points to the original entry `id`. */
  readonly reversesEntryId?: EntityId | null;
  readonly paymentMethod?: 'cash' | 'bank_transfer' | 'easypaisa' | 'jazzcash' | 'other';
  readonly referenceNote?: string;
  readonly recordedBy?: string;
  readonly occurredAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  readonly deviceId: DeviceId;
}

/**
 * Immutable delta-based stock movement.
 *
 * Rules:
 * - `deltaQuantity` is signed: positive adds stock (purchase/return),
 *   negative removes stock (sale/expiry_writeoff).
 * - Stock on hand is always the sum of all `deltaQuantity` values.
 */
export interface StockMovement {
  readonly id: EntityId;
  readonly clientUuid: ClientUuid;
  readonly productId: EntityId;
  readonly batchId?: EntityId | null;
  /** Signed quantity delta (e.g., `-2` for 2kg sugar sold, `+10` for restock). */
  readonly deltaQuantity: number;
  readonly reason: StockMovementReason;
  readonly referenceType?: 'sale' | 'purchase' | 'stock_count' | 'writeoff' | 'reversal';
  readonly referenceId?: EntityId | null;
  readonly note?: string;
  readonly occurredAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  readonly deviceId: DeviceId;
}

/**
 * Non-destructive audit record for expired batches moved out of active sellable
 * stock into the supplier return bucket.
 */
export interface SupplierReturnBucketEntry {
  readonly id: EntityId;
  readonly clientUuid: ClientUuid;
  readonly batchId: EntityId;
  readonly productId: EntityId;
  readonly productNameSnapshot: string;
  readonly batchNumber: string;
  readonly expiryDate: ISODateString | null;
  /** Remaining expired quantity held aside (never included in active sellable stock). */
  readonly quantity: number;
  readonly unitCostPaisa: MoneyPaisa;
  status: SupplierReturnStatus;
  supplierNote?: string;
  resolvedBy?: string | null;
  resolvedAt?: ISOTimestamp | null;
  readonly createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  deviceId: DeviceId;
}

/**
 * Transactional outbox event enabling offline-first, idempotent synchronization.
 * `clientUuid` serves as the global idempotency key on `sync-api`.
 */
export interface OutboxEvent<TPayload = unknown> {
  readonly id: EntityId;
  readonly clientUuid: ClientUuid;
  readonly entityType: SyncEntityType;
  readonly entityId: EntityId;
  readonly operation: OutboxOperation;
  readonly payload: TPayload;
  readonly deviceId: DeviceId;
  status: OutboxStatus;
  attempts: number;
  lastError?: string | null;
  readonly occurredAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
  syncedAt?: ISOTimestamp | null;
}
