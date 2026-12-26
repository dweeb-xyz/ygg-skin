#!/usr/bin/env node
// (maintainers) regenerates contract/story.json: the 31 s story of contract §8.3, deterministic. `node make-story.mjs`
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const STEP = 40; // ms between level samples
const caps = { delegating: true, error: true, fileIn: true, fileOut: true, levels: true, mood: true };
const voiceIdle = { link: 'off', mode: 'text', turnOpen: false, holding: false, tone: 'idle', badge: '', speech: 'idle', speaking: false, listening: false };

const snap = (main, o = {}) => {
  const pose = o.pose || main;
  return {
    v: 1,
    state: { main, pose, since: 0 },
    needs: !!o.needs, // the overlay (spec §3.2): on over idle/done/working only
    kbd: false,
    voice: { ...voiceIdle, ...(o.voice || {}) },
    mood: { emo: null, stance: null, ...(o.mood || {}) },
    counts: { subs: 0, needs: 0, ...(o.counts || {}) },
    caps,
  };
};
const listening = { link: 'ready', mode: 'free', turnOpen: true, tone: 'heard', listening: true };
const speaking = { link: 'ready', mode: 'free', tone: 'speaking', badge: 'speaking', speech: 'playing', speaking: true };
const one = { needs: 1 }; // one card waiting
const spk = (main, emo, stance = null, weights, face) => ({ snap: snap(main, { pose: 'speaking', voice: speaking, mood: { emo, stance, ...(face ? { face } : {}) } }), weights });
// the four moments of one reply (wireframes M2): calm · sincere → curious · sincere → proud · sincere → calm · sarcastic

// the timeline of spec §8.3, following the state rule §3.2
const steps = [
  { at: 0, name: 'idle', snap: snap('idle') },
  { at: 3000, name: 'working', snap: snap('working', { voice: { tone: 'working' } }) },
  { at: 5000, name: 'working+needs', snap: snap('working', { needs: true, counts: one, voice: { tone: 'working' } }) },
  { at: 7000, name: 'delegating', snap: snap('delegating', { counts: { subs: 1, ...one } }) }, // needs waits
  { at: 8500, name: 'delegating', snap: snap('delegating', { counts: { subs: 2, ...one } }) },
  { at: 10000, name: 'delegating', snap: snap('delegating', { counts: { subs: 1, ...one } }) },
  { at: 11000, name: 'done+needs', snap: snap('done', { needs: true, counts: one }) },
  { at: 14200, name: 'idle+needs', snap: snap('idle', { needs: true, counts: one }) },
  { at: 15000, name: 'in', snap: snap('in', { counts: one }) },
  { at: 17500, name: 'out', snap: snap('out', { counts: one }) },
  { at: 21500, name: 'error', snap: snap('error', { counts: one }) }, // held until the next run starts
  // voice on during the held error: the voice takes the stage (pose listening), the error stays as an overlay badge (state.main)
  { at: 22500, name: 'error+listening', snap: snap('error', { pose: 'listening', counts: one, voice: listening }) },
  { at: 23500, name: 'error', snap: snap('error', { counts: one }) },
  { at: 24500, name: 'working+needs', snap: snap('working', { needs: true, counts: one, voice: { tone: 'working' } }) },
  { at: 26000, name: 'listening', snap: snap('done', { pose: 'listening', voice: listening }) }, // the card was answered
  { at: 28000, name: 'speaking', ...spk('done', 'calm', null, { calm: 0.9, curious: 0.1 }, 'calm') },
  { at: 28800, name: 'speaking', ...spk('done', 'curious', null, { curious: 0.8, calm: 0.2 }, 'surprised') },
  { at: 29200, name: 'speaking', ...spk('idle', 'curious', null, { curious: 0.8, calm: 0.2 }, 'surprised') }, // the done hold (3.2 s) ends
  { at: 29600, name: 'speaking', ...spk('idle', 'proud', null, { proud: 0.7, happy: 0.3 }, 'smug') },
  { at: 30300, name: 'speaking', ...spk('idle', 'calm', 'sarcastic', { calm: 0.6, frustrated: 0.4 }, 'sad') },
  { at: 31000, name: 'end', snap: snap('idle') },
];

// level tracks: a seeded, smoothed envelope (words with gaps); 0..1, two decimals
let seed = 20261220;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function track(ms, { gap, peak }) {
  const n = Math.round(ms / STEP);
  const out = [];
  let level = 0;
  let target = 0;
  let hold = 0;
  for (let i = 0; i < n; i++) {
    if (hold-- <= 0) {
      const quiet = rnd() < gap;
      target = quiet ? 0 : peak * (0.35 + 0.65 * rnd());
      hold = quiet ? 3 + Math.floor(rnd() * 5) : 2 + Math.floor(rnd() * 5);
    }
    level += (target - level) * 0.55;
    out.push(Math.round(Math.max(0, Math.min(1, level)) * 100) / 100);
  }
  out[0] = Math.max(out[0], 0.2); // each track opens with sound: a frozen mouth at the first sample is a bug
  return out;
}

// the voice's mouth shape (1.1), one per mouth sample: four moments in turn (a, ee, oo, m), and closed in the gaps. Made from the
// mouth track, so the seeded levels stay as they were
const SHAPES = [
  { open: 0.9, wide: 0.2, round: 0.1, closed: 0 },
  { open: 0.3, wide: 0.9, round: 0, closed: 0 },
  { open: 0.3, wide: 0, round: 0.9, closed: 0 },
  { open: 0, wide: 0.1, round: 0.1, closed: 0.9 },
];
const shapesOf = (levels) => levels.map((v, i) => (v ? SHAPES[Math.floor(i / 5) % SHAPES.length] : { open: 0, wide: 0, round: 0, closed: 1 }));
const mic = track(2000, { gap: 0.3, peak: 0.8 });
const mouth = track(3000, { gap: 0.25, peak: 1 });

const story = {
  spec: 'ygg-skin/1 §8.3',
  duration_ms: 31000,
  step_ms: STEP,
  note: 'steps = full snapshots (without `look`, which the feeder adds) applied at `at` ms (a `weights` on a step rides the `mood` message); tracks = levels sampled every step_ms from `from` ms, 0 outside a track; shapes (1.1) = the voice\'s mouth shape at the mouth track\'s samples, absent outside them. State rule: contract §3.2.',
  steps,
  tracks: {
    mic: { from: 26000, values: mic },
    mouth: { from: 28000, values: mouth },
  },
  shapes: { from: 28000, values: shapesOf(mouth) },
};
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(resolve(here, '../../contract/story.json'), JSON.stringify(story) .replace(/\{"at":/g, '\n  {"at":').replace(/"tracks":/, '\n"tracks":').replace(/"shapes":/, '\n"shapes":').replace(/,"(mic|mouth)":/g, ',\n "$1":') + '\n');
console.log('story.json', story.steps.length, 'steps', story.tracks.mic.values.length, story.tracks.mouth.values.length, 'samples');
