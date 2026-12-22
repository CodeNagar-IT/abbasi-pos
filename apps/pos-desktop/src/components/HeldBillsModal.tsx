'use client';

import { PauseCircle, Play, Trash2, X } from 'lucide-react';
import type { HeldBill } from '@/lib/types';
import { computeDiscountPaisa, formatPkr } from '@/lib/format';

interface HeldBillsModalProps {
  heldBills: HeldBill[];
  onResume: (billId: string) => void;
  onDelete: (billId: string) => void;
  onClose: () => void;
}

function estimateTotal(bill: HeldBill): number {
  let subtotal = 0;
  for (const line of bill.lines) {
    const gross = Math.round(line.unitPricePaisa * line.quantity);
    subtotal += gross - computeDiscountPaisa(gross, line.discountMode, line.discountValue);
  }
  return Math.max(0, subtotal - computeDiscountPaisa(subtotal, bill.billDiscountMode, bill.billDiscountValue));
}

export function HeldBillsModal({
  heldBills,
  onResume,
  onDelete,
  onClose,
}: HeldBillsModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <PauseCircle className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Parked / Held Bills (Hold Bil)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Resume any parked bill instantly without losing scanned items.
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

        <div className="flex-1 overflow-y-auto p-5">
          {heldBills.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              No parked bills right now. Press <kbd className="rounded border px-1.5 py-0.5 font-mono text-xs">F2</kbd> to hold the current bill.
            </p>
          ) : (
            <div className="space-y-3">
              {heldBills.map((bill) => (
                <div
                  key={bill.id}
                  className="flex items-center justify-between gap-3 rounded-xl border-2 border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/70"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {bill.label}
                      {bill.isReturnMode ? (
                        <span className="ml-2 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                          Return
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {bill.lines.length} items · {formatPkr(estimateTotal(bill))} ·{' '}
                      {new Date(bill.createdAt).toLocaleTimeString('en-PK')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onResume(bill.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-700"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(bill.id)}
                      className="rounded-xl border border-rose-300 p-2 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/50"
                      aria-label="Delete held bill"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
