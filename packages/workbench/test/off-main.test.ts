import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { Workbench } from '../src/workbench.ts'

// What `tade_done` asks the window before it finishes anything, and what a
// removal writes down: the commits of a shared checkout's agent that local
// main lacks. A project whose agents get a worktree each is left as it is.

const TASK = 'tade/door'

describe('work finished in a side worktree', () => {
  let tade: Workbench
  afterEach(() => tade.close().catch(() => {}))

  async function working(workspace: 'checkout' | 'worktree') {
    const repo = mkrepo()
    const home = tmp('tade-off-main-')
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  workspace: ${workspace}\nprojects:\n  tade:\n    root: ${repo.root}\n`,
    )
    tade = await Workbench.open({ home, version: '9.9.9' })
    await tade.createTask({ project: 'tade', slug: 'door', intent: 'the door' })
    const at = `${tmp('tade-side-')}/w`
    runGit(repo.root, 'worktree', 'add', '-q', '--detach', at, 'main')
    const sha = repo.commit(`Fix the door\n\nTade-Task: ${TASK}`, { 'door.ts': 'mine\n' }, at)
    const ask = () =>
      answerAgentTool(
        { home, log: tade.log, tasks: () => tade },
        { run: 'r1', task: TASK, cwd: home, tool: 'tade_off_main', input: {}, callId: 'c1' },
      )
    return { repo, sha, ask }
  }

  it('is named to its agent until it is on local main', async () => {
    const { repo, sha, ask } = await working('checkout')
    expect(await ask()).toBe(`local main doesn't have ${sha.slice(0, 9)} (Fix the door)`)
    runGit(repo.root, 'merge', '-q', '--ff-only', sha)
    expect(await ask()).toBe('')
  })

  it('holds nothing up once the person told its agent to mark it done', async () => {
    const { ask } = await working('checkout')
    await tade.log.append({
      type: 'message_sent',
      task: TASK,
      detail: { said: 'mark it done', by: 'you' },
    })
    expect(await ask()).toBe('')
  })

  it('is named by the removal of its agent, in the answer and in the journal', async () => {
    const { repo, sha } = await working('checkout')
    const said = `local main doesn't have ${sha.slice(0, 9)} (Fix the door)`
    const went = await tade.removeTask({
      root: repo.root,
      worktree: repo.root,
      branch: 'main',
      task: TASK,
      force: true,
    })
    expect(went).toMatchObject({ removed: true, offMain: said })
    const [line] = await tade.log.read({ types: ['task_removed'] })
    expect(line?.detail).toMatchObject({ off_main: said })
  })

  it('is no concern where each agent has a worktree of its own', async () => {
    const { ask } = await working('worktree')
    expect(await ask()).toBe('')
  })
})
