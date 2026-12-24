import test from 'node:test';
import assert from 'node:assert/strict';
import { billTotals, receiptRows, toEscPos, needsPicture, bitmapToEscPos, rawbtUrl, billText, whatsappUrl, mobile } from '../print.js';

const shop = { name: 'Test Store', phone: '9800000000', title: 'ESTIMATE', footer: 'Thank you' };
const bill = { id: 7, ts: Date.UTC(2026, 0, 5, 6, 0), discount: 50, lines: [
  { name: 'Steel dinner set', price: 1250, qty: 2 }, { name: 'A very long item name that cannot fit on one paper line', price: 99.5, qty: 3 }] };
const text = b => { // strip commands, keep printable lines
  const out = []; let s = '';
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 0x1b) { i += b[i + 1] === 0x40 ? 1 : 2; continue; }
    if (b[i] === 0x1d) { i += 2; continue; }
    if (b[i] === 0x0a) { out.push(s); s = ''; } else s += String.fromCharCode(b[i]);
  }
  return out;
};

test('totals round money and cap the discount', () => {
  assert.deepEqual(billTotals([{ price: 0.1, qty: 3 }]), { subtotal: 0.3, discount: 0, packing: 0, total: 0.3, qty: 3 });
  assert.equal(billTotals([{ price: 100, qty: 1 }], 500).total, 0);
  assert.equal(billTotals([{ price: 100, qty: 1 }], -5).total, 100);
});
test('no printed line is wider than the paper', () => {
  for (const cols of [32, 48]) for (const l of text(toEscPos(receiptRows(bill, shop), cols))) assert.ok(l.length <= cols, l);
});
test('receipt carries the amounts', () => {
  const t = text(toEscPos(receiptRows(bill, shop))).join('\n');
  for (const s of ['ESTIMATE', '2 x 1,250', '2,500', '3 x 99.5', '298.5', '-50', 'Rs.2,748.5']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('?'));
});
test('packing is added, old discounts still count, the dot comes first', () => {
  assert.equal(billTotals(bill.lines, 50, 30).total, 2778.5); assert.equal(billTotals(bill.lines, 50).total, 2748.5); assert.equal(billTotals(bill.lines, 0, -5).total, 2798.5);
  const b = { ...bill, discount: 0, packing: 30 }, rows = receiptRows(b, shop), p = text(toEscPos(rows)).join('\n');
  assert.ok(rows[0].dot && rows[0].center); assert.equal(needsPicture(rows), false); assert.equal(text(toEscPos(rows))[0], '.');
  assert.match(p, /Subtotal +2,798\.5\nPacking charge +30\n/); assert.ok(p.includes('Rs.2,828.5') && !p.includes('Discount'));
  assert.ok(billText(b, shop).includes('Packing charge ₹30\n*Total ₹2,828.5*')); assert.ok(!billText(bill, shop).includes('Packing'));
});
test('customers never see a bill number, and no shop name is made up', () => {
  const b = { ...bill, id: 90817 };
  for (const s of [shop, { title: 'ESTIMATE', name: '', phone: '', address: '' }, {}]) for (const t of [JSON.stringify(receiptRows(b, s)), billText(b, s)]) assert.ok(!/90817|No\.|My Shop/i.test(t), t);
  assert.deepEqual(receiptRows(b, {})[1], { l: 'ESTIMATE', center: true, bold: true, big: true });
  assert.ok(billText(b, {}).startsWith('•\n*ESTIMATE*\n5 Jan 2026'));
});
test('a large total still fits', () => {
  const big = { ...bill, discount: 0, lines: [{ name: 'X', price: 9999999, qty: 9 }] };
  for (const l of text(toEscPos(receiptRows(big, shop)))) assert.ok(l.length <= 32, l);
});
test('Hindi goes out as a picture, English as text', () => {
  assert.equal(needsPicture(receiptRows(bill, shop)), false);
  assert.equal(needsPicture(receiptRows(bill, { ...shop, name: 'शर्मा स्टोर' })), true);
  assert.equal(needsPicture(receiptRows(bill, { ...shop, footer: '₹ “ok” – thanks' })), false);
});
test('bitmap header and size', () => {
  const w = 16, h = 70, px = new Uint8Array(w * h * 4).fill(255); px[0] = px[1] = px[2] = 0;
  const b = bitmapToEscPos(px, w, h);
  assert.deepEqual([...b.slice(5, 14)], [0x1d, 0x76, 0x30, 0, 2, 0, 64, 0, 0x80]);
  assert.equal(b.length, 5 + 2 * 8 + w / 8 * h + 3);
});
test('RawBT link round-trips', () => {
  const m = rawbtUrl(new Uint8Array([27, 64, 255])).match(/^intent:base64,(.+)#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;end;$/);
  assert.deepEqual([...Buffer.from(m[1], 'base64')], [27, 64, 255]);
});
test('WhatsApp message and link', () => {
  const b = { ...bill, customer: 'Ramesh & Sons' }, t = billText(b, shop);
  for (const s of ['*Test Store*', 'ESTIMATE\n5 Jan 2026, ', 'For Ramesh & Sons', '2 x ₹1,250 = ₹2,500', 'Discount ₹50', '*Total ₹2,748.5*']) assert.ok(t.includes(s), s);
  assert.equal(new URL(whatsappUrl(t, '919812345678', false)).searchParams.get('text'), t);
  const i = whatsappUrl(t, '', true); assert.ok(i.startsWith('intent://send?text=') && i.endsWith(';end;') && !i.slice(0, i.indexOf('#Intent')).includes('&'));
});
test('mobile numbers as people type them', () => {
  for (const s of ['98123 45678', '+91 98123-45678', '09812345678', '919812345678']) assert.equal(mobile(s), '919812345678');
  assert.equal(mobile(''), ''); for (const s of ['12345', '1234567890', '98123456789']) assert.equal(mobile(s), null);
});
