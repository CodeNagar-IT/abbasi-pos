'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  Minus,
  Moon,
  PackagePlus,
  PackageX,
  PauseCircle,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Sun,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  DEFAULT_REORDER_LEVEL,
  applyBillingRoundingPaisa,
  calculateKhataBalancePaisa,
  calculateStockOnHand,
  classifyBatchExpiry,
  evaluateStockLevel,
  partitionBatchesBySellability,
  validatePluCode,
  type BillingRoundingMode,
  type Customer,
  type KhataLedgerEntry,
  type OutboxEvent,
  type Product,
  type ProductBatch,
  type Sale,
  type SaleItem,
  type StockMovement,
  type SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import { POS_ENV } from '@/lib/env';
import {
  computeDiscountPaisa,
  createClientUuid,
  createId,
  createInvoiceNumber,
  formatPkr,
  pkrToPaisa,
  playTone,
} from '@/lib/format';
import {
  downloadBackupJson,
  loadLocalSnapshot,
  saveLocalSnapshot,
} from '@/lib/storage';
import {
  runDesktopCloudSync,
  type DesktopSyncResult,
} from '@/lib/sync';
import type {
  CartLine,
  CategoryTile,
  CheckoutMode,
  DiscountMode,
  HeldBill,
  PosDatabaseSnapshot,
  PrintableReceipt,
  ReceiptWidth,
} from '@/lib/types';
import { ReceiptModal } from '@/components/ReceiptModal';
import {
  AlertsModal,
  type AlertsModalMode,
  type ExpiryAlertItem,
  type LowStockAlertItem,
} from '@/components/AlertsModal';
import { HeldBillsModal } from '@/components/HeldBillsModal';
import { CustomerModal } from '@/components/CustomerModal';
import { OutboxModal } from '@/components/OutboxModal';
import {
  QuickAddProductModal,
  type QuickAddProductPayload,
} from '@/components/QuickAddProductModal';
import {
  RapidStockIntakeModal,
  type RapidStockIntakePayload,
} from '@/components/RapidStockIntakeModal';

const CATEGORY_TILES: Array<{ id: CategoryTile; label: string; hint: string }> = [
  { id: 'All', label: 'All Items', hint: 'Sab' },
  { id: 'Daalein', label: 'Daalein', hint: 'Pulses' },
  { id: 'Cheeni/Atta', label: 'Cheeni / Atta', hint: 'Sugar · Flour' },
  { id: 'Masalay', label: 'Masalay', hint: 'Spices' },
  { id: 'General', label: 'General', hint: 'FMCG' },
];

const PACK_WEIGHT_PRESETS = ['250g', '500g', '1kg loose', '2kg loose', '5kg bag'];

interface ToastState {
  kind: 'success' | 'error' | 'info';
  message: string;
}

