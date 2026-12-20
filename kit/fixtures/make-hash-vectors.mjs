#!/usr/bin/env node
// (maintainers) regenerates kit/fixtures/hash-vectors.json. Inputs are fixed here; the expected values come from
// kit/lib/pack.mjs and are then checked by the independent Python twin (kit/pack_hash.py --vectors).
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packHashFiles } from '../lib/pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const T = (text) => ({ text });
const B = (bytes) => ({ b64: Buffer.from(bytes).toString('base64') });
const json = (o) => T(JSON.stringify(o, null, 2) + '\n');
const allBytes = Uint8Array.from({ length: 256 }, (_, i) => i);

const base = (extra = {}) => ({
  id: 'vec', name: 'Vec', version: '1.0.0', interface: '>=1.0 <2', kind: 'drawn',
  slots: { presence: 'stage/presence.html' },
  looks: [{ id: 'one', name: 'One' }], preview: 'preview.webp', channels: ['state'], poses: ['idle'], ...extra,
});

const vectors = [
  {
    name: 'minimal: skin.json + one stage + preview (binary bytes), extras ignored',
    files: {
      'skin.json': json(base()),
      'stage/presence.html': T('<!doctype html><html data-kind="drawn"><body>hi</body></html>\n'),
      'preview.webp': B(allBytes),
      'README.md': T('not part of the pack\n'),
      'RECIPE.md': T('not part of the pack either\n'),
      'conformance.json': T('{"pass":true}\n'),
      'build/make.mjs': T('// build source, not part of the pack\n'),
    },
  },
  {
    name: 'nested paths + both slots + themes + words (bytewise order: "-" sorts before "/")',
    files: {
      'skin.json': json(
        base({
          slots: { presence: 'stage/a/presence.html', home: 'stage/a-b.html' },
          looks: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }],
          themes: { one: 'themes/one.json', two: 'themes/z/two.json' },
          words: 'words.json',
          preview: 'img/preview.webp',
        })
      ),
      'stage/a/presence.html': T('<html data-kind="drawn">presence</html>'),
      'stage/a-b.html': T('<html data-kind="drawn">home</html>'),
      'themes/one.json': json({ '--oz-bg': '#101010' }),
      'themes/z/two.json': json({ '--oz-bg': '#eeeeee' }),
      'words.json': json({ working: 'thinking' }),
      'img/preview.webp': B(allBytes.slice().reverse()),
      'stage/zzz-unlisted.html': T('unlisted: ignored'),
    },
  },
  {
    name: 'same file listed twice (slot = home) is hashed once; empty file; CRLF and non-ASCII bytes are not normalised',
    files: {
      'skin.json': json(base({ slots: { presence: 'stage/s.html', home: 'stage/s.html' }, themes: { one: 'themes/empty.json' } })),
      'stage/s.html': T('<html data-kind="drawn">\r\n<body>grüße — 日本語 ✓\r\n</body></html>\r\n'),
      'themes/empty.json': T(''),
      'preview.webp': B([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
    },
  },
  {
    name: 'live skin, uppercase/lowercase paths sort bytewise (B < a)',
    files: {
      'skin.json': json(
        base({ kind: 'live', slots: { presence: 'stage/presence.live.html', home: 'Stage/Home.html' }, preview: 'a-preview.webp' })
      ),
      'stage/presence.live.html': T('<html><script>1</script></html>'),
      'Stage/Home.html': T('<html></html>'),
      'a-preview.webp': B([1, 2, 3]),
    },
  },
];

for (const v of vectors) {
  const files = Object.fromEntries(Object.entries(v.files).map(([p, c]) => [p, c.b64 !== undefined ? Buffer.from(c.b64, 'base64') : Buffer.from(c.text, 'utf8')]));
  const { sha256, paths, text } = packHashFiles(files);
  v.pack = paths;
  v.text = text;
  v.sha256 = sha256;
}
writeFileSync(
  resolve(here, 'hash-vectors.json'),
  JSON.stringify({ spec: 'ygg-skin/1 §2.2', rule: 'sha256 of the UTF-8 text of one line per pack file, sorted bytewise by path: "<path>\\t<sha256 hex of the file bytes>\\n". Pack files = skin.json + slots + themes + words + preview of skin.json (deduplicated).', vectors }, null, 1) + '\n'
);
console.log(vectors.map((v) => v.sha256).join('\n'));
