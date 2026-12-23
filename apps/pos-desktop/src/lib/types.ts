import type {
  BillingRoundingMode,
  Customer,
  KhataLedgerEntry,
  MoneyPaisa,
  OutboxEvent,
  Product,
  ProductBatch,
  ProductUnit,
  Sale,
  SaleItem,
  StockMovement,
  SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';

export type ReceiptWidth = '58mm' | '80mm';
export type ThemeMode = 'light' | 'dark';
export type CategoryTile = 'All' | 'Daalein' | 'Cheeni/Atta' | 'Masalay' | 'General';
export type DiscountMode = 'fixed' | 'percent';
export type CheckoutMode = 'cash' | 'khata' | 'split';

export interface PosSettings {
  storeName: string;
  storeAddress: string;
  storePhone: string;
  receiptWidth: ReceiptWidth;
  roundingMode: BillingRoundingMode;
  theme: ThemeMode;
  soundEnabled: boolean;
  deviceId: string;
  lastSyncedAt?: string | null;
}

export interface CartLine {
  lineId: string;
  productId: string;
  name: string;
  code: string | null;
  unit: ProductUnit;
  isLooseItem: boolean;
  quantity: number;
  unitPricePaisa: MoneyPaisa;
  discountMode: DiscountMode;
  /** Either paisa (fixed) or integer percentage 0-100 (percent). */
  discountValue: number;
  packNote: string;
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
}

export interface HeldBill {
  id: string;
  label: string;
  customerId: string | null;
  isReturnMode: boolean;
  billDiscountMode: DiscountMode;
  billDiscountValue: number;
  lines: CartLine[];
  createdAt: string;
}

export interface PrintableReceipt {
  storeName: string;
  storeAddress: string;
  storePhone: string;
  receiptWidth: ReceiptWidth;
  invoiceNumber: string;
  createdAt: string;
  deviceId: string;
  isReturn: boolean;
  paymentMethod: CheckoutMode;
  customerName: string | null;
  customerPhone: string | null;
  previousKhataBalancePaisa: MoneyPaisa | null;
  khataDeltaPaisa: MoneyPaisa | null;
  newKhataBalancePaisa: MoneyPaisa | null;
  items: Array<{
    name: string;
    code: string | null;
    quantity: number;
    unit: ProductUnit;
    unitPricePaisa: MoneyPaisa;
    discountPaisa: MoneyPaisa;
    lineTotalPaisa: MoneyPaisa;
    packNote: string;
    batchNote: string | null;
  }>;
  subtotalPaisa: MoneyPaisa;
  itemDiscountTotalPaisa: MoneyPaisa;
  billDiscountPaisa: MoneyPaisa;
  rawTotalPaisa: MoneyPaisa;
  roundingAdjustmentPaisa: MoneyPaisa;
  roundingMode: BillingRoundingMode;
  totalPaisa: MoneyPaisa;
  paidCashPaisa: MoneyPaisa;
  khataAmountPaisa: MoneyPaisa;
  notes: string;
}

export interface PosDatabaseSnapshot {
  version: number;
  exportedAt: string;
  settings: PosSettings;
  products: Product[];
  batches: ProductBatch[];
  supplierReturnBucket: SupplierReturnBucketEntry[];
  customers: Customer[];
  sales: Sale[];
  saleItems: SaleItem[];
  khataEntries: KhataLedgerEntry[];
  stockMovements: StockMovement[];
  heldBills: HeldBill[];
  outbox: OutboxEvent[];
}
