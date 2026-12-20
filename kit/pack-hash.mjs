#!/usr/bin/env node
// kit/pack-hash.mjs <pack dir> [--files|--text]   print the pack hash (spec §2.2)
// kit/pack-hash.mjs --vectors [file]               check kit/fixtures/hash-vectors.json (default) → exit 0 if all pass
//   --write-vectors                                (maintainers) regenerate the expected values from the node implementation
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashText, packHashDir, packHashFiles, packPaths } from './lib/pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const pos = args.filter((a) => !a.startsWith('--'));

export function loadVectorFiles(v) {
  const o = {};
  for (const [p, c] of Object.entries(v.files)) o[p] = c.b64 !== undefined ? Buffer.from(c.b64, 'base64') : Buffer.from(c.text, 'utf8');
  return o;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('pack-hash.mjs')) {
  if (flag('--vectors')) {
    const file = pos[0] || resolve(here, 'fixtures/hash-vectors.json');
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    let bad = 0;
    for (const v of doc.vectors) {
      let got, paths, text;
      try {
        ({ sha256: got, paths, text } = packHashFiles(loadVectorFiles(v)));
      } catch (e) {
        got = 'error: ' + e.message;
      }
      const ok = got === v.sha256 && JSON.stringify(paths) === JSON.stringify(v.pack) && text === v.text;
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${v.name}  ${got}`);
    }
    process.exit(bad ? 1 : 0);
  }
  const dir = pos[0];
  if (!dir) {
    console.error('usage: kit/pack-hash.mjs <pack dir> [--files|--text] | --vectors [file]');
    process.exit(2);
  }
  try {
    const { sha256, paths } = packHashDir(dir);
    if (flag('--files')) console.log(paths.join('\n'));
    else if (flag('--text')) {
      const { readFileSync: rf } = await import('node:fs');
      process.stdout.write(hashText(paths.map((p) => [p, rf(resolve(dir, p))])));
    } else console.log(sha256);
  } catch (e) {
    console.error('pack-hash: ' + e.message);
    process.exit(1);
  }
}
