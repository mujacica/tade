import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { PROPOSAL_DECISIONS, proposalsIn } from '../src/proposals.ts'
import { spendFrom } from '../src/spend.ts'
import {
  findingThread,
  QUIET_MS,
  routeMemory,
  type ScheduleHome,
  THREAD_KEY_MOST,
  THREAD_READS,
  ThreadFolder,
  threadArea,
  threadKind,
  threadOf,
  threadsFrom,
  waitingThreads,
} from '../src/threads.ts'
import { askedIn, waitingItems } from '../src/waiting.ts'

// Where every journal line lands (THREADS.md §3.2), one case per row of its
// table, over a fixture journal written in the real journal's shapes. The
// router is pure and decides nothing a person did not say: each case is lines
// in and a thread out, through the same folds the window uses.

const JOURNAL = new URL('../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const lines = (): TadeEvent[] =>
  readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)

const SCHEDULES: ScheduleHome[] = [
  { id: 'sentry-unsampled', project: 'unsampled', does: 'agent' },
  { id: 'github-tade', project: 'tade', does: 'agent' },
  { id: 'weekday-digest', project: 'vrolta', does: 'ask' },
  { id: 'review-branch-checks-tade', project: 'tade', does: 'agent' },
]
const PROJECTS = ['tade', 'tade-mobile', 'vrolta', 'unsampled']
const NOW = Date.parse('2026-12-27T09:30:00.000Z')

/** Every line routed in order, one memory throughout: where each landed, by its seq. */
function routeAll(events = lines()) {
  const places = placesFrom(events)
  const memory = routeMemory(places)
  const schedules = new Map(SCHEDULES.map((one) => [one.id, one]))
  const out = new Map<number, ReturnType<typeof threadOf>>()
  for (const event of events) out.set(event.seq, threadOf(event, places, memory, schedules))
  return { out, events }
}
const at = (seq: number) => routeAll().out.get(seq)

function fold(events = lines(), now = NOW) {
  const places = placesFrom(events)
  const waiting = waitingItems({
    tasks: [
      {
        task: 'tade/release-0-6-0',
        mark: 'needs-you',
        approval: { id: 'r1', tool: 'Bash', command: 'git push' },
      },
    ],
    proposals: proposalsIn(events),
    asked: askedIn(events),
    now,
  })
  const threads = threadsFrom(events, {
    places,
    projects: PROJECTS,
    schedules: SCHEDULES,
    waiting,
    now,
  })
  return { places, waiting, threads }
}

describe('threadOf: one home per line (§3.2)', () => {
  it('puts an agent’s question in its task’s thread, homed in its project’s section', () => {
    expect(at(11)).toEqual({
      thread: 'task:tade/apns-push-sender',
      home: 'project:tade',
      project: 'tade',
    })
  })

  it('puts an approval in its task’s thread', () => {
    expect(at(12)?.thread).toBe('task:tade/release-0-6-0')
  })

  it('puts a document handed over in its task’s thread', () => {
    expect(at(14)?.thread).toBe('task:tade/threads-research')
  })

  it('puts the orchestrator’s question in the thread its `about` names', () => {
    expect(at(15)?.thread).toBe('task:tade/threads-research')
  })

  it('never puts the orchestrator’s question about nothing in a thread: it is the Inbox’s', () => {
    // The person wrote in topic:t1 at line 17; the question at 18 names nothing,
    // and lands neither there nor in a thread of its own.
    expect(at(18)).toBeNull()
    const lone = lines().filter((one) => one.seq === 18)
    expect(routeAll(lone).out.get(18)).toBeNull()
  })

  it('keeps a question passed on in the thread its agent asked it in', () => {
    expect(at(19)?.thread).toBe('task:tade/apns-push-sender')
    expect(at(20)?.thread).toBe('task:tade/apns-push-sender')
  })

  it('puts a watch’s proposal in its finding’s thread, homed by its schedule, and its task there too', () => {
    expect(at(21)).toEqual({
      thread: 'finding:sentry-unsampled:UNSAMPLED-4F2',
      home: 'project:unsampled',
      project: 'unsampled',
      title: 'TypeError in checkout.ts',
    })
    // The work it proposed is one conversation with the finding, not a second one.
    expect(at(22)?.thread).toBe('finding:sentry-unsampled:UNSAMPLED-4F2')
  })

  it('puts a finding that only tells in its finding’s thread as well', () => {
    expect(at(23)).toMatchObject({ thread: 'finding:github-tade:n-77', home: 'project:tade' })
  })

  it('puts a run that says nowhere it posts in no thread: a project has no default thread now', () => {
    expect(at(24)).toBeNull()
    expect(at(25)).toBeNull()
  })

  it('puts a red check in the thread of the task whose run found it, and a green one nowhere', () => {
    expect(at(26)?.thread).toBe('task:tade/apns-push-sender')
    expect(at(27)).toBeNull()
  })

  it('puts a gate’s red look at a task in that task’s thread', () => {
    const gate = {
      ...lines()[25],
      seq: 950,
      detail: { check: 'done-gate', state: 'failed', by: 'done-gate:tade/away-feed-matches-tui' },
    } as TadeEvent
    const routed = routeAll([gate]).out.get(950)
    expect(routed).toEqual({
      thread: 'task:tade/away-feed-matches-tui',
      home: 'project:tade',
      project: 'tade',
    })
  })

  it('puts the end of a task in its thread', () => {
    expect(at(32)?.thread).toBe('task:tade/apns-push-sender')
  })

  it('puts the orchestrator’s reply in the thread the person wrote from', () => {
    expect(at(31)?.thread).toBe('topic:t1')
  })

  it('makes a task made in a topic that topic’s: one conversation, not two', () => {
    expect(at(28)?.thread).toBe('topic:t1')
    expect(at(29)?.thread).toBe('topic:t1')
    expect(at(30)?.thread).toBe('topic:t1')
  })

  it('puts a chat in #general, which is nobody’s project', () => {
    expect(at(41)).toEqual({ thread: 'task:chats/3', home: 'channel:general', project: null })
  })

  it('places none of what it does not know, nor a person’s line with no thread', () => {
    expect(at(7)?.thread).toBe('effort:release-0-6-0')
    // A channel made, and a kind of line from a newer Tade: no thread's.
    expect(at(2)).toBeNull()
    expect(at(6)).toBeNull()
  })

  it('reads only the kinds it says it reads', () => {
    const { out, events } = routeAll()
    for (const event of events) {
      if (out.get(event.seq) === null) continue
      expect((THREAD_READS as readonly string[]).includes(event.type), event.type).toBe(true)
    }
  })

  it('is pure: the same lines route the same, and the journal is not touched', () => {
    const events = lines()
    const before = JSON.stringify(events)
    const a = [...routeAll(events).out.values()]
    const b = [...routeAll(events).out.values()]
    expect(a).toEqual(b)
    expect(JSON.stringify(events)).toBe(before)
  })
})

