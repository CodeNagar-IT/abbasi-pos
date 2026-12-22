import type {
  Customer,
  KhataLedgerEntry,
  OutboxEvent,
  Product,
  ProductBatch,
  Sale,
  StockMovement,
  SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';

export type AppTab = 'khata' | 'inventory' | 'reports' | 'sync';

export interface MobileSettings {
  storeName: string;
  deviceId: string;
  syncApiUrl: string;
  syncApiKey: string;
  themeMode: 'light' | 'dark';
  lastSyncedAt: string | null;
}

export interface MobileAppState {
  settings: MobileSettings;
  products: Product[];
  batches: ProductBatch[];
  supplierReturnBucket: SupplierReturnBucketEntry[];
  customers: Customer[];
  sales: Sale[];
  khataEntries: KhataLedgerEntry[];
  stockMovements: StockMovement[];
  outbox: OutboxEvent[];
}

export interface SyncRunResult {
  ok: boolean;
  pushedAccepted: number;
  pushedDeduplicated: number;
  pulledCount: number;
  message: string;
}
