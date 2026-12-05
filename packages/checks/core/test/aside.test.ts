import { describe, expect, it } from 'vitest'
import { asideSaid, STANDS_ASIDE, stoodAside } from '../src/related.ts'

// A related run that stood aside for the full checks (`STANDS_ASIDE`): what it
// is, and why it says it did, read past what its package manager adds.

const WHY = 'pnpm-lock.yaml is something every test runs under: the related tests stand aside.'

describe('a related run that stood aside', () => {
  it('is a skipped run that exited with 77, and nothing else is', () => {
    expect(STANDS_ASIDE).toBe(77)
    expect(stoodAside({ state: 'skipped', code: 77 })).toBe(true)
    // A check the plan skipped never ran, and a red 77 is red.
    expect(stoodAside({ state: 'skipped', code: null })).toBe(false)
    expect(stoodAside({ state: 'failed', code: 77 })).toBe(false)
    expect(stoodAside({ state: 'passed', code: 0 })).toBe(false)
  })

  it('says why in its own words, past every package manager’s line about the exit', () => {
    const managers = {
      pnpm: `\n> demo@ test:related /work\n> node scripts/related.ts pnpm-lock.yaml\n\n${WHY}\n\u001b[31m ELIFECYCLE \u001b[39m Command failed with exit code 77.\n`,
      'pnpm, plain': `${WHY}\n[ELIFECYCLE] Command failed with exit code 77.\n`,
      npm: `${WHY}\nnpm error Lifecycle script \`test:related\` failed with error:\nnpm error code 77\nnpm error path /work\nnpm error command failed\nnpm error command sh -c node scripts/related.ts\n`,
      'npm, older': `${WHY}\nnpm ERR! code 77\n`,
      yarn: `${WHY}\nerror Command failed with exit code 77.\ninfo Visit https://yarnpkg.com/en/docs/cli/run for documentation about this command.\n`,
      bun: `${WHY}\nerror: script "test:related" exited with code 77\n`,
    }
    for (const [manager, tail] of Object.entries(managers)) {
      expect(asideSaid(tail), manager).toBe(WHY)
    }
  })

  it('says nothing where it printed nothing of its own', () => {
    expect(asideSaid('')).toBeNull()
    expect(asideSaid(' ELIFECYCLE  Command failed with exit code 77.\n')).toBeNull()
  })
})
