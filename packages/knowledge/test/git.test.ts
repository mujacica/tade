import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { GitFailed, gitBytes } from '../src/git.ts'

// The one place the knowledge layer starts git itself: its deadline and its
// cap on what git may say each kill git's whole process group. What matters
// cannot be read off the options passed to `spawn`, so these ask the machine
// whether what git started — a shell alias's own child — is gone.

/** Until the process is gone, or a deadline that only a broken kill reaches. */
async function gone(pid: number): Promise<boolean> {
  const until = Date.now() + 10_000
  while (Date.now() < until) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((wake) => setTimeout(wake, 20))
  }
  return false
}

/** Runs `command` as a git alias, which git hands to a shell of its own, and answers how it failed. */
async function failing(command: string, timeoutMs?: number): Promise<GitFailed> {
  const failed = await gitBytes(['-c', `alias.held=!${command}`, 'held'], { timeoutMs }).then(
    () => null,
    (error: unknown) => error,
  )
  expect(failed).toBeInstanceOf(GitFailed)
  return failed as GitFailed
}

/** The pid a shell wrote down, or nothing where it had not got that far. */
function said(file: string): number {
  try {
    return Number(readFileSync(file, 'utf8').trim())
  } catch {
    return 0
  }
}

describe('git that runs on', () => {
  it('is stopped at its deadline, with what it started', async () => {
    // The grandchild holds git's output open, so without the whole group going
    // it would run its thirty seconds after git was given up on. On a loaded
    // machine the deadline can come before the shell has started it at all —
    // nothing to ask about — so the deadline doubles until it came after.
    const file = join(tmp('tade-knowledge-git-'), 'pid')
    let grandchild = 0
    for (const seconds of [1, 2, 4, 8]) {
      const failed = await failing(`sleep 30 & echo $! > ${file}; wait`, seconds * 1_000)
      expect(failed.code).toBe('ETIMEDOUT')
      expect(failed.message).toContain('ran out of time')
      grandchild = said(file)
      if (grandchild) break
    }
    expect(grandchild).toBeGreaterThan(0)
    expect(await gone(grandchild)).toBe(true)
  })

  it('is stopped once it has said more than it may, with what it started', async () => {
    const file = join(tmp('tade-knowledge-git-'), 'pid')
    const failed = await failing(`yes & echo $! > ${file}; wait`)
    expect(failed.code).toBe('ENOBUFS')
    expect(failed.message).toContain('said more than it may')
    const grandchild = said(file)
    expect(grandchild).toBeGreaterThan(0)
    expect(await gone(grandchild)).toBe(true)
  }, 60_000)
})
