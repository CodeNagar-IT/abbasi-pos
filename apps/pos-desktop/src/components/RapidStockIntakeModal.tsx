'use client';

import { useState } from 'react';
import { PackageCheck, X } from 'lucide-react';
import type { Product } from '@abbasi-pos/shared';
import { pkrToPaisa } from '@/lib/format';

export interface RapidStockIntakePayload {
  productId: string;
  deltaQty: number;
  batchNumber: string;
  expiryDate: string | null;
  unitCostPaisa: number;
}

interface RapidStockIntakeModalProps {
  product: Product;
  currentStock: number;
  onSave: (data: RapidStockIntakePayload) => void;
  onClose: () => void;
}

export function RapidStockIntakeModal({
  product,
  currentStock,
  onSave,
  onClose,
}: RapidStockIntakeModalProps) {
  const [qtyInput, setQtyInput] = useState('12');
  const [batchNumber, setBatchNumber] = useState(
    `IN-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
  );
  const [expiryDate, setExpiryDate] = useState('');
  const [costInput, setCostInput] = useState(
    product.costPricePaisa ? String(product.costPricePaisa / 100) : '',
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const deltaQty = Number(qtyInput || 0);
    if (!Number.isFinite(deltaQty) || deltaQty <= 0) return;

    onSave({
      productId: product.id,
      deltaQty,
      batchNumber: batchNumber.trim(),
      expiryDate: expiryDate.trim() || null,
      unitCostPaisa: pkrToPaisa(costInput || '0'),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md overflow-hidden rounded-2xl border-2 border-indigo-500/70 bg-white shadow-2xl dark:border-indigo-500 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <PackageCheck className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                Rapid Stock Intake (+Qty / Batch)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {product.name} · Current: {currentStock} {product.unit}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close rapid stock intake modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3.5 p-5">
          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Quantity to Add (+{product.unit}) *
            </label>
            <input
              required
              autoFocus
              type="number"
              min="0.01"
              step="0.25"
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base font-black focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Batch #
              </label>
              <input
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Unit Cost (Rs.)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={costInput}
                onChange={(e) => setCostInput(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Batch Expiry Date (Optional)
            </label>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-black text-white hover:bg-indigo-700"
          >
            Add Stock Delta
          </button>
        </div>
      </form>
    </div>
  );
}
