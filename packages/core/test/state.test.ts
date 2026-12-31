import { describe, expect, it } from 'vitest'
import { inLaneReason } from '../src/in-lane.ts'
import type {
  AgentSignal,
  BackgroundWork,
  GitSnapshot,
  TaskState,
  TestSignal,
} from '../src/model.ts'
import { deriveState, type ProbeBundle } from '../src/state.ts'

const NOW = Date.parse('2026-09-11T12:00:00Z')
const MIN = 60_000

function git(over: Partial<GitSnapshot> = {}): GitSnapshot {
  return {
    branch: 'tade/x',
    head: 'a'.repeat(40),
    headSubject: 'wip',
    headTime: NOW - 10 * MIN,
    dirty: [],
    xy: {},
    ahead: 0,
    behind: 0,
    baseRef: 'main',
    mergedIntoBase: false,
    upstreamGone: false,
    pr: null,
    ...over,
  }
}

const files = (n: number) => Array.from({ length: n }, (_, i) => `f${i}.ts`)

function lane(over: Partial<AgentSignal> = {}): AgentSignal {
  return {
    source: 'lane',
    provider: 'claude-code',
    sessionId: 's1',
    alive: true,
    lastActivityAt: NOW - 1 * MIN,
    turn: 'running',
    pendingPermissions: [],
    consecutiveFailures: 0,
    exitCode: null,
    ...over,
  }
}

// Work an agent left running, as the claude adapter reads it out of a real
// transcript (`harnesses/claude/test/outstanding.test.ts` holds the shapes).
const command = (id: string): BackgroundWork => ({ kind: 'command', id, until: null })
const helper = (id: string): BackgroundWork => ({ kind: 'helper', id, until: null })
const call = (id: string): BackgroundWork => ({ kind: 'call', id, until: null })
const watch = (id: string, until: number | null): BackgroundWork => ({ kind: 'watch', id, until })
const wakeup = (until: number): BackgroundWork => ({ kind: 'wakeup', id: 'wakeup', until })

function adopted(over: Partial<AgentSignal> = {}): AgentSignal {
  return lane({ source: 'adopted', alive: null, ...over })
}

interface Case {
  name: string
  git?: GitSnapshot | null
  agents?: AgentSignal[]
  parked?: boolean
  tests?: TestSignal
  want: TaskState
  reason?: RegExp
  stalled?: boolean
  unread?: string
  refused?: string
  stuck?: string
  swept?: boolean
}

const REFUSED = 'model calls refused: the anthropic route has no key on this node'
const STUCK = 'Tade stopped its model calls: this task has made 400 model calls'

