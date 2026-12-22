# Production Handover — Abbasi Karyana Store and General Store

Concise production deployment, migration, backup, and QA reference for **`abbasi-pos`**.

## 1. Required Environment Variables

| Service | Variable | Example / Notes |
| --- | --- | --- |
| `apps/sync-api` (Vercel) | `SYNC_STORAGE_MODE` | `postgres` (never `file` in production) |
| `apps/sync-api` (Vercel) | `DATABASE_URL` | Neon pooled Postgres URI (`?sslmode=require`) |
| `apps/sync-api` (Vercel) | `SYNC_API_KEY` | Strong secret (`openssl rand -hex 32`) |
| `apps/sync-api` (Vercel) | `CORS_ORIGIN` | `http://localhost:3000,https://api-abbasi.codenagar.com` |
| `apps/pos-desktop` | `NEXT_PUBLIC_SYNC_API_URL` | `https://api-abbasi.codenagar.com` |
| `apps/pos-desktop` | `NEXT_PUBLIC_SYNC_API_KEY` | Exact match to `SYNC_API_KEY` |
| `apps/pos-desktop` | `NEXT_PUBLIC_RECEIPT_WIDTH` | `80mm` or `58mm` (PTP 90) |
| `apps/pos-desktop` | `NEXT_PUBLIC_OWNER_OVERRIDE_PIN` | Private 4–6 digit PIN for expired-batch override |
| `apps/pos-desktop` | `NEXT_PUBLIC_ENABLE_DEV_SEED` | `false` (strictly off in production) |
| `apps/khata-mobile` | `EXPO_PUBLIC_SYNC_API_URL` | `https://api-abbasi.codenagar.com` |
| `apps/khata-mobile` | `EXPO_PUBLIC_SYNC_API_KEY` | Exact match to `SYNC_API_KEY` |
| `apps/khata-mobile` | `EXPO_PUBLIC_ENABLE_DEV_SEED` | `false` (strictly off in production) |

## 2. Deployment Commands

### A. Build & Verify Shared + API + Desktop
```powershell
npm install
npm run build --workspace=@abbasi-pos/shared
npm test --workspace=@abbasi-pos/shared
npm run typecheck --workspace=@abbasi-pos/sync-api
npm run build --workspace=@abbasi-pos/sync-api
npm test --workspace=@abbasi-pos/sync-api
npm run typecheck --workspace=@abbasi-pos/pos-desktop
npm run build --workspace=@abbasi-pos/pos-desktop
npm run typecheck --workspace=@abbasi-pos/khata-mobile
```

### B. Deploy `apps/sync-api` on Vercel
1. Import repository in Vercel and set **Root Directory** to `apps/sync-api`.
2. `vercel.json` is preconfigured to build `@abbasi-pos/shared` and `apps/sync-api` and route requests through `api/index.ts`.
3. Add environment variables (`SYNC_STORAGE_MODE`, `DATABASE_URL`, `SYNC_API_KEY`, `CORS_ORIGIN`).
4. Map custom domain `api-abbasi.codenagar.com`.
5. Verify DB health:
   ```powershell
   curl https://api-abbasi.codenagar.com/api/health
   # Expected: {"status":"ok","dbStatus":"ok","storageMode":"postgres",...}
   ```

### C. Clean Opening Data Cutover (No Test Bills)
```powershell
# 1. Strip test sales & move expired batches into supplierReturnBucket
npm run migrate:export -- `
  --input ./backups/staging-backup.json `
  --output ./backups/abbasi-opening-clean.json `
  --csv ./backups/abbasi-opening-verify.csv

# 2. Dry-run idempotent push to production
node scripts/db-seed-opening.mjs --input ./backups/abbasi-opening-clean.json --dry-run

# 3. Seed live Neon PostgreSQL database (safe to re-run)
$env:SYNC_API_URL="https://api-abbasi.codenagar.com"
$env:SYNC_API_KEY="<PRODUCTION_SYNC_API_KEY>"
npm run db:seed-opening -- --input ./backups/abbasi-opening-clean.json
```

### D. Start Desktop POS & Build Mobile APK
```powershell
# Desktop POS (after creating apps/pos-desktop/.env.local)
npm run start --workspace=@abbasi-pos/pos-desktop

# Android APK (sideloadable preview profile)
cd apps/khata-mobile
npx eas-cli build --platform android --profile preview
```

## 3. Backup & Restore

- **Daily Desktop Backup**: Click **Backup JSON** in the POS top bar. Keep backups outside git (`backups/*.json` and `backups/*.csv` are gitignored).
- **Mobile Backup**: Open **Sync** tab → **Share JSON** or **Share CSV** (WhatsApp / Drive / Email).
- **Restore / Re-seed DB**: Run `npm run db:seed-opening -- --input ./backups/<backup>.json` — `clientUuid` deduplication prevents duplicates.
- **Nightly Snapshot Job**: Schedule `POST https://api-abbasi.codenagar.com/api/snapshots/daily` with `x-api-key: <SYNC_API_KEY>` once nightly (`18:55 UTC`).

## 4. 6-Point Production QA Checklist

| # | Check | Expected Result | Pass |
| --- | --- | --- | --- |
| 1 | **Clean Production Boot** | Fresh POS & mobile launch with **zero mock items/customers/sales** when `ENABLE_DEV_SEED` is unset/`false`. | ☐ |
| 2 | **Health & Neon DB** | `GET https://api-abbasi.codenagar.com/api/health` returns `200`, `status: "ok"`, `dbStatus: "ok"`, `storageMode: "postgres"`. | ☐ |
| 3 | **SP 8600 Barcode & Scan-to-Add** | Existing barcode increments qty; unknown barcode opens **Add Product From Scan** and queues to outbox. | ☐ |
| 4 | **PTP 90 / 58mm Receipt Hygiene** | Receipt prints crisp with no trailing feed, no dark-mode inversion, and **no** internal flags (loose/no barcode, expiry near, low stock). | ☐ |
| 5 | **Khata Sale → Mobile Recovery → Sync** | Khata debit updates receipt `Prev → New` balance; mobile records recovery offline; sync reconciles with **0 duplicates**. | ☐ |
| 6 | **Supplier Return Bucket** | Expired batch is blocked from sale (`availableQty = 0`) unless owner PIN override is entered; **Mark Returned** syncs status cleanly. | ☐ |
