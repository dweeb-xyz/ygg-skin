# ygg-skin

The interface between the yggdrasil app and its skins: the contract `ygg-skin/1` (with the state rule as code), its schemas, the
31 s story, the check kit, a template skin that passes the kit, and the registry of released skins.
All rights reserved until the owner picks a licence.

```
contract/              what the app copies at a pin — nothing is generated from the app
  ygg-skin-1.md          the contract in words (start here)
  snapshot.ts            the types AND the state rule, as code; snapshot.test.mjs runs it (and story.json against it)
  skin.schema.json       pack/skin.json            theme.schema.json  pack/themes/<id>.json
  messages.schema.json   the live messages         story.json         the 31 s story the kit and the app feed a stage
kit/ygg-skin           pack · check · release      (see kit/README.md); feeder/, pack-hash.mjs + pack_hash.py, selftest
template/              a skin repo that passes the kit: pack/ + PACK.sha256; template/pack/RECIPE.md tells an agent how
registry.json          one line per released skin: { id, repo, commit, sha256 (pack id), version, kind, interface }
VERSION                the contract version (1.0.0)
```

A skin is its own git repo: `pack/` is exactly what ships, `PACK.sha256` (beside it) lists the hash of every file of `pack/`, and **the pack id is the
sha256 of that file**. Three kinds: **plain** (no stage: themes and words — today's look of the app is one), **drawn** (HTML/CSS/SVG, no script),
**live** (one sealed HTML with script). The skin draws; the app acts.

## Make a skin
```sh
cp -r template ../skin-mine && cd ../skin-mine      # edit pack/skin.json + pack/stage/presence.html (pack/RECIPE.md)
export YGG_SKIN_PLAYWRIGHT=<dir of the playwright package>   # kit/README.md
../ygg-skin/kit/ygg-skin pack .                     # write PACK.sha256 (and print the pack id)
../ygg-skin/kit/ygg-skin check . --fast             # one line per check; writes conformance.json
../ygg-skin/kit/ygg-skin release .                  # before a registry line: committed, no private paths, full run → the line to add
```
Nothing is installed from a branch name: the registry line pins one commit and one pack id.

## Gate
`kit/selftest` — the template (as a bare pack and as a repo) and the live / stage-less fixtures pass; every negative fixture fails on the check it is
built to break; the state rule's tests pass over `contract/story.json`; the pack-id vectors pass in node and python.
