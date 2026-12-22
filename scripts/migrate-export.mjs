#!/usr/bin/env node
/**
 * Repeatable migration & clean cutover script for Abbasi Karyana Store POS & Khata.
 *
 * Non-destructive expired-batch handling (SAFE DEFAULT):
 *   - By default (`--keep-expired-in-bucket`, default true), expired batches are NOT
 *     deleted. They are moved into `supplierReturnBucket` with status `pending_return`
 *     and excluded from active sellable stock (`availableQty = 0` for checkout).
 *   - Destructive/archive omission happens ONLY when `--archive-expired` is explicitly
 *     passed (still counted and logged in audit metadata).
 *
 * Strips all test/dummy bills (`sales`, `saleItems`, `heldBills`, `outbox`) and
 * generates a clean production-ready opening snapshot with:
 *   - Clean product catalog & active sellable batches
 *   - `supplierReturnBucket` audit entries for expired stock awaiting supplier return
 *   - Fresh delta `opening_stock` StockMovement per product (sellable qty only)
 *   - Fresh `KhataLedgerEntry` opening balance per customer with non-zero balance
 *
 * Usage:
 *   node scripts/migrate-export.mjs --input ./backups/staging.json --output ./backups/opening-clean.json
 *   node scripts/migrate-export.mjs --input ./backups/staging.json --output ./backups/opening-clean.json --csv ./backups/opening-verify.csv
 *   node scripts/migrate-export.mjs --input ./backups/staging.json --output ./backups/opening-clean.json --archive-expired
 */

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  calculateKhataBalancePaisa,
  calculateStockOnHand,
  partitionBatchesBySellability,
} from '../packages/shared/dist/index.js';