const cases: Case[] = [
  // --- model calls refused for want of a credential: busy-looking, and stuck (ipax, 12 Dec 2026)
  {
    name: 'a running agent whose model calls are refused waits on a person',
    agents: [lane({ turn: 'running' })],
    refused: REFUSED,
    want: 'blocked',
    reason: /^model calls refused: the anthropic route has no key/,
  },
  {
    name: 'an agent a node would not launch for want of a key is held, not queued',
    refused: REFUSED,
    want: 'blocked',
    reason: /no key on this node/,
  },
  { name: 'parked wins over refused', refused: REFUSED, parked: true, want: 'parked' },
  {
    name: 'merged wins over refused',
    git: git({ mergedIntoBase: true }),
    refused: REFUSED,
    want: 'merged',
  },
  {
    name: 'a running agent whose liveness says it is stuck waits on a person',
    agents: [lane({ turn: 'running' })],
    stuck: STUCK,
    want: 'blocked',
    reason: /^Tade stopped its model calls: this task has made 400 model calls$/,
  },
  // --- no agent ever attached
  { name: 'fresh worktree, nothing happened', want: 'queued' },
  { name: 'fresh worktree, behind base', git: git({ behind: 5 }), want: 'queued' },
  {
    name: 'hand edits, no agent',
    git: git({ dirty: files(2) }),
    want: 'working',
    reason: /2 uncommitted/,
  },
  { name: 'commits ahead, clean, no agent', git: git({ ahead: 3 }), want: 'review' },
  {
    name: 'commits ahead, dirty, no agent',
    git: git({ ahead: 3, dirty: files(1) }),
    want: 'working',
  },
  {
    name: 'commits ahead, clean, tests failing, no agent',
    git: git({ ahead: 3 }),
    tests: 'fail',
    want: 'queued',
  },
  { name: 'ahead unknown (no base)', git: git({ ahead: null }), want: 'queued' },

  // --- terminal and override states
  { name: 'review merged', git: git({ pr: { state: 'merged', url: 'u' } }), want: 'merged' },
  { name: 'fast-forward merged into base', git: git({ mergedIntoBase: true }), want: 'merged' },
  {
    name: 'merged beats a live blocked agent',
    git: git({ mergedIntoBase: true }),
    agents: [lane({ pendingPermissions: ['bash: rm'] })],
    want: 'merged',
  },
  { name: 'merged beats parked', git: git({ mergedIntoBase: true }), parked: true, want: 'merged' },
  { name: 'parked, idle', parked: true, want: 'parked' },
  {
    name: 'parked beats a live working agent',
    parked: true,
    agents: [lane()],
    want: 'parked',
  },
  {
    name: 'parked beats a pending permission',
    parked: true,
    agents: [lane({ pendingPermissions: ['bash: ls'] })],
    want: 'parked',
  },
  { name: 'worktree missing', git: null, want: 'failed', reason: /worktree missing/ },
  // --- a finished task's worktree the disk sweep took, its branch merged and kept
  {
    name: 'a worktree the sweep took is merged, not missing',
    git: null,
    swept: true,
    want: 'merged',
    reason: /worktree cleaned up/,
  },
  {
    name: 'merged beats parked for a swept one too',
    git: null,
    swept: true,
    parked: true,
    want: 'merged',
  },
  {
    name: 'a swept mark says nothing once git can look again',
    git: git({ dirty: files(1) }),
    swept: true,
    want: 'working',
  },
  {
    name: 'worktree deleted under a live run',
    git: null,
    agents: [lane()],
    want: 'failed',
  },
  // A look git could not answer is not a worktree that is gone.
  {
    name: 'git could not look, agent running',
    git: null,
    unread: 'git took longer than 5s',
    agents: [lane()],
    want: 'working',
    reason: /^agent running$/,
  },
  {
    name: 'git could not look, nothing started',
    git: null,
    unread: 'git exited 128: fatal: clean filter failed',
    want: 'queued',
  },
  {
    name: 'git could not look, agent stopped cleanly',
    git: null,
    unread: 'git took longer than 5s',
    agents: [lane({ alive: false, exitCode: 0 })],
    want: 'review',
    reason: /git could not look/,
  },
  {
    name: 'git could not look, agent exited non-zero',
    git: null,
    unread: 'git took longer than 5s',
    agents: [lane({ alive: false, exitCode: 1 })],
    want: 'failed',
    reason: /exited with code 1/,
  },
  {
    name: 'git could not look, last look that could stands',
    git: git({ dirty: files(2) }),
    unread: 'git took longer than 5s',
    agents: [lane()],
    want: 'working',
    reason: /2 files touched/,
  },
  {
    name: 'review closed unmerged, clean ahead',
    git: git({ ahead: 2, pr: { state: 'closed', url: 'u' } }),
    want: 'review',
  },
  {
    name: 'review open, clean ahead, no agent',
    git: git({ ahead: 2, pr: { state: 'open', url: 'u' } }),
    want: 'review',
  },
  {
    name: 'upstream gone is not merged',
    git: git({ upstreamGone: true, ahead: 1 }),
    want: 'review',
  },

  // --- blocked
  {
    name: 'live lane with a permission request',
    agents: [lane({ pendingPermissions: ['bash: npm i stripe@15'] })],
    want: 'blocked',
    reason: /npm i stripe@15/,
  },
  {
    name: 'two pending requests are both counted',
    agents: [lane({ pendingPermissions: ['a', 'b'] })],
    want: 'blocked',
    reason: /\+1 more/,
  },
  {
    name: 'pending request on a dead lane is ignored',
    agents: [lane({ alive: false, pendingPermissions: ['bash: x'], exitCode: 0 })],
    git: git({ ahead: 1 }),
    want: 'review',
  },
  {
    name: 'a question up in its lane is asked of you, though its turn runs on',
    agents: [lane({ upInLane: { kind: 'question', says: 'Which colour?' } })],
    want: 'blocked',
    reason: /^asks you: Which colour\?$/,
  },
  {
    name: 'its harness’s yes/no up in its lane wants permission',
    agents: [lane({ upInLane: { kind: 'permission', says: 'Bash: rm -rf build' } })],
    want: 'blocked',
    reason: /^wants permission: Bash: rm -rf build$/,
  },
  {
    name: 'a plan up in its lane is asked of you',
    agents: [lane({ upInLane: { kind: 'plan', says: 'a plan to approve' } })],
    want: 'blocked',
    reason: /^asks you: a plan to approve$/,
  },
  {
    name: 'Tade’s own approval is said before what is up in a lane',
    agents: [
      lane({
        pendingPermissions: ['bash: npm i stripe@15'],
        upInLane: { kind: 'question', says: 'Which colour?' },
      }),
    ],
    want: 'blocked',
    reason: /^wants approval: bash: npm i stripe@15$/,
  },
  {
    name: 'what is up in a dead lane is nobody’s question',
    agents: [
      lane({ alive: false, exitCode: 0, upInLane: { kind: 'question', says: 'Which colour?' } }),
    ],
    git: git({ ahead: 1 }),
    want: 'review',
  },
  {
    name: 'permission beats looping failures',
    agents: [lane({ pendingPermissions: ['x'], consecutiveFailures: 5 })],
    want: 'blocked',
  },
  {
    name: 'idle agent, nothing changed',
    agents: [lane({ turn: 'idle' })],
    want: 'blocked',
    reason: /waiting for input/,
  },
  {
    name: 'dirty worktree with green tests, agent idle',
    agents: [lane({ turn: 'idle' })],
    git: git({ ahead: 2, dirty: files(1) }),
    tests: 'pass',
    want: 'blocked',
    reason: /1 uncommitted/,
  },
  {
    name: 'idle agent, commits ahead, tests red',
    agents: [lane({ turn: 'idle' })],
    git: git({ ahead: 2 }),
    tests: 'fail',
    want: 'blocked',
    reason: /failing tests/,
  },
  // --- its turn ended with work of its own still running (unsampled, 16 Dec 2026)
  {
    name: 'idle agent with a background command running is working, not waiting',
    agents: [lane({ turn: 'idle', background: [command('buv40t35c')] })],
    want: 'working',
    reason: /^waiting on its background command$/,
  },
  {
    name: 'idle agent waiting on its background tests, dirty, is not blocked on its files',
    agents: [lane({ turn: 'idle', background: [command('b4fz0a8f7')] })],
    git: git({ dirty: files(3) }),
    want: 'working',
    reason: /background command/,
  },
  {
    name: 'idle agent with clean commits and a helper still running is not yet review',
    agents: [lane({ turn: 'idle', background: [helper('a253a77f9228b87e2')] })],
    git: git({ ahead: 2 }),
    tests: 'pass',
    want: 'working',
    reason: /^waiting on its helper agent$/,
  },
  {
    name: 'idle agent with failing tests and its fix still running in the background',
    agents: [lane({ turn: 'idle', background: [call('kv8zvbmt2')] })],
    git: git({ ahead: 1 }),
    tests: 'fail',
    want: 'working',
    reason: /backgrounded tool call/,
  },
  {
    name: 'idle agent with a wakeup still to come is working',
    agents: [lane({ turn: 'idle', background: [wakeup(NOW + 20 * MIN)] })],
    want: 'working',
    reason: /^waiting for its scheduled wakeup$/,
  },
  {
    name: 'idle agent whose wakeup time has passed is waiting for input again',
    agents: [lane({ turn: 'idle', background: [wakeup(NOW - 1 * MIN)] })],
    want: 'blocked',
    reason: /waiting for input/,
  },
  {
    name: 'idle agent whose watch timed out is waiting for input again',
    agents: [lane({ turn: 'idle', background: [watch('bh3atg5dm', NOW - 1)] })],
    want: 'blocked',
    reason: /waiting for input/,
  },
  {
    name: 'idle agent with several things running counts them',
    agents: [
      lane({
        turn: 'idle',
        background: [command('b1'), watch('b2', NOW + MIN), wakeup(NOW - MIN), helper('a3')],
      }),
    ],
    want: 'working',
    reason: /^waiting on 3 background tasks$/,
  },
  {
    name: 'idle agent with nothing left running is waiting for input',
    agents: [lane({ turn: 'idle', background: [] })],
    want: 'blocked',
    reason: /waiting for input/,
  },
  {
    name: 'a question up in its lane is still yours, background work or not',
    agents: [
      lane({
        turn: 'idle',
        background: [command('b1')],
        upInLane: { kind: 'question', says: 'Which branch?' },
      }),
    ],
    want: 'blocked',
    reason: /Which branch/,
  },
  {
    name: 'an approval waiting is still yours, background work or not',
    agents: [lane({ turn: 'idle', background: [command('b1')], pendingPermissions: ['rm -rf x'] })],
    want: 'blocked',
    reason: /wants approval/,
  },
  {
    name: 'a dead agent’s background work died with it',
    agents: [lane({ alive: false, exitCode: 0, turn: 'idle', background: [command('b1')] })],
    git: git({ ahead: 2 }),
    want: 'review',
  },
  {
    name: 'a running turn says what it is doing, not its background work',
    agents: [lane({ turn: 'running', background: [command('b1')] })],
    git: git({ dirty: files(2) }),
    want: 'working',
    reason: /2 files touched/,
  },
  {
    name: 'recently active adopted session, idle',
    agents: [adopted({ turn: 'idle', lastActivityAt: NOW - 2 * MIN })],
    want: 'blocked',
  },

  // --- review
  {
    name: 'idle agent, clean commits ahead, tests green',
    agents: [lane({ turn: 'idle' })],
    git: git({ ahead: 3 }),
    tests: 'pass',
    want: 'review',
    reason: /tests green/,
  },
  {
    name: 'idle agent, clean commits ahead, tests unknown',
    agents: [lane({ turn: 'idle' })],
    git: git({ ahead: 1 }),
    want: 'review',
    reason: /1 commit ahead, tests unverified/,
  },
  {
    name: 'lane exited 0 after committing',
    agents: [lane({ alive: false, exitCode: 0, turn: 'idle' })],
    git: git({ ahead: 2 }),
    want: 'review',
  },
  {
    name: 'lane crashed but left clean commits',
    agents: [lane({ alive: false, exitCode: 1 })],
    git: git({ ahead: 2 }),
    want: 'review',
  },
  {
    name: 'stale adopted session, clean commits',
    agents: [adopted({ lastActivityAt: NOW - 3 * 60 * MIN })],
    git: git({ ahead: 4 }),
    want: 'review',
  },

  // --- working
  { name: 'live lane, running', agents: [lane()], want: 'working', reason: /agent running/ },
  {
    name: 'live lane, running, touching files',
    agents: [lane()],
    git: git({ dirty: files(3) }),
    want: 'working',
    reason: /3 files touched/,
  },
  {
    name: 'live lane, unknown turn state counts as running',
    agents: [lane({ turn: 'unknown' })],
    want: 'working',
  },
  {
    name: 'adopted session active 1 minute ago',
    agents: [adopted({ lastActivityAt: NOW - 1 * MIN })],
    want: 'working',
  },
  {
    name: 'agent alive but silent 30+ minutes is stalled',
    agents: [lane({ lastActivityAt: NOW - 45 * MIN })],
    want: 'working',
    stalled: true,
    reason: /45m/,
  },
  {
    name: 'agent silent for hours',
    agents: [lane({ lastActivityAt: NOW - 125 * MIN })],
    want: 'working',
    stalled: true,
    reason: /2h05m/,
  },
  {
    name: 'agent silent exactly at threshold is not stalled',
    agents: [lane({ lastActivityAt: NOW - 30 * MIN })],
    want: 'working',
    stalled: false,
  },
  {
    name: 'newest live agent wins over an idle older one',
    agents: [
      lane({ sessionId: 'old', turn: 'idle', lastActivityAt: NOW - 20 * MIN }),
      lane({ sessionId: 'new', turn: 'running', lastActivityAt: NOW - 1 * MIN }),
    ],
    want: 'working',
  },
  {
    name: 'running agent with failures under threshold',
    agents: [lane({ consecutiveFailures: 2 })],
    want: 'working',
  },

  // --- failed
  {
    name: 'three consecutive failures',
    agents: [lane({ consecutiveFailures: 3 })],
    want: 'failed',
    reason: /3 consecutive/,
  },
  {
    name: 'failures on a dead lane still count',
    agents: [lane({ alive: false, consecutiveFailures: 4, exitCode: 1 })],
    want: 'failed',
  },
  {
    name: 'worktree whose agent process died, dirty',
    agents: [lane({ alive: false, exitCode: null })],
    git: git({ dirty: files(2) }),
    want: 'failed',
    reason: /agent gone, 2 uncommitted/,
  },
  {
    name: 'lane exited non-zero with nothing committed',
    agents: [lane({ alive: false, exitCode: 137 })],
    want: 'failed',
    reason: /code 137/,
  },
  // --- stopped on purpose (30 Dec 2026: four of these sat in the Inbox as failed)
  {
    name: 'stopped on purpose with nothing changed',
    agents: [lane({ alive: false, exitCode: 0, stopped: true })],
    want: 'failed',
    reason: /^stopped before it changed anything$/,
  },
  {
    name: 'stopped on purpose, whatever its exit code',
    agents: [lane({ alive: false, exitCode: 143, stopped: true })],
    want: 'failed',
    reason: /^stopped before it changed anything$/,
  },
  {
    name: 'stopped on purpose with files left is still work left',
    agents: [lane({ alive: false, stopped: true })],
    git: git({ dirty: files(1) }),
    want: 'failed',
    reason: /agent gone, 1 uncommitted/,
  },
  {
    name: 'stopped on purpose where git could not count its commits',
    agents: [lane({ alive: false, stopped: true })],
    git: git({ ahead: null }),
    want: 'failed',
    reason: /without committing/,
  },
  {
    name: 'squash-merged and stopped, with a file left beside it',
    agents: [lane({ alive: false, stopped: true })],
    git: git({ ahead: 4, dirty: files(1), landed: true }),
    want: 'merged',
    reason: /1 uncommitted files left/,
  },
  {
    name: 'squash-merged, then crashed with new work uncommitted',
    agents: [lane({ alive: false, exitCode: null })],
    git: git({ ahead: 4, dirty: files(1), landed: true }),
    want: 'failed',
    reason: /agent gone, 1 uncommitted/,
  },
  {
    name: 'squash-merged with an agent still at work on more',
    agents: [lane()],
    git: git({ ahead: 4, dirty: files(1), landed: true }),
    want: 'working',
  },
  {
    name: 'lane exited 0 without committing',
    agents: [lane({ alive: false, exitCode: 0 })],
    want: 'failed',
    reason: /without committing/,
  },
  {
    name: 'stale adopted session left dirty files',
    agents: [adopted({ lastActivityAt: NOW - 60 * MIN })],
    git: git({ dirty: files(1) }),
    want: 'failed',
  },
  {
    name: 'stale adopted session with nothing to show is queued',
    agents: [adopted({ lastActivityAt: NOW - 60 * MIN })],
    want: 'queued',
  },
  {
    name: 'adopted session with no timestamp is not live',
    agents: [adopted({ lastActivityAt: null })],
    want: 'queued',
  },
]