describe('a thread agent’s lines (THREADS-FLOW.md §4.5)', () => {
  const line = (seq: number, type: string, task: string, detail = {}): TadeEvent =>
    ({
      seq,
      ts: `2026-12-27T09:0${seq}:00.000Z`,
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: `${task}/agent`,
      detail,
    }) as TadeEvent
  const agentLines = [
    line(1, 'permission_request', 'here/k7f2', { summary: 'rm -rf ~/Downloads/old' }),
    line(2, 'permission_granted', 'here/k7f2', { tool: 'Bash' }),
    line(3, 'failed', 'here/k7f2', { reason: 'it stopped' }),
    line(4, 'permission_request', 'chats/3', { summary: 'ls ~' }),
  ]

  it('lands in its topic, read off its id, homed in #general and nobody’s project', () => {
    const { out } = routeAll(agentLines)
    for (const seq of [1, 2, 3]) {
      expect(out.get(seq)).toEqual({
        thread: 'topic:k7f2',
        home: 'channel:general',
        project: null,
      })
    }
  })

  it('still reads a legacy chat’s lines into its own thread in #general', () => {
    expect(routeAll(agentLines).out.get(4)).toEqual({
      thread: 'task:chats/3',
      home: 'channel:general',
      project: null,
    })
  })

  it('makes one topic thread that is no task’s', () => {
    const threads = threadsFrom(agentLines, { places: placesFrom([]), projects: [], now: NOW })
    const topic = threads.byKey.get('topic:k7f2')
    expect(topic?.lines.map((one) => one.seq)).toEqual([1, 2, 3])
    expect(topic?.task).toBeNull()
    expect(threads.byKey.has('task:here/k7f2')).toBe(false)
  })

  it('files its spend under `here`, never under a project', () => {
    const usage = line(5, 'usage', 'here/k7f2', { model: 'claude-opus-5', tokens: 10, usd: 0.5 })
    const report = spendFrom([usage], { since: 0 })
    expect(report.byProject.here?.usd).toBeCloseTo(0.5)
    expect(Object.keys(report.byProject)).toEqual(['here'])
  })
})

describe('one line per thing said: the person’s words handed to an agent (Kenan, 30 Dec)', () => {
  // What a line typed in a topic with its own agent writes, as the window and the workbench write
  // it: the person's `said`, then the workbench's `message_sent` for the same words steered to
  // `here/<topic>`. The second was drawn as Tade saying them, under Tade's name and mark.
  const event = (seq: number, type: string, task: string | null, detail: object): TadeEvent =>
    ({
      seq,
      ts: `2026-12-30T15:47:0${seq}.000Z`,
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: task ? `${task}/agent` : null,
      detail,
    }) as TadeEvent
  const ASKED = 'who runs this thread, what orchestrator?'
  const folded = (events: TadeEvent[]) =>
    threadsFrom(events, { places: placesFrom(events), projects: [], now: NOW }).byKey.get(
      'topic:c10dd852',
    )
  const started = event(1, 'thread_started', null, {
    thread: 'topic:c10dd852',
    home: 'channel:general',
    title: 'Admin access check',
    said: '',
    by: 'you',
  })

  it('draws a steered line once, as the person’s, never again as Tade’s', () => {
    const thread = folded([
      started,
      event(2, 'said', null, { text: ASKED, thread: 'topic:c10dd852', n: 1, key: 'k1' }),
      event(3, 'message_sent', 'here/c10dd852', { how: 'steer', said: ASKED }),
    ])
    const said = thread?.lines.filter((one) => one.kind === 'said' && one.type !== 'thread_started')
    expect(said?.map((one) => [one.by, one.says])).toEqual([['you', ASKED]])
  })

  it('knows the copy with a mention taken off it, and with where its pictures are kept', () => {
    const thread = folded([
      started,
      event(2, 'said', null, { text: '@c10dd852  look at this', thread: 'topic:c10dd852' }),
      event(3, 'message_sent', 'here/c10dd852', {
        how: 'steer',
        said: 'look at this\n\n(A picture went with this: /tmp/a.png)',
      }),
    ])
    expect(thread?.lines.filter((one) => one.by === 'tade')).toEqual([])
  })

  it('leaves out the words a topic was begun with, told to its agent as its opening prompt', () => {
    const thread = folded([
      { ...started, detail: { ...started.detail, said: ASKED } },
      event(2, 'message_sent', 'here/c10dd852', { how: 'prompt', said: ASKED }),
    ])
    expect(thread?.lines.map((one) => [one.by, one.says])).toEqual([['you', ASKED]])
  })

  it('still says what Tade told an agent of its own accord, and a second telling of the same words', () => {
    const thread = folded([
      started,
      event(2, 'said', null, { text: ASKED, thread: 'topic:c10dd852' }),
      event(3, 'message_sent', 'here/c10dd852', { how: 'steer', said: ASKED }),
      event(4, 'message_sent', 'here/c10dd852', { how: 'steer', said: ASKED }),
      event(5, 'message_sent', 'here/c10dd852', {
        how: 'steer',
        said: 'Your question is answered.',
      }),
    ])
    expect(thread?.lines.filter((one) => one.by === 'tade').map((one) => one.says)).toEqual([
      ASKED,
      'Your question is answered.',
    ])
  })
})

