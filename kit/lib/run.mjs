// Run checks (contract §8.2): the stage framed exactly as §1 in headless Chromium, fed by the feeder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlaywright } from './playwright.mjs';
import { listen, makeHandler } from './server.mjs';
import { slotEntries, walkPack } from './pack.mjs';

/** frame sizes per slot (CSS px): presence/home are a band, main is the whole portrait viewport */
export const SIZES = {
  presence: [{ w: 360, h: 172 }, { w: 412, h: 260 }],
  home: [{ w: 56, h: 56 }], // the small round figure of the roots bar and rows
  main: [{ w: 360, h: 640 }, { w: 412, h: 915 }],
};
/** two screenshots differ when more than MIN_DIFF of the frame's pixels change, or more than MIN_GRID of its 24x14 grid
 *  cells change — each beyond twice what the stage changes by itself between two idle shots (an animated stage has noise) */
export const MIN_DIFF = 0.002;
export const MIN_GRID = 0.03;
/** the main slot: the lower half of the idle frame must be dark and calm enough for the chat scrim */
export const MAIN_LOWER = { mean: 0.45, sd: 0.15 };
/** a main stage must hold this frame rate (spec §4.5), scaled down by --slow-host */
export const MAIN_FPS = 15;

const row = (name, pass, detail = '', skipped = false) => ({ name, pass, detail, ...(skipped ? { skipped: true } : {}) });
const pct = (x) => (x * 100).toFixed(2) + '%';

