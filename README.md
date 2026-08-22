# Dukaan — Shop Billing & Inventory

An offline-first Progressive Web App for small shops: track stock, create rough
bills, and print them on a cheap 58mm Bluetooth thermal printer. All data stays
on the device. No backend, no accounts, no recurring cost.

## Features

- **Bill** — search/tap products to build a bill; unknown items can be registered
  mid-bill (name + price, done in one screen)
- **Stock** — product list with prices and live stock; log Inward (+),
  Outward (−), Replacement (−) movements with notes
- **History** — bills grouped by day with daily totals; tap any bill to view,
  reprint, or **void** it (stock restored, excluded from totals)
- **Printing** — real ESC/POS bytes over Web Bluetooth (Chrome on Android/desktop);
  auto-reconnect, one automatic retry, on-screen preview of exactly what prints
- **Backup** — one-tap JSON export; import can Replace everything or Merge
  alongside current data (IDs remapped, no collisions)
- **PIN lock** — optional client-side deterrent lock
- **Offline** — service worker caches the app shell; works with no internet

## Run locally

```bash
python3 -m http.server 8080
# open http://localhost:8080 in Chrome
```

Localhost is a secure context, so Web Bluetooth printing works from desktop
Chrome too.

## Deploy

See [DEPLOYMENT.md](DEPLOYMENT.md). Short version: `vercel --prod`, then bump
the `VERSION` string in `sw.js` on every future deploy.

## Project structure

| File | Purpose |
|---|---|
| `index.html` | The entire app: UI, logic, database, print module |
| `sw.js` | Service worker (offline-first, network-first for pages) |
| `manifest.json` | PWA manifest (installable, standalone) |
| `dexie.min.js` | Dexie 4, vendored — IndexedDB wrapper, self-hosted |
| `icons/` | App icons (192/512 PNG) |
| `PRODUCT.md` | Product context: users, scope, non-goals, roadmap |
| `ARCHITECTURE.md` | Technical context: data model, printing, known limitations |
| `DEPLOYMENT.md` | Deploy runbook + service worker update rules |

## Requirements & support matrix

| Platform | App | Bluetooth printing |
|---|---|---|
| Android (Chrome) | ✅ Installable PWA | ✅ Yes |
| Windows / Mac / Linux (Chrome/Edge) | ✅ Works | ✅ Yes, if Bluetooth present |
| iPhone / iPad | ✅ App works | ❌ Not possible (iOS blocks raw Bluetooth) |

Printer requirement: a **BLE (Bluetooth 4.0+)** ESC/POS printer. Classic-Bluetooth-only
printers cannot be reached from any browser.

## Documentation map

New here? Read in this order:

1. [PRODUCT.md](PRODUCT.md) — what this is and who it's for
2. [ARCHITECTURE.md](ARCHITECTURE.md) — how it works inside
3. [DEPLOYMENT.md](DEPLOYMENT.md) — how to ship updates safely
