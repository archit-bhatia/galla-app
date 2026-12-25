import test from 'node:test';
import { hkdfSync } from 'node:crypto';
import assert from 'node:assert/strict';
import { makeApi } from '../lib/backup-api.js';
const mem = new Map(); globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const { newKey, cleanKey, seal, unseal, isSound } = await import('../cloud.js');

const fake = (ready = true) => { const m = new Map(); return { m, ready: () => ready, read: async n => m.get(n) ?? null, write: async (n, d) => m.set(n, d), create: async (n, t) => !m.has(n) && !!m.set(n, Buffer.from(t)), at: async n => m.has(n) ? m.t?.[n] ?? Date.now() : 0, list: async () => [...m].map(([name, d]) => ({ name, at: 1, size: d.length })) }; };
const req = (m, q = '', key, body) => new Request('https://x.test/api/backup' + q, { method: m, body, headers: key ? { 'x-galla-key': key } : {} });
const A = 'a'.repeat(64), B = 'b'.repeat(64), N = '?name=abcdefgh1234/07';

test('a copy opens only with its own key, and hides its contents', async () => {
  const k = newKey(), s = await seal('{"shop":"Test Store"}', k);
  assert.equal(await unseal(s, k), '{"shop":"Test Store"}');
  assert.ok(!Buffer.from(s).includes('Test Store'));
  await assert.rejects(unseal(s, newKey()));
  s[20] ^= 1; await assert.rejects(unseal(s, k));
});
test('keys are long and survive retyping', () => { const k = newKey(); assert.equal(k.length, 32); assert.equal(cleanKey(k.toLowerCase().replace(/(.{4})/g, '$1-')), k); assert.equal(cleanKey('short'), null); });
test('strangers can do nothing once a phone owns the store', async () => {
  const s = fake(), api = makeApi(s);
  assert.equal((await api.PUT(req('PUT', N, A, 'x'))).status, 401);
  assert.equal((await api.POST(req('POST', '', A))).status, 200);
  assert.equal((await api.PUT(req('PUT', N, A, 'data'))).status, 200);
  for (const k of [undefined, B]) {
    assert.equal((await api.GET(req('GET', '', k))).status, 401); assert.equal((await api.GET(req('GET', N, k))).status, 401); assert.equal((await api.PUT(req('PUT', N, k, 'bad'))).status, 401);
  }
  assert.equal((await api.POST(req('POST', '', B))).status, 409);
  assert.equal(await (await api.GET(req('GET', N, A))).text(), 'data');
  assert.deepEqual((await (await api.GET(req('GET', '', A))).json()).map(b => b.name), ['abcdefgh1234/07']);
  assert.ok(!s.m.get('owner.txt').toString().includes(A));
});
test('bad names, empty and large files are refused', async () => {
  const api = makeApi(fake()); await api.POST(req('POST', '', A));
  for (const n of ['owner.txt', '../x/01', 'abcdefgh1234/7']) assert.equal((await api.PUT(req('PUT', '?name=' + encodeURIComponent(n), A, 'x'))).status, 400);
  assert.equal((await api.GET(req('GET', '?name=owner.txt', A))).status, 404);
  assert.equal((await api.PUT(req('PUT', N, A, ''))).status, 413); assert.equal((await api.PUT(req('PUT', N, A, new Uint8Array(4_000_001)))).status, 413);
});
test('the spare link is kept for the account owner and never handed out', async () => {
  const s = fake(), api = makeApi(s), k = newKey(), pass = Buffer.from(hkdfSync('sha256', k, 'galla-copy-1', 'door', 32)).toString('hex'), spare = (h, b) => api.PUT(req('PUT', '?spare', h, b));
  assert.equal((await spare(pass, k)).status, 401);                     // nobody owns the store yet
  await api.POST(req('POST', '', pass));
  assert.equal((await spare(B, k)).status, 401); assert.equal((await spare(undefined, k)).status, 401); assert.equal((await spare(pass, newKey())).status, 400);
  assert.ok(!s.m.has('recovery-link.txt'));
  const ok = await spare(pass, k); assert.equal(ok.status, 200); assert.ok(!(await ok.text()).includes(k));
  assert.ok(s.m.get('recovery-link.txt').toString().includes('https://x.test/#key=' + k));
  for (const h of [undefined, B, pass]) for (const q of ['', '?status', '?spare', '?name=recovery-link.txt', '?name=./recovery-link.txt']) { const text = await (await api.GET(req('GET', q, h))).text(); assert.ok(!text.includes(k) && !text.includes('recovery-link')); }
  assert.equal((await api.PUT(req('PUT', '?name=recovery-link.txt', pass, 'x'))).status, 400);
});
test('a new copy never replaces one from another day', async () => {
  const s = fake(), api = makeApi(s), put = async n => (await api.PUT(req('PUT', '?name=abcdefgh1234/' + n, A, 'new'))).status; await api.POST(req('POST', '', A)); s.m.t = {};
  for (const [n, days, want] of [['07', 0.5, 200], ['071', 2, 409], ['08', 10, 409], ['09', 24, 409], ['10', 31, 200]]) { s.m.set('abcdefgh1234/' + n, 'old'); s.m.t['abcdefgh1234/' + n] = Date.now() - days * 864e5; assert.equal(await put(n), want, n); assert.equal(String(s.m.get('abcdefgh1234/' + n)), want === 200 ? 'new' : 'old'); }
  assert.equal(await put('0712'), 400);
});
test('knows damaged data from good', () => {
  const g = { items: [{ id: 1, name: 'A', price: 0 }], bills: [{ id: 1, ts: 1, total: 5, lines: [{ name: 'A', price: 5, qty: 1 }] }] }; assert.ok(isSound(g)); assert.ok(isSound({ items: [], bills: [] }));
  for (const b of [{ ...g, items: [{ id: 1, name: 'A', price: null }] }, { ...g, items: [{ id: 1, price: 2 }] }, { ...g, items: [...g.items, ...g.items] }, { ...g, bills: [{ id: 1, ts: 1, total: 5 }] }, { ...g, items: null }, null]) assert.ok(!isSound(b));
});
test('says so when no store is connected', async () => assert.equal((await makeApi(fake(false)).GET(req('GET', '?status'))).status, 503));
test('sw.js matches the files being released', async () => assert.deepEqual((await import('../tools/release.mjs')).stale(), [], 'run: node tools/release.mjs'));
