import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { STANDS_ASIDE, standsAside } from '../scripts/related-aside.ts'

// When the tests a change touches are most of the suite, `pnpm test:related`
// stands aside for the full checks rather than run them under the related name
// (`scripts/related-aside.ts`).

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const tests = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => `packages/a/test/t${from + i}.test.ts`)

describe('the related tests stand aside', () => {
  it('for a file every test runs under', () => {
    const said = standsAside({ all: 'pnpm-lock.yaml', related: tests(10), named: [], tests: 10 })
    expect(said).toMatch(/^pnpm-lock\.yaml is something every test runs under/)
    expect(said).toContain('the full checks judge this change')
  })

  it('for a change that reaches more than half the suite, and not for half', () => {
    const named = ['packages/core/src/index.ts']
    expect(standsAside({ all: undefined, related: tests(51), named, tests: 100 })).toBe(
      '51 of 100 test files are reached through what changed, more than half the suite: the related tests stand aside, and the full checks judge this change (pnpm check).',
    )
    expect(standsAside({ all: undefined, related: tests(50), named, tests: 100 })).toBeNull()
  })

  it('never for the tests somebody named, which is how a red batch is narrowed', () => {
    // 80 failing tests handed back by name, and three more that read one of them.
    const failing = tests(80)
    const related = [...failing, ...tests(3, 80)]
    expect(standsAside({ all: undefined, related, named: failing, tests: 100 })).toBeNull()
  })

  it('never for a suite with no tests in it', () => {
    expect(standsAside({ all: undefined, related: [], named: ['a.ts'], tests: 0 })).toBeNull()
  })
})

describe('pnpm test:related here', () => {
  it('stands aside for the lockfile with exit 77, its reason the last thing it says', () => {
    const ran = spawnSync(process.execPath, ['scripts/related.ts', 'pnpm-lock.yaml'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, INIT_CWD: ROOT },
      timeout: 60_000,
    })
    expect(ran.status).toBe(STANDS_ASIDE)
    const lines = ran.stdout.trim().split('\n')
    expect(lines.at(-1)).toMatch(/^pnpm-lock\.yaml is something every test runs under/)
    // Nothing ran: no vitest output at all.
    expect(ran.stdout).not.toMatch(/Test Files/)
  })
})
