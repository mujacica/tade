import { ConfigSchema, WORKTREE_MISSING } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  type AppState,
  focusTask,
  initialState,
  type TaskSnapshot,
  withTasks,
} from '../../src/model.ts'
import { Agents, type AgentsDeps } from '../../src/wire/agents.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { hiding } from './hiding.ts'

// The window opening an agent again by itself — `reopenStopped`, for the agent
// in front of you that stopped — and the promise beside it: an agent stopped
// on purpose is never started again behind your back.
//
// Closing an agent is stopping one on purpose, and it broke that promise
// (TADE-2): the window stopped the agent, git took its worktree away, and a
// look taken while git was still at it listed the task one more time — failed,
// "worktree missing", in front of you, with no lane. That is exactly an agent
// that stopped, so the window opened it again, in a folder that was gone.
// Removed from anywhere else — the orchestrator, the CLI — the window has no
// close of its own to remember, so the reason is what says there is nowhere
// to open it (`WORKTREE_MISSING`).
//
// Over a stubbed workbench rather than a real one, because what is under test
// is which of the window's own rules fires on a look it was handed — and a look
// that lands after the worktree is gone is a race a real window cannot be made
// to lose on cue.

const TASK = 'app/refunds'

/** One task, in front of you, failed with no lane: its agent exited, unless `reason` says otherwise. */
function windowWith(
  opts: {
    reason?: string
    limit?: number
    running?: string[]
    lost?: boolean
    closing?: boolean
    finished?: boolean
  } = {},
) {
  let state: AppState = focusTask(
    withTasks(initialState(), [
      {
        task: TASK,
        state: 'failed',
        reason: opts.reason ?? 'agent exited with code 1',
        branch: 'tade/refunds',
        lane: null,
        ...(opts.finished ? { finished: { by: 'agent', summary: 'wrote it' } } : {}),
      },
    ]),
    TASK,
  )
  const asked: string[] = []
  const client = {
    stopAgent: async (task: string) => {
      asked.push(`stop ${task}`)
    },
    offMainSaid: async () => null,
    removeTask: async (req: { task: string }) => {
      asked.push(`remove ${req.task}`)
      return { removed: true, branchDeleted: true }
    },
    reopenAgent: async (req: {
      task: string
      cwd: string
      pastLimit?: boolean
      back?: boolean
    }) => {
      asked.push(`reopen ${req.task} in ${req.cwd}${req.back ? ', as Tade itself' : ''}`)
      if (req.pastLimit !== true) throw new Error('refused')
      if (reopenFails) throw new Error('the harness would not start')
      return {}
    },
    runs: () => (opts.running ?? []).map((task) => ({ task })),
    events: async () => [{ type: 'run_started', task: TASK }],
    lane: () => (opts.lost ? { lost: true } : null),
    resumeOf: () => ({ shown: true }),
    lanes: () =>
      opts.lost
        ? [{ id: `${TASK}/agent`, task: TASK, kind: 'agent', alive: false, lost: true }]
        : [],
  }
  let reopenFails = false
  const looked = state.panes.map((pane) => ({ task: pane.task, state: pane.state }) as TaskSnapshot)
  const live = Object.assign(
    hiding(() => looked),
    {
      factsOf: () => ({
        project: 'app',
        branch: 'tade/refunds',
        ahead: 0,
        workspace: 'worktree',
        links: [],
      }),
      worktreeOf: () => '/worktrees/app-refunds',
      changes: () => [],
      events: [],
      queueFacts: () => ({ finished: new Map() }),
      // The look this hands back is the one already taken: the task still on it.
      refresh: async () => {},
    },
  )
  const wire = {
    opts: {
      client,
      config: ConfigSchema.parse({
        projects: {
          app: {
            root: '/repos/app',
            ...(opts.limit ? { max_parallel: opts.limit } : {}),
          },
        },
      }),
    },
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
    closesWhenDone: () => opts.closing === true,
    there: () => null,
  } as unknown as AgentsDeps)
  return {
    agents,
    asked,
    notice: () => state.notice,
    panel: () => state.panel,
    failing: () => {
      reopenFails = true
    },
  }
}

