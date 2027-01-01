import { type AgentMark, IDLE_REASON, type Task, type TaskState, type Workspace } from '@tade/core'
import { projector, reachOf } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { awayCollections } from '../../src/away.ts'
import { type Beatable, beatParts } from '../../src/wire/web-beat.ts'

// **What a phone draws beside an agent is what the window draws beside it.**
// The away view used to draw `deriveState`'s state, and fold `finished` out of
// the last five hundred journal lines: an agent that said it was done an hour
// ago, idle at its prompt, was `blocked` there — a violet `◆` among the work
// wanting you — while the window drew it `✓`. These hold the one rule
// (`markOf`) across the wire, and the page's drawing of it to the window's.

const NOW = Date.parse('2026-10-12T22:30:00.000Z')

function taskAt(id: string, state: TaskState, reason: string): Task {
  return {
    id,
    project: 'app',
    branch: `tade/${id}`,
    worktree: '/nowhere',
    created: new Date(NOW - 3_600_000).toISOString(),
    state,
    reason,
    stalled: false,
    git: null,
    agents: [],
    lanes: [],
  } as unknown as Task
}

function worldOf(tasks: readonly Task[]): Workspace {
  return {
    generatedAt: new Date(NOW).toISOString(),
    projects: [{ name: 'app', root: '/nowhere', brief: null, untracked: [], tasks: [...tasks] }],
    elsewhere: [],
    warnings: [],
  } as unknown as Workspace
}

/** A window whose recent journal has nothing in it and whose whole-journal folds say `finished`. */
function held(finished: readonly string[], marks?: ReadonlyMap<string, AgentMark>): Beatable {
  return {
    rootLines: [],
    overrideLines: [],
    pending: [],
    seenActions: () => null,
    spendToday: () => ({ byTask: {}, byModel: {} }),
    queued: [],
    queueFacts: () => ({
      tasks: new Map(),
      finished: new Map(
        finished.map((task) => [
          task,
          { at: new Date(NOW).toISOString(), by: 'agent', summary: 'done' },
        ]),
      ),
      events: [],
      now: NOW,
    }),
    notes: () => [],
    plans: [],
    titles: {},
    tasks: [],
    ...(marks === undefined ? {} : { marks }),
    machineUpSince: null,
    spendSince: null,
    checks: null,
  }
}

const notSteerable = () => ({ how: null, why: 'nothing here' })

function rows(world: Workspace, live: Beatable) {
  const made = awayCollections(beatParts(live, world, notSteerable))
  const reach = reachOf({ id: 'aaaaaaaaaaaaaaaa' })
  const lifetime = { epoch: 'e', rev: 0, openedAt: NOW }
  return projector({ ...made, talk: null, reach, lifetime }, NOW).snapshot().tasks
}

describe('an agent’s state on the away view', () => {
  it('is done when the journal says so, however long ago, and never wants you', () => {
    const world = worldOf([
      taskAt('app/finished', 'blocked', IDLE_REASON),
      taskAt('app/idle', 'blocked', IDLE_REASON),
      taskAt('app/stuck', 'blocked', 'turn ended with 2 uncommitted files'),
      taskAt('app/working', 'working', 'turning'),
      taskAt('app/review', 'review', 'review open'),
    ])
    // `task_done` is in no recent line — only the whole journal's fold has it.
    const by = new Map(rows(world, held(['app/finished'])).map((row) => [row.id, row]))
    expect(by.get('app/finished')?.mark).toBe('done')
    expect(by.get('app/finished')?.finished).toBe(true)
    expect(by.get('app/finished')?.wantsYou).toBe(false)
    // In words too: never `agent idle, waiting for input` beside a ✓.
    expect(by.get('app/finished')?.reason).toBe('finished')
    expect(by.get('app/idle')?.reason).toBe(IDLE_REASON)
    expect(by.get('app/idle')?.mark).toBe('idle')
    expect(by.get('app/stuck')?.mark).toBe('needs-you')
    expect(by.get('app/stuck')?.wantsYou).toBe(true)
    expect(by.get('app/working')?.mark).toBe('working')
    // Its turn over with nothing saying it is finished: stopped, never done —
    // a phone drawing it `✓` would offer to clear away unfinished work.
    expect(by.get('app/review')?.mark).toBe('stopped')
    expect(by.get('app/review')?.finished).toBe(false)
    // `deriveState`'s answer is still carried as itself, and drawn by nothing.
    expect(by.get('app/finished')?.state).toBe('blocked')
  })

  it('is the window’s own mark where the window drew one', () => {
    const world = worldOf([taskAt('app/held', 'queued', 'waiting to start')])
    // Held queued work is a decision nobody has made: the window's pane knows
    // that and the bare task does not, so the window's answer is the one carried.
    const marks = new Map<string, AgentMark>([['app/held', 'needs-you']])
    const [row] = rows(world, held([], marks))
    expect(row?.mark).toBe('needs-you')
    expect(row?.wantsYou).toBe(true)
  })
})
