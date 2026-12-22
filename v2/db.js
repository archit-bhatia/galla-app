// All stored data. Every change to stock goes through a transaction that also writes a log entry.
// An item's stock is null until someone counts it. Bills never need a count, and never create one.
import { round2, billTotals } from './print.js';

const Dexie = globalThis.Dexie;
export const db = new Dexie('galla2');
db.version(1).stores({ items: '++id, name', bills: '++id, ts', log: '++id, ts, itemId' });

/* ---------- small settings (localStorage) ---------- */
const read = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };
export const shop = read('g2.shop', { name: '', phone: '', address: '', title: 'ESTIMATE', footer: 'Thank you! Visit again.', paper: 58, printer: '', autoPrint: true, stock: false });
export const saveShop = p => { Object.assign(shop, p); localStorage.setItem('g2.shop', JSON.stringify(shop)); };
const blank = () => ({ lines: [], discount: 0, customer: '' });
export const draft = read('g2.draft', blank());       // the unfinished bill survives a call, a crash or a dead battery
export const saveDraft = () => localStorage.setItem('g2.draft', JSON.stringify(draft));
export const clearDraft = () => { Object.assign(draft, blank()); saveDraft(); };
export const lastBackup = () => +localStorage.getItem('g2.backup') || 0;
export const markBackup = () => localStorage.setItem('g2.backup', Date.now());

/* ---------- items ---------- */
export const allItems = async () => (await db.items.toArray()).filter(i => !i.hidden)
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

export function addItem({ name, price, cost = 0, stock = null, low = 5 }) {
  return db.transaction('rw', db.items, db.log, async () => {
    const id = await db.items.add({ name, price: round2(price), cost: round2(cost), stock: stock == null ? null : round2(stock), low, faulty: 0, sold: 0 });
    if (stock) await db.log.add({ ts: Date.now(), itemId: id, name, type: 'open', d: round2(stock) });
    return id;
  });
}

export function editItem(id, { name, price, cost, low }) {
  return db.transaction('rw', db.items, db.log, async () => {
    const it = await db.items.get(id);
    if (it.price !== round2(price)) await db.log.add({ ts: Date.now(), itemId: id, name, type: 'price', d: 0, note: `₹${it.price} → ₹${round2(price)}` });
    await db.items.update(id, { name, price: round2(price), cost: round2(cost), low });
  });
}
export const hideItem = id => db.items.update(id, { hidden: true });

/* Stock moves. `gave`: customer brought back a faulty piece and got a good one.
   `got`: the supplier replaced a faulty piece. */
export const MOVES = {
  in:    { label: 'Stock came in',  stock: 1 },
  out:   { label: 'Stock went out', stock: -1 },
  gave:  { label: 'Gave replacement', stock: -1, faulty: 1 },
  got:   { label: 'Supplier replaced', stock: 1, faulty: -1 },
  count: { label: 'Count corrected' },
};
export function moveStock(id, type, qty, note = '') {
  return db.transaction('rw', db.items, db.log, async () => {
    const it = await db.items.get(id), m = MOVES[type], had = it.stock ?? 0;
    if (it.stock == null) type = type === 'count' ? 'open' : type;
    const d = round2(type === 'count' || type === 'open' ? qty - had : m.stock * qty);
    await db.items.update(id, { stock: round2(had + d), faulty: Math.max(0, round2((it.faulty || 0) + (m.faulty || 0) * qty)) });
    await db.log.add({ ts: Date.now(), itemId: id, name: it.name, type, d, note });
  });
}

/* ---------- bills ---------- */
export function saveBill({ lines, discount, customer }) {
  return db.transaction('rw', db.items, db.bills, db.log, async () => {
    const ts = Date.now(), t = billTotals(lines, discount);
    const bill = { ts, lines: lines.map(l => ({ ...l })), discount: t.discount, total: t.total, customer: customer || '' };
    bill.id = await db.bills.add(bill);
    for (const l of lines) {
      const it = await db.items.get(l.itemId);
      if (it) await db.items.update(it.id, { stock: it.stock == null ? null : round2(it.stock - l.qty), sold: (it.sold || 0) + 1 });
      await db.log.add({ ts, itemId: l.itemId, name: l.name, type: 'sale', d: -l.qty, billId: bill.id });
    }
    return bill;
  });
}
export function cancelBill(id) {
  return db.transaction('rw', db.items, db.bills, db.log, async () => {
    const bill = await db.bills.get(id);
    if (!bill || bill.cancelled) return false;
    for (const l of bill.lines) {
      const it = l.itemId != null && await db.items.get(l.itemId);
      if (it) await db.items.update(it.id, { stock: it.stock == null ? null : round2(it.stock + l.qty), sold: Math.max(0, (it.sold || 0) - 1) });
      await db.log.add({ ts: Date.now(), itemId: l.itemId, name: l.name, type: 'cancel', d: l.qty, billId: id });
    }
    await db.bills.update(id, { cancelled: Date.now() });
    return true;
  });
}

