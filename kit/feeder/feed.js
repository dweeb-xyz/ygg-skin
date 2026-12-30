// ygg-skin/1 feeder — plays the 31 s story (story.json, spec §8.3) into a framed stage.
// A plain ES module: no imports, no Node APIs. It runs in the kit's headless Chromium (Node + Playwright) and in any
// browser page (the host's look page, a skin's own preview). The story is passed in; load it with fetch().
//
//   import { feed } from './feed.js';
//   const story = await (await fetch('story.json')).json();
//   const run = feed(iframe, 'drawn' | 'live', story, { speed: 1, look: 'mochi', slot: 'presence', w: 360, h: 172, motion: 'full' });
//   const r = await run.ready;   // { ok, ms, why? }   drawn: at load; live: 'ready' within 3 s of load
//   const d = await run.done;    // { ok, errors: [], steps }    resolves when the story has ended (or stop())
//
// drawn: the frame must be same-origin (sandbox="allow-same-origin") — writes data-* + --v/--m/--subs/--needs on
//        its <html> (§4.1). live: postMessage (§4.2) — hello {slot,w,h,motion}, snap on every change, mood on every
//        change of feeling, levels at least every 40 ms while non-zero, never text; the stage's `perf` is collected.

export const YGG = 'skin/1';
export const POSES = ['idle', 'working', 'delegating', 'done', 'error', 'needs', 'in', 'out', 'speaking', 'listening'];
const READY_MS = 3000; // a live stage says `ready` within this long after `load` (§4.5)

const CAPS = { delegating: true, error: true, fileIn: true, fileOut: true, levels: true, mood: true };

/** a full snapshot (§3.1) for one pose — what the kit shows a stage to compare poses.
 *  pose 'needs' = the needs overlay (§3.2): over opts.over (default 'idle', or 'working'/'done').
 *  pose 'speaking'/'listening' sit on the work state opts.work (default 'idle'); with work 'error' the error stays as
 *  an overlay badge: state.main is 'error', state.pose the voice (§3.2). */
export function snapshotFor(pose, o = {}) {
  return fixPose(snapshotRaw(pose, o));
}
function snapshotRaw(pose, o) {
  const overlay = pose === 'needs';
  const base = overlay ? o.over || 'idle' : pose;
  const speaking = pose === 'speaking';
  const listening = pose === 'listening';
  const work = speaking || listening ? o.work || 'idle' : base; // o.work: the work state under the voice (e.g. 'error' = the badge)
  return {
    v: 1,
    look: o.look || 'default',
    state: { main: work, pose: work, since: 0 },
    needs: overlay,
    kbd: !!o.kbd,
    voice: {
      link: speaking || listening ? 'ready' : 'off',
      mode: speaking || listening ? 'free' : 'text',
      turnOpen: listening,
      holding: false,
      tone: speaking ? 'speaking' : listening ? 'heard' : 'idle',
      badge: speaking ? 'speaking' : '',
      speech: speaking ? 'playing' : 'idle',
      speaking,
      listening,
    },
    mood: { emo: speaking ? o.emo || 'happy' : null, stance: null },
    counts: { subs: pose === 'delegating' ? 2 : 0, needs: overlay ? 1 : 0 },
    caps: CAPS,
  };
}
// the pose field follows the voice: speaking / listening win over the work state
function fixPose(s) {
  if (s.voice.speaking) s.state.pose = 'speaking';
  else if (s.voice.listening) s.state.pose = 'listening';
  return s;
}

/** the `snap` message a live stage gets (§4.2): never text */
export function liveSnap(s) {
  return {
    ygg: YGG,
    kind: 'snap',
    look: s.look,
    state: s.state.main,
    since: s.state.since,
    pose: s.state.pose,
    needs: !!s.needs,
    kbd: !!s.kbd,
    voice: { speaking: !!s.voice.speaking, listening: !!s.voice.listening, link: s.voice.link },
    mood: { emo: s.mood.emo ?? null, stance: s.mood.stance ?? null, ...(s.mood.face ? { face: s.mood.face } : {}) },
    counts: { subs: s.counts.subs, needs: s.counts.needs },
  };
}

/** the `mood` message (§4.2): the feeling and its weights over the seven feelings */
export function liveMood(s, weights) {
  const emo = s.mood.emo ?? null;
  return { ygg: YGG, kind: 'mood', emo, stance: s.mood.stance ?? null, weights: weights || (emo ? { [emo]: 1 } : {}), ...(s.mood.face ? { face: s.mood.face } : {}) };
}

/** the `hello` message (§4.2) */
export const liveHello = (o = {}) => ({ ygg: YGG, kind: 'hello', slot: o.slot || 'presence', w: o.w || 360, h: o.h || 172, motion: o.motion || 'full', ...(o.theme ? { theme: o.theme } : {}) });

