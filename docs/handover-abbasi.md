# Abbasi Karyana Store & General Store — Handover Playbook

Practical go-live guide for **Ahmed** covering local hardware testing, clean data cutover, free-tier sync deployment, store transfer, and final 5-point QA sign-off.

---

## 1. Test Locally on Ahmed's Laptop (SP 8600 + PTP 90)

### Start Services
```powershell
# 1) Install & build shared package
npm install
npm run build --workspace=@abbasi-pos/shared

# 2) Terminal A — Start sync-api (local file fallback ONLY for quick offline dev)
$env:SYNC_STORAGE_MODE="file"
$env:SYNC_API_KEY="local-dev-key"
npm run build --workspace=@abbasi-pos/sync-api
npm run start --workspace=@abbasi-pos/sync-api

# 3) Terminal B — Start POS Desktop (http://localhost:3000)
$env:NEXT_PUBLIC_SYNC_API_URL="http://localhost:4000"
npm run dev --workspace=@abbasi-pos/pos-desktop
```

### Hardware Check: Speedex SP 8600 (USB HID Barcode Scanner)
1. Plug the **Speedex SP 8600** into USB — no extra drivers are needed (HID keyboard mode).
2. Confirm the scanner is configured to send **Enter (`CR`)** suffix after each scan.
3. Open `http://localhost:3000`. The scan input is auto-focused (press `F1` anytime to refocus).
4. Scan any packaged product barcode twice → verify:
   - First scan plays a chime and adds qty `1`.
   - Second scan increments qty to `2` without losing focus.
5. Verify loose PLU lookup: type `101` (`Cheeni / Sugar`) and press `Enter`.

### Hardware Check: PTP 90 Thermal Printer (58mm / 80mm)
1. Connect PTP 90 via USB/Bluetooth and set it as default printer in Windows Settings.
2. Paper width setting: toggle **`58mm`** or **`80mm`** in the POS top bar to match the installed roll.
3. Complete a test cash bill and click **Print Receipt (PTP 90)** (or press `F8`):
   - In the browser print dialog, set **Margins: None** and **Scale: 100%**.
   - Verify store header, invoice number, item totals, and Khata update are **not clipped** on the right edge.
   - Optional raw bridge check: click **Download ESC/POS (`.escpos`)** to verify binary output.

---

## 2. Export Clean Opening Stock & Khata Balances (Strip Test Bills)

Before handing over to the store owner, remove all dummy test sales, held bills, and stale outbox events while keeping **exact opening stock** and **verified customer Khata balances**:

1. In `apps/pos-desktop`, click **Backup JSON** in the top bar (saves e.g. `abbasi-pos-backup-YYYY-MM-DDTHH-MM-SS.json` into Downloads).
2. Copy that file into `./backups/staging-backup.json`.
3. Run the repeatable migration script (non-destructive **default**: expired batches move into `supplierReturnBucket` with status `pending_return` and `availableQty = 0` for checkout):
   ```powershell
   npm run build --workspace=@abbasi-pos/shared
   npm run migrate:export -- `
     --input ./backups/staging-backup.json `
     --output ./backups/abbasi-opening-clean.json `
     --csv ./backups/abbasi-opening-verify.csv
   ```
   *(Use `--keep-expired-in-bucket` explicitly if desired — it is enabled by default. Only pass `--archive-expired` if you intentionally want to omit expired batches from the active snapshot.)*
4. Review the printed summary and open `abbasi-opening-verify.csv` in Excel/Sheets with the store owner to confirm:
   - `Stripped test sales` > 0 (and `sales: []` in the output JSON).
   - Every product's **sellable** opening quantity matches the shelf count (expired qty excluded).
   - Every expired batch appears under `SUPPLIER RETURN BUCKET` with `pending_return`.
   - Every customer's opening Khata balance matches the paper register.

> Re-run the exact same command anytime counts change during cutover — it is 100% deterministic and creates fresh idempotent `clientUuid`s.

---

## 3. Deploy `apps/sync-api` with Neon / PostgreSQL + Custom Domain

`apps/sync-api` uses only Node 20+ built-ins, `pg`, and `@abbasi-pos/shared` (zero heavy framework overhead). **Production requires PostgreSQL/Neon (`DATABASE_URL`)** — local JSON storage is only used when `SYNC_STORAGE_MODE=file` is explicitly set.

### Step A: Create a Free Neon / PostgreSQL Database
1. Sign up at [neon.tech](https://neon.tech) and create a project (`abbasi-pos`).
2. Copy the pooled connection string (`sslmode=require`).
3. No manual SQL migration step is required: `PgSyncStore.ensureSchema()` automatically creates all idempotent tables (`sync_processed_events`, `sync_products`, `sync_batches`, `sync_supplier_returns`, `sync_customers`, `sync_sales`, `sync_khata_entries`, `sync_stock_movements`, `sync_daily_snapshots`) on startup.

### Step B: Hosting Settings (Render / Railway / Koyeb / Fly)
- **Root Directory**: repo root (`abbasi-pos`)
- **Build Command**: `npm install && npm run build --workspace=@abbasi-pos/shared && npm run build --workspace=@abbasi-pos/sync-api`
- **Start Command**: `npm run start --workspace=@abbasi-pos/sync-api`
- **Health Check Path**: `/api/health`
- **Environment Variables**:
  - `SYNC_STORAGE_MODE`: `postgres`
  - `DATABASE_URL`: `postgresql://USER:PASSWORD@ep-your-neon-host.neon.tech/abbasi_pos?sslmode=require`
  - `SYNC_API_KEY`: generate a strong random secret (`openssl rand -hex 32`)
  - `CORS_ORIGIN`: strict origin e.g. `https://pos.abbasistore.pk` (**never `*` in production**)

