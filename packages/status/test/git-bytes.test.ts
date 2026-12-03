import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { gitBytes } from '../src/git-bytes.ts'

// One stretch of what git prints: exactly the bytes that were asked for.

describe('a stretch of what git prints', () => {
  it('is the bytes from where it was asked, and fewer at the end', async () => {
    const repo = mkrepo()
    const words = Array.from({ length: 20_000 }, (_, n) => `line ${n}`).join('\n')
    repo.commit('big', { 'big.txt': words })
    const ask = (from: number, length: number) =>
      gitBytes(repo.root, ['show', 'HEAD:big.txt'], { from, length })
    const said = async (from: number, length: number) => {
      const got = await ask(from, length)
      return got.ok ? got.bytes.toString() : got.why
    }
    expect(await said(0, 100)).toBe(words.slice(0, 100))
    expect(await said(150_000, 64)).toBe(words.slice(150_000, 150_064))
    expect(await said(words.length - 10, 64)).toBe(words.slice(-10))
    expect(await said(words.length + 10, 64)).toBe('')
  })

  it('says why there is none: refused, too slow, or not there to run', async () => {
    const repo = mkrepo()
    const at = { from: 0, length: 10 }
    expect(await gitBytes(repo.root, ['show', 'nope'], at)).toMatchObject({
      ok: false,
      why: 'failed',
    })
    expect(await gitBytes('/nowhere', ['status'], at)).toMatchObject({ ok: false })
    // A pipe nobody writes to: git waits to open it until it is ended, however quick it is.
    const pipe = join(repo.root, 'pipe')
    execFileSync('mkfifo', [pipe])
    expect(await gitBytes(repo.root, ['hash-object', pipe], at, { timeoutMs: 20 })).toMatchObject({
      ok: false,
      why: 'slow',
    })
    // A code that means it answered is no failure.
    repo.write({ 'a.txt': 'a\n' })
    const diff = ['diff', '--no-index', '--', '/dev/null', 'a.txt']
    const all = { from: 0, length: 10_000 }
    expect(await gitBytes(repo.root, diff, all)).toMatchObject({ ok: false })
    expect(await gitBytes(repo.root, diff, all, { exits: [0, 1] })).toMatchObject({ ok: true })
  })
})