function parseArgs(argv) {
  const args = {
    input: null,
    output: null,
    csv: null,
    keepExpiredInBucket: true,
    archiveExpired: false,
    deviceId: 'pos-counter-1',
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--input' || token === '-i') {
      args.input = argv[++i] ?? null;
    } else if (token === '--output' || token === '-o') {
      args.output = argv[++i] ?? null;
    } else if (token === '--csv') {
      args.csv = argv[++i] ?? null;
    } else if (token === '--device') {
      args.deviceId = argv[++i] ?? args.deviceId;
    } else if (token === '--keep-expired-in-bucket') {
      args.keepExpiredInBucket = true;
      args.archiveExpired = false;
    } else if (token === '--archive-expired') {
      args.archiveExpired = true;
      args.keepExpiredInBucket = false;
    } else if (token === '--help' || token === '-h') {
      console.log(`
Abbasi POS — Clean Opening Migration Script (Non-Destructive Default)

Options:
  --input, -i <path>         Source backup JSON exported from pos-desktop (required)
  --output, -o <path>        Destination clean opening JSON file (default: ./backups/abbasi-opening-YYYY-MM-DD.json)
  --csv <path>               Optional CSV verification sheet for owner sign-off
  --device <id>              Device ID stamped on opening records (default: pos-counter-1)
  --keep-expired-in-bucket   Move expired batches into supplierReturnBucket (DEFAULT: true)
  --archive-expired          Explicit opt-in: omit expired batches from active snapshot
`);
      process.exit(0);
    }
  }

  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    console.error('Error: --input <path-to-backup.json> is required. Run with --help for usage.');
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const inputPath = resolve(args.input);
  const outputPath = resolve(args.output ?? `./backups/abbasi-opening-${today}.json`);

  const raw = readFileSync(inputPath, 'utf-8');
  const source = JSON.parse(raw);

  const products = Array.isArray(source.products) ? source.products : [];
  const productNameById = new Map(products.map((p) => [p.id, p.name]));
  const rawBatches = Array.isArray(source.batches) ? source.batches : [];
  const existingBucket = Array.isArray(source.supplierReturnBucket)
    ? source.supplierReturnBucket
    : [];
  const customers = Array.isArray(source.customers) ? source.customers : [];
  const oldMovements = Array.isArray(source.stockMovements) ? source.stockMovements : [];
  const oldKhata = Array.isArray(source.khataEntries) ? source.khataEntries : [];
  const oldSalesCount = Array.isArray(source.sales) ? source.sales.length : 0;
  const oldHeldCount = Array.isArray(source.heldBills) ? source.heldBills.length : 0;
  const oldOutboxCount = Array.isArray(source.outbox) ? source.outbox.length : 0;

  // Partition batches non-destructively into active sellable vs expired
  const { sellable: sellableBatches, expired: expiredBatches } =
    partitionBatchesBySellability(rawBatches, today);

  // Build supplier return bucket entries for expired batches (unless explicitly archived)
  const supplierReturnBucket = [...existingBucket];
  const existingBatchIdsInBucket = new Set(supplierReturnBucket.map((e) => e.batchId));
  const expiredQtyByProduct = new Map();
  let newlyBucketedCount = 0;

  for (const batch of expiredBatches) {
    const qty = Math.max(0, Number(batch.quantityOnHand ?? 0));
    expiredQtyByProduct.set(
      batch.productId,
      (expiredQtyByProduct.get(batch.productId) ?? 0) + qty,
    );

    if (args.keepExpiredInBucket && !existingBatchIdsInBucket.has(batch.id) && qty > 0) {
      supplierReturnBucket.push({
        id: `sr-${batch.id}`,
        clientUuid: randomUUID(),
        batchId: batch.id,
        productId: batch.productId,
        productNameSnapshot: productNameById.get(batch.productId) ?? batch.productId,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        quantity: Number(qty.toFixed(4)),
        unitCostPaisa: Number(batch.unitCostPaisa ?? 0),
        status: 'pending_return',
        supplierNote: `Auto-moved to Supplier Return Bucket on cutover (${today})`,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
        deviceId: args.deviceId,
      });
      existingBatchIdsInBucket.add(batch.id);
      newlyBucketedCount++;
    }
  }

  // Keep active sellable batches; expired batches stay out of sellable checkout
  // (marked with availableQty = 0 semantics via supplierReturnBucket separation)
  const batchesForSnapshot = args.archiveExpired ? sellableBatches : sellableBatches;

  // Compute clean opening stock movements per product (EXCLUDING expired batch qty
  // so expired stock is NEVER sellable at POS without owner PIN override).
  const openingStockMovements = [];
  for (const product of products) {
    const netQty = calculateStockOnHand(oldMovements, { productId: product.id });
    const expiredHeldQty = expiredQtyByProduct.get(product.id) ?? 0;
    const sellableQty = Math.max(0, Number((netQty - expiredHeldQty).toFixed(4)));
    if (sellableQty <= 0) continue;

    openingStockMovements.push({
      id: `sm-open-${product.id}`,
      clientUuid: randomUUID(),
      productId: product.id,
      batchId: null,
      deltaQuantity: sellableQty,
      reason: 'opening_stock',
      note: `Clean sellable opening stock cutover (${today})`,
      occurredAt: now,
      createdAt: now,
      deviceId: args.deviceId,
    });
  }

  // Compute clean opening Khata balance entry per customer
  const openingKhataEntries = [];
  let totalReceivablePaisa = 0;

  for (const customer of customers) {
    const balPaisa = calculateKhataBalancePaisa(oldKhata, customer.id);
    if (balPaisa === 0) continue;

    totalReceivablePaisa += balPaisa;
    openingKhataEntries.push({
      id: `ke-open-${customer.id}`,
      clientUuid: randomUUID(),
      customerId: customer.id,
      entryType: balPaisa > 0 ? 'debit' : 'credit',
      amountPaisa: Math.abs(balPaisa),
      referenceNote: `Verified opening Khata balance (${today})`,
      occurredAt: now,
      createdAt: now,
      deviceId: args.deviceId,
    });
  }

  const cleanSnapshot = {
    version: 2,
    exportedAt: now,
    migratedFrom: source.exportedAt ?? null,
    expiredPolicy: args.archiveExpired ? 'archived_explicit' : 'supplier_return_bucket',
    archivedExpiredCount: args.archiveExpired ? expiredBatches.length : 0,
    settings: {
      storeName: source.settings?.storeName ?? 'Abbasi Karyana Store and General Store',
      storeAddress: source.settings?.storeAddress ?? '',
      storePhone: source.settings?.storePhone ?? '',
      receiptWidth: source.settings?.receiptWidth === '58mm' ? '58mm' : '80mm',
      theme: source.settings?.theme === 'dark' ? 'dark' : 'light',
      soundEnabled: source.settings?.soundEnabled ?? true,
      deviceId: args.deviceId,
    },
    products,
    batches: batchesForSnapshot,
    supplierReturnBucket: args.archiveExpired ? existingBucket : supplierReturnBucket,
    customers,
    sales: [],
    saleItems: [],
    khataEntries: openingKhataEntries,
    stockMovements: openingStockMovements,
    heldBills: [],
    outbox: [],
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(cleanSnapshot, null, 2), 'utf-8');

  if (args.csv) {
    const csvPath = resolve(args.csv);
    const lines = [
      `Store,"${cleanSnapshot.settings.storeName}"`,
      `CutoverDate,${today}`,
      `ExpiredPolicy,${cleanSnapshot.expiredPolicy}`,
      '',
      'OPENING SELLABLE STOCK (EXCLUDES EXPIRED BUCKET)',
      'Product,Code,Unit,SellableOpeningQty,ExpiredHeldAsideQty',
    ];
    for (const p of products) {
      const m = openingStockMovements.find((x) => x.productId === p.id);
      const expQty = expiredQtyByProduct.get(p.id) ?? 0;
      lines.push(
        `"${p.name}","${p.pluCode ?? p.barcode ?? ''}",${p.unit},${m ? m.deltaQuantity : 0},${expQty}`,
      );
    }
    lines.push('');
    lines.push('SUPPLIER RETURN BUCKET (EXPIRED — NOT FOR SALE)');
    lines.push('Product,BatchNumber,ExpiryDate,Qty,Status,SupplierNote');
    for (const entry of cleanSnapshot.supplierReturnBucket) {
      lines.push(
        `"${entry.productNameSnapshot}","${entry.batchNumber}","${entry.expiryDate ?? ''}",${entry.quantity},${entry.status},"${entry.supplierNote ?? ''}"`,
      );
    }
    lines.push('');
    lines.push('OPENING KHATA BALANCES');
    lines.push('Customer,Phone,OpeningBalance_PKR');
    for (const c of customers) {
      const balPaisa = calculateKhataBalancePaisa(openingKhataEntries, c.id);
      lines.push(`"${c.name}","${c.phone ?? ''}",${(balPaisa / 100).toFixed(2)}`);
    }
    mkdirSync(dirname(csvPath), { recursive: true });
    writeFileSync(csvPath, lines.join('\n'), 'utf-8');
    console.log(`CSV verification sheet written to: ${csvPath}`);
  }

  console.log('--- Abbasi POS Clean Migration Summary ---');
  console.log(`Expired handling policy:        ${cleanSnapshot.expiredPolicy}`);
  console.log(`Stripped test sales:            ${oldSalesCount}`);
  console.log(`Stripped held bills:            ${oldHeldCount}`);
  console.log(`Stripped outbox events:         ${oldOutboxCount}`);
  console.log(`Preserved products:             ${products.length}`);
  console.log(`Active sellable batches:        ${batchesForSnapshot.length}`);
  console.log(
    args.archiveExpired
      ? `Archived expired batches:       ${expiredBatches.length}`
      : `Moved to Supplier Return Bucket:${newlyBucketedCount} (total in bucket: ${cleanSnapshot.supplierReturnBucket.length})`,
  );
  console.log(`Opening sellable movements:     ${openingStockMovements.length}`);
  console.log(`Preserved customers:            ${customers.length}`);
  console.log(`Opening Khata entries:          ${openingKhataEntries.length}`);
  console.log(`Total Opening Receivable:       Rs. ${(totalReceivablePaisa / 100).toFixed(2)}`);
  console.log(`Clean snapshot written to:      ${outputPath}`);
}

main();