### Custom Domain & HTTPS
1. Add a `CNAME` record (e.g. `sync.abbasistore.pk` → provider target hostname).
2. Enable automatic TLS/HTTPS in the hosting dashboard.
3. Test public health: `curl https://sync.abbasistore.pk/api/health` → expect `{"status":"ok",...}`.

### Nightly Stock Snapshot Job & Cold Starts
- Free-tier backends sleep after idle periods (15–45s cold start). The desktop POS **always saves locally first** and never blocks checkout.
- Schedule a nightly job (GitHub Actions / cron-job.org) at `18:55 UTC` (`23:55 PKT`):
  1. `GET https://sync.abbasistore.pk/api/health` (wakes container)
  2. `POST https://sync.abbasistore.pk/api/snapshots/daily` with header `x-api-key: <SYNC_API_KEY>`

---

## 4. Transfer to Store Owner's Laptop & Install Mobile APK

### Store Owner's Laptop (`apps/pos-desktop`)
1. Copy the repository (excluding `node_modules` and `.env`) to the owner's laptop.
2. Create `.env` from `.env.example` and fill in `SYNC_API_URL`, `NEXT_PUBLIC_SYNC_API_URL`, `SYNC_API_KEY`, `STORE_NAME`, `NEXT_PUBLIC_STORE_NAME`, `RECEIPT_WIDTH`, `NEXT_PUBLIC_RECEIPT_WIDTH` (`58mm` or `80mm`), and `NEXT_PUBLIC_OWNER_OVERRIDE_PIN`.
3. Install & build production desktop app:
   ```powershell
   npm install
   npm run build --workspace=@abbasi-pos/shared
   npm run build --workspace=@abbasi-pos/pos-desktop
   npm run start --workspace=@abbasi-pos/pos-desktop
   ```
4. Pair the **Speedex SP 8600** scanner and **PTP 90** printer on the counter laptop.
5. Import the clean `./backups/abbasi-opening-clean.json` opening snapshot (verify via the POS top bar `Low Stock` / `Expiry` banners and `Outbox: 0`).
6. Keep a desktop shortcut pointing to `http://localhost:3000` and confirm **Backup JSON** works on the owner's laptop.

### Store Owner's Android Phone (`apps/khata-mobile` APK)
1. Build the sideloadable Android `.apk` using the preconfigured `preview` EAS profile:
   ```powershell
   cd apps/khata-mobile
   npx eas-cli build --platform android --profile preview
   ```
2. Download the generated `.apk` onto the owner's Android phone and allow **Install unknown apps** for the browser/file manager.
3. Open **Abbasi Khata** → go to **Sync** tab:
   - Enter `Sync API Base URL`: `https://sync.abbasistore.pk`
   - Enter `API Key`: exact same `SYNC_API_KEY`
   - Tap **Save Config** → **Sync Now** (or pull down to refresh on any tab).
4. Toggle **Light / Dark** mode as preferred.

---

## 5. 5-Point End-to-End QA Checklist (Sign-Off)

Complete every check on the **actual store hardware** before leaving the counter:

| # | Test Case | Steps | Expected Result | Pass / Fail |
| --- | --- | --- | --- | --- |
| 1 | **Barcode Scan (SP 8600)** | Focus scan bar (`F1`), scan a packaged item barcode twice. | Audio chime plays; item added with qty `1`, then incremented to `2`; stock badge updates. | ☐ |
| 2 | **PLU Loose Packet** | Type `101` + `Enter`, set qty `2`, select pack note `2kg loose`. | Correct loose item added with fractional/kg total and `2kg loose` note visible in cart. | ☐ |
| 3 | **PTP 90 Thermal Print** | Print completed bill (`F8`) on installed `58mm`/`80mm` roll. | Header, invoice #, items, pack note, batch/expiry note, and totals print clearly with **no right-edge clipping**. | ☐ |
| 4 | **Credit Sale → Khata Debit → Mobile Recovery** | Press `F4`, bill a test customer on Khata; open **Abbasi Khata** app, sync, inspect customer ledger, record partial **Payment Recovery** (`credit`). | Receipt shows `Prev → New` balance; mobile ledger reflects debit; recovery reduces running balance accurately. | ☐ |
| 5 | **Offline Mode & Safe Sync** | Disconnect Wi-Fi/internet, complete 1 cash bill on POS and 1 recovery on mobile. Reconnect and sync both. | Neither app blocks or loses data offline; `Outbox` count increments then drops to `0` on sync; retrying push causes **0 duplicates** in Postgres. | ☐ |
| 6 | **Supplier Returns / Expired Bucket** | Open **Returns** in POS and **Inventory → Returns** on mobile; attempt to sell an expired-only batch on POS without PIN, then click **Mark Returned** on the bucket entry. | Expired batch is blocked from checkout (`availableQty = 0`) unless owner PIN override is entered; **Mark Returned** updates status to `returned_to_supplier` and queues sync. | ☐ |

### Handover Sign-Off
- **Date**: `____ / ____ / 202__`
- **Handed over by (Ahmed)**: `_________________________`
- **Accepted by (Store Owner)**: `_________________________`
- **Verified Opening Receivable (PKR)**: `_________________________`
- **Clean Backup File Saved At**: `_________________________`
