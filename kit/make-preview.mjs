#!/usr/bin/env node
// kit/make-preview.mjs <repo|pack dir> [--look id] [--pose idle] [--size 600x400]
// Draws the stage in a frame of the given size (default 600×400, 3:2) and writes the pack's preview.webp (≤ 200 KB).
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadPlaywright } from './lib/playwright.mjs';
import { listen, makeHandler } from './lib/server.mjs';
import { existsSync } from 'node:fs';
import { slotEntries, walkPack } from './lib/pack.mjs';

const args = process.argv.slice(2);
const val = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const dir = args.find((a, i) => !a.startsWith('--') && !['--look', '--pose', '--size'].includes(args[i - 1]));
if (!dir) {
  console.error('usage: kit/make-preview.mjs <repo|pack dir> [--look id] [--pose idle] [--size 600x400]');
  process.exit(2);
}
const given = resolve(dir);
const root = existsSync(resolve(given, 'pack/skin.json')) ? resolve(given, 'pack') : given; // a skin repo, or its pack/
const manifest = JSON.parse(readFileSync(resolve(root, 'skin.json'), 'utf8'));
const look = val('--look', (manifest.looks || [''])[0]);
const stage = (slotEntries(manifest).find(([s]) => s === 'presence') || slotEntries(manifest)[0] || [])[1];
if (!stage) {
  console.error('this skin has no stage to draw (kind plain)');
  process.exit(2);
}
const previewFile = manifest.preview || 'preview.webp';
const pose = val('--pose', 'idle');
const [w, h] = val('--size', '600x400').split('x').map(Number);
const sha256 = 'preview'; // the preview may not exist yet, so the pack has no hash yet: serve under a fixed name
const { handler } = makeHandler({ packDir: root, sha256, kind: manifest.kind, files: new Set(walkPack(root)) });
const server = await listen(handler);
const browser = await loadPlaywright().chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: w + 40, height: h + 40 } });
  await page.goto(`http://127.0.0.1:${server.port}/host.html`);
  await page.waitForFunction('window.kitReady === true');
  const r = await page.evaluate(([k, src, ww, hh]) => window.kit.begin(k, src, ww, hh, { factor: 3 }), [manifest.kind, `/api/skin/${sha256}/${stage}`, w, h]);
  if (!r.ok) throw new Error('stage not ready: ' + r.why);
  await page.evaluate(([p, l]) => window.kit.show(p, { look: l, mouth: 0.5 }), [pose, look]);
  await page.waitForTimeout(manifest.kind === 'live' ? 1500 : 300);
  const png = (await page.locator('#stage').screenshot({ animations: 'disabled' })).toString('base64');
  for (const q of [0.9, 0.8, 0.65, 0.5, 0.35]) {
    const b64 = await page.evaluate(async ([x, qq]) => {
      const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + x)).blob());
      const c = new OffscreenCanvas(bm.width, bm.height);
      c.getContext('2d').drawImage(bm, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/webp', quality: qq });
      const u = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(s);
    }, [png, q]);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length <= 190_000 || q === 0.35) {
      writeFileSync(resolve(root, previewFile), buf);
      console.log(`wrote ${previewFile} (now run kit/ygg-skin pack: the pack id changed): ${w}x${h}, ${buf.length} bytes (quality ${q}, look ${look}, pose ${pose})`);
      break;
    }
  }
} finally {
  await browser.close();
  await server.close();
}
