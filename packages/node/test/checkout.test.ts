import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { gitEnv, mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { checkOut, trailersHook } from '../src/checkout.ts'

// A box's checkout on a server whose GitHub App pushes (design §8.3): its
// commits are by the App's own account, and each ends with the requester as
// co-author and the task it belongs to — added for the agent, never twice.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: 'pipe' })

/** A commit as git itself would make it there: its own identity, the checkout's hooks. */
const commitIn = (dir: string, message: string, file: string) => {
  execFileSync('sh', ['-c', `printf x > ${file}`], { cwd: dir })
  // The fixture's identity would win over the checkout's config; this is the checkout's own.
  const env = { ...gitEnv() }
  for (const name of [
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
  ])
    delete env[name]
  execFileSync('git', ['add', file], { cwd: dir, env })
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: dir, env })
}

describe('a box’s checkout that commits as the App', () => {
  const trailers = ["Co-authored-by: Ann O'Neil <ann@example.com>", 'Tade-Task: api/fix-refunds']

  it('is by the App, and every commit ends with the requester and the task', async () => {
    const repo = mkrepo()
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(dir, {
      from: repo.root,
      branch: 'tade/fix-refunds',
      base: repo.head(),
      author: { name: 'tade-next[bot]', email: '991+tade-next[bot]@users.noreply.github.com' },
      trailers,
    })
    commitIn(dir, 'Refunds wait for the ledger', 'a.txt')
    expect(git(dir, 'log', '-1', '--format=%an <%ae>').trim()).toBe(
      'tade-next[bot] <991+tade-next[bot]@users.noreply.github.com>',
    )
    const body = git(dir, 'log', '-1', '--format=%B').trim()
    expect(body.split('\n').slice(-2)).toEqual(trailers)
  })

  it('never adds one a commit already ends with', async () => {
    const repo = mkrepo()
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(dir, { from: repo.root, branch: 'tade/x', base: repo.head(), trailers })
    commitIn(dir, 'One\n\nTade-Task: api/fix-refunds', 'b.txt')
    const body = git(dir, 'log', '-1', '--format=%B')
    expect(body.match(/Tade-Task:/g)).toHaveLength(1)
    expect(body).toContain("Co-authored-by: Ann O'Neil <ann@example.com>")
  })

  it('commits as Tade where it was given nobody and the machine has nobody either', async () => {
    // A fresh server user on Linux: no global identity, and no name in passwd
    // for git to fall back on, so a commit there failed with `empty ident name`.
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    try {
      const repo = mkrepo()
      const dir = join(tmp('tade-box-'), 'w')
      await checkOut(dir, { from: repo.root, branch: 'tade/y', base: repo.head() })
      commitIn(dir, 'Two', 'c.txt')
      expect(git(dir, 'log', '-1', '--format=%an <%ae>').trim()).toBe('Tade <tade@localhost>')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('keeps an identity the machine has where it was given nobody', async () => {
    const global = join(tmp('tade-gitconfig-'), 'config')
    writeFileSync(global, '[user]\n\tname = Node Owner\n\temail = owner@example.com\n')
    vi.stubEnv('GIT_CONFIG_GLOBAL', global)
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    try {
      const repo = mkrepo()
      const dir = join(tmp('tade-box-'), 'w')
      await checkOut(dir, { from: repo.root, branch: 'tade/z', base: repo.head() })
      expect(readFileSync(join(dir, '.git', 'config'), 'utf8')).not.toContain('[user]')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('writes a hook a shell reads as words and nothing more', () => {
    const hook = trailersHook(["Co-authored-by: $(rm -rf ~) '`x`' <a@b>"])
    expect(hook).toContain(`--trailer 'Co-authored-by: $(rm -rf ~) '\\''\`x\`'\\'' <a@b>'`)
  })
})
