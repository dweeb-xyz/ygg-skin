// The kit's tiny local server: the host page (loads feed.js, builds the frame) and the stage files served with
// exactly the headers of contract §1. Ports 4350–4359 only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRAWN_CSP, SEALED_PERMISSIONS, liveCsp } from './csp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FEEDER = resolve(here, '../feeder');
const STORY = resolve(here, '../../contract/story.json');

const HOST_PAGE = `<!doctype html><meta charset=utf-8><title>ygg-skin kit host</title>
<body style="margin:0;background:#7a7a7a"><div id=wrap style="padding:8px"></div>
<script type=module>
import * as F from '/kit/feed.js';
const story = await (await fetch('/kit/story.json')).json();
let frame = null, run = null, perfs = [];
window.addEventListener('message', (e) => {
  const d = e.data;
  if (frame && e.source === frame.contentWindow && d && d.ygg === 'skin/1' && d.kind === 'perf' && typeof d.fps === 'number') perfs.push({ t: Math.round(performance.now()), fps: d.fps });
});
window.kit = {
  ...F, story,
  // build a fresh frame of the given kind and size, start waiting for ready BEFORE the src is set.
  // o = { slot, motion, factor }: what the host tells the stage (hello / data-slot, data-motion)
  begin(kind, src, w, h, o = {}) {
    document.getElementById('wrap').textContent = '';
    frame = document.createElement('iframe');
    frame.id = 'stage';
    frame.setAttribute('sandbox', kind === 'live' ? 'allow-scripts' : 'allow-same-origin');
    frame.style.cssText = 'width:' + w + 'px;height:' + h + 'px;border:0;display:block;pointer-events:none;background:transparent';
    document.getElementById('wrap').appendChild(frame);
    this.kind = kind; this.o = { slot: o.slot || 'presence', motion: o.motion || 'full', w, h }; this.factor = o.factor || 1;
    perfs = [];
    const t0 = performance.now();
    const ready = F.waitReady(frame, kind, { factor: this.factor, ...this.o });
    const bytes = new Promise((res) => setTimeout(() => res({ ok: false, why: 'bytes not loaded in ' + 15000 * this.factor + ' ms' }), 15000 * this.factor));
    frame.src = src;
    this.readyP = Promise.race([ready, bytes]).then((r) => ({ ...r, total: Math.round(performance.now() - t0) }));
    return this.readyP;
  },
  // pose may be 'needs' (the overlay, over o.over); o = { look, mouth, mic, emo, over, kbd, work }
  show(pose, o = {}) {
    const s = F.snapshotFor(pose, { look: o.look, emo: o.emo, over: o.over, kbd: o.kbd, work: o.work });
    F.applySnap(frame, this.kind, s, this.o);
    F.setLevels(frame, this.kind, o.mouth || 0, o.mic || 0);
  },
  // change the motion the host reports (drawn: data-motion; live: a new hello)
  setMotion(motion) {
    this.o.motion = motion;
    if (this.kind === 'drawn') frame.contentDocument.documentElement.setAttribute('data-motion', motion);
    else frame.contentWindow.postMessage(F.liveHello(this.o), '*');
  },
  // CSS transitions/animations running in a drawn stage right now: [{ type, prop, duration }]
  transitions() {
    if (this.kind !== 'drawn') return null;
    return frame.contentDocument.getAnimations().filter((a) => a.constructor.name === 'CSSTransition').map((a) => ({ type: 'transition', prop: a.transitionProperty, duration: Math.round(a.effect.getTiming().duration) }));
  },
  // portrait slot (live): the counts message — numbers per state, never titles
  counts(c) { frame.contentWindow.postMessage(F.liveCounts(c), '*'); },
  perfs() { return perfs.slice(); },
  // the lower half of a screenshot: mean luminance (0..1) and the spread of its 8x5 cell luminances
  async lower(a) {
    const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + a)).blob());
    const c = new OffscreenCanvas(bm.width, bm.height); const g = c.getContext('2d'); g.drawImage(bm, 0, 0);
    const W = bm.width, H = bm.height, y0 = Math.floor(H / 2), d = g.getImageData(0, y0, W, H - y0).data;
    const GX = 8, GY = 5, sum = new Float64Array(GX * GY), cnt = new Float64Array(GX * GY);
    for (let y = 0; y < H - y0; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, k = Math.floor(y * GY / (H - y0)) * GX + Math.floor(x * GX / W); sum[k] += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; cnt[k]++; }
    const cells = Array.from(sum, (v, k) => v / cnt[k]);
    const mean = cells.reduce((p, v) => p + v, 0) / cells.length;
    const sd = Math.sqrt(cells.reduce((p, v) => p + (v - mean) * (v - mean), 0) / cells.length);
    return { mean, sd };
  },
  play(look, speed) {
    run = F.feed(frame, this.kind, story, { speed, look, factor: this.factor, loaded: true, ...this.o });
    return run.ready.then(async (r) => (r.ok ? await run.done : { ok: false, errors: [r.why], steps: 0 }));
  },
  stop() { run && run.stop(); },
  // two measures of how much two screenshots differ (both 0..1):
  //   px   = fraction of pixels whose colour differs by more than 10 in some channel (exact: right for a still stage)
  //   grid = fraction of the 24x14 grid cells whose mean colour differs by more than 6 (coarse: it ignores the small
  //          motion of an animated stage, so a pose still shows over the stage's own idle movement)
  async diff(a, b) {
    const load = async (x) => { const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + x)).blob()); const c = new OffscreenCanvas(bm.width, bm.height); const g = c.getContext('2d'); g.drawImage(bm, 0, 0); return g.getImageData(0, 0, bm.width, bm.height); };
    const A = await load(a), B = await load(b);
    if (A.width !== B.width || A.height !== B.height) return { px: 1, grid: 1 };
    const W = A.width, H = A.height, d = A.data, e = B.data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - e[i]) > 10 || Math.abs(d[i + 1] - e[i + 1]) > 10 || Math.abs(d[i + 2] - e[i + 2]) > 10 || Math.abs(d[i + 3] - e[i + 3]) > 10) n++;
    const GX = 24, GY = 14, sa = new Float64Array(GX * GY * 4), sb = new Float64Array(GX * GY * 4), cnt = new Float64Array(GX * GY);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = Math.floor(y * GY / H) * GX + Math.floor(x * GX / W), i = (y * W + x) * 4; cnt[k]++; for (let c = 0; c < 4; c++) { sa[k * 4 + c] += d[i + c]; sb[k * 4 + c] += e[i + c]; } }
    let cells = 0;
    for (let k = 0; k < GX * GY; k++) for (let c = 0; c < 4; c++) if (Math.abs(sa[k * 4 + c] - sb[k * 4 + c]) / cnt[k] > 6) { cells++; break; }
    return { px: n / (W * H), grid: cells / (GX * GY) };
  },
};
window.kitReady = true;
</script>`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.js': 'text/javascript' };

