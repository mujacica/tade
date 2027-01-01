import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'

// The page's copy of `@tade/core`'s `rail-said.ts`, **generated, never written
// by hand**: what a tile on the machine rail says under its name — `3 running ·
// 1 waiting`, `2 questions · 1 document`, `idle`, `clear` — so the away view's
// rail says a machine exactly as the window's does.
//
//   node packages/web/scripts/rail-said.ts     # rewrite src/assets/rail-said.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types taken off — which
// is all it needs, as it imports nothing but types — and its comments, which
// are the core file's to read and were most of what a phone downloaded.
// `test/rail-said-copy.test.ts`
// holds the committed file to what this makes now, so changing the core file
// without running this fails a test rather than saying a machine two ways.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/rail-said.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'rail-said.js')

const HEAD = `// GENERATED from @tade/core's rail-said.ts by packages/web/scripts/rail-said.ts:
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
export function railSaidSource(core = readFileSync(SOURCE, 'utf8')): string {
  return copyOf(core, HEAD, COPY)
}

/** A core module's text as the page's copy of it at `to`, under `head`: what `plan-layout.ts` shares. */
export function copyOf(core: string, head: string, to: string): string {
  const stripped = stripTypeScriptTypes(core)
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*\*|\*\/|\* |\*$)/.test(line))
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return formatted(head + stripped, to)
}

/** JavaScript as `biome format` lays it out, with the repository's own settings. */
function formatted(text: string, to: string): string {
  return execFileSync('pnpm', ['exec', 'biome', 'format', `--stdin-file-path=${to}`], {
    cwd: ROOT,
    input: text,
    encoding: 'utf8',
  })
}

/** The repository, whose `biome.json` says how a file is laid out. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(COPY, railSaidSource())
  console.log(`wrote ${COPY}`)
}
