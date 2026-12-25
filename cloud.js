// Automatic private copy. The key is on the phone, in the recovery link,
// and in one spare file that only someone signed in to the Vercel account can open.
const LS = localStorage, ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const EVERY = 20 * 60e3, PER_DAY = 40;             // keeps well inside Vercel's free monthly allowance

export const newKey = () => [...crypto.getRandomValues(new Uint8Array(32))].map(b => ABC[b & 31]).join('');   // 160 bits
export const cleanKey = s => { const k = String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); return k.length === 32 && [...k].every(c => ABC.includes(c)) ? k : null; };

async function derive(key) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), 'HKDF', false, ['deriveKey', 'deriveBits']);
  const p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('galla-copy-1'), info: new TextEncoder().encode(info) });
  const pass = new Uint8Array(await crypto.subtle.deriveBits(p('door'), base, 256));
  return { pass: [...pass].map(b => b.toString(16).padStart(2, '0')).join(''), lock: await crypto.subtle.deriveKey(p('lock'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) };
}
const pipe = (data, s) => new Response(new Blob([data]).stream().pipeThrough(s)).arrayBuffer();
export async function seal(text, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), zip = await pipe(text, new CompressionStream('gzip'));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, (await derive(key)).lock, zip);
  const out = new Uint8Array(12 + body.byteLength); out.set(iv); out.set(new Uint8Array(body), 12); return out;
}
export async function unseal(data, key) {
  const d = new Uint8Array(data), zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, (await derive(key)).lock, d.slice(12));
  return new TextDecoder().decode(await pipe(zip, new DecompressionStream('gzip')));
}

// keepalive lets a copy finish after he leaves the app. Browsers allow it only for small ones.
const call = async (method, q, key, body) => fetch('/api/backup' + q, { method, body, keepalive: body?.byteLength < 6e4, cache: 'no-store', headers: key ? { 'x-galla-key': (await derive(key)).pass } : {} });
// What happened and when, to explain a problem later. Counts and times only: never names, items or amounts.
export function note(e, more) {
  try { const l = JSON.parse(LS.getItem('g2.acts') || '[]'); l.push({ t: Date.now(), e, ...more }); LS.setItem('g2.acts', JSON.stringify(l.slice(-400))); } catch {}
}
export const key = () => LS.getItem('g2.key');
export const waiting = () => !!LS.getItem('g2.dirty');
export const lastCopy = () => +LS.getItem('g2.copied') || 0;
export const recoveryLink = () => `${location.origin}/#key=${key()}`;
// rev goes into both copies, so they can be compared by their last change and not by when they were made
export const changed = () => { const t = Date.now(); LS.setItem('g2.dirty', t); LS.setItem('g2.rev', t); };
const today = () => Math.floor(Date.now() / 864e5);
export const startNewPart = () => LS.setItem('g2.back', 1);
// A day has up to 10 online copies. A new one starts every two hours, after a restore, and whenever items are fewer, half the bills
// are gone or the data looks damaged. So what was there before such a change always stays. The last three are kept for those events.
function place(d, day) {
  let p = null; try { p = JSON.parse(LS.getItem('g2.part')); } catch {}
  const now = Date.now(), c = { items: d.items.length, bills: d.bills.length, sound: isSound(d) }, next = max => ({ day, n: Math.min(p.n + 1, max), t: now, ...c });
  if (p?.day !== day) return { day, n: p ? 0 : 1, t: now, ...c };
  if (LS.getItem('g2.back') || c.items < p.items || c.bills * 2 < p.bills || (p.sound && !c.sound)) return next(9);
  return now - p.t > 2 * 3600e3 && p.n < 6 ? next(6) : { ...p, ...c };
}
const device = () => { let d = LS.getItem('g2.device'); if (!d) LS.setItem('g2.device', d = newKey().slice(0, 12).toLowerCase()); return d; };

