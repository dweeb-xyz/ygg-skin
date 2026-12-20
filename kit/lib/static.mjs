// Static checks (spec §8.1). Pure file reads, no browser — the host runs these at install too.
//   staticChecks(dir, { schemaDir, wordsKeys }) → [{ name, pass, detail }]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './jsonschema.mjs';
import { packPaths, safePath, slotEntries } from './pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const INTERFACE = '1.0';
export const KIT_VERSION = '1.0.0';
/** budgets (spec §1, §2): decimal KB/MB, so a pack that passes here passes a host that counts either way */
export const BUDGET = { drawn: 300_000, live: 16_000_000, preview: 200_000, badge: 60_000 };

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
export function staticChecks(dir, opts = {}) {
  const schemaDir = opts.schemaDir || resolve(here, '../../schema');
  const keysFile = opts.wordsKeys || resolve(here, '../words-keys.json');
  const rows = [];
  const R = (name, pass, detail) => rows.push(row(name, pass, detail));
  const mfFile = join(dir, 'skin.json');
  if (!existsSync(mfFile)) {
    R('manifest.json', false, 'no skin.json');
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
  const errs = validate(JSON.parse(rd(join(schemaDir, 'skin.schema.json'))), m);
  R('manifest.schema', errs.length === 0, errs.slice(0, 4).join('; '));
  if (errs.length) return rows; // later checks assume a well-formed manifest
  R('manifest.interface', interfaceOk(m.interface), `${m.interface} vs interface ${INTERFACE}`);
  const ids = m.looks.map((l) => l.id);
  const lookProblems = [];
  if (new Set(ids).size !== ids.length) lookProblems.push('duplicate look id');
  for (const k of Object.keys(m.voice || {})) if (!ids.includes(k)) lookProblems.push(`voice.${k} is not a look`);
  for (const k of Object.keys(m.badge || {})) if (!ids.includes(k)) lookProblems.push(`badge.${k} is not a look`);
  if (m.defaultTheme && !(m.themes || {})[m.defaultTheme]) lookProblems.push(`defaultTheme "${m.defaultTheme}" is not a theme`);
  if (m.kind === 'live' && Object.keys(m.slots).length && !m.slots.presence && !m.slots.main) lookProblems.push('a live skin with a stage needs slots.presence or slots.main');
  if ((m.slots.presence || m.slots.main) && m.looks.length === 0) lookProblems.push('a skin with a stage needs at least one look');
  R('manifest.looks', lookProblems.length === 0, lookProblems.join('; '));

  // files
  let paths = [];
  try {
    paths = packPaths(m);
  } catch (e) {
    R('files.exist', false, e.message);
    return rows;
  }
  const missing = paths.filter((p) => !existsSync(join(dir, p)) || !statSync(join(dir, p)).isFile());
  R('files.exist', missing.length === 0, missing.length ? 'missing: ' + missing.join(', ') : `${paths.length} pack files`);
  const have = (p) => !missing.includes(p);

  // stages
  const stages = slotEntries(m).filter(([, p]) => have(p));
  for (const [slot, p] of stages) {
    const size = statSync(join(dir, p)).size;
    const max = BUDGET[m.kind];
    R(`budget.stage[${slot}]`, size <= max, `${size} bytes (max ${max})`);
    const html = rd(join(dir, p));
    for (const r of m.kind === 'drawn' ? drawnRules(html, slot) : liveRules(html, slot)) rows.push(r);
  }

  // preview
  if (have(m.preview)) {
    const buf = readFileSync(join(dir, m.preview));
    const sz = webpSize(buf);
    const ratio = sz ? sz.w / sz.h : 0;
    R('preview.size', buf.length <= BUDGET.preview, `${buf.length} bytes (max ${BUDGET.preview})`);
    R('preview.format', !!sz && Math.abs(ratio - 1.5) <= 0.02, sz ? `${sz.w}×${sz.h} (3:2 wanted)` : 'not a .webp (RIFF/WEBP header)');
  } else {
    R('preview.size', false, 'no preview file');
  }

  // badge stills (live skins): valid webp, round-crop => square, small
  for (const [look, poses] of Object.entries(m.badge || {}))
    for (const [pose, p] of Object.entries(poses)) {
      if (!have(p)) continue;
      const buf = readFileSync(join(dir, p));
      const sz = webpSize(buf);
      const problems = [];
      if (!sz) problems.push('not a .webp');
      else if (Math.abs(sz.w / sz.h - 1) > 0.02) problems.push(`${sz.w}×${sz.h} is not square`);
      if (buf.length > BUDGET.badge) problems.push(`${buf.length} bytes (max ${BUDGET.badge})`);
      R(`badge[${look}/${pose}]`, problems.length === 0, problems.join('; '));
    }
  if (m.kind === 'live' && !m.badge && stages.length) R('badge.stills', true, 'note: no badge stills — the host will show its own badge for this skin');

  // themes (theme id -> file)
  for (const [look, p] of Object.entries(m.themes || {})) {
    if (!have(p)) continue;
    const problems = [];
    let t;
    try {
      t = JSON.parse(rd(join(dir, p)));
    } catch (e) {
      problems.push('not JSON: ' + e.message);
    }
    let vars = null;
    let legacy = false;
    if (t) {
      if (t === null || typeof t !== 'object' || Array.isArray(t)) problems.push('not an object');
      else if ('vars' in t || 'name' in t) {
        // the theme file: { name, vars: { --oz-*: … } }
        if (typeof t.name !== 'string' || !t.name || [...t.name].length > 40) problems.push('"name" must be a string of 1–40 characters');
        if (Object.keys(t).some((k) => k !== 'name' && k !== 'vars')) problems.push('only "name" and "vars" are allowed at the top');
        if (t.vars === null || typeof t.vars !== 'object' || Array.isArray(t.vars)) problems.push('"vars" must be an object');
        else vars = t.vars;
      } else {
        vars = t; // the earlier flat form { --oz-*: … } is still read (deprecated)
        legacy = true;
      }
      if (vars)
        for (const [k, v] of Object.entries(vars)) {
          if (!/^--oz-[a-z0-9-]+$/.test(k)) problems.push(`key ${JSON.stringify(k)} is not --oz-*`);
          else if (typeof v !== 'string') problems.push(`${k}: not a string`);
          else if (/url\(/i.test(v)) problems.push(`${k}: url( is not allowed`);
          else if (!/^[#%.,()\s\w/+*-]{1,120}$/.test(v)) problems.push(`${k}: ${JSON.stringify(v)} is not a colour or length`);
        }
    }
    R(`themes[${look}]`, problems.length === 0, problems.slice(0, 3).join('; ') || (legacy ? 'note: flat form (deprecated) — write { name, vars }' : `${Object.keys(vars || {}).length} vars`));
  }

  // words
  if (m.words && have(m.words)) {
    const problems = [];
    const unknown = [];
    let w;
    try {
      w = JSON.parse(rd(join(dir, m.words)));
    } catch (e) {
      problems.push('not JSON: ' + e.message);
    }
    if (w) {
      let known = null;
      try {
        known = new Set(Object.keys(JSON.parse(rd(keysFile)).keys));
      } catch {
        /* no key list: nothing to compare */
      }
      if (typeof w !== 'object' || Array.isArray(w) || w === null) problems.push('not an object');
      else
        for (const [k, v] of Object.entries(w)) {
          if (typeof v !== 'string' || v.length < 1 || [...v].length > 40 || /[\u0000-\u001f]/.test(v)) problems.push(`${k}: must be 1–40 printable characters`);
          if (known && !known.has(k)) unknown.push(k);
        }
    }
    R('words', problems.length === 0, problems.slice(0, 3).join('; ') || (unknown.length ? `ignored keys (unknown to the host): ${unknown.join(', ')}` : ''));
  }

  // channels
  if (m.kind === 'drawn' && (m.channels || []).includes('text')) {
    const hasText = stages.some(([, p]) => /data-ygg-text\s*=/.test(rd(join(dir, p))));
    R('channels.text', hasText, hasText ? '' : 'channel "text" is read but no element has data-ygg-text');
  }
  return rows;
}

export { safePath };
