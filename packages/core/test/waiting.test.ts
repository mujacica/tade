import { describe, expect, it } from 'vitest'
import type { EventType, TadeEvent } from '../src/events.ts'
import {
  type SetChange,
  setChangeSays,
  setsAt,
  setsOf,
  setsRev,
  watchOf,
  watchPath,
} from '../src/inbox-sets.ts'
import { documentsIn } from '../src/produces.ts'
import { proposalsIn } from '../src/proposals.ts'
import {
  answeredBy,
  answeredDay,
  answeredFrom,
  answeredSince,
  askedIn,
  dismissable,
  documentOf,
  followedOf,
  HANDED_MOST_MS,
  inboxDismissedIn,
  inboxHandedIn,
  inboxLaterIn,
  inboxSeenIn,
  laterUntil,
  NOTHING_YET_MS,
  resolveAbout,
  seenMark,
  type WaitingTask,
  waitingCounts,
  waitingItems,
} from '../src/waiting.ts'

// One list of what waits, for every surface. Each case is journal lines in,
// folded by the same functions the window uses (`documentsIn`, `proposalsIn`,
// `askedIn`, `inboxSeenIn`), never a hand-built `Document` or proposal: a
// fixture kinder than the journal is how the three old definitions drifted.

const T0 = Date.parse('2026-12-16T09:00:00Z')
const MINUTE = 60_000
const NOW = T0 + 120 * MINUTE