export default function PosTerminalPage() {
  const [snapshot, setSnapshot] = useState<PosDatabaseSnapshot | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [scanInput, setScanInput] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryTile>('All');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [isReturnMode, setIsReturnMode] = useState(false);
  const [paymentMode, setPaymentMode] = useState<CheckoutMode>('cash');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [splitCashInput, setSplitCashInput] = useState<string>('');
  const [cashTenderedInput, setCashTenderedInput] = useState<string>('');
  const [billDiscountMode, setBillDiscountMode] = useState<DiscountMode>('fixed');
  const [billDiscountInput, setBillDiscountInput] = useState<string>('');
  const [saleNote, setSaleNote] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);

  // Modals
  const [activeReceipt, setActiveReceipt] = useState<PrintableReceipt | null>(null);
  const [lastReceipt, setLastReceipt] = useState<PrintableReceipt | null>(null);
  const [alertsModalMode, setAlertsModalMode] = useState<AlertsModalMode | null>(null);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<DesktopSyncResult | null>(null);
  const [rapidIntakeMode, setRapidIntakeMode] = useState(false);
  const [pendingScanBarcode, setPendingScanBarcode] = useState<string | null>(null);
  const [rapidIntakeProduct, setRapidIntakeProduct] = useState<Product | null>(null);

  const scanRef = useRef<HTMLInputElement>(null);
  const customerSelectRef = useRef<HTMLSelectElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotRef = useRef<PosDatabaseSnapshot | null>(null);
  const syncingRef = useRef(false);
  const autoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const showToast = useCallback((kind: ToastState['kind'], message: string) => {
    setToast({ kind, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const focusScanInput = useCallback(() => {
    setTimeout(() => scanRef.current?.focus(), 20);
  }, []);

  // Load local-first IndexedDB snapshot on mount (theme defaults to crisp Light Mode)
  useEffect(() => {
    let active = true;
    const savedTheme =
      typeof window !== 'undefined' ? window.localStorage.getItem('abbasi_pos_theme') : null;
    const initialTheme = savedTheme === 'dark' ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', initialTheme === 'dark');

    void loadLocalSnapshot().then((loaded) => {
      if (!active) return;
      const effectiveTheme =
        savedTheme === 'dark' || savedTheme === 'light'
          ? savedTheme
          : loaded.settings.theme === 'dark'
            ? 'dark'
            : 'light';
      document.documentElement.classList.toggle('dark', effectiveTheme === 'dark');
      setSnapshot({
        ...loaded,
        settings: { ...loaded.settings, theme: effectiveTheme },
      });
      focusScanInput();
    });
    return () => {
      active = false;
    };
  }, [focusScanInput]);

  // Persist snapshot automatically whenever it changes
  const updateSnapshot = useCallback(
    (updater: (prev: PosDatabaseSnapshot) => PosDatabaseSnapshot) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        void saveLocalSnapshot(next);
        return next;
      });
    },
    [],
  );

  // Real cloud sync (push pending outbox + incremental pull) against apps/sync-api
  const handleSyncNow = useCallback(
    async (opts?: { silent?: boolean; forceFullPull?: boolean }) => {
      if (syncingRef.current) return;
      const current = snapshotRef.current;
      if (!current) return;

      syncingRef.current = true;
      setIsSyncing(true);
      try {
        const { nextSnapshot, result } = await runDesktopCloudSync(current, {
          forceFullPull: opts?.forceFullPull,
        });
        snapshotRef.current = nextSnapshot;
        setSnapshot(nextSnapshot);
        void saveLocalSnapshot(nextSnapshot);
        setLastSyncResult(result);

        if (!opts?.silent) {
          showToast(
            result.ok ? 'success' : 'error',
            result.ok
              ? result.message
              : `${result.message}${result.httpStatus ? ` (HTTP ${result.httpStatus})` : ''}`,
          );
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [showToast],
  );

  // Sync online/offline indicator + automatic background sync (reconnect, interval, mount)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOnline(window.navigator.onLine);
    const onOnline = () => {
      setIsOnline(true);
      void handleSyncNow({ silent: true });
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const interval = window.setInterval(() => {
      if (window.navigator.onLine && snapshotRef.current) {
        void handleSyncNow({ silent: true });
      }
    }, 60_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.clearInterval(interval);
    };
  }, [handleSyncNow]);

  // Automatic initial pull once snapshot loads (if online and API is configured)
  const didInitialSyncRef = useRef(false);
  useEffect(() => {
    if (!snapshot || didInitialSyncRef.current) return;
    didInitialSyncRef.current = true;
    if (typeof window !== 'undefined' && window.navigator.onLine && POS_ENV.syncApiUrl && POS_ENV.syncApiKey) {
      void handleSyncNow({ silent: true });
    }
  }, [snapshot, handleSyncNow]);

  // Automatic debounced background sync after local saves queue new outbox events
  const pendingOutboxCountForAutoSync = useMemo(
    () => (snapshot ? snapshot.outbox.filter((e) => e.status === 'pending' || e.status === 'failed').length : 0),
    [snapshot],
  );
  useEffect(() => {
    if (pendingOutboxCountForAutoSync === 0 || !isOnline || !POS_ENV.syncApiUrl || !POS_ENV.syncApiKey) {
      return;
    }
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    autoSyncTimerRef.current = setTimeout(() => {
      void handleSyncNow({ silent: true });
    }, 2500);
    return () => {
      if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    };
  }, [pendingOutboxCountForAutoSync, isOnline, handleSyncNow]);

  // Derived stock map & FEFO batch map
  const stockByProduct = useMemo(() => {
    const map = new Map<string, number>();
    if (!snapshot) return map;
    for (const p of snapshot.products) {
      map.set(p.id, calculateStockOnHand(snapshot.stockMovements, { productId: p.id }));
    }
    return map;
  }, [snapshot]);

  const { sellable: fefoBatchByProduct, expiredByProduct } = useMemo(() => {
    const sellable = new Map<string, ProductBatch>();
    const expiredByProduct = new Map<string, ProductBatch[]>();
    if (!snapshot) return { sellable, expiredByProduct };

    const grouped = new Map<string, ProductBatch[]>();
    for (const b of snapshot.batches) {
      const list = grouped.get(b.productId) ?? [];
      list.push(b);
      grouped.set(b.productId, list);
    }
    for (const [productId, list] of grouped.entries()) {
      const partitioned = partitionBatchesBySellability(list);
      const firstSellable = partitioned.sellable[0];
      if (firstSellable) sellable.set(productId, firstSellable);
      if (partitioned.expired.length > 0) {
        expiredByProduct.set(productId, partitioned.expired);
      }
    }
    return { sellable, expiredByProduct };
  }, [snapshot]);

  // Derived customer Khata balances
  const customerBalances = useMemo(() => {
    const map = new Map<string, number>();
    if (!snapshot) return map;
    for (const c of snapshot.customers) {
      map.set(c.id, calculateKhataBalancePaisa(snapshot.khataEntries, c.id));
    }
    return map;
  }, [snapshot]);

  // Alert banners (Low Stock <= 2, Expired / Expiring Soon <= 30d)
  const lowStockItems = useMemo<LowStockAlertItem[]>(() => {
    if (!snapshot) return [];
    const items: LowStockAlertItem[] = [];
    for (const p of snapshot.products) {
      const stock = stockByProduct.get(p.id) ?? 0;
      const reorderLevel = p.reorderLevel ?? DEFAULT_REORDER_LEVEL;
      const evalRes = evaluateStockLevel(stock, reorderLevel);
      if (evalRes.isLowStock) {
        items.push({ product: p, stock, reorderLevel });
      }
    }
    return items.sort((a, b) => a.stock - b.stock);
  }, [snapshot, stockByProduct]);

  const expiryItems = useMemo<ExpiryAlertItem[]>(() => {
    if (!snapshot) return [];
    const productNames = new Map(snapshot.products.map((p) => [p.id, p.name]));
    const items: ExpiryAlertItem[] = [];
    for (const b of snapshot.batches) {
      if (!b.expiryDate || b.quantityOnHand <= 0) continue;
      const cls = classifyBatchExpiry(b.expiryDate, { nearExpiryDays: 30 });
      if (cls.status === 'expired' || cls.status === 'near_expiry') {
        items.push({
          batch: b,
          productName: productNames.get(b.productId) ?? b.productId,
          status: cls.status,
          daysUntilExpiry: cls.daysUntilExpiry ?? 0,
        });
      }
    }
    return items.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
  }, [snapshot]);

  const pendingOutboxCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.outbox.filter((e) => e.status === 'pending').length;
  }, [snapshot]);

  // Filtered catalog grid
  const visibleProducts = useMemo(() => {
    if (!snapshot) return [];
    const q = scanInput.trim().toLowerCase();
    return snapshot.products.filter((p) => {
      if (!p.isActive) return false;
      if (activeCategory !== 'All' && p.category !== activeCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.pluCode && p.pluCode.toLowerCase().includes(q))
      );
    });
  }, [snapshot, activeCategory, scanInput]);

  const pendingSupplierReturnsCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.supplierReturnBucket.filter((e) => e.status === 'pending_return').length;
  }, [snapshot]);

  // Add product to cart (blocks expired-only batches unless owner PIN override is entered)
  const addProductToCart = useCallback(
    (product: Product, packNoteOverride?: string) => {
      const fefoBatch = fefoBatchByProduct.get(product.id) ?? null;
      const expiredBatches = expiredByProduct.get(product.id) ?? [];

      // If no sellable batch remains and expired batches exist, block checkout without owner PIN
      if (!fefoBatch && expiredBatches.length > 0 && !isReturnMode) {
        const expBatch = expiredBatches[0]!;
        const entered =
          typeof window !== 'undefined'
            ? window.prompt(
                `BLOCKED: "${product.name}" only has expired batch ${expBatch.batchNumber} (Exp: ${expBatch.expiryDate ?? 'N/A'}).\nEnter Owner Override PIN to allow checkout:`,
              )
            : null;
        if (entered !== POS_ENV.ownerOverridePin) {
          if (snapshot?.settings.soundEnabled) playTone('error');
          showToast(
            'error',
            `Blocked expired batch ${expBatch.batchNumber}. Check Supplier Returns bucket.`,
          );
          return;
        }
        showToast('info', `Owner PIN override applied for batch ${expBatch.batchNumber}.`);
      }

      setCart((prev) => {
        const idx = prev.findIndex(
          (l) => l.productId === product.id && !packNoteOverride,
        );
        if (idx >= 0) {
          const updated = [...prev];
          const existing = updated[idx]!;
          updated[idx] = {
            ...existing,
            quantity: Number((existing.quantity + 1).toFixed(3)),
          };
          return updated;
        }
        return [
          ...prev,
          {
            lineId: createId('line'),
            productId: product.id,
            name: product.name,
            code: product.barcode ?? product.pluCode ?? null,
            unit: product.unit,
            isLooseItem: product.isLooseItem,
            quantity: 1,
            unitPricePaisa: product.unitPricePaisa,
            discountMode: 'fixed',
            discountValue: 0,
            packNote: packNoteOverride ?? '',
            batchId: fefoBatch?.id ?? null,
            batchNumber: fefoBatch?.batchNumber ?? null,
            expiryDate: fefoBatch?.expiryDate ?? null,
          },
        ];
      });

      if (snapshot?.settings.soundEnabled) playTone('scan');
      const remaining = stockByProduct.get(product.id) ?? 0;
      showToast(
        'success',
        `Added ${product.name} (${formatPkr(product.unitPricePaisa)}) · Stock: ${remaining} ${product.unit}`,
      );
    },
    [
      fefoBatchByProduct,
      expiredByProduct,
      isReturnMode,
      snapshot?.settings.soundEnabled,
      stockByProduct,
      showToast,
    ],
  );

  // Speedex SP 8600 Enter handler: exact barcode -> exact PLU -> single name match
  const handleScanSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!snapshot) return;
      const query = scanInput.trim();
      if (!query) return;

      const byBarcode = snapshot.products.find(
        (p) => p.barcode && p.barcode === query,
      );
      if (byBarcode) {
        if (rapidIntakeMode) {
          setRapidIntakeProduct(byBarcode);
        } else {
          addProductToCart(byBarcode);
        }
        setScanInput('');
        focusScanInput();
        return;
      }

      const pluCheck = validatePluCode(query);
      if (pluCheck.valid && pluCheck.normalized) {
        const byPlu = snapshot.products.find(
          (p) => p.pluCode && p.pluCode === pluCheck.normalized,
        );
        if (byPlu) {
          if (rapidIntakeMode) {
            setRapidIntakeProduct(byPlu);
          } else {
            addProductToCart(byPlu);
          }
          setScanInput('');
          focusScanInput();
          return;
        }
      }

      if (visibleProducts.length === 1 && visibleProducts[0]) {
        if (rapidIntakeMode) {
          setRapidIntakeProduct(visibleProducts[0]);
        } else {
          addProductToCart(visibleProducts[0]);
        }
        setScanInput('');
        focusScanInput();
        return;
      }

      // Unknown barcode (e.g. Valo) -> open Scan-to-Add modal pre-filled with scanned code
      if (snapshot.settings.soundEnabled) playTone('hold');
      setPendingScanBarcode(query);
      setScanInput('');
      showToast('info', `New barcode "${query}" — opening Add Product From Scan.`);
    },
    [
      snapshot,
      scanInput,
      rapidIntakeMode,
      visibleProducts,
      addProductToCart,
      focusScanInput,
      showToast,
    ],
  );

  // Cart totals (integer paisa math)
  const totals = useMemo(() => {
    let grossSubtotal = 0;
    let itemDiscountTotal = 0;

    for (const line of cart) {
      const gross = Math.round(line.unitPricePaisa * line.quantity);
      const disc = computeDiscountPaisa(gross, line.discountMode, line.discountValue);
      grossSubtotal += gross;
      itemDiscountTotal += disc;
    }

    const afterItemDisc = Math.max(0, grossSubtotal - itemDiscountTotal);
    const rawBillDisc =
      billDiscountMode === 'percent'
        ? Number(billDiscountInput || 0)
        : pkrToPaisa(billDiscountInput || '0');
    const billDiscountPaisa = computeDiscountPaisa(
      afterItemDisc,
      billDiscountMode,
      rawBillDisc,
    );
    const rawTotalPaisa = Math.max(0, afterItemDisc - billDiscountPaisa);
    const activeRoundingMode: BillingRoundingMode = isReturnMode
      ? 'off'
      : (snapshot?.settings.roundingMode ?? 'off');
    const rounding = applyBillingRoundingPaisa(rawTotalPaisa, activeRoundingMode);
    const totalPaisa = rounding.roundedTotalPaisa;

    let paidCashPaisa = totalPaisa;
    let khataAmountPaisa = 0;

    if (paymentMode === 'khata') {
      paidCashPaisa = 0;
      khataAmountPaisa = totalPaisa;
    } else if (paymentMode === 'split') {
      const enteredCash = pkrToPaisa(splitCashInput || '0');
      paidCashPaisa = Math.min(totalPaisa, enteredCash);
      khataAmountPaisa = Math.max(0, totalPaisa - paidCashPaisa);
    }

    return {
      grossSubtotal,
      itemDiscountTotal,
      billDiscountPaisa,
      rawTotalPaisa,
      roundingAdjustmentPaisa: rounding.roundingAdjustmentPaisa,
      roundingMode: rounding.mode,
      totalPaisa,
      paidCashPaisa,
      khataAmountPaisa,
    };
  }, [
    cart,
    billDiscountMode,
    billDiscountInput,
    paymentMode,
    splitCashInput,
    isReturnMode,
    snapshot?.settings.roundingMode,
  ]);

  const selectedCustomer = useMemo(
    () => snapshot?.customers.find((c) => c.id === selectedCustomerId) ?? null,
    [snapshot, selectedCustomerId],
  );

  const selectedCustomerBalance = selectedCustomer
    ? (customerBalances.get(selectedCustomer.id) ?? 0)
    : 0;

  const projectedNewBalance = selectedCustomer
    ? isReturnMode
      ? selectedCustomerBalance - totals.khataAmountPaisa
      : selectedCustomerBalance + totals.khataAmountPaisa
    : 0;

  // Hold / Park current bill (F2)
  const handleHoldBill = useCallback(() => {
    if (cart.length === 0) {
      showToast('info', 'Cart is empty — nothing to hold.');
      return;
    }
    const rawBillDisc =
      billDiscountMode === 'percent'
        ? Number(billDiscountInput || 0)
        : pkrToPaisa(billDiscountInput || '0');
    const bill: HeldBill = {
      id: createId('hold'),
      label: selectedCustomer
        ? `Bill — ${selectedCustomer.name}`
        : `Parked Bill #${(snapshot?.heldBills.length ?? 0) + 1}`,
      customerId: selectedCustomerId || null,
      isReturnMode,
      billDiscountMode,
      billDiscountValue: rawBillDisc,
      lines: cart,
      createdAt: new Date().toISOString(),
    };
    updateSnapshot((prev) => ({
      ...prev,
      heldBills: [...prev.heldBills, bill],
    }));
    setCart([]);
    setIsReturnMode(false);
    setBillDiscountInput('');
    setSplitCashInput('');
    setCashTenderedInput('');
    setSaleNote('');
    if (snapshot?.settings.soundEnabled) playTone('hold');
    showToast('info', `Parked "${bill.label}" (F2).`);
    focusScanInput();
  }, [
    cart,
    billDiscountMode,
    billDiscountInput,
    selectedCustomer,
    selectedCustomerId,
    isReturnMode,
    snapshot,
    updateSnapshot,
    showToast,
    focusScanInput,
  ]);

  // Complete sale / return / Khata debit
  const handleCompleteSale = useCallback(() => {
    if (!snapshot || cart.length === 0) return;

    if (totals.khataAmountPaisa > 0 && !selectedCustomer) {
      if (snapshot.settings.soundEnabled) playTone('error');
      showToast('error', 'Select a Khata customer before billing Udhar / Split.');
      customerSelectRef.current?.focus();
      return;
    }

    const now = new Date().toISOString();
    const saleId = createId('sale');
    const saleClientUuid = createClientUuid();
    const invoiceNumber = createInvoiceNumber(snapshot.sales.length + 1, isReturnMode);

    const roundingAuditNote =
      totals.roundingAdjustmentPaisa > 0
        ? `Raw: ${formatPkr(totals.rawTotalPaisa)}, Rounding (${totals.roundingMode}): +${formatPkr(totals.roundingAdjustmentPaisa)}`
        : '';
    const combinedSaleNote = [saleNote.trim(), roundingAuditNote].filter(Boolean).join(' | ');

    const newSale: Sale = {
      id: saleId,
      clientUuid: saleClientUuid,
      receiptNumber: invoiceNumber,
      customerId: selectedCustomer?.id ?? null,
      paymentMethod: paymentMode,
      subtotalPaisa: totals.grossSubtotal,
      discountPaisa: totals.itemDiscountTotal + totals.billDiscountPaisa,
      taxPaisa: 0,
      totalPaisa: totals.totalPaisa,
      paidPaisa: totals.paidCashPaisa,
      khataAmountPaisa: totals.khataAmountPaisa,
      status: isReturnMode ? 'refunded' : 'completed',
      notes: combinedSaleNote || undefined,
      createdAt: now,
      updatedAt: now,
      deviceId: snapshot.settings.deviceId,
    };

    const newSaleItems: SaleItem[] = [];
    const newMovements: StockMovement[] = [];
    const newOutbox: OutboxEvent[] = [
      {
        id: createId('obx'),
        clientUuid: saleClientUuid,
        entityType: 'sale',
        entityId: saleId,
        operation: 'append',
        payload: newSale,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      },
    ];

    const updatedBatches = [...snapshot.batches];
    const receiptItems: PrintableReceipt['items'] = [];

    for (const line of cart) {
      const gross = Math.round(line.unitPricePaisa * line.quantity);
      const disc = computeDiscountPaisa(gross, line.discountMode, line.discountValue);
      const lineTotal = gross - disc;

      newSaleItems.push({
        id: createId('si'),
        saleId,
        productId: line.productId,
        batchId: line.batchId,
        productNameSnapshot: line.name,
        barcodeOrPluSnapshot: line.code,
        quantity: line.quantity,
        unit: line.unit,
        unitPricePaisa: line.unitPricePaisa,
        discountPaisa: disc,
        lineTotalPaisa: lineTotal,
        createdAt: now,
      });

      const deltaQty = isReturnMode ? line.quantity : -line.quantity;
      const smUuid = createClientUuid();
      const movement: StockMovement = {
        id: createId('sm'),
        clientUuid: smUuid,
        productId: line.productId,
        batchId: line.batchId,
        deltaQuantity: deltaQty,
        reason: isReturnMode ? 'return' : 'sale',
        referenceType: 'sale',
        referenceId: saleId,
        note: line.packNote || undefined,
        occurredAt: now,
        createdAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      newMovements.push(movement);
      newOutbox.push({
        id: createId('obx'),
        clientUuid: smUuid,
        entityType: 'stock_movement',
        entityId: movement.id,
        operation: 'delta',
        payload: movement,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      });

      if (line.batchId) {
        const bIdx = updatedBatches.findIndex((b) => b.id === line.batchId);
        if (bIdx >= 0) {
          const target = updatedBatches[bIdx]!;
          updatedBatches[bIdx] = {
            ...target,
            quantityOnHand: Math.max(0, Number((target.quantityOnHand + deltaQty).toFixed(3))),
            updatedAt: now,
          };
        }
      }

      const batchNote = line.batchNumber
        ? `Batch ${line.batchNumber}${line.expiryDate ? ` (Exp: ${line.expiryDate})` : ''}`
        : null;

      receiptItems.push({
        name: line.name,
        code: line.code,
        quantity: line.quantity,
        unit: line.unit,
        unitPricePaisa: line.unitPricePaisa,
        discountPaisa: disc,
        lineTotalPaisa: lineTotal,
        packNote: line.packNote,
        batchNote,
      });
    }

    const newKhataEntries: KhataLedgerEntry[] = [];
    let prevBal: number | null = null;
    let deltaBal: number | null = null;
    let nextBal: number | null = null;

    if (selectedCustomer && totals.khataAmountPaisa > 0) {
      prevBal = selectedCustomerBalance;
      deltaBal = isReturnMode ? -totals.khataAmountPaisa : totals.khataAmountPaisa;
      nextBal = prevBal + deltaBal;

      const keUuid = createClientUuid();
      const entry: KhataLedgerEntry = {
        id: createId('ke'),
        clientUuid: keUuid,
        customerId: selectedCustomer.id,
        entryType: isReturnMode ? 'credit' : 'debit',
        amountPaisa: totals.khataAmountPaisa,
        saleId,
        referenceNote: isReturnMode
          ? `Credit Note ${invoiceNumber}`
          : roundingAuditNote
            ? `POS Sale ${invoiceNumber} (${roundingAuditNote})`
            : `POS Sale ${invoiceNumber}`,
        occurredAt: now,
        createdAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      newKhataEntries.push(entry);
      newOutbox.push({
        id: createId('obx'),
        clientUuid: keUuid,
        entityType: 'khata_ledger_entry',
        entityId: entry.id,
        operation: 'append',
        payload: entry,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      });
    }

    updateSnapshot((prev) => ({
      ...prev,
      batches: updatedBatches,
      sales: [...prev.sales, newSale],
      saleItems: [...prev.saleItems, ...newSaleItems],
      stockMovements: [...prev.stockMovements, ...newMovements],
      khataEntries: [...prev.khataEntries, ...newKhataEntries],
      outbox: [...prev.outbox, ...newOutbox],
    }));

    const receipt: PrintableReceipt = {
      storeName: snapshot.settings.storeName,
      storeAddress: snapshot.settings.storeAddress,
      storePhone: snapshot.settings.storePhone,
      receiptWidth: snapshot.settings.receiptWidth,
      invoiceNumber,
      createdAt: now,
      deviceId: snapshot.settings.deviceId,
      isReturn: isReturnMode,
      paymentMethod: paymentMode,
      customerName: selectedCustomer?.name ?? null,
      customerPhone: selectedCustomer?.phone ?? null,
      previousKhataBalancePaisa: prevBal,
      khataDeltaPaisa: deltaBal,
      newKhataBalancePaisa: nextBal,
      items: receiptItems,
      subtotalPaisa: totals.grossSubtotal,
      itemDiscountTotalPaisa: totals.itemDiscountTotal,
      billDiscountPaisa: totals.billDiscountPaisa,
      rawTotalPaisa: totals.rawTotalPaisa,
      roundingAdjustmentPaisa: totals.roundingAdjustmentPaisa,
      roundingMode: totals.roundingMode,
      totalPaisa: totals.totalPaisa,
      paidCashPaisa: totals.paidCashPaisa,
      khataAmountPaisa: totals.khataAmountPaisa,
      notes: saleNote.trim(),
    };

    setLastReceipt(receipt);
    setActiveReceipt(receipt);
    setCart([]);
    setIsReturnMode(false);
    setBillDiscountInput('');
    setSplitCashInput('');
    setCashTenderedInput('');
    setSaleNote('');
    if (snapshot.settings.soundEnabled) playTone('checkout');
    showToast(
      'success',
      `${isReturnMode ? 'Credit Note' : 'Invoice'} ${invoiceNumber} saved locally & queued to outbox.`,
    );
  }, [
    snapshot,
    cart,
    totals,
    selectedCustomer,
    selectedCustomerBalance,
    isReturnMode,
    paymentMode,
    saleNote,
    updateSnapshot,
    showToast,
  ]);

  // Global keyboard shortcuts tuned for fast retail billing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        handleHoldBill();
      } else if (e.key === 'F4') {
        e.preventDefault();
        setPaymentMode('khata');
        showToast('info', 'Khata / Udhar mode active (F4). Select customer.');
        setTimeout(() => customerSelectRef.current?.focus(), 20);
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (lastReceipt) {
          setActiveReceipt(lastReceipt);
        } else {
          showToast('info', 'No completed receipt yet to print.');
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleCompleteSale();
      } else if (e.key === 'F1') {
        e.preventDefault();
        focusScanInput();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHoldBill, handleCompleteSale, lastReceipt, focusScanInput, showToast]);

  // Theme & settings toggles (persisted in localStorage + IndexedDB)
  const toggleTheme = () => {
    if (!snapshot) return;
    const nextTheme = snapshot.settings.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('abbasi_pos_theme', nextTheme);
    }
    updateSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, theme: nextTheme },
    }));
  };

  const setReceiptWidth = (width: ReceiptWidth) => {
    updateSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, receiptWidth: width },
    }));
    setActiveReceipt((prev) => (prev ? { ...prev, receiptWidth: width } : prev));
    setLastReceipt((prev) => (prev ? { ...prev, receiptWidth: width } : prev));
  };

  const toggleSound = () => {
    updateSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, soundEnabled: !prev.settings.soundEnabled },
    }));
  };

  const handleBackup = () => {
    if (!snapshot) return;
    const filename = downloadBackupJson(snapshot);
    showToast('success', `Backup exported: ${filename}`);
  };

  const handleQuickRestock = (productId: string, qty: number) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    const smUuid = createClientUuid();
    const movement: StockMovement = {
      id: createId('sm'),
      clientUuid: smUuid,
      productId,
      deltaQuantity: qty,
      reason: 'purchase',
      note: 'Quick restock from low-stock banner',
      occurredAt: now,
      createdAt: now,
      deviceId: snapshot.settings.deviceId,
    };
    updateSnapshot((prev) => ({
      ...prev,
      stockMovements: [...prev.stockMovements, movement],
      outbox: [
        ...prev.outbox,
        {
          id: createId('obx'),
          clientUuid: smUuid,
          entityType: 'stock_movement',
          entityId: movement.id,
          operation: 'delta',
          payload: movement,
          deviceId: prev.settings.deviceId,
          status: 'pending',
          attempts: 0,
          occurredAt: now,
          createdAt: now,
        },
      ],
    }));
    showToast('success', `Added +${qty} stock delta.`);
  };

  const handleMarkSupplierReturned = (entryId: string) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    let updatedEntry: SupplierReturnBucketEntry | null = null;

    const nextBucket = snapshot.supplierReturnBucket.map((entry) => {
      if (entry.id !== entryId) return entry;
      updatedEntry = {
        ...entry,
        status: 'returned_to_supplier',
        resolvedBy: 'owner',
        resolvedAt: now,
        updatedAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      return updatedEntry;
    });

    if (!updatedEntry) return;
    const committed: SupplierReturnBucketEntry = updatedEntry;

    updateSnapshot((prev) => ({
      ...prev,
      supplierReturnBucket: nextBucket,
      outbox: [
        ...prev.outbox,
        {
          id: createId('obx'),
          clientUuid: createClientUuid(),
          entityType: 'supplier_return',
          entityId: committed.id,
          operation: 'update',
          payload: committed,
          deviceId: prev.settings.deviceId,
          status: 'pending',
          attempts: 0,
          occurredAt: now,
          createdAt: now,
        },
      ],
    }));
    showToast(
      'success',
      `Batch ${committed.batchNumber} marked Returned to Supplier.`,
    );
  };

  const handleQuickAddProduct = (data: QuickAddProductPayload) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    const productId = createId('prod');
    const prodClientUuid = createClientUuid();
    const newProduct: Product = {
      id: productId,
      name: data.name,
      barcode: data.barcode,
      category: data.category,
      unit: data.unit,
      isLooseItem: data.unit === 'kg' || data.unit === 'g',
      unitPricePaisa: data.unitPricePaisa,
      costPricePaisa: data.costPricePaisa,
      reorderLevel: data.reorderLevel,
      trackExpiry: Boolean(data.expiryDate),
      isActive: true,
      metadataUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
      deviceId: snapshot.settings.deviceId,
    };

    const newOutbox: OutboxEvent[] = [
      {
        id: createId('obx'),
        clientUuid: prodClientUuid,
        entityType: 'product',
        entityId: productId,
        operation: 'create',
        payload: newProduct,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      },
    ];

    const newBatches: ProductBatch[] = [];
    const newMovements: StockMovement[] = [];
    let createdBatch: ProductBatch | null = null;

    if (data.openingQty > 0 && (data.expiryDate || data.batchNumber)) {
      createdBatch = {
        id: createId('batch'),
        productId,
        batchNumber: data.batchNumber,
        expiryDate: data.expiryDate,
        quantityOnHand: data.openingQty,
        unitCostPaisa: data.costPricePaisa,
        receivedAt: now,
        metadataUpdatedAt: now,
        createdAt: now,
        updatedAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      newBatches.push(createdBatch);
      newOutbox.push({
        id: createId('obx'),
        clientUuid: createClientUuid(),
        entityType: 'product_batch',
        entityId: createdBatch.id,
        operation: 'create',
        payload: createdBatch,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      });
    }

    if (data.openingQty > 0) {
      const smUuid = createClientUuid();
      const movement: StockMovement = {
        id: createId('sm'),
        clientUuid: smUuid,
        productId,
        batchId: createdBatch?.id ?? null,
        deltaQuantity: data.openingQty,
        reason: 'opening_stock',
        note: `Scan-to-add opening stock (${data.barcode})`,
        occurredAt: now,
        createdAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      newMovements.push(movement);
      newOutbox.push({
        id: createId('obx'),
        clientUuid: smUuid,
        entityType: 'stock_movement',
        entityId: movement.id,
        operation: 'delta',
        payload: movement,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      });
    }

    updateSnapshot((prev) => ({
      ...prev,
      products: [newProduct, ...prev.products],
      batches: [...prev.batches, ...newBatches],
      stockMovements: [...prev.stockMovements, ...newMovements],
      outbox: [...prev.outbox, ...newOutbox],
    }));

    setPendingScanBarcode(null);
    if (!rapidIntakeMode) {
      setCart((prev) => [
        ...prev,
        {
          lineId: createId('line'),
          productId,
          name: newProduct.name,
          code: data.barcode,
          unit: newProduct.unit,
          isLooseItem: newProduct.isLooseItem,
          quantity: 1,
          unitPricePaisa: newProduct.unitPricePaisa,
          discountMode: 'fixed',
          discountValue: 0,
          packNote: '',
          batchId: createdBatch?.id ?? null,
          batchNumber: createdBatch?.batchNumber ?? null,
          expiryDate: createdBatch?.expiryDate ?? null,
        },
      ]);
    }
    if (snapshot.settings.soundEnabled) playTone('scan');
    showToast('success', `Saved "${newProduct.name}" (${data.barcode}) & queued to outbox.`);
    focusScanInput();
  };

  const handleRapidStockIntake = (data: RapidStockIntakePayload) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    const newOutbox: OutboxEvent[] = [];
    const newBatches: ProductBatch[] = [];
    let batchId: string | null = null;

    if (data.batchNumber || data.expiryDate) {
      const batch: ProductBatch = {
        id: createId('batch'),
        productId: data.productId,
        batchNumber: data.batchNumber || `IN-${now.slice(2, 10).replace(/-/g, '')}`,
        expiryDate: data.expiryDate,
        quantityOnHand: data.deltaQty,
        unitCostPaisa: data.unitCostPaisa,
        receivedAt: now,
        metadataUpdatedAt: now,
        createdAt: now,
        updatedAt: now,
        deviceId: snapshot.settings.deviceId,
      };
      batchId = batch.id;
      newBatches.push(batch);
      newOutbox.push({
        id: createId('obx'),
        clientUuid: createClientUuid(),
        entityType: 'product_batch',
        entityId: batch.id,
        operation: 'create',
        payload: batch,
        deviceId: snapshot.settings.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: now,
        createdAt: now,
      });
    }

    const smUuid = createClientUuid();
    const movement: StockMovement = {
      id: createId('sm'),
      clientUuid: smUuid,
      productId: data.productId,
      batchId,
      deltaQuantity: data.deltaQty,
      reason: 'purchase',
      note: `Rapid intake${data.batchNumber ? ` (${data.batchNumber})` : ''}`,
      occurredAt: now,
      createdAt: now,
      deviceId: snapshot.settings.deviceId,
    };
    newOutbox.push({
      id: createId('obx'),
      clientUuid: smUuid,
      entityType: 'stock_movement',
      entityId: movement.id,
      operation: 'delta',
      payload: movement,
      deviceId: snapshot.settings.deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: now,
      createdAt: now,
    });

    updateSnapshot((prev) => ({
      ...prev,
      batches: [...prev.batches, ...newBatches],
      stockMovements: [...prev.stockMovements, movement],
      outbox: [...prev.outbox, ...newOutbox],
    }));

    setRapidIntakeProduct(null);
    if (snapshot.settings.soundEnabled) playTone('scan');
    showToast('success', `Added +${data.deltaQty} stock delta & queued to outbox.`);
    focusScanInput();
  };

  const handleAddCustomer = (data: {
    name: string;
    phone: string;
    address: string;
    creditLimitPaisa: number;
  }) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    const customer: Customer = {
      id: createId('cust'),
      name: data.name,
      phone: data.phone || null,
      address: data.address || null,
      creditLimitPaisa: data.creditLimitPaisa,
      isActive: true,
      metadataUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
      deviceId: snapshot.settings.deviceId,
    };
    updateSnapshot((prev) => ({
      ...prev,
      customers: [...prev.customers, customer],
      outbox: [
        ...prev.outbox,
        {
          id: createId('obx'),
          clientUuid: createClientUuid(),
          entityType: 'customer',
          entityId: customer.id,
          operation: 'create',
          payload: customer,
          deviceId: prev.settings.deviceId,
          status: 'pending',
          attempts: 0,
          occurredAt: now,
          createdAt: now,
        },
      ],
    }));
    setSelectedCustomerId(customer.id);
    setShowCustomerModal(false);
    showToast('success', `Customer "${customer.name}" added.`);
  };

  if (!snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 dark:bg-slate-950">
        <div className="rounded-2xl border-2 border-slate-300 bg-white px-8 py-6 text-center shadow-card dark:border-slate-700 dark:bg-slate-900">
          <p className="text-lg font-extrabold text-slate-900 dark:text-white">
            Loading Abbasi POS…
          </p>
          <p className="mt-1 text-xs text-slate-500">Opening local IndexedDB store</p>
        </div>
      </div>
    );
  }

  return (
    <div className="no-print flex min-h-screen flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-card dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-lg font-black text-white shadow-sm">
              A
            </div>
            <div>
              <h1 className="text-base font-extrabold leading-tight tracking-tight text-slate-900 dark:text-white">
                Abbasi Karyana &amp; General Store
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
                    isOnline
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}
                >
                  {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                  {pendingOutboxCount === 0 && isOnline
                    ? 'Synced'
                    : pendingOutboxCount > 0
                      ? `Queued (${pendingOutboxCount})`
                      : 'Offline Safe'}
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {snapshot.settings.deviceId}
                </span>
                {POS_ENV.syncApiUrl ? (
                  <span className="hidden text-teal-700 md:inline dark:text-teal-400">
                    {POS_ENV.syncApiUrl}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Receipt width pill */}
            <div className="hidden items-center rounded-xl border-2 border-slate-200 bg-slate-100 p-0.5 sm:flex dark:border-slate-700 dark:bg-slate-800">
              {(['58mm', '80mm'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setReceiptWidth(w)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    snapshot.settings.receiptWidth === w
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>

            {/* Ceiling Rounding selector (default OFF) */}
            <select
              value={snapshot.settings.roundingMode}
              onChange={(e) => {
                const mode = e.target.value as BillingRoundingMode;
                updateSnapshot((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, roundingMode: mode },
                }));
                showToast('info', `Billing rounding set to: ${mode}`);
              }}
              aria-label="Billing rounding mode"
              title="Configurable ceiling rounding on net bill total"
              className="rounded-xl border-2 border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="off">Round: OFF</option>
              <option value="ceil_10">Round: Ceil 10</option>
              <option value="next_10_strict">Round: Strict +10</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setRapidIntakeMode((v) => !v);
                focusScanInput();
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-xs font-bold transition ${
                rapidIntakeMode
                  ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
              }`}
              title="Toggle Rapid Stock Intake mode for initial store setup"
            >
              <PackagePlus className="h-3.5 w-3.5" />
              {rapidIntakeMode ? 'Intake: ON' : 'Rapid Intake'}
            </button>

            <button
              type="button"
              onClick={() => setAlertsModalMode('supplier_returns')}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-purple-300 bg-purple-50 px-3 py-2 text-xs font-bold text-purple-900 hover:bg-purple-100 dark:border-purple-700 dark:bg-purple-950/60 dark:text-purple-200"
              title="Open Supplier Returns / Expired Bucket"
            >
              <PackageX className="h-3.5 w-3.5" />
              Returns ({pendingSupplierReturnsCount})
            </button>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void handleSyncNow()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200 dark:hover:bg-emerald-900/60"
              title="Push pending outbox and pull latest cloud data from Neon PostgreSQL"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing…' : 'Sync Now'}
            </button>

            <button
              type="button"
              onClick={() => setShowOutboxModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              title="Inspect outbox queue and last sync error details"
            >
              Outbox: {pendingOutboxCount}
            </button>

            <button
              type="button"
              onClick={() => setShowHeldModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <PauseCircle className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              Held ({snapshot.heldBills.length})
            </button>

            <button
              type="button"
              onClick={handleBackup}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              title="Export local JSON backup"
            >
              <DatabaseBackup className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Backup JSON
            </button>

            <button
              type="button"
              onClick={toggleSound}
              className="rounded-xl border-2 border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title={snapshot.settings.soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
            >
              {snapshot.settings.soundEnabled ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4 opacity-50" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:border-slate-600 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
              aria-label="Toggle Light/Dark Mode"
            >
              {snapshot.settings.theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4" /> Light
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4" /> Dark
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Dashboard Alert Banners */}
      {(lowStockItems.length > 0 || expiryItems.length > 0) && (
        <div className="mx-auto grid w-full max-w-[1600px] grid-cols-1 gap-2.5 px-4 pt-3 sm:grid-cols-2">
          {lowStockItems.length > 0 && (
            <button
              type="button"
              onClick={() => setAlertsModalMode('low_stock')}
              className="flex items-center justify-between rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-2.5 text-left shadow-card transition hover:bg-amber-100 dark:border-amber-600/80 dark:bg-amber-950/50 dark:hover:bg-amber-950/80"
            >
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="text-sm font-extrabold text-amber-950 dark:text-amber-100">
                    Low Stock Alert (Kam Maal): {lowStockItems.length} items ≤ 2
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    {lowStockItems
                      .slice(0, 3)
                      .map((i) => i.product.name)
                      .join(', ')}
                    {lowStockItems.length > 3 ? '…' : ''}
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-black uppercase text-slate-950">
                View
              </span>
            </button>
          )}

          {expiryItems.length > 0 && (
            <button
              type="button"
              onClick={() => setAlertsModalMode('expiry')}
              className="flex items-center justify-between rounded-xl border-2 border-rose-400 bg-rose-50 px-4 py-2.5 text-left shadow-card transition hover:bg-rose-100 dark:border-rose-600/80 dark:bg-rose-950/50 dark:hover:bg-rose-950/80"
            >
              <div className="flex items-center gap-2.5">
                <CalendarClock className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                <div>
                  <p className="text-sm font-extrabold text-rose-950 dark:text-rose-100">
                    Expiry Alert (FEFO):{' '}
                    {expiryItems.filter((i) => i.status === 'expired').length} expired ·{' '}
                    {expiryItems.filter((i) => i.status === 'near_expiry').length} expiring soon
                  </p>
                  <p className="text-xs text-rose-800 dark:text-rose-300">
                    {expiryItems
                      .slice(0, 2)
                      .map((i) => `${i.productName} (${i.batch.batchNumber})`)
                      .join(', ')}
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-black uppercase text-white">
                Inspect
              </span>
            </button>
          )}
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2">
          <div
            className={`flex items-center gap-2 rounded-2xl border-2 px-5 py-3 text-sm font-bold shadow-2xl ${
              toast.kind === 'success'
                ? 'border-emerald-400 bg-emerald-600 text-white'
                : toast.kind === 'error'
                  ? 'border-rose-300 bg-rose-600 text-white'
                  : 'border-slate-600 bg-slate-900 text-white dark:border-slate-300 dark:bg-white dark:text-slate-950'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {toast.message}
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* Left: Scanner, Categories & Product Tiles */}
        <section className="flex flex-col gap-3 lg:col-span-7 xl:col-span-8">
          {/* Speedex SP 8600 Barcode / PLU Scan Box */}
          <form
            onSubmit={handleScanSubmit}
            className="rounded-2xl border-2 border-emerald-500/70 bg-white p-3 shadow-card dark:border-emerald-500/60 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                <Barcode className="h-6 w-6" />
              </div>
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  ref={scanRef}
                  type="text"
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder="Scan barcode (Speedex SP 8600), enter numeric PLU (101, 201…), or search item name…"
                  className="h-12 w-full rounded-xl border-2 border-slate-200 bg-slate-50 pl-9 pr-20 text-base font-bold text-slate-950 placeholder:font-medium placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
                />
                {scanInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanInput('');
                      focusScanInput();
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="h-12 shrink-0 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white shadow-sm hover:bg-emerald-700"
              >
                Add (↵)
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span><kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono dark:border-slate-700">F1</kbd> Scan</span>
              <span><kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono dark:border-slate-700">F2</kbd> Hold Bill</span>
              <span><kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono dark:border-slate-700">F4</kbd> Khata Sale</span>
              <span><kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono dark:border-slate-700">F8</kbd> Print PTP 90</span>
              <span><kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono dark:border-slate-700">F9</kbd> Complete</span>
            </div>
          </form>

          {/* Category Tiles */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {CATEGORY_TILES.map((cat) => {
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className={`rounded-2xl border-2 px-3 py-3 text-left transition shadow-card ${
                    active
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-white text-slate-900 hover:border-emerald-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-emerald-500'
                  }`}
                >
                  <p className="text-sm font-black leading-tight">{cat.label}</p>
                  <p
                    className={`mt-0.5 text-[11px] font-semibold ${
                      active ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {cat.hint}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Product Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
            {visibleProducts.map((product) => {
              const stock = stockByProduct.get(product.id) ?? 0;
              const stockEval = evaluateStockLevel(stock, product.reorderLevel);
              const fefoBatch = fefoBatchByProduct.get(product.id);
              const expiry = fefoBatch?.expiryDate
                ? classifyBatchExpiry(fefoBatch.expiryDate, { nearExpiryDays: 30 })
                : null;

              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addProductToCart(product)}
                  className="group flex flex-col justify-between rounded-2xl border-2 border-slate-200 bg-white p-3.5 text-left shadow-card transition hover:-translate-y-0.5 hover:border-emerald-500 hover:shadow-card-lg active:translate-y-0 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-500"
                >
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-1">
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase ${
                          product.pluCode
                            ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {product.pluCode ? `PLU ${product.pluCode}` : product.barcode?.slice(-6) ?? 'ITEM'}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                          stockEval.isOutOfStock
                            ? 'bg-rose-600 text-white'
                            : stockEval.isLowStock
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}
                      >
                        {stock} {product.unit}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-sm font-extrabold leading-snug text-slate-950 dark:text-white">
                      {product.name}
                    </p>
                  </div>

                  <div className="mt-3 flex items-end justify-between gap-1">
                    <div>
                      <p className="text-base font-black text-emerald-700 dark:text-emerald-400">
                        {formatPkr(product.unitPricePaisa)}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-400">
                        per {product.unit}
                      </p>
                    </div>
                    {expiry && (expiry.isExpired || expiry.isNearExpiry) && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-black ${
                          expiry.isExpired
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-500 text-slate-950'
                        }`}
                      >
                        {expiry.isExpired ? 'EXP' : `${expiry.daysUntilExpiry}d`}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {visibleProducts.length === 0 && (
            <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white py-12 text-center dark:border-slate-700 dark:bg-slate-900">
              <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
                No matching products found.
              </p>
            </div>
          )}
        </section>

        {/* Right: Active Cart, Discounts, Khata & Checkout */}
        <aside className="flex flex-col rounded-2xl border-2 border-slate-300 bg-white shadow-card-lg lg:col-span-5 xl:col-span-4 dark:border-slate-700 dark:bg-slate-900">
          {/* Cart Header */}
          <div className="flex items-center justify-between border-b-2 border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-black text-slate-950 dark:text-white">
                {isReturnMode ? 'Return / Credit Note' : 'Active Bill'} ({cart.length})
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsReturnMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border-2 px-2.5 py-1 text-xs font-extrabold transition ${
                  isReturnMode
                    ? 'border-rose-600 bg-rose-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Wapsi
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                  title="Clear cart"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Cart Items List */}
          <div className="max-h-[380px] flex-1 space-y-2.5 overflow-y-auto p-3">
            {cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Barcode className="mb-2 h-10 w-10 text-slate-300 dark:text-slate-700" />
                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                  Scan barcode or tap an item
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Loose items support decimal kg (e.g. 0.5, 2, 5)
                </p>
              </div>
            ) : (
              cart.map((line) => {
                const gross = Math.round(line.unitPricePaisa * line.quantity);
                const disc = computeDiscountPaisa(gross, line.discountMode, line.discountValue);
                const lineTotal = gross - disc;
                const updateLine = (patch: Partial<CartLine>) =>
                  setCart((prev) =>
                    prev.map((l) => (l.lineId === line.lineId ? { ...l, ...patch } : l)),
                  );

                return (
                  <div
                    key={line.lineId}
                    className={`rounded-xl border-2 p-2.5 ${
                      isReturnMode
                        ? 'border-rose-200 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/20'
                        : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-extrabold text-slate-950 dark:text-white">
                          {line.name}
                        </p>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {formatPkr(line.unitPricePaisa)} / {line.unit}
                          {line.batchNumber ? ` · Batch ${line.batchNumber}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => prev.filter((l) => l.lineId !== line.lineId))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Qty + Line Total */}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const next = Number((line.quantity - (line.isLooseItem ? 0.5 : 1)).toFixed(3));
                            if (next <= 0) {
                              setCart((prev) => prev.filter((l) => l.lineId !== line.lineId));
                            } else {
                              updateLine({ quantity: next });
                            }
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-slate-300 bg-white font-bold hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          step="0.25"
                          min="0.05"
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val) && val > 0) updateLine({ quantity: val });
                          }}
                          className="h-8 w-16 rounded-lg border-2 border-slate-300 bg-white text-center text-sm font-black dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateLine({
                              quantity: Number((line.quantity + (line.isLooseItem ? 0.5 : 1)).toFixed(3)),
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-slate-300 bg-white font-bold hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="text-right">
                        <p className="text-sm font-black text-slate-950 dark:text-white">
                          {formatPkr(lineTotal)}
                        </p>
                        {disc > 0 && (
                          <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            Disc -{formatPkr(disc)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Item Discount + Loose Pack Weight Note */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <select
                        value={line.discountMode}
                        onChange={(e) =>
                          updateLine({
                            discountMode: e.target.value as DiscountMode,
                            discountValue: 0,
                          })
                        }
                        className="h-7 rounded-lg border border-slate-300 bg-white px-1.5 text-[11px] font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      >
                        <option value="fixed">Disc Rs.</option>
                        <option value="percent">Disc %</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={
                          line.discountValue === 0
                            ? ''
                            : line.discountMode === 'percent'
                              ? line.discountValue
                              : line.discountValue / 100
                        }
                        onChange={(e) => {
                          const raw = e.target.value;
                          const val =
                            line.discountMode === 'percent'
                              ? Math.min(100, Math.max(0, Number(raw || 0)))
                              : pkrToPaisa(raw || '0');
                          updateLine({ discountValue: val });
                        }}
                        className="h-7 w-16 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      {line.isLooseItem && (
                        <select
                          value={line.packNote}
                          onChange={(e) => updateLine({ packNote: e.target.value })}
                          className="h-7 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">Pack weight note…</option>
                          {PACK_WEIGHT_PRESETS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Checkout Controls */}
          <div className="space-y-3 border-t-2 border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            {/* Payment Mode Switcher */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'cash', label: 'Cash' },
                  { id: 'khata', label: 'Khata (F4)' },
                  { id: 'split', label: 'Split / Partial' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMode(m.id)}
                  className={`rounded-xl border-2 py-2 text-xs font-black transition ${
                    paymentMode === m.id
                      ? m.id === 'khata'
                        ? 'border-amber-500 bg-amber-500 text-slate-950'
                        : 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Customer Picker for Khata / Split / Optional Link */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <select
                  ref={customerSelectRef}
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="h-10 flex-1 rounded-xl border-2 border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="">
                    {paymentMode === 'cash'
                      ? 'Walk-in Customer (Optional Khata)'
                      : '— Select Khata Customer —'}
                  </option>
                  {snapshot.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · Bal: {formatPkr(customerBalances.get(c.id) ?? 0)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowCustomerModal(true)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-slate-300 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-400"
                  title="Add new Khata customer"
                >
                  <UserPlus className="h-4 w-4" />
                </button>
              </div>

              {selectedCustomer && (
                <div className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  <span>Prev: {formatPkr(selectedCustomerBalance)}</span>
                  <span>
                    New: {formatPkr(projectedNewBalance)}
                    {selectedCustomer.creditLimitPaisa > 0 &&
                    projectedNewBalance > selectedCustomer.creditLimitPaisa
                      ? ' (Over Limit!)'
                      : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Cash Tender / Change Due Readout */}
            {paymentMode === 'cash' && !isReturnMode && (
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Cash Tendered (Rs.)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={cashTenderedInput}
                    onChange={(e) => setCashTenderedInput(e.target.value)}
                    className="w-28 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-right text-sm font-bold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                {pkrToPaisa(cashTenderedInput || '0') > 0 && (
                  <div className="flex items-center justify-between text-xs font-bold tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      {pkrToPaisa(cashTenderedInput || '0') >= totals.totalPaisa
                        ? 'Change Due'
                        : 'Remaining Short'}
                    </span>
                    <span
                      className={
                        pkrToPaisa(cashTenderedInput || '0') >= totals.totalPaisa
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {formatPkr(
                        Math.abs(pkrToPaisa(cashTenderedInput || '0') - totals.totalPaisa),
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Split Cash Input */}
            {paymentMode === 'split' && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Cash Paid Now (Rs.)
                </label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  value={splitCashInput}
                  onChange={(e) => setSplitCashInput(e.target.value)}
                  className="w-28 rounded-lg border-2 border-slate-300 bg-slate-50 px-2.5 py-1 text-right text-sm font-black dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </div>
            )}

            {/* Bill Discount + Summary */}
            <div className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span>Bill Discount</span>
                <div className="flex items-center gap-1">
                  <select
                    value={billDiscountMode}
                    onChange={(e) => {
                      setBillDiscountMode(e.target.value as DiscountMode);
                      setBillDiscountInput('');
                    }}
                    className="h-7 rounded-lg border border-slate-300 bg-white px-1.5 text-[11px] font-bold dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="fixed">Rs.</option>
                    <option value="percent">%</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={billDiscountInput}
                    onChange={(e) => setBillDiscountInput(e.target.value)}
                    className="h-7 w-20 rounded-lg border border-slate-300 bg-white px-2 text-right font-bold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatPkr(totals.grossSubtotal)}</span>
              </div>
              {(totals.itemDiscountTotal > 0 || totals.billDiscountPaisa > 0) && (
                <div className="flex justify-between text-rose-600 dark:text-rose-400">
                  <span>Total Discount</span>
                  <span>
                    -{formatPkr(totals.itemDiscountTotal + totals.billDiscountPaisa)}
                  </span>
                </div>
              )}
              {totals.roundingAdjustmentPaisa > 0 && (
                <>
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Raw Total</span>
                    <span>{formatPkr(totals.rawTotalPaisa)}</span>
                  </div>
                  <div className="flex justify-between text-indigo-700 dark:text-indigo-400">
                    <span>Rounding ({totals.roundingMode})</span>
                    <span>+{formatPkr(totals.roundingAdjustmentPaisa)}</span>
                  </div>
                </>
              )}
              {paymentMode === 'split' && (
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>Khata Balance Due</span>
                  <span>{formatPkr(totals.khataAmountPaisa)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
                <span className="text-sm font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
                  {isReturnMode ? 'Credit Total' : 'Net Total'}
                </span>
                <span className="text-2xl font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatPkr(totals.totalPaisa)}
                </span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleHoldBill}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 py-2.5 text-xs font-bold text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
              >
                <PauseCircle className="h-4 w-4" />
                Hold (F2)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (lastReceipt) setActiveReceipt(lastReceipt);
                  else showToast('info', 'Complete a bill first to print receipt.');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2.5 text-xs font-bold text-slate-900 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <Printer className="h-4 w-4" />
                Print (F8)
              </button>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={handleCompleteSale}
                className={`col-span-2 rounded-xl py-3.5 text-base font-extrabold tabular-nums text-white shadow-card disabled:cursor-not-allowed disabled:opacity-50 ${
                  isReturnMode
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {isReturnMode
                  ? `Issue Credit Note · ${formatPkr(totals.totalPaisa)} (F9)`
                  : `Complete Sale · ${formatPkr(totals.totalPaisa)} (F9)`}
              </button>
            </div>
          </div>
        </aside>
      </main>

      {/* Modals */}
      {activeReceipt && (
        <ReceiptModal
          receipt={activeReceipt}
          onClose={() => {
            setActiveReceipt(null);
            focusScanInput();
          }}
          onWidthChange={setReceiptWidth}
        />
      )}

      {alertsModalMode && (
        <AlertsModal
          mode={alertsModalMode}
          onModeChange={setAlertsModalMode}
          lowStockItems={lowStockItems}
          expiryItems={expiryItems}
          supplierReturns={snapshot.supplierReturnBucket}
          onClose={() => setAlertsModalMode(null)}
          onQuickRestock={handleQuickRestock}
          onMarkSupplierReturned={handleMarkSupplierReturned}
        />
      )}

      {showHeldModal && (
        <HeldBillsModal
          heldBills={snapshot.heldBills}
          onClose={() => setShowHeldModal(false)}
          onResume={(billId) => {
            const found = snapshot.heldBills.find((b) => b.id === billId);
            if (!found) return;
            setCart(found.lines);
            setSelectedCustomerId(found.customerId ?? '');
            setIsReturnMode(found.isReturnMode);
            setBillDiscountMode(found.billDiscountMode);
            setBillDiscountInput(
              found.billDiscountValue === 0
                ? ''
                : found.billDiscountMode === 'percent'
                  ? String(found.billDiscountValue)
                  : String(found.billDiscountValue / 100),
            );
            updateSnapshot((prev) => ({
              ...prev,
              heldBills: prev.heldBills.filter((b) => b.id !== billId),
            }));
            setShowHeldModal(false);
            showToast('info', `Resumed "${found.label}".`);
            focusScanInput();
          }}
          onDelete={(billId) => {
            updateSnapshot((prev) => ({
              ...prev,
              heldBills: prev.heldBills.filter((b) => b.id !== billId),
            }));
          }}
        />
      )}

      {showCustomerModal && (
        <CustomerModal
          onSave={handleAddCustomer}
          onClose={() => setShowCustomerModal(false)}
        />
      )}

      {showOutboxModal && (
        <OutboxModal
          events={snapshot.outbox}
          apiUrl={POS_ENV.syncApiUrl}
          isSyncing={isSyncing}
          lastSyncedAt={snapshot.settings.lastSyncedAt ?? null}
          lastSyncResult={lastSyncResult}
          onClose={() => setShowOutboxModal(false)}
          onSyncNow={() => void handleSyncNow()}
        />
      )}

      {pendingScanBarcode && (
        <QuickAddProductModal
          initialBarcode={pendingScanBarcode}
          onSave={handleQuickAddProduct}
          onClose={() => {
            setPendingScanBarcode(null);
            focusScanInput();
          }}
        />
      )}

      {rapidIntakeProduct && (
        <RapidStockIntakeModal
          product={rapidIntakeProduct}
          currentStock={stockByProduct.get(rapidIntakeProduct.id) ?? 0}
          onSave={handleRapidStockIntake}
          onClose={() => {
            setRapidIntakeProduct(null);
            focusScanInput();
          }}
        />
      )}
    </div>
  );
}
