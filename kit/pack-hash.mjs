#!/usr/bin/env node
// kit/pack-hash.mjs <pack dir> [--text]   print the pack id (contract §2.2): sha256 of the PACK.sha256 text of pack/
// kit/pack-hash.mjs --vectors [file]       check kit/fixtures/hash-vectors.json (default) → exit 0 if all pass
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packDir, packFiles } from './lib/pack.mjs';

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
      let got, text;
      try {
        ({ id: got, text } = packFiles(loadVectorFiles(v)));
      } catch (e) {
        got = 'error: ' + e.message;
      }
      const ok = got === v.id && text === v.text;
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${v.name}  ${got}`);
    }
    for (const v of doc.invalid || []) {
      let err = null;
      try {
        packFiles(loadVectorFiles(v));
      } catch (e) {
        err = e;
      }
      if (!err) bad++;
      console.log(`${err ? 'ok  ' : 'FAIL'} refused: ${v.name}`);
    }
    process.exit(bad ? 1 : 0);
  }
  const dir = pos[0];
  if (!dir) {
    console.error('usage: kit/pack-hash.mjs <pack dir> [--text] | --vectors [file]');
    process.exit(2);
  }
  try {
    const { id, text } = packDir(dir);
    process.stdout.write(flag('--text') ? text : id + '\n');
  } catch (e) {
    console.error('pack-hash: ' + e.message);
    process.exit(1);
  }
}