let seq = 0
function event(
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
  minute = 0,
): TadeEvent {
  seq++
  return {
    seq,
    ts: new Date(T0 + minute * MINUTE).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

const task = (over: Partial<WaitingTask> & Pick<WaitingTask, 'task'>): WaitingTask => ({
  mark: 'working',
  ...over,
})

function fold(events: readonly TadeEvent[], tasks: readonly WaitingTask[] = [], now = NOW) {
  return waitingItems({
    tasks,
    documents: documentsIn(events),
    proposals: proposalsIn(events),
    asked: askedIn(events),
    seen: inboxSeenIn(events),
    handed: inboxHandedIn(events),
    later: inboxLaterIn(events),
    dismissed: inboxDismissedIn(events),
    now,
  })
}

const leftover = (minute = 0) =>
  event(
    'leftovers_reported',
    'tade/away-6',
    {
      items: [
        { task: 'tade/skill-drift', title: 'the recipe says a verb is missing', sure: 'sure' },
      ],
    },
    minute,
  )

describe('dismissing what failed or got stuck', () => {
  const crashed = (over: Partial<WaitingTask> = {}) =>
    task({
      task: 'tade/a',
      mark: 'failed',
      reason: 'agent gone, 1 uncommitted files left',
      since: T0,
      ...over,
    })
  const dismissed = (rev: string, minute = 5, key = 'stuck:tade/a') =>
    event('inbox_dismissed', 'tade/a', { key, rev, by: 'you' }, minute)

  it('keeps a real failure until it is dismissed, and then lets it go', () => {
    const [item] = fold([], [crashed()])
    expect(item && dismissable(item)).toBe(true)
    expect(fold([dismissed(item?.rev ?? '')], [crashed()])).toEqual([])
  })

  it('brings it back once its agent has run and stopped again, or fails another way', () => {
    const line = dismissed('agent gone, 1 uncommitted files left')
    expect(fold([line], [crashed({ since: T0 + 6 * MINUTE })])).toHaveLength(1)
    expect(fold([line], [crashed({ reason: 'agent exited with code 1' })])).toHaveLength(1)
  })

  it('stays dismissed while a stalled agent only counts more minutes', () => {
    const quiet = (reason: string) => crashed({ mark: 'working', stalled: true, reason })
    const line = dismissed('no output for 42m')
    expect(fold([line], [quiet('no output for 1h05m')])).toEqual([])
  })

  it('dismisses nothing that asks for an answer', () => {
    for (const reason of ['asks you: which?', 'wants permission', 'wants approval: Bash']) {
      const asks = task({ task: 'tade/a', mark: 'needs-you', reason, since: T0 })
      const [item] = fold([], [asks])
      expect(item && dismissable(item)).toBe(false)
      expect(fold([dismissed(item?.rev ?? '', 5, item?.key)], [asks])).toHaveLength(1)
    }
  })

  const files = (count: number, since = T0) =>
    task({
      task: 'tade/a',
      mark: 'needs-you',
      reason: `turn ended with ${count} uncommitted files`,
      since,
    })

  it('dismisses a turn that ended on uncommitted files, until a later turn ends', () => {
    const [item] = fold([], [files(64)])
    expect(item && dismissable(item)).toBe(true)
    const line = dismissed(item?.rev ?? '', 5, 'blocked:tade/a')
    expect(fold([line], [files(64)])).toEqual([])
    expect(fold([line], [files(63)])).toEqual([])
    expect(fold([line], [files(64, T0 + 6 * MINUTE)])).toHaveLength(1)
    // A question put since is never hidden with it.
    expect(fold([line], [task({ ...files(64), reason: 'asks you: which?' })])).toHaveLength(1)
  })

  it('dismisses one that came back from Tade unsettled', () => {
    const lines = [
      event('inbox_handed', null, { keys: ['blocked:tade/a'], said: 'settle it' }, 2),
      event('inbox_back', null, { keys: ['blocked:tade/a'] }, 3),
    ]
    const [item] = fold(lines, [files(64)])
    expect(item).toMatchObject({ back: true, owner: 'person' })
    expect(item && dismissable(item)).toBe(true)
    const line = dismissed(item?.rev ?? '', 5, 'blocked:tade/a')
    expect(fold([...lines, line], [files(64)])).toEqual([])
  })
})

describe('what a task waits on', () => {
  it('reads each kind off what the task already says, one item per task', () => {
    const items = fold(
      [],
      [
        task({
          task: 'tade/a',
          mark: 'needs-you',
          approval: { id: 'r1', tool: 'bash', command: 'pnpm i', since: T0 + 5 * MINUTE },
        }),
        task({ task: 'tade/c', mark: 'needs-you', reason: 'turn ended with 4 uncommitted files' }),
        task({ task: 'tade/d', mark: 'needs-you', held: true }),
        task({ task: 'tade/e', mark: 'failed', reason: 'it exited' }),
        task({ task: 'tade/f', mark: 'working', stalled: true }),
        task({ task: 'tade/g', mark: 'idle', red: true }),
        task({ task: 'tade/h', mark: 'idle' }),
        task({ task: 'tade/i', mark: 'working' }),
        task({ task: 'tade/j', mark: 'done', red: true }),
      ],
    )
    const kinds = Object.fromEntries(items.map((one) => [one.task, one.kind]))
    expect(kinds).toEqual({
      'tade/a': 'approval',
      'tade/c': 'blocked',
      'tade/d': 'held',
      'tade/e': 'stuck',
      'tade/f': 'stuck',
      'tade/g': 'red',
    })
    expect(items.find((one) => one.task === 'tade/a')?.says).toBe('allow pnpm i')
  })

  it('puts the groups in the order they are answered, and the oldest first inside one', () => {
    const items = fold(
      [],
      [
        task({ task: 'tade/late', mark: 'needs-you', reason: 'r', since: T0 + 9 * MINUTE }),
        task({ task: 'tade/red', mark: 'working', red: true, since: T0 }),
        task({ task: 'tade/early', mark: 'needs-you', reason: 'r', since: T0 + 2 * MINUTE }),
      ],
    )
    expect(items.map((one) => one.task)).toEqual(['tade/early', 'tade/late', 'tade/red'])
  })
})

describe('documents and proposals', () => {
  it('holds a document handed over until somebody decides it', () => {
    const ready = event(
      'document_ready',
      'tade/plan',
      { produces: 'p/plan.md', asked: 'A or B?', waits: true, bytes: 10 },
      3,
    )
    const waiting = fold([ready])
    expect(waiting).toHaveLength(1)
    // Its agent asked something with it: a question first, its document attached.
    expect(waiting[0]).toMatchObject({ kind: 'document', group: 'asks', says: 'A or B?' })
    const triaged = event(
      'document_triaged',
      'tade/plan',
      { path: 'p/plan.md', by: 'person', decided: 'A' },
      4,
    )
    expect(fold([ready, triaged])).toEqual([])
    expect(answeredFrom([ready, triaged])[0]).toMatchObject({
      kind: 'document',
      answer: 'A',
      by: 'person',
    })
  })

  it('hands one answered in the Inbox to Tade, uncounted, until whoever acts records it', () => {
    const ready = event('document_ready', 'tade/plan', { produces: 'p/plan.md', asked: 'A?' }, 3)
    const answered = event(
      'document_answered',
      'tade/plan',
      { path: 'p/plan.md', words: 'B, and small', by: 'person' },
      4,
    )
    const withTade = fold([ready, answered])
    expect(withTade[0]).toMatchObject({
      owner: 'orchestrator',
      group: 'tade',
      says: 'you answered: B, and small',
    })
    expect(waitingCounts(withTade).total).toBe(0)
    expect(answeredFrom([ready, answered])[0]).toMatchObject({
      kind: 'document',
      answer: 'B, and small',
      by: 'person',
    })
    const recorded = event(
      'document_triaged',
      'tade/plan',
      { path: 'p/plan.md', by: 'orchestrator', decided: 'queued tade/b' },
      5,
    )
    expect(fold([ready, answered, recorded])).toEqual([])
  })

  it('says a gone one is gone, so it is closed rather than read', () => {
    const done = event('task_done', 'tade/plan', { produces: 'p/plan.md' }, 3)
    const gone = event('document_gone', 'tade/plan', { path: 'p/plan.md', what: 'project' }, 4)
    expect(fold([done, gone])[0]?.says).toBe("gone: its project's folder was removed — close it")
  })

  it('leaves a proposal with Tade, uncounted, until the orchestrator passes it on', () => {
    const made = leftover(1)
    const withTade = fold([made])
    expect(withTade).toHaveLength(1)
    expect(withTade[0]).toMatchObject({ kind: 'proposal', owner: 'orchestrator', group: 'tade' })
    expect(waitingCounts(withTade)).toEqual({ total: 0, unseen: 0 })

    const passed = event(
      'question_asked',
      null,
      {
        id: 'q1',
        question: 'Fix the recipe now, or after away-8?',
        options: ['now', 'after away-8'],
        recommended: 1,
        by: 'orchestrator',
        to: 'person',
        about: 'proposal:tade/skill-drift',
      },
      2,
    )
    const theirs = fold([made, passed])
    expect(theirs).toHaveLength(1)
    expect(theirs[0]).toMatchObject({
      kind: 'proposal',
      owner: 'person',
      group: 'proposed',
      says: 'Fix the recipe now, or after away-8?',
      options: ['now', 'after away-8'],
      recommended: 1,
      asked: 'q1',
    })
    expect(waitingCounts(theirs)).toEqual({ total: 1, unseen: 1 })
  })

  it('makes a gate’s red verdict and the stop it holds its task at one item, with the gate’s options', () => {
    const verdict = event('question_asked', 'shop/plans', {
      id: 'done-gate:r1',
      question: 'shop/plans: the done-gate found 1 not done',
      options: ['Send it back to the agent', 'Overrule it', 'Leave it'],
      to: 'person',
      by: 'tade',
      about: 'blocked:shop/plans',
    })
    const held = task({
      task: 'shop/plans',
      mark: 'needs-you',
      reason: 'done-gate red · 1 not done',
    })
    const items = fold([verdict], [held])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      key: 'blocked:shop/plans',
      task: 'shop/plans',
      owner: 'person',
      says: 'shop/plans: the done-gate found 1 not done',
      options: ['Send it back to the agent', 'Overrule it', 'Leave it'],
      asked: 'done-gate:r1',
    })
  })

  it('makes a document and the question about it one item, however its `about` names it', () => {
    const path = '/h/.tade/projects/unsampled/documents/cheaper/options.md'
    const ready = event(
      'document_ready',
      'unsampled/cheaper',
      { produces: path, asked: '(a), (b), (c) or (d)?', waits: true, bytes: 10 },
      1,
    )
    const ask = (about: string | null) =>
      event(
        'question_asked',
        null,
        {
          id: 'q7',
          question: 'After those, what should be built next?',
          options: ['Both', 'Neither'],
          recommended: 0,
          by: 'orchestrator',
          to: 'person',
          ...(about === null ? {} : { about }),
        },
        2,
      )
    for (const about of [
      `doc:unsampled/cheaper:${path}`,
      'doc:unsampled/cheaper',
      'document:unsampled/cheaper',
    ]) {
      const one = fold([ready, ask(about)])
      expect(one).toHaveLength(1)
      expect(one[0]).toMatchObject({
        kind: 'document',
        key: `doc:unsampled/cheaper:${path}`,
        group: 'asks',
        owner: 'person',
        says: 'After those, what should be built next?',
        options: ['Both', 'Neither'],
        recommended: 0,
        asked: 'q7',
      })
      expect(documentOf(one[0]!)).toEqual({ task: 'unsampled/cheaper', path })
    }
    // No `about` is never guessed from the words: two items, as it was asked.
    expect(fold([ready, ask(null)]).map((one) => one.kind)).toEqual(['document', 'asked'])
    // A key that names nothing waiting joins nothing.
    expect(fold([ready, ask('doc:unsampled/other')])).toHaveLength(2)
  })

  it('says which document a question or a proposal is about: linked, never guessed', () => {
    const ready = (of: string, path: string, minute: number, more = {}) =>
      event('document_ready', of, { produces: path, ...more }, minute)
    const ask = (about: string | null, of: string | null = null) =>
      event('question_asked', of, { id: 'q9', question: 'Which?', about, to: 'person' }, 9)
    const on = (events: TadeEvent[], tasks: WaitingTask[] = []) =>
      fold(events, tasks).find((one) => one.kind !== 'document')?.aboutDocument
    const settled = event('document_triaged', 'tade/a', { path: 'p/a.md', decided: 'read' }, 3)
    const a = ready('tade/a', 'p/a.md', 1)
    // Decided already, so the question is an item of its own: still about it.
    expect(on([a, settled, ask('doc:tade/a:p/a.md')])).toEqual({ task: 'tade/a', path: 'p/a.md' })
    expect(on([a, settled, ask('doc:tade/a')])).toEqual({ task: 'tade/a', path: 'p/a.md' })
    expect(on([a, settled, ask(null)])).toBeUndefined()
    // A blocked agent's own newest, and never a command's yes or no.
    const own = [ready('tade/b', 'p/old.md', 1), ready('tade/b', 'p/new.md', 2)]
    const stands = (mark: WaitingTask['mark']) =>
      on(own, [task({ task: 'tade/b', mark, reason: 'stopped' })])
    expect(stands('needs-you')).toEqual({ task: 'tade/b', path: 'p/new.md' })
    expect(stands('failed')).toBeUndefined()
  })

  it('joins a question an agent asked to the document it handed over, and its stop with it', () => {
    const path = 'p/plan.md'
    const ready = event('document_ready', 'tade/plan', { produces: path, waits: true }, 1)
    const asked = event(
      'question_asked',
      'tade/plan',
      { id: 'q8', question: 'A or B?', options: ['A', 'B'], by: 'agent', to: 'orchestrator' },
      2,
    )
    const stopped = task({ task: 'tade/plan', mark: 'needs-you', reason: 'asked a question' })
    const one = fold([ready, asked], [stopped])
    expect(one).toHaveLength(1)
    // With Tade first as a question, but a document waits on the person all the same.
    expect(one[0]).toMatchObject({ kind: 'document', owner: 'person', group: 'asks', asked: 'q8' })
    // Nobody asked: read and decide, under its own heading.
    const alone = fold([event('document_ready', 'tade/plan', { produces: path }, 1)])
    expect(alone[0]).toMatchObject({ group: 'decide', says: 'read and decide', asked: null })
    // Answered, and decided by that answer: gone.
    const answered = event('question_answered', 'tade/plan', { id: 'q8', answer: 'A' }, 3)
    const decided = event(
      'document_triaged',
      'tade/plan',
      { path, by: 'person', decided: 'A', via: 'answer' },
      3,
    )
    expect(fold([ready, asked, answered, decided])).toEqual([])
  })

  it('takes a proposal off once it is decided, and the trace says who decided', () => {
    const decided = event(
      'proposal_decided',
      'tade/skill-drift',
      { decision: 'leave', because: 'already fixed', by: 'orchestrator' },
      5,
    )
    expect(fold([leftover(1), decided])).toEqual([])
    expect(answeredFrom([leftover(1), decided])).toEqual([
      expect.objectContaining({
        kind: 'proposal',
        task: 'tade/skill-drift',
        answer: 'leave: already fixed',
        by: 'orchestrator',
      }),
    ])
  })
})

