import { describe, expect, it } from 'vitest'
import {
  followedOf,
  ITEM_OPTIONS_MOST,
  ITEM_SAYS_MOST,
  isNews,
  LIVE_STEP_MS,
  type LiveItem,
  type LiveState,
  type LiveTask,
  liveFor,
  liveItemsOf,
  livePayloadOf,
  liveTaskOf,
  REASON_MOST,
  sameState,
  summaryFor,
  summaryOf,
  summaryShows,
} from '../src/live-out.ts'
import { liveKey, liveSendable, pushesIn } from '../src/pushes.ts'

// What Tade's native app's Live Activities are pushed (`LIVE_SAYS_NOTHING`):
// the summary is counts and Tade's own word, a followed agent's update is its
// mark, since when and — only with details — `deriveState`'s clause. Never a
// name: the app sets those itself when the person follows an agent.

const task = (over: Partial<LiveTask> = {}): LiveTask => ({
  id: 'shop/refunds',
  mark: 'working',
  reason: 'agent running',
  since: 1_000,
  ...over,
})

describe('what a Live Activity says', () => {
  it('sums up as counts and a mark, naming no work', () => {
    const summary = summaryOf([
      task(),
      task({ id: 'shop/a', mark: 'needs-you', reason: 'wants approval: Bash' }),
      task({ id: 'pay/b', mark: 'done' }),
    ])
    expect(summary).toEqual({ mark: 'needs-you', reason: '', since: null, waiting: 1, working: 1 })
  })

  it('shows the summary only while something waits for the person', () => {
    const working = summaryOf([task(), task({ id: 'shop/other' })])
    expect(working.waiting).toBe(0)
    expect(working.working).toBe(2)
    expect(summaryShows(working)).toBe(false)
    const waiting = summaryOf([task({ mark: 'needs-you' }), task()])
    expect(waiting.waiting).toBe(1)
    expect(summaryShows(waiting)).toBe(true)
    expect(summaryShows(summaryOf([task({ mark: 'done' })]))).toBe(false)
  })

  it('carries a followed agent’s clause only with details, its paths shortened and cut', () => {
    const summary = summaryOf([task()])
    expect(followedOf(task(), summary, false)?.reason).toBe('')
    const long = task({ reason: `no output for 3m in /Users/someone/x ${'y'.repeat(300)}` })
    const shown = followedOf(long, summary, true)?.reason ?? ''
    expect(shown.length).toBeLessThanOrEqual(REASON_MOST)
    expect(shown).not.toContain('/Users/someone')
  })

  it('ends a followed agent’s activity once its work is finished, stopped or gone', () => {
    const summary = summaryOf([])
    expect(followedOf(task({ mark: 'done' }), summary, true)).toBeNull()
    expect(followedOf(task({ mark: 'stopped' }), summary, true)).toBeNull()
    expect(followedOf(undefined, summary, true)).toBeNull()
  })

  it('reads an approval’s clause as the tool’s name, never the call', () => {
    const row = liveTaskOf({
      id: 'shop/refunds',
      mark: 'needs-you',
      reason: { kind: 'approval', tool: 'Bash', also: 0 },
      since: 5,
      movedAt: 9,
    } as never)
    expect(row).toMatchObject({
      id: 'shop/refunds',
      mark: 'needs-you',
      reason: 'wants approval: Bash',
      since: 5,
      doing: '',
    })
  })

  it('puts nothing in a start but Tade’s name and the counts', () => {
    const payload = JSON.stringify(
      livePayloadOf(
        { event: 'start', state: summaryOf([task({ mark: 'needs-you' })]), badge: 1 },
        0,
      ),
    )
    expect(payload).not.toContain('shop')
    expect(payload).not.toContain('refunds')
    expect(JSON.parse(payload).aps.badge).toBe(1)
  })
})

