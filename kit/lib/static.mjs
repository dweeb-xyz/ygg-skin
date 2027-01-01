// Static checks (contract §8.1). Pure file reads, no browser — the host runs these at install too.
//   staticChecks(packDir, { contractDir, wordsKeys, packFile }) → [{ name, pass, detail }]
//   packFile = the PACK.sha256 beside pack/ (checked against the files when given)
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './jsonschema.mjs';
import { packDir, safePath, slotEntries, themeEntries } from './pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const INTERFACE = '1.3';
export const KIT_VERSION = '1.3.0';
/** budgets (spec §1, §2): decimal KB/MB, so a pack that passes here passes a host that counts either way */
export const BUDGET = { drawn: 300_000, live: 16_000_000, plain: 0, preview: 200_000, wait: 24_000 };
/** the whole pack (every file of pack/) may not exceed this, by kind */
export const PACK_MAX = { plain: 1_000_000, drawn: 1_500_000, live: 20_000_000 };

const row = (name, pass, detail = '') => ({ name, pass, detail });
const rd = (p) => readFileSync(p, 'utf8');

/** `>=A.B <C[.D]` satisfied by INTERFACE */
export function interfaceOk(range, version = INTERFACE) {
  const m = /^>=(\d+)\.(\d+) <(\d+)(?:\.(\d+))?$/.exec(range || '');
  if (!m) return false;
  const [a, b] = version.split('.').map(Number);
  const cmp = (x, y) => x[0] - y[0] || x[1] - y[1];
  return cmp([a, b], [+m[1], +m[2]]) >= 0 && cmp([a, b], [+m[3], m[4] ? +m[4] : 0]) < 0;
}

