'use client';

import { useState } from 'react';
import { Barcode, PackagePlus, X } from 'lucide-react';
import { DEFAULT_REORDER_LEVEL, type ProductUnit } from '@abbasi-pos/shared';
import { pkrToPaisa } from '@/lib/format';
import type { CategoryTile } from '@/lib/types';

export interface QuickAddProductPayload {
  barcode: string;
  name: string;
  category: Exclude<CategoryTile, 'All'>;
  unit: ProductUnit;
  costPricePaisa: number;
  unitPricePaisa: number;
  openingQty: number;
  expiryDate: string | null;
  batchNumber: string;
  reorderLevel: number;
}

interface QuickAddProductModalProps {
  initialBarcode: string;
  onSave: (data: QuickAddProductPayload) => void;
  onClose: () => void;
}

export function QuickAddProductModal({
  initialBarcode,
  onSave,
  onClose,
}: QuickAddProductModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Exclude<CategoryTile, 'All'>>('General');
  const [unit, setUnit] = useState<ProductUnit>('pcs');
  const [costInput, setCostInput] = useState('');
  const [saleInput, setSaleInput] = useState('');
  const [qtyInput, setQtyInput] = useState('1');
  const [expiryDate, setExpiryDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [reorderInput, setReorderInput] = useState(String(DEFAULT_REORDER_LEVEL));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const salePricePaisa = pkrToPaisa(saleInput);
    if (!name.trim() || salePricePaisa <= 0) return;

    const openingQty = Math.max(0, Number(qtyInput || 0));
    const reorderLevel = Math.max(0, Number(reorderInput || DEFAULT_REORDER_LEVEL));

    onSave({
      barcode: initialBarcode.trim(),
      name: name.trim(),
      category,
      unit,
      costPricePaisa: pkrToPaisa(costInput || '0'),
      unitPricePaisa: salePricePaisa,
      openingQty: Number.isFinite(openingQty) ? openingQty : 0,
      expiryDate: expiryDate.trim() || null,
      batchNumber: batchNumber.trim() || `SCAN-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
      reorderLevel: Number.isFinite(reorderLevel) ? reorderLevel : DEFAULT_REORDER_LEVEL,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg overflow-hidden rounded-2xl border-2 border-emerald-500/70 bg-white shadow-2xl dark:border-emerald-600 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <PackagePlus className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                Add Product From Scan
              </h2>
              <p className="flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                <Barcode className="h-3.5 w-3.5" />
                {initialBarcode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close add product modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3.5 p-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Product Name *
            </label>
            <input
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Valo Biscuit / Tapal Danedar"
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Cost Price (Rs.)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              placeholder="0"
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Sale Price (Rs.) *
            </label>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              value={saleInput}
              onChange={(e) => setSaleInput(e.target.value)}
              placeholder="e.g. 50"
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Opening Qty
            </label>
            <input
              type="number"
              min="0"
              step="0.25"
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Reorder Level
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={reorderInput}
              onChange={(e) => setReorderInput(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as Exclude<CategoryTile, 'All'>)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="General">General</option>
              <option value="Daalein">Daalein</option>
              <option value="Cheeni/Atta">Cheeni/Atta</option>
              <option value="Masalay">Masalay</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Unit
            </label>
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value as ProductUnit)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="pcs">pcs</option>
              <option value="pack">pack</option>
              <option value="kg">kg</option>
              <option value="g">g</option>
              <option value="l">l</option>
              <option value="ml">ml</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Expiry Date (Optional)
            </label>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Batch # (Optional)
            </label>
            <input
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
              placeholder="Auto-generated"
              className="w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-sm font-bold focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
            className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-black text-white hover:bg-emerald-700"
          >
            Save &amp; Queue Outbox
          </button>
        </div>
      </form>
    </div>
  );
}