describe('what the summary says with details on (`LIVE_DETAILS`)', () => {
  const waiting = (over: Record<string, unknown>) =>
    ({
      key: 'approval:shop/refunds:a1',
      rev: 'a1',
      kind: 'approval',
      group: 'asks',
      owner: 'person',
      project: 'shop',
      task: 'shop/refunds',
      since: 1,
      says: 'allow git push origin main',
      options: [],
      recommended: null,
      asked: null,
      seen: false,
      ...over,
    }) as never
  const tasks = [task({ mark: 'needs-you', rev: 'p0.a1.q0' }), task({ id: 'pay/b' })]
  const items = liveItemsOf(
    [
      waiting({}),
      waiting({ key: 'handed', owner: 'orchestrator' }),
      waiting({
        key: 'asked:q1',
        kind: 'asked',
        task: null,
        project: 'pay',
        says: 'Which team?',
        options: ['Private', 'Company'],
        recommended: 0,
        asked: 'q1',
      }),
    ],
    tasks,
    'laptop',
  )

  it('says the question alone, and a document by its name and never where it is', () => {
    const at = '/Users/me/.tade/projects/pay/documents/mock/mock.html'
    const one = waiting({ key: 'asked:q2', kind: 'asked', says: `Ready: ${at}. Which?` })
    const says = (over: object) =>
      liveItemsOf([Object.assign({}, one, over)], tasks, 'laptop')[0]?.says
    expect(says({ asks: 'Which?' })).toBe('Which?')
    expect(says({})).toBe('Ready: mock.html. Which?')
  })

  it('reads the person’s own items in the Inbox’s order, with the task’s revision and the machine', () => {
    expect(items.map((one) => one.key)).toEqual(['approval:shop/refunds:a1', 'asked:q1'])
    expect(items[0]).toMatchObject({
      from: 'refunds',
      machine: 'laptop',
      says: 'git push origin main',
      rev: 'p0.a1.q0',
    })
    expect(items[1]).toMatchObject({ from: 'pay', rev: null, options: ['Private', 'Company'] })
  })

  it('carries the top item and the next one’s line only with details', () => {
    // Details off is the counts alone — and the Inbox's two items count, the question with no task too.
    expect(summaryFor(tasks, items, false)).toEqual(summaryOf(tasks, 2))
    expect(summaryFor(tasks, items, false).waiting).toBe(2)
    const shown = summaryFor(tasks, items, true)
    expect(shown.top?.says).toBe('git push origin main')
    expect(shown.next).toBe('pay: Which team?')
    expect(summaryShows(shown)).toBe(true)
  })

  it('cuts words to their bound and offers no answers that do not fit a button', () => {
    const long: LiveItem = {
      ...(items[1] as LiveItem),
      says: 'x'.repeat(500),
      options: Array.from({ length: ITEM_OPTIONS_MOST + 1 }, (_, n) => `o${n}`),
    }
    const top = summaryFor(tasks, [long], true).top
    expect(top?.says.length).toBe(ITEM_SAYS_MOST)
    expect(top?.options).toEqual([])
    expect(top?.recommended).toBeNull()
  })

  it('is news when another item comes first', () => {
    const one = summaryFor(tasks, items, true)
    const other = summaryFor(tasks, [items[1] as LiveItem], true)
    expect(isNews(one, other)).toBe(true)
  })

  it('puts a followed agent’s doing in under details, and its files and revision always', () => {
    const working = task({ doing: 'Running the tests', files: 3, rev: 'p0.a0.q0' })
    expect(followedOf(working, summaryOf([]), true)).toMatchObject({
      doing: 'Running the tests',
      files: 3,
      rev: 'p0.a0.q0',
    })
    const hidden = followedOf(working, summaryOf([]), false)
    expect(hidden?.doing).toBeUndefined()
    expect(hidden?.files).toBe(3)
    const aps = livePayloadOf(
      { event: 'update', state: hidden as LiveState, loud: false, badge: 0 },
      0,
    )
    expect(JSON.stringify(aps)).not.toContain('tests')
  })

  it('carries the lines added and removed, both or neither, details on or off', () => {
    const counted = task({ files: 3, added: 212, removed: 38 })
    const hidden = followedOf(counted, summaryOf([]), false) as LiveState
    expect(hidden).toMatchObject({ added: 212, removed: 38 })
    const aps = livePayloadOf({ event: 'update', state: hidden, loud: false, badge: 0 }, 0)
    expect((aps.aps as { 'content-state': unknown })['content-state']).toMatchObject({
      added: 212,
      removed: 38,
    })
    // Nobody counted, or half a count: nothing said, so an older app decodes what it did.
    for (const one of [task({ files: 3 }), task({ added: 5, removed: null })]) {
      const state = followedOf(one, summaryOf([]), true) as LiveState
      expect(state.added).toBeUndefined()
      const content = JSON.stringify(
        livePayloadOf({ event: 'update', state, loud: false, badge: 0 }, 0),
      )
      expect(content).not.toContain('added')
    }
    // A count that moved is a step to push.
    const more = followedOf(task({ files: 3, added: 213, removed: 38 }), summaryOf([]), false)
    expect(sameState(hidden, more as LiveState)).toBe(false)
  })

  it('folds the current tool as the away view’s row does, never the call', () => {
    const row = liveTaskOf({
      id: 'shop/refunds',
      mark: 'working',
      reason: { kind: 'clause', said: 'agent running' },
      since: 5,
      movedAt: 9,
      doing: { tool: 'Bash', about: 'pnpm vitest run test/a.test.ts', at: 1, ok: null },
      dirty: 4,
      parked: false,
      approval: null,
      question: false,
      agents: 1,
      finished: false,
      queue: '',
      lane: 'running',
      starts: 1,
    } as never)
    expect(row.doing).toBe('Running the tests')
    expect(row.files).toBe(4)
    expect(row.rev).toMatch(/^p0\.a0\.q0/)
  })
})

