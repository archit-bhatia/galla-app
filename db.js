// All stored data. Every change to stock goes through a transaction that also writes a log entry.
// An item's stock is null until someone counts it. Bills never need a count, and never create one.
import { round2, billTotals } from './print.js';
import { isSound } from './cloud.js';

const Dexie = globalThis.Dexie;
export const db = new Dexie('galla2');
db.version(1).stores({ items: '++id, name', bills: '++id, ts', log: '++id, ts, itemId' });
// Never edit a version that has shipped. Add a new one below it, and phones upgrade with their data intact.
db.version(2).stores({ repairs: '++id, ts' });

/* ---------- small settings (localStorage) ---------- */
const read = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };
export const shop = read('g2.shop', { name: '', phone: '', address: '', title: 'ESTIMATE', footer: 'Thank you! Visit again.', paper: 58, printer: '', autoPrint: true, stock: false, size: 20, ready: false });
export const saveShop = p => { Object.assign(shop, p); localStorage.setItem('g2.shop', JSON.stringify(shop)); };
const blank = () => ({ lines: [], discount: 0, packing: 0, customer: '', editId: null });
export const draft = read('g2.draft', blank());       // the unfinished bill survives a call, a crash or a dead battery
export const saveDraft = () => localStorage.setItem('g2.draft', JSON.stringify(draft));
export const clearDraft = () => {                     // also brings back a bill that was put aside to change an old one
  let held = {}; try { held = JSON.parse(localStorage.getItem('g2.held') || '{}'); } catch {}
  Object.assign(draft, blank(), held); localStorage.removeItem('g2.held'); saveDraft();
};
export function changeBill(bill) {
  if (draft.lines.length && !draft.editId) localStorage.setItem('g2.held', JSON.stringify(draft));
  Object.assign(draft, blank(), { lines: bill.lines.map(l => ({ ...l })), discount: bill.discount, packing: bill.packing || 0, customer: bill.customer, editId: bill.id }); saveDraft();
}
// Names used on past bills, newest first, so a customer is always written the same way.
export const customers = async () => [...new Set((await db.bills.orderBy('ts').reverse().toArray()).map(b => b.customer).filter(Boolean))];
export const lastBackup = () => +localStorage.getItem('g2.backup') || 0;
export const markBackup = () => localStorage.setItem('g2.backup', Date.now());

/* ---------- items ---------- */
// A damaged row must not stop the rest from opening.
export const allItems = async () => (await db.items.toArray()).filter(i => !i.hidden).map(i => typeof i.name === 'string' && i.name ? i : { ...i, name: '(no name)' })
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

