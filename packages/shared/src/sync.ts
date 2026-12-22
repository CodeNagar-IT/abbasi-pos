import type {
  ClientUuid,
  Customer,
  DeviceId,
  ISOTimestamp,
  KhataLedgerEntry,
  MoneyPaisa,
  Product,
  ProductBatch,
  StockMovement,
  SupplierReturnBucketEntry,
  SyncEntityType,
} from './entities.js';

/**
 * Deterministic synchronization & conflict-resolution strategy per entity.
 *
 * - `append_only`: Financial/audit records are immutable. Deduplicate by `clientUuid`,
 *   never overwrite or delete. Corrections require explicit reversal entries.
 * - `delta_aggregate`: Inventory changes are signed deltas. Deduplicate by `clientUuid`
 *   and sum deltas to compute authoritative stock on hand.
 * - `lww_metadata`: Last-Write-Wins strictly for NON-FINANCIAL descriptive metadata
 *   (names, phone numbers, notes, categories, reorder levels). Tie-breaks deterministically
 *   by `deviceId` so all devices converge to identical state regardless of arrival order.
 */
export type SyncConflictPolicy = 'append_only' | 'delta_aggregate' | 'lww_metadata';

export const SYNC_CONFLICT_POLICIES: Readonly<Record<SyncEntityType, SyncConflictPolicy>> = {
  khata_ledger_entry: 'append_only',
  sale: 'append_only',
  sale_item: 'append_only',
  stock_movement: 'delta_aggregate',
  product: 'lww_metadata',
  product_batch: 'lww_metadata',
  customer: 'lww_metadata',
  supplier_return: 'lww_metadata',
} as const;

export interface ConflictAuditRecord {
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly clientUuid?: ClientUuid;
  readonly policy: SyncConflictPolicy;
  readonly outcome: 'kept_local' | 'accepted_remote' | 'deduplicated_keep_original' | 'merged_append';
  readonly reason: string;
}

export interface AppendOnlyMergeResult<T> {
  readonly merged: T[];
  readonly addedFromRemote: T[];
  readonly duplicateClientUuids: ClientUuid[];
  readonly audits: ConflictAuditRecord[];
}

export interface MetadataMergeResult<T> {
  readonly merged: T;
  readonly winner: 'local' | 'remote';
  readonly changed: boolean;
  readonly audit: ConflictAuditRecord;
}

interface TimestampedClientRecord {
  readonly id: string;
  readonly clientUuid: ClientUuid;
  readonly occurredAt: ISOTimestamp;
  readonly createdAt: ISOTimestamp;
}

function compareAppendOnlyOrder(
  a: TimestampedClientRecord,
  b: TimestampedClientRecord,
): number {
  const occurredCmp = a.occurredAt.localeCompare(b.occurredAt);
  if (occurredCmp !== 0) return occurredCmp;

  const createdCmp = a.createdAt.localeCompare(b.createdAt);
  if (createdCmp !== 0) return createdCmp;

  return a.clientUuid.localeCompare(b.clientUuid);
}

/**
 * Core idempotent append-only merge keyed by `clientUuid`.
 * Existing records are never overwritten or deleted.
 */
function mergeAppendOnlyByClientUuid<T extends TimestampedClientRecord>(
  entityType: SyncEntityType,
  policy: 'append_only' | 'delta_aggregate',
  localRecords: readonly T[],
  remoteRecords: readonly T[],
): AppendOnlyMergeResult<T> {
  const byUuid = new Map<ClientUuid, T>();
  const addedFromRemote: T[] = [];
  const duplicateClientUuids: ClientUuid[] = [];
  const audits: ConflictAuditRecord[] = [];

  for (const record of localRecords) {
    if (!byUuid.has(record.clientUuid)) {
      byUuid.set(record.clientUuid, record);
    }
  }

  for (const remote of remoteRecords) {
    const existing = byUuid.get(remote.clientUuid);
    if (existing) {
      duplicateClientUuids.push(remote.clientUuid);
      audits.push({
        entityType,
        entityId: existing.id,
        clientUuid: remote.clientUuid,
        policy,
        outcome: 'deduplicated_keep_original',
        reason: `Ignored duplicate ${entityType} event with clientUuid=${remote.clientUuid}; append-only records are immutable.`,
      });
      continue;
    }

    byUuid.set(remote.clientUuid, remote);
    addedFromRemote.push(remote);
    audits.push({
      entityType,
      entityId: remote.id,
      clientUuid: remote.clientUuid,
      policy,
      outcome: 'merged_append',
      reason: `Appended new ${entityType} event with clientUuid=${remote.clientUuid}.`,
    });
  }

  const merged = [...byUuid.values()].sort(compareAppendOnlyOrder);

  return {
    merged,
    addedFromRemote,
    duplicateClientUuids,
    audits,
  };
}

