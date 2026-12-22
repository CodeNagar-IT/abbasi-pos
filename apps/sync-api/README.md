# `@abbasi-pos/sync-api`

Lightweight, zero-framework, free-tier-friendly synchronization service for **Abbasi Karyana Store and General Store** POS & Khata.

Runs on Node.js 20+ using only built-in modules (`node:http`, `node:crypto`, `node:fs`) and `@abbasi-pos/shared`. Cold starts take milliseconds, memory footprint is tiny, and the request handler (`createSyncHandler`) can run standalone or inside serverless adapters behind a custom domain.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SYNC_API_KEY` | Yes | — | Shared secret for `x-api-key` or `Authorization: Bearer <key>` |
| `PORT` | No | `4000` | HTTP listen port |
| `HOST` | No | `0.0.0.0` | Bind interface |
| `SYNC_DB_PATH` | No | `./data/sync-state.json` | Relative path for atomic JSON persistence |
| `CORS_ORIGIN` | No | `*` | Allowed CORS origin for desktop/mobile clients |

> Zero hardcoded machine paths. On stateless serverless tiers, replace `SyncStore` with PostgreSQL/Supabase/Turso while keeping the same `createSyncHandler` interface.

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Liveness & cold-start warmup ping (`status`, `uptimeSeconds`, counts) |
| `POST` | `/api/sync/push` | API Key | Batch push `OutboxEvent[]` with `clientUuid` / `client_uuid` idempotency |
| `GET` | `/api/sync/pull?since=ISO` | API Key | Incremental pull of products, batches, customer balances, ledger, stock & audit summaries |
| `POST` | `/api/snapshots/daily` | API Key | Computes & records daily stock snapshot (`opening_stock`, `purchases_qty`, `sales_qty`, `adjustments_qty`, `closing_stock`) |
| `GET` | `/api/snapshots/daily?date=YYYY-MM-DD` | API Key | Fetches the recorded daily stock snapshot for a date |

## Cold-Start Handling (Free-Tier Hosting)

Free-tier hosts (Render Free, Koyeb, Fly scale-to-zero, serverless functions) may sleep after 10–15 minutes of inactivity and take **15–45 seconds** to wake up on the first request.

**The desktop POS (`apps/pos-desktop`) must never block checkout on a sleeping backend:**

1. **Local-first write always succeeds first**: Every sale, Khata entry, and stock delta commits to local IndexedDB/SQLite and appends an `OutboxEvent` with a unique `clientUuid`. Billing continues at full speed even if `sync-api` is asleep or offline.
2. **Non-blocking warmup ping on startup**: When `apps/pos-desktop` boots and detects `navigator.onLine`, fire a background `GET /api/health` request with a **45s timeout** (do not await it in the UI render path). This wakes the sleeping container while the cashier begins scanning.
3. **Background outbox flush with backoff**:
   - Flush pending outbox events in small batches (e.g., 25–50 events) via `POST /api/sync/push`.
   - Use an `AbortController` timeout (10s normally, 45s on the first attempt after idle).
   - On timeout/502/503, keep events as `pending` and retry with exponential backoff (`15s → 30s → 60s → 5m`, capped).
4. **Safe idempotent retries**: If the server processed a batch just before the HTTP connection timed out, retrying the same events is completely safe because `/api/sync/push` deduplicates by `clientUuid` and returns `status: "duplicate"`, allowing the client to mark them `synced`.
5. **Nightly stock snapshot cron**: Schedule a free GitHub Actions workflow or cron pinger to wake `/api/health` first, then `POST /api/snapshots/daily` once per night (e.g., `23:55 PKT` / `18:55 UTC`).

## Run Locally

```powershell
$env:SYNC_API_KEY="dev-secret-key"
npm run build --workspace=@abbasi-pos/sync-api
npm run start --workspace=@abbasi-pos/sync-api
```
