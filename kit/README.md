# ygg-skin kit

Tools for making and checking a skin repo (contract: `../contract/ygg-skin-1.md`). No dependencies except Playwright
for the run checks; nothing is vendored or committed (`node_modules` is not part of this repo).

```
kit/ygg-skin pack <repo>                                         write <repo>/PACK.sha256 from <repo>/pack/, print the pack id
kit/ygg-skin check <repo|pack dir> [--look x] [--fast] [--slow-host[=N]] [--static] [--no-write] [--json]
kit/ygg-skin release <repo> [--slow-host[=N]]                    the gate before a registry line
kit/ygg-skin hash <pack dir> [--text]                            the pack id (or the PACK.sha256 text) of a directory
kit/check …                                                      the same as `kit/ygg-skin check …`
kit/selftest [--jobs N] [--only name] [--slow-host[=N]]
kit/make-preview.mjs <pack dir> [--look id] [--pose idle] [--size 600x400]
kit/pack-hash.mjs --vectors      python3 kit/pack_hash.py --vectors
```

## Playwright
`check` (run checks), `release`, `selftest` and `make-preview` need Playwright + Chromium. Point the kit at an install:

```sh
export YGG_SKIN_PLAYWRIGHT=/path/to/node_modules/playwright     # the package dir, or a node_modules dir that holds it
```
Without it the kit tries a normal resolve from the kit directory and from the current directory
(`npm i playwright && npx playwright install chromium` in any parent dir works). `--static` needs no browser.
The kit launches Chromium with software GL flags (`--use-angle=swiftshader`), so a live (WebGL) stage runs on a machine
with no GPU — slowly; on a loaded machine pass `--slow-host`.

## `kit/ygg-skin pack` and the pack id
`pack/` is exactly what ships; every regular file of it counts (a symlink is refused). `PACK.sha256` is `sha256sum` style —
`<hex>␣␣<path>` per file, sorted bytewise, LF, trailing LF — and **its sha256 is the pack id**. `check` fails (`pack.sha256`) when the file
is missing or stale. Check by hand: `(cd pack && find . -type f | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum) | sha256sum`.
`fixtures/hash-vectors.json`: 5 packs (binary bytes, nested paths, `-` before `/`, uppercase before lowercase, a space, non-ASCII
paths ordered by UTF-8 bytes, an empty file, CRLF not normalised) each with its input files, the exact `PACK.sha256` text and the id, plus 6
packs every implementation must refuse (no skin.json, `..`, newline, backslash, absolute and empty path parts). A host implementation
(Rust, TS) checks all of them.

## `kit/ygg-skin check`
Static checks (§8.1) then run checks (§8.2); one line per check, `ok`/`FAIL`, a final `PASS`/`FAIL` line; exit 0 only when all
pass. Given a skin *repo* (it has `pack/skin.json`) it also checks `PACK.sha256` and writes `<repo>/conformance.json` (§8.4: `interface`, `kit`,
`sha256` = the pack id, `at`, `pass`, `checks[]`); given a bare *pack dir* it checks and writes nothing.

| flag | |
|---|---|
| `--look x` | run only that look (conformance says `partial`, `pass:false`; the looks-differ check is skipped) |
| `--fast` | play the story ×8 (≈ 4 s) instead of real time (31 s); every other check is the same; recorded as `fast:true` |
| `--slow-host[=N]` | multiply the time budgets (ready 3 s / bytes 15 s) and the render waits by N (default 3) on a loaded machine; recorded |
| `--static` | static checks only |
| `--no-write` / `--json` | do not write conformance.json / print the conformance document instead of lines |

Check names (the part before `[`): `manifest.json|schema|interface|consistent` (`ui` is validated by the schema: plain | soft | edge), `manifest.flow` (a **warning**, shown as `warn`, never a failure: `flow` is retired and ignored), `pack.files|sha256`, `budget.pack|stage`, `files.exist`,
`drawn.no-script|no-handlers|levels-marker|no-javascript-url|no-external|no-http|data-kind`, `live.single-file|no-http|no-webrtc`,
`preview.size|format`, `themes`, `themes.unlisted`, `words`, `channels.text`,
`run.stage` (a skin with no stage), `run.ready|poses|needs|error-badge|mouth|motion|perf|main.framing|story|network|console|looks|home`.
A check may be `skip` (passes, `skipped:true`): `run.mouth` on a stage that moves by itself, `run.motion` on a live stage.

## `kit/ygg-skin release`
`check` (a full, not partial and not `--fast` run) plus: `release.committed` (`pack/` and `PACK.sha256` have no uncommitted changes) and
`release.private` (no home-directory path, tailnet host, private key or token in a text file of `pack/`). When all pass it prints the registry
line for `HEAD` (`id repo commit sha256 version kind interface`) and the tag to cut. It does not commit, tag or push.

