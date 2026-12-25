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
export const lastCopy = () => +LS.getItem('g2.copied') || 0;
export const recoveryLink = () => `${location.origin}/#key=${key()}`;
// rev goes into both copies, so they can be compared by their last change and not by when they were made
export const changed = () => { const t = Date.now(); LS.setItem('g2.dirty', t); LS.setItem('g2.rev', t); };
const today = () => Math.floor(Date.now() / 864e5);
export const putBackToday = () => LS.setItem('g2.back', today());   // for the rest of this day copies use a second slot, so the day's earlier copy stays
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
  return { at: c.at, data: JSON.parse(await unseal(await f.arrayBuffer(), k)) };
}
export const isEmpty = d => !(d.items || d.products || []).length && !(d.bills || []).length;
// The newest copy that has something in it: a phone that lost its data may have sent an empty one after the good one.
export async function find(k) {
  let first = null;
  for (const c of await copies(k)) { const f = await open(k, c); if (!isEmpty(f.data)) return f; first ||= f; }
  return first;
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
  const day = today(), slot = day % 31 + (+LS.getItem('g2.back') === day ? 31 : 0), [d, c] = (LS.getItem('g2.count') || '0:0').split(':').map(Number), used = d === day ? c : 0;
  // true: he asked. 'soon': opening or leaving the app, which keeps the last 15 of the day for itself
  if (now !== true && (used >= PER_DAY || (!now && (Date.now() - lastCopy() < EVERY || used >= PER_DAY - 15)))) return false;
  running = true;
  try {
    await keepSpare(k);
    const text = await makeText(); if (!text) return false;       // an empty shop never replaces a copy
    const r = await call('PUT', `?name=${device()}/${String(slot).padStart(2, '0')}`, k, await seal(text, k));
    if (!r.ok) throw new Error('copy ' + r.status);
    LS.setItem('g2.copied', Date.now()); LS.setItem('g2.count', `${day}:${used + 1}`);
    if (+LS.getItem('g2.dirty') === dirty) LS.removeItem('g2.dirty');
    note('backup'); return true;
  } catch (e) { console.warn(e.message); note('backup failed', { why: /^copy \d+$/.test(e.message) ? e.message : e.name }); return false; }
  finally { running = false; if (again) { again = false; sync(makeText, 'soon'); } }
}
