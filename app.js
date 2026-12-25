import * as D from './db.js';
import * as P from './print.js';
import * as C from './cloud.js';

// What the shop sees. Start small: turn one on when the shopkeeper asks for it. Hidden parts keep their saved data.
const ON = { replace: false, stock: false, correct: false, print: false, discount: false, extras: false };

// The words on the replacement screens. Change them here to the ones the shop uses.
const W = {
  tab: 'Replace', title: 'Replacements', add: 'A piece came back',
  swap: ['I gave a new one', 'You keep the old piece for the company.'], keep: ['I kept it to get it fixed', 'It goes back to this customer later.'],
  at: { shop: 'With me', maker: 'Sent to company', ready: 'Back from company', done: 'Finished' },
  next: { maker: 'I sent it to the company', ready: 'It came back', done: r => r.swap ? 'It came back' : 'I gave it to the customer' },
};

const VER = 'Galla 4.6';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const n = v => P.round2(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const rs = v => '₹' + n(v);
const val = id => $('#' + id).value.trim();
const clock = ts => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
const dayStart = (ts = Date.now()) => new Date(ts).setHours(0, 0, 0, 0);
const dayName = ts => { const d = Math.round((dayStart() - dayStart(ts)) / 864e5); return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: new Date(ts).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
const android = /Android/i.test(navigator.userAgent);
const draft = D.draft, shop = D.shop;

let items = [], busy = false, act = {}, query = '', days = 14, online = 'off', open = 0, waiting = null, names = [];
const screen = () => { const h = location.hash.slice(1); return VIEWS[h] ? h : ['more', 'safe'].includes(h) ? 'shop' : 'bill'; };

/* ================= small pieces ================= */
const toastEl = $('#toast'), sheet = $('#sheet'); let toastT;
function toast(text, undo, ms = undo ? 6000 : 2800) {
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(toastEl);
  toastEl.textContent = text; toastEl.classList.add('on');
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { toastEl.classList.remove('on'); undo(); }; toastEl.append(b); }
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), ms);
}
function openSheet(title, body, actions = {}, foot = '', tall = false) {
  if (!toastEl.querySelector('button')) toastEl.classList.remove('on');
  act = actions; sheet.oninput = sheet.onkeydown = null; sheet.classList.toggle('tall', tall);
  sheet.innerHTML = `<div class="head"><b>${title}</b><button class="x" data-do="close" aria-label="Close">×</button></div><div class="body">${body}</div>${foot ? `<div class="foot">${foot}</div>` : ''}`;
  if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0;
}
const closeSheet = () => sheet.open && sheet.close();
sheet.addEventListener('close', () => { if (sheet.open) return; if (toastEl.parentNode === sheet && !toastEl.querySelector('button')) toastEl.classList.remove('on'); document.body.append(toastEl); sheet.innerHTML = ''; draw(); });
function ask(text, yes, no = 'Go back', bad = false) {
  return new Promise(done => {
    const d = $('#ask'); d.innerHTML = `<p style="white-space:pre-line;margin-top:0">${esc(text)}</p><div class="acts"><button class="btn ${bad ? 'bad' : 'pri'}" value="1">${esc(yes)}</button><button class="btn" value="">${esc(no)}</button></div>`;
    d.returnValue = ''; d.onclick = e => { const b = e.target.closest('button'); if (b) d.close(b.value); }; d.onclose = () => done(d.returnValue === '1'); d.showModal();
  });
}
const isFull = e => /quota|disk|storage full/i.test([e?.name, e?.message, e?.inner?.name, e?.inner?.message].join(' '));
function problem(e) {
  if (e?.name && !['Error', 'TypeError'].includes(e.name)) C.note('problem', { why: isFull(e) ? 'full' : e.name });
  return isFull(e) ? 'The phone is full, so this was not saved. Free some space and try again.' : /^(Unknown|Abort|DatabaseClosed|OpenFailed|InvalidState)Error$/.test(e?.name) ? 'This did not work, and nothing was changed. Close Galla, open it and try again.' : e?.message || 'Something went wrong';
}
// One action at a time, so a double tap cannot save a bill twice.
async function once(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { console.error(e); toast(problem(e)); } finally { busy = false; } }
async function reload() { items = await D.allItems(); names = await D.customers(); open = await D.db.repairs.filter(r => r.stage !== 'done').count(); draw(); }
async function touched() { C.changed(); await D.keepCopy(); await reload().catch(problem); copy(); }          // call after every change to saved data
const nameList = () => `<datalist id="names">${names.slice(0, 200).map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;

/* ================= new bill (home): the items are right here, tap to add ================= */
const stockOn = () => ON.stock && shop.stock, printer = () => ON.print && shop.printer;
const totals = () => P.billTotals(draft.lines, draft.discount, draft.packing);
const lineOf = id => draft.lines.find(l => l.itemId === id), same = q => items.find(i => i.name.toLowerCase() === q.toLowerCase());
const find = q => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return items.filter(i => w.every(x => i.name.toLowerCase().includes(x))); };
// Stock shows only when it is switched on and the item was counted. Below zero means the count is wrong, so say that.
const isLow = i => stockOn() && i.stock != null && i.stock <= i.low, count = i => i.stock == null ? 'Not counted' : i.stock < 0 ? 'Count again' : n(i.stock) + ' left';
const demo = /\.vercel\.app$/.test(location.hostname) && location.hostname !== 'galla-app.vercel.app';   // preview addresses only, never the real app

function itemRow(i) {
  const l = lineOf(i.id);
  return `<div class="item ${l ? 'on' : ''}"><button class="tap" data-do="add" data-id="${i.id}"><b>${esc(i.name)}</b><span class="price">${rs(l ? l.price : i.price)}</span>${stockOn() && i.stock != null ? ` &nbsp;<span class="${isLow(i) ? 'low' : 'mut'}">${count(i)}</span>` : ''}</button>
    ${l ? `<div class="step"><button data-do="less" data-id="${i.id}" aria-label="One less ${esc(i.name)}">−</button><input data-q="${i.id}" inputmode="decimal" enterkeyhint="done" autocomplete="off" maxlength="7" value="${l.qty}" aria-label="How many ${esc(i.name)}"><button data-do="add" data-id="${i.id}" aria-label="One more ${esc(i.name)}">+</button></div>` : ''}</div>`;
}
const often = () => items.length > 12 ? items.filter(i => i.sold).sort((a, b) => b.sold - a.sold).slice(0, 6) : [];
function hitsHtml() {
  if (!items.length && !query) return `<div class="empty"><p><b>What are you selling?</b></p><p>Add it once with its price. After that, making a bill is just tapping it.</p><div class="acts"><button class="btn pri" data-do="newItem">Add first item</button><button class="btn" data-do="many">Paste a whole list</button>${demo ? '<button class="btn" data-do="sample">Fill with sample items</button>' : ''}</div></div>`;
  const top = !query && often().length > 2 ? often() : [], hit = find(query).filter(i => !top.includes(i)), make = query && !same(query) ? hit.length ? `<p class="empty" style="padding:.6rem">Not in the list? <button class="link" data-do="newFromSearch">Add “${esc(query)}”</button></p>` : `<button class="btn" style="margin-top:.6rem" data-do="newFromSearch">+ Add new item “${esc(query)}”</button>` : '';
  return (top.length ? `<h2>Sold most</h2><div class="list">${top.map(itemRow).join('')}</div><h2>Other items</h2>` : '') + (hit.length ? `<div class="list">${hit.map(itemRow).join('')}</div>` : '') + make;
}
function drawBill() {
  $('#view').innerHTML = `${draft.editId ? `<div class="status row"><span class="grow">Changing bill ${draft.editId}</span><button class="link" data-do="leave">Leave as it was</button></div>` : ''}<div class="search"><input id="q" type="search" placeholder="${items.length ? 'Search or write a new item' : 'Write an item name'}" autocomplete="off" enterkeyhint="search" maxlength="60" value="${esc(query)}" aria-label="Search item"></div><div id="hits">${hitsHtml()}</div>`;
  $('#q').oninput = e => { query = e.target.value.trim().replace(/\s+/g, ' '); $('#hits').innerHTML = hitsHtml(); };
  drawBar();
}
function drawBar() {
  const t = totals(), bar = $('#cartbar'); bar.hidden = screen() !== 'bill' || !draft.lines.length;
  bar.innerHTML = `${draft.editId ? '' : '<button class="clear" data-do="clear">Clear</button>'}<button class="see" data-do="cart"><span>See bill (${n(t.qty)})</span><span class="num">${rs(t.total)}</span></button>`;
}
function changed() { D.saveDraft(); if (screen() === 'bill' && $('#hits')) $('#hits').innerHTML = hitsHtml(); drawBar(); }
function add(id) {
  const i = items.find(x => x.id === id), l = lineOf(id); if (!i) return;
  if (l) l.qty = P.round2(l.qty + 1); else draft.lines.push({ itemId: id, name: i.name, price: i.price, qty: 1 });
  navigator.vibrate?.(10); changed();
}
function less(id) {
  const l = lineOf(id); if (!l) return; l.qty = P.round2(l.qty - 1);
  if (l.qty <= 0) draft.lines.splice(draft.lines.indexOf(l), 1);
  changed();
}

function clearBill() {
  const was = { ...draft }; D.clearDraft(); closeSheet(); changed();
  toast('Bill cleared', () => {                           // Undo also keeps anything tapped since
    const since = draft.lines; Object.assign(draft, was);
    for (const l of since) { const same = l.itemId != null && lineOf(l.itemId); if (same) same.qty = P.round2(same.qty + l.qty); else draft.lines.push(l); }
    changed();
  }, 10e3);
}
// Typing a quantity. The list is not redrawn meanwhile, so the keypad stays open and the next tap is not lost.
const typedQty = e => { const l = lineOf(+e.target.dataset.q), q = P.round2(parseFloat(e.target.value)); if (l && q > 0) { l.qty = q; D.saveDraft(); drawBar(); } };
document.addEventListener('input', e => { if (e.target.dataset?.q) typedQty(e); });
document.addEventListener('focusin', e => { const t = e.target; if (t.matches?.('.step input, .line input[data-f=price]')) setTimeout(() => document.activeElement === t && t.select(), 0); });   // the first digit replaces the old number
document.addEventListener('focusout', e => { const d = e.target.dataset || {}, l = d.q ? lineOf(+d.q) : d.f === 'qty' ? draft.lines[d.k] : null; if (l && !(parseFloat(e.target.value) > 0)) e.target.value = l.qty; });   // left empty: as it was
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.step input, .line input[data-f=price]')) e.target.blur(); });
addEventListener('resize', () => { const t = document.activeElement; if (t?.dataset?.q) t.scrollIntoView({ block: 'center' }); });      // the keypad opened over the list

function openCart() {
  const L = draft.lines, usual = l => items.find(i => i.id === l.itemId);
  const row = (l, k) => `<div class="line"><div class="row"><b class="grow">${esc(l.name)}</b><b class="num" id="lt${k}"></b></div>
    <div class="row"><div class="step"><button data-do="cLess" data-k="${k}" aria-label="One less ${esc(l.name)}">−</button><input data-k="${k}" data-f="qty" id="lq${k}" inputmode="decimal" value="${l.qty}" aria-label="How many"><button data-do="cMore" data-k="${k}" aria-label="One more ${esc(l.name)}">+</button></div><span class="mut">×</span><span>₹</span><input class="grow" data-k="${k}" data-f="price" id="lp${k}" inputmode="decimal" value="${l.price || ''}" aria-label="Price of one"></div>
    ${ON.extras && usual(l) ? `<label class="tick" id="lk${k}"><input type="checkbox" data-k="${k}" data-f="keep" ${l.keep ? 'checked' : ''}>Use this price every time</label>` : ''}</div>`;
  openSheet(draft.editId ? `Changing bill ${draft.editId}` : 'Bill', `<div class="list">${L.map(row).join('')}</div>
    ${ON.discount || draft.discount ? `<label>Discount ₹<input id="cDisc" inputmode="decimal" value="${draft.discount || ''}" placeholder="0"></label>` : ''}
    <div class="two"><label>Packing charge ₹<input id="cPack" inputmode="decimal" enterkeyhint="done" maxlength="8" value="${draft.packing || ''}" placeholder="0"></label><label>Customer name<input id="cName" list="names" autocomplete="off" maxlength="60" value="${esc(draft.customer)}" placeholder="Optional"></label></div>${nameList()}
    <div class="acts">${ON.extras ? '<button class="btn" data-do="other">+ Other amount</button>' : ''}${draft.editId ? '' : '<button class="btn bad" data-do="clear">Clear this bill</button>'}</div>`,
  {
    cLess: k => step(+k, -1), cMore: k => step(+k, 1),
    other: () => { const k = L.push({ itemId: null, name: 'Other', price: 0, qty: 1 }) - 1; changed(); openCart(); $('#lp' + k).focus(); },
    clear: clearBill,
    save: () => once(finish),
  }, `<div class="row" style="margin-bottom:.5rem"><span class="grow">Total</span><span class="big num" id="cTotal"></span></div><button class="btn pri" data-do="save">${draft.editId ? 'Save changes' : printer() && shop.autoPrint ? 'Save and print' : 'Save bill'}</button>`);
  const show = () => { L.forEach((l, k) => { $('#lt' + k).textContent = rs(P.lineTotal(l)); const t = $('#lk' + k); if (t) t.hidden = !(l.price > 0) || l.price === usual(l).price; }); $('#cTotal').textContent = rs(totals().total); };
  const step = (k, d) => {
    const l = L[k], q = P.round2((l.qty || 0) + d);
    if (q > 0) { l.qty = q; $('#lq' + k).value = q; show(); return changed(); }
    L.splice(k, 1); changed(); L.length ? openCart() : closeSheet();
    toast(`${l.name} removed`, () => { L.splice(k, 0, l); changed(); if (sheet.open) openCart(); });
  };
  sheet.oninput = e => {
    const { k, f } = e.target.dataset, num = () => Math.max(0, P.round2(parseFloat(e.target.value) || 0));
    if (f === 'keep') L[k].keep = e.target.checked;
    else if (f === 'qty') { if (num() > 0) L[k].qty = num(); }
    else if (f) L[k][f] = num();
    else if (e.target.id === 'cDisc') draft.discount = num();
    else if (e.target.id === 'cPack') draft.packing = num();
    else if (e.target.id === 'cName') draft.customer = e.target.value.trim();
    else return;
    show(); changed();
  };
  show();
}
async function finish() {
  const bad = draft.lines.findIndex(l => !(l.qty > 0) || (l.itemId == null && !(l.price > 0))); if (!draft.lines.length) return;
  if (bad >= 0) { const q = !(draft.lines[bad].qty > 0); $((q ? '#lq' : '#lp') + bad).focus(); return toast(`${q ? 'Enter how many' : 'Enter the price'}: ${draft.lines[bad].name}`); }
  const editing = draft.editId, bill = await D.saveBill(draft);           // saved before anything is sent or printed
  D.clearDraft(); query = ''; await touched(); navigator.vibrate?.(25);
  showBill(bill, editing ? 'Bill changed.' : 'Bill saved.');
  if (printer() && shop.autoPrint && !editing) await print(bill);
}

/* choose an item for a replacement */
function picker(title, choose) {
  let q = '';
  const hits = () => {
    const found = find(q), make = q && !same(q) ? `<button class="btn pri" style="margin-bottom:.6rem" data-do="pickNew">Use “${esc(q)}”</button>` : '';
    return make + (found.length ? `<div class="list">${found.map(i => `<button class="item" data-do="pickItem" data-id="${i.id}"><b class="grow">${esc(i.name)}</b></button>`).join('')}</div>` : q ? '' : '<p class="empty">Write the name of the piece.</p>');
  };
  openSheet(title, `<div class="search"><input id="pq" type="search" autocomplete="off" enterkeyhint="done" maxlength="60" placeholder="Search or write the name" aria-label="Item name"></div><div id="found">${hits()}</div>`,
    { pickItem: id => choose(items.find(i => i.id === +id)), pickNew: () => choose(null, q) }, '', true);
  sheet.oninput = e => { q = e.target.value.trim().replace(/\s+/g, ' '); $('#found').innerHTML = hits(); };
  sheet.onkeydown = e => { if (e.key === 'Enter' && q) choose(same(q) || null, q); };
}

/* ================= one saved bill ================= */
function showBill(bill, status = '') {
  if (bill.cancelled) openSheet(`Bill ${bill.id} · ${rs(bill.total)}`, '<div class="status bad">This bill is cancelled. It is not counted.</div><div id="paper"></div><div class="acts"><button class="btn bad" data-do="del">Delete bill</button></div>', { del: () => erase([bill.id]), undelete: () => once(async () => { await D.setDeleted(bill.id, false); await touched(); showBill(await D.db.bills.get(bill.id), 'Bill is back.'); }) }, '<button class="btn" data-do="undelete">Bring it back</button>');
  else openSheet(`Bill ${bill.id} · ${rs(bill.total)}`, `<div id="st"></div><button class="btn send" data-do="pic">Send on WhatsApp</button><div class="acts ${printer() ? 'two' : ''}" style="margin-bottom:.8rem"><button class="btn" data-do="msg">Send as text</button>${printer() ? '<button class="btn" data-do="print">Print</button>' : ''}</div>
    <div id="paper"></div><div class="acts ${ON.correct ? 'two' : ''}">${ON.correct ? '<button class="btn" data-do="change">Correct it</button>' : ''}<button class="btn bad" data-do="del">Delete bill</button></div>`,
  {
    pic: () => once(() => sendPicture(bill)), msg: () => sendMessage(bill, status), print: () => once(() => print(bill)),
    change: () => { D.changeBill(bill); go('bill'); openCart(); },
    del: () => erase([bill.id]),
  }, status ? '<button class="btn" data-do="close">Next bill</button>' : '');
  const c = P.drawReceipt(P.receiptRows(bill, shop), 384, 20, 2); c.className = 'paper'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Bill ${bill.id}, total ${rs(bill.total)}`); $('#paper').append(c);
  if (status) setStatus(status);
}
const erase = ids => once(async () => {
  const gone = await D.eraseBills(ids); C.note('deleted', { bills: gone.bills.length }); await touched(); closeSheet();
  toast(ids.length === 1 ? 'Bill deleted' : `${ids.length} bills deleted`, () => once(async () => { await D.putBack(gone); C.note('undo', { bills: gone.bills.length }); await touched(); }), 10e3);
});
async function openErase() {
  const all = await D.db.bills.toArray(), before = all.filter(b => b.ts < dayStart()), many = l => `${l.length} bill${l.length === 1 ? '' : 's'}`;
  const go = (l, what) => async () => { if (await ask(`Delete ${what}: ${many(l)}?\n\nThey also leave your sale totals. Items and prices stay.`, `Yes, delete ${many(l)}`, 'Keep them', true)) erase(l.map(b => b.id)); };
  openSheet('Delete bills', `<div class="acts" style="margin-top:0">${before.length && before.length < all.length ? `<button class="btn bad" data-do="before">Before today (${before.length})</button>` : ''}<button class="btn bad" data-do="every">All bills (${all.length})</button></div><p class="mut">To delete just one, open that bill and tap Delete bill.</p>`,
    { before: go(before, 'the bills before today'), every: go(all, 'all bills') });
}
function setStatus(t, bad) { const s = $('#st'); if (s) { s.className = 'status' + (bad ? ' bad' : ''); s.textContent = t; } }
async function sendPicture(bill) {
  const c = P.drawReceipt(P.receiptRows(bill, shop), 440, 30, 2), blob = await new Promise(r => c.toBlob(r, 'image/png'));
  await giveFile(new File([blob], `estimate-${new Date(bill.ts).toLocaleDateString('en-CA')}.png`, { type: 'image/png' }));
}
function sendMessage(bill, status) {
  openSheet('Send as text', `<label style="margin:0">Customer’s mobile number<input id="ph" type="tel" inputmode="tel" autocomplete="off" placeholder="98765 43210" value="${esc(bill.phone || '')}"></label><p class="mut">The number does not have to be saved in your phone. Leave it empty to choose someone in WhatsApp.</p>`,
    { go: () => once(async () => {
      const m = P.mobile(val('ph')); if (m === null) return toast('Check the number. It should have 10 digits.');
      if (m && m.slice(2) !== bill.phone) { bill.phone = m.slice(2); await D.db.bills.update(bill.id, { phone: bill.phone }); C.changed(); await D.keepCopy(); }
      openUrl(P.whatsappUrl(P.billText(bill, shop), m, android)); showBill(bill, status);
    }) }, '<button class="btn pri" data-do="go">Open WhatsApp</button>');
}
const openUrl = u => { if (u.startsWith('intent:')) location.href = u; else window.open(u, '_blank', 'noopener'); };
async function giveFile(file) {
  if (navigator.canShare?.({ files: [file] })) try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Saved in Downloads'); return true;
}
const printError = e => e.name === 'NotFoundError' ? 'No printer was chosen.' : ['NetworkError', 'InvalidStateError'].includes(e.name) ? 'Could not reach the printer. Is it on, close by and loaded with paper?' : e.message;
async function print(bill, pick) {
  setStatus('Printing…');
  try { await P.sendToPrinter(shop.printer, P.receiptBytes(P.receiptRows(bill, shop), shop.paper), { pick }); setStatus('Sent to the printer.'); }
  catch (e) { setStatus((bill.id ? 'The bill is saved, but it did not print. ' : '') + printError(e), true); }
}

