import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState, type TaskSnapshot, withTasks } from '../../src/model.ts'
import { drawPanel, type PanelContext } from '../../src/panels/context.ts'
import { type ConfirmRemovePanel, confirmRemovePanel } from '../../src/panels/small/state.ts'
import { panelClick, panelKey } from '../../src/panels.ts'
import { COLOUR } from '../../src/skin.ts'
import { Agents, type AgentsDeps } from '../../src/wire/agents.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { hiding } from './hiding.ts'

// The `×` beside an agent. An agent stopped before it finished drew the same
// `✓` as one that had, and a press of its `×` removed it in one go, as if it
// were done: unfinished agents were closed by mistake that way, forty of them
// running at once. So only a finished one (`task_done`) goes in one press;
// any other is asked about, saying it is not finished and offering what was
// probably meant — pick it back up, or say it is finished.
//
// Over a stubbed client, as `reopen.test.ts` is: what is under test is which
// of the window's rules fires on a press, not the workbench's removal.

const TASK = 'app/refunds'

function windowWith(
  task: Partial<TaskSnapshot>,
  workspace: 'checkout' | 'worktree' = 'checkout',
  /** Whether a gate holds its finish until it has looked (`Live.holdsFinish`). */
  held = false,
) {
  let state: AppState = withTasks(initialState(), [
    { task: TASK, state: 'review', branch: 'tade/refunds', lane: null, ...task },
  ])
  const asked: string[] = []
  const client = {
    stopAgent: async (one: string) => {
      asked.push(`stop ${one}`)
    },
    offMainSaid: async () => null,
    removeTask: async (req: { task: string }) => {
      asked.push(`remove ${req.task}`)
      return { removed: true, branchDeleted: true }
    },
    markDone: async (one: string, by: { by: string }) => {
      asked.push(`done ${one} by ${by.by}`)
    },
    reopenAgent: async (req: { task: string }) => {
      asked.push(`reopen ${req.task}`)
      return {}
    },
    runs: () => [],
    lane: () => null,
    lanes: () => [],
    // No live lane, but its original start is still in the journal.
    events: async () => [{ type: 'run_started', task: TASK }],
    resumeOf: () => ({ shown: true }),
  }
  const looked = state.panes.map((pane) => ({ task: pane.task, state: pane.state }) as TaskSnapshot)
  const live = Object.assign(
    hiding(() => looked),
    {
      factsOf: () => ({ project: 'app', branch: 'tade/refunds', ahead: 0, workspace, links: [] }),
      worktreeOf: () => (workspace === 'checkout' ? '/repos/app' : '/worktrees/app-refunds'),
      baseOf: () => 'main',
      changes: () => [],
      events: [],
      queueFacts: () => ({ finished: new Map() }),
      holdsFinish: (one: string) => held && one === TASK,
      refresh: async () => {},
    },
  )
  const wire = {
    opts: { client, config: ConfigSchema.parse({ projects: { app: { root: '/repos/app' } } }) },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live,
    now: () => 0,
    openedAt: 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const agents = new Agents(wire, {
    closesWhenDone: () => false,
    there: () => null,
    loss: async () => ({
      branch: 'tade/refunds',
      base: 'main',
      dirty: [],
      xy: {},
      unique: false,
      commits: [],
      problem: null,
    }),
  } as unknown as AgentsDeps)
  const asking = (): ConfirmRemovePanel => {
    const panel = state.panel
    if (panel?.kind !== 'confirm-remove') throw new Error('nothing was asked')
    return panel
  }
  return { agents, asked, asking, state: () => state }
}

const STOPPED = { reason: 'agent stopped: its work is in the checkout' }

describe('the × beside an agent', () => {
  it('removes a finished one in one press, as it always did', async () => {
    const { agents, asked, state } = windowWith({
      ...STOPPED,
      finished: { by: 'agent', summary: 'Charges once' },
    })
    await agents.closeAgent(TASK)
    expect(asked).toEqual([`stop ${TASK}`, `remove ${TASK}`])
    expect(state().panel).toBeNull()
  })

  it('asks about one that stopped before it finished, and removes nothing until answered', async () => {
    const { agents, asked, asking } = windowWith(STOPPED)
    await agents.closeAgent(TASK)
    expect(asked).toEqual([])
    const panel = asking()
    // Said as not finished, and its work said to be the checkout's, which stays.
    expect(panel.unfinished).toEqual({ said: 'stopped · not finished', running: false })
    expect(panel.shared).toBe(true)
    expect(panel.field).toBe('keep')
  })

  it('asks about one still running, offering no resume for what has not stopped', async () => {
    const { agents, asking } = windowWith({ state: 'working', lane: `${TASK}/agent` })
    await agents.closeAgent(TASK)
    expect(asking().unfinished).toMatchObject({ running: true })
  })

  it('asks about one that failed, and about one in a worktree with nothing unmerged', async () => {
    for (const [task, workspace] of [
      [{ state: 'failed', reason: 'agent exited with code 1' }, 'checkout'],
      [{ state: 'review', reason: '1 commit ahead, tests green' }, 'worktree'],
    ] as const) {
      const { agents, asked, asking } = windowWith(task, workspace)
      await agents.closeAgent(TASK)
      expect(asked).toEqual([])
      expect(asking().unfinished?.said).toContain(task.reason)
    }
  })

  it('picks it back up where it left off when that is the answer, and removes nothing', async () => {
    const { agents, asked, asking, state } = windowWith(STOPPED)
    await agents.closeAgent(TASK)
    const answered = panelClick(asking(), 'resume')
    expect(answered).toMatchObject({ submit: true, choice: 'resume' })
    await agents
      .submits()
      ['confirm-remove']?.(answered.panel as ConfirmRemovePanel, answered.choice)
    expect(asked).toEqual([`reopen ${TASK}`])
    expect(state().panel).toBeNull()
    expect(state().notice).toContain(`opened ${TASK} where it left off`)
  })

  it('marks it finished when that is the answer, and keeps it', async () => {
    const { agents, asked, asking, state } = windowWith(STOPPED)
    await agents.closeAgent(TASK)
    const answered = panelClick(asking(), 'finish')
    await agents
      .submits()
      ['confirm-remove']?.(answered.panel as ConfirmRemovePanel, answered.choice)
    expect(asked).toEqual([`done ${TASK} by you`])
    expect(state().panel).toBeNull()
    expect(state().notice).toBe(`${TASK} is finished`)
  })

  it('says it is finished where a gate held it, since their word ends that, from the question and the menu', async () => {
    const said = `${TASK} is finished`
    const { agents, asked, asking, state } = windowWith(STOPPED, 'checkout', true)
    await agents.closeAgent(TASK)
    const answered = panelClick(asking(), 'finish')
    await agents
      .submits()
      ['confirm-remove']?.(answered.panel as ConfirmRemovePanel, answered.choice)
    expect(asked).toEqual([`done ${TASK} by you`])
    expect(state().panel).toBeNull()
    expect(state().notice).toBe(said)

    const menu = windowWith(STOPPED, 'checkout', true)
    await menu.agents.fromTaskMenu(TASK, 'mark-done')
    expect(menu.asked).toEqual([`done ${TASK} by you`])
    expect(menu.state().notice).toBe(said)
  })

  it('removes it anyway when that is the answer', async () => {
    const { agents, asked, asking } = windowWith(STOPPED)
    await agents.closeAgent(TASK)
    const answered = panelClick(asking(), 'remove')
    expect(answered.choice).toBeUndefined()
    await agents
      .submits()
      ['confirm-remove']?.(answered.panel as ConfirmRemovePanel, answered.choice)
    expect(asked).toEqual([`stop ${TASK}`, `remove ${TASK}`])
  })

  it('walks every answer by key, keep first, and enter on keep loses nothing', async () => {
    const { agents, asking } = windowWith(STOPPED)
    await agents.closeAgent(TASK)
    let panel = asking()
    const seen: string[] = [panel.field]
    for (let i = 0; i < 4; i++) {
      panel = panelKey(panel, 'tab', '').panel as ConfirmRemovePanel
      seen.push(panel.field)
    }
    expect(seen).toEqual(['keep', 'resume', 'finish', 'remove', 'keep'])
    expect(panelKey(panel, 'enter', '').panel).toBeNull()
    // Running, there is nothing to pick back up: the walk skips it.
    const running = { ...asking(), unfinished: { said: 'working', running: true } }
    expect((panelKey(running, 'tab', '').panel as ConfirmRemovePanel).field).toBe('finish')
    // And an answer the question does not offer is not one a click can give.
    expect(panelClick(running, 'resume').submit).toBeFalsy()
  })
})

describe('the question the × asks of an unfinished agent', () => {
  const drawn = (panel: ConfirmRemovePanel): string =>
    drawPanel(panel, {
      width: 110,
      height: 30,
      skin: COLOUR,
      pointer: { hover: null, pressed: null },
      changes: [{ mark: 'M', path: 'src/everyones.ts' }],
      ahead: null,
      branch: null,
      base: null,
    } as unknown as PanelContext)
      .panel.rows.map((row) => stripTerminalSequences(row))
      .join('\n')

  it('says it is not finished, offers what was meant, and removes only anyway', () => {
    const text = drawn(
      confirmRemovePanel(TASK, null, {
        unfinished: { said: 'stopped · not finished', running: false },
        shared: true,
      }),
    )
    expect(text).toContain('Nothing has said it is finished:')
    expect(text).toContain('stopped · not finished')
    for (const answer of ['Keep it', 'Resume', 'Mark finished', 'Remove anyway'])
      expect(text).toContain(answer)
    // The shared checkout's changes are everyone's, and it stays.
    expect(text).not.toContain('src/everyones.ts')
    expect(text).toContain("Its work is in the project's checkout, which stays.")
    expect(text).not.toContain('Deletes the worktree')
  })

  it('offers no resume for one still running', () => {
    const text = drawn(
      confirmRemovePanel(TASK, null, { unfinished: { said: 'working', running: true } }),
    )
    expect(text).toContain('Mark finished')
    expect(text).not.toContain('Resume')
  })

  it('asks a finished one nothing of the sort', () => {
    const text = drawn(confirmRemovePanel(TASK))
    expect(text).not.toContain('Nothing has said it is finished')
    expect(text).not.toContain('Mark finished')
  })
})