describe('questions put with tade_ask', () => {
  const asked = (to: 'person' | 'orchestrator', minute = 1, id = 'q7') =>
    event(
      'question_asked',
      'tade/spike',
      {
        id,
        question: 'Which direction?',
        options: ['A', 'B', 'C'],
        recommended: 0,
        to,
        by: 'agent',
      },
      minute,
    )

  it('is the orchestrator’s first when an agent asks, and the person’s once passed on', () => {
    const first = fold([asked('orchestrator')])
    expect(first[0]).toMatchObject({ kind: 'asked', owner: 'orchestrator', group: 'tade' })
    const passed = event(
      'question_asked',
      'tade/spike',
      { id: 'q7', to: 'person', passing: 'it is a taste call' },
      2,
    )
    const now = fold([asked('orchestrator'), passed])
    expect(now).toHaveLength(1)
    expect(now[0]).toMatchObject({
      key: 'asked:q7',
      owner: 'person',
      group: 'asks',
      says: 'Which direction?',
      options: ['A', 'B', 'C'],
      recommended: 0,
      asked: 'q7',
    })
    expect(askedIn([asked('orchestrator'), passed])[0]?.why).toBe('it is a taste call')
  })

  it('is one entry with the stop its agent made for it, keyed on the question, before and after it is passed on', () => {
    const stopped = task({
      task: 'tade/spike',
      mark: 'needs-you',
      reason: 'asks you: Which direction?',
    })
    const passed = event('question_asked', 'tade/spike', { id: 'q7', to: 'person' }, 2)
    const before = fold([asked('orchestrator')], [stopped])
    expect(before.map((one) => [one.key, one.owner])).toEqual([['asked:q7', 'person']])
    const after = fold([asked('orchestrator'), passed], [stopped])
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({
      key: 'asked:q7',
      kind: 'asked',
      owner: 'person',
      group: 'asks',
      task: 'tade/spike',
      options: ['A', 'B', 'C'],
      asked: 'q7',
    })
    expect(waitingCounts(after)).toEqual({ total: 1, unseen: 1 })
    // Another task's stop is its own, and an answered question folds nothing.
    const other = task({ task: 'tade/other', mark: 'needs-you', reason: 'r' })
    const answered = event('question_answered', 'tade/spike', { id: 'q7', answer: 'A' }, 3)
    expect(fold([asked('person')], [stopped, other]).map((one) => one.key)).toEqual([
      'asked:q7',
      'blocked:tade/other',
    ])
    expect(fold([asked('person'), answered], [stopped]).map((one) => one.key)).toEqual([
      'blocked:tade/spike',
    ])
  })

  it('leaves once answered, and keeps who answered and from where', () => {
    const answered = event(
      'question_answered',
      'tade/spike',
      { id: 'q7', answer: 'A', picked: 0, by: 'device 0123456789abcdef' },
      9,
    )
    expect(fold([asked('person'), answered])).toEqual([])
    expect(answeredFrom([asked('person'), answered])).toEqual([
      {
        key: 'asked:q7',
        kind: 'asked',
        task: 'tade/spike',
        says: 'Which direction?',
        answer: 'A',
        by: 'person',
        device: '0123456789abcdef',
        at: T0 + 9 * MINUTE,
        mine: true,
        said: null,
      },
    ])
  })

  it('takes the first answer and never a second, and refuses a recommendation it cannot point at', () => {
    const odd = event(
      'question_asked',
      null,
      { id: 'q9', question: 'Go?', options: ['yes'], recommended: 4, to: 'person' },
      1,
    )
    const once = event(
      'question_answered',
      null,
      { id: 'q9', answer: 'yes', by: 'orchestrator' },
      2,
    )
    const again = event('question_answered', null, { id: 'q9', answer: 'no', by: 'you' }, 3)
    const [one] = askedIn([odd, once, again])
    expect(one?.recommended).toBeNull()
    expect(one?.answered).toMatchObject({ answer: 'yes', by: 'orchestrator' })
  })
  it('closes a question its orchestrator withdrew, and counts it as nobody’s answer', () => {
    const asked = event(
      'question_asked',
      null,
      { id: 'q5', question: 'Which route?', options: ['A', 'B'], to: 'person', by: 'orchestrator' },
      1,
    )
    const withdrawn = event('question_withdrawn', null, { id: 'q5', withdrawing: 'moot now' }, 2)
    const late = event('question_answered', null, { id: 'q5', answer: 'A', by: 'you' }, 3)
    const [one] = askedIn([asked, withdrawn, late])
    // Closed, never answered — and an answer after it is not taken.
    expect(one).toMatchObject({ answered: null, withdrawn: { why: 'moot now' } })
    expect(fold([asked, withdrawn])).toEqual([])
    // Not in the trace of what was answered, least of all as the person's.
    expect(answeredFrom([asked, withdrawn], 0)).toEqual([])
  })

  it('never lets a withdrawal close an agent’s question', () => {
    const asked = event(
      'question_asked',
      'tade/a',
      { id: 'q6', question: 'Fold?', to: 'orchestrator', by: 'agent' },
      1,
    )
    const passed = event(
      'question_asked',
      'tade/a',
      { id: 'q6', to: 'person', by: 'orchestrator' },
      2,
    )
    const withdrawn = event('question_withdrawn', 'tade/a', { id: 'q6', withdrawing: 'x' }, 3)
    expect(askedIn([asked, passed, withdrawn])[0]?.withdrawn).toBeUndefined()
    expect(fold([asked, passed, withdrawn])).toHaveLength(1)
  })
})