/* ================= old bills ================= */
const billRow = b => `<button class="item" data-do="open" data-id="${b.id}"><span class="grow"><b class="${b.cancelled ? 'gone' : ''}">${b.customer ? esc(b.customer) : 'Bill ' + b.id}</b><small>${clock(b.ts)} · ${esc(b.lines.map(x => x.name).join(', ').slice(0, 70))}</small></span><span class="price num ${b.cancelled ? 'gone' : ''}">${rs(b.total)}</span></button>`;
const sum = l => l.reduce((s, b) => s + (b.cancelled ? 0 : b.total), 0);
async function drawOld() {
  const since = dayStart() - (days - 1) * 864e5, month = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime(), by = new Map();
  const recent = await D.db.bills.where('ts').aboveOrEqual(Math.min(since, month)).reverse().sortBy('ts'), older = await D.db.bills.where('ts').below(since).count(), today = recent.filter(b => b.ts >= dayStart() && !b.cancelled);
  for (const b of recent.filter(b => b.ts >= since)) by.set(dayStart(b.ts), [...(by.get(dayStart(b.ts)) || []), b]);
  if (screen() !== 'old') return;
  $('#view').innerHTML = `<div class="search"><input id="oq" type="search" autocomplete="off" placeholder="Search customer or item" aria-label="Search customer or item"></div><div id="found"></div><div id="all"><div class="card row"><div class="grow"><small>Today, ${today.length} bill${today.length === 1 ? '' : 's'}</small><div class="big num">${rs(sum(today))}</div></div><div><small>This month</small><div class="price num">${rs(sum(recent.filter(b => b.ts >= month)))}</div></div></div>${recent.length || older ? '<div style="text-align:right;margin-top:.3rem"><button class="link" style="color:var(--bad)" data-do="eraseMany">Delete bills</button></div>' : ''}
    ${[...by].map(([d, l]) => `<div class="day"><span>${dayName(d)}</span><span class="num">${rs(sum(l))}</span></div><div class="list">${l.map(billRow).join('')}</div>`).join('') || '<div class="empty">Bills you save will show here.</div>'}${older ? '<div class="acts"><button class="btn" data-do="older">Show older bills</button></div>' : ''}</div>`;
  let turn = 0;
  $('#oq').oninput = async e => {
    const q = e.target.value.trim().toLowerCase(), my = ++turn; if (!q) { $('#found').innerHTML = ''; $('#all').hidden = false; return; }
    const hit = (await D.db.bills.orderBy('ts').reverse().toArray()).filter(b => (b.customer + ' ' + b.id + ' ' + (b.phone || '') + ' ' + b.lines.map(l => l.name).join(' ')).toLowerCase().includes(q)); if (my !== turn || !$('#found')) return;
    const live = hit.filter(b => !b.cancelled); $('#all').hidden = true;
    $('#found').innerHTML = `<div class="day"><span>${live.length} bill${live.length === 1 ? '' : 's'}</span><span class="num">${rs(sum(live))}</span></div>${hit.length ? `<div class="list">${hit.slice(0, 100).map(billRow).join('')}</div>` : ''}`;
  };
}

