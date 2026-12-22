'use client';

import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  PackageX,
  PlusCircle,
  X,
} from 'lucide-react';
import type {
  Product,
  ProductBatch,
  SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import { formatPkr } from '@/lib/format';

export interface LowStockAlertItem {
  product: Product;
  stock: number;
  reorderLevel: number;
}

export interface ExpiryAlertItem {
  batch: ProductBatch;
  productName: string;
  status: 'expired' | 'near_expiry';
  daysUntilExpiry: number;
}

export type AlertsModalMode = 'low_stock' | 'expiry' | 'supplier_returns';

interface AlertsModalProps {
  mode: AlertsModalMode;
  onModeChange: (mode: AlertsModalMode) => void;
  lowStockItems: LowStockAlertItem[];
  expiryItems: ExpiryAlertItem[];
  supplierReturns: SupplierReturnBucketEntry[];
  onClose: () => void;
  onQuickRestock: (productId: string, qty: number) => void;
  onMarkSupplierReturned: (entryId: string) => void;
}

export function AlertsModal({
  mode,
  onModeChange,
  lowStockItems,
  expiryItems,
  supplierReturns,
  onClose,
  onQuickRestock,
  onMarkSupplierReturned,
}: AlertsModalProps) {
  const pendingReturnsCount = supplierReturns.filter(
    (s) => s.status === 'pending_return',
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            {mode === 'low_stock' ? (
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            ) : mode === 'expiry' ? (
              <CalendarClock className="h-5 w-5 text-rose-600 dark:text-rose-400" />
            ) : (
              <PackageX className="h-5 w-5 text-purple-600 dark:text-purple-400" />
            )}
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {mode === 'low_stock'
                  ? 'Low Stock Alert (Kam Maal ≤ 2)'
                  : mode === 'expiry'
                    ? 'Expiry & Near-Expiry Batches (FEFO)'
                    : 'Supplier Returns / Expired Bucket'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'low_stock'
                  ? 'Restock adds a delta StockMovement and queues an outbox event.'
                  : mode === 'expiry'
                    ? 'Expired batches have availableQty = 0 at checkout unless owner PIN overrides.'
                    : 'Non-destructive audit log for expired stock awaiting supplier return or write-off.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex gap-1.5 border-b border-slate-200 bg-slate-50 px-5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          {(
            [
              { id: 'low_stock', label: `Low Stock (${lowStockItems.length})` },
              { id: 'expiry', label: `Expiry (${expiryItems.length})` },
              {
                id: 'supplier_returns',
                label: `Supplier Returns (${pendingReturnsCount})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onModeChange(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                mode === tab.id
                  ? 'bg-slate-900 text-white dark:bg-emerald-600'
                  : 'text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {mode === 'low_stock' ? (
            lowStockItems.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                All items are above reorder threshold.
              </p>
            ) : (
              <div className="space-y-2.5">
                {lowStockItems.map((item) => (
                  <div
                    key={item.product.id}
                    className="flex items-center justify-between gap-3 rounded-xl border-2 border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30"
                  >
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {item.product.name}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Sellable Stock:{' '}
                        <strong className="text-rose-600 dark:text-rose-400">
                          {item.stock} {item.product.unit}
                        </strong>{' '}
                        · Threshold: {item.reorderLevel}
                        {item.product.pluCode ? ` · PLU: ${item.product.pluCode}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onQuickRestock(item.product.id, 10)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <PlusCircle className="h-3.5 w-3.5" />
                      +10 {item.product.unit}
                    </button>
                  </div>
                ))}
              </div>
            )
          ) : mode === 'expiry' ? (
            expiryItems.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                No expired or near-expiry batches.
              </p>
            ) : (
              <div className="space-y-2.5">
                {expiryItems.map((item) => {
                  const isExp = item.status === 'expired';
                  return (
                    <div
                      key={item.batch.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border-2 p-3.5 ${
                        isExp
                          ? 'border-rose-300 bg-rose-50 dark:border-rose-900/70 dark:bg-rose-950/40'
                          : 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/30'
                      }`}
                    >
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          {item.productName}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          Batch: <strong>{item.batch.batchNumber}</strong> · Exp:{' '}
                          <strong>{item.batch.expiryDate}</strong> · Qty:{' '}
                          <strong>{item.batch.quantityOnHand}</strong>
                          {isExp ? ' · Checkout Blocked (availableQty = 0)' : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide ${
                          isExp
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-500 text-slate-950'
                        }`}
                      >
                        {isExp
                          ? `Expired ${Math.abs(item.daysUntilExpiry)}d ago`
                          : `Expiring in ${item.daysUntilExpiry}d`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )
          ) : supplierReturns.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Supplier Return Bucket is empty.
            </p>
          ) : (
            <div className="space-y-2.5">
              {supplierReturns.map((entry) => {
                const isPending = entry.status === 'pending_return';
                return (
                  <div
                    key={entry.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 p-3.5 ${
                      isPending
                        ? 'border-purple-300 bg-purple-50/70 dark:border-purple-900/70 dark:bg-purple-950/30'
                        : 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {entry.productNameSnapshot}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Batch: <strong>{entry.batchNumber}</strong> · Exp:{' '}
                        <strong>{entry.expiryDate ?? 'N/A'}</strong> · Qty:{' '}
                        <strong>{entry.quantity}</strong> · Cost:{' '}
                        <strong>{formatPkr(entry.unitCostPaisa * entry.quantity)}</strong>
                      </p>
                      {entry.supplierNote ? (
                        <p className="mt-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Note: {entry.supplierNote}
                        </p>
                      ) : null}
                    </div>

                    {isPending ? (
                      <button
                        type="button"
                        onClick={() => onMarkSupplierReturned(entry.id)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-purple-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Returned
                      </button>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-extrabold uppercase text-white">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {entry.status.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
