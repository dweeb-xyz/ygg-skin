// Finds playwright without a dependency: $YGG_SKIN_PLAYWRIGHT (the `playwright` package dir, or a node_modules dir
// holding it), else a normal resolve from the kit, else from the current directory.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function loadPlaywright() {
  const tried = [];
  const env = process.env.YGG_SKIN_PLAYWRIGHT;
  if (env) {
    for (const p of [env, join(env, 'playwright')]) {
      if (existsSync(join(p, 'package.json'))) {
        try {
          return createRequire(join(p, 'x.js'))(p);
        } catch (e) {
          tried.push(`${p}: ${e.message}`);
        }
      } else tried.push(`${p}: no package.json`);
    }
  }
  for (const base of [import.meta.url, 'file://' + process.cwd() + '/']) {
    try {
      return createRequire(base)('playwright');
    } catch (e) {
      tried.push(`resolve from ${base.startsWith('file:') ? 'cwd' : 'kit'}: ${e.code || e.message}`);
    }
  }
  throw new Error(
    'playwright not found. Set YGG_SKIN_PLAYWRIGHT to the playwright package dir (or a node_modules dir that has it), ' +
      'or `npm i playwright` somewhere on the resolve path. Tried: ' + tried.join(' | ')
  );
}
