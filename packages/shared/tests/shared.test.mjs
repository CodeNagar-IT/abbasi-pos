import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_REORDER_LEVEL,
  SYNC_CONFLICT_POLICIES,
  applyBillingRoundingPaisa,
  calculateKhataBalancePaisa,
  calculateStockOnHand,
  classifyBatchExpiry,
  computeAvailableBatchQty,
  evaluateStockLevel,
  isValidPluCode,
  mergeBatchMetadataLWW,
  mergeCustomerMetadataLWW,
  mergeKhataLedger,
  mergeProductMetadataLWW,
  mergeStockMovements,
  mergeSupplierReturnBucketLWW,
  partitionBatchesBySellability,
  sortBatchesFEFO,
  validatePluCode,
} from '../dist/index.js';

describe('PLU validation', () => {
  it('accepts valid numeric PLU codes and preserves leading zeros', () => {
    const res = validatePluCode(' 0412 ');
    assert.equal(res.valid, true);
    assert.equal(res.normalized, '0412');
    assert.equal(isValidPluCode('105'), true);
    assert.equal(isValidPluCode('999001'), true);
  });

  it('rejects non-numeric, empty, and out-of-range PLU codes', () => {
    assert.equal(validatePluCode('').valid, false);
    assert.equal(validatePluCode('12').valid, false);
    assert.equal(validatePluCode('1234567').valid, false);
    assert.equal(validatePluCode('12A4').valid, false);
    assert.equal(validatePluCode('12.5').valid, false);
    assert.equal(isValidPluCode(null), false);
  });
});

describe('Low-stock threshold', () => {
  it('defaults reorder_level to 2', () => {
    assert.equal(DEFAULT_REORDER_LEVEL, 2);
    assert.equal(evaluateStockLevel(0).status, 'out_of_stock');
    assert.equal(evaluateStockLevel(0).isLowStock, true);
    assert.equal(evaluateStockLevel(2).status, 'low_stock');
    assert.equal(evaluateStockLevel(2).suggestedRestockQuantity, 1);
    assert.equal(evaluateStockLevel(3).status, 'in_stock');
    assert.equal(evaluateStockLevel(3).isLowStock, false);
  });

  it('supports custom reorder levels and validates inputs', () => {
    assert.equal(evaluateStockLevel(5, 5).status, 'low_stock');
    assert.equal(evaluateStockLevel(6, 5).status, 'in_stock');
    assert.throws(() => evaluateStockLevel(NaN), RangeError);
    assert.throws(() => evaluateStockLevel(1, -1), RangeError);
  });
});