How the run checks work: a local server on the first free port of 4350–4359 serves a host page and the stage under
`/api/skin/<pack id>/<path>` with exactly the §1 headers (drawn CSP; live: the sealed CSP with the sha256 of every inline
`<script>` body, computed like the app's `lib/live-artifact.ts` `sealedCsp`, plus its Permissions-Policy). The host page builds
`<iframe sandbox="allow-same-origin">` (drawn) or `sandbox="allow-scripts"` (live) and feeds it with
`feeder/feed.js` (per slot: presence 360×172 + 412×260, main 360×640 + 412×915, home 56×56; the frame is told its
`slot`, size and `motion` like the host does). Poses are compared on screenshots of the frame (CSS animations/transitions finished or cancelled) with two
measures: `px` = share of pixels whose colour changes by more than 10, `grid` = share of the 24×14 grid cells whose mean
colour changes by more than 6. A pose "differs from idle" when it changes more than 0.2 % of the pixels or more than 3 % of the
cells, **and** more than twice what the stage changes by itself between idle shots (it takes three; an animated stage — hair,
breathing, WebGL — has noise; a still drawn stage has none). The coarse grid is what lets a pose show over an animated
stage's own movement. Levels are 0 for the pose comparisons (a pose must be distinct by itself). `run.mouth` (speaking,
mouth 0 vs 1) uses the same test; on a stage that moves by itself more than a mouth does, the screenshots cannot decide, so
the check is reported as `skip` (pass, `skipped:true` in conformance.json) — look at the mouth. `run.error-badge` shows a voice pose with and
without a held error (`state.main` `error`). The network
count is every request from the stage frame except its own document, plus every Content-Security-Policy refusal of a
connection/image/font/media (a sealed frame refuses before a request exists); the console count is `console.error` +
uncaught errors.

Static rules worth knowing: "references" are `href`/`src`/`xlink:href`/… attributes and CSS `url()`; the only targets a drawn
stage may use are `data:` and `#id` (live: also `blob:`). The W3C namespace strings in `xmlns="http://www.w3.org/2000/svg"` are
not references and are allowed. Budgets are decimal: 300 000 B drawn stages, 16 000 000 B live, 200 000 B preview (a pack that passes
here passes a host that counts in KiB too); the whole pack ≤ 1 MB plain, 1.5 MB drawn, 20 MB live. Every file of `pack/` is hashed, `RECIPE.md` included;
`conformance.json` lives outside `pack/`.

## `kit/selftest`
Runs `check` on: the template as a bare pack and as a repo (must pass), `fixtures/live-ok` (a minimal live stage; must pass) and every pack in
`fixtures/neg/<name>/` (each is a `fixture.json` — base pack, `patch` [[old,new]] on the base's files, extra files, deletions,
padding — naming the check that must fail and the only other ones allowed to). Positives: `template`, `template-repo`, `live-ok` (presence),
`live-main` (full-screen main slot), `stageless` (kind plain). Also the state rule's tests (`contract/snapshot.test.mjs`, which runs `story.json` through the rule), the hash vectors in node and python, and the story's shape. Exit 0 only if all hold.

## Feeder (`feeder/`)
`../contract/story.json` is the §8.3 story (21 snapshots following the state rule §3.2 — the needs overlay over idle/working/done, error held
until the next run with the voice listening under it, four moments of one reply ending calm + sarcastic — a 2 s mic track and a 3 s mouth track sampled every 40 ms); regenerate with
`feeder/make-story.mjs`. `feeder/feed.js` is a plain ES module with no imports — usable in the kit's Chromium and in any page:

```js
import { feed, applySnap, setLevels, snapshotFor, waitReady } from './feed.js';
const story = await (await fetch('story.json')).json();
const run = feed(frame, 'drawn' /* or 'live' */, story, { speed: 1, look: 'mochi', slot: 'presence', w: 360, h: 172, motion: 'full' });
await run.ready;         // { ok, ms, why? }
const end = await run.done;   // { ok, errors, steps } — resolves when the story ends (or run.stop())
```
drawn: needs a same-origin frame (`sandbox="allow-same-origin"`); writes the §4.1 attributes and `--v --m --subs --needs`
on its `<html>` (+ `data-slot`, `data-motion`, `data-needs`, `data-kbd`). live: `postMessage` (`hello`, `snap`, `mood`, `levels`), waits for
`ready` (§4.2); the harness page collects the stage's `perf`. For a frame that loaded before
`feed()` was called pass `{ loaded: true }`. `emo`/`stance` are written only while speaking (absent otherwise).

