# Deployment — Dukaan

## One-time setup

```bash
npm i -g vercel
cd /path/to/dukaan-app
vercel --prod
```

Vercel serves the folder as-is (pure static). You get an HTTPS URL like
`https://<name>.vercel.app` — HTTPS is required for Web Bluetooth and the
service worker.

## ⚠️ The one rule that matters

**Bump `VERSION` in `sw.js` on EVERY deploy.**

```js
const VERSION = 'dukaan-v2';   // → 'dukaan-v3', 'dukaan-v4', ...
```

Why: static assets are served cache-first from a cache keyed by `VERSION`.
If you deploy new files without bumping, already-installed phones keep serving
the old assets indefinitely. Pages are network-first so HTML updates arrive,
but stale assets + fresh HTML can break each other. Bump = clean swap.

The good news: users never see a broken half-update. New service workers wait;
the app shows a "New version available" bar and swaps only when the user taps
Reload.

## Deploy checklist

1. Bump `VERSION` in `sw.js`
2. Update the version string on the Settings footer in `index.html`
3. `node --check sw.js` + extract/`node --check` the inline app script
4. `vercel --prod`
5. Open the production URL once; confirm the update bar appears on a device
   with the previous install (if iterating) and Reload works

## Installing on the shop phone (Android)

1. Open the production URL in Chrome
2. Menu (⋮) → **Add to Home screen**
3. Launches fullscreen with no browser UI; works offline after first load

## Printer setup (on site)

1. Buy a printer whose listing says **Bluetooth 4.0 / BLE** — classic-Bluetooth-only
   printers cannot be reached by any browser
2. Turn the printer on, keep it near the phone
3. Dukaan → Settings → Printer → **Connect** → pick it from the popup
4. Tap **Test print**
5. If nothing prints: note the exact model, try again (some models need a
   different BLE service); if still dead, exchange it for another BLE model

## Data & backups

- All data lives only on the phone (per-origin: the Vercel URL is the single
  permanent home — don't mix localhost/file usage once real data flows)
- Weekly habit: Settings → Export backup → save the JSON to Google Drive
- Restore onto any device via Import → Replace

## Rollback

Redeploy the previous code with its previous `VERSION` value restored.
Because pages are network-first, the rollback reaches devices as soon as they
open the app online.
