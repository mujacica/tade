import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetsDir } from '../src/assets.ts'

// The page's copy of `@tade/core`'s `tade-mark.ts`, **generated, never written
// by hand**: the mark's frames, its paces and the empty pane's words, so the
// away view draws exactly what the window's empty pane and the splash draw.
//
//   node packages/web/scripts/tade-mark.ts     # rewrite src/assets/tade-mark.js
//
// A browser cannot import a `.ts` file and nothing under `assets/` may be one
// (`assets.ts`), so the core file is served with its types taken off — which
// is all it needs, as it imports nothing. `test/tade-mark-copy.test.ts` holds
// the committed file to what this makes now, so changing the core file without
// running this fails a test rather than drawing two marks.

/** Where the core module is. */
export const SOURCE = fileURLToPath(new URL('../../core/src/tade-mark.ts', import.meta.url))

/** Where the page's copy is. */
export const COPY = join(assetsDir(), 'tade-mark.js')

const HEAD = `// GENERATED from @tade/core's tade-mark.ts by packages/web/scripts/tade-mark.ts:
// change that file and run the script, never this one. The blanks are where
// its types were, taken off so a browser can import it.
`

/** The page's copy, from the core module's text. */
export function markSource(core = readFileSync(SOURCE, 'utf8')): string {
  return HEAD + stripTypeScriptTypes(core)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(COPY, markSource())
  console.log(`wrote ${COPY}`)
}