/**
 * Merges local and remote Khata ledger entries using strict append-only semantics.
 * Deduplicates by `clientUuid` and returns entries in deterministic chronological order.
 */
export function mergeKhataLedger(
  localEntries: readonly KhataLedgerEntry[],
  remoteEntries: readonly KhataLedgerEntry[],
): AppendOnlyMergeResult<KhataLedgerEntry> {
  return mergeAppendOnlyByClientUuid(
    'khata_ledger_entry',
    'append_only',
    localEntries,
    remoteEntries,
  );
}

/**
 * Deterministically computes a customer's Khata balance in integer paisa from
 * append-only ledger entries.
 *
 * Sign convention:
 * - Positive balance = customer owes store.
 * - `debit`: `+amountPaisa`
 * - `credit`: `-amountPaisa`
 * - `reversal`: negates the referenced entry (`reversesEntryId`).
 *   - Reversing a `debit` subtracts `amountPaisa`.
 *   - Reversing a `credit` adds `amountPaisa`.
 *
 * If `customerId` is provided, only entries for that customer are summed.
 */
export function calculateKhataBalancePaisa(
  entries: readonly KhataLedgerEntry[],
  customerId?: string,
): MoneyPaisa {
  const byId = new Map<string, KhataLedgerEntry>();
  const uniqueByUuid = new Map<ClientUuid, KhataLedgerEntry>();

  for (const entry of entries) {
    if (!uniqueByUuid.has(entry.clientUuid)) {
      uniqueByUuid.set(entry.clientUuid, entry);
      byId.set(entry.id, entry);
    }
  }

  let balancePaisa = 0;

  for (const entry of uniqueByUuid.values()) {
    if (customerId !== undefined && entry.customerId !== customerId) {
      continue;
    }
    if (!Number.isInteger(entry.amountPaisa) || entry.amountPaisa <= 0) {
      throw new RangeError(
        `KhataLedgerEntry "${entry.id}" must have a positive integer amountPaisa, received: ${entry.amountPaisa}`,
      );
    }

    if (entry.entryType === 'debit') {
      balancePaisa += entry.amountPaisa;
    } else if (entry.entryType === 'credit') {
      balancePaisa -= entry.amountPaisa;
    } else {
      if (!entry.reversesEntryId) {
        throw new Error(
          `Reversal KhataLedgerEntry "${entry.id}" is missing reversesEntryId.`,
        );
      }
      const target = byId.get(entry.reversesEntryId);
      if (!target) {
        throw new Error(
          `Reversal KhataLedgerEntry "${entry.id}" references unknown entry "${entry.reversesEntryId}".`,
        );
      }
      if (target.entryType === 'debit') {
        balancePaisa -= entry.amountPaisa;
      } else if (target.entryType === 'credit') {
        balancePaisa += entry.amountPaisa;
      } else {
        throw new Error(
          `Reversal KhataLedgerEntry "${entry.id}" cannot reverse another reversal "${target.id}".`,
        );
      }
    }
  }

  return balancePaisa;
}

/**
 * Merges local and remote stock movements using idempotent delta-append semantics.
 * Deduplicates by `clientUuid` so replayed outbox events never double-count inventory.
 */
export function mergeStockMovements(
  localMovements: readonly StockMovement[],
  remoteMovements: readonly StockMovement[],
): AppendOnlyMergeResult<StockMovement> {
  return mergeAppendOnlyByClientUuid(
    'stock_movement',
    'delta_aggregate',
    localMovements,
    remoteMovements,
  );
}

/**
 * Deterministically computes stock on hand by summing deduplicated delta movements.
 * Optional `productId` and `batchId` filters scope the aggregation.
 */
export function calculateStockOnHand(
  movements: readonly StockMovement[],
  filter?: { readonly productId?: string; readonly batchId?: string | null },
): number {
  const uniqueByUuid = new Map<ClientUuid, StockMovement>();
  for (const movement of movements) {
    if (!uniqueByUuid.has(movement.clientUuid)) {
      uniqueByUuid.set(movement.clientUuid, movement);
    }
  }

  let total = 0;
  for (const movement of uniqueByUuid.values()) {
    if (filter?.productId !== undefined && movement.productId !== filter.productId) {
      continue;
    }
    if (filter?.batchId !== undefined && movement.batchId !== filter.batchId) {
      continue;
    }
    if (!Number.isFinite(movement.deltaQuantity)) {
      throw new RangeError(
        `StockMovement "${movement.id}" has non-finite deltaQuantity: ${movement.deltaQuantity}`,
      );
    }
    total += movement.deltaQuantity;
  }

  return total;
}