describe('seen', () => {
  const blocked = task({ task: 'tade/c', mark: 'needs-you', reason: 'turn ended red' })

  it('is unseen until a look names it, and seen takes nothing away', () => {
    const [item] = fold([], [blocked])
    expect(item?.seen).toBe(false)
    const look = event('inbox_seen', null, { items: [seenMark(item!)], surface: 'window' })
    const after = fold([look], [blocked])
    expect(after).toHaveLength(1)
    expect(after[0]?.seen).toBe(true)
    expect(waitingCounts(after)).toEqual({ total: 1, unseen: 0 })
  })

  it('makes a changed item unseen again', () => {
    const [item] = fold([], [blocked])
    const look = event('inbox_seen', null, { items: [seenMark(item!)] })
    const changed = task({ task: 'tade/c', mark: 'needs-you', reason: 'turn ended dirty' })
    expect(fold([look], [changed])[0]?.seen).toBe(false)
  })
})

describe('the trace of what was answered', () => {
  it('keeps what waited on somebody and never what a rule allowed by itself', () => {
    const lines = [
      event(
        'permission_granted',
        'tade/a',
        { prompt: 'harness', by: 'rule', summary: 'git status' },
        1,
      ),
      event(
        'permission_granted',
        'tade/a',
        { prompt: 'harness', by: 'you', summary: 'rm -r x' },
        2,
      ),
      event(
        'permission_denied',
        'tade/b',
        { requestId: 'r9', tool: 'bash', summary: 'curl x', said: 'no network' },
        3,
      ),
    ]
    const trace = answeredFrom(lines)
    expect(trace.map((one) => [one.kind, one.answer, one.by])).toEqual([
      ['approval', 'denied: no network', 'unknown'],
      ['lane', 'allowed', 'person'],
    ])
    expect(answeredFrom(lines, T0 + 3 * MINUTE)).toHaveLength(1)
  })

  it('names who answered in its own words', () => {
    expect(answeredBy('you')).toEqual({ by: 'person', device: null })
    expect(answeredBy('orchestrator')).toEqual({ by: 'orchestrator', device: null })
    expect(answeredBy('agent').by).toBe('agent')
    expect(answeredBy(undefined).by).toBe('unknown')
  })
})

