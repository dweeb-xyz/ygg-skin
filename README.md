# ygg-skin

The interface between the yggdrasil app and its skins: the contract `ygg-skin/1`, its schemas, the
generated types, the feeder (the 31 s story), the check kit, a template skin that passes the kit, and the
registry of skins.

- `spec/ygg-skin-1.md` — the contract (start here)
- `schema/` — `skin.schema.json`, `snapshot.schema.json` (JSON Schema 2020-12)
- `types/ygg-skin.d.ts` — generated from the app's snapshot module (`kit/gen-types.mjs`); its header names the source commit
  and lists any gap against §3.1
- `kit/` — `check` (verifier), `selftest`, `feeder/`, `pack-hash.mjs` + `pack_hash.py`, `make-preview.mjs`, fixtures — see `kit/README.md`
- `template/` — a minimal drawn skin that passes the kit; `template/RECIPE.md` tells an agent how to make a skin from it
- `registry.json` — the skins, each pinned to a commit and a pack hash (`registry.schema.json`)

## Make a skin in four commands
```sh
cp -r template ../skin-mine && cd ../skin-mine      # your own repo; edit skin.json + stage/presence.html (RECIPE.md)
export YGG_SKIN_PLAYWRIGHT=<dir of the playwright package>   # kit/README.md
../ygg-skin/kit/check . --fast                      # one line per check; writes conformance.json
../ygg-skin/kit/make-preview.mjs .                  # preview.webp for the picker
```
A skin lives in its own repo; the registry line pins one commit and the pack hash
(`kit/pack-hash.mjs <skin dir>`). Nothing is installed from a branch name.

## Gate
`kit/selftest` — the template and a live fixture pass; every negative fixture fails on the check it is built to break;
the pack-hash vectors pass in node and python.
