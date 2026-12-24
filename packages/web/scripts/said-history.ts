import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'

// The page's copy of `@tade/core`'s `said-history.ts`, **generated, never
// written by hand**: what ↑, ↓ and ctrl+r do on a line you type on — walking
// what you said before and searching back through it — so the away view's
// boxes, Tade's and an agent's, go back through what was said exactly as the
// window's lines do.
//
//   node packages/web/scripts/said-history.ts     # rewrite src/assets/said-history.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types and its comments
// taken off — it imports nothing at all. `test/said-history-copy.test.ts` holds
// the committed file to what this makes now, so changing the core file without
// running this fails a test rather than going back through history two ways.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/said-history.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'said-history.js')

const HEAD = `// GENERATED from @tade/core's said-history.ts by packages/web/scripts/said-history.ts:
// change that file and run the script, never this one, and read that one: its
// types and comments are taken off so a browser can import it, and it is laid
// out by the formatter.
`

/**
 * The page's copy, from the core module's text: its types off, every line that
 * is only a comment off (`//`, and a `/** … *\/` block's lines), laid out by
 * the formatter. A comment after code on its line stays, which this file has
 * none of; the copy test holds the two to the same answers either way.
 */
export function saidHistorySource(core = readFileSync(SOURCE, 'utf8')): string {
  const stripped = stripTypeScriptTypes(core)
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*\*|\*\/|\* |\*$)/.test(line))
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return formatted(HEAD + stripped)
}

/** JavaScript as `biome format` lays it out, with the repository's own settings. */
function formatted(text: string): string {
  return execFileSync('pnpm', ['exec', 'biome', 'format', `--stdin-file-path=${COPY}`], {
    cwd: ROOT,
    input: text,
    encoding: 'utf8',
  })
}

/** The repository, whose `biome.json` says how a file is laid out. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(COPY, saidHistorySource())
  console.log(`wrote ${COPY}`)
}
