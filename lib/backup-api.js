// The online copy. The phone encrypts everything first, so the copies are scrambled bytes.
// One file, SPARE, holds the recovery link for whoever can sign in to the Vercel account. It is written here and never read here:
// no request can fetch, list or learn anything about it.
// The first phone to claim the empty store owns it. After that every request needs that phone's key.
import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';

const MAX = 4_000_000, OWNER = 'owner.txt', SPARE = 'recovery-link.txt';
const hash = s => createHash('sha256').update(s).digest('hex');
const say = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const NAME = /^[a-z0-9]{8,32}\/\d{2,3}$/;                  // phone / one of 31 days, then a number for the part of that day
const HOUR = 3600e3, SAME_DAY = 30 * HOUR, OLD = 25 * 24 * HOUR;

export function makeApi(store, now = Date.now) {
  let owner = null;
  const readOwner = async () => (owner ||= await store.read(OWNER).then(b => b && Buffer.from(b).toString()));
  const allowed = async req => {
    const key = req.headers.get('x-galla-key') || '', o = await readOwner();
    return !!o && key.length >= 40 && timingSafeEqual(Buffer.from(hash(key)), Buffer.from(o));
  };
  const guard = fn => async req => {
    if (!store.ready()) return say(503, { error: 'not set up' });
    try { return await fn(req, new URL(req.url).searchParams); } catch (e) { console.error(e.name, e.message); return say(500, { error: 'storage problem' }); }
  };
  return {
    GET: guard(async (req, q) => {
      if (q.has('status')) return say(200, { claimed: !!(await readOwner()) });
      if (!await allowed(req)) return say(401, { error: 'wrong key' });
      const name = q.get('name');
      if (!name) return say(200, (await store.list()).filter(b => NAME.test(b.name)));
      const data = NAME.test(name) && await store.read(name);
      return data ? new Response(data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : say(404, { error: 'not found' });
    }),
    POST: guard(async req => {                              // claim
      const key = req.headers.get('x-galla-key') || '';
      if (key.length < 40 || key.length > 100) return say(400, { error: 'bad key' });
      if (await readOwner()) return await allowed(req) ? say(200, { ok: true }) : say(409, { error: 'already in use' });
      if (!await store.create(OWNER, hash(key))) { owner = null; return say(409, { error: 'already in use' }); }
      return say(200, { ok: true });
    }),
    PUT: guard(async (req, q) => {
      if (!await allowed(req)) return say(401, { error: 'wrong key' });
      if (q.has('spare')) {                                 // only a key that really opens this shop's copies is kept
        const key = (await req.text()).slice(0, 100), pass = Buffer.from(hkdfSync('sha256', key, 'galla-copy-1', 'door', 32)).toString('hex');
        if (pass !== req.headers.get('x-galla-key')) return say(400, { error: 'bad key' });
        await store.write(SPARE, Buffer.from(`Galla recovery link. Keep it private: it opens the shop's backup on a new phone.\n\n${new URL(req.url).origin}/#key=${key}\n`));
        return say(200, { ok: true });
      }
      const name = q.get('name') || '';
      if (!NAME.test(name)) return say(400, { error: 'bad name' });
      if (+(req.headers.get('content-length') || 0) > MAX) return say(413, { error: 'too large' });
      const data = Buffer.from(await req.arrayBuffer());
      if (!data.length || data.length > MAX) return say(413, { error: 'too large' });
      // A copy may replace one from its own day or from last month, never one from the days between.
      // This holds whatever a phone does wrong: a bug, bad data or a wrong clock.
      const was = await store.at(name), age = now() - was; if (was && age > SAME_DAY && age < OLD) return say(409, { error: 'kept' });
      await store.write(name, data);
      return say(200, { ok: true });
    }),
  };
}
