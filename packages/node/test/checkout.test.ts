import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gitEnv, mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { checkOut, trailersHook } from '../src/checkout.ts'

// A box's checkout on a server whose GitHub App pushes (design §8.3): its
// commits are by the App's own account, and each ends with the requester as
// co-author and the task it belongs to — added for the agent, never twice.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: 'pipe' })

/**
 * A commit as git itself would make it there: the checkout's hooks, and its
 * own identity where it was given one (`own`). One given none keeps the
 * fixture's, because a CI runner has no global identity to fall back on.
 */
const commitIn = (dir: string, message: string, file: string, own = true) => {
  execFileSync('sh', ['-c', `printf x > ${file}`], { cwd: dir })
  // The fixture's identity would win over the checkout's config; this is the checkout's own.
  const env = { ...gitEnv() }
  if (own)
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
    commitIn(dir, 'One\n\nTade-Task: api/fix-refunds', 'b.txt', false)
    const body = git(dir, 'log', '-1', '--format=%B')
    expect(body.match(/Tade-Task:/g)).toHaveLength(1)
    expect(body).toContain("Co-authored-by: Ann O'Neil <ann@example.com>")
  })

  it('writes a hook a shell reads as words and nothing more', () => {
    const hook = trailersHook(["Co-authored-by: $(rm -rf ~) '`x`' <a@b>"])
    expect(hook).toContain(`--trailer 'Co-authored-by: $(rm -rf ~) '\\''\`x\`'\\'' <a@b>'`)
  })
})
