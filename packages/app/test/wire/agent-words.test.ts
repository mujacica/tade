import type { TadeEvent, ThreadLine } from '@tade/core'
import type { WorkAsk, WorkEvent, WorkPage } from '@tade/harnesses-core'
import { WorkKept } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { AgentWord } from '../../src/frame.ts'
import { type AppState, initialState, withProjects } from '../../src/model.ts'
import { withAgentWords } from '../../src/view/threads.ts'
import { AgentWords, LOOK_MS } from '../../src/wire/agent-words.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { agentOfThread, Threads } from '../../src/wire/threads.ts'
import { runWorkJob, type WorkAdapter, type WorkReading } from '../../src/wire/work.ts'
import type { WorkDoor } from '../../src/wire/work-door.ts'
import { agentWords, WORD_MOST, WORDS_MOST, WORDS_PAGE } from '../../src/wire/work-words.ts'

// A thread draws what its agent said (THREADS-FLOW.md §4.5), read out of the agent's own record
// rather than copied into the journal: one bounded page of the newest events, its replies cleaned,
// put in among the thread's journal lines by time — and a frame that never reads a record.

const KEY = 'zz-secret-value-5150'
const cleaning = { known: [KEY], places: { work: null, tade: null, home: null } }
const source = (task: string): WorkSource => ({
  harness: 'pi',
  task,
  cwd: '/work',
  options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
  everyMs: 500,
  can: {} as WorkSource['can'],
})

const T0 = 1_800_000_000_000
const reply = (n: number, text: string, message: string | null = `m${n}`): WorkEvent => ({
  n,
  at: T0 + n * 1_000,
  kind: 'reply',
  message,
  text,
  part: null,
})
const call = (n: number): WorkEvent => ({
  n,
  at: T0 + n * 1_000,
  kind: 'call',
  call: `c${n}`,
  tool: 'Bash',
  input: { command: 'echo lighthouse' },
})

/** A record of `events`, every ask written down, answering the newest `limit` as a store does. */
function recordOf(events: WorkEvent[]) {
  const asks: WorkAsk[] = []
  const adapter: WorkAdapter = {
    async work(_task, _cwd, ask): Promise<WorkPage> {
      asks.push(ask)
      const page = events.slice(-ask.limit)
      return {
        record: 'R1',
        reset: false,
        events: page,
        earlier: page.length < events.length ? (page[0]?.n ?? null) : null,
        next: events.at(-1)?.n ?? -1,
        more: false,
      }
    },
    workThreads: async () => [],
  }
  return { adapter, asks }
}

describe("an agent's words out of its record", () => {
  it('reads one page of the newest events, and hands back its replies cleaned, oldest first', async () => {
    const { adapter, asks } = recordOf([
      reply(1, 'first answer'),
      call(2),
      reply(3, `the key is ${KEY}`),
      { n: 4, at: T0, kind: 'thought', message: 'm4', text: 'pondering', part: null },
    ])
    const out = await agentWords(source('tade/fix'), cleaning, adapter)
    expect(asks).toEqual([{ limit: WORDS_PAGE }])
    expect(out.record).toBe('R1')
    expect(out.words.map((one) => one.n)).toEqual([1, 3])
    expect(out.words[0]).toEqual({ n: 1, at: T0 + 1_000, says: 'first answer' })
    // Cleaned as everything sent out of a record is: never a key Tade knows.
    expect(out.words[1]?.says).not.toContain(KEY)
    // Never a call, a thought or what a command printed.
    expect(JSON.stringify(out)).not.toContain('lighthouse')
    expect(JSON.stringify(out)).not.toContain('pondering')
  })

  it('keeps one reply per message, the newest of it, and bounds how many and how long', async () => {
    const many = Array.from({ length: WORDS_MOST + 10 }, (_, i) => reply(i + 10, `said ${i}`))
    const { adapter } = recordOf([
      reply(1, 'being writ', 'g7'),
      reply(2, 'being written, whole', 'g7'),
      reply(3, 'x'.repeat(WORD_MOST * 2)),
      ...many,
    ])
    const out = await agentWords(source('tade/fix'), cleaning, adapter)
    expect(out.words).toHaveLength(WORDS_MOST)
    expect(out.words.at(-1)?.says).toBe(`said ${WORDS_MOST + 9}`)
    const short = await agentWords(
      source('tade/fix'),
      cleaning,
      recordOf([reply(1, 'a', 'g7'), reply(2, 'ab', 'g7'), reply(3, 'x'.repeat(WORD_MOST * 2))])
        .adapter,
    )
    expect(short.words.map((one) => one.says.length)).toEqual([2, WORD_MOST])
  })

  it('is a job the thread for records answers in JSON', async () => {
    const { adapter } = recordOf([reply(1, 'hello')])
    const reading: WorkReading = {
      adapter: () => adapter,
      wait: async () => {},
      now: () => 0,
      text: null,
      kept: new WorkKept(),
    }
    const answer = await runWorkJob(
      { kind: 'words', source: source('tade/fix'), cleaning },
      reading,
      () => false,
    )
    expect(JSON.parse(answer as string).words).toEqual([{ n: 1, at: T0 + 1_000, says: 'hello' }])
  })
})