describe('chats from before threads (THREADS-FLOW.md §4.8)', () => {
  const DAY = 24 * 60 * 60_000
  const chat = (task: string, title: string, last: number) => ({
    task,
    title,
    first: last - 60_000,
    last,
  })
  const chats = [
    chat('chats/3', 'what is eating my disk?', NOW - 30 * DAY),
    chat('chats/7', '', NOW - 20 * DAY),
    // Quiet less than two weeks: not folded yet.
    chat('chats/9', 'regal plan, does it make sense?', NOW - 3 * DAY),
  ]

  it('makes each a thread in #general, titled by its first line, marked a chat', () => {
    const threads = threadsFrom([], { places: placesFrom([]), projects: [], chats, now: NOW })
    const three = threads.byKey.get('task:chats/3')
    expect(three).toMatchObject({
      kind: 'task',
      home: 'channel:general',
      project: null,
      title: 'what is eating my disk?',
      chat: true,
      lines: [],
      last: NOW - 30 * DAY,
    })
    // Nothing kept its first line: its name, never an empty row.
    expect(threads.byKey.get('task:chats/7')?.title).toBe('chat 7')
  })

  it('folds a quiet one under Older in #general after two weeks', () => {
    const threads = threadsFrom([], { places: placesFrom([]), projects: [], chats, now: NOW })
    expect(threads.byKey.get('task:chats/3')?.older).toBe(true)
    expect(threads.byKey.get('task:chats/7')?.older).toBe(true)
    expect(threads.byKey.get('task:chats/9')?.older).toBe(false)
  })

  it('carries a surviving record’s message count once, and leaves an unknown one unknown', () => {
    const folder = new ThreadFolder(placesFrom([]))
    const input = {
      places: placesFrom([]),
      projects: [],
      chats: [{ ...chat('chats/3', 'what is eating my disk?', NOW), messages: 4 }],
      now: NOW,
    }
    folder.finish(input)
    const known = folder.finish(input)
    expect(known.byKey.get('task:chats/3')?.messages).toBe(4)
    const unknown = threadsFrom([], {
      places: placesFrom([]),
      projects: [],
      chats: [chat('chats/3', 'what is eating my disk?', NOW)],
      now: NOW,
    })
    expect(unknown.byKey.get('task:chats/3')?.messages).toBeNull()
  })

  it('never folds a pinned one, and folds any other quiet thread of #general', () => {
    const pinned = placesFrom([
      {
        seq: 1,
        ts: new Date(NOW - 40 * DAY).toISOString(),
        type: 'place_pinned',
        urgency: 'routine',
        task: null,
        lane: null,
        run: null,
        detail: { thread: 'task:chats/3', by: 'you' },
      } as TadeEvent,
    ])
    const agent: TadeEvent = {
      seq: 2,
      ts: new Date(NOW - 40 * DAY).toISOString(),
      type: 'permission_request',
      urgency: 'routine',
      task: 'here/k7f2',
      lane: null,
      run: null,
      detail: { summary: 'ls' },
    } as TadeEvent
    const threads = threadsFrom([agent], { places: pinned, projects: [], chats, now: NOW })
    expect(threads.byKey.get('task:chats/3')?.pinned).toBe(true)
    expect(threads.byKey.get('task:chats/3')?.older).toBe(false)
    // Quiet for forty days and pinned nowhere: under Older, whatever its kind.
    expect(threads.byKey.get('topic:k7f2')?.older).toBe(true)
  })

  it('keeps the lines its thread already had, and is a chat whether or not it had any', () => {
    const asked: TadeEvent = {
      seq: 1,
      ts: new Date(NOW - 30 * DAY).toISOString(),
      type: 'permission_request',
      urgency: 'routine',
      task: 'chats/3',
      lane: null,
      run: null,
      detail: { summary: 'ls ~' },
    } as TadeEvent
    const folder = new ThreadFolder(placesFrom([]))
    folder.add(asked)
    const three = folder.finish({ projects: [], chats, now: NOW }).byKey.get('task:chats/3')
    expect(three?.lines.map((one) => one.seq)).toEqual([1])
    // Its task is its old id: what its agent's words are read by, and what brings it back.
    expect(three).toMatchObject({ chat: true, title: 'what is eating my disk?', task: 'chats/3' })
  })

  it('is no chat for a task that is not one, and changes nothing without chats', () => {
    const threads = threadsFrom([], {
      places: placesFrom([]),
      projects: [],
      chats: [chat('tade/refunds', 'not a chat', NOW)],
      now: NOW,
    })
    expect(threads.threads).toEqual([])
    const before = threadsFrom(lines(), {
      places: placesFrom(lines()),
      projects: PROJECTS,
      now: NOW,
    })
    expect(before.threads.some((one) => one.chat)).toBe(false)
  })
})