/**
 * Compares two LWW metadata versions deterministically:
 * 1. Newer `metadataUpdatedAt` timestamp wins.
 * 2. On exact timestamp tie, lexicographically higher `deviceId` wins
 *    (guarantees commutative convergence across all nodes).
 */
function shouldRemoteMetadataWin(
  local: { readonly metadataUpdatedAt: ISOTimestamp; readonly deviceId: DeviceId },
  remote: { readonly metadataUpdatedAt: ISOTimestamp; readonly deviceId: DeviceId },
): { remoteWins: boolean; reason: string } {
  const localMs = Date.parse(local.metadataUpdatedAt);
  const remoteMs = Date.parse(remote.metadataUpdatedAt);

  if (Number.isNaN(localMs) || Number.isNaN(remoteMs)) {
    throw new RangeError(
      `Invalid metadataUpdatedAt timestamp in LWW comparison: local="${local.metadataUpdatedAt}", remote="${remote.metadataUpdatedAt}".`,
    );
  }

  if (remoteMs > localMs) {
    return {
      remoteWins: true,
      reason: `Remote metadataUpdatedAt (${remote.metadataUpdatedAt}) is newer than local (${local.metadataUpdatedAt}).`,
    };
  }

  if (remoteMs < localMs) {
    return {
      remoteWins: false,
      reason: `Local metadataUpdatedAt (${local.metadataUpdatedAt}) is newer than remote (${remote.metadataUpdatedAt}).`,
    };
  }

  if (remote.deviceId.localeCompare(local.deviceId) > 0) {
    return {
      remoteWins: true,
      reason: `Timestamp tie (${remote.metadataUpdatedAt}); resolved deterministically in favor of deviceId "${remote.deviceId}" > "${local.deviceId}".`,
    };
  }

  return {
    remoteWins: false,
    reason: `Timestamp tie (${local.metadataUpdatedAt}); kept local deviceId "${local.deviceId}".`,
  };
}

/**
 * Merges non-financial metadata for a `Product` using deterministic Last-Write-Wins.
 */
export function mergeProductMetadataLWW(
  local: Product,
  remote: Product,
): MetadataMergeResult<Product> {
  if (local.id !== remote.id) {
    throw new Error(`Cannot merge different products: "${local.id}" vs "${remote.id}".`);
  }

  const { remoteWins, reason } = shouldRemoteMetadataWin(local, remote);
  const merged: Product = remoteWins
    ? {
        ...local,
        name: remote.name,
        ...(remote.sku !== undefined ? { sku: remote.sku } : {}),
        ...(remote.barcode !== undefined ? { barcode: remote.barcode } : {}),
        ...(remote.pluCode !== undefined ? { pluCode: remote.pluCode } : {}),
        ...(remote.category !== undefined ? { category: remote.category } : {}),
        unit: remote.unit,
        isLooseItem: remote.isLooseItem,
        reorderLevel: remote.reorderLevel,
        trackExpiry: remote.trackExpiry,
        isActive: remote.isActive,
        metadataUpdatedAt: remote.metadataUpdatedAt,
        updatedAt: remote.updatedAt,
        deviceId: remote.deviceId,
        // Financial prices are intentionally preserved from local canonical record;
        // price updates require dedicated server-authorized pricing events.
        unitPricePaisa: local.unitPricePaisa,
        ...(local.costPricePaisa !== undefined ? { costPricePaisa: local.costPricePaisa } : {}),
      }
    : { ...local };

  return {
    merged,
    winner: remoteWins ? 'remote' : 'local',
    changed: remoteWins,
    audit: {
      entityType: 'product',
      entityId: local.id,
      policy: 'lww_metadata',
      outcome: remoteWins ? 'accepted_remote' : 'kept_local',
      reason,
    },
  };
}

/**
 * Merges non-financial metadata for a `Customer` using deterministic Last-Write-Wins.
 * Preserves `creditLimitPaisa` from the local record (credit limits are financial policy).
 */
