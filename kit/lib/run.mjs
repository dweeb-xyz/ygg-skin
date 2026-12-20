// Run checks (spec §8.2): the stage framed exactly as §1 in headless Chromium, fed by the feeder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlaywright } from './playwright.mjs';
import { listen, makeHandler } from './server.mjs';
import { packPaths } from './pack.mjs';

export const SIZES = [
  { w: 360, h: 172 },
  { w: 412, h: 260 },
];
/** a pose differs from idle when more than this fraction of the frame's pixels change (beyond the stage's own idle noise) */
export const MIN_DIFF = 0.002;

const row = (name, pass, detail = '') => ({ name, pass, detail });
const pct = (x) => (x * 100).toFixed(2) + '%';

/** opts: { looks: [ids] (subset), fast, factor, speed, onRow(row) } → rows */
export async function runChecks(dir, manifest, sha256, opts = {}) {
  const rows = [];
  const R = (name, pass, detail) => {
    const r = row(name, pass, detail);
    rows.push(r);
    if (opts.onRow) opts.onRow(r);
  };
  const factor = opts.factor || 1;
  const kind = manifest.kind;
  const files = new Set(packPaths(manifest));
  const allLooks = manifest.looks.map((l) => l.id);
  const looks = opts.looks && opts.looks.length ? opts.looks : allLooks;
  const poses = manifest.poses.filter((p) => p !== 'idle');
  const levelsRead = (manifest.channels || []).includes('levels');
  const storySpeed = opts.speed || (opts.fast ? 8 : 1);
  const settle = (kind === 'live' ? 450 : 120) * factor;

  const { handler, log } = makeHandler({ packDir: dir, sha256, kind, files });
  const server = await listen(handler);
  const base = `http://127.0.0.1:${server.port}`;
  const pw = loadPlaywright();
  const browser = await pw.chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 520, height: 330 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();

    // what the stage does: requests, console errors, thrown errors — attributed to the phase they happened in
    let phase = 'load';
    const net = [];
    const cons = [];
    page.on('request', (req) => {
      const u = req.url();
      if (/^(data|blob):/.test(u)) return;
      if (req.frame() === page.mainFrame()) return; // the kit's own host page, feed.js, story.json
      if (req.isNavigationRequest() && u.startsWith(`${base}/api/skin/${sha256}/`)) return; // the stage document itself
      net.push(`${phase}: ${req.method()} ${u.slice(0, 80)}`);
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      cons.push(`${phase}: ${t.slice(0, 160)}`);
      // the sealed frame's CSP refuses a connection before any request exists: that refusal is the attempt
      if (/Content Security Policy directive/.test(t) && /(connect|img|media|font|frame|worker|default)-src/.test(t)) net.push(`${phase}: blocked by CSP — ${t.slice(0, 110)}`);
    });
    page.on('pageerror', (e) => cons.push(`${phase}: uncaught ${String(e.message || e).slice(0, 160)}`));

    await page.goto(`${base}/host.html`);
    await page.waitForFunction('window.kitReady === true', null, { timeout: 15000 });
    const shotOf = async () => (await page.locator('#stage').screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
    const diff = (a, b) => page.evaluate(([x, y]) => window.kit.diff(x, y), [a, b]);
    const wait = (ms) => page.waitForTimeout(ms);
    const srcOf = (slot) => `/api/skin/${sha256}/${manifest.slots[slot]}`;

    const idleShots = {}; // look → shot at the first size
    const slots = Object.keys(manifest.slots);

    for (const look of looks) {
      for (const size of SIZES) {
        const tag = `${look} ${size.w}x${size.h}`;
        phase = `ready ${tag}`;
        const r = await page.evaluate(([k, src, w, h, f]) => window.kit.begin(k, src, w, h, f), [kind, srcOf('presence'), size.w, size.h, factor]);
        const budget = kind === 'live' ? 3000 * factor : 15000 * factor;
        R(`run.ready[${tag}]`, !!r.ok, r.ok ? `${kind === 'live' ? r.ms + ' ms after load (max ' + budget + ')' : 'at load'}` : r.why);
        if (!r.ok) continue;
        phase = `poses ${tag}`;
        await page.evaluate(([l]) => window.kit.show('idle', { look: l }), [look]);
        await wait(settle);
        const idle = await shotOf();
        await wait(Math.max(200, settle / 2));
        const idle2 = await shotOf();
        const noise = await diff(idle, idle2);
        const need = Math.max(MIN_DIFF, noise * 2 + MIN_DIFF);
        if (size === SIZES[0]) idleShots[look] = idle;
        const same = [];
        const seen = [];
        for (const pose of poses) {
          await page.evaluate(([p, l]) => window.kit.show(p, { look: l }), [pose, look]);
          await wait(settle);
          const d = await diff(idle, await shotOf());
          seen.push(`${pose} ${pct(d)}`);
          if (d <= need) same.push(pose);
        }
        R(`run.poses[${tag}]`, same.length === 0, same.length ? `same as idle: ${same.join(', ')} (needs > ${pct(need)} of pixels; idle noise ${pct(noise)})` : seen.join(' · '));
        if (levelsRead) {
          phase = `mouth ${tag}`;
          await page.evaluate(([l]) => window.kit.show('speaking', { look: l, mouth: 0 }), [look]);
          await wait(settle);
          const s0 = await shotOf();
          await page.evaluate(([l]) => window.kit.show('speaking', { look: l, mouth: 1 }), [look]);
          await wait(settle);
          const d = await diff(s0, await shotOf());
          R(`run.mouth[${tag}]`, d > need, `mouth 0 vs 1 differ in ${pct(d)} of pixels (needs > ${pct(need)})`);
        }
      }

      // the feeder story, once per look, in the first frame size, to its end
      const size = SIZES[0];
      const tag = `${look} ${size.w}x${size.h}`;
      phase = `story ${look}`;
      const nNet = net.length;
      const nCons = cons.length;
      const r = await page.evaluate(([k, src, w, h, f]) => window.kit.begin(k, src, w, h, f), [kind, srcOf('presence'), size.w, size.h, factor]);
      let res = { ok: false, errors: ['stage not ready: ' + r.why], steps: 0 };
      if (r.ok) {
        const t0 = Date.now();
        res = await page.evaluate(([l, sp]) => window.kit.play(l, sp), [look, storySpeed]).catch((e) => ({ ok: false, errors: [String(e.message).slice(0, 120)], steps: 0 }));
        res.took = Date.now() - t0;
        await wait(settle);
      }
      R(`run.story[${look}]`, !!res.ok, res.ok ? `${res.steps} steps in ${(res.took / 1000).toFixed(1)} s (speed ×${storySpeed})` : (res.errors || []).slice(0, 2).join('; '));
      const n2 = net.slice(nNet);
      const c2 = cons.slice(nCons);
      R(`run.network[${look}]`, n2.length === 0, n2.length ? `${n2.length} request(s): ${n2.slice(0, 2).join(' | ')}` : '0 requests while the story ran');
      R(`run.console[${look}]`, c2.length === 0, c2.length ? `${c2.length} error(s): ${c2.slice(0, 2).join(' | ')}` : '0 console errors while the story ran');
    }

    // anything outside the story: errors/requests during the ready/pose phases count too
    const early = (a) => a.filter((x) => !x.startsWith('story '));
    if (early(net).length) R('run.network[setup]', false, `${early(net).length} request(s): ${early(net).slice(0, 2).join(' | ')}`);
    if (early(cons).length) R('run.console[setup]', false, `${early(cons).length} error(s): ${early(cons).slice(0, 2).join(' | ')}`);

    // looks render differently from each other
    if (looks.length > 1) {
      const bad = [];
      for (let i = 0; i < looks.length; i++)
        for (let j = i + 1; j < looks.length; j++) {
          const a = idleShots[looks[i]];
          const b = idleShots[looks[j]];
          if (!a || !b) continue;
          const d = await diff(a, b);
          if (d <= MIN_DIFF) bad.push(`${looks[i]}/${looks[j]} (${pct(d)})`);
        }
      R('run.looks', bad.length === 0, bad.length ? `look the same at idle: ${bad.join(', ')}` : `${looks.length} looks differ pairwise`);
    } else if (allLooks.length > 1) {
      R('run.looks', true, `skipped: only look "${looks[0]}" was run`);
    }

    // the home slot, if any: it must at least be ready and clean
    if (manifest.slots.home) {
      phase = 'home slot';
      const nC = cons.length;
      const r = await page.evaluate(([k, src, w, h, f]) => window.kit.begin(k, src, w, h, f), [kind, srcOf('home'), 360, 172, factor]);
      if (r.ok) {
        await page.evaluate(([l]) => window.kit.show('idle', { look: l }), [looks[0]]);
        await wait(settle);
      }
      const c2 = cons.slice(nC);
      R('run.home', !!r.ok && c2.length === 0, r.ok ? (c2.length ? c2.slice(0, 2).join(' | ') : 'ready, clean') : r.why);
    }
  } finally {
    await browser.close().catch(() => {});
    await server.close();
  }
  return rows;
}