describe('threadsFrom: every thread, a fold', () => {
  it('gives no project a default thread: there are no sections, only channels', () => {
    const { threads } = fold()
    for (const project of PROJECTS) expect(threads.byKey.has(`general:${project}`)).toBe(false)
  })

  it('makes a topic with a task made from it one thread, holding both', () => {
    const { threads } = fold()
    const topic = threads.byKey.get('topic:t1')
    expect(threads.byKey.has('task:tade/release-notes')).toBe(false)
    expect(topic?.task).toBe('tade/release-notes')
    expect(topic?.title).toBe('Release 0.6.0')
    expect(topic?.lines.map((one) => one.type)).toEqual([
      'thread_started',
      'said',
      // Its card, and no notice beside it that it was asked for.
      'conversation_attached',
      'task_done',
      'said_back',
    ])
  })

  it('folds a proposal’s task into its finding, and never leaves its own thread behind', () => {
    const { threads } = fold()
    expect(threads.byKey.has('task:unsampled/fix-typeerror-checkout')).toBe(false)
    expect(threads.threadOfTask('unsampled/fix-typeerror-checkout')).toBe(
      'finding:sentry-unsampled:UNSAMPLED-4F2',
    )
  })

  it('links a finding into a channel by its follow rule, keeping its home', () => {
    const finding = fold().threads.byKey.get('finding:sentry-unsampled:UNSAMPLED-4F2')
    expect(finding?.home).toBe('project:unsampled')
    expect(finding?.linkedInto).toEqual(['channel:incidents'])
  })

  it('links a task thread into a channel by hand and by a follow rule, never twice', () => {
    const { threads } = fold()
    expect(threads.byKey.get('task:tade/apns-push-sender')?.linkedInto).toEqual([
      'channel:releases',
    ])
    expect(threads.byKey.get('task:tade/release-0-6-0')?.linkedInto).toEqual(['channel:releases'])
    expect(threads.byKey.get('task:tade-mobile/mobile-0-1-0-testflight')?.linkedInto).toEqual([])
  })

  it('links an effort into every project it spans', () => {
    const effort = fold().threads.byKey.get('effort:release-0-6-0')
    expect(effort?.home).toBe('project:tade')
    expect(effort?.linkedInto).toEqual(['project:tade-mobile'])
  })

  it('counts unread after what was seen, never the person’s own lines', () => {
    const topic = fold().threads.byKey.get('topic:t1')
    // Seen up to 09:30: the reply at 09:31 is unread; the person's own lines never count.
    expect(topic?.unread).toBe(1)
  })

  it('makes a thread the person wrote in followed by derivation', () => {
    const { threads } = fold()
    expect(threads.byKey.get('topic:t1')?.followed).toBe(true)
    expect(threads.byKey.get('task:tade/release-0-6-0')?.followed).toBe(false)
  })

  it('folds a quiet section thread under Older after two weeks, never a pinned one or a channel’s', () => {
    const { threads } = fold(lines(), NOW + QUIET_MS + 60 * 60_000)
    expect(threads.byKey.get('task:tade-mobile/mobile-0-1-0-testflight')?.older).toBe(true)
    // A question still waits in it: never folded away, however quiet.
    expect(threads.byKey.get('task:tade/threads-research')?.older).toBe(false)
    expect(threads.byKey.get('topic:t1')?.older).toBe(false)
    expect(threads.byKey.get('task:tade/apns-push-sender')?.older).toBe(false)
  })

  it('lists the newer of two runs caught up in one millisecond first, by its line’s seq', () => {
    // A schedule catching up missed runs fires them oldest due first, so both
    // lines carry one `ts`: the later line is the newer run, whatever its key.
    const ts = '2026-12-27T09:00:00.000Z'
    const fired = (seq: number, due: string): TadeEvent => ({
      seq,
      ts,
      type: 'schedule_fired',
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: {
        schedule: 'weekday-digest',
        due,
        missed: 1,
        ran: true,
        thread: `run:weekday-digest:${due.slice(0, 19)}Z`,
        home: 'channel:releases',
      },
    })
    const events = [fired(1, '2026-12-25T09:00:00.000Z'), fired(2, '2026-12-26T09:00:00.000Z')]
    const { threads } = fold(events)
    expect(threads.threads.filter((one) => one.kind === 'run').map((one) => one.key)).toEqual([
      'run:weekday-digest:2026-12-26T09:00:00Z',
      'run:weekday-digest:2026-12-25T09:00:00Z',
    ])
  })

  it('keeps every key a thread key, and every thread’s lines in the journal’s order', () => {
    for (const thread of fold().threads.threads) {
      expect(threadKind(thread.key), thread.key).not.toBeNull()
      const seqs = thread.lines.map((one) => one.seq)
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    }
  })
})

describe('ThreadFolder: the fold kept as lines arrive', () => {
  it('comes to what a fold from nothing comes to, a line at a time', () => {
    const events = lines()
    const { places, waiting, threads } = fold(events)
    const folder = new ThreadFolder(placesFrom(events.slice(0, 10)), SCHEDULES)
    for (const event of events) folder.add(event)
    // A line already added is never added twice.
    for (const event of events.slice(0, 5)) folder.add(event)
    const kept = folder.finish({ places, projects: PROJECTS, waiting, now: NOW })
    const shape = (one: typeof threads) =>
      one.threads.map((t) => [
        t.key,
        t.home,
        t.linkedInto,
        t.title,
        t.lines.length,
        t.unread,
        t.waiting,
      ])
    expect(shape(kept)).toEqual(shape(threads))
  })

  it('works out only the threads something moved, and comes to what a whole fold does', () => {
    const events = lines()
    const soFar = events.slice(0, -4)
    const folder = new ThreadFolder(placesFrom(soFar), SCHEDULES)
    for (const event of soFar) folder.add(event)
    const { waiting } = fold(events)
    const step = (waits: typeof waiting, now: number) => {
      const input = { places: placesFrom(soFar), waiting: waits, now }
      const kept = folder.finish(input)
      const { worked } = folder
      expect(kept.threads).toEqual(threadsFrom(soFar, { ...input, schedules: SCHEDULES }).threads)
      return worked
    }
    const all = step([], NOW)
    const efforts = [
      ...folder.finish({ places: placesFrom(soFar), now: NOW }).byKey.values(),
    ].filter((one) => one.kind === 'effort').length
    expect(all).toBeGreaterThan(efforts + 1)
    // Asked again with nothing new, none but the efforts: what a look at every refresh costs.
    expect(step([], NOW + 1)).toBe(efforts)
    for (const event of events.slice(-4)) {
      soFar.push(event)
      folder.add(event)
      expect(step([], NOW + 2)).toBeLessThanOrEqual(efforts + 2)
    }
    // What waits, and the clock alone: a month on, each quiet one is old without being worked out.
    expect(step(waiting, NOW + 3)).toBeLessThan(all)
    step([], NOW + 30 * 86_400_000)
    expect(step([], NOW + 30 * 86_400_000)).toBe(efforts)
    step(waiting, NOW)
  })

  it('homes a topic where it was moved at the finish, without routing the journal again', () => {
    const events = lines()
    const folder = new ThreadFolder(placesFrom(events), SCHEDULES)
    for (const event of events) folder.add(event)
    const moved = placesFrom([
      ...events,
      {
        ...events[0],
        seq: 901,
        type: 'thread_moved',
        detail: { thread: 'topic:t1', into: 'project:tade' },
      } as TadeEvent,
    ])
    const topic = folder
      .finish({ places: moved, projects: PROJECTS, now: NOW })
      .byKey.get('topic:t1')
    // Moved into a section by an older Tade: `#general` now, its project kept as a filter.
    expect(topic?.home).toBe('channel:general')
    expect(topic?.project).toBe('tade')
  })
})

