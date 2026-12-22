import * as D from './db.js';
import * as P from './print.js';
import * as C from './cloud.js';

// The words on the replacement screens. Change them here to the ones the shop uses.
const W = {
  title: 'Replacements', add: 'A piece came back',
  swap: ['I gave a new one', 'You keep the old piece for the company.'], keep: ['I kept it to get it fixed', 'It goes back to this customer later.'],
  at: { shop: 'With me', maker: 'Sent to company', ready: 'Back from company', done: 'Finished' },
  next: { maker: 'I sent it to the company', ready: 'It came back', done: r => r.swap ? 'It came back' : 'I gave it to the customer' },
};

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

let items = [], busy = false, act = {}, lit = -1, days = 14, online = 'off', waiting = null, names = [];
const screen = () => location.hash.slice(1) || 'bill';

/* ================= small pieces ================= */
const toastEl = $('#toast'), sheet = $('#sheet'); let toastT;
function toast(text, undo) {
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(toastEl);
  toastEl.textContent = text; toastEl.classList.add('on');
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { toastEl.classList.remove('on'); undo(); }; toastEl.append(b); }
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), undo ? 6000 : 2800);
}
function openSheet(title, body, actions = {}, close = 'Close') {
  act = actions; sheet.oninput = sheet.onkeydown = null;
  sheet.innerHTML = `<div class="head"><b>${title}</b><button data-do="close">${close}</button></div><div class="body">${body}</div>`;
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
// One action at a time, so a double tap cannot save a bill twice.
async function once(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { console.error(e); toast(e.message || 'Something went wrong'); } finally { busy = false; } }
async function reload() { items = await D.allItems(); names = await D.customers(); draw(); }
async function touched() { C.changed(); await reload(); copy(); }          // call after every change to saved data
const nameList = () => `<datalist id="names">${names.slice(0, 200).map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;

/* Big number pad. boxes: [{ id, label, value, rs }]. Calls done(values). */
function pad(title, boxes, { note = '', extra = '', button = 'Done', live, done, more = {} }) {
  let on = 0, fresh = true; const v = boxes.map(b => b.value === '' || b.value == null ? '' : String(b.value));
  openSheet(title, `${note}<div class="${boxes.length > 1 ? 'two' : ''}">${boxes.map((b, i) => `<button class="box" data-do="box" data-k="${i}"><small>${b.label}</small><span class="big num" id="b${i}"></span></button>`).join('')}</div>
    <p id="live" class="num" style="min-height:1.5rem;font-weight:700;text-align:right"></p><div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '.', 0, '⌫'].map(k => `<button data-do="key" data-k="${k}" ${k === '⌫' ? 'aria-label="Rub out"' : ''}>${k}</button>`).join('')}</div>
    <div id="extra">${extra}</div><div class="acts"><button class="btn pri" data-do="ok">${button}</button></div>`,
  { ...more, box: k => { on = +k; fresh = true; show(); }, key: press, ok: () => once(async () => {
    const out = v.map(x => P.round2(parseFloat(x) || 0)), empty = v.findIndex((x, i) => x === '' || (boxes[i].min && !(out[i] > 0)));
    if (empty >= 0) { on = empty; fresh = true; show(); return toast(`Enter ${boxes[empty].label.toLowerCase()}`); }
    await done(out);
  }) }, 'Go back');
  function press(k) {
    let x = fresh && k !== '⌫' ? '' : v[on]; fresh = false;
    if (k === '⌫') x = x.slice(0, -1); else if (k === '.') x = x.includes('.') ? x : (x || '0') + '.'; else if (x.replace('.', '').length < 8 && !/\.\d\d$/.test(x)) x = x === '0' ? k : x + k;
    v[on] = x; navigator.vibrate?.(8); show();
  }
  function show() { boxes.forEach((b, i) => { $('#b' + i).textContent = v[i] === '' ? '\u00a0' : (b.rs ? '₹' : '') + v[i]; $('#b' + i).parentElement.classList.toggle('on', i === on); }); if (live) $('#live').textContent = live(v.map(x => parseFloat(x) || 0)); }
  sheet.onkeydown = e => { if (/^[0-9.]$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('⌫'); else if (e.key === 'Enter') { e.preventDefault(); act.ok(); } };
  const first = boxes.findIndex(b => b.value === '' || b.value == null); on = Math.max(0, first); show();
}

/* ================= the bill (home) ================= */
const totals = () => P.billTotals(draft.lines, draft.discount);
function lineHtml(l, k) {
  return `<div class="ln ${k === lit ? 'new' : ''}"><button class="top" data-do="line" data-k="${k}"><b class="grow">${esc(l.name)}</b><span class="amt num">${rs(P.lineTotal(l))}</span></button>
    <div class="row"><button class="each grow num" data-do="line" data-k="${k}">${rs(l.price)} each</button><div class="step"><button data-do="less" data-k="${k}" aria-label="One less ${esc(l.name)}">−</button><span class="num">${n(l.qty)}</span><button data-do="plus" data-k="${k}" aria-label="One more ${esc(l.name)}">+</button></div></div></div>`;
}
const HOW = '<ol class="how"><li>Add what you are selling</li><li>Tap Done</li><li>Send the bill on WhatsApp</li></ol>';
function drawBill() {
  const L = draft.lines, t = totals();
  $('#top').innerHTML = draft.editId ? `<h1>Changing bill ${draft.editId}</h1><button data-do="leave">Leave as it was</button>` : '<h1>New bill</h1><button data-go="old">Old bills</button><button data-go="more">More</button>';
  $('#view').innerHTML = `<div class="page"><input class="who" id="who" list="names" autocomplete="off" enterkeyhint="done" maxlength="60" placeholder="Customer name (if you want)" aria-label="Customer name" value="${esc(draft.customer)}">${nameList()}
    ${L.map(lineHtml).join('')}${!L.length && !names.length && !items.length ? HOW : ''}
    ${t.discount ? `<div class="ln row"><span class="grow">Less</span><span class="num">− ${rs(t.discount)}</span></div>` : ''}
    <button class="btn add" data-do="pick">+ Add ${L.length ? 'another' : 'an'} item</button></div>
    ${L.length && !draft.editId ? '<button class="btn quiet" data-do="clear">Clear this bill</button>' : ''}`;
  $('#who').oninput = e => { draft.customer = e.target.value.trim(); D.saveDraft(); };
  const bar = $('#bar'); bar.hidden = !L.length;
  bar.innerHTML = `<div class="total"><button class="link" data-do="total">Change total</button><span class="big num">${rs(t.total)}</span></div><button class="btn pri" data-do="done">Done</button>`;
  lit = -1;
}
const keep = () => { D.saveDraft(); if (!sheet.open) draw(); };
function plus(k, d) {
  const L = draft.lines, l = L[k], q = P.round2(l.qty + d); navigator.vibrate?.(8);
  if (q > 0) { l.qty = q; return keep(); }
  L.splice(k, 1); keep(); toast(`${l.name} removed`, () => { L.splice(k, 0, l); keep(); });
}

/* choose an item, used for bills and replacements */
function picker(title, choose, { blank } = {}) {
  let q = '';
  const often = [...items].filter(i => i.sold).sort((a, b) => b.sold - a.sold).slice(0, 6), row = i => `<button class="item" data-do="pickItem" data-id="${i.id}"><b class="grow">${esc(i.name)}</b><span class="num">${rs(i.price)}</span></button>`;
  const hits = () => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean), found = items.filter(i => w.every(x => i.name.toLowerCase().includes(x)));
    const make = q && !items.some(i => i.name.toLowerCase() === q.toLowerCase()) ? `<button class="btn pri" style="margin-bottom:.6rem" data-do="pickNew">Add “${esc(q)}”</button>` : '';
    if (q) return make + (found.length ? `<div class="list">${found.map(row).join('')}</div>` : '');
    if (!items.length) return '<p class="empty">Write the name of what you are selling. Next time it will be here to tap.</p>';
    return (items.length > 12 && often.length > 2 ? `<h2>Sold most</h2><div class="list">${often.map(row).join('')}</div><h2>All</h2>` : '') + `<div class="list">${items.map(row).join('')}</div>`;
  };
  openSheet(title, `<div class="sticky"><input id="pq" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" maxlength="60" placeholder="${items.length ? 'Find, or write a new name' : 'Name of the item'}" aria-label="Item name"></div><div id="hits">${hits()}</div>${blank ? '<button class="btn quiet" data-do="blank">Add only a price, no name</button>' : ''}`,
    { pickItem: id => choose(items.find(i => i.id === +id)), pickNew: () => choose(null, q), blank }, 'Go back');
  sheet.oninput = e => { q = e.target.value.trim().replace(/\s+/g, ' '); $('#hits').innerHTML = hits(); };
  sheet.onkeydown = e => { if (e.key !== 'Enter' || !q) return; const same = items.find(i => i.name.toLowerCase() === q.toLowerCase()); same ? choose(same) : choose(null, q); };
  if (!items.length) $('#pq').focus();
}
function addItem(i, name) {
  if (!i) return editLine(null, name);
  let k = draft.lines.findIndex(l => l.itemId === i.id);
  if (k >= 0) draft.lines[k].qty = P.round2(draft.lines[k].qty + 1); else k = draft.lines.push({ itemId: i.id, name: i.name, price: i.price, qty: 1 }) - 1;
  lit = k; D.saveDraft(); closeSheet();
}
function editLine(k, name) {
  const l = k == null ? { itemId: null, name: name || 'Item', price: '', qty: 1, isNew: !!name } : draft.lines[k], it = items.find(i => i.id === l.itemId); let use = !!l.keep;
  const tick = it ? `<label class="tick"><input type="checkbox" id="keepP" ${use ? 'checked' : ''}>Use this price every time</label>` : '';
  pad(esc(l.name), [{ label: 'How many', value: l.qty, min: true }, { label: 'Price of one', value: l.price, rs: true }], {
    live: ([q, p]) => q && p ? `${n(q)} × ${rs(p)} = ${rs(q * p)}` : '', button: k == null ? 'Add to bill' : 'Done',
    extra: tick + (k == null ? '' : '<button class="btn quiet" data-do="drop">Remove from bill</button>'),
    more: { drop: () => { const [x] = draft.lines.splice(k, 1); D.saveDraft(); closeSheet(); toast(`${x.name} removed`, () => { draft.lines.splice(k, 0, x); keep(); }); } },
    done: ([qty, price]) => {
      if (it) { l.keep = $('#keepP').checked && price !== it.price; }
      Object.assign(l, { qty, price }); lit = k ?? draft.lines.push(l) - 1; D.saveDraft(); closeSheet();
    },
  });
}
function changeTotal() {
  const { subtotal, total } = totals();
  pad('Change total', [{ label: 'Customer will pay', value: total, rs: true }], { note: `<p>The items add up to <b>${rs(subtotal)}</b>.</p>`,
    live: ([v]) => v < subtotal ? `Less ${rs(subtotal - v)}` : '', done: ([v]) => { if (v > subtotal) return toast('To charge more, change the price of an item'); draft.discount = P.round2(subtotal - v); D.saveDraft(); closeSheet(); } });
}
async function finish() {
  const editing = draft.editId, bill = await D.saveBill(draft);           // saved before anything is sent or printed
  D.clearDraft(); await touched(); navigator.vibrate?.(25);
  showBill(bill, editing ? 'Bill changed.' : 'Bill saved.');
  if (shop.printer && shop.autoPrint && !editing) await print(bill);
}

