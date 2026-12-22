'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Download, X, FileText, Wrench, Copy, Check } from 'lucide-react';
import type { PrintableReceipt, ReceiptWidth } from '@/lib/types';
import {
  buildEscPosPayload,
  downloadEscPosFile,
  formatThermalReceiptText,
} from '@/lib/receipt';

interface ReceiptModalProps {
  receipt: PrintableReceipt;
  onClose: () => void;
  onWidthChange: (width: ReceiptWidth) => void;
}

export function ReceiptModal({
  receipt,
  onClose,
  onWidthChange,
}: ReceiptModalProps) {
  const [printRoot, setPrintRoot] = useState<HTMLElement | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copied, setCopied] = useState(false);

  const formattedText = formatThermalReceiptText(receipt);
  const lineCount = formattedText.split('\n').length;
  const estHeightMm = Math.max(32, Math.round(lineCount * 3.4 + 8));
  const printableWidthMm = receipt.receiptWidth === '58mm' ? '48mm' : '72mm';
  const escPosBytes = buildEscPosPayload(receipt).byteLength;

  useEffect(() => {
    const root = document.getElementById('receipt-print-root');
    if (root) {
      root.setAttribute('data-receipt-width', receipt.receiptWidth);
    }
    setPrintRoot(root);
  }, [receipt.receiptWidth]);

  /**
   * Waits for fonts & layout to settle inside #receipt-print-root before invoking
   * window.print(), preventing blank previews and stale layout measurements.
   */
  const handlePrint = useCallback(() => {
    if (isPrinting) return;
    setIsPrinting(true);

    const run = async () => {
      try {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready;
        }
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.setTimeout(resolve, 80);
            });
          });
        });
        window.print();
      } finally {
        setIsPrinting(false);
      }
    };

    void run();
  }, [isPrinting]);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(formattedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  // Allow Enter or Ctrl+Enter (when preview modal is open) to trigger printing, Escape to close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handlePrint();
        return;
      }
      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        const isButton = target?.tagName === 'BUTTON' || target?.tagName === 'A';
        if (!isButton) {
          e.preventDefault();
          handlePrint();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePrint, onClose]);

  const widthClass =
    receipt.receiptWidth === '58mm'
      ? 'receipt-58mm text-[11px] leading-[1.3]'
      : 'receipt-80mm text-[12px] leading-[1.3]';

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <FileText className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  PTP 90 / POS 80 Thermal Receipt Preview
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {receipt.invoiceNumber} · ~{estHeightMm}mm auto-height · Enter / F8 to Print
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex rounded-lg border border-slate-300 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                {(['58mm', '80mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onWidthChange(w)}
                    className={`rounded-md px-3 py-1 text-xs font-bold transition ${
                      receipt.receiptWidth === w
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnostics((v) => !v)}
                className={`rounded-lg border p-1.5 transition ${
                  showDiagnostics
                    ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'
                    : 'border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800'
                }`}
                title="Print Diagnostic / ESC/POS Direct"
                aria-label="Toggle print diagnostics"
              >
                <Wrench className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                aria-label="Close receipt preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Print Diagnostic / ESC/POS Direct Bar */}
          {showDiagnostics && (
            <div className="border-b border-amber-300 bg-amber-50 px-5 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-extrabold">
                    Print Diagnostic · Roll {receipt.receiptWidth} → Printable {printableWidthMm}
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-90">
                    Lines: <strong>{lineCount}</strong> · Est. height: <strong>~{estHeightMm}mm</strong> ·
                    ESC/POS payload: <strong>{escPosBytes} bytes</strong> (2-line feed + partial cut)
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    If browser driver still feeds extra paper, set Chrome <em>Margins: None</em> &amp; <em>Scale: 100%</em>, or send <code>.escpos</code> directly to the printer port.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyText()}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy Text'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadEscPosFile(receipt)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Direct .escpos
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Screen Preview Body */}
          <div className="flex flex-1 justify-center overflow-y-auto bg-slate-100 p-5 dark:bg-slate-950">
            <pre
              className={`rounded-lg border-2 border-dashed border-slate-300 bg-white p-4 font-mono tabular-nums text-black shadow-card ${widthClass}`}
            >
              {formattedText}
            </pre>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <button
              type="button"
              onClick={() => downloadEscPosFile(receipt)}
              className="inline-flex items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Download className="h-4 w-4" />
              ESC/POS Direct (.escpos)
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isPrinting}
                onClick={handlePrint}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
              >
                <Printer className="h-4 w-4" />
                {isPrinting ? 'Preparing…' : 'Print (Enter / Ctrl+Enter)'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated portal directly under <body> so @media print never clips or adds page height */}
      {printRoot &&
        createPortal(
          <pre className={`print-only-receipt ${widthClass}`}>
            {formattedText}
          </pre>,
          printRoot,
        )}
    </>
  );
}
