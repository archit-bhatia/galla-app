# Architecture — Dukaan

## Stack

- Single `index.html`: all UI, logic, database access, and the print module.
  Vanilla JS, no build step, no framework.
- Storage: IndexedDB via Dexie 4 (`dexie.min.js` vendored — no CDN at runtime).
- Service worker (`sw.js`): offline-first with sane update semantics (below).
- `manifest.json` for installability; icons generated programmatically.

## Data model (Dexie, schema v1)

```
products:  ++id, name               { name, price(r2), stock, createdAt }
bills:     ++id, ts                 { ts, items:[{productId,name,price,qty}], total(r2), voided?, voidedTs? }
movements: ++id, ts, productId      { ts, productId, productName, type:'sale|in|out|rep|void', qty, note }
```

- Bills store **snapshots** of name/price at sale time — editing a product never
  rewrites history. `items[].productId` is a soft reference only.
- Sales decrement stock and log a `'sale'` movement inside one Dexie transaction
  (`db.transaction('rw', products, bills, movements)`), so partial failure cannot
  produce a bill without stock deduction or vice versa.
- **Voiding** runs in one transaction too: restores stock per item (skipping
  deleted products), logs a `'void'` movement (+qty), and sets `voided: true`
  on the bill. Voided bills are excluded from today/daily totals and rendered
  struck-through; reprinting them adds a printed `*** VOID ***` stamp.
- Settings live in `localStorage` (`dk_set` JSON: shop name/phone/address/
  footer, PIN hash). They are not part of DB transactions.

## Money handling

All monetary values pass through `r2()` (round-half-away-from-zero to 2 decimals,
epsilon-guarded) at computation and storage points: product price on save,
line totals, bill total, daily sums. Prices are still JS numbers internally;
`r2()` is the single gate that keeps float drift out of persisted values.

## Printing pipeline

1. `buildBill(bill)` → `{ text, bytes }`. `text` is the monospace preview shown
   in the dialog; `bytes` is the ESC/POS payload.
2. Payload: init (`ESC @`), centered double-height shop header, item lines,
   emphasized total, footer, feed (`ESC d 4`) past the manual tear bar.
   No cut command is sent — 58mm portable printers have a serrated tear bar,
   not an auto-cutter, and some budget firmware mishandles `GS V`.
3. All strings pass through `san()`: ₹→Rs., smart quotes/dashes normalized,
   anything outside printable ASCII stripped. Cheap thermal firmware usually
   lacks Devanagari glyphs — non-ASCII names would print as garbage, so they are
   deliberately reduced to ASCII (documented fidelity gap; use English letters
   for anything that must print correctly).
4. Transport: Web Bluetooth. `requestDevice({acceptAllDevices:true,
   optionalServices:[common ESC/POS-over-BLE UUIDs]})`, then walk primary
   services and use the first writable characteristic. Bytes go out in 20-byte
   chunks sequentially (BLE MTU-safe) with an occasional breather.
5. Reconnect: device id in `localStorage`; silent reconnect via
   `getDevices()` on app open and before each print; exactly one automatic
   retry (reconnect + resend) per print attempt.

Known transport limits (accepted for v1):
- Printers exposing only vendor-specific services not in `optionalServices`
  will fail to connect — Web Bluetooth spec blocks un-opted services.
- No printer status feedback (out-of-paper etc. is invisible).

## Service worker & updates

`sw.js` uses `VERSION = 'dukaan-vN'`:

- Pages (`mode === 'navigate'`): **network-first**, cache fallback → users get
  new HTML immediately when online; offline still works.
- Static assets: cache-first + runtime caching.
- New versions install but **wait**. The page detects `reg.waiting` /
  `updatefound → installed` and shows a "New version available" bar; tapping
  Reload posts `SKIP_WAITING`, and `controllerchange` reloads the page. A user
  mid-bill is never hot-swapped.

> Rule: bump `VERSION` on every deploy (see DEPLOYMENT.md), otherwise stale
> asset caches persist.

## Security posture

- There is no server; nothing to breach remotely. All data stays in the
  browser origin.
- PIN lock = SHA-256 hash in `localStorage`, checked client-side, unlocked via
  `sessionStorage` flag. It is a deterrent against casual pickup, not real
  security — the phone's OS lock screen is the actual protection. Documented
  in-app.
- Backup files contain no PIN hash. User strings are escaped (`esc()`) or set
  via `textContent`; no raw user input is interpolated into HTML.

## Import/export design

- Export: `{ v:2, exportedAt, settings(without PIN), products, bills, movements }`.
- Import offers two modes:
  - **Replace**: clears all three tables, `bulkAdd`s the backup verbatim
    (original IDs preserved). Restores exact state.
  - **Merge**: inserts everything under **new** auto-increment IDs (no ID
    collisions by construction), remapping `movements.productId` and
    `items[].productId` through the old→new product map (missing products →
    `null`). Two-way sync it is not; it's additive restore, safe by design.

## Known limitations (honest list)

1. Printer support is statistical, not guaranteed — fixed UUID opt-in list,
   ASCII-only output, no status channel. Untested against real hardware.
2. History renders last 500 bills / last 25 movements (silently truncated).
3. Negative stock allowed (with confirm) — intentional; reconciliation report
   is future work.
4. PIN is bypassable by anyone with devtools knowledge.
5. `<dialog>` used without fallback (Chrome target only — fine for v1).
6. Zero automated tests; verification is syntax-check + HTTP smoke test +
   manual reading.
7. Single-file architecture will strain past ~2x current features.