describe('the Inbox and its threads (§4)', () => {
  it('links every Inbox row on a thread to it, and one card linked into two places is one item', () => {
    const { waiting, threads } = fold()
    const linked = waitingThreads(waiting, threads)
    // q4: the agent's question the orchestrator passed on; q1 was answered.
    expect(waiting.find((one) => one.key === 'asked:q1')).toBeUndefined()
    expect(waiting.find((one) => one.key === 'asked:q4')).toBeDefined()
    expect(linked.get('asked:q4')).toEqual({
      thread: 'task:tade/apns-push-sender',
      home: 'project:tade',
      linkedInto: ['channel:releases'],
    })
    // One `Waiting` row however many places draw the thread.
    expect(waiting.filter((one) => one.key === 'asked:q4')).toHaveLength(1)
    expect(linked.get('approval:tade/release-0-6-0:r1')?.thread).toBe('task:tade/release-0-6-0')
    // A question the orchestrator put about nothing is the Inbox's alone.
    expect(waiting.find((one) => one.key === 'asked:q3')).toBeDefined()
    expect(linked.get('asked:q3')).toBeUndefined()
    expect(linked.get('proposal:unsampled/fix-typeerror-checkout')?.thread).toBe(
      'finding:sentry-unsampled:UNSAMPLED-4F2',
    )
  })

  it('counts what waits in a thread, and a mute never hides a question', () => {
    const muted = [
      ...lines(),
      {
        ...lines()[0],
        seq: 900,
        type: 'thread_muted',
        detail: { thread: 'task:tade/apns-push-sender' },
      } as TadeEvent,
    ]
    const { threads } = fold(muted)
    const thread = threads.byKey.get('task:tade/apns-push-sender')
    expect(thread?.muted).toBe(true)
    expect(thread?.waiting).toBeGreaterThan(0)
  })
})

describe('threadArea: Pinned, then Channels — no sections (channels only)', () => {
  it('lays out PINNED and CHANNELS, #general first, a channel holding threads from two projects', () => {
    const { places, threads } = fold()
    const area = threadArea(threads, places)
    expect(
      area.pinned.map((one) => (one.kind === 'thread' ? one.thread.key : one.place.key)),
    ).toEqual(['topic:t1'])
    expect(area.channels.map((one) => one.name)).toEqual(['general', 'releases', 'incidents-24-7'])
    expect(Object.keys(area).sort()).toEqual(['archived', 'channels', 'pinned'])
    const releases = area.channels.find((one) => one.key === 'channel:releases')
    expect(new Set(releases?.threads.map((one) => one.project))).toEqual(new Set([null, 'tade']))
    // A project is a filter on a channel's list, never a place of its own.
    expect(releases?.projects).toEqual(['tade'])
  })

  it('draws a project’s own task, finding or check in no channel until it is filed', () => {
    const { places, threads } = fold()
    const area = threadArea(threads, places)
    const shown = new Set(area.channels.flatMap((one) => one.threads.map((t) => t.key)))
    // Nobody filed these: their conversation is the agent's line, not a thread row.
    expect(threads.byKey.get('task:tade/threads-research')?.channels).toEqual([])
    expect(shown.has('task:tade/threads-research')).toBe(false)
    expect(shown.has('task:tade-mobile/mobile-0-1-0-testflight')).toBe(false)
    expect(shown.has('finding:github-tade:n-77')).toBe(false)
    // Filed by hand, and by a channel's follow rule: shown there, and only there.
    expect(threads.byKey.get('task:tade/apns-push-sender')?.channels).toEqual(['channel:releases'])
    expect(threads.byKey.get('finding:sentry-unsampled:UNSAMPLED-4F2')?.channels).toEqual([
      'channel:incidents',
    ])
  })

  it('counts nothing unread in a muted thread', () => {
    const { places, threads } = fold()
    const finding = threads.byKey.get('finding:github-tade:n-77')
    expect(finding?.muted).toBe(true)
    const area = threadArea(threads, places)
    for (const channel of area.channels)
      for (const thread of channel.threads) if (thread.muted) expect(channel.unread).toBe(0)
  })
})

