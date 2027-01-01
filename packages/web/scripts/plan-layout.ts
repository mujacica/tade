import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'
import { copyOf } from './rail-said.ts'

// The page's copy of `@tade/core`'s `plan-layout.ts`, **generated, never written
// by hand**: what a project's plan is of and which step each task is in, so the
// away view's plan is the window's.
//
//   node packages/web/scripts/plan-layout.ts   # rewrite src/assets/plan-layout.js
//
// Why it is a copy is in `rail-said.ts`. `test/desk-plan.test.ts` holds the
// committed file to what this makes now.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/plan-layout.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'plan-layout.js')

const HEAD = `// GENERATED from @tade/core's plan-layout.ts by packages/web/scripts/plan-layout.ts:
// change that file and run the script, never this one, and read that one: its
// types and comments are taken off so a browser can import it, and it is laid
// out by the formatter.
`

export const planLayoutSource = (): string => copyOf(readFileSync(SOURCE, 'utf8'), HEAD, COPY)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(COPY, planLayoutSource())
  console.log(`wrote ${COPY}`)
}
