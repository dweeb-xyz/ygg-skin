// The headers a stage is served with (spec §1) — the same text the host sends. For a live stage the script-src
// carries the sha256 of every inline <script> body, computed the way the app's lib/live-artifact.ts `sealedCsp`
// does (the browser normalises newlines before it hashes; external, empty and data-block scripts get no hash).
import { createHash } from 'node:crypto';

export const DRAWN_CSP =
  "sandbox allow-same-origin; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; form-action 'none'; base-uri 'none'";

export const SEALED_PERMISSIONS =
  'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), ' +
  'display-capture=(), payment=(), usb=(), serial=(), bluetooth=(), ' +
  'publickey-credentials-get=(), publickey-credentials-create=()';

const sha256 = (t) => `'sha256-${createHash('sha256').update(t, 'utf8').digest('base64')}'`;
const nl = (t) => t.replace(/\r\n?/g, '\n');
const SCRIPT_RE = /<script((?:\s+[^\s>=\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>([\s\S]*?)<\/script[\s>\/]/gi;

/** the sha256 source expressions of the inline scripts of a page */
export function scriptHashes(html) {
  const out = new Set();
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(' ' + attrs) || !m[2]) continue;
    const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(' ' + attrs)?.[1]?.toLowerCase();
    if (type && !/^(module|text\/javascript|application\/javascript)$/.test(type)) continue;
    out.add(sha256(nl(m[2])));
  }
  return [...out].slice(0, 200);
}

export function liveCsp(html) {
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src ${["'wasm-unsafe-eval'", 'blob:', ...scriptHashes(html)].join(' ')}`,
    "script-src-attr 'none'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    'connect-src data: blob:',
    'worker-src blob:',
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}
