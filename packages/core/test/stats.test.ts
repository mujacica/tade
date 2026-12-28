import { describe, expect, it } from 'vitest'
import { activityFolded, activityFrom, noActivity } from '../src/activity.ts'
import type { TadeEvent } from '../src/events.ts'
import { sinceLastLook, statsFrom } from '../src/stats.ts'

// What the agents produced, read back out of the journal. Pure: events in, an
// account out, and the same events always give the same answer.

const event = (over: Partial<TadeEvent>): TadeEvent => ({
  seq: 1,
  ts: '2026-09-20T09:00:00.000Z',
  type: 'commit_seen',
  urgency: 'routine',
  task: null,
  lane: null,
  run: null,
  detail: {},
  ...over,
})

const commit = (over: Record<string, unknown>, ts?: string): TadeEvent =>
  event({
    type: 'commit_seen',
    ...(ts ? { ts } : {}),
    detail: { project: 'shop', attributed: true, added: 10, removed: 2, files: 1, ...over },
  })

describe('statsFrom', () => {
  it('answers nothing for a journal with nothing in it', () => {
    expect(statsFrom([])).toEqual({
      produced: { commits: 0, attributed: 0, added: 0, removed: 0, files: 0 },
      byProject: {},
      checks: [],
    })
  })

  it('adds the same numbers to the total and to the project, so they cannot disagree', () => {
    const report = statsFrom([commit({}), commit({ added: 5, removed: 1 })])
    expect(report.produced).toEqual({
      commits: 2,
      attributed: 2,
      added: 15,
      removed: 3,
      files: 2,
    })
    expect(report.byProject.shop).toEqual(report.produced)
  })

  it('counts a commit that belongs to nobody, and says how many there were', () => {
    const report = statsFrom([commit({}), commit({ attributed: false })])
    expect(report.produced.commits).toBe(2)
    expect(report.produced.attributed).toBe(1)
  })

  it('leaves out what happened before the window', () => {
    const report = statsFrom([commit({}, '2026-09-01T09:00:00.000Z'), commit({})], {
      since: Date.parse('2026-09-20T00:00:00.000Z'),
    })
    expect(report.produced.commits).toBe(1)
  })

  it('tallies each check, busiest first, and calls a timeout a failure', () => {
    const ran = (check: string, state: string, ms?: number) =>
      event({ type: 'check_ran', detail: { check, state, ...(ms === undefined ? {} : { ms }) } })
    const report = statsFrom([
      ran('types', 'passed', 1_000),
      ran('types', 'failed', 3_000),
      ran('types', 'timed out', 9_000),
      ran('format', 'passed', 200),
    ])
    expect(report.checks.map((one) => one.check)).toEqual(['types', 'format'])
    // A check that never finished is a check that did not pass.
    expect(report.checks[0]).toMatchObject({ runs: 3, passed: 1, failed: 2, other: 0 })
    // The middle of what was recorded, not the mean: one run that hung for
    // twenty minutes must not become "how long the suite takes".
    expect(report.checks[0]?.medianMs).toBe(3_000)
  })

  it('counts a run once however many times the journal holds it', () => {
    // Two looks that overlapped each wrote the same run before either had
    // written it, and the journal is append-only, so the repeats stay in it.
    const ran = (run: string | undefined, state: string) =>
      event({ type: 'check_ran', detail: { check: 'related', state, ms: 500, run } })
    const report = statsFrom([
      ...Array.from({ length: 8 }, () => ran('806568a:related:here:1', 'cancelled')),
      ran('806568a:related:here:2', 'passed'),
      ran(undefined, 'passed'),
      ran(undefined, 'passed'),
    ])
    // A line from before runs had ids is a run of its own.
    expect(report.checks[0]).toMatchObject({ runs: 4, passed: 3, other: 1 })
  })

  it('counts a commit once however many times the journal holds it', () => {
    // The same overlap wrote some commits more than once, one seven times.
    const report = statsFrom([
      ...Array.from({ length: 7 }, () => commit({ sha: 'ba93066', added: 1823, removed: 1537 })),
      commit({ sha: 'c0ffee1' }),
      commit({}),
      commit({}),
    ])
    // A line with no sha is a commit of its own.
    expect(report.produced).toEqual({
      commits: 4,
      attributed: 4,
      added: 1853,
      removed: 1543,
      files: 4,
    })
    expect(report.byProject.shop).toEqual(report.produced)
  })

  it('says nothing about how long a check takes when nothing was timed', () => {
    const report = statsFrom([
      event({ type: 'check_ran', detail: { check: 'e2e', state: 'skipped' } }),
    ])
    expect(report.checks[0]).toMatchObject({ runs: 1, other: 1, medianMs: null })
  })
})