describe('an answer typed in an agent’s own lane', () => {
  const agentAsks = (id: string, minute: number, task = 'tade/spike') =>
    event(
      'question_asked',
      task,
      { id, question: `question ${id}`, to: 'orchestrator', by: 'agent' },
      minute,
    )
  const typed = (minute: number, task = 'tade/spike') =>
    event('person_answered', task, { words: 'go with A', how: 'lane' }, minute)

  it('answers that agent’s newest open question, as the person’s, and the trace says so', () => {
    const lines = [agentAsks('q1', 1), agentAsks('q2', 2), typed(3)]
    const [first, second] = askedIn(lines)
    expect(second?.answered).toMatchObject({ answer: 'go with A', by: 'person' })
    expect(first?.answered).toBeNull()
    expect(answeredFrom(lines)[0]).toMatchObject({
      key: 'asked:q2',
      kind: 'asked',
      says: 'question q2',
      answer: 'go with A',
      by: 'person',
    })
    expect(fold(lines).map((one) => one.key)).toEqual(['asked:q1'])
  })

  it('answers nothing of another task’s, nor a question already answered', () => {
    const answered = event(
      'question_answered',
      'tade/spike',
      { id: 'q1', answer: 'B', by: 'orchestrator' },
      2,
    )
    const lines = [agentAsks('q1', 1), answered, typed(3), typed(4, 'tade/other')]
    expect(askedIn(lines)[0]?.answered).toMatchObject({ answer: 'B', by: 'orchestrator' })
    expect(answeredFrom(lines).map((one) => one.answer)).toEqual(['B'])
  })

  it('answers the orchestrator’s question about that task’s document, not another task’s', () => {
    const ready = (task: string, minute: number) =>
      event('document_ready', task, { produces: 'p/plan.md', waits: true }, minute)
    const orchestratorAsks = (id: string, minute: number, task: string) =>
      event(
        'question_asked',
        null,
        {
          id,
          question: `question ${id}`,
          to: 'person',
          by: 'orchestrator',
          about: `doc:${task}:p/plan.md`,
        },
        minute,
      )
    const lines = [
      ready('tade/spike', 1),
      ready('tade/other', 2),
      orchestratorAsks('q1', 3, 'tade/spike'),
      orchestratorAsks('q2', 4, 'tade/other'),
      typed(5),
    ]
    const [first, second] = askedIn(lines)
    expect(first?.answered).toMatchObject({ answer: 'go with A', by: 'person' })
    expect(second?.answered).toBeNull()
    expect(documentsIn(lines).find((one) => one.task === 'tade/spike')?.triaged).toMatchObject({
      by: 'person',
      decided: 'go with A',
    })
    expect(answeredFrom(lines)[0]).toMatchObject({
      key: 'asked:q1',
      answer: 'go with A',
      by: 'person',
    })
    expect(fold(lines).map((one) => one.key)).toEqual(['doc:tade/other:p/plan.md'])
  })

  it('answers a question about that agent’s own question, whoever put it', () => {
    const about = event(
      'question_asked',
      null,
      {
        id: 'q2',
        question: 'question q2',
        to: 'person',
        by: 'orchestrator',
        about: 'asked:q1',
      },
      2,
    )
    const lines = [agentAsks('q1', 1), about, typed(3)]
    const [first, second] = askedIn(lines)
    expect(second?.answered).toMatchObject({ answer: 'go with A', by: 'person' })
    expect(first?.answered).toBeNull()
    expect(answeredFrom(lines)[0]).toMatchObject({ key: 'asked:q2', by: 'person' })
  })
})

describe('what a question is about', () => {
  const ready = event(
    'document_ready',
    'tade/plan',
    { produces: 'p/plan.md', asked: 'A or B?', waits: true },
    1,
  )
  const proposed = event(
    'task_created',
    'tade/skill-drift',
    { proposed: true, title: 'the recipe drifted' },
    2,
  )

  it('is found by every name the orchestrator gives it, and carries its task', () => {
    const items = fold([ready, proposed])
    for (const named of [
      'doc:tade/plan',
      'doc:tade/plan:p/plan.md',
      'document:tade/plan',
      'tade/plan',
    ]) {
      expect(resolveAbout(items, named)).toMatchObject({
        key: 'doc:tade/plan:p/plan.md',
        task: 'tade/plan',
      })
    }
    expect(resolveAbout(items, 'proposal:tade/skill-drift').task).toBe('tade/skill-drift')
  })

  it('finds a question by its id', () => {
    const asks = event(
      'question_asked',
      'tade/x',
      { id: 'q7', question: 'Why?', to: 'orchestrator', by: 'agent' },
      1,
    )
    expect(resolveAbout(fold([asks]), 'asked:q7')).toMatchObject({
      key: 'asked:q7',
      task: 'tade/x',
    })
  })

  it('refuses what names nothing, saying what it could have named', () => {
    const items = fold([ready, proposed])
    expect(() => resolveAbout(items, 'doc:tade/elsewhere')).toThrow(
      /names nothing that waits.*doc:tade\/plan:p\/plan\.md, proposal:tade\/skill-drift/,
    )
    expect(() => resolveAbout([], 'plan')).toThrow('Nothing waits that a question could be about')
  })

  it('takes a task’s name alone only where it has exactly one document waiting', () => {
    const second = event('document_ready', 'tade/plan', { produces: 'p/other.md', waits: true }, 3)
    expect(() => resolveAbout(fold([ready, second]), 'tade/plan')).toThrow('names nothing')
  })
})

describe('handed to Tade', () => {
  const asks = event(
    'question_asked',
    null,
    { id: 'q1', question: 'Which first?', options: ['A', 'B'], to: 'person', by: 'orchestrator' },
    1,
  )
  /** A few minutes after the hand, well inside `HANDED_MOST_MS`. */
  const SOON = T0 + 6 * MINUTE
  const hand = (minute: number, keys = ['asked:q1']) =>
    event('inbox_handed', null, { keys, said: 'only A, and ask me again in a week' }, minute)

  it('is with Tade, uncounted, with the person’s words on it', () => {
    const [item] = fold([asks, hand(2)], [], SOON)
    expect(item).toMatchObject({
      owner: 'orchestrator',
      group: 'tade',
      handed: { said: 'only A, and ask me again in a week' },
      back: false,
    })
    expect(waitingCounts(fold([asks, hand(2)], [], SOON)).total).toBe(0)
  })

  it('comes back to the person, unseen and marked, when Tade gives it back', () => {
    const looked = event('inbox_seen', null, { items: [seenMark(fold([asks], [], SOON)[0]!)] }, 1)
    const back = event('inbox_back', null, { keys: ['asked:q1'], why: 'turn ended' }, 5)
    const [item] = fold([asks, looked, hand(2), back], [], SOON)
    expect(item).toMatchObject({
      owner: 'person',
      group: 'asks',
      handed: null,
      back: true,
      seen: false,
    })
  })

  it('comes back by itself when Tade has had it too long, so nothing sits with Tade for ever', () => {
    const late = T0 + 2 * MINUTE + HANDED_MOST_MS + MINUTE
    expect(fold([asks, hand(2)], [], late)[0]).toMatchObject({ owner: 'person', back: true })
  })

  it('is settled, not back, once Tade answers it', () => {
    const answered = event(
      'question_answered',
      null,
      { id: 'q1', answer: 'A', by: 'orchestrator' },
      3,
    )
    expect(fold([asks, hand(2), answered], [], SOON)).toEqual([])
  })

  it('reaches the document a question is on, by either key', () => {
    const ready = event(
      'document_ready',
      'tade/plan',
      { produces: 'p/plan.md', asked: 'A or B?', waits: true },
      1,
    )
    expect(fold([ready, hand(2, ['doc:tade/plan:p/plan.md'])], [], SOON)[0]).toMatchObject({
      owner: 'orchestrator',
    })
  })

  it('takes no hand from before the item began waiting', () => {
    const later = event(
      'question_asked',
      null,
      { id: 'q1', question: 'Which first?', to: 'person', by: 'orchestrator' },
      4,
    )
    expect(fold([hand(2), later], [], SOON)[0]).toMatchObject({ owner: 'person', back: false })
  })
})