/* ---------- backup ---------- */
export async function makeBackup() {
  const { printer, ...s } = shop;
  return { app: 'galla', v: 3, at: new Date().toISOString(), shop: s, items: await db.items.toArray(), bills: await db.bills.toArray(), log: await db.log.toArray() };
}

// Accepts this version's backups and the first Galla's (v2) backups.
export function readBackup(d) {
  if (!d || typeof d !== 'object') return null;
  if (d.v === 3 && Array.isArray(d.items) && Array.isArray(d.bills)) return { ...d, log: d.log || [] };
  if (!Array.isArray(d.products) || !Array.isArray(d.bills)) return null;
  const counted = new Set((d.movements || []).filter(m => m.type === 'in').map(m => m.productId));
  const s = d.settings || {}, minus = ['sale', 'out', 'rep'], types = { rep: 'out', void: 'cancel' };
  return {
    shop: { name: s.shopName === 'Galla' ? '' : s.shopName || '', phone: s.phone || '', address: s.address || '', footer: s.footer ?? shop.footer },
    items: d.products.map(p => ({ id: p.id, name: p.name, price: p.price, cost: 0, stock: p.stock > 0 || counted.has(p.id) ? p.stock || 0 : null, low: 5, faulty: 0, sold: 0 })),
    bills: d.bills.map(b => ({ id: b.id, ts: b.ts, total: b.total, discount: 0, customer: '', lines: b.items.map(i => ({ itemId: i.productId, name: i.name, price: i.price, qty: i.qty })), ...(b.voided ? { cancelled: b.voidedTs || b.ts } : {}) })),
    log: (d.movements || []).map(m => ({ id: m.id, ts: m.ts, itemId: m.productId, name: m.productName, type: types[m.type] || m.type, d: minus.includes(m.type) ? -m.qty : m.qty, note: m.type === 'rep' ? ('Replacement. ' + (m.note || '')).trim() : m.note || '' })),
  };
}
export async function restore(b) {
  await db.transaction('rw', db.items, db.bills, db.log, async () => {
    await Promise.all([db.items.clear(), db.bills.clear(), db.log.clear()]);
    await db.items.bulkAdd(b.items); await db.bills.bulkAdd(b.bills); await db.log.bulkAdd(b.log);
  });
  if (b.shop) saveShop(b.shop);
  clearDraft();
}

// The first Galla kept its data in a database called "galla" on the same web address.
export async function oldGallaData() {
  if (!(await Dexie.exists('galla'))) return null;
  const old = await new Dexie('galla').open();
  try {
    if (!old.tables.some(t => t.name === 'products')) return null;
    const [products, bills, movements] = await Promise.all(['products', 'bills', 'movements'].map(t => old.table(t).toArray()));
    let settings = {}; try { settings = JSON.parse(localStorage.getItem('galla_set') || '{}'); } catch {}
    return products.length ? readBackup({ products, bills, movements, settings }) : null;
  } finally { old.close(); }
}

// "Name, price, stock" per line. Also takes tabs, so a copied spreadsheet works.
export function parseList(text) {
  const good = [], bad = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const p = line.split(line.includes('\t') ? '\t' : ',').map(s => s.trim());
    const price = parseFloat((p[1] || '').replace(/[₹\s]|rs\.?/gi, '')), stock = p[2] ? parseFloat(p[2]) : null;
    if (p[0] && price >= 0 && (stock === null || Number.isFinite(stock)) && p.length <= 3) good.push({ name: p[0], price, stock }); else bad.push(line);
  }
  return { good, bad };
}