// 'off' until a store exists, 'free' when nobody owns it yet, 'taken' when a key is needed
export async function status() { try { const r = await call('GET', '?status'); return r.ok ? (await r.json()).claimed ? 'taken' : 'free' : 'off'; } catch { return 'offline'; } }
export async function turnOn() {
  const k = newKey(), r = await call('POST', '', k);
  if (r.status === 409) throw new Error('The online backup already belongs to a phone. Open the recovery link from that phone.');
  if (!r.ok) throw new Error('Could not reach the online backup. Try again later.');
  LS.setItem('g2.key', k); changed();
}
// Every copy from any phone that used this key, newest first.
export async function copies(k) {
  const r = await call('GET', '', k); if (r.status === 401) throw new Error('This recovery link does not match.'); if (!r.ok) throw new Error('Could not reach the online backup. Check the internet.');
  return (await r.json()).sort((a, b) => b.at - a.at);
}
export async function open(k, c) {
  const f = await call('GET', '?name=' + encodeURIComponent(c.name), k); if (!f.ok) throw new Error('Could not download the backup.');
  const raw = await f.arrayBuffer();
  try { return { at: c.at, data: JSON.parse(await unseal(raw, k)) }; } catch { throw Object.assign(new Error('This backup is damaged. Choose another one.'), { damaged: true }); }
}
export const isEmpty = d => !(d.items || d.products || []).length && !(d.bills || []).length;
const num = Number.isFinite;
// Every item and bill has what it needs. Data that fails this never replaces a good copy.
export const isSound = d => Array.isArray(d?.items) && Array.isArray(d.bills) && new Set(d.items.map(i => i?.id)).size === d.items.length
  && d.items.every(i => i && num(i.id) && typeof i.name === 'string' && i.name.trim() && num(i.price) && i.price >= 0)
  && d.bills.every(b => b && num(b.id) && num(b.ts) && num(b.total) && Array.isArray(b.lines) && b.lines.every(l => l && typeof l.name === 'string' && num(l.price) && num(l.qty)));
// The newest good copy. Damaged and empty ones are passed over; the next best is used only if nothing is good.
export async function find(k) {
  let next = null, bad = null;
  for (const c of await copies(k)) {
    let f; try { f = await open(k, c); } catch (e) { if (!e.damaged) throw e; bad ||= e; continue; }
    if (!isEmpty(f.data) && isSound(f.data)) return f;
    if (!next || (isEmpty(next.data) && !isEmpty(f.data))) next = f;
  }
  if (!next && bad) throw bad;
  return next;
}
export const useKey = k => { LS.setItem('g2.key', k); };

export const settled = at => { LS.setItem('g2.copied', at); LS.removeItem('g2.dirty'); };   // this phone now matches the copy
// Puts the spare recovery link in the store, once for each key.
async function keepSpare(k) { if (LS.getItem('g2.spare') !== k.slice(0, 6) && (await call('PUT', '?spare', k, k)).ok) LS.setItem('g2.spare', k.slice(0, 6)); }

let running = false, again = false;
// Sends a copy when something changed. Quiet on failure: the next bill or the next opening tries again.
export async function sync(makeText, now = false) {
  const k = key(), dirty = +LS.getItem('g2.dirty') || 0; if (!k || !dirty) return false;
  if (running) { again ||= !!now; return false; }
  if (!navigator.onLine) { if (now) note('offline'); return false; }
  const day = today(), [d, c] = (LS.getItem('g2.count') || '0:0').split(':').map(Number), used = d === day ? c : 0;
  // true: he asked. 'soon': opening or leaving the app, which keeps the last 15 of the day for itself
  if (now !== true && (used >= PER_DAY || (!now && (Date.now() - lastCopy() < EVERY || used >= PER_DAY - 15)))) return false;
  running = true;
  try {
    await keepSpare(k);
    const text = await makeText(); if (!text) return false;       // an empty shop never replaces a copy
    const body = await seal(text, k), part = place(JSON.parse(text), day);
    if (await unseal(body, k) !== text) throw new Error('copy 0');                      // never send what cannot be opened again
    let r; for (;; part.n++) {                                                         // 409: the server is keeping an older copy there
      r = await call('PUT', `?name=${device()}/${String(day % 31).padStart(2, '0')}${part.n || ''}`, k, body);
      if (r.status !== 409 || part.n >= 9) break;
    }
    if (!r.ok) throw new Error('copy ' + r.status);
    LS.setItem('g2.part', JSON.stringify(part)); LS.removeItem('g2.back');
    LS.setItem('g2.copied', Date.now()); LS.setItem('g2.count', `${day}:${used + 1}`);
    if (+LS.getItem('g2.dirty') === dirty) LS.removeItem('g2.dirty');
    note('backup'); return true;
  } catch (e) { console.warn(e.message); note('backup failed', { why: /^copy \d+$/.test(e.message) ? e.message : e.name }); return false; }
  finally { running = false; if (again) { again = false; sync(makeText, 'soon'); } }
}