describe('a gate’s red, answered or handed over', () => {
  // The 26 Dec day: a done-gate red holds the task at `blocked:`, its question
  // joins that stop, and the person answers it and hands it over — and then the
  // tool that should settle it fails.
  const held = 'shop/plans'
  const stop = task({ task: held, mark: 'needs-you', reason: 'done-gate red', since: T0 })
  const asks = event(
    'question_asked',
    held,
    {
      id: 'done-gate:r1',
      question: 'the done-gate found 1 looks wrong',
      options: ['Send it back to the agent', 'Overrule it', 'Leave it'],
      about: `blocked:${held}`,
      to: 'person',
      by: 'tade',
    },
    1,
  )
  const answered = event(
    'question_answered',
    held,
    { id: 'done-gate:r1', answer: 'Send it back to the agent', picked: 0, by: 'you' },
    3,
  )
  const handed = event('inbox_handed', null, { keys: [`blocked:${held}`], said: 'send it back' }, 2)
  const back = event('inbox_back', null, { keys: [`blocked:${held}`], why: 'turn ended' }, 4)
  const gatedFold = (events: readonly TadeEvent[], now = NOW, gated = new Set([held])) =>
    waitingItems({
      tasks: [stop],
      asked: askedIn(events),
      handed: inboxHandedIn(events),
      seen: inboxSeenIn(events),
      gated,
      now,
    })

  it('is Tade’s once the person answers it, and never back with them unsettled', () => {
    const [item] = gatedFold([asks, answered])
    expect(item).toMatchObject({ owner: 'orchestrator', group: 'tade', back: false })
    expect(waitingCounts(gatedFold([asks, answered])).total).toBe(0)
  })

  it('stays with Tade when handed over, whatever its turn left and however long it takes', () => {
    const late = T0 + 2 * MINUTE + HANDED_MOST_MS + 10 * MINUTE
    for (const events of [
      [asks, handed, back],
      [asks, handed, back, answered],
    ]) {
      for (const now of [NOW, late]) {
        expect(gatedFold(events, now)[0]).toMatchObject({ owner: 'orchestrator', back: false })
      }
    }
  })

  it('is the person’s again only once the gate stops holding and asks again', () => {
    // Settled: the gate holds nothing, and its stop is gone from the tasks.
    expect(
      waitingItems({ tasks: [], asked: askedIn([asks, answered]), gated: new Set(), now: NOW }),
    ).toEqual([])
    // Red again on a later look: a new question, the person's to answer.
    const again = event(
      'question_asked',
      held,
      { ...asks.detail, id: 'done-gate:r2', question: 'the done-gate found 1 not done' },
      10,
    )
    expect(gatedFold([asks, answered, again])[0]).toMatchObject({
      owner: 'person',
      asked: 'done-gate:r2',
    })
  })

  it('still comes back unsettled on a task no gate holds', () => {
    expect(gatedFold([asks, handed, back], NOW, new Set())[0]).toMatchObject({
      owner: 'person',
      back: true,
    })
  })
})

describe('answered, as a history you can trust', () => {
  it('is yours when you answered it, when it was put to you, or when Tade carried out your words', () => {
    const lines = [
      event(
        'question_asked',
        null,
        { id: 'q1', question: 'Which?', to: 'person', by: 'orchestrator' },
        1,
      ),
      event(
        'question_asked',
        'tade/a',
        { id: 'q2', question: 'Fold?', to: 'orchestrator', by: 'agent' },
        1,
      ),
      event(
        'question_asked',
        'tade/a',
        { id: 'q3', question: 'Split?', to: 'orchestrator', by: 'agent' },
        1,
      ),
      event('question_answered', null, { id: 'q1', answer: 'A', by: 'you' }, 2),
      // Tade decided an agent's question on its own: not yours.
      event('question_answered', 'tade/a', { id: 'q2', answer: 'fold', by: 'orchestrator' }, 3),
      event('inbox_handed', null, { keys: ['asked:q3'], said: 'split it, small' }, 4),
      event('question_answered', 'tade/a', { id: 'q3', answer: 'split', by: 'orchestrator' }, 5),
    ]
    const trace = answeredFrom(lines)
    expect(trace.map((one) => [one.key, one.mine, one.said])).toEqual([
      ['asked:q3', true, 'split it, small'],
      ['asked:q2', false, null],
      ['asked:q1', true, null],
    ])
  })

  it('says a document closed on your words was yours, as one row', () => {
    const lines = [
      event('document_ready', 'tade/plan', { produces: 'p/plan.md' }, 1),
      event(
        'document_answered',
        'tade/plan',
        { path: 'p/plan.md', words: 'go with B', by: 'you' },
        2,
      ),
      event(
        'document_triaged',
        'tade/plan',
        { path: 'p/plan.md', decided: 'Queued B', by: 'orchestrator' },
        3,
      ),
    ]
    expect(answeredFrom(lines)).toEqual([
      expect.objectContaining({
        kind: 'document',
        answer: 'Queued B',
        by: 'orchestrator',
        mine: true,
        said: 'go with B',
      }),
    ])
  })

  it('counts a proposal Tade decided alone as Tade’s, and one it decided on your line as yours', () => {
    const lines = [
      leftover(1),
      event(
        'proposal_decided',
        'tade/skill-drift',
        { decision: 'leave', because: 'covered', by: 'orchestrator' },
        2,
      ),
      event(
        'proposal_decided',
        'tade/other',
        { decision: 'start', because: 'asked', by: 'orchestrator', said: 'start the other one' },
        3,
      ),
    ]
    expect(answeredFrom(lines).map((one) => [one.key, one.mine, one.said])).toEqual([
      ['proposal:tade/other', true, 'start the other one'],
      ['proposal:tade/skill-drift', false, null],
    ])
  })

  it('leaves out a document decided on a question’s answer: the answer is its row', () => {
    const lines = [
      event(
        'question_asked',
        'tade/plan',
        {
          id: 'q1',
          question: 'A or B?',
          to: 'person',
          by: 'orchestrator',
          about: 'doc:tade/plan:p/plan.md',
        },
        1,
      ),
      event('question_answered', 'tade/plan', { id: 'q1', answer: 'B', by: 'you' }, 2),
      event(
        'document_triaged',
        'tade/plan',
        { path: 'p/plan.md', decided: 'B', by: 'person', via: 'answer' },
        2,
      ),
    ]
    expect(answeredFrom(lines).map((one) => one.key)).toEqual(['asked:q1'])
  })

  it('groups by the day, and reaches back a week', () => {
    // Tests run in UTC (vitest.config.ts), so midnight is 00:00Z.
    const now = Date.parse('2026-12-20T10:00:00Z')
    expect(answeredDay(Date.parse('2026-12-20T00:00:00Z'), now)).toBe('today')
    expect(answeredDay(Date.parse('2026-12-19T23:59:00Z'), now)).toBe('yesterday')
    expect(answeredDay(Date.parse('2026-12-14T00:00:00Z'), now)).toBe('week')
    expect(answeredDay(Date.parse('2026-12-13T23:59:00Z'), now)).toBeNull()
    expect(answeredSince(now)).toBe(Date.parse('2026-12-14T00:00:00Z'))
  })
})