describe('when something happened', () => {
  it('windows a commit by when it landed, not by when Tade noticed', () => {
    // A window that opens on Tuesday and catches up Monday's work writes those
    // events on Tuesday. Windowing them by the writing would put Monday's
    // commits in Tuesday's total, and every figure on the page with them.
    const monday = Date.parse('2026-09-19T15:00:00.000Z')
    const noticed = [
      commit({ sha: 'a', added: 4, at: monday }, '2026-09-20T09:00:00.000Z'),
      commit({ sha: 'b', added: 7 }, '2026-09-20T09:00:00.000Z'),
    ]
    const today = statsFrom(noticed, { since: Date.parse('2026-09-20T00:00:00.000Z') })
    expect(today.produced.commits).toBe(1)
    expect(today.produced.added).toBe(7)
    // And asked about Monday, it is Monday's.
    const both = statsFrom(noticed, { since: monday })
    expect(both.produced.commits).toBe(2)
  })
})

// Where a look at a project's commits starts, which is the whole of why the
// page said "nothing committed in this window" on a day full of commits.
describe('sinceLastLook', () => {
  const opened = (ts: string) => event({ type: 'tade_opened', ts })

  it('starts where the last commit it wrote down left off', () => {
    const written = [
      commit({ sha: 'a' }, '2026-09-20T09:00:00.000Z'),
      commit({ sha: 'b' }, '2026-09-20T11:00:00.000Z'),
    ]
    expect(sinceLastLook(written, [])).toBe(Date.parse('2026-09-20T11:00:00.000Z'))
  })

  it('starts at the window before this one when it has written down nothing', () => {
    // Tade appends `tade_opened` moments before it looks, so the newest one is
    // always "just now" — a floor taken from it lets nothing through, ever,
    // and everything committed while Tade was shut is lost for good.
    const opens = [opened('2026-09-19T08:00:00.000Z'), opened('2026-09-20T08:00:00.000Z')]
    expect(sinceLastLook([], opens)).toBe(Date.parse('2026-09-19T08:00:00.000Z'))
  })

  it('reads the opens in time order, however they arrive', () => {
    const opens = [opened('2026-09-20T08:00:00.000Z'), opened('2026-09-19T08:00:00.000Z')]
    expect(sinceLastLook([], opens)).toBe(Date.parse('2026-09-19T08:00:00.000Z'))
  })

  it('starts at this window on a first open, and counts nothing behind it', () => {
    // A project's first open must not dump years of somebody else's history
    // into today: a chart that spikes on the day you installed something is a
    // chart nobody trusts again.
    const first = opened('2026-09-20T08:00:00.000Z')
    expect(sinceLastLook([], [first])).toBe(Date.parse('2026-09-20T08:00:00.000Z'))
    expect(sinceLastLook([], [])).toBe(0)
  })
})

// What the agents did, counted out of the journal: the Usage page's turns,
// questions, compactions and commits. Pure: the same lines always give the
// same answer, and a range only ever narrows it.

