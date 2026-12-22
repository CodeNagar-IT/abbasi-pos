import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it, before, after } from 'node:test';
import { createSyncHandler } from '../dist/handler.js';
import { SyncStore } from '../dist/store.js';

const API_KEY = 'test-sync-api-key-123';

let server;
let baseUrl;

before(async () => {
  const store = new SyncStore(null); // in-memory for clean isolated tests
  const handler = createSyncHandler({ store, apiKey: API_KEY });
  server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('sync-api integration', () => {
  it('exposes public /api/health without requiring API key', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'abbasi-sync-api');
  });

  it('rejects unauthenticated requests to /api/sync/push and /api/sync/pull', async () => {
    const res = await fetch(`${baseUrl}/api/sync/pull`);
    assert.equal(res.status, 401);

    const bad = await fetch(`${baseUrl}/api/sync/pull`, {
      headers: { 'x-api-key': 'wrong-key' },
    });
    assert.equal(bad.status, 403);
  });

  it('deduplicates OutboxEvent[] retries idempotently by clientUuid', async () => {
    const events = [
      {
        id: 'obx-p1',
        clientUuid: 'uuid-prod-1',
        entityType: 'product',
        entityId: 'p1',
        operation: 'create',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-21T10:00:00.000Z',
        createdAt: '2026-12-21T10:00:00.000Z',
        payload: {
          id: 'p1',
          name: 'Cheeni Loose',
          pluCode: '101',
          unit: 'kg',
          isLooseItem: true,
          unitPricePaisa: 15500,
          reorderLevel: 2,
          trackExpiry: false,
          isActive: true,
          metadataUpdatedAt: '2026-12-21T10:00:00.000Z',
          createdAt: '2026-12-21T10:00:00.000Z',
          updatedAt: '2026-12-21T10:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
      {
        id: 'obx-c1',
        clientUuid: 'uuid-cust-1',
        entityType: 'customer',
        entityId: 'c1',
        operation: 'create',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-21T10:00:00.000Z',
        createdAt: '2026-12-21T10:00:00.000Z',
        payload: {
          id: 'c1',
          name: 'Tariq',
          creditLimitPaisa: 500000,
          isActive: true,
          metadataUpdatedAt: '2026-12-21T10:00:00.000Z',
          createdAt: '2026-12-21T10:00:00.000Z',
          updatedAt: '2026-12-21T10:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
      {
        id: 'obx-k1',
        clientUuid: 'uuid-ke-1',
        entityType: 'khata_ledger_entry',
        entityId: 'ke1',
        operation: 'append',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-22T09:00:00.000Z',
        createdAt: '2026-12-22T09:00:00.000Z',
        payload: {
          id: 'ke1',
          clientUuid: 'uuid-ke-1',
          customerId: 'c1',
          entryType: 'debit',
          amountPaisa: 31000,
          occurredAt: '2026-12-22T09:00:00.000Z',
          createdAt: '2026-12-22T09:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
    ];

    const first = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
      },
      body: JSON.stringify({ events }),
    });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.accepted, 3);
    assert.equal(firstBody.deduplicated, 0);

    // Retry the exact same batch: all 3 should deduplicate safely
    const retry = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(events),
    });
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.accepted, 0);
    assert.equal(retryBody.deduplicated, 3);
  });

  it('supports incremental /api/sync/pull?since=... with derived customer balances', async () => {
    const full = await fetch(`${baseUrl}/api/sync/pull`, {
      headers: { 'x-api-key': API_KEY },
    });
    assert.equal(full.status, 200);
    const body = await full.json();
    assert.equal(body.products.length, 1);
    assert.equal(body.customers.length, 1);
    assert.equal(body.customers[0].balancePaisa, 31000);
    assert.equal(body.auditSummaries.totalKhataReceivablePaisa, 31000);

    const inc = await fetch(
      `${baseUrl}/api/sync/pull?since=2026-12-22T00:00:00.000Z`,
      { headers: { 'x-api-key': API_KEY } },
    );
    const incBody = await inc.json();
    assert.equal(incBody.products.length, 0); // created 2026-12-21
    assert.equal(incBody.khataEntries.length, 1); // created 2026-12-22
  });

  it('records and retrieves accurate daily stock snapshots', async () => {
    const movements = [
      {
        id: 'obx-sm0',
        clientUuid: 'uuid-sm-0',
        entityType: 'stock_movement',
        entityId: 'sm0',
        operation: 'delta',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-21T08:00:00.000Z',
        createdAt: '2026-12-21T08:00:00.000Z',
        payload: {
          id: 'sm0',
          clientUuid: 'uuid-sm-0',
          productId: 'p1',
          deltaQuantity: 10,
          reason: 'opening_stock',
          occurredAt: '2026-12-21T08:00:00.000Z',
          createdAt: '2026-12-21T08:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
      {
        id: 'obx-sm1',
        clientUuid: 'uuid-sm-1',
        entityType: 'stock_movement',
        entityId: 'sm1',
        operation: 'delta',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-22T08:00:00.000Z',
        createdAt: '2026-12-22T08:00:00.000Z',
        payload: {
          id: 'sm1',
          clientUuid: 'uuid-sm-1',
          productId: 'p1',
          deltaQuantity: 5,
          reason: 'purchase',
          occurredAt: '2026-12-22T08:00:00.000Z',
          createdAt: '2026-12-22T08:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
      {
        id: 'obx-sm2',
        clientUuid: 'uuid-sm-2',
        entityType: 'stock_movement',
        entityId: 'sm2',
        operation: 'delta',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-22T12:00:00.000Z',
        createdAt: '2026-12-22T12:00:00.000Z',
        payload: {
          id: 'sm2',
          clientUuid: 'uuid-sm-2',
          productId: 'p1',
          deltaQuantity: -3,
          reason: 'sale',
          occurredAt: '2026-12-22T12:00:00.000Z',
          createdAt: '2026-12-22T12:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
      {
        id: 'obx-sm3',
        clientUuid: 'uuid-sm-3',
        entityType: 'stock_movement',
        entityId: 'sm3',
        operation: 'delta',
        deviceId: 'pos-1',
        status: 'pending',
        attempts: 0,
        occurredAt: '2026-12-22T15:00:00.000Z',
        createdAt: '2026-12-22T15:00:00.000Z',
        payload: {
          id: 'sm3',
          clientUuid: 'uuid-sm-3',
          productId: 'p1',
          deltaQuantity: -1,
          reason: 'adjustment',
          occurredAt: '2026-12-22T15:00:00.000Z',
          createdAt: '2026-12-22T15:00:00.000Z',
          deviceId: 'pos-1',
        },
      },
    ];

    await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY },
      body: JSON.stringify({ events: movements }),
    });

    const snapRes = await fetch(`${baseUrl}/api/snapshots/daily`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY },
      body: JSON.stringify({ date: '2026-12-22' }),
    });
    assert.equal(snapRes.status, 200);
    const snap = await snapRes.json();
    assert.equal(snap.count, 1);
    assert.deepEqual(
      {
        opening_stock: snap.rows[0].opening_stock,
        purchases_qty: snap.rows[0].purchases_qty,
        sales_qty: snap.rows[0].sales_qty,
        adjustments_qty: snap.rows[0].adjustments_qty,
        closing_stock: snap.rows[0].closing_stock,
      },
      {
        opening_stock: 10,
        purchases_qty: 5,
        sales_qty: 3,
        adjustments_qty: -1,
        closing_stock: 11,
      },
    );

    const getRes = await fetch(`${baseUrl}/api/snapshots/daily?date=2026-12-22`, {
      headers: { 'x-api-key': API_KEY },
    });
    assert.equal(getRes.status, 200);
  });
});
