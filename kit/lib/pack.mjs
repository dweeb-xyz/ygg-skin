// The pack and its id (contract §2.2). No dependencies.
//   pack/        exactly what ships: every regular file under it, nothing else
//   PACK.sha256  (repo root, beside pack/) one line per file, `sha256sum` style: "<hex>  <path>\n", sorted by path
//                (bytewise on the UTF-8 form), LF, trailing LF
//   pack id      = sha256 of the bytes of PACK.sha256
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const sha256hex = (buf) => createHash('sha256').update(buf).digest('hex');
const byteOrder = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/** a path inside a pack: relative, `/` separators, no `.`/`..`/empty parts, no control characters, no backslash */
export function safePath(p) {
  return typeof p === 'string' && p.length > 0 && !p.startsWith('/') && !p.includes('\\') && !/[\x00-\x1f\x7f]/.test(p) &&
    p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** the stage file a slot has, by convention: stage/<slot>.html (drawn) or stage/<slot>.live.html (live) */
export const stagePath = (kind, slot) => `stage/${slot}${kind === 'live' ? '.live' : ''}.html`;

/** slots that have no stage file of their own: `portrait` reuses main's stage, `lists` is drawn by the app from the theme */
export const STAGELESS_SLOTS = ['portrait', 'lists'];
/** [[slot, path]] for every stage file the manifest names (its `slots` array, minus the stage-less ones) */
export const slotEntries = (manifest) =>
  (Array.isArray(manifest.slots) ? manifest.slots : []).filter((s) => typeof s === 'string' && !STAGELESS_SLOTS.includes(s)).map((s) => [s, stagePath(manifest.kind, s)]);

/** the manifest's theme files: [[id, path]] */
export const themeEntries = (manifest) => (Array.isArray(manifest.themes) ? manifest.themes : []).filter((t) => typeof t === 'string').map((t) => [t, `themes/${t}.json`]);

/** every regular file under `dir`, as sorted relative paths. Throws on a symlink or other non-regular entry. */
export function walkPack(dir) {
  const out = [];
  const rec = (rel) => {
    for (const name of readdirSync(join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(dir, r));
      if (st.isDirectory()) rec(r);
      else if (st.isFile()) out.push(r);
      else throw new Error(`not a regular file in the pack: ${r}`);
    }
  };
  rec('');
  for (const p of out) if (!safePath(p)) throw new Error(`unsafe pack path: ${JSON.stringify(p)}`);
  return out.sort(byteOrder);
}

/** the PACK.sha256 text of `entries` = [[path, bytes]] */
export function packText(entries) {
  for (const [p] of entries) if (!safePath(p)) throw new Error(`unsafe pack path: ${JSON.stringify(p)}`);
  const paths = entries.map((e) => e[0]);
  if (new Set(paths).size !== paths.length) throw new Error('a path twice in the pack');
  return [...entries].sort((a, b) => byteOrder(a[0], b[0])).map(([p, bytes]) => `${sha256hex(bytes)}  ${p}\n`).join('');
}
export const packId = (text) => sha256hex(Buffer.from(text, 'utf8'));

/** a pack directory → { text, id, paths }. Throws if there is no skin.json or an entry is not a regular file. */
export function packDir(dir) {
  if (!existsSync(join(dir, 'skin.json'))) throw new Error('no skin.json in ' + dir);
  const paths = walkPack(dir);
  const text = packText(paths.map((p) => [p, readFileSync(join(dir, p))]));
  return { text, id: packId(text), paths };
}

/** the same from an in-memory map { path: bytes } (vectors, the host) */
export function packFiles(files) {
  if (!files['skin.json']) throw new Error('no skin.json');
  const text = packText(Object.entries(files).map(([p, b]) => [p, Buffer.from(b)]));
  return { text, id: packId(text), paths: Object.keys(files).sort(byteOrder) };
}

/** parse a PACK.sha256 → [[path, hex]] or throws on a line that is not `<64 hex>␣␣<path>`, unsorted or duplicated lines */
export function parsePackText(text) {
  if (text === '') throw new Error('PACK.sha256 is empty');
  if (!text.endsWith('\n') || text.includes('\r')) throw new Error('PACK.sha256 must use LF and end with a newline');
  const rows = text.slice(0, -1).split('\n').map((l) => {
    const m = /^([0-9a-f]{64})  (.+)$/.exec(l);
    if (!m) throw new Error(`bad PACK.sha256 line: ${JSON.stringify(l)}`);
    return [m[2], m[1]];
  });
  for (let i = 1; i < rows.length; i++) if (byteOrder(rows[i - 1][0], rows[i][0]) >= 0) throw new Error('PACK.sha256 is not sorted by path (or has a path twice)');
  return rows;
}