describe('a task sharing the checkout', () => {
  const shared = (over: Partial<ProbeBundle>): ProbeBundle => ({
    now: NOW,
    parked: false,
    git: git({ dirty: files(4), ahead: 2 }),
    agents: [],
    tests: 'unknown',
    shared: true,
    ...over,
  })

  it('reads refused model calls as blocked in a shared checkout too, and parked over it', () => {
    const refused = 'model calls refused: the anthropic route has no key on this node'
    expect(deriveState(shared({ agents: [lane()], refused }))).toMatchObject({
      state: 'blocked',
      reason: refused,
    })
    expect(deriveState(shared({ parked: true, refused })).state).toBe('parked')
  })

  it('reads a stuck agent as blocked in a shared checkout too', () => {
    expect(deriveState(shared({ agents: [lane()], stuck: STUCK }))).toMatchObject({
      state: 'blocked',
      reason: STUCK,
    })
  })

  it('is where its agent is, never what the shared files say', () => {
    expect(deriveState(shared({})).state).toBe('queued')
    expect(deriveState(shared({ agents: [lane({ turn: 'running' })] }))).toMatchObject({
      state: 'working',
      reason: 'agent running',
    })
    expect(deriveState(shared({ agents: [lane({ turn: 'idle' })] })).state).toBe('blocked')
    expect(deriveState(shared({ agents: [lane({ alive: false, exitCode: null })] }))).toMatchObject(
      { state: 'review', reason: 'agent stopped: its work is in the checkout' },
    )
    expect(deriveState(shared({ agents: [lane({ alive: false, exitCode: 2 })] })).state).toBe(
      'failed',
    )
    expect(deriveState(shared({ parked: true })).state).toBe('parked')
  })

  it('is working between turns while its own background work runs, as a worktree is', () => {
    const busy = lane({ turn: 'idle', background: [command('buv40t35c')] })
    expect(deriveState(shared({ agents: [busy] }))).toMatchObject({
      state: 'working',
      reason: 'waiting on its background command',
    })
    const over = lane({ turn: 'idle', background: [wakeup(NOW - MIN)] })
    expect(deriveState(shared({ agents: [over] })).state).toBe('blocked')
  })

  // vrolta, 2026-10-21: git ran LFS's clean filter over 1,008 files past its
  // budget, and every task in the checkout read `failed: checkout missing`.
  it('is missing only where the checkout is, never where git could not look', () => {
    expect(deriveState(shared({ git: null }))).toMatchObject({
      state: 'failed',
      reason: 'checkout missing',
    })
    const blind = { git: null, unread: 'git took longer than 5s' }
    expect(deriveState(shared(blind)).state).toBe('queued')
    expect(deriveState(shared({ ...blind, agents: [lane({ turn: 'running' })] }))).toMatchObject({
      state: 'working',
      reason: 'agent running',
    })
    expect(deriveState(shared({ ...blind, agents: [lane({ turn: 'idle' })] })).state).toBe(
      'blocked',
    )
  })
})