/** width/height of a .webp from its header (VP8, VP8L, VP8X), or null */
export function webpSize(buf) {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  const fmt = buf.toString('latin1', 12, 16);
  if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (fmt === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  if (fmt === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
  return null;
}

// ---------------------------------------------------------------- HTML scanning
const W3C_NS = /xmlns(?::\w+)?\s*=\s*(?:%22|%27|&quot;|&#39;|"|')?https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|1998\/Math\/MathML)/gi;
const TAG_RE = /<([a-zA-Z][^\s>\/]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const REF_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'srcset', 'data', 'background', 'ping', 'manifest', 'cite', 'longdesc']);

const stripComments = (h) => h.replace(/<!--[\s\S]*?-->/g, ' ');
/** the markup with the bodies of <script> and <style> blanked out (their tags stay) */
const markupOnly = (h) => stripComments(h).replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2').replace(/(<style\b[^>]*>)[\s\S]*?(<\/style\s*>)/gi, '$1$2');

function tagsOf(html) {
  const out = [];
  for (const m of html.matchAll(TAG_RE)) {
    const attrs = [];
    for (const a of m[2].matchAll(ATTR_RE)) attrs.push({ name: a[1].toLowerCase(), value: a[2] ?? a[3] ?? a[4] ?? '' });
    out.push({ tag: m[1].toLowerCase(), attrs });
  }
  return out;
}
const cssBodies = (h) => [...stripComments(h).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]);

/** every `url(` in a CSS text whose target is not one of `ok` schemes or #id → the offending snippets */
function badUrls(css, okSchemes) {
  const bad = [];
  for (const m of css.matchAll(/url\(\s*(['"]?)\s*([^)'"]{0,60})/gi)) {
    const t = m[2].trim().toLowerCase();
    if (t.startsWith('#') || okSchemes.some((s) => t.startsWith(s))) continue;
    bad.push('url(' + m[1] + m[2].slice(0, 40) + ')');
  }
  return bad;
}

/** drawn stage rules (§8.1) → [{ name, pass, detail }] with `prefix` e.g. "drawn[presence]" */
export function drawnRules(html, label) {
  const rows = [];
  const raw = html;
  const nons = raw.replace(W3C_NS, 'xmlns=NS');
  const tags = tagsOf(stripComments(raw));
  const fail = (name, list) => rows.push(row(`${name}[${label}]`, list.length === 0, list.slice(0, 3).join('; ')));

  fail('drawn.no-script', /<script/i.test(raw) ? ['a <script tag'] : []);
  const handlers = [];
  for (const t of tags) for (const a of t.attrs) if (/^on[a-z]+$/.test(a.name)) handlers.push(`<${t.tag} ${a.name}=…>`);
  fail('drawn.no-handlers', handlers);
  // §4.1: a drawn stage may mark at most one element data-levels (the host writes --v/--m there instead of on <html>)
  const marked = tags.filter((t) => t.attrs.some((a) => a.name === 'data-levels'));
  fail('drawn.levels-marker', marked.length > 1 ? [`${marked.length} elements have data-levels (at most 1)`] : []);
  const js = /j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/i.test(raw) ? ['javascript:'] : [];
  fail('drawn.no-javascript-url', js);

  const ext = [];
  for (const t of tags) {
    if (t.tag === 'link' || t.tag === 'iframe') ext.push(`<${t.tag}>`);
    for (const a of t.attrs) {
      const v = a.value.trim().toLowerCase();
      if (REF_ATTRS.has(a.name) && v && !v.startsWith('data:') && !v.startsWith('#') && !(a.name === 'data' && t.tag !== 'object')) ext.push(`${a.name}="${a.value.slice(0, 40)}"`);
    }
  }
  for (const css of [...cssBodies(raw), ...tags.flatMap((t) => t.attrs.filter((a) => /url\(/i.test(a.value)).map((a) => a.value))]) {
    ext.push(...badUrls(css, ['data:']));
    if (/@import/i.test(css)) ext.push('@import');
  }
  // `url(` anywhere else in the file (SVG attributes such as fill="url(#a)" are #id and pass)
  fail('drawn.no-external', ext);
  const http = [...nons.matchAll(/https?:[^\s"'<>)]{0,40}/gi)].map((m) => m[0]);
  fail('drawn.no-http', http);
  const kindOk = tags.some((t) => t.tag === 'html' && t.attrs.some((a) => a.name === 'data-kind' && a.value === 'drawn'));
  rows.push(row(`drawn.data-kind[${label}]`, kindOk, kindOk ? '' : 'no data-kind="drawn" on <html>'));
  return rows;
}

/** live stage rules (§8.1) */
export function liveRules(html, label) {
  const rows = [];
  const markup = markupOnly(html);
  const tags = tagsOf(markup);
  const fail = (name, list) => rows.push(row(`${name}[${label}]`, list.length === 0, list.slice(0, 3).join('; ')));
  const single = [];
  for (const t of tags) {
    if (t.tag === 'link' || t.tag === 'iframe') single.push(`<${t.tag}>`);
    for (const a of t.attrs) {
      const v = a.value.trim().toLowerCase();
      if (REF_ATTRS.has(a.name) && v && !/^(data:|blob:|#)/.test(v)) single.push(`${t.tag} ${a.name}="${a.value.slice(0, 40)}"`);
    }
  }
  fail('live.single-file', single);
  const urls = [];
  for (const t of tags) for (const a of t.attrs) if (/https?:|^\s*(wss?:|ftp:|\/\/)/i.test(a.value.replace(W3C_NS, 'xmlns=NS'))) urls.push(`${a.name}="${a.value.slice(0, 40)}"`);
  for (const css of [...cssBodies(html), ...tags.flatMap((t) => t.attrs.filter((a) => a.name === 'style').map((a) => a.value))]) {
    urls.push(...badUrls(css.replace(W3C_NS, 'xmlns=NS'), ['data:', 'blob:']));
  }
  fail('live.no-http', urls);
  fail('live.no-webrtc', /RTCPeerConnection/.test(html) ? ['names RTCPeerConnection'] : []);
  return rows;
}

// ---------------------------------------------------------------- the pack
const TOKENS = ['bg', 'surface', 'surface-hover', 'border', 'text', 'dim', 'success', 'active', 'danger', 'info'];

export function staticChecks(dir, opts = {}) {
  const contractDir = opts.contractDir || resolve(here, '../../contract');
  const keysFile = opts.wordsKeys || resolve(here, '../words-keys.json');
  const rows = [];
  const R = (name, pass, detail) => rows.push(row(name, pass, detail));
  const mfFile = join(dir, 'skin.json');
  if (!existsSync(mfFile)) {
    R('manifest.json', false, 'no skin.json in pack/');
    return rows;
  }
  let m;
  try {
    m = JSON.parse(rd(mfFile));
    R('manifest.json', true);
  } catch (e) {
    R('manifest.json', false, 'skin.json is not JSON: ' + e.message);
    return rows;
  }
  const errs = validate(JSON.parse(rd(join(contractDir, 'skin.schema.json'))), m);
  R('manifest.schema', errs.length === 0, errs.slice(0, 4).join('; '));
  if (errs.length) return rows; // later checks assume a well-formed manifest
  R('manifest.interface', interfaceOk(m.interface), `${m.interface} vs interface ${INTERFACE}`);
  const looks = m.looks || [];
  const problems = [];
  for (const k of Object.keys(m.voice || {})) if (!looks.includes(k)) problems.push(`voice.${k} is not a look`);
  if (m.themes.length && !m.themes.includes(m.default)) problems.push(`default "${m.default}" is not one of themes`);
  if (m.recede && !m.slots.includes('main')) problems.push('"recede" is for the main slot');
  R('manifest.consistent', problems.length === 0, problems.join('; '));
  // `flow` is retired (rev 5): accepted and ignored, so a warning, never a failure
  if (m.flow !== undefined) rows.push({ name: 'manifest.flow', pass: true, warn: true, detail: 'warning: "flow" is retired — every skin walks root list → MAIN → sessions → session list → session; the field is ignored, drop it' });

  // the pack: every regular file of it ships and is hashed
  let all = [];
  let pk = null;
  try {
    pk = packDir(dir);
    all = pk.paths;
    R('pack.files', true, `${all.length} files, id ${pk.id.slice(0, 12)}…`);
  } catch (e) {
    R('pack.files', false, e.message);
    return rows;
  }
  if (opts.packFile != null) {
    const same = opts.packFile === pk.text;
    R('pack.sha256', same, same ? 'PACK.sha256 matches the files' : 'PACK.sha256 does not match pack/ — run `kit/ygg-skin pack`');
  }
  const total = all.reduce((n, p) => n + statSync(join(dir, p)).size, 0);
  R('budget.pack', total <= PACK_MAX[m.kind], `${total} bytes in ${all.length} files (max ${PACK_MAX[m.kind]})`);

  // what the manifest names must be there
  const want = [...slotEntries(m).map((e) => e[1]), ...themeEntries(m).map((e) => e[1])];
  if (m.words) want.push(m.words);
  want.push(m.preview || 'preview.webp');
  if (m.wait) want.push(m.wait);
  const missing = want.filter((p) => !all.includes(p));
  R('files.exist', missing.length === 0, missing.length ? 'missing: ' + missing.join(', ') : `${want.length} named files`);
  const have = (p) => all.includes(p);

  // stages
  const stages = slotEntries(m).filter(([, p]) => have(p));
  let stageBytes = 0;
  for (const [slot, p] of stages) {
    stageBytes += statSync(join(dir, p)).size;
    const html = rd(join(dir, p));
    for (const r of m.kind === 'drawn' ? drawnRules(html, slot) : liveRules(html, slot)) rows.push(r);
  }
  const ceiling = m.budget ? m.budget.bytes : BUDGET[m.kind];
  R('budget.stage', stageBytes <= ceiling && ceiling <= BUDGET[m.kind], `${stageBytes} bytes of stage files (budget ${ceiling}, kind maximum ${BUDGET[m.kind]})`);

  // preview
  const pv = m.preview || 'preview.webp';
  if (have(pv)) {
    const buf = readFileSync(join(dir, pv));
    const sz = webpSize(buf);
    const ratio = sz ? sz.w / sz.h : 0;
    R('preview.size', buf.length <= BUDGET.preview, `${buf.length} bytes (max ${BUDGET.preview})`);
    R('preview.format', !!sz && Math.abs(ratio - 1.5) <= 0.02, sz ? `${sz.w}×${sz.h} (3:2 wanted)` : 'not a .webp (RIFF/WEBP header)');
  }

  // the loading picture (1.3): one to three squares in a row, with an alpha channel (a VP8X file says so in its flags)
  if (m.wait && have(m.wait)) {
    const buf = readFileSync(join(dir, m.wait));
    const sz = webpSize(buf);
    const n = sz ? sz.w / sz.h : 0;
    const alpha = buf.toString('latin1', 12, 16) === 'VP8X' && (buf[20] & 0x10) !== 0;
    R('wait', buf.length <= BUDGET.wait && [1, 2, 3].includes(n) && alpha, sz ? `${buf.length} bytes (max ${BUDGET.wait}), ${sz.w}×${sz.h} (1–3 squares), ${alpha ? 'transparent' : 'NOT transparent'}` : 'not a .webp');
  }

  // themes: themes/<id>.json, shape = contract/theme.schema.json, id = the file name
  const themeSchema = JSON.parse(rd(join(contractDir, 'theme.schema.json')));
  for (const [id, p] of themeEntries(m)) {
    if (!have(p)) continue;
    const pr = [];
    let t;
    try {
      t = JSON.parse(rd(join(dir, p)));
    } catch (e) {
      pr.push('not JSON: ' + e.message);
    }
    if (t) {
      pr.push(...validate(themeSchema, t).slice(0, 3));
      if (t.id !== id) pr.push(`"id" is ${JSON.stringify(t.id)}, the file is ${id}.json`);
      if (t.tokens && !pr.length) for (const k of TOKENS) if (/url\(/i.test(t.tokens[k])) pr.push(`${k}: url( is not allowed`);
    }
    R(`themes[${id}]`, pr.length === 0, pr.slice(0, 3).join('; ') || `${t.scheme}, ${t.tokens.rule} rules`);
  }
  const strays = all.filter((p) => /^themes\/[^/]+\.json$/.test(p) && !m.themes.includes(p.slice(7, -5)));
  R('themes.unlisted', strays.length === 0, strays.length ? 'not in skin.json themes: ' + strays.join(', ') : '');

  // words
  if (m.words && have(m.words)) {
    const pr = [];
    const unknown = [];
    let w;
    try {
      w = JSON.parse(rd(join(dir, m.words)));
    } catch (e) {
      pr.push('not JSON: ' + e.message);
    }
    if (w) {
      let known = null;
      try {
        known = new Set(Object.keys(JSON.parse(rd(keysFile)).keys));
      } catch {
        /* no key list: nothing to compare */
      }
      if (typeof w !== 'object' || Array.isArray(w) || w === null) pr.push('not an object');
      else
        for (const [k, v] of Object.entries(w)) {
          if (typeof v !== 'string' || v.length < 1 || [...v].length > 40 || /[\u0000-\u001f]/.test(v)) pr.push(`${k}: must be 1–40 printable characters`);
          if (known && !known.has(k)) unknown.push(k);
        }
    }
    R('words', pr.length === 0, pr.slice(0, 3).join('; ') || (unknown.length ? `ignored keys (unknown to the host): ${unknown.join(', ')}` : ''));
  }

  // channels
  if (m.kind === 'drawn' && (m.channels || []).includes('text')) {
    const hasText = stages.some(([, p]) => /data-ygg-text\s*=/.test(rd(join(dir, p))));
    R('channels.text', hasText, hasText ? '' : 'channel "text" is read but no element has data-ygg-text');
  }
  return rows;
}

export { safePath };
