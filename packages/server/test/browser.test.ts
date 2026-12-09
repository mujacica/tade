import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

// The server desk's browser rig (`scripts/browser-desk.ts`) drives `desk.js` —
// passkeys, IndexedDB, the page's wiring — in a real browser, by hand. This
// suite stays offline and drives none: it holds the one property that makes the
// rig worth having, that **a machine with no browser reports `unrun`, never a pass.**

const run = promisify(execFile)

describe('the server desk’s browser rig', () => {
  it('runs, reports unrun, and exits 2 when no browser can be started', async () => {
    const answer = await run(
      'node',
      [join(import.meta.dirname, '..', 'scripts', 'browser-desk.ts')],
      {
        timeout: 60_000,
        env: {
          ...process.env,
          TADE_PLAYWRIGHT: '/nowhere/at/all/playwright.mjs',
          TADE_BROWSER: '/nowhere/at/all/not-a-browser',
        },
      },
    ).catch((problem: { code?: number; stdout?: string }) => problem)
    const out = 'stdout' in answer ? (answer.stdout ?? '') : ''
    expect(out).toContain('UNRUN')
    expect(out).not.toContain('PASS')
    expect('code' in answer ? answer.code : 0).toBe(2)
  }, 70_000)
})
