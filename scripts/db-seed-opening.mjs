#!/usr/bin/env node
/**
 * Idempotently pushes a clean opening snapshot (`./backups/abbasi-opening-clean.json`)
 * into the live `apps/sync-api` / Neon PostgreSQL database via `POST /api/sync/push`.
 *
 * Safe to re-run: every record uses deterministic `clientUuid`s so retries and
 * repeated runs are cleanly deduplicated by `sync_processed_events`.
 *
 * Usage:
 *   $env:SYNC_API_URL="https://api-abbasi.codenagar.com"
 *   $env:SYNC_API_KEY="your-production-api-key"
 *   node scripts/db-seed-opening.mjs --input ./backups/abbasi-opening-clean.json
 *   node scripts/db-seed-opening.mjs --input ./backups/abbasi-opening-clean.json --dry-run
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function parseArgs(argv) {
  const args = {
    input: './backups/abbasi-opening-clean.json',
    apiUrl: (process.env.SYNC_API_URL ?? process.env.NEXT_PUBLIC_SYNC_API_URL ?? '').trim(),
    apiKey: (process.env.SYNC_API_KEY ?? '').trim(),
    batchSize: 50,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--input' || token === '-i') args.input = argv[++i] ?? args.input;
    else if (token === '--url') args.apiUrl = (argv[++i] ?? '').trim();
    else if (token === '--key') args.apiKey = (argv[++i] ?? '').trim();
    else if (token === '--batch-size') args.batchSize = Math.max(1, Number(argv[++i] ?? 50));
    else if (token === '--dry-run') args.dryRun = true;
    else if (token === '--help' || token === '-h') {
      console.log(`
Abbasi POS — Idempotent Opening Snapshot Seeder

Options:
  --input, -i <path>   Path to clean opening JSON (default: ./backups/abbasi-opening-clean.json)
  --url <url>          Target sync-api URL (default: env SYNC_API_URL)
  --key <key>          Target SYNC_API_KEY (default: env SYNC_API_KEY)
  --batch-size <n>     Events per push request (default: 50)
  --dry-run            Validate and count events without sending HTTP requests
`);
      process.exit(0);
    }
  }
  return args;
}

function buildOpeningEvents(snapshot) {
  const now = snapshot.exportedAt ?? new Date().toISOString();
  const deviceId = snapshot.settings?.deviceId ?? 'pos-counter-1';
  const events = [];

  for (const product of snapshot.products ?? []) {
    events.push({
      id: `obx-open-prod-${product.id}`,
      clientUuid: `open-prod-${product.id}`,
      entityType: 'product',
      entityId: product.id,
      operation: 'create',
      payload: product,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: product.updatedAt ?? now,
      createdAt: product.createdAt ?? now,
    });
  }

  for (const batch of snapshot.batches ?? []) {
    events.push({
      id: `obx-open-batch-${batch.id}`,
      clientUuid: `open-batch-${batch.id}`,
      entityType: 'product_batch',
      entityId: batch.id,
      operation: 'create',
      payload: batch,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: batch.updatedAt ?? now,
      createdAt: batch.createdAt ?? now,
    });
  }

  for (const sr of snapshot.supplierReturnBucket ?? []) {
    events.push({
      id: `obx-open-sr-${sr.id}`,
      clientUuid: sr.clientUuid ?? `open-sr-${sr.id}`,
      entityType: 'supplier_return',
      entityId: sr.id,
      operation: 'create',
      payload: sr,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: sr.updatedAt ?? now,
      createdAt: sr.createdAt ?? now,
    });
  }

  for (const customer of snapshot.customers ?? []) {
    events.push({
      id: `obx-open-cust-${customer.id}`,
      clientUuid: `open-cust-${customer.id}`,
      entityType: 'customer',
      entityId: customer.id,
      operation: 'create',
      payload: customer,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: customer.updatedAt ?? now,
      createdAt: customer.createdAt ?? now,
    });
  }

  for (const entry of snapshot.khataEntries ?? []) {
    events.push({
      id: `obx-open-ke-${entry.id}`,
      clientUuid: entry.clientUuid ?? `open-ke-${entry.id}`,
      entityType: 'khata_ledger_entry',
      entityId: entry.id,
      operation: 'append',
      payload: entry,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: entry.occurredAt ?? now,
      createdAt: entry.createdAt ?? now,
    });
  }

  for (const movement of snapshot.stockMovements ?? []) {
    events.push({
      id: `obx-open-sm-${movement.id}`,
      clientUuid: movement.clientUuid ?? `open-sm-${movement.id}`,
      entityType: 'stock_movement',
      entityId: movement.id,
      operation: 'delta',
      payload: movement,
      deviceId,
      status: 'pending',
      attempts: 0,
      occurredAt: movement.occurredAt ?? now,
      createdAt: movement.createdAt ?? now,
    });
  }

  return events;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = resolve(args.input);
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf-8'));

  if (Array.isArray(snapshot.sales) && snapshot.sales.length > 0) {
    console.warn(
      `WARNING: Snapshot contains ${snapshot.sales.length} sale(s). Expected 0 test sales in a clean opening export.`,
    );
  }

  const events = buildOpeningEvents(snapshot);
  console.log(`Prepared ${events.length} idempotent opening event(s) from ${inputPath}`);

  if (args.dryRun) {
    console.log('Dry run complete — no network requests sent.');
    return;
  }

  const baseUrl = args.apiUrl.replace(/\/+$/, '');
  if (!baseUrl || !args.apiKey) {
    console.error('Error: SYNC_API_URL (--url) and SYNC_API_KEY (--key) are required.');
    process.exit(1);
  }

  let totalAccepted = 0;
  let totalDeduplicated = 0;
  let totalRejected = 0;

  for (let i = 0; i < events.length; i += args.batchSize) {
    const batch = events.slice(i, i + args.batchSize);
    const res = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': args.apiKey,
      },
      body: JSON.stringify({ events: batch }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Push failed (${res.status}): ${text}`);
    }

    const summary = await res.json();
    totalAccepted += summary.accepted ?? 0;
    totalDeduplicated += summary.deduplicated ?? 0;
    totalRejected += summary.rejected ?? 0;
    console.log(
      `Batch ${Math.floor(i / args.batchSize) + 1}: accepted=${summary.accepted}, deduplicated=${summary.deduplicated}, rejected=${summary.rejected}`,
    );
  }

  console.log('--- Opening Seed Summary ---');
  console.log(`Accepted:      ${totalAccepted}`);
  console.log(`Deduplicated:  ${totalDeduplicated}`);
  console.log(`Rejected:      ${totalRejected}`);
  if (totalRejected > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[db-seed-opening] Failed:', err);
  process.exit(1);
});
