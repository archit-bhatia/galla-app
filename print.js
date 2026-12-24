// Receipt layout and printer connections.
// Everything above "Connections" is pure and covered by tests/print.test.mjs.

export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const lineTotal = l => round2(l.price * l.qty);
export const billTotals = (lines, discount = 0, packing = 0) => {
  const subtotal = round2(lines.reduce((s, l) => s + lineTotal(l), 0));
  const off = Math.min(Math.max(round2(discount || 0), 0), subtotal);
  const pack = Math.max(round2(packing || 0), 0);
  return { subtotal, discount: off, packing: pack, total: round2(subtotal - off + pack), qty: round2(lines.reduce((s, l) => s + l.qty, 0)) };
};

const num = n => round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const tidy = s => String(s ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/₹\s*/g, 'Rs.').replace(/\u00a0|\u202f/g, ' ').replace(/[\r\n\t]+/g, ' ');

/* A receipt is a list of rows: { l, r?, center?, bold?, big?, rule? }.
   One layout feeds the paper, the on-screen preview and the shared picture. */
export function receiptRows(bill, shop) {
  const rows = [];
  const add = (l, o = {}) => rows.push({ l: tidy(l), ...o, ...(o.r != null ? { r: tidy(o.r) } : {}) });
  rows.push({ l: '.', center: true, bold: true, big: true, dot: true });    // the shopkeeper's blessing, above everything, as on his handwritten bills
  // No bill number anywhere a customer can see it: it would tell them how many bills the shop makes.
  if (shop.name) add(shop.name, { center: true, bold: true, big: true });
  if (shop.address) add(shop.address, { center: true });
  if (shop.phone) add('Ph: ' + shop.phone, { center: true });
  add(shop.title || 'ESTIMATE', { center: true, bold: true, big: !shop.name });
  const d = new Date(bill.ts);
  add(d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), { r: d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() });
  if (bill.customer) add('Name: ' + bill.customer);
  rows.push({ rule: true });
  if (bill.cancelled) { add('*** CANCELLED ***', { center: true, bold: true }); rows.push({ rule: true }); }
  for (const l of bill.lines) {
    add(l.name);
    add(`  ${num(l.qty)} x ${num(l.price)}`, { r: num(lineTotal(l)) });
  }
  rows.push({ rule: true });
  const t = billTotals(bill.lines, bill.discount, bill.packing);
  if (t.discount || t.packing) add('Subtotal', { r: num(t.subtotal) });
  if (t.discount) add('Discount', { r: '-' + num(t.discount) });
  if (t.packing) add('Packing charge', { r: num(t.packing) });
  add('Total qty', { r: num(t.qty) });
  add('TOTAL', { r: 'Rs.' + num(t.total), bold: true, big: true });
  if (shop.footer) { rows.push({ l: '' }); add(shop.footer, { center: true }); }
  return rows;
}

// The bill as a WhatsApp message. Stars make text bold there.
export function billText(bill, shop) {
  const t = billTotals(bill.lines, bill.discount, bill.packing), d = new Date(bill.ts), title = shop.title || 'ESTIMATE';
  return ['•', ...(shop.name ? [`*${shop.name}*`, title] : [`*${title}*`]), `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}`, ...(bill.customer ? [`For ${bill.customer}`] : []), '',
    ...bill.lines.map(l => `${l.name}\n${num(l.qty)} x ₹${num(l.price)} = ₹${num(lineTotal(l))}`), '',
    ...(t.discount || t.packing ? [`Subtotal ₹${num(t.subtotal)}`] : []), ...(t.discount ? [`Discount ₹${num(t.discount)}`] : []), ...(t.packing ? [`Packing charge ₹${num(t.packing)}`] : []), `*Total ₹${num(t.total)}*`,
    ...(shop.phone || shop.footer ? [''] : []), ...(shop.phone ? [`Phone ${shop.phone}`] : []), ...(shop.footer ? [shop.footer] : [])].join('\n');
}
// Indian mobile numbers as people type them. '' means none given, null means it is not a full number.
export function mobile(s) {
  let d = String(s || '').replace(/\D/g, ''); if (!d) return '';
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d[0] === '0') d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? '91' + d : null;
}
export function whatsappUrl(text, phone, android) {
  const q = `${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`, web = `https://api.whatsapp.com/send?${q}`;
  return android ? `intent://send?${q}#Intent;scheme=whatsapp;S.browser_fallback_url=${encodeURIComponent(web)};end;` : web;
}

