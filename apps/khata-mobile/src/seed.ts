import type {
  Customer,
  KhataLedgerEntry,
  Product,
  ProductBatch,
  Sale,
  StockMovement,
  SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import type { MobileAppState } from './types';
import { MOBILE_ENV } from './env';

function addDaysIso(daysFromToday: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

const NOW = new Date().toISOString();
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString();
const DEVICE = 'mobile-owner-1';

/**
 * Clean production opening state for mobile with zero mock data and zero
 * hardcoded localhost / 10.0.2.2 URLs.
 */
export function createEmptyMobileState(): MobileAppState {
  return {
    settings: {
      storeName: MOBILE_ENV.storeName,
      deviceId: DEVICE,
      syncApiUrl: MOBILE_ENV.syncApiUrl,
      syncApiKey: MOBILE_ENV.syncApiKey,
      themeMode: 'light',
      lastSyncedAt: null,
    },
    products: [],
    batches: [],
    supplierReturnBucket: [],
    customers: [],
    sales: [],
    khataEntries: [],
    stockMovements: [],
    outbox: [],
  };
}

/**
 * Loads mock seed data ONLY when `EXPO_PUBLIC_ENABLE_DEV_SEED=true`.
 * Production builds always start clean pointing to MOBILE_ENV.syncApiUrl.
 */
export function createInitialMobileState(): MobileAppState {
  if (!MOBILE_ENV.enableDevSeed) {
    return createEmptyMobileState();
  }

  const products: Product[] = [
    {
      id: 'prod-sugar-loose',
      name: 'Cheeni / Sugar (Loose)',
      pluCode: '101',
      category: 'Cheeni/Atta',
      unit: 'kg',
      isLooseItem: true,
      unitPricePaisa: 15500,
      costPricePaisa: 14200,
      reorderLevel: 2,
      trackExpiry: false,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'prod-atta-10kg',
      name: 'Chakki Atta Bag 10kg',
      pluCode: '102',
      category: 'Cheeni/Atta',
      unit: 'pack',
      isLooseItem: true,
      unitPricePaisa: 125000,
      costPricePaisa: 116000,
      reorderLevel: 2,
      trackExpiry: true,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'prod-daal-masoor',
      name: 'Daal Masoor (Loose)',
      pluCode: '202',
      category: 'Daalein',
      unit: 'kg',
      isLooseItem: true,
      unitPricePaisa: 34000,
      costPricePaisa: 30500,
      reorderLevel: 2,
      trackExpiry: false,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'prod-olpers-1l',
      name: 'Olpers Milk 1L Tetra',
      barcode: '8964000501001',
      category: 'General',
      unit: 'pack',
      isLooseItem: false,
      unitPricePaisa: 31000,
      costPricePaisa: 28500,
      reorderLevel: 2,
      trackExpiry: true,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'prod-national-biryani',
      name: 'National Biryani Masala 50g',
      barcode: '8961008200105',
      category: 'Masalay',
      unit: 'pack',
      isLooseItem: false,
      unitPricePaisa: 12000,
      costPricePaisa: 10200,
      reorderLevel: 2,
      trackExpiry: true,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'prod-surf-excel-500g',
      name: 'Surf Excel 500g',
      barcode: '8961014105008',
      category: 'General',
      unit: 'pack',
      isLooseItem: false,
      unitPricePaisa: 34500,
      costPricePaisa: 31200,
      reorderLevel: 2,
      trackExpiry: false,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
  ];

  const batches: ProductBatch[] = [
    {
      id: 'batch-biryani-exp',
      productId: 'prod-national-biryani',
      batchNumber: 'NAT-25X',
      expiryDate: addDaysIso(-5),
      quantityOnHand: 1,
      unitCostPaisa: 10200,
      receivedAt: YESTERDAY,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'batch-olpers-near',
      productId: 'prod-olpers-1l',
      batchNumber: 'OLP-26A',
      expiryDate: addDaysIso(12),
      quantityOnHand: 2,
      unitCostPaisa: 28500,
      receivedAt: YESTERDAY,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'batch-atta-near',
      productId: 'prod-atta-10kg',
      batchNumber: 'ATT-26M',
      expiryDate: addDaysIso(18),
      quantityOnHand: 2,
      unitCostPaisa: 116000,
      receivedAt: YESTERDAY,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
  ];

  const customers: Customer[] = [
    {
      id: 'cust-tariq',
      name: 'Muhammad Tariq',
      phone: '0300-4411223',
      address: 'Gali #3, Mohalla Rehmanpura',
      creditLimitPaisa: 1500000,
      isActive: true,
      notes: 'Monthly grocery khata',
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'cust-imran',
      name: 'Imran Ahmad (Hotel)',
      phone: '0321-7788990',
      address: 'Chowk Fawara',
      creditLimitPaisa: 3000000,
      isActive: true,
      notes: 'Weekly chai/sugar bulk',
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'cust-bilal',
      name: 'Bilal Raza',
      phone: '0333-9900112',
      address: 'House #14, Street 2',
      creditLimitPaisa: 1000000,
      isActive: true,
      metadataUpdatedAt: NOW,
      createdAt: YESTERDAY,
      updatedAt: NOW,
      deviceId: DEVICE,
    },
  ];

  const khataEntries: KhataLedgerEntry[] = [
    {
      id: 'ke-1',
      clientUuid: 'm-seed-ke-1',
      customerId: 'cust-tariq',
      entryType: 'debit',
      amountPaisa: 420000,
      referenceNote: 'Monthly Ration INV-0012',
      occurredAt: YESTERDAY,
      createdAt: YESTERDAY,
      deviceId: 'pos-counter-1',
    },
    {
      id: 'ke-2',
      clientUuid: 'm-seed-ke-2',
      customerId: 'cust-tariq',
      entryType: 'credit',
      amountPaisa: 175000,
      paymentMethod: 'cash',
      referenceNote: 'Partial Cash Recovery',
      occurredAt: NOW,
      createdAt: NOW,
      deviceId: DEVICE,
    },
    {
      id: 'ke-3',
      clientUuid: 'm-seed-ke-3',
      customerId: 'cust-imran',
      entryType: 'debit',
      amountPaisa: 680000,
      referenceNote: 'Sugar & Milk Bulk INV-0015',
      occurredAt: NOW,
      createdAt: NOW,
      deviceId: 'pos-counter-1',
    },
  ];

  const sales: Sale[] = [
    {
      id: 'sale-seed-1',
      clientUuid: 'm-seed-sale-1',
      receiptNumber: 'INV-20261221-0012',
      customerId: 'cust-tariq',
      paymentMethod: 'khata',
      subtotalPaisa: 420000,
      discountPaisa: 0,
      taxPaisa: 0,
      totalPaisa: 420000,
      paidPaisa: 0,
      khataAmountPaisa: 420000,
      status: 'completed',
      notes: 'Monthly grocery delivery',
      createdAt: YESTERDAY,
      updatedAt: YESTERDAY,
      deviceId: 'pos-counter-1',
    },
    {
      id: 'sale-seed-2',
      clientUuid: 'm-seed-sale-2',
      receiptNumber: 'INV-20261222-0015',
      customerId: 'cust-imran',
      paymentMethod: 'split',
      subtotalPaisa: 880000,
      discountPaisa: 0,
      taxPaisa: 0,
      totalPaisa: 880000,
      paidPaisa: 200000,
      khataAmountPaisa: 680000,
      status: 'completed',
      notes: '2k cash received, rest on Khata',
      createdAt: NOW,
      updatedAt: NOW,
      deviceId: 'pos-counter-1',
    },
  ];

  const stockMovements: StockMovement[] = [
    { id: 'sm-s1', clientUuid: 'm-sm-s1', productId: 'prod-sugar-loose', deltaQuantity: 25, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
    { id: 'sm-s2', clientUuid: 'm-sm-s2', productId: 'prod-sugar-loose', deltaQuantity: -5, reason: 'sale', occurredAt: NOW, createdAt: NOW, deviceId: 'pos-counter-1' },
    { id: 'sm-a1', clientUuid: 'm-sm-a1', productId: 'prod-atta-10kg', batchId: 'batch-atta-near', deltaQuantity: 4, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
    { id: 'sm-a2', clientUuid: 'm-sm-a2', productId: 'prod-atta-10kg', batchId: 'batch-atta-near', deltaQuantity: -2, reason: 'sale', occurredAt: NOW, createdAt: NOW, deviceId: 'pos-counter-1' },
    { id: 'sm-d1', clientUuid: 'm-sm-d1', productId: 'prod-daal-masoor', deltaQuantity: 1.5, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
    { id: 'sm-o1', clientUuid: 'm-sm-o1', productId: 'prod-olpers-1l', batchId: 'batch-olpers-near', deltaQuantity: 2, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
    { id: 'sm-b1', clientUuid: 'm-sm-b1', productId: 'prod-national-biryani', batchId: 'batch-biryani-exp', deltaQuantity: 1, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
    { id: 'sm-e1', clientUuid: 'm-sm-e1', productId: 'prod-surf-excel-500g', deltaQuantity: 2, reason: 'opening_stock', occurredAt: YESTERDAY, createdAt: YESTERDAY, deviceId: 'pos-counter-1' },
  ];

  const supplierReturnBucket: SupplierReturnBucketEntry[] = [
    {
      id: 'sr-seed-biryani-exp',
      clientUuid: 'm-seed-sr-biryani-exp',
      batchId: 'batch-biryani-exp',
      productId: 'prod-national-biryani',
      productNameSnapshot: 'National Biryani Masala 50g',
      batchNumber: 'NAT-25X',
      expiryDate: addDaysIso(-5),
      quantity: 1,
      unitCostPaisa: 10200,
      status: 'pending_return',
      supplierNote: 'Expired batch held aside for National Foods distributor van',
      resolvedBy: null,
      resolvedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      deviceId: 'pos-counter-1',
    },
  ];

  return {
    settings: {
      storeName: MOBILE_ENV.storeName,
      deviceId: DEVICE,
      syncApiUrl: MOBILE_ENV.syncApiUrl,
      syncApiKey: MOBILE_ENV.syncApiKey,
      themeMode: 'light',
      lastSyncedAt: null,
    },
    products,
    batches,
    supplierReturnBucket,
    customers,
    sales,
    khataEntries,
    stockMovements,
    outbox: [],
  };
}