/** serve one pack: opts { packDir, sha256, kind, files: Set of pack paths } */
export function makeHandler({ packDir, sha256, kind, files }) {
  const log = [];
  const handler = (req, res) => {
    const url = new URL(req.url, 'http://x');
    log.push(url.pathname);
    const send = (code, body, headers = {}) => {
      res.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
      res.end(body);
    };
    if (url.pathname === '/host.html') return send(200, HOST_PAGE, { 'Content-Type': TYPES['.html'] });
    if (url.pathname === '/kit/feed.js') return send(200, readFileSync(join(FEEDER, 'feed.js')), { 'Content-Type': TYPES['.js'] });
    if (url.pathname === '/kit/story.json') return send(200, readFileSync(STORY), { 'Content-Type': TYPES['.json'] });
    const pre = `/api/skin/${sha256}/`;
    if (url.pathname.startsWith(pre)) {
      const p = decodeURIComponent(url.pathname.slice(pre.length));
      if (!files.has(p)) return send(404, 'not a pack file');
      const body = readFileSync(join(packDir, p));
      const ext = p.slice(p.lastIndexOf('.'));
      const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream' };
      if (ext === '.html') {
        headers['Content-Security-Policy'] = kind === 'live' ? liveCsp(body.toString('utf8')) : DRAWN_CSP;
        if (kind === 'live') headers['Permissions-Policy'] = SEALED_PERMISSIONS;
      }
      return send(200, body, headers);
    }
    return send(404, 'no');
  };
  return { handler, log };
}

/** listen on the first free port of 4350–4359 */
export async function listen(handler) {
  for (let port = 4350; port <= 4359; port++) {
    const srv = createServer(handler);
    const ok = await new Promise((r) => {
      srv.once('error', () => r(false));
      srv.listen(port, '127.0.0.1', () => r(true));
    });
    if (ok) return { srv, port, close: () => new Promise((r) => srv.close(r)) };
  }
  throw new Error('no free port in 4350–4359');
}