function wrap(text, width) {
  const out = [];
  let line = '';
  for (let word of text.split(' ')) {
    while (word.length > width) {
      if (line) { out.push(line); line = ''; }
      out.push(word.slice(0, width)); word = word.slice(width);
    }
    if (!line) line = word;
    else if ((line + ' ' + word).length <= width) line += ' ' + word;
    else { out.push(line); line = word; }
  }
  out.push(line);
  return out;
}

// Expands one row to fixed-width text lines. Big rows use double width, so half the columns.
function textLines(row, cols) {
  if (row.rule) return ['-'.repeat(cols)];
  if (row.r != null) {
    const gap = cols - row.l.length - row.r.length;
    return gap >= 1 ? [row.l + ' '.repeat(gap) + row.r]
      : [...wrap(row.l, cols), ' '.repeat(Math.max(0, cols - row.r.length)) + row.r];
  }
  const lead = row.l.match(/^ */)[0];
  return wrap(row.l.trimStart(), cols - lead.length).map(t => lead + t);
}

export const needsPicture = rows => rows.some(r => /[^\x20-\x7e]/.test((r.l || '') + (r.r || '')));

export function toEscPos(rows, cols = 32) {
  const b = [0x1b, 0x40];                                   // reset
  for (const row of rows) {
    // Double width halves the columns. When the text does not fit, use double height only.
    const len = (row.l || '').length + (row.r != null ? row.r.length + 1 : 0);
    const wide = row.big && len <= cols / 2;
    b.push(0x1b, 0x61, row.center ? 1 : 0, 0x1b, 0x45, row.bold ? 1 : 0, 0x1d, 0x21, row.big ? (wide ? 0x11 : 0x01) : 0);
    for (const t of textLines(row, wide ? cols / 2 : cols)) {
      for (const ch of t) { const c = ch.charCodeAt(0); b.push(c >= 0x20 && c <= 0x7e ? c : 0x3f); }
      b.push(0x0a);
    }
  }
  b.push(0x1d, 0x21, 0, 0x1b, 0x45, 0, 0x1b, 0x61, 0, 0x1b, 0x64, 4);   // plain text, feed past the tear bar
  return new Uint8Array(b);
}

// 1-bit picture as ESC/POS "GS v 0", in short bands so small printer buffers keep up.
export function bitmapToEscPos(rgba, width, height) {
  const wb = width / 8, out = [0x1b, 0x40, 0x1b, 0x61, 0];
  for (let y0 = 0; y0 < height; y0 += 64) {
    const h = Math.min(64, height - y0);
    out.push(0x1d, 0x76, 0x30, 0, wb & 255, wb >> 8, h & 255, h >> 8);
    for (let y = y0; y < y0 + h; y++) for (let x = 0; x < width; x += 8) {
      let byte = 0;
      for (let i = 0; i < 8; i++) { const p = (y * width + x + i) * 4; if (rgba[p] + rgba[p + 1] + rgba[p + 2] < 420) byte |= 0x80 >> i; }
      out.push(byte);
    }
  }
  out.push(0x1b, 0x64, 4);
  return new Uint8Array(out);
}

/* ---------- drawing (browser only) ---------- */
export function drawReceipt(rows, width = 384, pad = 0, scale = 1) {
  const W = width + pad * 2;
  const font = r => `${r.bold ? '700 ' : '500 '}${r.big ? 38 : 24}px "Noto Sans", Roboto, system-ui, sans-serif`;
  const lay = document.createElement('canvas').getContext('2d');
  const ops = []; let y = pad;
  for (const r of rows) {
    if (r.rule) { ops.push({ rule: y + 9 }); y += 20; continue; }
    if (r.dot) { ops.push({ dot: y + 8 }); y += 24; continue; }
    lay.font = font(r);
    const lh = r.big ? 50 : 32, rw = r.r != null ? lay.measureText(r.r).width + 14 : 0;
    const lead = r.l.startsWith('  ') ? 18 : 0;
    const lines = []; let cur = '';
    for (const w of r.l.trim().split(' ')) {
      const next = cur ? cur + ' ' + w : w;
      if (cur && lay.measureText(next).width > width - lead) { lines.push(cur); cur = w; } else cur = next;
    }
    lines.push(cur);
    if (rw && lay.measureText(cur).width + lead + rw > width) lines.push('');
    lines.forEach((t, i) => {
      ops.push({ t, y, lh, font: font(r), x: r.center ? W / 2 : pad + lead, align: r.center ? 'center' : 'left' });
      if (rw && i === lines.length - 1) ops.push({ t: r.r, y, lh, font: font(r), x: W - pad, align: 'right' });
      y += lh;
    });
  }
  const c = document.createElement('canvas'); c.width = W * scale; c.height = Math.ceil(y + pad) * scale;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.scale(scale, scale); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.textBaseline = 'middle';
  for (const o of ops) {
    if (o.rule) { for (let x = pad; x < W - pad; x += 12) g.fillRect(x, o.rule, 7, 2); continue; }
    if (o.dot) { g.beginPath(); g.arc(W / 2, o.dot, 5, 0, 7); g.fill(); continue; }
    g.font = o.font; g.textAlign = o.align; g.fillText(o.t, o.x, o.y + o.lh / 2, width);
  }
  return c;
}

