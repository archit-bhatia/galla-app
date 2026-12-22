import * as D from './db.js';
import * as P from './print.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const n = v => P.round2(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const rs = v => '₹' + n(v);
const val = id => $('#' + id).value.trim();
const amount = s => { const v = parseFloat(s); return Number.isFinite(v) ? P.round2(v) : NaN; };
const clock = ts => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
const dayStart = (ts = Date.now()) => new Date(ts).setHours(0, 0, 0, 0);
const dayName = ts => dayStart(ts) === dayStart() ? 'Today' : new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: new Date(ts).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

let items = [], tab = 'bill', query = '', days = 14, busy = false, act = {};

let toastT;
const toastEl = $('#toast');      // kept here because redrawing a sheet removes it from the page
function toast(m) {
  const t = toastEl;
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);   // stay above an open sheet
  t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
const sheet = $('#sheet');
function openSheet(title, body, actions, foot = '') {
  act = actions; sheet.oninput = null;
  sheet.innerHTML = `<div class="head"><b>${title}</b><button class="x" data-do="close" aria-label="Close">×</button></div><div class="body">${body}</div>${foot ? `<div class="foot">${foot}</div>` : ''}`;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const closeSheet = () => sheet.open && sheet.close();
function ask(text, yes, no = 'Go back', bad = false) {
  return new Promise(done => {
    const d = $('#ask');
    d.innerHTML = `<p style="white-space:pre-line;margin-top:0">${esc(text)}</p><div class="acts"><button class="btn ${bad ? 'bad' : 'pri'}" value="1">${esc(yes)}</button><button class="btn" value="">${esc(no)}</button></div>`;
    d.returnValue = '';
    d.onclick = e => { const b = e.target.closest('button'); if (b) d.close(b.value); };
    d.onclose = () => done(d.returnValue === '1');
    d.showModal();
  });
}
// Runs one action at a time, so a double tap cannot save a bill twice.
async function once(fn) {
  if (busy) return; busy = true;
  try { await fn(); } catch (e) { console.error(e); toast('Something went wrong: ' + e.message); } finally { busy = false; }
}

/* ================= new bill ================= */
const lineOf = id => D.draft.lines.find(l => l.itemId === id);
const totals = () => P.billTotals(D.draft.lines, D.draft.discount);
const find = q => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return items.filter(i => w.every(x => i.name.toLowerCase().includes(x))); };
// Stock only shows when it is switched on and the item was counted. Below zero means the count is wrong, so say that.
const isLow = i => D.shop.stock && i.stock != null && i.stock <= i.low;
const count = i => i.stock == null ? 'Not counted' : i.stock < 0 ? 'Count again' : n(i.stock);
const stockText = i => !D.shop.stock || i.stock == null ? '' : `<span class="${isLow(i) ? 'low' : 'mut'}">${i.stock < 0 ? 'Count again' : n(i.stock) + ' left'}</span>`;