const root = (frame) => frame.contentDocument && frame.contentDocument.documentElement;

/** drawn: write the snapshot on the stage's <html> (§4.1). `text` (if given) goes to data-ygg-text elements as textContent */
export function applyDrawn(frame, s, o = {}) {
  const html = root(frame);
  if (!html) throw new Error('frame document not reachable (a drawn frame needs sandbox="allow-same-origin")');
  const set = (k, v) => (v == null || v === '' ? html.removeAttribute(k) : html.setAttribute(k, String(v)));
  const speaking = s.state.pose === 'speaking';
  set('data-slot', o.slot);
  set('data-motion', o.motion);
  set('data-look', s.look);
  set('data-pose', s.state.pose);
  set('data-state', s.state.main);
  set('data-emo', speaking ? s.mood.emo : null);
  set('data-stance', speaking ? s.mood.stance : null);
  set('data-needs', s.needs ? '1' : null);
  set('data-kbd', s.kbd ? '1' : null);
  set('data-link', s.voice.link);
  html.style.setProperty('--subs', String(s.counts.subs));
  html.style.setProperty('--needs', String(s.counts.needs));
  if (s.text) {
    for (const k of ['caption', 'title']) {
      const el = html.querySelector(`[data-ygg-text="${k}"]`);
      if (el && s.text[k] != null) el.textContent = s.text[k];
    }
    const asks = html.querySelector('[data-ygg-text="asks"]');
    if (asks && s.text.asks) asks.textContent = s.text.asks.join('\n');
  }
}

/** §4.1: levels are written quantised to 1/64, on the one element marked data-levels if the stage has one (else on <html>),
 *  and a write whose value did not change is skipped */
export const LEVEL_STEPS = 64;
export const quantiseLevel = (x) => Math.round(Math.min(1, Math.max(0, x)) * LEVEL_STEPS) / LEVEL_STEPS;
/** `shape` (1.1, optional, live only): {open, wide, round, closed} */
export function setLevels(frame, kind, mouth, mic, shape) {
  if (kind === 'drawn') {
    const html = root(frame);
    if (!html) throw new Error('frame document not reachable');
    const st = (html.querySelector('[data-levels]') || html).style;
    for (const [k, v] of [['--v', quantiseLevel(mouth)], ['--m', quantiseLevel(mic)]]) {
      const s = String(v);
      if (st.getPropertyValue(k) !== s) st.setProperty(k, s);
    }
  } else frame.contentWindow.postMessage({ ygg: YGG, kind: 'levels', mouth, mic, ...(shape ? { shape } : {}) }, '*');
}

/** o = { slot, motion } (written on a drawn stage; a live stage got them in `hello`) */
export function applySnap(frame, kind, s, o = {}) {
  if (kind === 'drawn') applyDrawn(frame, s, o);
  else frame.contentWindow.postMessage(liveSnap(s), '*');
}

/** wait until the stage is ready (§4.5). drawn: at `load`, and it must say data-kind="drawn". live: its `ready` message
 *  within READY_MS (× opts.factor) after `load`. Resolves { ok, ms, why? }; ms counts from `load`.
 *  Call it before the frame's src is set; for a frame that has already loaded pass { loaded: true } (a live frame's
 *  document cannot be inspected, so the feeder cannot tell by itself). */
export function waitReady(frame, kind, opts = {}) {
  const budget = READY_MS * (opts.factor || 1);
  return new Promise((resolve) => {
    let t0 = null;
    let timer = null;
    let helloSent = false;
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(hello);
      window.removeEventListener('message', onMsg);
      frame.removeEventListener('load', onLoad);
      resolve(r);
    };
    const onMsg = (e) => {
      const d = e.data;
      // a `ready` also proves the frame has loaded (feed() may be called on a frame that loaded long ago)
      if (kind === 'live' && e.source === frame.contentWindow && d && d.ygg === YGG && d.kind === 'ready') {
        // a stage that says ready on its own, before load: it still gets its hello (slot, size, motion) like from the host
        if (!helloSent) {
          helloSent = true;
          frame.contentWindow.postMessage(liveHello(opts), '*');
        }
        finish({ ok: true, ms: t0 == null ? 0 : Math.round(performance.now() - t0) });
      }
    };
    const onLoad = () => {
      t0 = performance.now();
      if (kind === 'drawn') {
        try {
          const ok = root(frame)?.getAttribute('data-kind') === 'drawn';
          if (ok) {
            root(frame).setAttribute('data-slot', opts.slot || 'presence');
            root(frame).setAttribute('data-motion', opts.motion || 'full');
          }
          finish(ok ? { ok: true, ms: 0 } : { ok: false, ms: 0, why: 'no data-kind="drawn" on <html>' });
        } catch (e) {
          finish({ ok: false, ms: 0, why: 'frame unreachable: ' + e });
        }
        return;
      }
      timer = setTimeout(() => finish({ ok: false, ms: budget, why: `no ready within ${budget} ms of load` }), budget);
      helloSent = true;
      frame.contentWindow.postMessage(liveHello(opts), '*');
    };
    // a live stage may have said ready before we listened: hello again until it answers
    const hello = setInterval(() => {
      if (kind === 'live' && frame.contentWindow) frame.contentWindow.postMessage(liveHello(opts), '*');
    }, 400);
    window.addEventListener('message', onMsg);
    frame.addEventListener('load', onLoad);
    const loaded = (() => {
      try {
        const d = frame.contentDocument;
        // same-origin (drawn): the document is there and not the initial about:blank
        return d ? d.readyState === 'complete' && d.location.href !== 'about:blank' : false;
      } catch {
        return false;
      }
    })();
    if (loaded || opts.loaded) onLoad();
  });
}