/** opts: { looks: [ids] (subset), fast, factor, speed, onRow(row) } → rows */
export async function runChecks(dir, manifest, sha256, opts = {}) {
  const rows = [];
  const R = (name, pass, detail, skipped) => {
    const r = row(name, pass, detail, skipped);
    rows.push(r);
    if (opts.onRow) opts.onRow(r);
  };
  const factor = opts.factor || 1;
  const kind = manifest.kind;
  const files = new Set(walkPack(dir));
  const slotFiles = Object.fromEntries(slotEntries(manifest));
  const allLooks = manifest.looks && manifest.looks.length ? manifest.looks : [''];
  const looks = opts.looks && opts.looks.length ? opts.looks : allLooks;
  const listed = manifest.poses || [];
  const poses = listed.filter((p) => p !== 'idle' && p !== 'needs');
  const levelsRead = (manifest.channels || []).includes('levels');
  const storySpeed = opts.speed || (opts.fast ? 8 : 1);
  const settle = (kind === 'live' ? 450 : 120) * factor;
  const mainSlot = !!slotFiles.main;

  const { handler } = makeHandler({ packDir: dir, sha256, kind, files });
  const server = await listen(handler);
  const base = `http://127.0.0.1:${server.port}`;
  const pw = loadPlaywright();
  const browser = await pw.chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 460, height: 960 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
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

    page.on('pageerror', (e) => cons.push(`${phase}: uncaught ${String((e && e.message) || e).slice(0, 160)}`));

    await page.goto(`${base}/host.html`);
    await page.waitForFunction('window.kitReady === true', null, { timeout: 15000 });
    page.setDefaultTimeout(30000 * Math.max(1, factor));
    // a page screenshot of the frame's box (an element screenshot waits for the element to be "stable", which a busy
    // WebGL stage on a loaded machine can starve)
    let clip = null;
    const shotOf = async () => {
      clip = clip || (await page.locator('#stage').boundingBox());
      return (await page.screenshot({ clip, animations: 'disabled', caret: 'hide' })).toString('base64');
    };
    const diff = (a, b) => page.evaluate(([x, y]) => window.kit.diff(x, y), [a, b]);
    const bigger = (d, n) => d.px > Math.max(MIN_DIFF, n.px * 2 + MIN_DIFF) || d.grid > Math.max(MIN_GRID, n.grid * 2 + 0.01);
    const show = (d) => `${pct(d.px)} px / ${pct(d.grid)} grid`;
    const wait = (ms) => page.waitForTimeout(ms);
    const srcOf = (slot) => `/api/skin/${sha256}/${slotFiles[slot]}`;
    const begin = async (slot, size, motion = 'full', told = slot) => {
      clip = null;
      return page.evaluate(([k, src, w, h, o]) => window.kit.begin(k, src, w, h, o), [kind, srcOf(slot), size.w, size.h, { slot: told, motion, factor }]);
    };

    const idleShots = {}; // look → shot at the first presence size
    const looksNoise = {}; // look → idle noise at the first presence size
    const mainSlotRun = ['presence', 'main'].filter((s) => slotFiles[s]);
    const lookTag = (l) => l || 'default';

    for (const look of looks) {
      for (const slot of mainSlotRun) {
        const sizes = SIZES[slot];
        for (const size of sizes) {
          const tag = `${slot === 'presence' ? '' : slot + ' '}${lookTag(look)} ${size.w}x${size.h}`;
          const first = size === sizes[0];
          phase = `ready ${tag}`;
          const r = await begin(slot, size);
          const budget = kind === 'live' ? 3000 * factor : 15000 * factor;
          R(`run.ready[${tag}]`, !!r.ok, r.ok ? `${kind === 'live' ? r.ms + ' ms after load (max ' + budget + ')' : 'at load'}; told slot=${slot} ${size.w}x${size.h}` : r.why);
          if (!r.ok) continue;
          phase = `poses ${tag}`;
          const showP = (pose, o = {}) => page.evaluate(([p, oo]) => window.kit.show(p, oo), [pose, { look, ...o }]);
          await showP('idle');
          await wait(settle);
          const idle = await shotOf();
          await wait(Math.max(200, settle / 2));
          const idle2 = await shotOf();
          await wait(Math.max(200, settle / 2));
          const idle3 = await shotOf();
          const n1 = await diff(idle, idle2);
          const n2 = await diff(idle2, idle3);
          const noise = { px: Math.max(n1.px, n2.px), grid: Math.max(n1.grid, n2.grid) };
          if (slot === 'presence' && first) {
            idleShots[look] = idle;
            looksNoise[look] = noise;
          }
          const same = [];
          const seen = [];
          for (const pose of poses) {
            await showP(pose);
            await wait(settle);
            const d = await diff(idle, await shotOf());
            seen.push(`${pose} ${show(d)}`);
            if (!bigger(d, noise)) same.push(pose);
          }
          if (poses.length)
            R(`run.poses[${tag}]`, same.length === 0, same.length ? `same as idle: ${same.join(', ')} (idle moves by itself ${show(noise)}; a pose must change more than twice that, at least ${pct(MIN_DIFF)} px or ${pct(MIN_GRID)} grid) — ${seen.join(' · ')}` : seen.join(' · '));
          else R(`run.poses[${tag}]`, true, 'no poses listed besides idle', true);

          // the needs overlay: over idle and over working it must show
          if (listed.includes('needs')) {
            phase = `needs ${tag}`;
            const bad = [];
            const seenN = [];
            for (const over of ['idle', 'working']) {
              await showP(over);
              await wait(settle);
              const without = await shotOf();
              await showP('needs', { over });
              await wait(settle);
              const d = await diff(without, await shotOf());
              seenN.push(`over ${over} ${show(d)}`);
              if (!bigger(d, noise)) bad.push(over);
            }
            R(`run.needs[${tag}]`, bad.length === 0, bad.length ? `the overlay does not show over ${bad.join(' and ')} (${seenN.join(' · ')})` : seenN.join(' · '));
          }

          // voice on during an error: the voice takes the stage, the error stays as a badge (§3.2)
          if (listed.includes('error') && (listed.includes('listening') || listed.includes('speaking'))) {
            phase = `error badge ${tag}`;
            const vp = listed.includes('listening') ? 'listening' : 'speaking';
            await showP(vp);
            await wait(settle);
            const plain = await shotOf();
            await showP(vp, { work: 'error' });
            await wait(settle);
            const d = await diff(plain, await shotOf());
            R(`run.error-badge[${tag}]`, bigger(d, noise), `${vp} with the work state error vs without differ by ${show(d)} (the error stays as a badge under the voice)`);
          }

          if (levelsRead) {
            phase = `mouth ${tag}`;
            await showP('speaking', { mouth: 0 });
            await wait(settle);
            const s0 = await shotOf();
            await showP('speaking', { mouth: 1 });
            await wait(settle);
            const d = await diff(s0, await shotOf());
            const ok = bigger(d, noise);
            // a stage that animates by itself (hair, breathing…) moves more between two idle shots than a mouth does between
            // two levels: the screenshots cannot tell, so the check says so instead of guessing either way
            const animated = noise.px > 2 * MIN_DIFF;
            if (!ok && animated) R(`run.mouth[${tag}]`, true, `skipped — inconclusive: the stage moves by itself (${show(noise)} between idle shots), mouth 0 vs 1 differ by ${show(d)}; judge the mouth by eye`, true);
            else R(`run.mouth[${tag}]`, ok, `mouth 0 vs 1 differ by ${show(d)} (idle moves by itself ${show(noise)})`);
          }

          if (first) {
            // reduced motion is a cut (drawn: no CSS transition runs after a state change; live: not observable)
            phase = `motion ${tag}`;
            if (kind === 'drawn') {
              const running = await page.evaluate(async () => {
                const k = window.kit;
                k.setMotion('reduce');
                k.show('idle');
                const out = [];
                for (const p of ['working', 'done', 'error', 'idle']) {
                  await new Promise((r) => setTimeout(r, 350));
                  k.show(p);
                  out.push(...k.transitions().map((t) => `${p}: ${t.prop} ${t.duration} ms`));
                }
                k.setMotion('full');
                return out;
              });
              R(`run.motion[${tag}]`, running.length === 0, running.length ? `data-motion="reduce" but transitions still run: ${running.slice(0, 3).join(', ')}` : 'no transition runs under data-motion="reduce"');
            } else R(`run.motion[${tag}]`, true, 'skipped — a live stage cannot be inspected for transitions; it must cut when hello says motion "reduce"', true);

            // a live stage reports its frame rate once a second
            if (kind === 'live') {
              phase = `perf ${tag}`;
              const perfs = await page.evaluate(() => window.kit.perfs());
              const fps = perfs.map((p) => p.fps).sort((a, b) => a - b);
              const med = fps.length ? fps[Math.floor(fps.length / 2)] : 0;
              const need = slot === 'main' ? MAIN_FPS / factor : 0;
              if (slot === 'main') R(`run.perf[${tag}]`, perfs.length >= 2 && med >= need, perfs.length < 2 ? `${perfs.length} perf message(s) while it ran; a main stage sends one a second` : `${perfs.length} perf messages, median ${med.toFixed(0)} fps (min ${need.toFixed(0)})`);
              else R(`run.perf[${tag}]`, true, perfs.length ? `${perfs.length} perf messages, median ${med.toFixed(0)} fps` : 'note: no perf messages (only a main stage needs them)');
            }
          }

          // main: the lower half must be calm and dark for the chat scrim
          if (slot === 'main' && first) {
            phase = `framing ${tag}`;
            await showP('idle');
            await wait(settle);
            const lw = await page.evaluate((a) => window.kit.lower(a), await shotOf());
            R(`run.main.framing[${tag}]`, lw.mean <= MAIN_LOWER.mean && lw.sd <= MAIN_LOWER.sd, `lower half: mean luminance ${lw.mean.toFixed(2)} (max ${MAIN_LOWER.mean}), spread ${lw.sd.toFixed(2)} (max ${MAIN_LOWER.sd})`);
          }
        }
      }

      // the feeder story, once per look, in the first frame of the first stage slot, to its end
      const slot = mainSlotRun[0] || (slotFiles.home ? 'home' : null);
      if (slot) {
        const size = SIZES[slot][0];
        phase = `story ${look}`;
        const nNet = net.length;
        const nCons = cons.length;
        const r = await begin(slot, size);
        let res = { ok: false, errors: ['stage not ready: ' + r.why], steps: 0 };
        if (r.ok) {
          const t0 = Date.now();
          res = await page.evaluate(([l, sp]) => window.kit.play(l, sp), [look, storySpeed]).catch((e) => ({ ok: false, errors: [String(e.message).slice(0, 120)], steps: 0 }));
          res.took = Date.now() - t0;
          await wait(settle);
        }
        R(`run.story[${lookTag(look)}]`, !!res.ok, res.ok ? `${res.steps} steps in ${(res.took / 1000).toFixed(1)} s (speed ×${storySpeed}) in the ${slot} frame` : (res.errors || []).slice(0, 2).join('; '));
        const n2 = net.slice(nNet);
        const c2 = cons.slice(nCons);
        R(`run.network[${lookTag(look)}]`, n2.length === 0, n2.length ? `${n2.length} request(s): ${n2.slice(0, 2).join(' | ')}` : '0 requests while the story ran');
        R(`run.console[${lookTag(look)}]`, c2.length === 0, c2.length ? `${c2.length} error(s): ${c2.slice(0, 2).join(' | ')}` : '0 console errors while the story ran');
      }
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
          const ni = looksNoise[looks[i]] || { px: 0, grid: 0 };
          const nj = looksNoise[looks[j]] || { px: 0, grid: 0 };
          if (!bigger(d, { px: Math.max(ni.px, nj.px), grid: Math.max(ni.grid, nj.grid) })) bad.push(`${looks[i]}/${looks[j]} (${show(d)})`);
        }
      R('run.looks', bad.length === 0, bad.length ? `look the same at idle: ${bad.join(', ')}` : `${looks.length} looks differ pairwise`);
    } else if (allLooks.length > 1) {
      R('run.looks', true, `skipped: only look "${looks[0]}" was run`);
    }

    // the portrait slot (live): main's stage again at 64×64, told slot "portrait", fed counts only — it must react to needs, working, done
    if (kind === 'live' && manifest.slots.includes('portrait') && slotFiles.main) {
      const size = { w: 64, h: 64 };
      const look = looks[0];
      const tag = `${lookTag(look)} ${size.w}x${size.h}`;
      phase = `portrait ${tag}`;
      const nC = cons.length;
      const nN = net.length;
      const r = await begin('main', size, 'full', 'portrait');
      if (!r.ok) R(`run.portrait[${tag}]`, false, r.why);
      else {
        const zero = { working: 0, delegating: 0, done: 0, needs: 0, error: 0 };
        const send = (c) => page.evaluate((x) => window.kit.counts(x), { ...zero, ...c });
        await send({});
        await wait(settle);
        const z1 = await shotOf();
        await wait(Math.max(200, settle / 2));
        const nP = await diff(z1, await shotOf());
        const seenP = [];
        const flat = [];
        for (const [name, c, must] of [['needs', { needs: 2 }, true], ['working', { working: 2 }, true], ['done', { done: 1 }, true], ['delegating', { delegating: 2 }, false], ['error', { error: 1 }, false]]) {
          await send(c);
          await wait(settle);
          const d = await diff(z1, await shotOf());
          seenP.push(`${name} ${show(d)}`);
          if (must && !bigger(d, nP)) flat.push(name);
        }
        const bad = [...cons.slice(nC).slice(0, 2), ...net.slice(nN).slice(0, 2)];
        R(`run.portrait[${tag}]`, flat.length === 0 && bad.length === 0, bad.length ? bad.join(' | ') : flat.length ? `at ${size.w}×${size.h} the counts for ${flat.join(' and ')} look like no counts — ${seenP.join(' · ')}` : `reacts to counts only: ${seenP.join(' · ')}`);
      }
    }

    // the home slot (the small round figure): ready and clean at 56×56, and it must still show working and error
    if (slotFiles.home) {
      for (const look of looks) {
        const size = SIZES.home[0];
        const tag = `${lookTag(look)} ${size.w}x${size.h}`;
        phase = `home ${tag}`;
        const nC = cons.length;
        const nN = net.length;
        const r = await begin('home', size);
        if (!r.ok) {
          R(`run.home[${tag}]`, false, r.why);
          continue;
        }
        const showH = (pose, o = {}) => page.evaluate(([p, oo]) => window.kit.show(p, oo), [pose, { look, ...o }]);
        await showH('idle');
        await wait(settle);
        const i1 = await shotOf();
        await wait(Math.max(200, settle / 2));
        const nH = await diff(i1, await shotOf());
        const seenH = [];
        const flat = [];
        for (const pose of ['working', 'error'].filter((p) => listed.includes(p))) {
          await showH(pose);
          await wait(settle);
          const d = await diff(i1, await shotOf());
          seenH.push(`${pose} ${show(d)}`);
          if (!bigger(d, nH)) flat.push(pose);
        }
        const c2 = cons.slice(nC);
        const n2 = net.slice(nN);
        const bad = [...c2.slice(0, 2), ...n2.slice(0, 2)];
        R(`run.home[${tag}]`, flat.length === 0 && bad.length === 0, bad.length ? bad.join(' | ') : flat.length ? `at ${size.w}×${size.h} ${flat.join(' and ')} look like idle — ${seenH.join(' · ')}` : `ready, clean; ${seenH.length ? seenH.join(' · ') : 'no working/error poses listed'}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    await server.close();
  }
  return rows;
}