let activitySeq = 0
const activityLine = (
  type: string,
  ts: string,
  over: Partial<TadeEvent> & { detail?: Record<string, unknown> } = {},
): TadeEvent =>
  ({
    seq: ++activitySeq,
    ts,
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    ...over,
    detail: { ...over.detail },
  }) as TadeEvent

const activityTurn = (task: string, from: string, to: string, status = 'ok'): TadeEvent[] => [
  activityLine('turn_started', from, { task, run: `${task}/agent` }),
  activityLine('turn_done', to, { task, run: `${task}/agent`, detail: { status } }),
]

/**
 * A morning and the evening before it, in the shapes the journal writes:
 * three agents' turns (one an error, one stopped, one from before beginnings
 * were written), a commit seen twice, a question put to the person and again
 * as it was passed on, one to the orchestrator, two lines said and the
 * orchestrator compacted twice.
 */
const DAY: TadeEvent[] = [
  // The evening before: out of a range that starts at midnight.
  ...activityTurn('shop/cart', '2026-12-27T20:00:00.000Z', '2026-12-27T23:00:00.000Z'),
  activityLine('said', '2026-12-27T22:00:00.000Z', { detail: { text: 'late' } }),
  // The morning.
  ...activityTurn('shop/cart', '2026-12-28T08:00:00.000Z', '2026-12-28T08:12:30.000Z'),
  ...activityTurn('shop/cart', '2026-12-28T09:00:00.000Z', '2026-12-28T09:02:00.000Z', 'error'),
  ...activityTurn('shop/search', '2026-12-28T08:30:00.000Z', '2026-12-28T10:37:00.000Z'),
  // pi says a turn began again as its socket reconnects: the same turn.
  activityLine('turn_started', '2026-12-28T10:40:00.000Z', {
    task: 'infra/dns',
    run: 'infra/dns/agent',
  }),
  activityLine('turn_started', '2026-12-28T10:45:00.000Z', {
    task: 'infra/dns',
    run: 'infra/dns/agent',
  }),
  activityLine('turn_done', '2026-12-28T10:50:00.000Z', {
    task: 'infra/dns',
    run: 'infra/dns/agent',
    detail: { status: 'aborted' },
  }),
  // A turn that ended and was never seen to begin: counted, never timed.
  activityLine('turn_done', '2026-12-28T11:00:00.000Z', {
    task: 'infra/dns',
    run: 'infra/dns/other',
    detail: { status: 'ok' },
  }),
  activityLine('commit_seen', '2026-12-28T09:30:00.000Z', {
    task: 'shop/cart',
    detail: { sha: 'a1', project: 'shop', added: 212, removed: 38 },
  }),
  // The same commit seen again by an overlapping look: once by its sha.
  activityLine('commit_seen', '2026-12-28T09:31:00.000Z', {
    task: 'shop/cart',
    detail: { sha: 'a1', project: 'shop', added: 212, removed: 38 },
  }),
  // Made last night, noticed this morning: when it was made decides.
  activityLine('commit_seen', '2026-12-28T09:32:00.000Z', {
    task: 'shop/search',
    detail: { sha: 'b2', at: Date.parse('2026-12-27T21:00:00.000Z'), added: 5, removed: 1 },
  }),
  activityLine('commit_seen', '2026-12-28T10:00:00.000Z', {
    task: 'shop/search',
    detail: { sha: 'c3', added: 1_000, removed: 400 },
  }),
  activityLine('question_asked', '2026-12-28T09:05:00.000Z', {
    task: 'shop/cart',
    detail: { id: 'q1', to: 'orchestrator', by: 'agent' },
  }),
  // Passed on to the person under the same id: one question for you.
  activityLine('question_asked', '2026-12-28T09:06:00.000Z', {
    task: 'shop/cart',
    detail: { id: 'q1', to: 'person', by: 'agent' },
  }),
  activityLine('question_asked', '2026-12-28T09:07:00.000Z', {
    detail: { id: 'q2', to: 'person', by: 'orchestrator' },
  }),
  activityLine('question_asked', '2026-12-28T09:08:00.000Z', {
    detail: { id: 'q2', to: 'person', by: 'orchestrator' },
  }),
  activityLine('said', '2026-12-28T08:01:00.000Z', { detail: { text: 'go' } }),
  activityLine('said', '2026-12-28T09:01:00.000Z', { detail: { text: 'and this' } }),
  activityLine('orchestrator_compacted', '2026-12-28T09:10:00.000Z', {
    detail: { why: 'context' },
  }),
  activityLine('orchestrator_compacted', '2026-12-28T10:10:00.000Z', {
    detail: { why: 'context' },
  }),
  // Lines it does not read, which must not move anything.
  activityLine('usage', '2026-12-28T09:00:00.000Z', { task: 'shop/cart', detail: { tokens: 9 } }),
  activityLine('tool_call', '2026-12-28T09:00:00.000Z', {
    task: 'shop/cart',
    detail: { tool: 'x' },
  }),
]