describe('a report in a thread of several agents', () => {
  const event = (seq: number, type: string, task: string | null, detail = {}): TadeEvent =>
    ({
      seq,
      ts: new Date(Date.parse('2026-12-31T12:00:00.000Z') + seq * 1000).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const made = (seq: number, task: string) =>
    event(seq, 'conversation_attached', task, { integration: 'tade', thread: 'topic:a' })

  it('is from the agent that made it, never the thread’s first task', () => {
    const second = 'tade/second'
    const events = [
      event(1, 'thread_started', null, { thread: 'topic:a', title: 'Two agents', by: 'you' }),
      made(2, 'tade/first'),
      made(3, second),
      event(4, 'leftovers_reported', second, { items: [{}, {}] }),
      event(5, 'task_done', second, { by: 'agent', summary: 'It ran.' }),
      event(6, 'document_ready', second, { asked: 'Read it' }),
      event(7, 'permission_request', second, { summary: 'git push' }),
      event(8, 'question_asked', second, { id: 'q1', question: 'Which?', by: 'agent' }),
      // Answered by somebody else, and closed by the person: neither is that agent speaking.
      event(9, 'question_answered', second, { id: 'q1', answer: 'This.', by: 'agent' }),
      event(10, 'task_done', second, { by: 'you', summary: 'Done.' }),
    ]
    const places = placesFrom(events)
    const topic = threadsFrom(events, {
      places,
      now: Date.parse('2026-12-31T13:00:00Z'),
    }).byKey.get('topic:a')
    expect(topic?.task).toBe('tade/first')
    expect(topic?.lines.slice(3).map((one) => [one.type, one.from])).toEqual([
      ['leftovers_reported', second],
      ['task_done', second],
      ['document_ready', second],
      ['permission_request', second],
      ['question_asked', second],
      ['question_answered', undefined],
      ['task_done', undefined],
    ])
  })
})

describe('what was decided, in a thread', () => {
  const TASK = 'tade/ci'
  const says = (type: string, detail: Record<string, unknown>, before: [string, object][] = []) => {
    const events = [
      ['thread_started', { thread: 'topic:a', home: 'channel:general', title: 'CI', by: 'you' }],
      ['conversation_attached', { integration: 'tade', thread: 'topic:a' }],
      ...before,
      [type, detail],
    ].map(
      ([type, detail], n) =>
        ({
          seq: n + 1,
          ts: new Date(NOW + n * 1000).toISOString(),
          type,
          urgency: 'routine',
          task: n === 0 ? null : TASK,
          lane: null,
          run: null,
          detail,
        }) as TadeEvent,
    )
    const places = placesFrom(events)
    return threadsFrom(events, { places, now: NOW + 60_000 })
      .byKey.get('topic:a')
      ?.lines.at(-1)?.says
  }

  it.each([
    [{ decision: 'leave', because: 'Not now' }, 'declined: Not now'],
    [{ decision: 'start', because: 'CI is red' }, 'started: CI is red'],
    [{ decision: 'after', on: 'tade/cache', because: 'Same file' }, 'waits for cache: Same file'],
    [{ decision: 'after', because: 'Same file' }, 'waits for another task: Same file'],
    [{ decision: 'steer', on: 'tade/cache', because: 'On it' }, 'given to cache: On it'],
    [{ decision: 'steer', on: 'blood/io', because: 'On it' }, 'given to blood/io: On it'],
    [{ decision: 'steer', because: 'On it' }, 'given to another agent: On it'],
    // No reason leaves no colon hanging, and a word nobody knows is never shown.
    [{ decision: 'leave' }, 'declined'],
    [{ decision: 'requeue_v2', because: 'Later' }, 'decided: Later'],
  ])('says a proposal decided %j as a person would', (detail, said) => {
    expect(says('proposal_decided', { ...detail, by: 'orchestrator' })).toBe(said)
  })

  it('has words for every decision there is', () => {
    for (const decision of PROPOSAL_DECISIONS)
      expect(says('proposal_decided', { decision, because: 'x' })).not.toMatch(
        new RegExp(`^(decided|${decision}):`),
      )
  })

  it('says a list of leftovers decided, and a question withdrawn, in the same words', () => {
    expect(
      says('leftovers_decided', { start: [{}, {}], fold: [{}], leave: [3], because: 'Small' }),
    ).toBe('its leftovers: 2 started, 1 given to another agent, 1 declined — Small')
    const asked: [string, object] = ['question_asked', { id: 'q1', question: 'Which?' }]
    expect(says('question_withdrawn', { id: 'q1', withdrawing: 'Moot' }, [asked])).toBe(
      'withdrawn: Moot',
    )
    expect(says('question_withdrawn', { id: 'q1' }, [asked])).toBe('withdrawn')
  })
})

describe('unread counts threads with words new since the person looked (Amir, 28 Dec)', () => {
  const T0 = Date.parse('2026-12-28T08:00:00.000Z')
  const event = (seq: number, type: string, task: string | null, detail = {}): TadeEvent =>
    ({
      seq,
      ts: new Date(T0 + seq * 1000).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const topic = event(1, 'thread_started', null, {
    thread: 'topic:a',
    home: 'channel:general',
    title: 'Fan noise',
    by: 'you',
  })

  it('counts a thread once however many lines are new, and never notices or tool output', () => {
    const noise = Array.from({ length: 500 }, (_, i) =>
      event(10 + i, 'permission_granted', 'here/a', { tool: 'Bash' }),
    )
    const events = [
      topic,
      ...noise,
      event(600, 'failed', 'here/a', { reason: 'a tool said no' }),
      event(601, 'said_back', null, { thread: 'topic:a', text: 'It is Spotlight.' }),
      event(602, 'said_back', null, { thread: 'topic:a', text: 'Stopping it.' }),
    ]
    const threads = threadsFrom(events, { places: placesFrom(events), now: T0 + 3_600_000 })
    expect(threads.byKey.get('topic:a')?.unread).toBe(2)
    const area = threadArea(threads, placesFrom(events))
    // A place counts threads, not lines: one.
    expect(area.channels[0]?.unread).toBe(1)
  })

  it('counts nothing when only notices and a quiet watch arrived', () => {
    const events = [
      topic,
      event(2, 'permission_granted', 'here/a', { tool: 'Bash' }),
      event(3, 'task_done', 'here/a', { summary: 'done' }),
    ]
    const threads = threadsFrom(events, { places: placesFrom(events), now: T0 + 60_000 })
    expect(threads.byKey.get('topic:a')?.unread).toBe(0)
  })

  it('counts nothing after the person opened it (`thread_seen`)', () => {
    const said = event(2, 'said_back', null, { thread: 'topic:a', text: 'Found it.' })
    const seen = event(3, 'thread_seen', null, {
      thread: 'topic:a',
      upTo: T0 + 2000,
      by: 'you',
    })
    const before = threadsFrom([topic, said], { places: placesFrom([topic]), now: T0 + 60_000 })
    expect(before.byKey.get('topic:a')?.unread).toBe(1)
    const events = [topic, said, seen]
    const after = threadsFrom(events, { places: placesFrom(events), now: T0 + 60_000 })
    expect(after.byKey.get('topic:a')?.unread).toBe(0)
  })

  it('never counts a question: it is counted once, in the Inbox', () => {
    const filed = event(2, 'thread_linked', null, {
      thread: 'task:tade/fix',
      into: 'channel:general',
      by: 'you',
    })
    const asked = event(3, 'question_asked', 'tade/fix', {
      id: 'q9',
      question: 'Which gateway?',
      by: 'agent',
      to: 'person',
    })
    const events = [filed, asked]
    const threads = threadsFrom(events, { places: placesFrom(events), now: T0 + 60_000 })
    const fix = threads.byKey.get('task:tade/fix')
    expect(fix?.lines.map((one) => one.kind)).toEqual(['card'])
    expect(fix?.unread).toBe(0)
  })
})

describe('a question never makes a thread (Amir, 28 Dec)', () => {
  const T0 = Date.parse('2026-12-28T08:00:00.000Z')
  const asked = (seq: number, id: string): TadeEvent =>
    ({
      seq,
      ts: new Date(T0 + seq * 1000).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: null,
      lane: null,
      run: null,
      detail: { id, question: `Question ${id}?`, by: 'orchestrator', to: 'person' },
    }) as TadeEvent

  it('folds ten orchestrator questions into no thread at all, in no channel', () => {
    const events = Array.from({ length: 10 }, (_, i) => asked(i + 1, `q${i}`))
    const threads = threadsFrom(events, { places: placesFrom(events), now: T0 + 60_000 })
    expect(threads.threads).toEqual([])
    expect(threads.threads.some((one) => one.kind === 'asked')).toBe(false)
  })

  it('files what the person says in the strip, and Tade’s answer, in no thread: the orchestrator has its own place', () => {
    const said = {
      ...asked(1, 'x'),
      type: 'said',
      urgency: 'routine',
      detail: { text: 'why is the fan on?' },
    } as TadeEvent
    const back = {
      ...asked(2, 'x'),
      type: 'said_back',
      urgency: 'routine',
      detail: { text: 'Spotlight is indexing.' },
    } as TadeEvent
    const threads = threadsFrom([said, back], { places: placesFrom([]), now: T0 + 60_000 })
    // A 'Tade' thread in #general was the orchestrator's conversation again (Amir, 28 Dec).
    expect(threads.byKey.has('general:here')).toBe(false)
    expect(threads.threads).toEqual([])
  })
})

describe('a Tade Server’s threads, in the same model (THREADS.md §3.6, §8 row 3.3)', () => {
  const T0 = Date.parse('2026-12-28T08:00:00.000Z')
  const event = (
    seq: number,
    type: string,
    task: string | null,
    detail: Record<string, unknown> = {},
  ): TadeEvent =>
    ({
      seq,
      ts: new Date(T0 + seq * 1000).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: null,
      for: 'u_1',
      detail,
    }) as TadeEvent
  // As `surfaces.ts` writes them: a task made in a Slack thread, the thread's words, the agent's steer.
  const slack = { integration: 'slack', place: 'C0123', thread: '1735372800.000100' }
  const begun = [
    event(1, 'task_created', 'pay/refunds', { intent_spoken: 'fix the refunds' }),
    event(2, 'conversation_attached', 'pay/refunds', { ...slack, intent: 'fix the refunds' }),
    event(3, 'thread_message', 'pay/refunds', {
      conversation: 'thread:pay/refunds',
      surface: 'slack:C0123/1735372800.000100',
      author: 'slack:T1:U9',
      n: 1,
    }),
    event(4, 'said_back', 'pay/refunds', {
      conversation: 'agent:pay/refunds',
      surface: 'slack:C0123/1735372800.000100',
      author: 'agent:pay/refunds',
      n: 1,
    }),
  ]

  it('homes a task begun in Slack in #general, marked slack, its project a filter', () => {
    const fold = threadsFrom(begun, { places: placesFrom(begun), now: T0 + 60_000 })
    const thread = fold.byKey.get('task:pay/refunds')
    expect(thread).toMatchObject({
      home: 'channel:general',
      channels: ['channel:general'],
      project: 'pay',
      via: 'slack',
      task: 'pay/refunds',
    })
    // One conversation: the task's lines, the Slack words and the agent's reply, in order.
    expect(thread?.lines.map((one) => one.seq)).toEqual([1, 2, 3, 4])
    expect(thread?.lines[1]?.says).toBe('pay/refunds was begun on slack')
    // Never a platform's ids in what is drawn.
    expect(thread?.lines[2]?.says).toBe('slack:T1:U9 wrote on slack')
    const general = threadArea(fold, placesFrom(begun)).channels[0]
    expect(general?.projects).toEqual(['pay'])
    expect(general?.threads.map((one) => one.key)).toEqual(['task:pay/refunds'])
    // A reply to the agent is never the orchestrator's own conversation.
    expect(fold.byKey.has('general:here')).toBe(false)
  })

  it('leaves a project’s task begun in Tade where it was: in no channel until filed', () => {
    const here = [event(1, 'task_created', 'pay/refunds', { intent_spoken: 'fix the refunds' })]
    const fold = threadsFrom(here, { places: placesFrom(here), now: T0 })
    expect(fold.byKey.get('task:pay/refunds')?.channels).toEqual([])
    expect(fold.byKey.get('task:pay/refunds')?.via).toBeUndefined()
  })

  it('files a server conversation by its key: a thread by key, a task by either spelling', () => {
    const said = [
      event(1, 'said', null, { conversation: 'orchestrator:u_1', text: 'hello' }),
      event(2, 'said', null, { conversation: 'thread:topic:k7f2', text: 'in a topic' }),
      event(3, 'said', 'pay/refunds', { conversation: 'thread:task:pay/refunds', text: 'one' }),
      event(4, 'said', 'pay/refunds', { conversation: 'thread:pay/refunds', text: 'two' }),
    ]
    const places = placesFrom(said)
    const memory = routeMemory(places)
    const threads = said.map((one) => threadOf(one, places, memory)?.thread)
    expect(threads).toEqual([undefined, 'topic:k7f2', 'task:pay/refunds', 'task:pay/refunds'])
  })

  it('names no platform out of a line that is not one', () => {
    const odd = [
      event(1, 'conversation_attached', 'pay/refunds', { ...slack, integration: 'Slack Corp!' }),
    ]
    const fold = threadsFrom(odd, { places: placesFrom(odd), now: T0 })
    expect(fold.byKey.size).toBe(0)
  })
})

describe('a finding’s thread key', () => {
  it('stays inside the key bound, the same each time, two long ones apart', () => {
    // A dependency watch's key names every package it would move (the journal had 400 characters).
    const many = (n: string) =>
      `patch:${Array.from({ length: 20 }, (_, i) => `@scope/package-${i}@1.7.${n}`).join(',')}`
    const one = findingThread('dependency-updates-in-zahlenzauber', many('30'))
    const two = findingThread('dependency-updates-in-zahlenzauber', many('31'))
    expect(one.length).toBe(THREAD_KEY_MOST)
    expect(threadKind(one)).toBe('finding')
    expect(one).toMatch(/^finding:[!-~]+$/)
    expect(findingThread('dependency-updates-in-zahlenzauber', many('30'))).toBe(one)
    expect(two).not.toBe(one)
    // A short one is what it always was, so a thread already filed keeps its key.
    expect(findingThread('w', 'pr:12')).toBe('finding:w:pr:12')
  })
})

describe('a wait on CI says how long it was', () => {
  const T0 = Date.parse('2026-12-30T14:00:00.000Z')
  const event = (seq: number, at: number, type: string, detail = {}): TadeEvent =>
    ({
      seq,
      ts: new Date(at).toISOString(),
      type,
      urgency: 'routine',
      task: 'tade/ship',
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const linesOf = (events: TadeEvent[]) =>
    threadsFrom(events, { places: placesFrom([]), projects: ['tade'], now: T0 }).byKey.get(
      'task:tade/ship',
    )?.lines ?? []

  it('from the wait it settles to the line saying how CI came out, and is no line of its own', () => {
    const lines = linesOf([
      event(1, T0, 'task_created', { intent_spoken: 'ship it' }),
      event(2, T0 + 60_000, 'agent_waiting', { id: 'w1', for: 'ci', until: T0 + 3_600_000 }),
      event(3, T0 + 460_000, 'ci_settled', { wait: 'w1', state: 'passed' }),
    ])
    expect(lines.map((one) => one.type)).toEqual(['task_created', 'ci_settled'])
    expect(lines.at(-1)?.waited).toBe(400_000)
  })

  it('says nothing of a wait it never read, and nothing of a wait that was not on CI', () => {
    const lines = linesOf([
      event(1, T0, 'agent_waiting', { id: 'w2', for: 'review', until: T0 + 60_000 }),
      event(2, T0 + 5_000, 'ci_settled', { wait: 'w2', state: 'failed' }),
      event(3, T0 + 9_000, 'ci_settled', { wait: 'gone', state: 'passed' }),
    ])
    expect(lines.map((one) => one.waited)).toEqual([undefined, undefined])
  })
})

describe('a line typed in a thread and handed to its agent is said once, by whoever said it', () => {
  const T0 = Date.parse('2026-12-30T14:47:00.000Z')
  const event = (
    seq: number,
    type: string,
    task: string | null,
    detail: Record<string, unknown> = {},
  ): TadeEvent =>
    ({
      seq,
      ts: new Date(T0 + seq * 1000).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const begun = event(1, 'thread_started', null, {
    thread: 'topic:c10d',
    home: 'channel:admin',
    title: 'Admin access',
    said: 'list the super admins',
    by: 'device 4f10',
  })
  // As the journal had it on 30 Dec: the person's line, the steer carrying it, the agent's reply.
  const asked = 'who runs this thread, what orchestrator?'
  const typed = [
    begun,
    event(2, 'run_started', 'here/c10d', {}),
    event(3, 'said', null, { text: asked, thread: 'topic:c10d', n: 2, surface: 'device' }),
    event(4, 'message_sent', 'here/c10d', { how: 'steer', said: asked }),
    event(5, 'said_back', null, { thread: 'topic:c10d', n: 3, author: 'agent', surface: 'tade' }),
  ]

  it('draws the person’s words once, as theirs, and never again under Tade', () => {
    const fold = threadsFrom(typed, { places: placesFrom(typed), now: T0 + 60_000 })
    const lines = fold.byKey.get('topic:c10d')?.lines ?? []
    expect(lines.filter((one) => one.says === asked).map((one) => one.by)).toEqual(['you'])
    expect(lines.some((one) => one.type === 'message_sent')).toBe(false)
    expect(lines.at(-1)).toMatchObject({ type: 'said_back', by: 'agent' })
  })

  it('carries a mention and the pictures a steer names, and keeps Tade’s own steers', () => {
    const mentioned = [
      begun,
      event(2, 'said', null, { text: '@c10d look again', thread: 'topic:c10d', n: 2 }),
      event(3, 'message_sent', 'here/c10d', {
        how: 'steer',
        said: 'look again\n\n(A picture went with this: /tmp/a.png)',
      }),
      // Tade's own words to the agent, said nowhere in the thread: still a line of it.
      event(4, 'message_sent', 'here/c10d', { how: 'steer', said: 'Your check went red.' }),
      // The same words again with nothing typed before them: Tade's, not a relay.
      event(5, 'message_sent', 'here/c10d', { how: 'steer', said: 'look again' }),
    ]
    const fold = threadsFrom(mentioned, { places: placesFrom(mentioned), now: T0 + 60_000 })
    const sent = (fold.byKey.get('topic:c10d')?.lines ?? []).filter(
      (one) => one.type === 'message_sent',
    )
    expect(sent.map((one) => [one.by, one.says])).toEqual([
      ['tade', 'Your check went red.'],
      ['tade', 'look again'],
    ])
  })

  it('names the agents called from it, its own first, once each', () => {
    const called = [
      ...typed,
      event(6, 'conversation_attached', 'tade/fix-it', {
        thread: 'topic:c10d',
        integration: 'tade',
      }),
      event(7, 'task_created', 'tade/fix-it', { intent_spoken: 'fix it' }),
      event(8, 'message_sent', 'tade/fix-it', { how: 'steer', said: 'and the tests' }),
      event(9, 'said', null, { text: 'thanks', thread: 'topic:c10d', n: 4 }),
      // Another task's agent, named with `@` in this thread: called from here, its words once.
      event(10, 'said', null, { text: '@build is it up?', thread: 'topic:c10d', n: 5 }),
      event(11, 'message_sent', 'app/build', { how: 'steer', said: 'is it up?' }),
    ]
    const fold = threadsFrom(called, { places: placesFrom(called), now: T0 + 60_000 })
    const thread = fold.byKey.get('topic:c10d')
    expect(thread?.agents).toEqual(['here/c10d', 'tade/fix-it', 'app/build'])
    expect(thread?.lines.filter((one) => one.says.includes('is it up?')).length).toBe(1)
    // Nothing of it is drawn in the named task's own thread either.
    expect(fold.byKey.has('task:app/build')).toBe(false)
  })
})