function billRow(i) {
  const l = lineOf(i.id);
  return `<div class="item ${l ? 'on' : ''}"><button class="tap" data-do="add" data-id="${i.id}"><b>${esc(i.name)}</b><span class="price">${rs(l ? l.price : i.price)}</span> &nbsp;${stockText(i)}</button>
  ${l ? `<div class="step"><button data-do="less" data-id="${i.id}" aria-label="One less">−</button><span class="num">${n(l.qty)}</span><button data-do="add" data-id="${i.id}" aria-label="One more">+</button></div>` : ''}</div>`;
}
function billList() {
  const hit = find(query), exact = items.some(i => i.name.toLowerCase() === query.toLowerCase());
  const make = query && !exact ? `<button class="btn" style="margin-top:10px" data-do="newFromSearch">+ Add new item “${esc(query)}”</button>` : '';
  if (!items.length && !query) return `<div class="empty"><p><b>No items yet</b></p><p>Add the things you sell once. After that, making a bill is just tapping them.</p><div class="acts"><button class="btn pri" data-do="newItem">Add first item</button><button class="btn" data-do="many">Paste a whole list</button></div></div>`;
  let top = '';
  if (!query && items.length > 12) {
    const often = [...items].filter(i => i.sold).sort((a, b) => b.sold - a.sold).slice(0, 6);
    if (often.length > 2) top = `<h2>Sold most</h2><div class="list">${often.map(billRow).join('')}</div><h2>All items</h2>`;
  }
  return top + (hit.length ? `<div class="list">${hit.map(billRow).join('')}</div>` : '') + make;
}
function drawBill() {
  $('#view').innerHTML = `<div class="search"><input id="q" type="search" placeholder="Search item" autocomplete="off" enterkeyhint="search" value="${esc(query)}" aria-label="Search item"></div><div id="hits">${billList()}</div>`;
  $('#q').oninput = e => { query = e.target.value.trim(); $('#hits').innerHTML = billList(); };
}
function drawCartbar() {
  const t = totals(), bar = $('#cartbar'); bar.hidden = tab !== 'bill' || !D.draft.lines.length;
  bar.innerHTML = `<button data-do="cart"><span>See bill (${n(t.qty)})</span><span class="num">${rs(t.total)}</span></button>`;
}
function changed() { D.saveDraft(); if (tab === 'bill') $('#hits').innerHTML = billList(); drawCartbar(); }
function addToBill(id) {
  const i = items.find(x => x.id === id), l = lineOf(id); if (!i) return;
  if (l) l.qty = P.round2(l.qty + 1); else D.draft.lines.push({ itemId: id, name: i.name, price: i.price, qty: 1 });
  navigator.vibrate?.(12); changed();
}
function less(id) {
  const l = lineOf(id); if (!l) return;
  l.qty = P.round2(l.qty - 1); if (l.qty <= 0) D.draft.lines.splice(D.draft.lines.indexOf(l), 1);
  changed();
}

function openCart() {
  const rows = D.draft.lines.map((l, k) => `<div class="line"><div class="row"><b class="grow">${esc(l.name)}</b><b class="num" id="lt${k}">${rs(P.lineTotal(l))}</b></div>
    <div class="row"><div class="step"><button data-do="cLess" data-k="${k}" aria-label="One less">−</button><input id="lq${k}" data-k="${k}" data-f="qty" inputmode="decimal" value="${l.qty}" aria-label="Quantity" style="width:58px;border:0;text-align:center;padding:0"><button data-do="cMore" data-k="${k}" aria-label="One more">+</button></div><span class="mut">×</span><span>₹</span><input class="grow" data-k="${k}" data-f="price" inputmode="decimal" value="${l.price}" aria-label="Price each"></div></div>`).join('');
  openSheet('Bill', `<div class="list">${rows}</div>
    <div class="two"><label>Discount ₹<input id="cDisc" inputmode="decimal" value="${D.draft.discount || ''}" placeholder="0"></label><label>Customer name<input id="cName" autocomplete="off" value="${esc(D.draft.customer)}" placeholder="Optional"></label></div>
    <p class="mut">You can change the price here for this bill only.</p>
    <button class="btn bad" data-do="clear">Clear this bill</button>`,
  {
    cLess: k => step(k, -1), cMore: k => step(k, 1),
    clear: async () => { if (await ask('Remove everything from this bill?', 'Yes, clear it', 'Go back', true)) { D.clearDraft(); changed(); closeSheet(); } },
    save: () => once(saveBill),
  }, `<div class="row" style="margin-bottom:10px"><span class="grow">Total</span><span class="big num" id="cTotal"></span></div><button class="btn pri" data-do="save">${D.shop.printer && D.shop.autoPrint ? 'Save and print' : 'Save bill'}</button>`);
  const show = () => { D.draft.lines.forEach((l, k) => { const e = $('#lt' + k); if (e) e.textContent = rs(P.lineTotal(l)); }); $('#cTotal').textContent = rs(totals().total); };
  const step = (k, d) => {
    const l = D.draft.lines[k]; l.qty = P.round2((l.qty || 0) + d);
    if (l.qty <= 0) { D.draft.lines.splice(k, 1); changed(); return D.draft.lines.length ? openCart() : closeSheet(); }
    $('#lq' + k).value = l.qty; show(); changed();
  };
  sheet.oninput = e => {
    const { k, f } = e.target.dataset;
    if (f) D.draft.lines[k][f] = Math.max(0, amount(e.target.value) || 0);
    else if (e.target.id === 'cDisc') D.draft.discount = Math.max(0, amount(e.target.value) || 0);
    else if (e.target.id === 'cName') D.draft.customer = e.target.value.trim();
    else return;
    show(); changed();
  };
  show();
}