/** Whatever `reopenStopped` set going, finished. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('opening an agent again by itself', () => {
  it('opens the agent in front of you that stopped', async () => {
    // The rule itself, so the one below is about closing and not about a
    // window that never reopens anything.
    const { agents, asked } = windowWith()
    agents.reopenStopped()
    await settled()
    expect(asked).toEqual([`reopen ${TASK} in /worktrees/app-refunds`])
  })

  it('never opens one it closed, though a look taken mid-removal still lists it', async () => {
    const { agents, asked, panel } = windowWith()
    // Not finished, so `×` asks first; removing it anyway is the close.
    await agents.closeAgent(TASK)
    const asking = panel()
    if (asking?.kind !== 'confirm-remove') throw new Error('closing it asked nothing')
    await agents.removeTask(asking)
    agents.reopenStopped()
    await settled()
    expect(asked).toEqual([`stop ${TASK}`, `remove ${TASK}`])
  })

  it('never opens one removed from outside the window, read mid-removal as its worktree gone', async () => {
    // The orchestrator or the CLI took it away: no close here to remember,
    // and a look between git removing the worktree and the task file going.
    const { agents, asked } = windowWith({ reason: WORKTREE_MISSING })
    agents.reopenStopped()
    await settled()
    expect(asked).toEqual([])
  })

  it('leaves a stopped one shut in a project at its limit, saying so once', async () => {
    // Looking at an agent is not asking for it, and the refusal would be about
    // a start nobody made.
    const { agents, asked, notice } = windowWith({ limit: 1, running: ['app/search'] })
    agents.reopenStopped()
    agents.reopenStopped()
    await settled()
    expect(asked).toEqual([])
    expect(notice()).toContain('app is at its limit')
    expect(notice()).not.toContain('already has')
  })

  it('opens one the closure stopped whatever the limit, and a press whatever the limit', async () => {
    const lost = windowWith({ limit: 1, running: ['app/search'], lost: true })
    lost.agents.reopenStopped()
    await settled()
    expect(lost.asked).toEqual([`reopen ${TASK} in /worktrees/app-refunds`])

    const pressed = windowWith({ limit: 1, running: ['app/search'] })
    await pressed.agents.openAgent(TASK)
    expect(pressed.asked).toEqual([`reopen ${TASK} in /worktrees/app-refunds`])
    expect(pressed.notice()).toContain('opened app/refunds where it left off')
  })

  it('does not open one in front of you that finished, however its state reads', async () => {
    // Nothing committed and its lane closed reads `failed`, which is what
    // finishing a document looks like: opening it would undo the close.
    const { agents, asked } = windowWith({ finished: true })
    agents.reopenStopped()
    await settled()
    expect(asked).toEqual([])
  })

  it('says it was Tade that brought one back, and never says so of a press', async () => {
    // `back` on the start is what keeps a finish standing across a restart: read as
    // somebody opening it again, a finished agent was never owed a close after.
    const lost = windowWith({ lost: true })
    lost.agents.reopenLost()
    await settled()
    expect(lost.asked).toEqual([`reopen ${TASK} in /worktrees/app-refunds, as Tade itself`])

    const pressed = windowWith()
    await pressed.agents.openAgent(TASK)
    expect(pressed.asked).toEqual([`reopen ${TASK} in /worktrees/app-refunds`])
  })

  it('does not bring back one that is owed closing because it finished', async () => {
    const { agents, asked } = windowWith({ lost: true, closing: true })
    expect(agents.comingBack()).toEqual([])
    agents.reopenLost()
    await settled()
    expect(asked).toEqual([])
  })

  it('counts a lost agent as coming from before it is sent for until it has come or failed', async () => {
    const { agents, failing } = windowWith({ limit: 1, lost: true })
    expect(agents.comingBack()).toEqual([TASK])
    failing()
    agents.reopenLost()
    // On its way, and only in the one list.
    expect(agents.comingBack()).toEqual([TASK])
    await settled()
    await settled()
    // It did not come back, so it is not holding the room any more.
    expect(agents.comingBack()).toEqual([])
  })

  it('tells extensions a lane is lost only while the window is opening it again', async () => {
    // The lane keeps its `lost` mark in the registry until it is opened,
    // closed or relaunched; one the window leaves shut is gone to an
    // extension, or jev's sweep waits on `task_done` for a finding about it.
    const lostLane = { id: `${TASK}/agent`, task: TASK, kind: 'agent', pid: null, alive: false }
    const window = { pid: 1, lanes: () => [{ ...lostLane, lost: true }] }
    const lostOf = (agents: Agents) =>
      agents.forExtensions(window as never).lanes()[0]?.lost === true

    const coming = windowWith({ lost: true, limit: 1 })
    expect(lostOf(coming.agents)).toBe(true)
    coming.failing()
    coming.agents.reopenLost()
    expect(lostOf(coming.agents)).toBe(true)
    await settled()
    await settled()
    // The reopen failed: nothing is bringing it back.
    expect(lostOf(coming.agents)).toBe(false)

    // Owed a close because it finished: never opened again at all.
    const closing = windowWith({ lost: true, closing: true })
    expect(lostOf(closing.agents)).toBe(false)
    expect(closing.agents.forExtensions(window as never).lanes()).toEqual([lostLane])
  })
})
