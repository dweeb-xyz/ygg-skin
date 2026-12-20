# ygg-skin

The interface between the yggdrasil app and its skins: the contract `ygg-skin/1`, its schemas, the
generated types, the feeder (the 31 s story), the check kit, a template skin that passes the kit, and the
registry of skins.

- `spec/ygg-skin-1.md` — the contract (start here)
- `schema/` — `skin.schema.json`, `snapshot.schema.json`
- `types/ygg-skin.d.ts` — generated from the app's snapshot module
- `kit/` — `check` (verifier), `feeder/`, `pack-hash`, fixtures
- `template/` — a minimal drawn skin that passes the kit
- `registry.json` — the skins, each pinned to a commit and a pack hash