describe('left for later', () => {
  const asks = (id: string, minute = 1) =>
    event(
      'question_asked',
      null,
      { id, question: `Which ${id}?`, options: ['A', 'B'], to: 'person', by: 'orchestrator' },
      minute,
    )
  const rev = (id: string) => `person:${id}`
  const later = (key: string, until: number | null, minute: number, at = rev(key.slice(6))) =>
    event('inbox_later', null, { key, rev: at, until }, minute)

  it('is nobody’s until its time, counted nowhere, in a LATER group of its own', () => {
    const items = fold([asks('q1'), asks('q2'), later('asked:q1', NOW + 60 * MINUTE, 3)])
    expect(items.map((one) => [one.key, one.owner, one.group])).toEqual([
      ['asked:q2', 'person', 'asks'],
      ['asked:q1', 'later', 'later'],
    ])
    expect(items[1]?.later).toEqual({ at: T0 + 3 * MINUTE, until: NOW + 60 * MINUTE })
    expect(waitingCounts(items).total).toBe(1)
  })

  it('comes back by itself when its time comes: first, unseen, and marked', () => {
    const until = T0 + 10 * MINUTE
    const lines = [asks('q2'), asks('q1', 2), later('asked:q1', until, 3)]
    const looked = event(
      'inbox_seen',
      null,
      { items: fold(lines, [], T0 + 5 * MINUTE).map(seenMark) },
      4,
    )
    const items = fold([...lines, looked], [], until + 1)
    expect(items[0]).toMatchObject({
      key: 'asked:q1',
      owner: 'person',
      returned: true,
      seen: false,
    })
    expect(items[1]).toMatchObject({ key: 'asked:q2', returned: false, seen: true })
  })

  it('waits until what it asks changes, where it was left for that', () => {
    const left = fold([asks('q1'), later('asked:q1', null, 3)], [], NOW + 99 * 60 * MINUTE)
    expect(left[0]).toMatchObject({ owner: 'later', later: { until: null } })
    // Passed to Tade and back: another rev, so it is back.
    const back = [
      asks('q1'),
      later('asked:q1', null, 3),
      event('inbox_handed', null, { keys: ['asked:q1'], said: 'you do it' }, 4),
      event('inbox_back', null, { keys: ['asked:q1'] }, 5),
    ]
    expect(fold(back, [], T0 + 6 * MINUTE)[0]).toMatchObject({ owner: 'person', back: true })
  })

  it('is taken back out early with until 0, and is left alone once answered', () => {
    const out = fold([asks('q1'), later('asked:q1', null, 3), later('asked:q1', 0, 4)])
    expect(out[0]).toMatchObject({ owner: 'person', later: null, returned: false })
    const done = event('question_answered', null, { id: 'q1', answer: 'A', by: 'you' }, 5)
    expect(fold([asks('q1'), later('asked:q1', null, 3), done])).toEqual([])
  })

  it('counts the times by the local calendar: an hour, tomorrow 9:00, the next Monday 9:00', () => {
    const friday = new Date(2026, 11, 18, 16, 30).getTime()
    expect(laterUntil('hour', friday)).toBe(friday + 60 * MINUTE)
    expect(laterUntil('morning', friday)).toBe(new Date(2026, 11, 19, 9).getTime())
    expect(laterUntil('monday', friday)).toBe(new Date(2026, 11, 21, 9).getTime())
    const monday = new Date(2026, 11, 21, 8).getTime()
    expect(laterUntil('monday', monday)).toBe(new Date(2026, 11, 28, 9).getTime())
    expect(laterUntil('changes', friday)).toBeNull()
  })
})

describe('what followed an answer', () => {
  const asked = event(
    'question_asked',
    'tade/plan',
    { id: 'q1', question: 'Build what next?', to: 'person', by: 'orchestrator' },
    1,
  )
  const answer = event('question_answered', 'tade/plan', { id: 'q1', answer: 'both', by: 'you' }, 2)

  it('says the agent told, the work queued and whether it started, and the document recorded', () => {
    const lines = [
      asked,
      answer,
      event('message_sent', 'tade/plan', { how: 'steer', said: 'both' }, 2),
      event(
        'document_triaged',
        'tade/plan',
        { path: 'p/plan.md', decided: 'both', by: 'person', via: 'answer' },
        2,
      ),
      event('task_created', 'tade/sleeps', { follows: ['tade/plan'] }, 3),
      event('task_created', 'tade/spike', { after: ['tade/plan'] }, 3),
      event('run_started', 'tade/sleeps', {}, 4),
      // Work about something else follows nothing here.
      event('task_created', 'tade/other', { follows: ['tade/elsewhere'] }, 3),
    ]
    const trace = answeredFrom(lines)
    const followed = followedOf(trace, lines, NOW)
    expect(followed.get(trace[0]!)).toEqual({
      lines: [
        'told its agent',
        'plan.md recorded decided',
        '2 queued: sleeps (working), spike (waits)',
      ],
      nothingYet: false,
    })
  })

  it('says nothing done yet once a while has gone with nothing, and never for an approval', () => {
    const quiet = [asked, answer]
    const trace = answeredFrom(quiet)
    expect(followedOf(trace, quiet, T0 + 2 * MINUTE).get(trace[0]!)?.nothingYet).toBe(false)
    expect(
      followedOf(trace, quiet, T0 + 2 * MINUTE + NOTHING_YET_MS).get(trace[0]!)?.nothingYet,
    ).toBe(true)
    const allowed = [
      event('permission_granted', 'tade/a', { requestId: 'r1', tool: 'bash', by: 'you' }, 2),
    ]
    const approvals = answeredFrom(allowed)
    expect(followedOf(approvals, allowed, NOW).get(approvals[0]!)).toEqual({
      lines: [],
      nothingYet: false,
    })
  })

  it('looks only at what came after the answer, and only at the person’s', () => {
    const before = event('message_sent', 'tade/plan', { how: 'steer', said: 'x' }, 1)
    const lines = [asked, before, answer]
    const trace = answeredFrom(lines)
    expect(followedOf(trace, lines, NOW).get(trace[0]!)?.lines).toEqual([])
    const tade = [
      event(
        'question_asked',
        'tade/a',
        { id: 'q9', question: '?', to: 'orchestrator', by: 'agent' },
        1,
      ),
      event('question_answered', 'tade/a', { id: 'q9', answer: 'x', by: 'orchestrator' }, 2),
    ]
    const theirs = answeredFrom(tade)
    expect(followedOf(theirs, tade, NOW).has(theirs[0]!)).toBe(false)
  })
})