describe('Expiry classification & FEFO sorting', () => {
  it('classifies expired, near-expiry, fresh, and no-expiry batches accurately', () => {
    const asOf = '2026-12-22';

    const expired = classifyBatchExpiry('2026-12-21', { asOf, nearExpiryDays: 30 });
    assert.equal(expired.status, 'expired');
    assert.equal(expired.daysUntilExpiry, -1);

    const today = classifyBatchExpiry('2026-12-22', { asOf, nearExpiryDays: 30 });
    assert.equal(today.status, 'near_expiry');
    assert.equal(today.daysUntilExpiry, 0);

    const nearEdge = classifyBatchExpiry('2027-01-21', { asOf, nearExpiryDays: 30 });
    assert.equal(nearEdge.status, 'near_expiry');
    assert.equal(nearEdge.daysUntilExpiry, 30);

    const fresh = classifyBatchExpiry('2027-01-22', { asOf, nearExpiryDays: 30 });
    assert.equal(fresh.status, 'fresh');
    assert.equal(fresh.daysUntilExpiry, 31);

    assert.equal(classifyBatchExpiry(null, { asOf }).status, 'no_expiry');
    assert.throws(() => classifyBatchExpiry('2026-02-30', { asOf }), RangeError);
  });

  it('sorts batches by FEFO with non-expiring batches last', () => {
    const ordered = sortBatchesFEFO([
      { id: 'b3', expiryDate: null, receivedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b2', expiryDate: '2027-02-01', receivedAt: '2026-01-02T00:00:00.000Z' },
      { id: 'b1', expiryDate: '2027-01-15', receivedAt: '2026-01-05T00:00:00.000Z' },
    ]);
    assert.deepEqual(
      ordered.map((b) => b.id),
      ['b1', 'b2', 'b3'],
    );
  });
});

describe('Deterministic sync merge & conflict rules', () => {
  it('defines expected conflict policies', () => {
    assert.equal(SYNC_CONFLICT_POLICIES.khata_ledger_entry, 'append_only');
    assert.equal(SYNC_CONFLICT_POLICIES.stock_movement, 'delta_aggregate');
    assert.equal(SYNC_CONFLICT_POLICIES.product, 'lww_metadata');
    assert.equal(SYNC_CONFLICT_POLICIES.customer, 'lww_metadata');
  });

  it('merges append-only Khata entries idempotently and computes reversals', () => {
    const e1 = {
      id: 'k1',
      clientUuid: 'uuid-1',
      customerId: 'c1',
      entryType: 'debit',
      amountPaisa: 50000,
      occurredAt: '2026-12-20T10:00:00.000Z',
      createdAt: '2026-12-20T10:00:00.000Z',
      deviceId: 'pos-1',
    };
    const e2 = {
      id: 'k2',
      clientUuid: 'uuid-2',
      customerId: 'c1',
      entryType: 'credit',
      amountPaisa: 20000,
      occurredAt: '2026-12-21T10:00:00.000Z',
      createdAt: '2026-12-21T10:00:00.000Z',
      deviceId: 'mobile-1',
    };
    const e3 = {
      id: 'k3',
      clientUuid: 'uuid-3',
      customerId: 'c1',
      entryType: 'reversal',
      amountPaisa: 20000,
      reversesEntryId: 'k2',
      occurredAt: '2026-12-22T10:00:00.000Z',
      createdAt: '2026-12-22T10:00:00.000Z',
      deviceId: 'pos-1',
    };

    const merge = mergeKhataLedger([e1], [e1, e2, e3]);
    assert.equal(merge.merged.length, 3);
    assert.deepEqual(merge.duplicateClientUuids, ['uuid-1']);
    assert.equal(calculateKhataBalancePaisa(merge.merged, 'c1'), 50000);
  });

  it('merges delta stock movements idempotently without double counting', () => {
    const m1 = {
      id: 's1',
      clientUuid: 'sm-1',
      productId: 'p1',
      batchId: 'b1',
      deltaQuantity: 10,
      reason: 'purchase',
      occurredAt: '2026-12-20T08:00:00.000Z',
      createdAt: '2026-12-20T08:00:00.000Z',
      deviceId: 'pos-1',
    };
    const m2 = {
      id: 's2',
      clientUuid: 'sm-2',
      productId: 'p1',
      batchId: 'b1',
      deltaQuantity: -2,
      reason: 'sale',
      occurredAt: '2026-12-20T09:00:00.000Z',
      createdAt: '2026-12-20T09:00:00.000Z',
      deviceId: 'pos-1',
    };

    const merge = mergeStockMovements([m1], [m1, m2]);
    assert.equal(merge.merged.length, 2);
    assert.equal(calculateStockOnHand(merge.merged, { productId: 'p1', batchId: 'b1' }), 8);
  });

  it('applies LWW strictly to non-financial metadata and tie-breaks deterministically by deviceId', () => {
    const localProduct = {
      id: 'p1',
      name: 'Sugar Loose',
      pluCode: '101',
      unit: 'kg',
      isLooseItem: true,
      unitPricePaisa: 15000,
      costPricePaisa: 13500,
      reorderLevel: 2,
      trackExpiry: false,
      isActive: true,
      metadataUpdatedAt: '2026-12-22T01:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-22T01:00:00.000Z',
      deviceId: 'pos-a',
    };
    const remoteProduct = {
      ...localProduct,
      name: 'Sugar Loose 2kg/5kg',
      unitPricePaisa: 99999, // Must NOT overwrite via LWW metadata merge
      costPricePaisa: 88888, // Must NOT overwrite via LWW metadata merge
      deviceId: 'pos-b', // Exact timestamp tie: pos-b > pos-a
    };

    const prodRes = mergeProductMetadataLWW(localProduct, remoteProduct);
    assert.equal(prodRes.winner, 'remote');
    assert.equal(prodRes.merged.name, 'Sugar Loose 2kg/5kg');
    assert.equal(prodRes.merged.unitPricePaisa, 15000);
    assert.equal(prodRes.merged.costPricePaisa, 13500);

    const localCustomer = {
      id: 'c1',
      name: 'Ali',
      phone: '03001112222',
      creditLimitPaisa: 500000,
      isActive: true,
      metadataUpdatedAt: '2026-12-22T01:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-22T01:00:00.000Z',
      deviceId: 'pos-1',
    };
    const remoteCustomer = {
      ...localCustomer,
      name: 'Ali Khan',
      creditLimitPaisa: 9999999, // Must NOT overwrite via LWW metadata merge
      metadataUpdatedAt: '2026-12-22T02:00:00.000Z',
      deviceId: 'mobile-1',
    };

    const custRes = mergeCustomerMetadataLWW(localCustomer, remoteCustomer);
    assert.equal(custRes.winner, 'remote');
    assert.equal(custRes.merged.name, 'Ali Khan');
    assert.equal(custRes.merged.creditLimitPaisa, 500000);

    const localBatch = {
      id: 'b1',
      productId: 'p1',
      batchNumber: 'BATCH-01',
      expiryDate: '2027-06-01',
      quantityOnHand: 12,
      unitCostPaisa: 13500,
      receivedAt: '2026-12-01T00:00:00.000Z',
      metadataUpdatedAt: '2026-12-22T01:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-22T01:00:00.000Z',
      deviceId: 'pos-1',
    };
    const remoteBatch = {
      ...localBatch,
      batchNumber: 'BATCH-01-CORR',
      quantityOnHand: 999, // Must NOT overwrite via LWW metadata merge
      unitCostPaisa: 1, // Must NOT overwrite via LWW metadata merge
      metadataUpdatedAt: '2026-12-22T02:00:00.000Z',
      deviceId: 'pos-2',
    };

    const batchRes = mergeBatchMetadataLWW(localBatch, remoteBatch);
    assert.equal(batchRes.winner, 'remote');
    assert.equal(batchRes.merged.batchNumber, 'BATCH-01-CORR');
    assert.equal(batchRes.merged.quantityOnHand, 12);
    assert.equal(batchRes.merged.unitCostPaisa, 13500);
  });

  it('partitions expired batches safely into sellable vs expired and merges supplier returns via LWW', () => {
    const asOf = '2026-12-22';
    const bExpired = {
      id: 'b-exp',
      expiryDate: '2026-12-01',
      receivedAt: '2026-01-01T00:00:00.000Z',
      quantityOnHand: 4,
    };
    const bFresh = {
      id: 'b-ok',
      expiryDate: '2027-03-01',
      receivedAt: '2026-02-01T00:00:00.000Z',
      quantityOnHand: 6,
    };
    assert.equal(computeAvailableBatchQty(bExpired, asOf), 0);
    assert.equal(computeAvailableBatchQty(bFresh, asOf), 6);

    const part = partitionBatchesBySellability([bExpired, bFresh], asOf);
    assert.deepEqual(part.sellable.map((b) => b.id), ['b-ok']);
    assert.deepEqual(part.expired.map((b) => b.id), ['b-exp']);

    assert.equal(SYNC_CONFLICT_POLICIES.supplier_return, 'lww_metadata');
    const srLocal = {
      id: 'sr-1',
      clientUuid: 'uuid-sr-1',
      batchId: 'b-exp',
      productId: 'p1',
      productNameSnapshot: 'National Biryani Masala',
      batchNumber: 'NAT-25X',
      expiryDate: '2026-12-01',
      quantity: 4,
      unitCostPaisa: 10200,
      status: 'pending_return',
      createdAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T01:00:00.000Z',
      deviceId: 'pos-1',
    };
    const srRemote = {
      ...srLocal,
      status: 'returned_to_supplier',
      quantity: 999, // immutable — must be preserved from local
      supplierNote: 'Returned to distributor van',
      resolvedBy: 'owner',
      resolvedAt: '2026-12-22T03:00:00.000Z',
      updatedAt: '2026-12-22T03:00:00.000Z',
      deviceId: 'mobile-1',
    };
    const merged = mergeSupplierReturnBucketLWW(srLocal, srRemote);
    assert.equal(merged.winner, 'remote');
    assert.equal(merged.merged.status, 'returned_to_supplier');
    assert.equal(merged.merged.quantity, 4);
    assert.equal(merged.merged.supplierNote, 'Returned to distributor van');
  });
});

describe('Configurable billing ceiling rounding', () => {
  it('defaults to off and leaves exact totals untouched', () => {
    const res = applyBillingRoundingPaisa(16200);
    assert.equal(res.mode, 'off');
    assert.equal(res.rawTotalPaisa, 16200);
    assert.equal(res.roundedTotalPaisa, 16200);
    assert.equal(res.roundingAdjustmentPaisa, 0);
  });

  it('supports ceil_10 mode while keeping exact multiples of 10 unchanged', () => {
    const r162 = applyBillingRoundingPaisa(16200, 'ceil_10');
    assert.equal(r162.roundedTotalPaisa, 17000);
    assert.equal(r162.roundingAdjustmentPaisa, 800);

    assert.equal(applyBillingRoundingPaisa(16400, 'ceil_10').roundedTotalPaisa, 17000);
    assert.equal(applyBillingRoundingPaisa(16600, 'ceil_10').roundedTotalPaisa, 17000);
    assert.equal(applyBillingRoundingPaisa(27500, 'ceil_10').roundedTotalPaisa, 28000);

    const exact = applyBillingRoundingPaisa(154000, 'ceil_10');
    assert.equal(exact.roundedTotalPaisa, 154000);
    assert.equal(exact.roundingAdjustmentPaisa, 0);
  });

  it('supports next_10_strict mode (strictly above even on exact multiples)', () => {
    const exact = applyBillingRoundingPaisa(154000, 'next_10_strict');
    assert.equal(exact.roundedTotalPaisa, 155000);
    assert.equal(exact.roundingAdjustmentPaisa, 1000);

    const frac = applyBillingRoundingPaisa(154200, 'next_10_strict');
    assert.equal(frac.roundedTotalPaisa, 155000);
    assert.equal(frac.roundingAdjustmentPaisa, 800);

    const zero = applyBillingRoundingPaisa(0, 'next_10_strict');
    assert.equal(zero.roundedTotalPaisa, 0);
    assert.equal(zero.roundingAdjustmentPaisa, 0);
  });
});