/* ================= replacements ================= */
async function drawFix() {
  const all = (await D.db.repairs.orderBy('ts').reverse().toArray()), done = all.filter(r => r.stage === 'done').slice(0, 30); if (screen() !== 'fix') return;
  const card = r => { const nx = D.NEXT(r), at = r.steps[r.steps.length - 1].ts; return `<div class="card"><div class="row"><b class="grow">${esc(r.name)}${r.qty !== 1 ? ` × ${n(r.qty)}` : ''}</b><button class="link" data-do="fixMore" data-id="${r.id}">More</button></div><small>${r.swap ? 'You gave a new one' : `${r.who ? esc(r.who) : 'Customer'} is waiting`}${r.swap && r.who ? ' to ' + esc(r.who) : ''} · ${dayName(at)}</small>${nx ? `<div class="acts"><button class="btn pri" data-do="next" data-id="${r.id}">${typeof W.next[nx] === 'function' ? W.next[nx](r) : W.next[nx]}</button></div>` : ''}</div>`; };
  $('#view').innerHTML = `<h1>${W.title}</h1><button class="btn pri" data-do="fixAdd">+ ${W.add}</button>${['ready', 'shop', 'maker'].map(s => { const l = all.filter(r => r.stage === s); return l.length ? `<h2><span>${W.at[s]}</span><span>${n(l.reduce((a, r) => a + r.qty, 0))}</span></h2>${l.map(card).join('')}` : ''; }).join('') || '<p class="empty">When a customer brings back a bad piece, write it here. You will see where each piece is.</p>'}
    ${done.length ? `<h2>${W.at.done}</h2><div class="list">${done.map(r => `<button class="item" data-do="fixMore" data-id="${r.id}"><span class="grow"><b>${esc(r.name)}</b><small>${r.who ? esc(r.who) + ' · ' : ''}${dayName(r.steps[r.steps.length - 1].ts)}</small></span></button>`).join('')}</div>` : ''}`;
}
function addFix() {
  picker('Which item came back?', (i, name) => {
    let swap = null; const nm = i?.name || name;
    const form = () => openSheet(esc(nm), `<p><b>What did you do?</b></p><div class="acts">${[[true, W.swap], [false, W.keep]].map(([v, t]) => `<button class="pick ${swap === v ? 'on' : ''}" data-do="kind" data-k="${v}" aria-pressed="${swap === v}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>
      <label>Customer name<input id="fWho" list="names" autocomplete="off" maxlength="60"></label>${nameList()}<label>Mobile number (if you want)<input id="fPh" type="tel" inputmode="tel" autocomplete="off"></label><label>How many pieces<input id="fQty" inputmode="numeric" value="1"></label>`,
    { kind: v => { swap = v === 'true'; sheet.querySelectorAll('[data-do=kind]').forEach(b => { const on = b.dataset.k === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); },
      ok: () => once(async () => {
        const q = P.round2(parseFloat(val('fQty'))), ph = P.mobile(val('fPh'));
        if (swap === null) return toast('Choose what you did'); if (!swap && !val('fWho')) { $('#fWho').focus(); return toast('Write whose piece it is'); }
        if (!(q > 0)) return toast('Enter how many pieces'); if (ph === null) return toast('Check the number. It should have 10 digits.');
        await D.addRepair({ itemId: i?.id, name: nm, qty: q, who: val('fWho'), phone: ph.slice(2), swap }); await touched(); closeSheet(); toast('Saved');
      }) }, '<button class="btn pri" data-do="ok">Save</button>');
    form();
  });
}
const step = (id, to) => once(async () => { const r = await D.db.repairs.get(+id), from = r.stage; await D.setStage(r.id, to || D.NEXT(r)); await touched(); toast(W.at[to || D.NEXT(r)], () => once(async () => { await D.setStage(r.id, from); await touched(); })); });
async function fixMore(id) {
  const r = await D.db.repairs.get(+id); if (!r) return;
  openSheet(esc(r.name), `<div class="card"><p><b>${esc(r.who || 'No name')}</b>${r.phone ? ` · ${esc(r.phone)}` : ''}</p><p>${r.swap ? W.swap[0] : W.keep[0]} · ${n(r.qty)} piece${r.qty === 1 ? '' : 's'}</p>${r.steps.map(s => `<p class="mut">${dayName(s.ts)}: ${W.at[s.stage]}</p>`).join('')}</div>
    <div class="acts">${r.phone ? `<a class="btn" style="color:inherit;text-decoration:none" href="tel:+91${esc(r.phone)}">Call customer</a>` : ''}${r.steps.length > 1 ? '<button class="btn" data-do="back">Go back one step</button>' : ''}<button class="btn bad" data-do="rm">Delete</button></div>`,
  { back: () => { const s = { done: r.swap ? 'maker' : 'ready', ready: 'maker', maker: 'shop' }[r.stage]; closeSheet(); if (s) step(r.id, s); },
    rm: () => once(async () => { if (await ask(`Delete this entry for ${r.name}?`, 'Yes, delete', 'Keep it', true)) { await D.removeRepair(r.id); await touched(); closeSheet(); } }) });
}

/* ================= items and stock ================= */
let iq = '', onlyLow = false;
function itemsHtml() {
  const l = find(iq).filter(i => !onlyLow || isLow(i));
  return l.length ? `<div class="list">${l.map(i => `<button class="item" data-do="item" data-id="${i.id}"><span class="grow"><b>${esc(i.name)}</b>${stockOn() ? `<small class="${isLow(i) ? 'low' : ''}">${count(i)}</small>` : ''}</span><span class="price num">${rs(i.price)}</span></button>`).join('')}</div>` : `<div class="empty">${items.length ? 'Nothing here.' : 'No items yet. Add what you sell.'}</div>`;
}
function drawItems() {
  const low = items.filter(isLow).length; if (!stockOn()) onlyLow = false;
  $('#view').innerHTML = `<div class="search row"><input id="iq" type="search" placeholder="Search item" autocomplete="off" value="${esc(iq)}" aria-label="Search item"><button class="gear" data-go="shop" aria-label="Settings"><svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg></button></div><div class="acts two" style="margin:0 0 .7rem"><button class="btn pri" data-do="newItem">+ New item</button>${stockOn() && items.length ? `<button class="btn" data-do="low" aria-pressed="${onlyLow}">${onlyLow ? 'Show all' : `Running low (${low})`}</button>` : '<button class="btn" data-do="many">Paste a list</button>'}</div><div id="hits">${itemsHtml()}</div>${stockOn() && items.length ? '<div class="acts"><button class="btn" data-do="many">Paste a list</button></div>' : ''}`;
  $('#iq').oninput = e => { iq = e.target.value.trim(); $('#hits').innerHTML = itemsHtml(); };
}
function openItem(id, name = '', toBill = false) {
  const i = items.find(x => x.id === +id);
  openSheet(i ? 'Change item' : 'New item', `<label style="margin:0">Name<input id="iName" autocomplete="off" maxlength="60" value="${esc(i?.name ?? name)}"></label><label>Price ₹<input id="iPrice" inputmode="decimal" enterkeyhint="done" value="${i?.price ?? ''}"></label>
    ${i && stockOn() ? `<h2>Stock</h2><div class="card"><div class="big ${isLow(i) ? 'low' : ''}">${count(i)}</div><div class="acts">${i.stock == null ? '' : '<div class="two"><button class="btn" data-do="mv" data-k="in">+ Came in</button><button class="btn" data-do="mv" data-k="out">− Went out</button></div>'}<button class="btn" data-do="mv" data-k="count">${i.stock == null ? 'Count this item' : 'Correct the count'}</button></div></div>` : ''}${i ? '<div class="acts"><button class="btn bad" data-do="del">Remove item</button></div>' : ''}`,
  {
    ok: () => once(async () => {
      const name = val('iName').replace(/\s+/g, ' '), price = P.round2(parseFloat(val('iPrice'))); if (!name) return toast('Enter the name'); if (!(price >= 0)) { $('#iPrice').focus(); return toast('Enter the price'); }
      if (items.some(x => x !== i && x.name.toLowerCase() === name.toLowerCase())) return toast('This item is already in the list');
      const nid = i ? await D.editItem(i.id, { name, price, cost: i.cost, low: i.low }) : await D.addItem({ name, price });
      if (toBill) query = ''; await touched(); closeSheet(); if (toBill) add(nid); toast(toBill ? 'Added to the bill' : 'Saved');
    }),
    mv: k => openMove(i, k),
    del: () => once(async () => { await D.hideItem(i.id); await touched(); closeSheet(); toast(`${i.name} removed`, () => once(async () => { await D.db.items.update(i.id, { hidden: false }); await touched(); })); }),
  }, `<button class="btn pri" data-do="ok">${toBill ? 'Add to bill' : 'Save'}</button>`);
  sheet.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.id === 'iName' ? $('#iPrice').focus() : act.ok(); } };
  if (!i) $(name ? '#iPrice' : '#iName').focus();
}
function openMove(i, k) {
  openSheet(esc(i.name), `<label style="margin:0">${{ in: 'How many came in?', out: 'How many went out? Not for sales: bills do that by themselves.', count: 'How many are really there now?' }[k]}<input id="mQty" inputmode="decimal" autocomplete="off" style="font-size:1.5rem;font-weight:700"></label>`,
    { ok: () => once(async () => { const q = P.round2(parseFloat(val('mQty'))); if (!(k === 'count' ? q >= 0 : q > 0)) return toast('Enter a number'); await D.moveStock(i.id, k, q); await touched(); openItem(i.id); toast('Stock saved'); }) }, '<button class="btn pri" data-do="ok">Save</button>');
  $('#mQty').focus();
}
function openMany() {
  openSheet('Paste a list', `<p>One item on each line: name, then price${stockOn() ? ', then how many' : ''}. Rows copied from a spreadsheet work too.</p><textarea id="mText" rows="9" placeholder="Steel dinner set, 1250&#10;Glass set of 6, 350"></textarea>`,
    { ok: () => once(async () => {
      const { good, bad } = D.parseList($('#mText').value), have = new Set(items.map(i => i.name.toLowerCase())), add = good.filter(g => !have.has(g.name.toLowerCase()) && have.add(g.name.toLowerCase()));
      if (!good.length) return toast('No items found. Write name, comma, price.');
      if (!await ask(`Add ${add.length} items?${good.length - add.length ? `\n${good.length - add.length} are already there.` : ''}${bad.length ? `\n\nCould not read:\n${bad.slice(0, 5).join('\n')}` : ''}`, 'Add them')) return;
      for (const g of add) await D.addItem(g); await touched(); closeSheet(); toast(`${add.length} items added`);
    }) }, '<button class="btn pri" data-do="ok">Check and add</button>');
}

/* ================= settings ================= */
const TEST = () => ({ id: 0, ts: Date.now(), total: 100, discount: 0, customer: '', lines: [{ name: 'Test item', price: 50, qty: 2 }] });
function drawShop() {
  const s = shop, sup = P.support(), opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`;
  $('#view').innerHTML = `<h1>Settings</h1><h2>Backup</h2><div id="bk">${backupHtml()}</div>
    <h2 class="sec">On the bill</h2><div class="card" id="onBill"><label style="margin:0">Shop name<input id="sName" data-s="name" maxlength="60" value="${esc(s.name)}"></label><label>Phone<input id="sPhone" data-s="phone" type="tel" value="${esc(s.phone)}"></label><label>Address<input id="sAddr" data-s="address" maxlength="120" value="${esc(s.address)}"></label>${ON.extras ? `<div class="two"><label>Heading<input id="sTitle" data-s="title" maxlength="30" value="${esc(s.title)}"></label><label>Last line<input id="sFoot" data-s="footer" maxlength="80" value="${esc(s.footer)}"></label></div>` : ''}<p class="mut" id="saved" role="status">Changes save by themselves. Leave these empty to show only “Estimate”.</p></div>
    <h2 class="sec">Screen</h2><div class="card"><label style="margin:0">Letter size<select id="sSize">${opt(18, 'Small', s.size)}${opt(20, 'Normal', s.size)}${opt(23, 'Big', s.size)}${opt(26, 'Very big', s.size)}</select></label></div>
    ${ON.stock ? `<div class="card"><label style="margin:0">Count stock<select id="sStock">${opt('', 'No', s.stock ? 1 : '')}${opt(1, 'Yes', s.stock ? 1 : '')}</select></label><p class="mut">Bills work the same either way.</p></div>` : ''}
    ${ON.print ? `<div class="card"><label style="margin:0">Printer<select id="pKind">${opt('', 'No printer', s.printer)}${opt('classic', 'Bluetooth' + (sup.classic ? '' : ' (not on this phone)'), s.printer)}${opt('ble', 'Bluetooth LE' + (sup.ble ? '' : ' (not on this phone)'), s.printer)}${opt('rawbt', 'RawBT app', s.printer)}</select></label>
    ${s.printer ? `<p class="mut">${{ classic: 'Pair the printer in the phone’s Bluetooth settings first. Then tap Test print and choose it.', ble: 'Turn the printer on, tap Test print and choose it.', rawbt: 'Install RawBT from the Play Store and set up the printer there first.' }[s.printer]}</p><div class="two"><label>Paper<select id="pPaper">${opt(58, '58 mm', s.paper)}${opt(80, '80 mm', s.paper)}</select></label><label>After saving<select id="pAuto">${opt(1, 'Print', s.autoPrint ? 1 : '')}${opt('', 'Do not print', s.autoPrint ? 1 : '')}</select></label></div><div id="st" style="margin-top:.7rem"></div><div class="two"><button class="btn pri" data-do="test">Test print</button><button class="btn" data-do="testPick" ${s.printer === 'rawbt' ? 'disabled' : ''}>Other printer</button></div>` : ''}</div>` : ''}<p class="mut" style="text-align:center">${VER}<span id="safe"></span></p>`;
  safe?.then(p => { if ($('#safe')) $('#safe').textContent = ` · storage ${p ? 'protected' : 'not protected'}`; });
  $('#onBill').oninput = e => { D.saveShop({ [e.target.dataset.s]: e.target.value.trim() }); C.changed(); };
  $('#onBill').onchange = () => { $('#saved').textContent = 'Saved.'; D.keepCopy(); copy(); };
  $('#sSize').onchange = e => { D.saveShop({ size: +e.target.value }); size(); }; if (ON.stock) $('#sStock').onchange = e => { D.saveShop({ stock: !!e.target.value }); C.changed(); };
  if (ON.print) $('#pKind').onchange = async e => { await P.forgetPrinter(); D.saveShop({ printer: e.target.value }); drawShop(); };
  if (printer()) { $('#pPaper').onchange = e => D.saveShop({ paper: +e.target.value }); $('#pAuto').onchange = e => D.saveShop({ autoPrint: !!e.target.value }); }
}
const size = () => { document.documentElement.style.fontSize = (shop.size || 20) * .9 + 'px'; };

/* ================= keeping it safe ================= */
const copyText = async () => { const d = await D.makeBackup(); return C.isEmpty(d) ? null : JSON.stringify(d); };
// The backup key is here but every item and bill is gone: the phone lost its stored data. Removed items stay as hidden rows, so this is never a normal state.
const lost = async () => { const c = await D.counts(); return D.lostSome(c) || (!c.items && !c.bills && !!(C.key() || D.secondCopy())); };
const copy = (now = false) => C.sync(copyText, now).then(ok => { if (ok) drawBackup(); return ok; });
function backupHtml() {
  const k = C.key(), last = C.lastCopy(), mine = D.lastBackup(), when = t => t ? `${dayName(t)}, ${clock(t)}` : 'not yet';
  return `${k ? `<div class="card"><b>Online backup is on</b><p>Bills and items are backed up by themselves and kept private.</p><p class="mut">Last backup: ${when(last)}</p><div class="acts two"><button class="btn pri" data-do="now">Back up now</button><button class="btn" data-do="link">Send recovery link</button></div><p class="mut">The recovery link works like a password. If this phone is lost, the link brings the shop back. Send it only to someone you trust.</p><button class="link" data-do="older">Older backups</button></div>`
    : online === 'free' ? '<div class="card"><b>Online backup is off</b><p>Turn it on, and a lost phone does not lose the shop. It is kept private.</p><div class="acts"><button class="btn pri" data-do="on">Turn on</button></div></div>'
    : online === 'taken' ? '<div class="card"><b>Bring your shop to this phone</b><p>Open the recovery link on this phone, or paste it here.</p><label>Recovery link<input id="kIn" autocomplete="off"></label><div class="acts"><button class="btn pri" data-do="join">Bring it in</button></div></div>' : ''}
    ${!ON.extras && (k || online === 'free') ? '' : `<div class="card"><b>Backup as a file</b><p class="mut">Send it to Google Drive or WhatsApp. Last file: ${when(mine)}</p><div class="acts two"><button class="btn ${k || online === 'free' ? '' : 'pri'}" data-do="file">Send a file</button><button class="btn" data-do="restore">Open a file</button></div></div>`}`;
}
const drawBackup = () => { const b = $('#bk'); if (b) b.innerHTML = backupHtml(); };                    // only this part, so half-typed shop details stay
async function sendFile() { if (await giveFile(new File([await copyText()], `galla-backup-${new Date().toLocaleDateString('en-CA')}.txt`, { type: 'text/plain' }))) { D.markBackup(); drawBackup(); notice(); } }  // .txt: Android does not share .json from web pages
async function bringIn(data, what) {
  const bills = await D.db.bills.count();
  if (!await ask(`${what}\n${data.items.length} items and ${data.bills.length} bills.${C.isSound(data) ? '' : '\n\nSome of it looks damaged. An older backup may be better.'}${items.length || bills ? `\n\nIt replaces the ${items.length} items and ${bills} bills on this phone.` : ''}`, 'Bring them in', 'Not now', !!(items.length || bills))) return false;
  let was = null; if (items.length || bills) { await copy(true); was = await D.makeBackup(); D.keepBefore(was); }      // what is here now can be brought back
  await D.restore(data); C.startNewPart(); C.note('restored', { items: data.items.length, bills: data.bills.length }); size(); await touched(); closeSheet(); go('bill'); toast('Everything is here', was && (() => once(async () => { await D.restore(D.readBackup(was)); C.startNewPart(); C.note('undo restore'); await touched(); }))); return true;
}
async function join(k) {
  const f = await C.find(k);
  if (f) { const d = D.readBackup(f.data); if (!d) throw new Error('This backup could not be read.'); if (!await bringIn(d, `Backup from ${dayName(f.at)}, ${clock(f.at)}.`)) return; }
  C.useKey(k); if (f) C.settled(f.at); else { C.changed(); await copy(true); }      // only looking must not send a copy over the shop's newest one
  notice(); draw();
}
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) once(async () => { let raw = null; try { raw = JSON.parse(await f.text()); } catch {} const d = D.readBackup(raw); if (!d) return toast('This is not a Galla backup file'); await bringIn(d, 'This backup has'); }); };

/* ================= shell ================= */
const VIEWS = { bill: drawBill, old: drawOld, ...(ON.replace ? { fix: drawFix } : {}), items: drawItems, shop: drawShop };
function draw() {
  const s = screen(); $('[data-go=fix]').hidden = !ON.replace; $('#fixTab').innerHTML = esc(W.tab) + (open ? `<i aria-label="${open} not finished">${open}</i>` : '');
  document.querySelectorAll('#nav button').forEach(b => { b.classList.toggle('on', b.dataset.go === s); b.dataset.go === s ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  document.body.classList.toggle('set', s === 'shop'); VIEWS[s](); drawBar();
}
// Screens are web addresses (#old, #items), so the phone's own Back button works.
const go = s => { closeSheet(); if (s === screen()) return draw(); if (s === 'bill') { history.pushState(null, '', location.pathname); draw(); scrollTo(0, 0); } else location.hash = s; };
addEventListener('hashchange', () => { if (/^#key=/.test(location.hash)) return linkOpened(); closeSheet(); draw(); scrollTo(0, 0); });
addEventListener('popstate', () => { if (!location.hash) { closeSheet(); draw(); } });

const actions = {
  add: id => add(+id), less: id => less(+id), cart: openCart, clear: clearBill, newFromSearch: () => openItem(null, query, true), low: () => { onlyLow = !onlyLow; draw(); },
  leave: () => { D.clearDraft(); draw(); toast('Nothing was changed'); },
  sample: () => once(async () => { for (const [name, price] of [['Steel dinner set', 1250], ['Glass set of 6', 350], ['Lunch box', 260], ['Non-stick kadhai', 899], ['Tea set', 480]]) await D.addItem({ name, price }); if (!shop.name) D.saveShop({ name: 'Demo Store' }); await touched(); }),
  open: async id => showBill(await D.db.bills.get(+id)), older: () => { days += 60; draw(); }, eraseMany: () => once(openErase),
  fixAdd: addFix, next: id => step(id), fixMore, newItem: () => screen() === 'bill' ? openItem(null, query, true) : openItem(), item: openItem, many: openMany,
  test: () => once(() => print(TEST())), testPick: () => once(() => print(TEST(), true)), file: () => once(sendFile), restore: () => $('#file').click(),
  on: () => once(async () => { await C.turnOn(); const ok = await copy(true); drawBackup(); notice(); toast(ok ? 'Backup is on. Now send the recovery link.' : 'It is on. The first backup will go when the internet is back.'); }),
  older: () => once(() => openOlder()),
  now: () => once(async () => { if (await lost()) return offerBack(); C.changed(); await D.keepCopy(); toast(await copy(true) ? 'Backed up' : 'Could not back up now. Check the internet.'); }),
  link: () => once(async () => { const text = `Galla recovery link. Keep it private: it opens the shop’s backup on a new phone.\n${C.recoveryLink()}`; if (navigator.share) try { await navigator.share({ text }); } catch (e) { if (e.name !== 'AbortError') throw e; } else { await navigator.clipboard.writeText(text); toast('Link copied'); } }),
  join: () => once(async () => { const k = C.cleanKey(val('kIn').split('key=').pop()); if (!k) return toast('This is not a recovery link'); await join(k); }),
  update: () => switchOver(), oldData: () => once(async () => { if (await bringIn(await D.oldGallaData(), 'The older Galla on this phone has')) notice(); }),
};
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'), b = e.target.closest('[data-do]'); if (g) return go(g.dataset.go); if (!b || b.disabled) return;
  if (b.dataset.do === 'close') return closeSheet();
  (sheet.contains(b) && act[b.dataset.do] || actions[b.dataset.do])?.(b.dataset.k ?? b.dataset.id, b);
});

async function notice() {
  const el = $('#notice'), first = await D.db.bills.orderBy('ts').first(), show = (t, l, a, attr = 'do') => { el.hidden = false; el.innerHTML = `<span class="grow">${t}</span><button class="btn auto" data-${attr}="${a}">${l}</button>`; };
  el.hidden = true; if (waiting) return show('A better Galla is ready.', 'Update', 'update');
  if (first && !C.key() && online === 'free') return show('Bills are only on this phone.', 'Turn on backup', 'shop', 'go');
  if (C.key() && C.waiting() && Date.now() - C.lastCopy() > 2 * 864e5) return show('No online backup for 2 days.', 'Back up', 'shop', 'go');
  if (first && Date.now() - Math.max(D.lastBackup(), C.key() ? C.lastCopy() : 0, first.ts) > 7 * 864e5) show('No backup for over a week.', 'Back up', 'shop', 'go');
}
function offerBack(damaged) {
  openSheet(damaged ? 'Some items look damaged' : 'Your items are missing', `<p>${damaged ? 'Some saved items or bills on this phone cannot be read properly.' : 'This phone lost some of its saved items.'} Your backup can bring them back.</p><p class="mut">Keep the internet on for this.</p>`,
    { back: () => once(bringBack) }, '<button class="btn pri" data-do="back">Bring them back</button>');
}
const at = d => Date.parse(d?.at) || 0, newer = (a, b) => a.rev && b.rev ? a.rev > b.rev : at(a) > at(b);
// True when the online copy is known to have later changes. Waits a few seconds at most, and no internet means no.
const onlineIsNewer = mine => !C.key() || !navigator.onLine ? false : Promise.race([C.find(C.key()).then(f => !!f && !C.isEmpty(f.data) && newer(f.data, mine)).catch(() => false), new Promise(r => setTimeout(r, 5000, false))]);
// Whichever is newer: the copy on this phone or the one online.
async function bringBack() {
  const mine = D.secondCopy(), k = C.key(); let f = null;
  try { f = k && await C.find(k); } catch (e) { if (!mine) throw e; }
  if (mine && (!f || C.isEmpty(f.data) || !newer(f.data, mine))) return bringIn(mine, `Saved on this phone ${dayName(at(mine))}, ${clock(at(mine))}.`);
  return k ? join(k) : toast('No backup was found');
}
async function openOlder(show = 30) {
  const mine = D.secondCopy(), was = D.before(), local = (d, t) => d ? [{ t: `${t}: ${dayName(at(d))}, ${clock(at(d))}`, d }] : [];
  let list = [], off = ''; try { list = await C.copies(C.key()); } catch (e) { off = e.message; if (!mine && !was) throw e; }
  const all = [...local(mine, 'On this phone'), ...local(was, 'Before the last restore'), ...list.map(c => ({ t: `${dayName(c.at)}, ${clock(c.at)}`, c }))];
  openSheet('Older backups', `<p class="mut">Choose one. You will see what is in it before anything changes.${off ? ' ' + esc(off) : ''}</p><div class="acts">${all.slice(0, show).map((x, i) => `<button class="btn" data-do="pick" data-i="${i}">${x.t}</button>`).join('')}${all.length > show ? '<button class="link" data-do="more">Show more</button>' : ''}</div>`,
    { more: () => once(() => openOlder(show + 60)), pick: (_, b) => once(async () => {
      const x = all[+b.dataset.i], raw = x.d || (await C.open(C.key(), x.c)).data; if (C.isEmpty(raw)) return toast('This backup is empty');
      const d = D.readBackup(raw); if (!d) return toast('This backup is damaged. Choose another one.'); await bringIn(d, `Backup from ${x.t}.`);
    }) });
}
async function welcome() {
  const old = await D.oldGallaData().catch(() => null);
  openSheet('Welcome to Galla', `${old ? '<div class="card" style="margin-bottom:.7rem"><b>Your older Galla is on this phone.</b><div class="acts"><button class="btn pri" data-do="oldData">Bring in items and bills</button></div></div>' : ''}<label style="margin:0">Shop name (if you want)<input id="wName" autocomplete="organization" maxlength="60"></label><label>Shop phone (if you want)<input id="wPhone" type="tel" autocomplete="tel"></label><p class="mut">These go on top of every bill. Leave them empty to show only “Estimate”.</p>${online === 'taken' ? '<p>Had Galla on another phone? Open your recovery link on this one.</p>' : ''}`,
    { start: () => { D.saveShop({ name: val('wName'), phone: val('wPhone'), ready: true }); closeSheet(); } }, '<button class="btn pri" data-do="start">Start</button>');
}
function linkOpened() {
  const k = C.cleanKey(location.hash.slice(5)); history.replaceState(null, '', location.pathname); draw();   // take the key out of the address bar at once
  once(async () => { if (!k) return toast('This recovery link is not complete'); if (k === C.key() && !await lost()) return toast('This phone already uses this link'); await join(k); });
}

// New versions arrive by themselves. They switch in only while no sheet is open: right after opening, or when he leaves the app.
// The unfinished bill is already saved, so nothing is lost. The button in the notice is for the impatient.
const opened = Date.now(); let reg = null, checked = Date.now(), asked = false;
const switchOver = () => { if (waiting && !sheet.open && !$('#ask').open) { asked = true; waiting.postMessage('SKIP_WAITING'); } };
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (asked) { asked = false; location.reload(); } });
  navigator.serviceWorker.register('/sw.js').then(r => {
    reg = r; const ready = () => { if (!had || !r.waiting) return; waiting = r.waiting; Date.now() - opened < 15e3 ? switchOver() : 0; notice(); };
    ready(); r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => w.state === 'installed' && ready()); });
    return r.update();
  }).catch(e => console.warn(e.message));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return switchOver();
    if (reg && Date.now() - checked > 3600e3) { checked = Date.now(); reg.update().catch(() => {}); }     // an app left open for days still finds updates
  });
}
const safe = navigator.storage?.persist?.().catch(() => false);     // asks Chrome never to clear this app's data by itself
addEventListener('online', () => copy()); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') copy('soon'); }); setInterval(() => copy(), 5 * 60e3);
size();
// An emptied database is filled again from the second copy before anything is shown or sent.
async function begin() {
  const c = await D.counts(), mine = D.secondCopy(); let filled = false;
  if (!c.items && !c.bills && mine) {
    C.note('lost', { items: mine.items.length, bills: mine.bills.length, behind: D.isBehind() });
    if (!D.isBehind() && !await onlineIsNewer(mine)) try { await D.restore(mine, true); filled = true; C.startNewPart(); C.changed(); C.note('filled', await D.counts()); } catch (e) { problem(e); }
  }
  await reload(); if (!filled) await D.keepCopy();
  D.counts().then(async c => C.note('open', { v: VER, ...c, safe: await safe })).catch(() => {});
  if (filled) toast('Your items were missing. Galla has put them back.');
}
try { await begin(); } catch (e) {                    // nothing is changed or sent when the saved items cannot be opened
  problem(e); openSheet('Galla could not open your items', '<p>They may still be on this phone. Please do not uninstall Galla or clear Chrome.</p><p>If the phone is full, free some space. Then try again.</p>', { retry: () => location.reload() }, '<button class="btn pri" data-do="retry">Try again</button>'); throw e;
}
notice(); copy('soon');
if (/^#key=/.test(location.hash)) linkOpened(); else if (await lost()) offerBack(); else if (!C.isSound(await D.makeBackup())) { C.note('damaged'); offerBack(true); } else if (!shop.ready && !items.length && !(await D.db.bills.count())) await welcome();
C.status().then(s => { online = s; drawBackup(); notice(); });