async function saveBill() {
  const zero = D.draft.lines.find(l => !(l.qty > 0));
  if (zero) return toast(`Enter how many: ${zero.name}`);
  if (!D.draft.lines.length) return;
  const bill = await D.saveBill(D.draft);          // saved first, so a printer problem can never lose a bill
  D.clearDraft(); query = ''; await reload();
  navigator.vibrate?.(30);
  if (D.shop.printer && D.shop.autoPrint) { showBill(bill, 'Printing…'); await print(bill); } else showBill(bill, 'Bill saved.');
}

/* ================= one bill: view, print, share ================= */
function showBill(bill, status = '', bad = false) {
  const fresh = !!status;
  openSheet(`Bill ${bill.id} · ${rs(bill.total)}`, `<div id="st"></div><div id="paper"></div>
    <div class="acts two"><button class="btn ${fresh ? '' : 'pri'}" data-do="print">Print</button><button class="btn" data-do="share">Share</button></div>
    ${bill.cancelled ? '<p class="mut">This bill is cancelled and not counted in totals.</p>' : `<div class="acts two"><button class="btn" data-do="fix">Correct it</button><button class="btn bad" data-do="cancel">Cancel bill</button></div>`}`,
  {
    print: () => once(() => print(bill)), share: () => share(bill),
    cancel: () => once(async () => {
      if (!await ask(`Cancel bill ${bill.id} for ${rs(bill.total)}?\n\n${D.shop.stock ? 'The stock goes back and the bill leaves your totals.' : 'It will not count in your totals.'}`, 'Yes, cancel bill', 'Keep it', true)) return;
      await D.cancelBill(bill.id); await reload(); closeSheet(); toast(`Bill ${bill.id} cancelled`);
    }),
    fix: () => once(async () => {
      if (!await ask(`Bill ${bill.id} will be cancelled and opened again so you can change it. It gets a new number.${D.draft.lines.length ? '\n\nThe bill you are making now will be cleared.' : ''}`, 'Open it to correct')) return;
      if (!await D.cancelBill(bill.id)) return;
      Object.assign(D.draft, { lines: bill.lines.map(l => ({ ...l })), discount: bill.discount, customer: bill.customer }); D.saveDraft();
      await reload(); go('bill'); openCart();
    }),
  }, fresh ? '<button class="btn pri" data-do="close">Next bill</button>' : '');
  const c = P.drawReceipt(P.receiptRows(bill, D.shop), D.shop.paper === 80 ? 576 : 384, 20); c.className = 'paper';
  c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Bill ${bill.id}, total ${rs(bill.total)}`);
  $('#paper').append(c); if (status) setStatus(status, bad);
}
function setStatus(text, bad) { const s = $('#st'); if (s) { s.className = 'status' + (bad ? ' bad' : ''); s.textContent = text; } }

const printError = e => e.name === 'NotFoundError' ? 'No printer was picked. Turn the printer on and try again.'
  : ['NetworkError', 'InvalidStateError'].includes(e.name) ? 'Could not reach the printer. Check that it is on, near the phone and has paper.' : e.message;
async function print(bill, pick) {
  if (!D.shop.printer) { closeSheet(); go('more'); return toast('Choose your printer first'); }
  setStatus('Printing…');
  try {
    await P.sendToPrinter(D.shop.printer, P.receiptBytes(P.receiptRows(bill, D.shop), D.shop.paper), { pick });
    setStatus(D.shop.printer === 'rawbt' ? 'Sent to the RawBT app.' : 'Sent to the printer.');
    return true;
  } catch (e) { setStatus((bill.id ? 'The bill is saved, but it did not print. ' : '') + printError(e), true); }
}
async function share(bill) {
  const c = P.drawReceipt(P.receiptRows(bill, D.shop), 480, 28);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  await giveFile(new File([blob], `bill-${bill.id}.png`, { type: 'image/png' }));
}
async function giveFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Saved to Downloads'); return true;
}

/* ================= stock ================= */
let onlyLow = false;
function stockList() {
  const l = find(query).filter(i => !onlyLow || isLow(i));
  return l.length ? `<div class="list">${l.map(i => `<button class="item" data-do="item" data-id="${i.id}">${D.shop.stock ? `<span class="grow"><b>${esc(i.name)}</b><small>${rs(i.price)}${i.faulty ? ` · ${n(i.faulty)} faulty kept` : ''}</small></span><span class="num ${i.stock >= 0 && i.stock != null ? 'price' : 'mut'} ${isLow(i) ? 'low' : ''}">${count(i)}</span>` : `<b class="grow">${esc(i.name)}</b><span class="price num">${rs(i.price)}</span>`}</button>`).join('')}</div>`
    : `<div class="empty">${items.length ? 'Nothing here.' : 'No items yet. Add what you sell.'}</div>`;
}
function drawStock() {
  const low = items.filter(isLow).length;
  $('#view').innerHTML = `<div class="search"><input id="q" type="search" placeholder="Search item" autocomplete="off" value="${esc(query)}" aria-label="Search item"></div>
  <div class="acts two" style="margin:0 0 12px"><button class="btn pri" data-do="newItem">+ New item</button>${D.shop.stock ? `<button class="btn" data-do="low" aria-pressed="${onlyLow}">${onlyLow ? 'Show all' : `Running low (${low})`}</button>` : '<button class="btn" data-do="many">Paste a list</button>'}</div><div id="hits">${stockList()}</div>`;
  $('#q').oninput = e => { query = e.target.value.trim(); $('#hits').innerHTML = stockList(); };
}
const LOG = { open: 'Opening stock', sale: 'Sold', cancel: 'Bill cancelled', price: 'Price changed', ...Object.fromEntries(Object.entries(D.MOVES).map(([k, m]) => [k, m.label])) };

async function openItem(id) {
  const i = await D.db.items.get(id); if (!i) return;
  if (!D.shop.stock) return openEdit(i);
  const log = (await D.db.log.where('itemId').equals(id).sortBy('ts')).reverse().slice(0, 40);
  openSheet(esc(i.name), `<div class="card row"><div class="grow"><small>In stock</small><div class="big num ${isLow(i) ? 'low' : ''}">${count(i)}</div></div><div><small>Price</small><div class="price">${rs(i.price)}</div>${i.cost ? `<small>Bought at ${rs(i.cost)}</small>` : ''}</div></div>
    ${i.stock == null ? '<div class="acts"><button class="btn pri" data-do="mv" data-t="count">Count this item</button><button class="btn" data-do="edit">Change price or name</button></div>' : `<div class="acts two"><button class="btn pri" data-do="mv" data-t="in">+ Stock in</button><button class="btn" data-do="mv" data-t="out">− Stock out</button></div>
    <h2>Replacements</h2><p class="mut">${i.faulty ? `<b>${n(i.faulty)}</b> faulty kept, waiting for the supplier.` : 'No faulty pieces waiting.'}</p>
    <div class="acts two"><button class="btn" data-do="mv" data-t="gave">Gave to customer</button><button class="btn" data-do="mv" data-t="got" ${i.faulty ? '' : 'disabled'}>Got from supplier</button></div>
    <div class="acts two"><button class="btn" data-do="edit">Change price or name</button><button class="btn" data-do="mv" data-t="count">Correct the count</button></div>`}
    <h2>What happened</h2><div class="list">${log.map(m => `<div class="item"><span class="grow"><b>${LOG[m.type] || 'Stock changed'}${m.billId ? ` · bill ${m.billId}` : ''}</b><small>${dayName(m.ts)}, ${clock(m.ts)}${m.note ? ' · ' + esc(m.note) : ''}</small></span>${m.d ? `<span class="price num ${m.d < 0 ? 'low' : ''}">${m.d > 0 ? '+' : '−'}${n(Math.abs(m.d))}</span>` : ''}</div>`).join('') || '<div class="empty">Nothing yet.</div>'}</div>`,
  { mv: (_, b) => openMove(i, b.dataset.t), edit: () => openEdit(i) });
}
const MOVE_TEXT = {
  in: ['Stock came in', 'How many came in?'], out: ['Stock went out', 'How many went out? Not for sales: bills do that on their own.'],
  gave: ['Gave a replacement', 'How many good pieces did you give? The faulty ones are counted as kept for the supplier.'],
  got: ['Supplier replaced', 'How many good pieces came back?'], count: ['Correct the count', 'How many are really on the shelf now?'],
};
function openMove(i, t) {
  openSheet(MOVE_TEXT[t][0], `<b>${esc(i.name)}</b><p class="mut">${MOVE_TEXT[t][1]}${i.stock == null ? '' : `<br>In stock now: ${count(i)}`}</p><input id="mQty" inputmode="decimal" autocomplete="off" aria-label="Quantity" style="font-size:28px;font-weight:700"><label>Note<input id="mNote" placeholder="Optional, such as supplier name"></label>`,
    { ok: () => once(async () => {
      const q = amount(val('mQty'));
      if (!(t === 'count' ? q >= 0 : q > 0)) return toast('Enter a number');
      if (t === 'got' && q > i.faulty) return toast(`Only ${n(i.faulty)} faulty kept`);
      await D.moveStock(i.id, t, q, val('mNote')); await reload(); await openItem(i.id); toast('Stock updated');
    }) }, '<button class="btn pri" data-do="ok">Save</button>');
  $('#mQty').focus();
}
function openEdit(i, name = '', addAfter = false) {
  openSheet(i ? 'Change item' : 'New item', `<label>Name<input id="iName" autocomplete="off" value="${esc(i?.name ?? name)}"></label>
    <div class="two"><label>Selling price ₹<input id="iPrice" inputmode="decimal" value="${i?.price ?? ''}"></label><label>Bought at ₹<input id="iCost" inputmode="decimal" value="${i?.cost || ''}" placeholder="Optional"></label></div>
    ${D.shop.stock ? `<div class="two">${i ? '' : '<label>How many now<input id="iStock" inputmode="decimal" placeholder="Not counted"></label>'}<label>Warn when left<input id="iLow" inputmode="decimal" value="${i?.low ?? 5}"></label></div>` : ''}
    ${i ? '<div class="acts"><button class="btn bad" data-do="del">Remove item</button></div>' : ''}`,
  {
    ok: () => once(async () => {
      const f = { name: val('iName'), price: amount(val('iPrice')), cost: amount(val('iCost')) || 0, low: D.shop.stock ? amount(val('iLow')) || 0 : i?.low ?? 5 };
      if (!f.name) return toast('Enter the name'); if (!(f.price >= 0)) return toast('Enter the selling price');
      if (items.some(x => x.id !== i?.id && x.name.toLowerCase() === f.name.toLowerCase())) return toast('This item is already in the list');
      if (i) { await D.editItem(i.id, f); await reload(); return D.shop.stock ? openItem(i.id) : closeSheet(); }
      const id = await D.addItem({ ...f, stock: D.shop.stock && val('iStock') ? amount(val('iStock')) || 0 : null }); query = ''; await reload(); closeSheet();
      if (addAfter) addToBill(id); toast('Item added');
    }),
    del: () => once(async () => { if (await ask(`Remove ${i.name}? Old bills stay as they are.`, 'Yes, remove', 'Keep it', true)) { await D.hideItem(i.id); await reload(); closeSheet(); } }),
  }, '<button class="btn pri" data-do="ok">Save</button>');
  $(name ? '#iPrice' : '#iName').focus();
}
function openMany() {
  openSheet('Paste a list', `<p>One item on each line: name, price${D.shop.stock ? ', how many' : ''}.</p><textarea id="mText" rows="9" placeholder="${D.shop.stock ? 'Steel dinner set, 1250, 10&#10;Glass set of 6, 350, 24' : 'Steel dinner set, 1250&#10;Glass set of 6, 350'}"></textarea><p class="mut">Rows copied from a spreadsheet also work. Items already in the list are skipped.</p>`,
    { ok: () => once(async () => {
      const { good, bad } = D.parseList($('#mText').value); if (!good.length) return toast('No items found. Check the example.');
      const have = new Set(items.map(i => i.name.toLowerCase())), add = good.filter(g => !have.has(g.name.toLowerCase()) && have.add(g.name.toLowerCase()));
      if (!await ask(`Add ${add.length} items?${good.length - add.length ? `\n${good.length - add.length} already in the list.` : ''}${bad.length ? `\n\nCould not read:\n${bad.slice(0, 5).join('\n')}` : ''}`, 'Add them')) return;
      for (const g of add) await D.addItem(g); await reload(); closeSheet(); toast(`${add.length} items added`);
    }) }, '<button class="btn pri" data-do="ok">Check and add</button>');
}

/* ================= old bills ================= */
async function drawBills() {
  const since = dayStart() - (days - 1) * 864e5, bills = (await D.db.bills.where('ts').aboveOrEqual(since).toArray()).reverse();
  const month = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const live = (await D.db.bills.where('ts').aboveOrEqual(Math.min(month, dayStart())).toArray()).filter(b => !b.cancelled), sum = l => l.reduce((s, b) => s + b.total, 0);
  const today = live.filter(b => b.ts >= dayStart()), older = await D.db.bills.where('ts').below(since).count(), by = new Map();
  for (const b of bills) { const k = dayStart(b.ts); by.has(k) ? by.get(k).push(b) : by.set(k, [b]); }
  if (tab !== 'bills') return;
  $('#view').innerHTML = `<div class="card row"><div class="grow"><small>Today, ${today.length} bill${today.length === 1 ? '' : 's'}</small><div class="big num">${rs(sum(today))}</div></div><div><small>This month</small><div class="price num">${rs(sum(live))}</div></div></div>
  ${[...by].map(([k, l]) => `<div class="day"><span>${dayName(k)}</span><span class="num">${rs(sum(l.filter(b => !b.cancelled)))}</span></div><div class="list">${l.map(b => `<button class="item" data-do="open" data-id="${b.id}"><span class="grow"><b>${b.customer ? esc(b.customer) : 'Bill ' + b.id}</b><small>${clock(b.ts)} · ${esc(b.lines.map(x => x.name).join(', ').slice(0, 60))}</small></span><span class="price num" ${b.cancelled ? 'style="text-decoration:line-through;color:var(--mut)"' : ''}>${rs(b.total)}</span></button>`).join('')}</div>`).join('') || '<div class="empty">Bills you save will show here.</div>'}
  ${older ? '<button class="btn" style="margin-top:16px" data-do="older">Show older bills</button>' : ''}`;
}

/* ================= settings ================= */
const TEST = { id: 0, ts: Date.now(), total: 100, discount: 0, customer: '', lines: [{ name: 'Test item', price: 50, qty: 2 }] };
function drawMore() {
  const s = D.shop, sup = P.support(), last = D.lastBackup(), opt = (v, t, ok) => `<option value="${v}" ${s.printer === v ? 'selected' : ''}>${t}${ok ? '' : ' (not on this phone)'}</option>`;
  $('#view').innerHTML = `<h1>Settings</h1><div class="card" id="shopForm"><b>On the bill</b>
    <label>Shop name<input id="sName" value="${esc(s.name)}"></label><label>Phone<input id="sPhone" type="tel" value="${esc(s.phone)}"></label><label>Address<input id="sAddr" value="${esc(s.address)}"></label>
    <div class="two"><label>Heading<input id="sTitle" value="${esc(s.title)}"></label><label>Last line<input id="sFoot" value="${esc(s.footer)}"></label></div><div class="acts"><button class="btn pri" data-do="shop">Save</button></div></div>
  <h2>Printer</h2><div class="card"><label style="margin:0">Connection<select id="pKind"><option value="">No printer</option>${opt('classic', 'Bluetooth (most printers)', sup.classic)}${opt('ble', 'Bluetooth LE', sup.ble)}${opt('rawbt', 'RawBT app', sup.rawbt)}</select></label>
    <p class="mut">${{ '': 'You can use the app without a printer and share bills on WhatsApp.', classic: 'First pair the printer in the phone’s Bluetooth settings. Then tap Test print and pick it.', ble: 'Turn the printer on, tap Test print and pick it from the list.', rawbt: 'Install RawBT from the Play Store and set up the printer there. Use this if the other two do not work.' }[s.printer]}</p>
    ${s.printer ? `<div class="two"><label>Paper width<select id="pPaper"><option value="58" ${s.paper === 58 ? 'selected' : ''}>58 mm (small)</option><option value="80" ${s.paper === 80 ? 'selected' : ''}>80 mm (wide)</option></select></label><label>After saving a bill<select id="pAuto"><option value="1" ${s.autoPrint ? 'selected' : ''}>Print it</option><option value="" ${s.autoPrint ? '' : 'selected'}>Do not print</option></select></label></div>
    <div id="st" style="margin-top:12px"></div><div class="acts two"><button class="btn pri" data-do="test">Test print</button><button class="btn" data-do="pick" ${s.printer === 'rawbt' ? 'disabled' : ''}>Change printer</button></div>` : ''}</div>
  <h2>Backup</h2><div class="card"><p style="margin-top:0">Everything is kept on this phone only. Send a backup to Google Drive or WhatsApp every week, so a lost phone does not lose the shop.</p><p class="mut">Last backup: ${last ? `${dayName(last)}, ${clock(last)}` : 'never'}</p>
    <div class="acts two"><button class="btn pri" data-do="backup">Send backup</button><button class="btn" data-do="restore">Restore</button></div></div>
  <h2>Stock</h2><div class="card"><label style="margin:0">Keep count of stock<select id="sStock"><option value="">No, only bills and prices</option><option value="1" ${s.stock ? 'selected' : ''}>Yes, count stock</option></select></label><p class="mut">Bills work the same either way. You can count items one by one, whenever you have time.</p></div>
  <h2>Items</h2><button class="btn" data-do="many">Paste a whole list</button><p class="mut" style="text-align:center;margin-top:24px">Galla 2.1</p>`;
  $('#sStock').onchange = e => { D.saveShop({ stock: !!e.target.value }); onlyLow = false; tabName(); };
  $('#pKind').onchange = async e => { await P.forgetPrinter(); D.saveShop({ printer: e.target.value }); drawMore(); };
  if (s.printer) { $('#pPaper').onchange = e => D.saveShop({ paper: +e.target.value }); $('#pAuto').onchange = e => D.saveShop({ autoPrint: !!e.target.value }); }
}
async function backup() {
  const text = JSON.stringify(await D.makeBackup());
  // .txt because Android's share menu does not accept .json files from web pages
  if (await giveFile(new File([text], `galla-backup-${new Date().toLocaleDateString('en-CA')}.txt`, { type: 'text/plain' }))) { D.markBackup(); notice(); if (tab === 'more') drawMore(); }
}
async function restoreFrom(data, what) {
  const bills = await D.db.bills.count();
  if (!await ask(`${what}: ${data.items.length} items and ${data.bills.length} bills.${items.length || bills ? `\n\nThis replaces the ${items.length} items and ${bills} bills on this phone now.` : ''}`, 'Bring them in', 'Not now', !!items.length)) return;
  await D.restore(data); await reload(); go('bill'); toast('Done. Everything is here.');
}
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) once(async () => {
  let d = null; try { d = D.readBackup(JSON.parse(await f.text())); } catch {}
  if (!d) return toast('This is not a Galla backup file'); await restoreFrom(d, 'This backup has');
}); };

/* ================= shell ================= */
const actions = {
  add: id => addToBill(+id), less: id => less(+id), cart: openCart, newItem: () => openEdit(null), many: openMany,
  newFromSearch: () => openEdit(null, query, true), item: id => openItem(+id), low: () => { onlyLow = !onlyLow; drawStock(); },
  open: async id => showBill(await D.db.bills.get(+id)), older: () => { days += 60; drawBills(); },
  shop: () => { D.saveShop({ name: val('sName'), phone: val('sPhone'), address: val('sAddr'), title: val('sTitle') || 'ESTIMATE', footer: val('sFoot') }); toast('Saved'); },
  test: () => once(() => print({ ...TEST, ts: Date.now() })), pick: () => once(() => print({ ...TEST, ts: Date.now() }, true)),
  backup: () => once(backup), restore: () => $('#file').click(), update: () => waiting?.postMessage('SKIP_WAITING'),
  oldData: () => once(async () => { await restoreFrom(await D.oldGallaData(), 'The old Galla has'); notice(); }),
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-do]'), t = e.target.closest('[data-tab]');
  if (t) return go(t.dataset.tab);
  if (!b || b.disabled) return;
  if (b.dataset.do === 'close') return closeSheet();
  (sheet.contains(b) && act[b.dataset.do] || actions[b.dataset.do])?.(b.dataset.k ?? b.dataset.id, b);
});
sheet.addEventListener('close', () => { if (sheet.open) return; // reopened straight away
  sheet.innerHTML = ''; document.body.append(toastEl); draw(); });

function draw() { ({ bill: drawBill, stock: drawStock, bills: drawBills, more: drawMore })[tab](); drawCartbar(); }
function go(t) { closeSheet(); if (t !== tab) query = ''; tab = t; document.querySelectorAll('#nav button').forEach(b => { b.classList.toggle('on', b.dataset.tab === t); b.toggleAttribute('aria-current', b.dataset.tab === t); }); draw(); scrollTo(0, 0); }
const tabName = () => { $('[data-tab=stock] span').textContent = D.shop.stock ? 'Stock' : 'Items'; };
async function reload() { items = await D.allItems(); tabName(); draw(); }

let waiting = null;
async function notice() {
  const el = $('#notice'), show = (text, label, action) => { el.hidden = false; el.innerHTML = `<span class="grow">${text}</span><button class="btn auto" data-do="${action}">${label}</button>`; };
  el.hidden = true;
  if (waiting) return show('A new version is ready.', 'Update', 'update');
  const first = await D.db.bills.orderBy('ts').first();
  if (!items.length && !first && await D.oldGallaData().catch(() => null)) return show('Your items from the old Galla are on this phone.', 'Bring in', 'oldData');
  if (first && Date.now() - Math.max(D.lastBackup(), first.ts) > 7 * 864e5) show('No backup for over a week.', 'Send backup', 'backup');
}
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller; let gone = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (waiting && !gone) { gone = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(r => {
    const ready = w => { if (w && had) { waiting = w; notice(); } };
    ready(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => w.state === 'installed' && ready(w)); });
  }).catch(console.error);
}
navigator.storage?.persist?.();
await reload(); go('bill'); notice();
