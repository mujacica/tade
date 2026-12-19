import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'

// The page's copy of `@tade/core`'s `call-words.ts`, **generated, never written
// by hand**: a tool call in words, a stretch of calls folded to one line, the
// chatter that folds into it and the figures a turn is said in — so an agent's
// work on the away view reads as its lane in the window does (`Read 20 files,
// searched 12 times`, `Thinking · 36s`, `↑ 4.0M ↓ 78k tokens`).
//
//   node packages/web/scripts/call-words.ts     # rewrite src/assets/call-words.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types taken off, its one
// import pointed at the page's copy of `tool-said.ts` (`tool-said.js`, held to
// it by `tool-said-client.test.ts`). `test/call-words-client.test.ts` holds the
// committed file to what this makes now, so changing the core file without
// running this fails a test rather than saying a call two ways.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/call-words.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'call-words.js')

const HEAD = `// GENERATED from @tade/core's call-words.ts by packages/web/scripts/call-words.ts:
// change that file and run the script, never this one. Its types are taken
// off so a browser can import it, and it is laid out by the formatter.
`

/**
 * The page's copy, from the core module's text: its types taken off, then laid
 * out again by the repository's own formatter — the blanks the types leave
 * read as nothing, and `biome ci` checks the copy like any other file.
 */
export function wordsSource(core = readFileSync(SOURCE, 'utf8')): string {
  const stripped = stripTypeScriptTypes(core)
  const from = "from './tool-said.ts'"
  if (!stripped.includes(from)) throw new Error(`call-words.ts no longer imports ${from}`)
  const tidy = stripped
    .replace(from, "from './tool-said.js'")
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return formatted(HEAD + tidy)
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
  writeFileSync(COPY, wordsSource())
  console.log(`wrote ${COPY}`)
}