describe('a done-gate in a followed agent’s doing', () => {
  const input = (over: Record<string, unknown> = {}) =>
    liveTaskOf({
      id: 'shop/refunds',
      mark: 'working',
      reason: { kind: 'clause', said: 'agent running' },
      since: 5,
      movedAt: 9,
      doing: { tool: 'Bash', about: 'pnpm vitest run test/a.test.ts', at: 1, ok: null },
      ...over,
    } as never)
  const gated = (gate: readonly string[], over: Record<string, unknown> = {}) =>
    input({
      gate,
      reason: { kind: 'clause', said: 'checking · done-gate: it checks the work' },
      ...over,
    })
  const summary = summaryOf([])

  it('says the row’s gate words while checking, not the agent’s call', () => {
    const row = gated(['done-gate · taking pictures', 'taking pictures'])
    expect(row).toMatchObject({ mark: 'working', doing: 'done-gate · taking pictures' })
    expect(followedOf(row, summary, true)).toMatchObject({
      mark: 'working',
      doing: 'done-gate · taking pictures',
    })
    expect(followedOf(row, summary, false)?.doing).toBeUndefined()
  })

  it('pushes a changed step quietly, at the same rate as any other changed doing', () => {
    const was = followedOf(
      gated(['done-gate · taking pictures', 'taking pictures']),
      summary,
      true,
    ) as LiveState
    const now = followedOf(
      gated(['done-gate · reading pictures', 'reading pictures']),
      summary,
      true,
    ) as LiveState
    expect(liveFor({ state: was, at: 0 }, now, LIVE_STEP_MS - 1)).toBeNull()
    expect(liveFor({ state: was, at: 0 }, now, LIVE_STEP_MS)).toEqual({
      event: 'update',
      state: now,
      loud: false,
    })
    const next = followedOf(
      gated(['done-gate · writing its verdict', 'writing its verdict']),
      summary,
      true,
    ) as LiveState
    expect(liveFor({ state: now, at: LIVE_STEP_MS }, next, LIVE_STEP_MS + 1)).toBeNull()
    expect(liveFor({ state: now, at: LIVE_STEP_MS }, now, LIVE_STEP_MS * 10)).toBeNull()
  })

  it('says a lost look stopped without ending the task as finished', () => {
    // The look is lost, but its standing is still `checking`, which `withGates` marks `working`.
    const row = gated(['done-gate · stopped', 'stopped'])
    expect(followedOf(row, summary, true)).toMatchObject({
      mark: 'working',
      doing: 'done-gate · stopped',
    })
  })

  it('says a red result waiting for the person under its needs-you mark', () => {
    const row = gated(['done-gate · you decide', 'you decide'], {
      mark: 'needs-you',
      reason: {
        kind: 'clause',
        said: 'held · done-gate: 1 looks wrong · overrule it or send it back',
      },
    })
    const shown = followedOf(row, summary, true)
    expect(shown).toMatchObject({ mark: 'needs-you', doing: 'done-gate · you decide' })
    expect(shown?.mark).not.toBe('done')
  })

  it('goes back to the agent’s doing when a red is sent back', () => {
    const row = input({
      gate: [],
      reason: { kind: 'clause', said: 'sent back on the done-gate’s points' },
    })
    expect(row.doing).toBe('Running the tests')
  })

  it('keeps the agent’s doing where no gate holds the task', () => {
    expect(input().doing).toBe('Running the tests')
  })
})

