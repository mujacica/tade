import { homedir } from 'node:os'
import { noSpend, type TadeEvent, type Task, type Workspace } from '@tade/core'
import { projector, reachOf } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { awayCollections } from '../../src/away.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { type Beatable, beatParts, type Held, vitalsOf } from '../../src/wire/web-beat.ts'

// **What the window says over and under an agent's lane, on its row** — its
// model, thinking and context in the header, its sign-in on the rule, and its
// working time and tokens under the box — so the away view draws the agent as
// the window does, out of what the window already holds.

const NOW = Date.parse('2026-12-19T09:00:00.000Z')
const WORK = `${homedir()}/code/tade`
const TASK = 'tade/empty-state-animated-tade-mark'

function world(): Workspace {
  const task = {
    id: TASK,
    project: 'tade',
    branch: 'main',
    worktree: WORK,
    created: new Date(NOW - 3_600_000).toISOString(),
    state: 'working',
    reason: 'agent running',
    stalled: false,
    git: null,
    agents: [],
    lanes: [],
  } as unknown as Task
  return {
    generatedAt: new Date(NOW).toISOString(),
    projects: [{ name: 'tade', root: WORK, brief: null, untracked: [], tasks: [task] }],
    elsewhere: [],
    warnings: [],
  } as unknown as Workspace
}

const started = {
  seq: 1,
  ts: new Date(NOW - 3_000_000).toISOString(),
  type: 'run_started',
  urgency: 'notable',
  task: TASK,
  lane: null,
  run: `${TASK}/agent`,
  detail: { harness: 'durable', model: 'claude-opus-5-5', account: 'personal' },
} as unknown as TadeEvent

function held(over: Partial<Beatable> = {}): Beatable {
  return {
    rootLines: [],
    overrideLines: [],
    pending: [],
    seenActions: () => null,
    spendToday: () => ({ byTask: {}, byModel: {} }),
    queued: [],
    queueFacts: () => ({ tasks: new Map(), finished: new Map(), events: [started], now: NOW }),
    notes: () => [],
    plans: [],
    titles: {},
    tasks: [],
    machineUpSince: null,
    spendSince: null,
    checks: null,
    ...over,
  }
}

function rowFor(live: Beatable) {
  const made = awayCollections(beatParts(live, world(), () => ({ how: null, why: 'none' })))
  const reach = reachOf({ id: 'dev_7f3a9c21' })
  const lifetime = { epoch: 'e', rev: 0, openedAt: NOW }
  const [row] = projector({ ...made, talk: null, reach, lifetime }, NOW).snapshot().tasks
  if (row === undefined) throw new Error('no row')
  return row
}

const spend = {
  ...noSpend(),
  input: 3_000_000,
  output: 78_000,
  cacheRead: 900_000,
  cacheWrite: 100_000,
  tokens: 4_078_000,
  usd: 0.62,
  usdExact: 0.62,
  hasCost: true,
}

const wire = (planUsage: unknown[] = []) =>
  ({ now: () => NOW, opts: { client: { planUsage: () => planUsage } } }) as unknown as Wiring

function live(): Held {
  return {
    vitals: () => ({
      model: 'claude-opus-5-5',
      thinking: 'high',
      contextPercent: 62,
      contextTokens: 124_000,
    }),
    workedByTask: () => new Map([[TASK, { ms: 910_000, unknown: false, since: NOW - 36_000 }]]),
    spendByTask: () => new Map([[TASK, spend]]),
    runByTask: () =>
      new Map([[TASK, { since: NOW - 252_000, until: null, stateSince: NOW - 252_000 }]]),
  } as unknown as Held
}

describe('what the window says of an agent, on its row', () => {
  it('crosses its model, thinking, context, working time and tokens as its lane counts them', () => {
    const row = rowFor(held({ vitals: vitalsOf(wire(), live()) }))
    expect(row.vitals).toEqual({
      model: 'claude-opus-5-5',
      thinking: 'high',
      context: { tokens: 124_000, percent: 62 },
      account: { label: '@personal', left: null },
      worked: { ms: 910_000, unknown: false, since: new Date(NOW - 36_000).toISOString() },
      // Cache reads and writes are input, as the lane's `↑ 4.0M` counts them.
      tokens: { input: 4_000_000, output: 78_000 },
      row: {
        spend: {
          usd: 0.62,
          usdExact: 0.62,
          usdEstimated: 0,
          usdListed: 0,
          usdAtList: 0,
          usdOnPlan: 0,
          tokens: 4_078_000,
          tokensOnPlan: 0,
          tokensUnpriced: 0,
          tokensOnPlanUnrated: 0,
          tokensAtListUnrated: 0,
          hasCost: true,
        },
        run: {
          since: new Date(NOW - 252_000).toISOString(),
          until: null,
          stateSince: new Date(NOW - 252_000).toISOString(),
        },
      },
    })
  })

  it('says what is left of the sign-in’s plan as the rule’s chip says it', () => {
    const usage = [
      {
        harness: 'durable',
        account: 'personal',
        can: { windows: true },
        pays: 'plan',
        why: null,
        said: {
          at: NOW - 60_000,
          windows: [{ label: '7d', used: 44, resetsAt: NOW + 86_400_000 }],
        },
      },
    ]
    const row = rowFor(held({ vitals: vitalsOf(wire(usage), live()) }))
    expect(row.vitals?.account).toEqual({
      label: '@personal',
      left: { percent: 56, window: '7d', atMost: false, ago: null },
    })
  })

  it('is not said where the window has nothing to say, and nought is never made up', () => {
    expect(rowFor(held()).vitals).toBeUndefined()
    const none = { vitals: () => null, workedByTask: () => null, spendByTask: () => null }
    const row = rowFor(held({ vitals: vitalsOf(wire(), none as unknown as Held) }))
    expect(row.vitals).toMatchObject({
      model: null,
      thinking: null,
      context: { tokens: null, percent: null },
      worked: null,
      tokens: null,
    })
  })
})
