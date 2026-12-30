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
//   node packages/web/scripts/talk-words.ts     # rewrite src/assets/talk-words.js and slack-markdown.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types taken off and laid
// out by the formatter. `test/talk-words-client.test.ts` holds the committed
// file to what this makes now, so changing the core file without running this
// fails a test rather than saying the conversation two ways.

/** The core modules the page keeps a copy of, by name: `talk-words`, and how a thread reads Slack. */
export const COPIED = ['talk-words', 'slack-markdown'] as const

/** Where a core module is. */
export const sourceOf = (name: string): string =>
  fileURLToPath(new URL(`../../core/src/${name}.ts`, import.meta.url))

/** Where the page's copy of one is. */
export const copyOf = (name: string): string => join(assetsDir(), `${name}.js`)

/** The talk words' own, as they were before there were two. */
export const SOURCE = sourceOf('talk-words')
export const COPY = copyOf('talk-words')

const headOf = (
  name: string,
) => `// GENERATED from @tade/core's ${name}.ts by packages/web/scripts/talk-words.ts:
// change that file and run the script, never this one. Its types are taken
// off so a browser can import it, and it is laid out by the formatter.
`

/** The page's copy, from the core module's text: its types taken off, then laid out again. */
export function talkWordsSource(
  core = readFileSync(SOURCE, 'utf8'),
  name: string = 'talk-words',
): string {
  const tidy = stripTypeScriptTypes(core)
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return execFileSync('pnpm', ['exec', 'biome', 'format', `--stdin-file-path=${copyOf(name)}`], {
    cwd: ROOT,
    input: headOf(name) + tidy,
    encoding: 'utf8',
  })
}

/** The repository, whose `biome.json` says how a file is laid out. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const name of COPIED) {
    writeFileSync(copyOf(name), talkWordsSource(readFileSync(sourceOf(name), 'utf8'), name))
    console.log(`wrote ${copyOf(name)}`)
  }
}
