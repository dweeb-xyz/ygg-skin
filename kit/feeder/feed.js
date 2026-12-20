// ygg-skin/1 feeder — plays the 31 s story (story.json, spec §8.3) into a framed stage.
// A plain ES module: no imports, no Node APIs. It runs in the kit's headless Chromium (Node + Playwright) and in any
// browser page (the host's look page, a skin's own preview). The story is passed in; load it with fetch().
//
//   import { feed } from './feed.js';
//   const story = await (await fetch('story.json')).json();
//   const run = feed(iframe, 'drawn' | 'live', story, { speed: 1, look: 'mochi' });
//   const r = await run.ready;   // { ok, ms, why? }   drawn: at load; live: 'ready' within 3 s of load
//   const d = await run.done;    // { ok, errors: [], steps }    resolves when the story has ended (or stop())
//
// drawn: the frame must be same-origin (sandbox="allow-same-origin") — writes data-* + --v/--m/--subs/--needs on
//        its <html> (§4.1). live: postMessage (§4.2) — hello, snap on every change, levels per frame, never text.

export const YGG = 'skin/1';
export const POSES = ['idle', 'working', 'delegating', 'done', 'error', 'needs', 'in', 'out', 'speaking', 'listening'];
const READY_MS = 3000; // a live stage says `ready` within this long after `load` (§4.5)

const CAPS = { delegating: true, error: true, fileIn: true, fileOut: true, levels: true, mood: true };

/** a full snapshot (§3.1) for one pose — what the kit shows a stage to compare poses */
export function snapshotFor(pose, o = {}) {
  const speaking = pose === 'speaking';
  const listening = pose === 'listening';
  const work = speaking || listening ? 'idle' : pose;
  return {
    v: 1,
    look: o.look || 'default',
    state: { main: work, pose, since: 0 },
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
    counts: { subs: pose === 'delegating' ? 2 : 0, needs: pose === 'needs' ? 1 : 0 },
    caps: CAPS,
  };
}

/** the `snap` message a live stage gets (§4.2): never text */
export function liveSnap(s) {
  return {
    ygg: YGG,
    kind: 'snap',
    look: s.look,
    state: s.state.main,
    pose: s.state.pose,
    voice: { speaking: !!s.voice.speaking, listening: !!s.voice.listening, link: s.voice.link },
    mood: { emo: s.mood.emo ?? null, stance: s.mood.stance ?? null },
    counts: { subs: s.counts.subs, needs: s.counts.needs },
  };
}

const root = (frame) => frame.contentDocument && frame.contentDocument.documentElement;

/** drawn: write the snapshot on the stage's <html> (§4.1). `text` (if given) goes to data-ygg-text elements as textContent */
export function applyDrawn(frame, s) {
  const html = root(frame);
  if (!html) throw new Error('frame document not reachable (a drawn frame needs sandbox="allow-same-origin")');
  const set = (k, v) => (v == null || v === '' ? html.removeAttribute(k) : html.setAttribute(k, String(v)));
  const speaking = s.state.pose === 'speaking';
  set('data-look', s.look);
  set('data-pose', s.state.pose);
  set('data-state', s.state.main);
  set('data-emo', speaking ? s.mood.emo : null);
  set('data-stance', speaking ? s.mood.stance : null);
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

export function setLevels(frame, kind, mouth, mic) {
  if (kind === 'drawn') {
    const st = root(frame)?.style;
    if (!st) throw new Error('frame document not reachable');
    st.setProperty('--v', String(mouth));
    st.setProperty('--m', String(mic));
  } else frame.contentWindow.postMessage({ ygg: YGG, kind: 'levels', mouth, mic }, '*');
}

export function applySnap(frame, kind, s) {
  if (kind === 'drawn') applyDrawn(frame, s);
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
      if (kind === 'live' && e.source === frame.contentWindow && d && d.ygg === YGG && d.kind === 'ready')
        finish({ ok: true, ms: t0 == null ? 0 : Math.round(performance.now() - t0) });
    };
    const onLoad = () => {
      t0 = performance.now();
      if (kind === 'drawn') {
        try {
          const ok = root(frame)?.getAttribute('data-kind') === 'drawn';
          finish(ok ? { ok: true, ms: 0 } : { ok: false, ms: 0, why: 'no data-kind="drawn" on <html>' });
        } catch (e) {
          finish({ ok: false, ms: 0, why: 'frame unreachable: ' + e });
        }
        return;
      }
      timer = setTimeout(() => finish({ ok: false, ms: budget, why: `no ready within ${budget} ms of load` }), budget);
      frame.contentWindow.postMessage({ ygg: YGG, kind: 'hello' }, '*');
    };
    // a live stage may have said ready before we listened: hello again until it answers
    const hello = setInterval(() => {
      if (kind === 'live' && frame.contentWindow) frame.contentWindow.postMessage({ ygg: YGG, kind: 'hello' }, '*');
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
    let lastV = -1;
    let lastM = -1;
    let sentZero = true;
    let applied = 0;
    const t0 = performance.now();
    const sample = (tr, t) => {
      if (!tr) return 0;
      const i = Math.floor((t - tr.from) / stepMs);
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
        guard(() => applySnap(frame, kind, snap));
        applied++;
        if (opts.onStep) opts.onStep(st.name, st.at);
      }
      const v = rnd2(sample(story.tracks.mouth, t));
      const m = rnd2(sample(story.tracks.mic, t));
      if (v !== lastV || m !== lastM) {
        if (kind === 'drawn') guard(() => setLevels(frame, kind, v, m));
        else if (v || m) {
          guard(() => setLevels(frame, kind, v, m));
          sentZero = false;
        } else if (!sentZero) {
          guard(() => setLevels(frame, kind, 0, 0)); // one zero after
          sentZero = true;
        }
        lastV = v;
        lastM = m;
      }
      if (t >= T && next >= story.steps.length) return finishDone({ ok: errors.length === 0, errors, steps: applied });
      (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(tick);
    };
    tick();
  }

  return { ready, done, stop: () => (stopped = true) };
}
