# RECIPE — how to make (or change) a skin from this template

This file is for an agent. Contract: `ygg-skin/contract/ygg-skin-1.md` (read §0, §1, §2, §3, §4.1 first). A skin is one git repo; `pack/` is exactly what ships
(every file in it is hashed into `PACK.sha256`, wh## What the template is
A drawn skin, one look (`plain`), two slots: **presence** (a face (SVG) whose colour and marks change per pose, a mouth bar that follows `--v`
while speaking, a ring that follows `--m` while listening, satellites that follow `--subs` while delegating) and **home** (the small round figure of the roots bar,
56 px). It passes `kit/ygg-skin check`. Start by copying this directory into your skin repo.

```
PACK.sha256               written by `kit/ygg-skin pack .` — never by hand
pack/                     exactly what ships
  skin.json               manifest (contract/skin.schema.json): id, kind, slots, looks, themes + default, words, preview, channels, poses
  stage/presence.html     the presence slot: ONE html file, inline <style> + inline SVG, no script (stage/<slot>.html; live: <slot>.live.html)
  stage/home.html         the home slot: the 56 px round figure
  themes/plain.json       a world: id, desc, scheme, tone, ten colours, rule, tick (contract/theme.schema.json) — data, never CSS
  words.json              optional renames of app strings (keys: kit/words-keys.json)
  preview.webp            3:2, ≤ 200 KB — made by `kit/make-preview.mjs`
  RECIPE.md               this file
```

)
preview.webp         3:2, ≤ 200 KB — made by `kit/make-preview.mjs`
```

## The loop
1. Edit `stage/presence.html`. Everything you draw is selected by what the host writes on `<html>`:
   `data-pose` (idle working delegating done error in out speaking listening), `data-state`, `data-look`,
   `data-needs` (`1` while the **needs-you overlay** is on — an overlay over idle/done/working, not a pose),
   `data-emo` + `data-stance` (only while speaking; **absent otherwise — treat absent as calm/sincere**), `data-link`,
   `data-kbd` (keyboard open), `data-slot` (`presence`, `dock`, `home`, `main`),
   `data-motion` (`full`/`reduce`), and the numbers `--v` (mouth 0..1), `--m` (mic 0..1), `--subs`, `--needs`.
   Draw states with selectors: `[data-pose=working] .eyes { … }`, `[data-needs] .mark { … }`.
2. Write the hash file and run the kit: `kit/ygg-skin pack .` then `kit/ygg-skin check . --fast` (add `--slow-host` on a loaded machine).
   One line per check; fix every `FAIL`. `--static` is instant and needs no browser. `check` writes `conformance.json` (commit it).
3. Regenerate the picker image when the look changes: `kit/make-preview.mjs <skin dir> [--look id] [--pose idle]`.
4. Commit `pack/` and `PACK.sha256`, then `kit/ygg-skin release .`: it re-checks everything (full run), refuses uncommitted packs and private paths, and prints the
   registry line (id, repo, commit, pack id, version, kind, interface) — add it to `ygg-skin/registry.json` in a reviewed commit and tag `v<version>`.

## Rules the kit enforces (and why)
- **No script in a drawn stage** — no `<script`, no `on…=`, no `javascript:`; the frame has no scripting at all.
- **Nothing from the network** — every `url()`/`href`/`src` is `data:` or `#id`; no `<link>`, `<iframe>`, `@import`,
  `http:`/`https:` (the W3C `xmlns` namespace string is allowed; it is not fetched). Inline images as `data:`.
- **`<html data-kind="drawn">`** must be there (the host refuses a stage without it).
- **≤ 300 KB** per stage file (decimal). Ready at `load`: no waiting for fonts or images that are not inline.
- **Every pose you list in `skin.json` `poses` must look different from `idle`** (more than 0.2 % of the frame's pixels),
  at both frame sizes 360×172 and 412×260, for every look. A pose you do not list is drawn as its fallback
  (delegating→working, in/out→done, listening/speaking→idle); the mouth still moves with `--v`. Listing `needs` means
  you draw the overlay: it must show over `idle` **and** over `working`.
- **Reduced motion is a cut**: put every transition under `[data-motion="full"]` (the kit sets `data-motion="reduce"`,
  changes the state and fails a stage that still runs a CSS transition). A state change otherwise cross-fades in 250 ms.
- **A held error stays as a badge under the voice**: while `listening`/`speaking` the work state can still be `error` (`data-state="error"`, `data-pose` the voice);
  draw a badge for that — the kit compares the voice pose with and without it (listing `error` and a voice pose in `poses` turns the check on).
- **The home figure (56×56)** must show working and error (when listed) differently from idle: simplify, do not shrink the presence face.
- **Looks differ from each other**; **mouth 0 and 1 differ while speaking** (if you read channel `levels`).
- **Scale to the frame**: the frame is ≈ 360×172…412×260; use `viewBox` + `preserveAspectRatio="xMidYMid meet"`.
- Theme files: `{ id, desc, scheme, tone, tokens }` with the ten colours, `rule` and `tick` — the file name is the id, the id is in `skin.json` `themes`. Words: ≤ 40 characters, keys from `kit/words-keys.json`.
- Register `--v`/`--m` with `@property` (as the template does) when you animate with them.
- Keep moving things behind `@media (prefers-reduced-motion: no-preference)`.

## Adding a look
Add the look id to `looks` and select on `[data-look=<look>]` in the stage
(a look may restyle the same marks or swap them). Add its voice under `voice` if it has its own. The kit then also
checks that the looks render differently from each other.

## Live skins (three.js etc.)
A different kind (`"kind": "live"`): one HTML file per slot, `stage/<slot>.live.html`, with inline script, fed by `postMessage` (§4.2: `hello {slot,w,h,motion}`,
`snap`, `mood {emo,stance,weights}`, `levels`), never text, ≤ 16 MB, `ready` ≤ 3 s after `load`, and `perf {fps}` once a second.
See `kit/fixtures/live-ok/` (a presence stage) and `kit/fixtures/live-main/` (a full-screen main stage, `slots: ["main"]`, `"recede": true`) for the
smallest working stages. No network, no WebRTC. A **main** stage is a portrait page (360×640…412×915): subject in the upper
half, the lower half calm and dark (the kit measures it), ≥ 15 fps. A skin that claims `home` gets its 56 px stage; one that does not gets the app's own badge.
A live skin that also lists `portrait` is loaded a second time (same file) at 64×64 with `hello {slot: "portrait"}`: draw your face for a small circle and react to `counts {working, delegating, done, needs, error}` — numbers only, no `snap`. Listing `lists` makes the app draw the root and session lists from your theme (optional `states` and `accent` tokens).

## A skin with no stage (kind `plain`)
`"kind": "plain"`, `"slots": []`: only themes (`themes/<id>.json`, with `default` naming the one worn first) and `words.json`.
`kit/ygg-skin check` runs the static checks only. See `kit/fixtures/stageless/`.
