# ygg-skin kit

Tools for making and checking a skin pack (contract: `../spec/ygg-skin-1.md`). No dependencies except Playwright
for the run checks.

```
kit/check <pack dir> [--look x] [--fast] [--slow-host[=N]] [--static] [--no-write] [--json]
```

STATUS: first push — `check` (static §8.1 + run §8.2 checks) and `pack-hash` work; `selftest`, the negative fixtures,
`words-keys.json` and the full README are still to come (see the git log).

## Playwright

`kit/check` needs Playwright + Chromium for the run checks (`--static` does not). Nothing is committed here. Point the kit
at an install with `YGG_SKIN_PLAYWRIGHT=<the playwright package dir>` (or a `node_modules` dir that holds it), or install it
where Node resolves it (`npm i playwright` in a parent dir; `npx playwright install chromium`).
