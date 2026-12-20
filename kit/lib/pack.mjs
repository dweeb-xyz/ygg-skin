// The pack and its hash (spec §2, §2.2). No dependencies.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const sha256hex = (buf) => createHash('sha256').update(buf).digest('hex');

/** a path inside a pack: relative, `/` separators, no `.`/`..` parts, no empty parts */
export function safePath(p) {
  return typeof p === 'string' && p.length > 0 && !p.startsWith('/') && !p.includes('\\') && !p.includes('\0') &&
    p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** a slot's stage file: the value is a path, or (main) { stage, recede } */
export const slotFile = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.stage : null);
/** [[slot, path]] for every stage the manifest names */
export const slotEntries = (manifest) => Object.entries(manifest.slots || {}).map(([k, v]) => [k, slotFile(v)]).filter(([, p]) => p);

/** the files that make a pack: skin.json plus what it lists (slots, themes, words, preview, badge stills), deduplicated and
 *  sorted by path (bytewise on the UTF-8 form). Throws on a manifest that is not JSON or names an unsafe path. */
export function packPaths(manifest) {
  const set = new Set(['skin.json']);
  const add = (p) => {
    if (p == null) return;
    if (!safePath(p)) throw new Error(`unsafe pack path: ${JSON.stringify(p)}`);
    set.add(p);
  };
  for (const [, p] of slotEntries(manifest)) add(p);
  for (const p of Object.values(manifest.themes || {})) add(p);
  add(manifest.words);
  add(manifest.preview);
  for (const poses of Object.values(manifest.badge || {})) for (const p of Object.values(poses)) add(p); // badge stills
  return [...set].sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')));
}

/** the text that is hashed: one `<path>\t<sha256 hex>\n` line per file. `entries` = [[path, bytes]] */
export function hashText(entries) {
  return [...entries]
    .sort((a, b) => Buffer.compare(Buffer.from(a[0], 'utf8'), Buffer.from(b[0], 'utf8')))
    .map(([p, bytes]) => `${p}\t${sha256hex(bytes)}\n`)
    .join('');
}
export const hashEntries = (entries) => sha256hex(Buffer.from(hashText(entries), 'utf8'));

/** pack hash of a directory: { sha256, paths } — throws if skin.json or a listed file is missing */
export function packHashDir(dir) {
  const mf = join(dir, 'skin.json');
  if (!existsSync(mf)) throw new Error('no skin.json in ' + dir);
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  const paths = packPaths(manifest);
  const entries = paths.map((p) => {
    const f = join(dir, p);
    if (!existsSync(f) || !statSync(f).isFile()) throw new Error(`pack file missing: ${p}`);
    return [p, readFileSync(f)];
  });
  return { sha256: hashEntries(entries), paths };
}

/** the same from an in-memory file map { path: Buffer } (vectors, the host) */
export function packHashFiles(files) {
  const raw = files['skin.json'];
  if (!raw) throw new Error('no skin.json');
  const paths = packPaths(JSON.parse(Buffer.from(raw).toString('utf8')));
  const entries = paths.map((p) => {
    if (!files[p]) throw new Error(`pack file missing: ${p}`);
    return [p, Buffer.from(files[p])];
  });
  return { sha256: hashEntries(entries), paths, text: hashText(entries) };
}
