import { spawn } from 'node:child_process'
import { located } from '@tade/core'
import { GIT_ENV, GIT_MS } from './git.ts'

// One stretch of what git prints, and no more of it held than that: a diff of a
// file somebody generated is as long as the file, and a page reads it a piece at
// a time.

/** What came of it: the bytes, or why there are none. */
export type GitBytes =
  | { ok: true; bytes: Buffer }
  | { ok: false; why: 'slow' | 'failed'; said: string }

/**
 * `length` bytes of what git prints, from `from`. Git is ended once they are
 * here, so a long answer is never read to its end for a piece near its start.
 * `exits` are the codes that mean it answered: `diff --no-index` says 1.
 */
export function gitBytes(
  dir: string,
  args: readonly string[],
  at: { from: number; length: number },
  opts: { timeoutMs?: number; exits?: readonly number[] } = {},
): Promise<GitBytes> {
  return new Promise((done) => {
    const child = spawn(located('git'), ['-C', dir, ...args], {
      env: { ...process.env, ...GIT_ENV },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group, as every git here is (`git.ts`).
      detached: true,
    })
    const kept: Buffer[] = []
    let seen = 0
    let have = 0
    let said = ''
    let settled = false
    const end = (answer: GitBytes) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdout.destroy()
      child.kill('SIGKILL')
      done(answer)
    }
    const timer = setTimeout(
      () => end({ ok: false, why: 'slow', said: 'git took too long' }),
      opts.timeoutMs ?? GIT_MS,
    )
    child.stdout.on('data', (chunk: Buffer) => {
      const start = Math.max(0, at.from - seen)
      seen += chunk.length
      if (start >= chunk.length) return
      const part = chunk.subarray(start, start + (at.length - have))
      kept.push(part)
      have += part.length
      if (have >= at.length) end({ ok: true, bytes: Buffer.concat(kept) })
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (said.length < 2_000) said += chunk.toString('utf8')
    })
    child.on('error', (err) => end({ ok: false, why: 'failed', said: err.message }))
    child.on('close', (code) =>
      end(
        (opts.exits ?? [0]).includes(code ?? -1)
          ? { ok: true, bytes: Buffer.concat(kept) }
          : { ok: false, why: 'failed', said: said.trim() },
      ),
    )
  })
}
