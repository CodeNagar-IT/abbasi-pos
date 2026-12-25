import type { PrintableReceipt, ReceiptWidth } from './types';
import { formatPkr } from './format';

/** Printable character width per line for PTP 90 thermal printer. */
export function getThermalColumns(width: ReceiptWidth): number {
  return width === '58mm' ? 32 : 48;
}

function centerText(text: string, cols: number): string {
  if (text.length >= cols) return text.slice(0, cols);
  const pad = Math.floor((cols - text.length) / 2);
  return ' '.repeat(pad) + text;
}

function leftRight(left: string, right: string, cols: number): string {
  const maxLeft = Math.max(1, cols - right.length - 1);
  const safeLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, cols - safeLeft.length - right.length);
  return safeLeft + ' '.repeat(spaces) + right;
}

function wrapText(text: string, cols: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, cols);
    } else if (current.length + 1 + word.length <= cols) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word.slice(0, cols);
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Strips internal/staff-only flags from customer-facing receipt labels and notes
 * so customers never see "loose / no barcode", "expiry near/soon", or
 * "low stock / reorder" operational warnings.
 */
function sanitizeCustomerLabel(text: string): string {
  return text
    .replace(/\s*\(\s*loose\s*\)/gi, '')
    .replace(/\b(no\s+barcode|unbarcoded)\b/gi, '')
    .replace(/\bloose\b/gi, '')
    .replace(/\b(expiry\s+(near|soon)|expiring\s+soon|near[- ]expiry)\b/gi, '')
    .replace(/\b(low[- ]stock|reorder(\s+level)?)\b/gi, '')
    .replace(/\s*[/|·-]\s*(?=[/|·-]|$)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Generates clean, fixed-width customer receipt text tuned for PTP 90 thermal printers
 * at either 58mm (32 cols) or 80mm (48 cols) without right-edge clipping.
 * Internal staff warnings (loose/no barcode, expiry near/soon, low stock/reorder,
 * and internal batch tracking codes) are intentionally omitted from customer receipts.
 */
export function formatThermalReceiptText(receipt: PrintableReceipt): string {
  const cols = getThermalColumns(receipt.receiptWidth);
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);
  const lines: string[] = [];

  for (const line of wrapText(receipt.storeName.toUpperCase(), cols)) {
    lines.push(centerText(line, cols));
  }
  if (receipt.storeAddress) {
    for (const line of wrapText(receipt.storeAddress, cols)) {
      lines.push(centerText(line, cols));
    }
  }
  if (receipt.storePhone) {
    lines.push(centerText(`Ph: ${receipt.storePhone}`, cols));
  }

  lines.push(doubleDivider);
  lines.push(
    centerText(receipt.isReturn ? 'RETURN / CREDIT NOTE' : 'CASH / KHATA INVOICE', cols),
  );
  lines.push(divider);
  lines.push(leftRight('Invoice:', receipt.invoiceNumber, cols));
  lines.push(leftRight('Date:', new Date(receipt.createdAt).toLocaleString('en-PK'), cols));
  lines.push(leftRight('Terminal:', receipt.deviceId, cols));
  if (receipt.customerName) {
    lines.push(leftRight('Customer:', receipt.customerName, cols));
  }
  lines.push(divider);

  for (const item of receipt.items) {
    const cleanName = sanitizeCustomerLabel(item.name) || item.name;
    for (const wrapped of wrapText(cleanName, cols)) {
      lines.push(wrapped);
    }
    const qtyLabel = `${item.quantity} ${item.unit} x ${formatPkr(item.unitPricePaisa).replace('Rs. ', '')}`;
    const totalLabel = formatPkr(item.lineTotalPaisa).replace('Rs. ', '');
    lines.push(leftRight(`  ${qtyLabel}`, totalLabel, cols));

    const cleanPackNote = item.packNote ? sanitizeCustomerLabel(item.packNote) : '';
    if (cleanPackNote) {
      lines.push(`  Pack: ${cleanPackNote}`.slice(0, cols));
    }
    if (item.discountPaisa > 0) {
      lines.push(leftRight('  Item Disc:', `-${formatPkr(item.discountPaisa)}`, cols));
    }
    // Internal batch/expiry/stock metadata is kept strictly inside Cashier/Admin views.
  }

  lines.push(divider);
  lines.push(leftRight('Subtotal:', formatPkr(receipt.subtotalPaisa), cols));
  if (receipt.itemDiscountTotalPaisa > 0) {
    lines.push(leftRight('Item Discounts:', `-${formatPkr(receipt.itemDiscountTotalPaisa)}`, cols));
  }
  if (receipt.billDiscountPaisa > 0) {
    lines.push(leftRight('Bill Discount:', `-${formatPkr(receipt.billDiscountPaisa)}`, cols));
  }
  if (receipt.roundingAdjustmentPaisa > 0) {
    lines.push(leftRight('Raw Total:', formatPkr(receipt.rawTotalPaisa), cols));
    lines.push(
      leftRight(
        `Rounding (${receipt.roundingMode}):`,
        `+${formatPkr(receipt.roundingAdjustmentPaisa)}`,
        cols,
      ),
    );
  }
  lines.push(doubleDivider);
  lines.push(
    leftRight(
      receipt.isReturn ? 'CREDIT TOTAL:' : 'NET TOTAL:',
      formatPkr(receipt.totalPaisa),
      cols,
    ),
  );
  lines.push(doubleDivider);

  lines.push(leftRight('Mode:', receipt.paymentMethod.toUpperCase(), cols));
  if (receipt.paidCashPaisa > 0) {
    lines.push(leftRight('Cash Paid:', formatPkr(receipt.paidCashPaisa), cols));
  }
  if (receipt.khataAmountPaisa > 0) {
    lines.push(
      leftRight(
        receipt.isReturn ? 'Khata Credit:' : 'Khata Debit:',
        formatPkr(receipt.khataAmountPaisa),
        cols,
      ),
    );
  }

  if (
    receipt.previousKhataBalancePaisa !== null &&
    receipt.newKhataBalancePaisa !== null
  ) {
    lines.push(divider);
    lines.push(centerText('KHATA BALANCE UPDATE', cols));
    lines.push(leftRight('Prev Balance:', formatPkr(receipt.previousKhataBalancePaisa), cols));
    if (receipt.khataDeltaPaisa !== null) {
      const sign = receipt.khataDeltaPaisa >= 0 ? '+' : '';
      lines.push(
        leftRight('This Bill:', `${sign}${formatPkr(receipt.khataDeltaPaisa)}`, cols),
      );
    }
    lines.push(leftRight('New Balance:', formatPkr(receipt.newKhataBalancePaisa), cols));
  }

  const cleanNotes = receipt.notes ? sanitizeCustomerLabel(receipt.notes) : '';
  if (cleanNotes) {
    lines.push(divider);
    for (const line of wrapText(`Note: ${cleanNotes}`, cols)) {
      lines.push(line);
    }
  }

  lines.push(divider);
  lines.push(centerText('Shukriya! Thank you for shopping', cols));
  lines.push(centerText('Software by CodeNagar', cols));
  lines.push(centerText('www.codenagar.com/services', cols));
  lines.push(centerText('WA: 03330508929', cols));

  return lines.join('\n');
}

/**
 * Encodes an ESC/POS binary payload ready to send to a PTP 90 thermal printer
 * over USB/Serial/Network bridge:
 * - ESC @ (Initialize)
 * - Receipt ASCII text
 * - Compact 2-line feed (avoids excess roll waste)
 * - GS V A 3 (Partial cut)
 */
export function buildEscPosPayload(receipt: PrintableReceipt): Uint8Array {
  const text = formatThermalReceiptText(receipt);
  const encoder = new TextEncoder();
  const init = new Uint8Array([0x1b, 0x40]); // ESC @
  const body = encoder.encode(`${text}\n\n`);
  const cut = new Uint8Array([0x1d, 0x56, 0x41, 0x03]); // GS V A 3

  const out = new Uint8Array(init.length + body.length + cut.length);
  out.set(init, 0);
  out.set(body, init.length);
  out.set(cut, init.length + body.length);
  return out;
}

export function downloadEscPosFile(receipt: PrintableReceipt): void {
  const bytes = buildEscPosPayload(receipt);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${receipt.invoiceNumber}-${receipt.receiptWidth}.escpos`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
