#!/usr/bin/env node
// (maintainers) regenerates kit/fixtures/hash-vectors.json. Inputs are fixed here; the expected values come from
// kit/lib/pack.mjs and are then checked by the independent Python twin (kit/pack_hash.py --vectors).
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packFiles } from '../lib/pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const T = (text) => ({ text });
const B = (bytes) => ({ b64: Buffer.from(bytes).toString('base64') });
const json = (o) => T(JSON.stringify(o, null, 2) + '\n');
const allBytes = Uint8Array.from({ length: 256 }, (_, i) => i);

const base = (extra = {}) => ({
  id: 'vec', name: 'Vec', version: '1.0.0', interface: '>=1.0 <2', kind: 'drawn',
  slots: ['presence'], looks: ['one'], themes: [], preview: 'preview.webp', ...extra,
});

// "files" = the content of pack/ (every regular file of it is hashed: nothing is "listed")
const vectors = [
  {
    name: 'minimal: skin.json + one stage + preview (binary bytes) + a recipe (every file of pack/ counts)',
    files: {
      'skin.json': json(base()),
      'stage/presence.html': T('<!doctype html><html data-kind="drawn"><body>hi</body></html>\n'),
      'preview.webp': B(allBytes),
      'RECIPE.md': T('how it is made\n'),
    },
  },
  {
    name: 'nested paths: bytewise order ("-" sorts before "/", "." before "-"), uppercase before lowercase, a space in a name',
    files: {
      'skin.json': json(base({ slots: ['presence', 'home'], themes: ['one', 'two'], default: 'one' })),
      'stage/a/presence.html': T('<html data-kind="drawn">presence</html>'),
      'stage/a-b.html': T('<html data-kind="drawn">home</html>'),
      'stage/a.b.html': T('dot'),
      'themes/one.json': json({ id: 'one' }),
      'themes/z/two.json': json({ id: 'two' }),
      'Stage/Home.html': T('<html></html>'),
      'img/pre view.webp': B(allBytes.slice().reverse()),
    },
  },
  {
    name: 'empty file, CRLF and non-ASCII bytes are not normalised; non-ASCII paths sort by UTF-8 bytes (é after z, 日 after é)',
    files: {
      'skin.json': json(base({ themes: ['empty'] })),
      'stage/s.html': T('<html data-kind="drawn">\r\n<body>grüße — 日本語 ✓\r\n</body></html>\r\n'),
      'themes/empty.json': T(''),
      'themes/zeta.json': T('z'),
      'themes/école.json': T('e'),
      'themes/日本.json': T('j'),
      'preview.webp': B([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
    },
  },
  {
    name: 'live skin (stage/<slot>.live.html), main slot, a model file in a sub directory',
    files: {
      'skin.json': json(base({ kind: 'live', slots: ['main'], looks: [], recede: true })),
      'stage/main.live.html': T('<html><script>main</script></html>'),
      'model/avatar.glb': B([103, 108, 84, 70, 2, 0, 0, 0]),
      'preview.webp': B([7]),
    },
  },
  {
    name: 'plain skin (no stage): themes only',
    files: {
      'skin.json': json({ id: 'vec', name: 'Vec', version: '1.0.0', interface: '>=1.0 <2', kind: 'plain', slots: [], themes: ['dusk', 'dawn'], default: 'dusk' }),
      'themes/dusk.json': json({ id: 'dusk', desc: 'd', scheme: 'dark', tone: 't', tokens: { bg: '#10131a' } }),
      'themes/dawn.json': json({ id: 'dawn', desc: 'd', scheme: 'light', tone: 't', tokens: { bg: '#fdf5ea' } }),
      'preview.webp': B([5, 5]),
    },
  },
];

// a pack that must be refused (every implementation)
const invalid = [
  { name: 'no skin.json', files: { 'stage/presence.html': T('x') } },
  { name: 'a path with ".."', files: { 'skin.json': T('{}'), 'a/../b.html': T('x') } },
  { name: 'a path with a newline', files: { 'skin.json': T('{}'), 'a\nb.html': T('x') } },
  { name: 'a path with a backslash', files: { 'skin.json': T('{}'), 'a\\b.html': T('x') } },
  { name: 'an absolute path', files: { 'skin.json': T('{}'), '/etc/x': T('x') } },
  { name: 'an empty path part', files: { 'skin.json': T('{}'), 'a//b.html': T('x') } },
];

const toFiles = (v) => Object.fromEntries(Object.entries(v.files).map(([p, c]) => [p, c.b64 !== undefined ? Buffer.from(c.b64, 'base64') : Buffer.from(c.text, 'utf8')]));
for (const v of vectors) {
  const { id, text } = packFiles(toFiles(v));
  v.text = text;
  v.id = id;
}
for (const v of invalid) {
  let refused = false;
  try { packFiles(toFiles(v)); } catch { refused = true; }
  if (!refused) throw new Error('invalid vector accepted: ' + v.name);
}
writeFileSync(
  resolve(here, 'hash-vectors.json'),
  JSON.stringify({
    spec: 'ygg-skin/1 §2.2',
    rule: 'files = every regular file of pack/ (path relative to pack/, "/" separators). text = one line "<sha256 hex of the bytes>␣␣<path>\\n" per file, sorted bytewise by the UTF-8 path (this is the PACK.sha256 file). id = sha256 of the UTF-8 bytes of text. "invalid" packs must be refused.',
    vectors, invalid,
  }, null, 1) + '\n'
);
console.log(vectors.map((v) => v.id).join('\n'));
