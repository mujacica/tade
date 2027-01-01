import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { mkrepo, type Repo, runGit } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState, type TaskSnapshot, withTasks } from '../../src/model.ts'
import { type ConfirmRemovePanel, removeQuestionOf } from '../../src/panels/small/state.ts'
import { Agents, type AgentsDeps } from '../../src/wire/agents.ts'
import type { Wiring } from '../../src/wire/context.ts'

// The close decision and the away question over the real content check and real
// git histories. The window's drawing is beside this in remove-asks.test.ts;
// these four cases are about what would actually be lost.

function closing(repo: Repo, worktree: string, name: string) {
  const task = `app/${name}`
  let state: AppState = withTasks(initialState(), [
    {
      task,
      state: 'review',
      branch: `tade/${name}`,
      lane: null,
      finished: { by: 'you', summary: '' },
    } as TaskSnapshot,
  ])
  const removed: string[] = []
  const looked = state.panes.map((pane) => ({ task: pane.task, state: pane.state }) as TaskSnapshot)
  const live = {
    tasks: looked,
    factsOf: () => ({
      project: 'app',
      branch: `tade/${name}`,
      ahead: null,
      workspace: 'worktree' as const,
      links: [],
    }),
    worktreeOf: () => worktree,
    baseOf: () => 'main',
    events: [],
    queueFacts: () => ({ events: [] }),
    hide: () => {},
    removed: () => {},
    unhide: () => {},
    refresh: async () => {},
  }
  const client = {
    stopAgent: async () => {},
    removeTask: async (req: { task: string }) => {
      removed.push(req.task)
      return { removed: true, branchDeleted: true }
    },
  }
  const wire = {
    opts: { client, config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }) },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live,
    now: () => 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const agents = new Agents(wire, {
    closesWhenDone: () => false,
    there: () => null,
  } as unknown as AgentsDeps)
  const panel = (): ConfirmRemovePanel => {
    const open = state.panel
    if (open?.kind !== 'confirm-remove') throw new Error('nothing was asked')
    return open
  }
  return { agents, removed, panel, state: () => state }
}

describe('closing over the shared work-loss check', () => {
  it('removes without asking for a clean worktree that is merely behind main', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('behind', { project: 'app' })
    repo.commit('main moved on', { 'main.ts': 'theirs\n' })
    const { agents, removed, state } = closing(repo, worktree, 'behind')

    expect(removeQuestionOf(await agents.removePanel('app/behind')).anyway).toBe(false)
    await agents.closeAgent('app/behind')
    expect(removed).toEqual(['app/behind'])
    expect(state().panel).toBeNull()
  })

  it('removes without asking when a merge was redone on main under another commit id', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('redone', { project: 'app' })
    const feature = repo.commit('the feature', { 'feature.ts': 'mine\n' }, worktree)
    repo.commit('main moved on', { 'main.ts': 'theirs\n' })
    runGit(worktree, 'merge', '-q', '--no-ff', '-m', 'merge main into the feature', 'main')
    const mergedHere = repo.head(worktree)
    runGit(repo.root, 'merge', '-q', '--no-ff', '-m', 'redone on main', feature)
    expect(repo.head()).not.toBe(mergedHere)
    expect(runGit(worktree, 'rev-list', '--count', 'main..HEAD').trim()).toBe('1')
    const { agents, removed, state } = closing(repo, worktree, 'redone')

    expect(removeQuestionOf(await agents.removePanel('app/redone')).anyway).toBe(false)
    await agents.closeAgent('app/redone')
    expect(removed).toEqual(['app/redone'])
    expect(state().panel).toBeNull()
  })

  it('asks for a real uncommitted change in the worktree itself', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('dirty', { project: 'app' })
    repo.write({ 'notes.txt': 'not committed\n' }, worktree)
    const { agents, removed, panel } = closing(repo, worktree, 'dirty')

    await agents.closeAgent('app/dirty')
    expect(removed).toEqual([])
    expect(panel().work).toMatchObject({
      changes: [{ path: 'notes.txt', mark: '?' }],
      unique: false,
    })
    expect(removeQuestionOf(panel()).anyway).toBe(true)
  })

  it('asks for a real commit whose content main lacks', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('unique', { project: 'app' })
    repo.commit('the unique work', { 'unique.ts': 'mine\n' }, worktree)
    const { agents, removed, panel } = closing(repo, worktree, 'unique')

    await agents.closeAgent('app/unique')
    expect(removed).toEqual([])
    expect(panel().work).toMatchObject({ changes: [], unique: true })
    const words = removeQuestionOf(panel()).lines.join(' ')
    expect(words).toMatch(/main doesn't have [0-9a-f]{9} \(the unique work\)\./)
    expect(words).toContain('All of it is kept: bring it back from the to-do list.')
    expect(removeQuestionOf(panel()).anyway).toBe(true)
  })
})
