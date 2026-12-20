#!/usr/bin/env node
// (maintainers) regenerates story.json: the 31 s story of spec §8.3, deterministic. `node make-story.mjs`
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
    voice: { ...voiceIdle, ...(o.voice || {}) },
    mood: { emo: null, stance: null, ...(o.mood || {}) },
    counts: { subs: 0, needs: 0, ...(o.counts || {}) },
    caps,
  };
};
const listening = { link: 'ready', mode: 'free', turnOpen: true, tone: 'heard', listening: true };
const speaking = { link: 'ready', mode: 'free', tone: 'speaking', badge: 'speaking', speech: 'playing', speaking: true };

const steps = [
  { at: 0, name: 'idle', snap: snap('idle') },
  { at: 3000, name: 'working', snap: snap('working', { voice: { tone: 'working' } }) },
  { at: 7000, name: 'delegating', snap: snap('delegating', { counts: { subs: 1 } }) },
  { at: 8500, name: 'delegating', snap: snap('delegating', { counts: { subs: 2 } }) },
  { at: 10000, name: 'delegating', snap: snap('delegating', { counts: { subs: 1 } }) },
  { at: 11000, name: 'done', snap: snap('done') },
  { at: 13000, name: 'in', snap: snap('in') },
  { at: 15500, name: 'out', snap: snap('out') },
  { at: 19500, name: 'error', snap: snap('error') },
  { at: 23500, name: 'needs', snap: snap('needs', { counts: { needs: 1 } }) },
  { at: 25000, name: 'needs', snap: snap('needs', { counts: { needs: 1 }, voice: { link: 'connecting', mode: 'free' } }) },
  { at: 26000, name: 'listening', snap: snap('idle', { pose: 'listening', voice: listening }) },
  { at: 28000, name: 'speaking', snap: snap('idle', { pose: 'speaking', voice: speaking, mood: { emo: 'happy' } }) },
  { at: 29500, name: 'speaking', snap: snap('idle', { pose: 'speaking', voice: speaking, mood: { emo: 'proud' } }) },
  { at: 31000, name: 'end', snap: snap('idle', { voice: { link: 'ready', mode: 'free', turnOpen: true } }) },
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

const story = {
  spec: 'ygg-skin/1 §8.3',
  duration_ms: 31000,
  step_ms: STEP,
  note: 'steps = full snapshots (without `look`, which the feeder adds) applied at `at` ms; tracks = levels sampled every step_ms from `from` ms, 0 outside a track',
  steps,
  tracks: {
    mic: { from: 26000, values: track(2000, { gap: 0.3, peak: 0.8 }) },
    mouth: { from: 28000, values: track(3000, { gap: 0.25, peak: 1 }) },
  },
};
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(resolve(here, 'story.json'), JSON.stringify(story) .replace(/\{"at":/g, '\n  {"at":').replace(/"tracks":/, '\n"tracks":').replace(/,"(mic|mouth)":/g, ',\n "$1":') + '\n');
console.log('story.json', story.steps.length, 'steps', story.tracks.mic.values.length, story.tracks.mouth.values.length, 'samples');
