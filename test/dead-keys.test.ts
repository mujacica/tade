import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { beforeAll, describe, expect, it } from 'vitest'

// A spread into an object literal cannot carry a dead key: `dead-keys.ts` says
// why and how it is asked. This file only runs it.
//
// It runs as a program of its own, not in the test's worker, because it builds
// the whole repository's program and that is most of a heap: 1.1 GB parsed and
// bound, 1.66 GB once the questions are asked, and growing with every file
// added. A worker gets what Node gives it — 2 GB on a 7 GB macOS runner — and
// died there (tests (macos-latest, 4) on c024f57d3, SIGABRT). Its own process
// gets a heap sized for the job, which a worker's cannot be from inside it.

const run = promisify(execFile)
const CHECK = fileURLToPath(new URL('./dead-keys.ts', import.meta.url))

/**
 * Room for the program the repository makes today and for it to grow — about
 * two and a half times what it uses — and still a ceiling, so a check that
 * started holding far more than it needs says so rather than taking the runner.
 */
const HEAP_MB = 4096

interface DeadKey {
  where: string
  key: string
  type: string
}

describe('a spread into an object literal cannot carry a dead key', () => {
  let found: DeadKey[] = []
  let probe: DeadKey[] = []
  let spreads = 0

  beforeAll(async () => {
    const { stdout } = await run(process.execPath, [`--max-old-space-size=${HEAP_MB}`, CHECK], {
      timeout: 170_000,
      maxBuffer: 64 * 1024 * 1024,
    })
    ;({ found, probe, spreads } = JSON.parse(stdout))
  })

  it('catches the key that made the plan view unreachable', () => {
    // Written against the real bug, in the file the real check reads, so the
    // day this stops working it says so rather than reporting nothing found.
    expect(probe.map((one) => one.key)).toEqual(['action'])
  })

  it('reads every conditional spread there is', () => {
    // A rewrite that quietly stopped matching the idiom would leave the check
    // above passing and this one at zero.
    expect(spreads).toBeGreaterThan(100)
  })

  it('finds no key the type it is spread into does not have', () => {
    const said = found.map((one) => `${one.where}  '${one.key}' is not a key of ${one.type}`)
    expect(said).toEqual([])
  })
})