export function mergeCustomerMetadataLWW(
  local: Customer,
  remote: Customer,
): MetadataMergeResult<Customer> {
  if (local.id !== remote.id) {
    throw new Error(`Cannot merge different customers: "${local.id}" vs "${remote.id}".`);
  }

  const { remoteWins, reason } = shouldRemoteMetadataWin(local, remote);
  const merged: Customer = remoteWins
    ? {
        ...local,
        name: remote.name,
        ...(remote.phone !== undefined ? { phone: remote.phone } : {}),
        ...(remote.address !== undefined ? { address: remote.address } : {}),
        ...(remote.cnicLast4 !== undefined ? { cnicLast4: remote.cnicLast4 } : {}),
        isActive: remote.isActive,
        ...(remote.notes !== undefined ? { notes: remote.notes } : {}),
        metadataUpdatedAt: remote.metadataUpdatedAt,
        updatedAt: remote.updatedAt,
        deviceId: remote.deviceId,
        // Financial credit limit is intentionally excluded from LWW metadata merge.
        creditLimitPaisa: local.creditLimitPaisa,
      }
    : { ...local };

  return {
    merged,
    winner: remoteWins ? 'remote' : 'local',
    changed: remoteWins,
    audit: {
      entityType: 'customer',
      entityId: local.id,
      policy: 'lww_metadata',
      outcome: remoteWins ? 'accepted_remote' : 'kept_local',
      reason,
    },
  };
}

/**
 * Merges non-quantity metadata for a `ProductBatch` using deterministic Last-Write-Wins.
 * Strictly preserves `quantityOnHand` and `unitCostPaisa`; stock quantities MUST be
 * updated via `StockMovement` deltas.
 */
export function mergeBatchMetadataLWW(
  local: ProductBatch,
  remote: ProductBatch,
): MetadataMergeResult<ProductBatch> {
  if (local.id !== remote.id) {
    throw new Error(`Cannot merge different batches: "${local.id}" vs "${remote.id}".`);
  }

  const { remoteWins, reason } = shouldRemoteMetadataWin(local, remote);
  const merged: ProductBatch = remoteWins
    ? {
        ...local,
        batchNumber: remote.batchNumber,
        expiryDate: remote.expiryDate,
        ...(remote.manufacturedDate !== undefined
          ? { manufacturedDate: remote.manufacturedDate }
          : {}),
        metadataUpdatedAt: remote.metadataUpdatedAt,
        updatedAt: remote.updatedAt,
        deviceId: remote.deviceId,
        // Never overwrite quantity or unit cost via LWW.
        quantityOnHand: local.quantityOnHand,
        unitCostPaisa: local.unitCostPaisa,
      }
    : { ...local };

  return {
    merged,
    winner: remoteWins ? 'remote' : 'local',
    changed: remoteWins,
    audit: {
      entityType: 'product_batch',
      entityId: local.id,
      policy: 'lww_metadata',
      outcome: remoteWins ? 'accepted_remote' : 'kept_local',
      reason,
    },
  };
}

/**
 * Merges supplier-return bucket audit status using deterministic Last-Write-Wins
 * on `updatedAt` (tie-breaking lexicographically by `deviceId`).
 * Preserves immutable batch/quantity/cost identity fields from the original record.
 */
export function mergeSupplierReturnBucketLWW(
  local: SupplierReturnBucketEntry,
  remote: SupplierReturnBucketEntry,
): MetadataMergeResult<SupplierReturnBucketEntry> {
  if (local.id !== remote.id) {
    throw new Error(
      `Cannot merge different supplier return entries: "${local.id}" vs "${remote.id}".`,
    );
  }

  const { remoteWins, reason } = shouldRemoteMetadataWin(
    { metadataUpdatedAt: local.updatedAt, deviceId: local.deviceId },
    { metadataUpdatedAt: remote.updatedAt, deviceId: remote.deviceId },
  );

  const merged: SupplierReturnBucketEntry = remoteWins
    ? {
        ...local,
        status: remote.status,
        ...(remote.supplierNote !== undefined ? { supplierNote: remote.supplierNote } : {}),
        ...(remote.resolvedBy !== undefined ? { resolvedBy: remote.resolvedBy } : {}),
        ...(remote.resolvedAt !== undefined ? { resolvedAt: remote.resolvedAt } : {}),
        updatedAt: remote.updatedAt,
        deviceId: remote.deviceId,
      }
    : { ...local };

  return {
    merged,
    winner: remoteWins ? 'remote' : 'local',
    changed: remoteWins,
    audit: {
      entityType: 'supplier_return',
      entityId: local.id,
      clientUuid: local.clientUuid,
      policy: 'lww_metadata',
      outcome: remoteWins ? 'accepted_remote' : 'kept_local',
      reason,
    },
  };
}
