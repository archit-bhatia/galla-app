# Product Context — Dukaan

## What it is

Dukaan is a single-purpose Progressive Web App for small shopkeepers who
currently track inventory and write bills on paper. It runs entirely on one
phone, works without internet, and prints physical bills on a cheap Bluetooth
thermal printer.

## Who it's for

- Small shop owners (one shop, one phone, often one person doing everything)
- Emerging-market contexts: unreliable power/connectivity, Android-first,
- Non-technical users: every core flow must be reachable in one or two taps

The app is deliberately generic (any shop name/details are configured in
Settings) so any shopkeeper can use it, not one specific person.

## v1 scope (shipped)

1. Saved product list — name, price, current stock (sold in "sets")
2. Bill creation by tapping products; prices auto-fill; new products can be
   registered mid-bill without leaving the bill screen
3. Stock movements — inward (+), outward (−), replacement (−, warranty-type);
   sales happen through bills and decrement stock atomically
4. Rough-bill printing via Web Bluetooth → raw ESC/POS bytes to a 58mm BLE
   thermal printer
5. History — bills grouped by day with daily totals
6. **Bill void** — a mistaken bill can be voided: stock is restored, a reversal
   movement is logged, and the bill is excluded from all totals while remaining
   viewable/printable with a VOID stamp for records
7. All data stored locally (IndexedDB via Dexie). No backend, no accounts.
8. One-tap JSON export / import as the backup mechanism

## Explicit non-goals for v1 (deliberate decisions, not oversights)

- No GST/tax calculation — rough bills only
- No customer database / khata / credit tracking
- No multi-user or device-to-device sync
- English-only UI (owner preference; Hinglish acceptable informally)
- No barcode scanning, no analytics, no reporting beyond daily totals

## Constraints that shaped the product

- Must work fully offline — power cuts and dead zones are normal
- Printing must work from Chrome on Android (Web Bluetooth); iOS cannot do
  Bluetooth printing at all — accepted platform limitation
- Zero recurring cost — static hosting on a free tier
- Target hardware is a ~₹2,000 generic 58mm BLE thermal printer

## Roadmap candidates (unordered, not committed)

1. Stock reconciliation report (physical count vs recorded, drift spotting)
2. Reminder/scheduled prompt to export backups
3. Multiple saved "shop profiles" on one device
4. Optional cloud sync (would change the security model — needs design)