export function addItem({ name, price, cost = 0, stock = null, low = 5 }) {
  return db.transaction('rw', db.items, db.log, async () => {
    const id = await db.items.add({ name, price: round2(price), cost: round2(cost), stock: stock == null ? null : round2(stock), low, sold: 0 });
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

/* ---------- stock ---------- */
export const MOVES = {
  in:    { label: 'Stock came in',  stock: 1 },
  out:   { label: 'Stock went out', stock: -1 },
  count: { label: 'Count corrected' },
};
export function moveStock(id, type, qty, note = '') {
  return db.transaction('rw', db.items, db.log, async () => {
    const it = await db.items.get(id), m = MOVES[type], had = it.stock ?? 0;
    if (it.stock == null) type = type === 'count' ? 'open' : type;
    const d = round2(type === 'count' || type === 'open' ? qty - had : m.stock * qty);
    await db.items.update(id, { stock: round2(had + d) });
    await db.log.add({ ts: Date.now(), itemId: id, name: it.name, type, d, note });
  });
}

/* ---------- replacements ----------
   swap: he gave a new piece at once, so what the company sends back goes on the shelf.
   Otherwise it is the customer's own piece: it goes to the company, comes back, and is returned to that customer.
   stage: shop (with him) > maker (with the company) > ready (back, customer to collect; not for a swap) > done */
export const NEXT = r => r.stage === 'shop' ? 'maker' : r.stage === 'maker' ? (r.swap ? 'done' : 'ready') : r.stage === 'ready' ? 'done' : null;
const shelf = async (itemId, d, type) => {
  const it = itemId != null && await db.items.get(itemId); if (!it) return;
  if (it.stock != null) await db.items.update(it.id, { stock: round2(it.stock + d) });
  await db.log.add({ ts: Date.now(), itemId, name: it.name, type, d });
};
export const addRepair = r => db.transaction('rw', db.items, db.log, db.repairs, async () => {
  const ts = Date.now(); if (r.swap) await shelf(r.itemId, -r.qty, 'gave');
  return db.repairs.add({ ts, itemId: r.itemId ?? null, name: r.name, qty: r.qty, who: r.who || '', phone: r.phone || '', swap: !!r.swap, stage: 'shop', steps: [{ stage: 'shop', ts }] });
});
export const setStage = (id, stage) => db.transaction('rw', db.items, db.log, db.repairs, async () => {
  const r = await db.repairs.get(id); if (!r || r.stage === stage) return;
  if (r.swap && (stage === 'done') !== (r.stage === 'done')) await shelf(r.itemId, stage === 'done' ? r.qty : -r.qty, 'got');
  await db.repairs.update(id, { stage, steps: [...r.steps, { stage, ts: Date.now() }] });
});
export const removeRepair = id => db.transaction('rw', db.items, db.log, db.repairs, async () => {
  const r = await db.repairs.get(id); if (!r) return;
  if (r.swap && r.stage !== 'done') await shelf(r.itemId, r.qty, 'got');
  await db.repairs.delete(id);
});

/* ---------- bills ---------- */
// Moves stock by the difference between two versions of a bill. New bill: from nothing. Deleted bill: to nothing.
async function applyDiff(before, after, type, billId) {
  const diff = new Map(), ts = Date.now();
  for (const [lines, s] of [[before, 1], [after, -1]]) for (const l of lines) if (l.itemId != null) diff.set(l.itemId, round2((diff.get(l.itemId) || 0) + s * l.qty));
  const had = new Set(before.map(l => l.itemId)), has = new Set(after.map(l => l.itemId));
  for (const [id, d] of diff) {
    const it = await db.items.get(id); if (!it) continue;
    const sold = Math.max(0, (it.sold || 0) + has.has(id) - had.has(id));
    await db.items.update(id, { sold, stock: it.stock == null ? null : round2(it.stock + d) });
    if (d) await db.log.add({ ts, itemId: id, name: it.name, type, d, billId });
  }
}
// Items are learned from bills: a new name becomes an item, and `keep` makes the changed price the usual one.
async function learn(lines) {
  const known = new Map((await db.items.toArray()).filter(i => !i.hidden).map(i => [i.name.toLowerCase(), i.id])), out = [];
  for (const { isNew, keep, ...l } of lines) {
    if (isNew) {
      const k = l.name.toLowerCase();
      if (!known.has(k)) known.set(k, await db.items.add({ name: l.name, price: l.price, cost: 0, stock: null, low: 5, sold: 0 }));
      l.itemId = known.get(k);
    } else if (keep && l.itemId != null) {
      const it = await db.items.get(l.itemId);
      if (it && it.price !== l.price) { await db.items.update(it.id, { price: l.price }); await db.log.add({ ts: Date.now(), itemId: it.id, name: it.name, type: 'price', d: 0, note: `₹${it.price} → ₹${l.price}` }); }
    }
    out.push(l);
  }
  return out;
}
export function saveBill({ lines, discount, packing, customer, editId }) {
  return db.transaction('rw', db.items, db.bills, db.log, async () => {
    const old = editId && await db.bills.get(editId), t = billTotals(lines, discount, packing);
    lines = await learn(lines);
    const bill = { ...(old || { ts: Date.now() }), lines, discount: t.discount, packing: t.packing, total: t.total, customer: customer || '', ...(old ? { changed: Date.now() } : {}) };
    bill.id = await db.bills.put(bill);
    await applyDiff(old ? old.lines : [], lines, old ? 'edit' : 'sale', bill.id);
    return bill;
  });
}
export function setDeleted(id, gone) {
  return db.transaction('rw', db.items, db.bills, db.log, async () => {
    const bill = await db.bills.get(id); if (!bill || !!bill.cancelled === gone) return;
    await applyDiff(gone ? bill.lines : [], gone ? [] : bill.lines, gone ? 'cancel' : 'sale', id);
    await db.bills.update(id, { cancelled: gone ? Date.now() : 0 });
  });
}

// Really removes bills and their log entries. Items, prices and stock stay as they are: the goods were sold.
// Returns what was removed, so Undo can put it back exactly.
export function eraseBills(ids) {
  copyIsBehind('1');                                    // until the second copy is written again, it still has these bills
  return db.transaction('rw', db.bills, db.log, async () => {
    const gone = new Set(ids), bills = (await db.bills.bulkGet(ids)).filter(Boolean), log = await db.log.filter(l => gone.has(l.billId)).toArray();
    await db.bills.bulkDelete(ids); await db.log.bulkDelete(log.map(l => l.id));
    return { bills, log };
  });
}
export const putBack = ({ bills, log }) => db.transaction('rw', db.bills, db.log, async () => { await db.bills.bulkPut(bills); await db.log.bulkPut(log); });

/* ---------- second copy on this phone ----------
   Chrome can empty the database and leave localStorage alone. This copy is written after every change and refills an empty database.
   BEHIND is set while the copy may be older than the database. Then it is never used without asking. */
const COPY = 'g2.copy', BEHIND = 'g2.behind', ROOM = 3e6;       // leaves space for the unfinished bill and the settings
const copyIsBehind = v => { try { v ? localStorage.setItem(BEHIND, v) : localStorage.removeItem(BEHIND); } catch {} };
export const isBehind = () => !!localStorage.getItem(BEHIND);
export function secondCopy() {
  try { const d = readBackup(JSON.parse(localStorage.getItem(COPY))); return d && (d.items.length || d.bills.length) ? d : null; } catch { return null; }
}
export const counts = async () => ({ items: await db.items.count(), bills: await db.bills.count() });
// Item rows are only ever hidden, never deleted. Fewer rows than the copy has means the database lost some, so the copy is kept.
export const lostSome = c => localStorage.getItem(BEHIND) !== 'restore' && c.items < (secondCopy()?.items.length || 0);
// What was on the phone just before a backup replaced it.
export function keepBefore(d) { try { const t = JSON.stringify(d); t.length < 1e6 ? localStorage.setItem('g2.before', t) : localStorage.removeItem('g2.before'); } catch {} }
export function before() { try { return readBackup(JSON.parse(localStorage.getItem('g2.before'))); } catch { return null; } }
export async function keepCopy() {
  try {
    const { acts, ...d } = await makeBackup(), c = { items: d.items.length, bills: d.bills.length };
    if ((!c.items && !c.bills) || lostSome(c)) return false;
    const was = isSound(d) ? null : secondCopy(); if (was && isSound(was)) throw new Error('not sound');   // damaged data never replaces a good copy
    for (const x of [d, { ...d, log: [] }]) {
      const text = JSON.stringify(x); if (text.length > ROOM) continue;
      try { localStorage.setItem(COPY, text); copyIsBehind(''); return true; } catch {}
    }
  } catch (e) { console.warn(e.message); }
  copyIsBehind(localStorage.getItem(BEHIND) || '1'); return false;
}

/* ---------- backup ---------- */
export async function makeBackup() {
  const { printer, ...s } = shop;
  let acts = []; try { acts = JSON.parse(localStorage.getItem('g2.acts') || '[]'); } catch {}
  return { app: 'galla', v: 5, rev: +localStorage.getItem('g2.rev') || 0, acts, at: new Date().toISOString(), shop: s, items: await db.items.toArray(), bills: await db.bills.toArray(), log: await db.log.toArray(), repairs: await db.repairs.toArray() };
}

// Accepts this version's backups and the first Galla's (v2) backups.
export function readBackup(d) {
  if (!d || typeof d !== 'object') return null;
  if (d.v > 5) throw new Error('This backup is from a newer Galla. Update this phone first.');
  if (d.v >= 3 && Array.isArray(d.items) && Array.isArray(d.bills)) return { ...d, log: d.log || [], repairs: d.repairs || [] };
  if (!Array.isArray(d.products) || !Array.isArray(d.bills)) return null;
  const counted = new Set((d.movements || []).filter(m => m.type === 'in').map(m => m.productId));
  const s = d.settings || {}, minus = ['sale', 'out', 'rep'], types = { rep: 'out', void: 'cancel' };
  return {
    shop: { name: s.shopName === 'Galla' ? '' : s.shopName || '', phone: s.phone || '', address: s.address || '', footer: s.footer ?? shop.footer },
    items: d.products.map(p => ({ id: p.id, name: p.name, price: p.price, cost: 0, stock: p.stock > 0 || counted.has(p.id) ? p.stock || 0 : null, low: 5, sold: d.bills.filter(b => !b.voided && b.items.some(i => i.productId === p.id)).length })),
    repairs: [],
    bills: d.bills.map(b => ({ id: b.id, ts: b.ts, total: b.total, discount: 0, customer: '', lines: b.items.map(i => ({ itemId: i.productId, name: i.name, price: i.price, qty: i.qty })), ...(b.voided ? { cancelled: b.voidedTs || b.ts } : {}) })),
    log: (d.movements || []).map(m => ({ id: m.id, ts: m.ts, itemId: m.productId, name: m.productName, type: types[m.type] || m.type, d: minus.includes(m.type) ? -m.qty : m.qty, note: m.type === 'rep' ? ('Replacement. ' + (m.note || '')).trim() : m.note || '' })),
  };
}
// fill: only puts lost rows back. The unfinished bill and shop details live elsewhere and are still here.
export async function restore(b, fill = false) {
  const was = localStorage.getItem(BEHIND); if (!fill) copyIsBehind('restore');
  try { await db.transaction('rw', db.items, db.bills, db.log, db.repairs, async () => {
    await Promise.all([db.items.clear(), db.bills.clear(), db.log.clear(), db.repairs.clear()]);
    await db.items.bulkAdd(b.items); await db.bills.bulkAdd(b.bills); await db.log.bulkAdd(b.log); await db.repairs.bulkAdd(b.repairs);
  }); } catch (e) { if (!fill) copyIsBehind(was); throw e; }
  if (fill) return;
  if (b.shop) saveShop({ ...b.shop, ready: true });
  localStorage.removeItem('g2.held'); clearDraft();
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
