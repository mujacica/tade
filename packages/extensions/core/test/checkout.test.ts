import { execFile } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { notOwnCheckout, ownCheckout } from '../src/checkout.ts'
import type { ExecResult } from '../src/port.ts'

// Where an agent works, as a place git may be run from here. A Tade Server's
// agent works in a clone at the same path outside its box, whose config, hook
// and scripts are the box's to write; every tool that runs something where an
// agent works asks this first, and is handed the path the project's own
// repository listed — never the one the agent sent.

const ctx = {
  exec: (command: string, args: readonly string[]) =>
    new Promise<ExecResult>((done) => {
      execFile(command, [...args], (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        done({ code, stdout, stderr })
      })
    }),
}

describe('an agent’s own checkout', () => {
  it('is the project’s checkout, or one of its worktrees, as the repository lists it', async () => {
    const repo = mkrepo()
    const work = join(tmp('tade-own-'), 'one')
    runGit(repo.root, 'worktree', 'add', '-q', '-b', 'tade/one', work)
    expect(await ownCheckout(ctx, repo.root, repo.root)).toBe(repo.root)
    expect(await ownCheckout(ctx, repo.root, work)).toBe(work)
  })

  it('is the path the repository listed, when the agent names it by another way there', async () => {
    const repo = mkrepo()
    const link = join(tmp('tade-own-link-'), 'there')
    symlinkSync(repo.root, link)
    expect(await ownCheckout(ctx, repo.root, link)).toBe(repo.root)
  })

  it('is nobody’s for a clone of the project, which is what a box works in', async () => {
    const repo = mkrepo()
    const box = join(tmp('tade-box-'), 'w')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', repo.root, box)
    expect(await ownCheckout(ctx, repo.root, box)).toBeNull()
  })

  it('is nobody’s for a folder inside the checkout, or one not on this machine', async () => {
    const repo = mkrepo()
    const inside = join(repo.root, 'src')
    mkdirSync(inside)
    expect(await ownCheckout(ctx, repo.root, inside)).toBeNull()
    expect(await ownCheckout(ctx, repo.root, join(repo.root, 'gone'))).toBeNull()
  })

  it('says which folder it would not run in, and why', () => {
    expect(notOwnCheckout('/w/abc', 'shop', 'nothing is run')).toBe(
      "/w/abc is not shop's checkout or one of its worktrees on this machine, so nothing is run here: what a box wrote is never run outside it",
    )
  })
})