// An Inbox option that changes settings (`tade_ask`'s `sets`, `inbox-sets.ts`):
// read off the question's own line, only where the orchestrator asked it
// itself, and all of it or none of it — a press applying part of what was
// shown applies something else.
describe('what an option changes', () => {
  const OFF: SetChange = {
    path: 'mcp.servers.linear.enabled',
    value: 'false',
    was: 'true',
    title: 'linear MCP server',
    reach: 'an MCP server is somebody else’s code with tools your agents will call',
  }
  const ask = (detail: Record<string, unknown>, task: string | null = null) =>
    event('question_asked', task, detail)

  it('is read off the orchestrator’s own question, one list per option, onto its Inbox item', () => {
    const lines = [
      ask({
        id: 'q1',
        question: 'Turn the linear server off?',
        options: ['Turn it off', 'Leave it'],
        sets: [[OFF], []],
        to: 'person',
        by: 'orchestrator',
      }),
    ]
    const [asked] = askedIn(lines)
    expect(asked?.sets).toEqual([[OFF], []])
    expect(setsAt(asked ?? {}, 0)).toEqual([OFF])
    expect(setsAt(asked ?? {}, 1)).toEqual([])
    expect(fold(lines)[0]?.sets).toEqual([[OFF], []])
  })

  it('is never read off an agent’s question, however the orchestrator passes it on', () => {
    const lines = [
      ask(
        {
          id: 'q2',
          question: 'Off?',
          options: ['Off'],
          sets: [[OFF]],
          to: 'orchestrator',
          by: 'agent',
        },
        'app/plan',
      ),
      ask(
        { id: 'q2', to: 'person', by: 'orchestrator', passing: 'yours', sets: [[OFF]] },
        'app/plan',
      ),
    ]
    const [asked] = askedIn(lines)
    expect(asked?.to).toBe('person')
    expect(asked?.sets ?? null).toBeNull()
    expect(fold(lines).find((one) => one.asked === 'q2')?.sets ?? null).toBeNull()
  })

  it('is nothing at all where any of it is not well made, never part of it', () => {
    expect(setsOf({ sets: [[OFF]] }, 2)).toBeNull()
    expect(setsOf({ sets: [[OFF, { ...OFF, title: '' }]] }, 1)).toBeNull()
    expect(setsOf({ sets: [[{ ...OFF, value: 7 }]] }, 1)).toBeNull()
    expect(setsOf({ sets: [[], []] }, 2)).toBeNull()
    expect(setsOf({}, 2)).toBeNull()
  })

  it('is said plainly, unset said rather than drawn as nothing, and answered at what it changes', () => {
    expect(setChangeSays(OFF)).toBe('linear MCP server: true → false')
    expect(setChangeSays({ ...OFF, was: '' })).toBe('linear MCP server: unset → false')
    expect(setsRev([])).toBe('open')
    expect(setsRev([OFF])).toMatch(/^open:[0-9a-f]{8}$/)
    expect(setsRev([OFF])).not.toBe(setsRev([{ ...OFF, value: 'true' }]))
    expect(watchOf(watchPath('app', 'review.ci'))).toEqual({ project: 'app', watch: 'review.ci' })
    expect(watchOf('mcp.servers.linear.enabled')).toBeNull()
  })
})

describe('a question written round its document', () => {
  const MOCK_AT =
    '/Users/mujacic/.tade/projects/tade/documents/mock-of-the-project-side/project-side-mock.html'
  /** As it was put on 2 Jan 2027, when Amir's Inbox drew it as thirteen lines with the path in them. */
  const MOCK_ASKED = `The mock is ready: ${MOCK_AT}. Which direction should be built? All three show Stop, Start or Close in each agent's row, the rest under ⋯, and "Close 2 finished" on Agents, on the closed Duo too. Open it in away to try those buttons; in the app folds, tabs and menus work, but Stop, Start and Close do nothing. I have not seen it drawn in a browser or on a device, so the first look may turn up layout faults.`
  const task_ = 'tade/mock-of-the-project-side'
  const put = (over: Record<string, unknown> = {}) =>
    event('question_asked', task_, {
      ...{ id: 'bb4f1793', question: MOCK_ASKED, to: 'person', by: 'agent', recommended: 0 },
      ...{ options: ['A: one list in three groups', 'B: four tabs'], ...over },
    })
  const only = (...events: TadeEvent[]) =>
    waitingItems({
      tasks: [],
      asked: askedIn(events),
      documents: documentsIn(events),
      now: NOW,
    })[0]

  it('is the question alone, the rest beside it, and no path on any of them', () => {
    const item = only(put({ document: { task: task_, path: MOCK_AT, title: 'Three directions' } }))
    expect(item?.asks).toBe('Which direction should be built?')
    expect(item?.more).toContain('The mock is ready: project-side-mock.html.')
    expect(`${item?.says} ${item?.more}`).not.toContain('/documents/')
    // Older apps draw `says`: the whole of it is still there.
    expect(item?.says).toContain('layout faults')
  })

  it('is tied to the document found as it was asked, by its title', () => {
    const item = only(put({ document: { task: task_, path: MOCK_AT, title: 'Three directions' } }))
    expect(item?.aboutDocument).toEqual({ task: task_, path: MOCK_AT })
    expect(item?.pageTitle).toBe('Three directions')
  })

  it('keeps its details, and why Tade passed it on, under the answers', () => {
    const item = only(
      put({
        to: 'orchestrator',
        question: 'Which should be built?',
        details: 'All three are drawn.',
      }),
      event('question_asked', task_, {
        ...{ id: 'bb4f1793', to: 'person', by: 'orchestrator', passing: 'It is a taste call.' },
      }),
    )
    expect(item?.asks ?? item?.says).toBe('Which should be built?')
    expect(item?.more).toContain('All three are drawn.')
    expect(item?.more).toContain('It is a taste call.')
  })
})