/* ================= one saved bill ================= */
function showBill(bill, status = '') {
  if (bill.cancelled) openSheet(`Bill ${bill.id}`, `<div class="status bad">This bill is deleted. It is not counted.</div><div id="slip"></div><button class="btn pri" data-do="undelete">Bring it back</button>`, { undelete: () => once(async () => { await D.setDeleted(bill.id, false); await touched(); showBill(await D.db.bills.get(bill.id), 'Bill is back.'); }) });
  else openSheet(`Bill ${bill.id}`, `<div id="st"></div><button class="btn send" data-do="pic">Send picture on WhatsApp</button><div class="acts"><button class="btn" data-do="msg">Send as a message</button>${shop.printer ? '<button class="btn" data-do="print">Print</button>' : ''}</div>
    <div id="slip"></div>${status ? '<button class="btn pri" data-do="close">Make next bill</button>' : ''}<div class="two" style="margin-top:.6rem"><button class="btn quiet" data-do="change">Change bill</button><button class="btn quiet" data-do="del">Delete bill</button></div>`,
  {
    pic: () => once(() => sendPicture(bill)), msg: () => sendMessage(bill, status), print: () => once(() => print(bill)),
    change: () => { D.changeBill(bill); go('bill'); closeSheet(); },
    del: () => once(async () => { await D.setDeleted(bill.id, true); await touched(); closeSheet(); toast(`Bill ${bill.id} deleted`, () => once(async () => { await D.setDeleted(bill.id, false); await touched(); })); }),
  });
  const c = P.drawReceipt(P.receiptRows(bill, shop), 384, 20, 2); c.className = 'slip'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Bill ${bill.id}, total ${rs(bill.total)}`); $('#slip').append(c);
  if (status) setStatus(status);
}
function setStatus(t, bad) { const s = $('#st'); if (s) { s.className = 'status' + (bad ? ' bad' : ''); s.style.marginBottom = '.7rem'; s.textContent = t; } }
async function sendPicture(bill) {
  const c = P.drawReceipt(P.receiptRows(bill, shop), 440, 30, 2), blob = await new Promise(r => c.toBlob(r, 'image/png'));
  await giveFile(new File([blob], `bill-${bill.id}.png`, { type: 'image/png' }));
}
function sendMessage(bill, status) {
  openSheet('Send as a message', `<label style="margin:0">Customer’s mobile number<input id="ph" type="tel" inputmode="tel" autocomplete="off" placeholder="98765 43210" value="${esc(bill.phone || '')}"></label><p class="mut">The number does not have to be saved in your phone. Leave it empty to choose someone in WhatsApp.</p><div class="acts"><button class="btn send" data-do="go">Open WhatsApp</button></div>`,
    { go: () => once(async () => {
      const m = P.mobile(val('ph')); if (m === null) return toast('Check the number. It should have 10 digits.');
      if (m && m.slice(2) !== bill.phone) { bill.phone = m.slice(2); await D.db.bills.update(bill.id, { phone: bill.phone }); C.changed(); }
      openUrl(P.whatsappUrl(P.billText(bill, shop), m, android)); showBill(bill, status);
    }) }, 'Go back');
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
const billRow = b => `<button class="item" data-do="open" data-id="${b.id}"><span class="grow"><b class="${b.cancelled ? 'gone' : ''}">${b.customer ? esc(b.customer) : 'Bill ' + b.id}</b><small>${esc(b.lines.map(x => x.name).join(', ').slice(0, 70))}</small></span><span class="num ${b.cancelled ? 'gone' : ''}">${rs(b.total)}</span></button>`;
const sum = l => l.reduce((s, b) => s + (b.cancelled ? 0 : b.total), 0);
async function drawOld() {
  const since = dayStart() - (days - 1) * 864e5, bills = await D.db.bills.where('ts').aboveOrEqual(since).reverse().sortBy('ts'), older = await D.db.bills.where('ts').below(since).count(), by = new Map();
  for (const b of bills) by.set(dayStart(b.ts), [...(by.get(dayStart(b.ts)) || []), b]);
  if (screen() !== 'old') return;
  $('#view').innerHTML = `<input id="oq" type="search" autocomplete="off" placeholder="Find a customer or item" aria-label="Find a customer or item"><div id="found"></div><div id="all"><div class="card" style="margin-top:.7rem"><small>Sold today</small><div class="big num">${rs(sum(bills.filter(b => b.ts >= dayStart())))}</div></div>
    ${[...by].map(([d, l]) => `<h2><span>${dayName(d)}</span><span class="num">${rs(sum(l))}</span></h2><div class="list">${l.map(billRow).join('')}</div>`).join('') || '<p class="empty">Your bills will be here.</p>'}${older ? '<div class="acts"><button class="btn" data-do="older">Show older bills</button></div>' : ''}</div>`;
  let turn = 0;
  $('#oq').oninput = async e => {
    const q = e.target.value.trim().toLowerCase(), my = ++turn; if (!q) { $('#found').innerHTML = ''; $('#all').hidden = false; return; }
    const hit = (await D.db.bills.orderBy('ts').reverse().toArray()).filter(b => (b.customer + ' ' + b.id + ' ' + (b.phone || '') + ' ' + b.lines.map(l => l.name).join(' ')).toLowerCase().includes(q)); if (my !== turn || !$('#found')) return;
    const live = hit.filter(b => !b.cancelled); $('#all').hidden = true;
    $('#found').innerHTML = `<h2><span>${live.length} bill${live.length === 1 ? '' : 's'}</span><span class="num">${rs(sum(live))}</span></h2>${hit.length ? `<div class="list">${hit.slice(0, 100).map(billRow).join('')}</div>` : ''}`;
  };
}

/* ================= replacements ================= */
async function drawFix() {
  const all = (await D.db.repairs.orderBy('ts').reverse().toArray()), done = all.filter(r => r.stage === 'done').slice(0, 30); if (screen() !== 'fix') return;
  const card = r => { const nx = D.NEXT(r), at = r.steps[r.steps.length - 1].ts; return `<div class="card"><div class="row"><b class="grow">${esc(r.name)}${r.qty !== 1 ? ` × ${n(r.qty)}` : ''}</b><button class="link" data-do="fixMore" data-id="${r.id}">More</button></div><small>${r.swap ? 'You gave a new one' : `${r.who ? esc(r.who) : 'Customer'} is waiting`}${r.swap && r.who ? ' to ' + esc(r.who) : ''} · ${dayName(at)}</small>${nx ? `<div class="acts"><button class="btn pri" data-do="next" data-id="${r.id}">${typeof W.next[nx] === 'function' ? W.next[nx](r) : W.next[nx]}</button></div>` : ''}</div>`; };
  $('#view').innerHTML = `<button class="btn pri" data-do="fixAdd">+ ${W.add}</button>${['ready', 'shop', 'maker'].map(s => { const l = all.filter(r => r.stage === s); return l.length ? `<h2><span>${W.at[s]}</span><span>${n(l.reduce((a, r) => a + r.qty, 0))}</span></h2>${l.map(card).join('')}` : ''; }).join('') || '<p class="empty">When a customer brings back a bad piece, write it here. You will see where each piece is.</p>'}
    ${done.length ? `<h2>${W.at.done}</h2><div class="list">${done.map(r => `<button class="item" data-do="fixMore" data-id="${r.id}"><span class="grow"><b>${esc(r.name)}</b><small>${r.who ? esc(r.who) + ' · ' : ''}${dayName(r.steps[r.steps.length - 1].ts)}</small></span></button>`).join('')}</div>` : ''}`;
}
function addFix() {
  picker('Which item came back?', (i, name) => {
    let swap = null; const nm = i?.name || name;
    const form = () => openSheet(esc(nm), `<p><b>What did you do?</b></p><div class="acts">${[[true, W.swap], [false, W.keep]].map(([v, t]) => `<button class="box ${swap === v ? 'on' : ''}" data-do="kind" data-k="${v}" aria-pressed="${swap === v}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>
      <label>Customer name<input id="fWho" list="names" autocomplete="off" maxlength="60"></label>${nameList()}<label>Mobile number (if you want)<input id="fPh" type="tel" inputmode="tel" autocomplete="off"></label><label>How many pieces<input id="fQty" inputmode="numeric" value="1"></label><div class="acts"><button class="btn pri" data-do="ok">Save</button></div>`,
    { kind: v => { swap = v === 'true'; sheet.querySelectorAll('[data-do=kind]').forEach(b => { const on = b.dataset.k === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); },
      ok: () => once(async () => {
        const q = P.round2(parseFloat(val('fQty'))), ph = P.mobile(val('fPh'));
        if (swap === null) return toast('Choose what you did'); if (!swap && !val('fWho')) { $('#fWho').focus(); return toast('Write whose piece it is'); }
        if (!(q > 0)) return toast('Enter how many pieces'); if (ph === null) return toast('Check the number. It should have 10 digits.');
        await D.addRepair({ itemId: i?.id, name: nm, qty: q, who: val('fWho'), phone: ph.slice(2), swap }); await touched(); closeSheet(); toast('Saved');
      }) }, 'Go back');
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
const isLow = i => shop.stock && i.stock != null && i.stock <= i.low, count = i => i.stock == null ? 'Not counted' : i.stock < 0 ? 'Count again' : n(i.stock) + ' left';
function drawItems() {
  $('#view').innerHTML = `<div class="two"><button class="btn pri" data-do="newItem">+ New item</button><button class="btn" data-do="many">Add a list</button></div><div style="margin-top:.7rem">${items.length ? `<div class="list">${items.map(i => `<button class="item" data-do="item" data-id="${i.id}"><span class="grow"><b>${esc(i.name)}</b>${shop.stock ? `<small class="${isLow(i) ? 'low' : ''}">${count(i)}</small>` : ''}</span><span class="num">${rs(i.price)}</span></button>`).join('')}</div>` : '<p class="empty">Items you write on bills are added here by themselves.</p>'}</div>`;
}
function openItem(id) {
  const i = items.find(x => x.id === +id);
  openSheet(i ? 'Change item' : 'New item', `<label style="margin:0">Name<input id="iName" autocomplete="off" maxlength="60" value="${esc(i?.name)}"></label><label>Price ₹<input id="iPrice" inputmode="decimal" value="${i?.price ?? ''}"></label><div class="acts"><button class="btn pri" data-do="ok">Save</button></div>
    ${i && shop.stock ? `<h2>Stock</h2><div class="card"><div class="big ${isLow(i) ? 'low' : ''}">${count(i)}</div><div class="acts">${i.stock == null ? '' : '<div class="two"><button class="btn" data-do="mv" data-k="in">Came in</button><button class="btn" data-do="mv" data-k="out">Went out</button></div>'}<button class="btn" data-do="mv" data-k="count">Count again</button></div></div>` : ''}${i ? '<button class="btn quiet" data-do="del">Remove item</button>' : ''}`,
  {
    ok: () => once(async () => {
      const name = val('iName').replace(/\s+/g, ' '), price = P.round2(parseFloat(val('iPrice'))); if (!name) return toast('Write the name'); if (!(price >= 0)) return toast('Enter the price');
      if (items.some(x => x !== i && x.name.toLowerCase() === name.toLowerCase())) return toast('This item is already there');
      i ? await D.editItem(i.id, { name, price, cost: i.cost, low: i.low }) : await D.addItem({ name, price }); await touched(); closeSheet(); toast('Saved');
    }),
    mv: k => pad(esc(i.name), [{ label: { in: 'How many came in', out: 'How many went out', count: 'How many are there now' }[k], value: '', min: k !== 'count' }], { note: k === 'out' ? '<p>Not for sales. Bills do that by themselves.</p>' : '', done: async ([q]) => { await D.moveStock(i.id, k, q); await touched(); openItem(i.id); toast('Stock saved'); } }),
    del: () => once(async () => { await D.hideItem(i.id); await touched(); closeSheet(); toast(`${i.name} removed`, () => once(async () => { await D.db.items.update(i.id, { hidden: false }); await touched(); })); }),
  }, 'Go back');
}
function openMany() {
  openSheet('Add a list', `<p>One item on each line: name, then price${shop.stock ? ', then how many' : ''}. Rows copied from a spreadsheet work too.</p><textarea id="mText" rows="9" placeholder="Steel dinner set, 1250&#10;Glass set of 6, 350"></textarea><div class="acts"><button class="btn pri" data-do="ok">Add</button></div>`,
    { ok: () => once(async () => {
      const { good, bad } = D.parseList($('#mText').value), have = new Set(items.map(i => i.name.toLowerCase())), add = good.filter(g => !have.has(g.name.toLowerCase()) && have.add(g.name.toLowerCase()));
      if (!good.length) return toast('No items found. Write name, comma, price.');
      if (!await ask(`Add ${add.length} items?${good.length - add.length ? `\n${good.length - add.length} are already there.` : ''}${bad.length ? `\n\nCould not read:\n${bad.slice(0, 5).join('\n')}` : ''}`, 'Add them')) return;
      for (const g of add) await D.addItem(g); await touched(); closeSheet(); toast(`${add.length} items added`);
    }) }, 'Go back');
}

/* ================= more ================= */
async function drawMore() {
  const open = await D.db.repairs.filter(r => r.stage !== 'done').count(); if (screen() !== 'more') return;
  const last = C.key() ? C.lastCopy() : D.lastBackup(), rows = [['fix', W.title, open ? `${open} not finished` : 'Pieces customers bring back'], ['items', 'Items and prices', `${items.length} item${items.length === 1 ? '' : 's'}`], ['safe', 'Keep it safe', last ? `Last copy: ${dayName(last)}, ${clock(last)}` : 'No copy made yet'], ['shop', 'Shop and settings', shop.name || 'Name on the bill, letter size, printer']];
  $('#view').innerHTML = `<div class="list">${rows.map(([g, t, s]) => `<button class="item" style="min-height:4.2rem" data-go="${g}"><span class="grow"><b>${t}</b><small>${esc(s)}</small></span><span aria-hidden="true" class="big mut">›</span></button>`).join('')}</div>`;
}
const TEST = () => ({ id: 0, ts: Date.now(), total: 100, discount: 0, customer: '', lines: [{ name: 'Test item', price: 50, qty: 2 }] });
function drawShop() {
  const s = shop, sup = P.support(), opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`;
  $('#view').innerHTML = `<div class="card"><b>On the bill</b><label>Shop name<input id="sName" maxlength="60" value="${esc(s.name)}"></label><label>Phone<input id="sPhone" type="tel" value="${esc(s.phone)}"></label><label>Address<input id="sAddr" maxlength="120" value="${esc(s.address)}"></label><label>Heading<input id="sTitle" maxlength="30" value="${esc(s.title)}"></label><label>Last line<input id="sFoot" maxlength="80" value="${esc(s.footer)}"></label><div class="acts"><button class="btn pri" data-do="saveShop">Save</button></div></div>
    <div class="card"><label style="margin:0">Letter size<select id="sSize">${opt(18, 'Small', s.size)}${opt(20, 'Normal', s.size)}${opt(23, 'Big', s.size)}${opt(26, 'Very big', s.size)}</select></label></div>
    <div class="card"><label style="margin:0">Count stock<select id="sStock">${opt('', 'No', s.stock ? 1 : '')}${opt(1, 'Yes', s.stock ? 1 : '')}</select></label><p class="mut">Bills work the same either way.</p></div>
    <div class="card"><label style="margin:0">Printer<select id="pKind">${opt('', 'No printer', s.printer)}${opt('classic', 'Bluetooth' + (sup.classic ? '' : ' (not on this phone)'), s.printer)}${opt('ble', 'Bluetooth LE' + (sup.ble ? '' : ' (not on this phone)'), s.printer)}${opt('rawbt', 'RawBT app', s.printer)}</select></label>
    ${s.printer ? `<p class="mut">${{ classic: 'Pair the printer in the phone’s Bluetooth settings first. Then tap Test print and choose it.', ble: 'Turn the printer on, tap Test print and choose it.', rawbt: 'Install RawBT from the Play Store and set up the printer there first.' }[s.printer]}</p><div class="two"><label>Paper<select id="pPaper">${opt(58, '58 mm', s.paper)}${opt(80, '80 mm', s.paper)}</select></label><label>After Done<select id="pAuto">${opt(1, 'Print', s.autoPrint ? 1 : '')}${opt('', 'Do not print', s.autoPrint ? 1 : '')}</select></label></div><div id="st" style="margin-top:.7rem"></div><div class="two"><button class="btn pri" data-do="test">Test print</button><button class="btn" data-do="testPick" ${s.printer === 'rawbt' ? 'disabled' : ''}>Other printer</button></div>` : ''}</div><p class="mut" style="text-align:center">Galla 3.0</p>`;
  $('#sSize').onchange = e => { D.saveShop({ size: +e.target.value }); size(); }; $('#sStock').onchange = e => { D.saveShop({ stock: !!e.target.value }); C.changed(); };
  $('#pKind').onchange = async e => { await P.forgetPrinter(); D.saveShop({ printer: e.target.value }); drawShop(); };
  if (s.printer) { $('#pPaper').onchange = e => D.saveShop({ paper: +e.target.value }); $('#pAuto').onchange = e => D.saveShop({ autoPrint: !!e.target.value }); }
}
const size = () => { document.documentElement.style.fontSize = (shop.size || 20) + 'px'; };

/* ================= keeping it safe ================= */
const copyText = async () => JSON.stringify(await D.makeBackup());
const copy = (now = false) => C.sync(copyText, now).then(ok => { if (ok && ['safe', 'more'].includes(screen()) && !sheet.open) draw(); return ok; });
function drawSafe() {
  const k = C.key(), last = C.lastCopy(), mine = D.lastBackup();
  $('#view').innerHTML = `${k ? `<div class="card"><b>Online copy is on</b><p>Your items and bills are copied by themselves. The copy is locked, and only your recovery link opens it.</p><p class="mut">Last copy: ${last ? `${dayName(last)}, ${clock(last)}` : 'not yet'}</p><div class="acts"><button class="btn pri" data-do="now">Copy now</button><button class="btn" data-do="link">Send recovery link to family</button></div><p class="mut">Whoever has the link can open the copy, so send it only to someone you trust. Without it, a lost phone’s copy cannot be opened.</p></div>`
    : online === 'free' ? '<div class="card"><b>Keep a copy online</b><p>Galla can copy everything by itself, locked so that nobody else can read it. If the phone is lost, the shop comes back.</p><div class="acts"><button class="btn pri" data-do="on">Turn on</button></div></div>'
    : online === 'taken' ? '<div class="card"><b>Online copy</b><p>To bring your shop to this phone, open the recovery link here.</p><label>Or paste the link<input id="kIn" autocomplete="off"></label><div class="acts"><button class="btn pri" data-do="join">Open it</button></div></div>' : ''}
    <div class="card"><b>Copy as a file</b><p>Send a copy to Google Drive or to someone in the family.</p><p class="mut">Last file: ${mine ? `${dayName(mine)}, ${clock(mine)}` : 'none yet'}</p><div class="acts"><button class="btn ${k ? '' : 'pri'}" data-do="file">Send a copy</button><button class="btn" data-do="restore">Open a copy</button></div></div>`;
}
async function sendFile() { if (await giveFile(new File([await copyText()], `galla-copy-${new Date().toLocaleDateString('en-CA')}.txt`, { type: 'text/plain' }))) { D.markBackup(); draw(); notice(); } }  // .txt: Android does not share .json from web pages
async function bringIn(data, what) {
  const bills = await D.db.bills.count();
  if (!await ask(`${what}\n${data.items.length} items and ${data.bills.length} bills.${items.length || bills ? `\n\nIt replaces the ${items.length} items and ${bills} bills on this phone.` : ''}`, 'Bring them in', 'Not now', !!(items.length || bills))) return false;
  await D.restore(data); size(); await touched(); closeSheet(); go('bill'); toast('Everything is here'); return true;
}
async function join(k) {
  const f = await C.find(k);
  if (f) { const d = D.readBackup(f.data); if (!d) throw new Error('This copy could not be read.'); if (!await bringIn(d, `Copy from ${dayName(f.at)}, ${clock(f.at)}.`)) return; }
  C.useKey(k); C.changed(); await copy(true); notice(); draw();
}
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) once(async () => { let raw = null; try { raw = JSON.parse(await f.text()); } catch {} const d = D.readBackup(raw); if (!d) return toast('This is not a Galla copy'); await bringIn(d, 'This copy has'); }); };

/* ================= shell ================= */
const TITLES = { old: 'Old bills', more: 'More', fix: W.title, items: 'Items and prices', safe: 'Keep it safe', shop: 'Shop and settings' };
const VIEWS = { old: drawOld, more: drawMore, fix: drawFix, items: drawItems, safe: drawSafe, shop: drawShop };
function draw() {
  const s = screen(); document.body.classList.toggle('plain', s !== 'bill'); if (s === 'bill' || !VIEWS[s]) return drawBill();
  $('#bar').hidden = true; $('#top').innerHTML = `<button class="back" data-do="back" aria-label="Go back">‹ Back</button><h1>${TITLES[s]}</h1>${s === 'more' ? '<button data-go="bill">New bill</button>' : ''}`; VIEWS[s]();
}
// Screens are web addresses (#old, #more), so the phone's own Back button works.
const go = s => { if (s === screen()) return draw(); if (s === 'bill') { history.pushState(null, '', location.pathname); draw(); scrollTo(0, 0); } else location.hash = s; };
addEventListener('hashchange', () => { if (/^#key=/.test(location.hash)) return linkOpened(); closeSheet(); draw(); scrollTo(0, 0); });
addEventListener('popstate', () => { if (!location.hash) { closeSheet(); draw(); } });

const actions = {
  back: () => go({ fix: 'more', items: 'more', safe: 'more', shop: 'more' }[screen()] || 'bill'),
  line: k => editLine(+k), less: k => plus(+k, -1), plus: k => plus(+k, 1), total: changeTotal, done: () => once(finish), pick: () => picker('Add item', addItem, { blank: () => editLine(null) }),
  clear: () => { const was = { ...draft }; D.clearDraft(); draw(); toast('Bill cleared', () => { Object.assign(draft, was); keep(); }); }, leave: () => { D.clearDraft(); draw(); toast('Nothing was changed'); },
  open: async id => showBill(await D.db.bills.get(+id)), older: () => { days += 60; draw(); },
  fixAdd: addFix, next: id => step(id), fixMore, newItem: () => openItem(), item: openItem, many: openMany,
  saveShop: () => { D.saveShop({ name: val('sName'), phone: val('sPhone'), address: val('sAddr'), title: val('sTitle') || 'ESTIMATE', footer: val('sFoot') }); C.changed(); copy(); toast('Saved'); },
  test: () => once(() => print(TEST())), testPick: () => once(() => print(TEST(), true)), file: () => once(sendFile), restore: () => $('#file').click(),
  on: () => once(async () => { await C.turnOn(); const ok = await copy(true); draw(); notice(); toast(ok ? 'Online copy is on. Now send the link to family.' : 'It is on. The first copy will go when the internet is back.'); }),
  now: () => once(async () => { C.changed(); toast(await copy(true) ? 'Copied' : 'Could not copy now. Check the internet.'); }),
  link: () => once(async () => { const text = `Galla recovery link. Keep it private: it opens the shop’s copy on a new phone.\n${C.recoveryLink()}`; if (navigator.share) try { await navigator.share({ text }); } catch (e) { if (e.name !== 'AbortError') throw e; } else { await navigator.clipboard.writeText(text); toast('Link copied'); } }),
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
  if (first && Date.now() - Math.max(D.lastBackup(), C.key() ? C.lastCopy() : 0, first.ts) > 7 * 864e5) show('No copy made for a week.', 'Keep it safe', 'safe', 'go');
}
async function welcome() {
  const old = await D.oldGallaData().catch(() => null);
  openSheet('Welcome to Galla', `${old ? '<div class="card" style="margin-bottom:.7rem"><b>Your older Galla is on this phone.</b><div class="acts"><button class="btn pri" data-do="oldData">Bring in items and bills</button></div></div>' : ''}<label style="margin:0">What is your shop’s name?<input id="wName" autocomplete="organization" maxlength="60"></label><label>Shop phone (if you want)<input id="wPhone" type="tel" autocomplete="tel"></label><p class="mut">These go on top of every bill.</p><div class="acts"><button class="btn pri" data-do="start">Start</button></div>${online === 'taken' ? '<p>Had Galla on another phone? Open your recovery link on this one.</p>' : ''}`,
    { start: () => { D.saveShop({ name: val('wName'), phone: val('wPhone'), ready: true }); closeSheet(); } }, 'Later');
}
function linkOpened() {
  const k = C.cleanKey(location.hash.slice(5)); history.replaceState(null, '', location.pathname); draw();   // take the key out of the address bar at once
  once(async () => { if (!k) return toast('This recovery link is not complete'); if (k === C.key()) return toast('This phone already uses this link'); await join(k); });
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
navigator.storage?.persist?.();
addEventListener('online', () => copy()); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && Date.now() - C.lastCopy() > 5 * 60e3) copy('soon'); }); setInterval(() => copy(), 5 * 60e3);
size(); await reload(); notice(); copy();
if (/^#key=/.test(location.hash)) linkOpened(); else if (!shop.ready && !items.length && !(await D.db.bills.count())) await welcome();
C.status().then(s => { online = s; if (['safe'].includes(screen()) && !sheet.open) draw(); });
