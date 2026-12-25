# Galla

A small-shop app for one Android phone: items with prices, bills and old bills. Bills go out on WhatsApp as a picture or a message. Works offline.

| File | What it does |
|---|---|
| `app.js` | Screens and taps. The words used for replacements are in `W` at the top |
| `db.js` | Items, bills, replacements, stock log, copies, import from the first Galla |
| `print.js` | Bill picture and message, printer bytes, printer connections |
| `cloud.js` | Locks a copy on the phone and sends it to the online store |
| `api/backup.js`, `lib/backup-api.js` | The online store's only door |
| `sw.js` | Offline use and updates |

## Parts that are switched off
`ON` at the top of `app.js` hides replacements, stock counting, correcting a saved bill, printing, discounts and small extras. Their code and saved data stay. Set one to `true` to bring it back.

## Run, test, release
```bash
npm install
python3 -m http.server 8080
node --test tests/*.test.mjs
```
- **Run `node tools/release.mjs` before every release.** It gives `sw.js` a new version and the fingerprint of every file. Phones update only when `sw.js` changes, and refuse a mix of old and new files. An open app then switches by itself, and an unfinished bill is kept.
- `main` is live. Vercel deploys every push to it.
- Data belongs to the web address it was entered on, so do not enter real data on a preview address.

## Keeping old data working
- Never edit a Dexie `version(n)` in `db.js` that has shipped. Add the next number, with an upgrade if old rows need changing.
- Never rename the `galla2` database, and never write to `galla` (the first app's data).
- `readBackup` must keep reading every older copy. Raise the copy's number only when an older app could not read it safely.

## Rules the code keeps
- A bill never depends on stock. Counting is off until switched on, and an uncounted item's stock is `null`.
- Stock changes only inside a transaction that also writes a log entry.
- Deleting a bill removes it and its log entries for good. It does not move stock. Older daily online copies keep it until their slot is written again, about a month later.
- After every change a second copy goes to localStorage, and an emptied database is filled from it at the next opening. Bills deleted on purpose are not in it. `g2.behind` marks a copy that may be old, and that one is used only after asking. The app also asks when the online copy has later changes (`rev`).
- Online copies: up to 10 a day, kept about a month. A new one starts every two hours, after a restore, and when the data shrinks or looks damaged. The API refuses to replace a copy that is between 30 hours and 25 days old, whatever the phone sends. Restoring passes over empty and damaged copies.
- `g2.acts` records openings, deletions, restores, backups and problems, with counts and times only. It travels in the online copy.
- A phone can lose its database and keep its backup key. The app then offers to restore, never sends an empty copy, and restoring skips empty copies.
- A bill is saved before it is shared or printed. A failed print is never resent on its own.

## The online copy
The live app has its store (`galla-backup`, private, production only). Without a store, `/api/backup` answers 503 and the app hides the feature.

1. For a new project: in Vercel, open the project, then Storage, and create a **private** Blob store connected to it. Redeploy.
2. On the phone: Items, the settings button beside the search box, Turn on. Send the recovery link to someone trusted.

The phone encrypts each copy before sending it. The key is on the phone, in the recovery link, and in `recovery-link.txt` in the store. The API writes that file and can never read it out; only someone signed in to the Vercel account can. So whoever controls that account can read the shop's data.

**Phone and link both lost:** in Vercel, open the project, Storage, the Blob store, and open or download `recovery-link.txt`. Open the link inside it on the new phone.

The first phone to turn it on owns the store. To start over with a new key, first save `recovery-link.txt` (the old copies need it), delete `owner.txt`, then redeploy, because the running app remembers the owner.

## Printing
Bluetooth Classic through Web Serial (Chrome 138+ on Android), Bluetooth LE through Web Bluetooth, or the RawBT app. None has been tried on a real printer yet.