const MORNING = Date.parse('2026-12-28T00:00:00.000Z')

describe('activityFrom', () => {
  it('counts nothing in a journal with nothing in it', () => {
    expect(activityFrom([], { since: 0 })).toEqual(noActivity())
    // And the longest turn is unknown, never a turn of no length.
    expect(activityFrom([], { since: 0 }).longestTurnMs).toBeNull()
  })

  it('counts a morning of real lines, each once', () => {
    expect(activityFrom(DAY, { since: MORNING })).toEqual({
      turns: 5,
      // shop/search's 2h 7m, not the reconnect's 5m or last night's 3h.
      longestTurnMs: (2 * 60 + 7) * 60_000,
      turnsTimed: 4,
      failedTurns: 1,
      stoppedTurns: 1,
      agents: 3,
      compactions: 2,
      questions: 2,
      messages: 2,
      // a1 once and c3; b2 was made last night.
      commits: 2,
      added: 1_212,
      removed: 438,
    })
  })

  it('counts an agent’s own compactions beside the orchestrator’s', () => {
    const agent = activityLine('agent_compacted', '2026-12-28T11:00:00.000Z', {
      task: 'shop/cart',
      run: 'shop/cart/agent',
      detail: { at: Date.parse('2026-12-28T11:00:00.000Z') },
    })
    expect(activityFrom([...DAY, agent], { since: MORNING }).compactions).toBe(3)
  })

  it('reads a reconnect’s second beginning as the same turn', () => {
    const dns = activityFrom(
      DAY.filter((one) => one.task === 'infra/dns' && one.run === 'infra/dns/agent'),
      { since: 0 },
    )
    expect(dns.turns).toBe(1)
    expect(dns.longestTurnMs).toBe(10 * 60_000)
  })

  it('counts a turn it never saw begin, and does not time it', () => {
    const old = activityFrom(
      DAY.filter((one) => one.run === 'infra/dns/other'),
      { since: 0 },
    )
    expect(old).toMatchObject({ turns: 1, turnsTimed: 0, longestTurnMs: null })
  })

  it('reaches back as far as it is asked to', () => {
    const all = activityFrom(DAY, { since: 0 })
    expect(all.turns).toBe(6)
    expect(all.longestTurnMs).toBe(3 * 3_600_000)
    expect(all.messages).toBe(3)
    expect(all.commits).toBe(3)
    expect(all.added).toBe(1_217)
  })

  it('answers the same folded a line at a time as over the list', () => {
    const fold = activityFolded([])
    for (const one of DAY) fold.add(one)
    expect(fold.report({ since: MORNING })).toEqual(activityFrom(DAY, { since: MORNING }))
    // Only the lines it reads are counted towards its size: a usage line and
    // a tool call are not its business.
    expect(fold.size).toBe(DAY.length - 2)
  })
})
