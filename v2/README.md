# Galla 2

A small-shop app for one Android phone: bills, stock, prices and printed estimates. No account, no server, works offline.
It lives beside the first version (the repository root), which is unchanged.

| File | What it does |
|---|---|
| `app.js` | Screens and taps |
| `db.js` | Items, bills, stock log, backup, import from the first Galla |
| `print.js` | Receipt layout, ESC/POS bytes, printer connections |
| `sw.js` | Offline use |

## Rules the code keeps
- Stock counting is off until switched on in Settings. Until an item is counted its stock is `null`, and bills leave it alone.
- Stock only changes inside a transaction that also writes a log entry.
- A bill is saved before it is printed. A failed print is never resent on its own, because that could print it twice.
- Plain English bills print as text. Any other script prints as a picture, so the printer needs no special fonts.

## Printer connections
1. **Bluetooth**: Bluetooth Classic through Web Serial. Needs Chrome 138+ on Android. Pair the printer in Android settings first.
2. **Bluetooth LE**: Web Bluetooth.
3. **RawBT app**: hands the bill to the RawBT Android app.

None of these has been tried on a real printer yet.

## Run, test, release
```bash
python3 -m http.server 8080     # from the repository root, then open http://localhost:8080/v2/
node --test v2/tests/*.test.mjs
```
Change `VERSION` in `sw.js` on every release, or installed phones keep the old files.
Data belongs to the web address it was entered on, so do not enter real data on a preview address.