describe('deriveState', () => {
  it('has a broad table', () => {
    expect(cases.length).toBeGreaterThanOrEqual(40)
  })

  it.each(cases)('$name → $want', (c) => {
    const bundle: ProbeBundle = {
      now: NOW,
      parked: c.parked ?? false,
      git: c.git === undefined ? git() : c.git,
      agents: c.agents ?? [],
      tests: c.tests ?? 'unknown',
      ...(c.unread !== undefined ? { unread: c.unread } : {}),
      ...(c.refused !== undefined ? { refused: c.refused } : {}),
      ...(c.stuck !== undefined ? { stuck: c.stuck } : {}),
      ...(c.swept !== undefined ? { swept: c.swept } : {}),
    }
    const got = deriveState(bundle)
    expect(got.state).toBe(c.want)
    if (c.reason) expect(got.reason).toMatch(c.reason)
    if (c.stalled !== undefined) expect(got.stalled).toBe(c.stalled)
  })

  it('says why the last turn failed, rather than that it ended', () => {
    const agents = [lane({ turn: 'idle', turnWhy: 'turn failed: 429 rate limit' })]
    const at = (dirty: string[], shared = false) =>
      deriveState({
        now: NOW,
        parked: false,
        git: git({ dirty }),
        agents,
        tests: 'unknown',
        ...(shared ? { workspace: 'checkout' } : {}),
      } as ProbeBundle).reason
    expect(at(files(3))).toBe('turn failed: 429 rate limit, with 3 uncommitted files')
    expect(at([])).toBe('turn failed: 429 rate limit')
    expect(at([], true)).toBe('turn failed: 429 rate limit')
  })

  it('is pure: same input, same output, input untouched', () => {
    const bundle: ProbeBundle = {
      now: NOW,
      parked: false,
      git: git({ ahead: 1 }),
      agents: [lane({ turn: 'idle' }), lane({ sessionId: 's2', lastActivityAt: NOW - 9 * MIN })],
      tests: 'unknown',
    }
    const frozen = structuredClone(bundle)
    expect(deriveState(bundle)).toEqual(deriveState(bundle))
    expect(bundle).toEqual(frozen)
  })
})

describe('what is up in a lane', () => {
  it('makes a question asked of you, and a yes/no a permission', () => {
    expect(inLaneReason({ kind: 'question', says: 'Which colour?' })).toBe(
      'asks you: Which colour?',
    )
    expect(inLaneReason({ kind: 'permission', says: 'Bash: ls' })).toBe(
      'wants permission: Bash: ls',
    )
  })
})