/** A door that answers each look with the words of `said`, counting every ask. */
function doorOf(said: () => AgentWord[] | Error) {
  let asks = 0
  const door: WorkDoor = {
    async ask() {
      asks++
      const words = said()
      if (words instanceof Error) throw words
      return JSON.stringify({ record: 'R1', words })
    },
  }
  return {
    door,
    get asks() {
      return asks
    },
  }
}

function readerOf(
  said: () => AgentWord[] | Error,
  sourceOf: (task: string) => Promise<WorkSource | null> = async (task) => source(task),
) {
  let now = T0
  let changed = 0
  const troubles: string[] = []
  const door = doorOf(said)
  const words = new AgentWords({
    door: door.door,
    source: sourceOf,
    cleaning: () => cleaning,
    now: () => now,
    changed: () => changed++,
    trouble: (task, err) => troubles.push(`${task}: ${err.message}`),
  })
  return {
    words,
    door,
    troubles,
    get changed() {
      return changed
    },
    later: (ms: number) => {
      now += ms
    },
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

describe('the words a thread is drawn with', () => {
  it('is not known before the first look answers, then what it found, and draws again once', async () => {
    const reader = readerOf(() => [{ n: 1, at: T0, says: 'hi' }])
    expect(reader.words.of('tade/fix')).toBeNull()
    await settle()
    expect(reader.words.of('tade/fix')).toEqual([{ n: 1, at: T0, says: 'hi' }])
    expect(reader.changed).toBe(1)
  })

  it('a task with no agent is no words, not a look that never ends', async () => {
    const reader = readerOf(
      () => [],
      async () => null,
    )
    reader.words.of('tade/none')
    await settle()
    expect(reader.words.of('tade/none')).toEqual([])
    expect(reader.door.asks).toBe(0)
  })

  it('keeps what it found when a look fails, and says the trouble once while it is the same', async () => {
    let fail = false
    const reader = readerOf(() => (fail ? new Error('busy') : [{ n: 1, at: T0, says: 'hi' }]))
    reader.words.of('tade/fix')
    await settle()
    fail = true
    for (let i = 0; i < 3; i++) {
      reader.later(LOOK_MS)
      reader.words.of('tade/fix')
      await settle()
    }
    expect(reader.words.of('tade/fix')).toEqual([{ n: 1, at: T0, says: 'hi' }])
    expect(reader.troubles).toEqual(['tade/fix: busy'])
  })

  // The perf test (THREADS-FLOW.md §10): a frame is drawn four times a second and more while
  // anything moves; a record is hundreds of megabytes. So a frame must never read one — the ceiling
  // is looks per span of time, whatever the number of frames, and paced by the clock it is told,
  // never by a sleep.
  it('reads a record at most once a LOOK_MS however many frames ask, and never while a look is out', async () => {
    const reader = readerOf(() => [{ n: 1, at: T0, says: 'hi' }])
    const FRAMES = 10_000
    const SPAN = 60_000
    const started = performance.now()
    for (let frame = 0; frame < FRAMES; frame++) {
      reader.words.of('tade/fix')
      reader.later(SPAN / FRAMES)
      if (frame % 100 === 0) await settle()
    }
    const spent = performance.now() - started
    // One look per LOOK_MS at the very most, and the first.
    expect(reader.words.looks).toBeLessThanOrEqual(SPAN / LOOK_MS + 1)
    expect(reader.words.looks).toBeGreaterThan(1)
    expect(reader.door.asks).toBe(reader.words.looks)
    // A frame's share is a map lookup: ten thousand of them are far under one frame's budget each.
    expect(spent / FRAMES).toBeLessThan(1)
  })

  it('a look still out is never started again, however long it takes', async () => {
    let answer: (() => void) | null = null
    let asks = 0
    const words = new AgentWords({
      door: {
        ask: () => {
          asks++
          return new Promise((resolve) => {
            answer = () => resolve(JSON.stringify({ record: 'R1', words: [] }))
          })
        },
      },
      source: async (task) => source(task),
      cleaning: () => cleaning,
      now: (() => {
        let now = T0
        return () => (now += LOOK_MS * 2)
      })(),
      changed: () => {},
      trouble: () => {},
    })
    for (let i = 0; i < 50; i++) {
      words.of('tade/fix')
      await settle()
    }
    expect(asks).toBe(1)
    ;(answer as (() => void) | null)?.()
  })
})

describe('words among the lines', () => {
  const line = (at: number, says: string): ThreadLine => ({
    seq: at,
    at,
    type: 'said',
    by: 'you',
    kind: 'said',
    says,
  })

  it('puts each reply where it falls in time, the journal line first on a tie', () => {
    const lines = [line(10, 'asked'), line(30, 'thanks')]
    const merged = withAgentWords(
      lines,
      [
        { n: 1, at: 10, says: 'answer' },
        { n: 2, at: 40, says: 'later' },
      ],
      false,
    )
    expect(merged.map((one) => `${one.by}:${one.says}`)).toEqual([
      'you:asked',
      'agent:answer',
      'you:thanks',
      'agent:later',
    ])
  })

  it('draws a reply filed as a thread line once, as the record’s words (design §4.3)', () => {
    const filed = { ...line(20, ''), type: 'said_back', by: 'agent' as const }
    const merged = withAgentWords(
      [line(10, 'asked'), filed],
      [{ n: 1, at: 19, says: 'answer' }],
      false,
    )
    expect(merged.map((one) => `${one.by}:${one.says}`)).toEqual(['you:asked', 'agent:answer'])
    // With no words read yet, the filed line stands for its reply.
    expect(withAgentWords([line(10, 'asked'), filed], [], false)).toHaveLength(2)
  })

  it('puts nothing above the first kept line where earlier lines were cut', () => {
    const merged = withAgentWords([line(10, 'kept')], [{ n: 1, at: 5, says: 'old' }], true)
    expect(merged.map((one) => one.says)).toEqual(['kept'])
    expect(withAgentWords([line(10, 'kept')], [], true)).toEqual([line(10, 'kept')])
  })

  it("draws a task thread's own agent; a thread with no task draws none", () => {
    expect(agentOfThread('tade/fix')).toBe('tade/fix')
    expect(agentOfThread(null)).toBeNull()
  })

  it("draws a topic's thread agent, read off its key, and a task made there before it", () => {
    expect(agentOfThread(null, 'topic:k7f2')).toBe('here/k7f2')
    expect(agentOfThread('tade/fix', 'topic:k7f2')).toBe('tade/fix')
    expect(agentOfThread(null, 'asked:a1')).toBeNull()
    expect(agentOfThread(null, 'topic:')).toBeNull()
  })
})

describe('the Threads place hands the open thread its words', () => {
  const event = (seq: number, type: string, task: string | null, detail: object) =>
    ({
      seq,
      ts: new Date(T0 + seq).toISOString(),
      urgency: 'routine',
      lane: null,
      run: null,
      task,
      type,
      detail,
    }) as TadeEvent

  function placeWith(state: Partial<AppState>, reader: AgentWords | null) {
    const events = [
      event(1, 'task_created', 'tade/fix', { intent_spoken: 'Fix it', by: 'you' }),
      event(2, 'thread_started', null, { thread: 'topic:t1', home: 'project:tade', title: 'T' }),
    ]
    const wire = {
      opts: {
        home: '/nowhere',
        config: { orchestrator: { per_company: false }, projects: {} },
        client: {
          async *eventPages(filter: { types?: readonly string[] }) {
            const want = new Set(filter.types ?? [])
            yield events.filter((one) => want.has(one.type))
          },
          schedules: () => [],
        },
      },
      state: { ...withProjects(initialState(), ['tade']), ...state },
      put: () => {},
      live: null,
      now: () => T0,
      draw: () => {},
      note: () => {},
    } as unknown as Wiring
    return new Threads(wire, { waiting: () => [], archiveWaiting: () => [], words: reader })
  }

  async function factsOf(threads: Threads) {
    for (let turn = 0; turn < 20; turn++) {
      const facts = threads.facts().threads
      if (facts !== undefined && !('loading' in facts)) return facts
      await settle()
    }
    throw new Error('the threads were never read')
  }

  const open = (thread: string) => ({
    side: 'threads' as const,
    threads: { place: 'project:tade', thread },
  })

  it("an open task thread's agent's words, once read", async () => {
    const reader = readerOf(() => [{ n: 1, at: T0, says: 'done it' }])
    const threads = placeWith(open('task:tade/fix'), reader.words)
    expect((await factsOf(threads)).said).toEqual({ thread: 'task:tade/fix', words: null })
    await settle()
    expect((await factsOf(threads)).said?.words).toEqual([{ n: 1, at: T0, says: 'done it' }])
  })

  it("an open topic's thread agent's words, read off its key", async () => {
    const asked: string[] = []
    const reader = readerOf(
      () => [{ n: 1, at: T0, says: 'the fan is Spotlight' }],
      async (task) => {
        asked.push(task)
        return source(task)
      },
    )
    const threads = placeWith(open('topic:t1'), reader.words)
    expect((await factsOf(threads)).said).toEqual({ thread: 'topic:t1', words: null })
    await settle()
    expect((await factsOf(threads)).said?.words).toEqual([
      { n: 1, at: T0, says: 'the fan is Spotlight' },
    ])
    expect(new Set(asked)).toEqual(new Set(['here/t1']))
  })

  it('none with no reader, none while no thread is open', async () => {
    const reader = readerOf(() => [])
    expect((await factsOf(placeWith(open('task:tade/fix'), null))).said).toBeUndefined()
    const none = placeWith(
      { side: 'threads', threads: { place: null, thread: null } },
      reader.words,
    )
    expect((await factsOf(none)).said).toBeUndefined()
    expect(reader.words.looks).toBe(0)
  })
})