describe('when a Live Activity is pushed', () => {
  const was = (state: LiveState, at = 0) => ({ state, at })
  const working = followedOf(task(), summaryOf([task()]), true) as LiveState

  it('pushes nothing for an activity never seen, and nothing that did not move', () => {
    expect(liveFor(null, working, 0)).toBeNull()
    expect(liveFor(was(working), working, LIVE_STEP_MS * 10)).toBeNull()
  })

  it('pushes news loud at once, and a step quietly, at most once a minute', () => {
    const wants = { ...working, mark: 'needs-you', waiting: 1 }
    expect(isNews(working, wants)).toBe(true)
    expect(liveFor(was(working), wants, 1)).toEqual({ event: 'update', state: wants, loud: true })
    const step = { ...working, reason: '3 files touched' }
    expect(liveFor(was(working, 0), step, LIVE_STEP_MS - 1)).toBeNull()
    expect(liveFor(was(working, 0), step, LIVE_STEP_MS)).toEqual({
      event: 'update',
      state: step,
      loud: false,
    })
  })

  it('ends one whose state is gone', () => {
    expect(liveFor(was(working), null, 0)).toEqual({ event: 'end', state: working })
  })
})

describe('a Live Activity token kept', () => {
  const DEVICE = '00112233445566aa'
  const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32)
  const line = (over: Record<string, unknown>) =>
    JSON.stringify({
      kind: 'live',
      device: DEVICE,
      at: '2026-12-27T09:00:00.000Z',
      what: 'activity',
      task: null,
      token: token(1),
      sandbox: false,
      ...over,
    })

  it('keeps one per activity, the latest, and lets one go that ended', () => {
    const text = [
      line({ what: 'start', token: token(1) }),
      line({ task: 'shop/refunds', token: token(2) }),
      line({ task: 'shop/refunds', token: token(3) }),
      line({ task: null, token: token(4) }),
      JSON.stringify({ kind: 'unlive', device: DEVICE, at: 'x', what: 'activity', task: null }),
      '',
    ].join('\n')
    const { lives, skipped } = pushesIn(text)
    expect(skipped).toBe(0)
    expect(lives.map((one) => [liveKey(one), one.token])).toEqual([
      ['start', token(1)],
      ['activity:shop/refunds', token(3)],
    ])
  })

  it('drops every one of a device that forgot, and gives none of a revoked device', () => {
    const forgot = JSON.stringify({ kind: 'forgot', device: DEVICE, at: 'x', why: 'signed out' })
    expect(pushesIn(`${line({ what: 'start' })}\n${forgot}\n`).lives).toEqual([])
    const { lives } = pushesIn(`${line({ what: 'start' })}\n`)
    expect(liveSendable(lives, [{ id: DEVICE, revoked: '2026-12-27' }])).toEqual({
      lives: [],
      orphaned: [DEVICE],
    })
    expect(liveSendable(lives, [{ id: DEVICE, revoked: null }]).lives).toHaveLength(1)
  })

  it('skips a line that is not a token, or names a task that is not one', () => {
    expect(pushesIn(`${line({ token: 'nope' })}\n`).skipped).toBe(1)
    expect(pushesIn(`${line({ task: '../etc' })}\n`).skipped).toBe(1)
  })
})