export function receiptBytes(rows, paper = 58) {
  if (!needsPicture(rows)) return toEscPos(rows, paper === 80 ? 48 : 32);
  const c = drawReceipt(rows, paper === 80 ? 576 : 384);
  return bitmapToEscPos(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

/* ---------- Connections ----------
   classic: Bluetooth Classic (SPP) through Web Serial, Chrome for Android 138+. Most low-cost printers.
   ble:     Bluetooth Low Energy through Web Bluetooth.
   rawbt:   hands the bytes to the RawBT Android app, which has its own printer drivers. */
export const support = () => ({
  classic: 'serial' in navigator,
  ble: 'bluetooth' in navigator,
  rawbt: /Android/i.test(navigator.userAgent),
});

const BLE_SERVICES = ['18f0', 'ff00', 'ffe0', 'fff0', 'ffb0', 'ae00', 'ae30', 'fee7', 'ff80']
  .map(s => `0000${s}-0000-1000-8000-00805f9b34fb`)
  .concat('e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '6e400001-b5a3-f393-e0a9-e50e24dcca9e');

let port = null, bleDevice = null, bleChar = null;

export async function forgetPrinter() {
  const p = port, d = bleDevice; port = bleDevice = bleChar = null;
  try { await p?.close(); } catch {}
  try { await p?.forget?.(); } catch {}
  try { d?.gatt.disconnect(); await d?.forget?.(); } catch {}
}

async function sendClassic(bytes, pick) {
  if (!('serial' in navigator)) throw new Error('This needs Chrome 138 or newer on Android. Update Chrome, or use RawBT.');
  if (pick) { try { await port?.close(); } catch {} port = null; }
  if (!port) port = (!pick && (await navigator.serial.getPorts())[0]) || await navigator.serial.requestPort();
  if (!port.writable) await port.open({ baudRate: 9600 });
  const w = port.writable.getWriter();
  try { for (let i = 0; i < bytes.length; i += 512) await w.write(bytes.slice(i, i + 512)); }
  finally { w.releaseLock(); }
}

async function sendBle(bytes, pick) {
  if (!('bluetooth' in navigator)) throw new Error('Bluetooth printing needs Chrome on Android.');
  if (pick) { bleDevice = bleChar = null; }
  if (!bleDevice) bleDevice = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
  if (!bleChar || !bleDevice.gatt.connected) {
    bleChar = null;
    const server = await bleDevice.gatt.connect();
    for (const s of await server.getPrimaryServices()) {
      bleChar = (await s.getCharacteristics()).find(c => c.properties.write || c.properties.writeWithoutResponse);
      if (bleChar) break;
    }
    if (!bleChar) throw new Error('Connected, but this printer does not accept data this way. Try another connection type.');
  }
  for (let i = 0; i < bytes.length; i += 20) {
    const part = bytes.slice(i, i + 20);
    if (bleChar.properties.write) await bleChar.writeValueWithResponse(part);
    else { await bleChar.writeValueWithoutResponse(part); if (i % 200 === 180) await new Promise(r => setTimeout(r, 30)); }
  }
}

export const rawbtUrl = bytes => {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return `intent:base64,${btoa(s)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
};

// Must be called from a tap: Chrome may need to show its device picker.
export async function sendToPrinter(kind, bytes, { pick = false } = {}) {
  if (kind === 'rawbt') { location.href = rawbtUrl(bytes); return; }
  const send = kind === 'classic' ? sendClassic : kind === 'ble' ? sendBle : null;
  if (!send) throw new Error('No printer set up yet.');
  try { await send(bytes, pick); }
  catch (e) {
    // Drop a dead connection so the next tap starts clean. No automatic resend: it could print the bill twice.
    if (kind === 'classic') { const p = port; port = null; try { await p?.close(); } catch {} }
    else bleChar = null;
    throw e;
  }
}
