import { put, get, list } from '@vercel/blob';
import { makeApi } from '../lib/backup-api.js';

const o = { access: 'private' }, type = 'application/octet-stream';
export const { GET, POST, PUT } = makeApi({
  ready: () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN),
  read: async name => { const r = await get(name, { ...o, useCache: false }); return r?.statusCode === 200 ? new Response(r.stream).arrayBuffer() : null; },
  write: (name, data) => put(name, data, { ...o, contentType: name.endsWith('.txt') ? 'text/plain; charset=utf-8' : type, allowOverwrite: true, addRandomSuffix: false }),
  create: async (name, text) => { try { await put(name, text, { ...o, allowOverwrite: false, addRandomSuffix: false }); return true; } catch (e) { if (/exist/i.test(e.message)) return false; throw e; } },
  at: async name => { const r = await get(name, { ...o, useCache: false }); await r?.stream?.cancel(); return r ? +new Date(r.blob.uploadedAt) : 0; },
  list: async () => {
    const all = []; let cursor;
    do { const r = await list({ limit: 1000, cursor }); all.push(...r.blobs); cursor = r.hasMore ? r.cursor : null; } while (cursor);
    return all.map(b => ({ name: b.pathname, at: +new Date(b.uploadedAt), size: b.size }));
  },
});
