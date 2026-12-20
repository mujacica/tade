import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'

// The page's copy of `@tade/core`'s `talk-words.ts`, **generated, never written
// by hand**: the marks the window's strip leads each line of the conversation
// with the orchestrator by (`❯ ◆ ● ✓ ✗`), and the few things it says around
// them, so the away view's conversation reads as the window's does.
//
//   node packages/web/scripts/talk-words.ts     # rewrite src/assets/talk-words.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types taken off and laid
// out by the formatter. `test/talk-words-client.test.ts` holds the committed
// file to what this makes now, so changing the core file without running this
// fails a test rather than saying the conversation two ways.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/talk-words.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'talk-words.js')

const HEAD = `// GENERATED from @tade/core's talk-words.ts by packages/web/scripts/talk-words.ts:
// change that file and run the script, never this one. Its types are taken
// off so a browser can import it, and it is laid out by the formatter.
`

/** The page's copy, from the core module's text: its types taken off, then laid out again. */
export function talkWordsSource(core = readFileSync(SOURCE, 'utf8')): string {
  const tidy = stripTypeScriptTypes(core)
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return execFileSync('pnpm', ['exec', 'biome', 'format', `--stdin-file-path=${COPY}`], {
    cwd: ROOT,
    input: HEAD + tidy,
    encoding: 'utf8',
  })
}

/** The repository, whose `biome.json` says how a file is laid out. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(COPY, talkWordsSource())
  console.log(`wrote ${COPY}`)
}
