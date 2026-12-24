// Run before every release: node tools/release.mjs
// Writes the fingerprint of every app file into sw.js and gives it a new version. Phones then accept an update only when all files match.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url), at = f => new URL(f, root);
export const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 32);
export const listed = sw => JSON.parse(sw.match(/const FILES = (\{[\s\S]*?\});/)[1]);
export const stale = () => { const sw = readFileSync(at('sw.js'), 'utf8'); return Object.entries(listed(sw)).filter(([f, h]) => hash(readFileSync(at(f === './' ? 'index.html' : f))) !== h).map(([f]) => f); };
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  let sw = readFileSync(at('sw.js'), 'utf8'); const old = stale();
  if (!old.length) console.log('Nothing changed.');
  else {
    const files = Object.fromEntries(Object.keys(listed(sw)).map(f => [f, hash(readFileSync(at(f === './' ? 'index.html' : f)))]));
    sw = sw.replace(/const FILES = \{[\s\S]*?\};/, `const FILES = ${JSON.stringify(files, null, 2)};`).replace(/(galla\d+-)(\d+)/, (_, a, b) => a + (+b + 1));
    writeFileSync(at('sw.js'), sw); console.log(sw.match(/galla\d+-\d+/)[0], 'changed:', old.join(', '));
  }
}
