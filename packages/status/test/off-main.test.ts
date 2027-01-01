import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { offMain, offMainSaid } from '../src/off-main.ts'

// A shared checkout's agent that committed in a worktree it made itself: its
// commits are named until local main has them, by whatever route they got there.

const TASK = 'p/door'
const signed = (subject: string, task = TASK) => `${subject}\n\nTade-Task: ${task}`

function side() {
  const repo = mkrepo()
  const at = `${tmp('tade-side-')}/w`
  runGit(repo.root, 'worktree', 'add', '-q', '--detach', at, 'main')
  return { repo, at }
}

describe('a task’s commits that local main lacks', () => {
  it('names one made in a detached worktree, and only the task’s own', async () => {
    const { repo, at } = side()
    const sha = repo.commit(signed('Fix the door'), { 'door.ts': 'mine\n' }, at)
    repo.commit(signed('Somebody else’s', 'p/window'), { 'window.ts': 'theirs\n' }, at)
    repo.commit('nobody’s', { 'free.ts': 'free\n' }, at)
    const off = await offMain(repo.root, TASK)
    expect(off).toEqual({ branch: 'main', commits: [{ sha, subject: 'Fix the door' }] })
    expect(offMainSaid(off)).toBe(`local main doesn't have ${sha.slice(0, 9)} (Fix the door)`)
  })

  it('names one on a side branch, and one only Tade’s own record gives it', async () => {
    const { repo, at } = side()
    const sha = repo.commit('Fix the door', { 'door.ts': 'mine\n' }, at)
    runGit(at, 'switch', '-q', '-c', 'side')
    expect((await offMain(repo.root, TASK)).commits).toEqual([])
    const { commits } = await offMain(repo.root, TASK, { recorded: new Map([[sha, TASK]]) })
    expect(commits.map((one) => one.sha)).toEqual([sha])
  })

  it('names nothing once main has it: fast-forwarded, picked across, or squashed', async () => {
    const forward = side()
    const one = forward.repo.commit(signed('Fix the door'), { 'door.ts': 'mine\n' }, forward.at)
    runGit(forward.repo.root, 'merge', '-q', '--ff-only', one)
    expect(offMainSaid(await offMain(forward.repo.root, TASK))).toBeNull()

    const picked = side()
    const two = picked.repo.commit(signed('Fix the door'), { 'door.ts': 'mine\n' }, picked.at)
    picked.repo.commit('main moved on', { 'main.ts': 'theirs\n' })
    runGit(picked.repo.root, 'cherry-pick', two)
    // Changed again since, so only its author's time and subject still say it is the same one.
    picked.repo.commit('changed since', { 'door.ts': 'newer\n' })
    expect((await offMain(picked.repo.root, TASK)).commits).toEqual([])

    const squashed = side()
    squashed.repo.commit(signed('Fix the door'), { 'door.ts': 'mine\n' }, squashed.at)
    squashed.repo.commit('all of it at once', { 'door.ts': 'mine\n' })
    expect((await offMain(squashed.repo.root, TASK)).commits).toEqual([])

    // Several agents' work in one commit, the same lines changed since.
    const combined = side()
    combined.repo.commit(signed('Fix the door'), { 'door.ts': 'mine\n' }, combined.at)
    combined.repo.commit(`${signed('Two things', 'p/window')}\nTade-Task: ${TASK}`, {
      'door.ts': 'mine, fitted to the window\n',
      'window.ts': 'theirs\n',
    })
    combined.repo.commit('changed since', { 'door.ts': 'newer\n' })
    expect((await offMain(combined.repo.root, TASK)).commits).toEqual([])
  })

  it('has nothing to say of a folder with no repository, and never of a failed look', async () => {
    expect((await offMain(tmp('tade-plain-'), TASK)).commits).toEqual([])
    const broken = mkrepo().root
    writeFileSync(join(broken, '.git', 'config'), '[broken\n')
    await expect(offMain(broken, TASK)).rejects.toThrow()
  })
})
