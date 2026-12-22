# `@abbasi-pos/khata-mobile`

Executive React Native (Expo) Android companion app for **Abbasi Karyana Store and General Store** — offline-first Khata ledger, inventory & expiry alerts, opening/closing stock audit, and one-tap backup export.

## Features
- **Customer Khata Ledger**: Search customers, running balance per transaction, record payment recovery (`credit`), record manual adjustment (`debit`/`credit` with required reason), queued in local `AsyncStorage` outbox.
- **Inventory & Alerts**: Low-Stock tab (highlighting qty `1–2` amber and `0` red), Expired & Near-Expiry FEFO batches tab, and quick stock/batch receiving form (`StockMovement` delta).
- **Audit & Reports**: Opening vs. Closing stock view, Daily/Monthly sales & Khata summary, invoice drill-down modal, and pull-to-refresh sync with `apps/sync-api`.
- **Export / Backup**: One-tap Share JSON Backup and Share CSV Summary (Android share sheet: WhatsApp, Drive, Email).
- **Light / Dark Mode**: High-contrast executive theme toggle persisted on-device.

## Commands

```powershell
# Install mobile dependencies (Expo SDK 53 / React 19)
npm install --workspace=@abbasi-pos/khata-mobile

# Run with Expo Go / Android emulator
npm run start --workspace=@abbasi-pos/khata-mobile

# Build sideloadable Android APK via EAS
cd apps/khata-mobile
npx eas-cli build --platform android --profile preview
```