const rnd2 = (n) => Math.round(n * 100) / 100;

/** play `story` into `frame`. opts: { speed = 1, look = 'default', factor, onStep(name, at), onError(err) } */
export function feed(frame, kind, story, opts = {}) {
  const speed = opts.speed || 1;
  const look = opts.look || 'default';
  const errors = [];
  let stopped = false;
  let finishDone;
  const done = new Promise((r) => (finishDone = r));
  const guard = (fn) => {
    try {
      fn();
    } catch (e) {
      errors.push(String((e && e.message) || e));
      if (opts.onError) opts.onError(e);
    }
  };

  const ready = waitReady(frame, kind, opts).then((r) => {
    if (!r.ok) {
      finishDone({ ok: false, errors: [r.why], steps: 0 });
      return r;
    }
    play();
    return r;
  });

  function play() {
    const T = story.duration_ms;
    const stepMs = story.step_ms;
    let next = 0;
    let lastSlot = -1; // the last 40 ms slot whose levels were delivered
    let sentZero = true;
    let applied = 0;
    let lastMood = '';
    const o = { slot: opts.slot || 'presence', motion: opts.motion || 'full' };
    const t0 = performance.now();
    // levels at each slot: a track gives its sample inside [from, from + n·step), 0 outside
    const at = (tr, slot) => {
      if (!tr) return 0;
      const i = slot - Math.round(tr.from / stepMs);
      return i >= 0 && i < tr.values.length ? tr.values[i] : 0;
    };
    const tick = () => {
      if (stopped) return finishDone({ ok: errors.length === 0, errors, steps: applied, stopped: true });
      const t = (performance.now() - t0) * speed;
      while (next < story.steps.length && story.steps[next].at <= t) {
        const st = story.steps[next++];
        const snap = JSON.parse(JSON.stringify(st.snap));
        snap.look = look;
        snap.state.since = Math.round(st.at);
        guard(() => applySnap(frame, kind, snap, o));
        if (kind === 'live') {
          // a `mood` message on every change of feeling (§4.2)
          const key = `${snap.mood.emo}|${snap.mood.stance}|${snap.mood.face || ''}`;
          if (key !== lastMood) {
            lastMood = key;
            guard(() => frame.contentWindow.postMessage(liveMood(snap, st.weights), '*'));
          }
        }
        applied++;
        if (opts.onStep) opts.onStep(st.name, st.at);
      }
      // every 40 ms slot that has come due is delivered, in order — a slow or sped-up run skips no sample
      // (live: one `levels` message each, at least every 40 ms while non-zero, one zero after; drawn: the latest value)
      const slotNow = Math.floor(t / stepMs);
      const due = [];
      // `shapes` (1.1) rides the voice's own samples: absent outside them, as from a host that sends none
      for (let k = lastSlot + 1; k <= slotNow && due.length < 200; k++) due.push([rnd2(at(story.tracks.mouth, k)), rnd2(at(story.tracks.mic, k)), at(story.shapes, k) || undefined]);
      if (due.length) {
        lastSlot = Math.min(slotNow, lastSlot + due.length);
        if (kind === 'drawn') guard(() => setLevels(frame, kind, ...due[due.length - 1]));
        else
          for (const [v, m, shape] of due) {
            if (v || m) {
              guard(() => setLevels(frame, kind, v, m, shape));
              sentZero = false;
            } else if (!sentZero) {
              guard(() => setLevels(frame, kind, 0, 0, shape)); // one zero after
              sentZero = true;
            }
          }
      }
      if (t >= T && next >= story.steps.length) return finishDone({ ok: errors.length === 0, errors, steps: applied });
      (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(tick);
    };
    tick();
  }

  return { ready, done, stop: () => (stopped = true) };
}
