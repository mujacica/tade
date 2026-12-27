import { readFileSync } from 'node:fs'
import type { EventInput, TadeEvent, Waiting } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../../src/frame.ts'
import { type AppState, initialState, withProjects } from '../../src/model.ts'
import { THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { followRuleOf, READ_AGAIN_MS, Threads } from '../../src/wire/threads.ts'

// The window's Threads subject over a stand-in window: it reads the whole
// journal's thread lines a page a turn, keeps the fold as lines are heard, and
// writes what the person tells — a channel, a pin, a mute, a topic, a seen —
// as one journal line each, through the one door. The fold is core's and is
// held by `core/test/threads.test.ts`; the drawing by the screens.

const JOURNAL = new URL('../../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const lines = (): TadeEvent[] =>
  readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)

const NOW = Date.parse('2026-12-27T09:45:00.000Z')

function windowWith(
  events: TadeEvent[] = lines(),
  waiting: Waiting[] = [],
  opts: { readFails?: string; schedulesFail?: string } = {},
) {
  let now = NOW
  let state: AppState = withProjects(initialState(), ['tade', 'tade-mobile', 'unsampled'])
  const appended: EventInput[] = []
  let seq = 5_000
  let reads = 0
  const noted: string[] = []
  const schedules = [
    { id: 'sentry-unsampled', project: 'unsampled', name: 'Sentry', does: { kind: 'watch' } },
    { id: 'github-tade', project: 'tade', name: 'GitHub', does: { kind: 'watch' } },
    { id: 'weekday-digest', project: 'tade', name: 'Digest', does: { kind: 'ask' } },
  ]
  const wire = {
    opts: {
      home: '/nowhere',
      config: { projects: {} },
      client: {
        async *eventPages(filter: { types?: readonly string[] }) {
          reads++
          // A journal that cannot be read, as the real one can be: half a page, then the failure.
          if (opts.readFails) throw new Error(opts.readFails)
          const want = new Set(filter.types ?? [])
          yield events.filter((one) => want.has(one.type))
        },
        schedules: () => {
          if (opts.schedulesFail) throw new Error(opts.schedulesFail)
          return schedules
        },
        log: {
          append: async (line: EventInput) => {
            appended.push(line)
            return {
              seq: ++seq,
              ts: new Date(NOW).toISOString(),
              urgency: 'routine',
              lane: null,
              run: null,
              task: line.task ?? null,
              type: line.type,
              detail: line.detail ?? {},
            } as TadeEvent
          },
        },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => now,
    openedAt: 0,
    draw: () => {},
    note: (err: unknown) => noted.push(err instanceof Error ? err.message : String(err)),
  } as unknown as Wiring
  const threads = new Threads(wire, { waiting: () => waiting })
  return {
    threads,
    appended,
    noted,
    get reads() {
      return reads
    },
    later: (ms: number) => {
      now += ms
    },
    get state() {
      return state
    },
    set: (next: Partial<AppState>) => {
      state = { ...state, ...next }
    },
  }
}

/** Until the subject has read the journal: a turn or two of the event loop. */
async function read(window: ReturnType<typeof windowWith>): Promise<ThreadsFacts> {
  for (let turn = 0; turn < 20; turn++) {
    const shown = window.threads.shown()
    if (shown !== null) return shown
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('the threads were never read')
}

describe('the Threads subject', () => {
  it('reads nothing for nobody: no fact while neither the place nor the Inbox is open', () => {
    const window = windowWith()
    expect(window.threads.facts()).toEqual({})
    expect(window.reads).toBe(0)
  })

  it('says it is reading, then hands the area and the fold, read once', async () => {
    const window = windowWith()
    window.set({ side: 'threads' })
    expect(window.threads.facts()).toEqual({ threads: { loading: 'reading the threads…' } })
    const shown = await read(window)
    expect(shown.area.sections.map((one) => one.name)).toEqual(['tade', 'tade-mobile', 'unsampled'])
    expect(shown.area.channels.map((one) => one.key)).toContain('channel:releases')
    expect(shown.fold.byKey.get('general:tade')?.home).toBe('project:tade')
    window.threads.shown()
    expect(window.reads).toBe(1)
  })

  it('keeps the fold as lines are heard, without reading the journal again', async () => {
    const window = windowWith()
    await read(window)
    window.threads.heard({
      ...lines()[0],
      seq: 9_000,
      ts: new Date(NOW).toISOString(),
      type: 'said',
      detail: { text: 'and the changelog?', thread: 'topic:t1' },
    } as TadeEvent)
    const topic = window.threads.shown()?.fold.byKey.get('topic:t1')
    expect(topic?.lines.at(-1)?.says).toBe('and the changelog?')
    expect(window.reads).toBe(1)
  })

  it('makes a channel from a name, as the person’s own line, and opens it', async () => {
    const window = windowWith()
    await read(window)
    await window.threads
      .prompts()
      ['channel-new']?.({ kind: 'prompt' } as never, 'Release notes!', undefined)
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_made',
      detail: { place: 'channel:release-notes', name: 'Release notes!', by: 'you' },
    })
    expect(window.state.side).toBe('threads')
    expect(window.state.threads.place).toBe('channel:release-notes')
    expect(window.threads.shown()?.area.channels.map((one) => one.key)).toContain(
      'channel:release-notes',
    )
  })

  it('starts a topic in the place open, with a key minted once', async () => {
    const window = windowWith()
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: null } })
    await window.threads
      .prompts()
      ['thread-new']?.({ kind: 'prompt' } as never, 'Ideas for 0.7', undefined)
    const started = window.appended.at(-1)
    expect(started?.type).toBe('thread_started')
    expect(started?.detail).toMatchObject({ home: 'channel:releases', title: 'Ideas for 0.7' })
    const key = String(started?.detail?.thread)
    expect(key).toMatch(/^topic:[0-9a-f]{8}$/)
    expect(window.state.threads.thread).toBe(key)
    expect(window.threads.shown()?.fold.byKey.get(key)?.home).toBe('channel:releases')
  })

  it('pins and unpins what is open, each one line, read back by the fold', async () => {
    const window = windowWith()
    await read(window)
    window.set({
      side: 'threads',
      threads: { place: 'project:tade', thread: 'task:tade/apns-push-sender' },
    })
    await window.threads.actions()[THREADS_ACTIONS.pin]?.('')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_pinned',
      detail: { thread: 'task:tade/apns-push-sender' },
    })
    expect(window.threads.shown()?.fold.byKey.get('task:tade/apns-push-sender')?.pinned).toBe(true)
    await window.threads.actions()[THREADS_ACTIONS.pin]?.('')
    expect(window.appended.at(-1)?.type).toBe('place_unpinned')
  })

  it('mutes a thread, and a place, never hiding a question', async () => {
    const window = windowWith()
    await read(window)
    await window.threads.actions()[THREADS_ACTIONS.mute]?.('task:tade/apns-push-sender')
    expect(window.appended.at(-1)).toMatchObject({ type: 'thread_muted' })
    await window.threads.actions()[THREADS_ACTIONS.mute]?.('project:tade')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_muted',
      detail: { place: 'project:tade' },
    })
  })

  it('never archives #tade-here', async () => {
    const window = windowWith()
    await read(window)
    const before = window.appended.length
    await window.threads.actions()[THREADS_ACTIONS.archive]?.('channel:tade-here')
    expect(window.appended.length).toBe(before)
  })

  it('opens the thread an Inbox item’s card is in, from its row', async () => {
    const item = {
      key: 'asked:q4',
      rev: 'r',
      kind: 'asked',
      group: 'asks',
      owner: 'person',
      project: 'tade',
      task: 'tade/apns-push-sender',
      since: 0,
      says: 'Which team id?',
      options: [],
      recommended: null,
      asked: 'q4',
      seen: false,
    } as Waiting
    const window = windowWith(lines(), [item])
    await read(window)
    window.threads.actions()[THREADS_ACTIONS.fromItem]?.('asked:q4')
    expect(window.state.side).toBe('threads')
    expect(window.state.threads).toEqual({
      place: 'project:tade',
      thread: 'task:tade/apns-push-sender',
    })
  })

  it('writes what was seen once a look, and only while something is unread', async () => {
    const window = windowWith()
    await read(window)
    window.threads.actions()[THREADS_ACTIONS.thread]?.('task:tade/apns-push-sender')
    await new Promise((resolve) => setImmediate(resolve))
    const seen = window.appended.filter((one) => one.type === 'thread_seen')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.detail).toMatchObject({
      thread: 'task:tade/apns-push-sender',
      surface: 'window',
    })
  })
})

describe('when the journal or the schedules cannot be read', () => {
  it('says the journal could not be read, in place of the threads, and tries again later', async () => {
    const window = windowWith(lines(), [], { readFails: 'EIO: the disk said no' })
    const settle = async () => {
      for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    }
    window.set({ side: 'threads' })
    window.threads.facts()
    await settle()
    expect(window.threads.facts()).toEqual({
      threads: { loading: 'could not read the threads from the journal: EIO: the disk said no' },
    })
    // Never an empty area, which would read as "no threads".
    expect(window.threads.shown()).toBeNull()
    // Not again every frame against a broken journal: only once its wait is over.
    await settle()
    expect(window.reads).toBe(1)
    window.later(READ_AGAIN_MS)
    window.threads.facts()
    await settle()
    expect(window.reads).toBe(2)
  })

  it('says the schedules could not be read, and homes their findings in #tade-here', async () => {
    const window = windowWith(lines(), [], { schedulesFail: 'schedules.jsonl is not readable' })
    const shown = await read(window)
    expect(window.noted.some((one) => one.includes('schedules.jsonl is not readable'))).toBe(true)
    expect(shown.fold.byKey.get('finding:sentry-unsampled:UNSAMPLED-4F2')?.home).toBe(
      'channel:tade-here',
    )
  })
})

describe('the doors that ask for a line', () => {
  const prompt = (target?: string) => ({ kind: 'prompt', ...(target ? { target } : {}) }) as never

  it('renames a channel and a thread, keeping their keys', async () => {
    const window = windowWith()
    await read(window)
    const doors = window.threads.prompts()
    await doors['channel-rename']?.(prompt('channel:releases'), '#ship-it', undefined)
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_renamed',
      detail: { place: 'channel:releases', name: 'ship-it' },
    })
    await doors['thread-rename']?.(prompt('topic:t1'), 'Release 0.6.0, cut', undefined)
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_renamed',
      detail: { thread: 'topic:t1', title: 'Release 0.6.0, cut' },
    })
    const shown = window.threads.shown()
    expect(shown?.area.channels.find((one) => one.key === 'channel:releases')?.name).toBe('ship-it')
    expect(shown?.fold.byKey.get('topic:t1')?.title).toBe('Release 0.6.0, cut')
  })

  it('links a thread into a channel by its name, and refuses a place that is none', async () => {
    const window = windowWith()
    await read(window)
    const doors = window.threads.prompts()
    await doors['thread-link']?.(prompt('task:tade/threads-research'), '#incidents', undefined)
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_linked',
      detail: { thread: 'task:tade/threads-research', into: 'channel:incidents' },
    })
    expect(
      window.threads.shown()?.fold.byKey.get('task:tade/threads-research')?.linkedInto,
    ).toEqual(['channel:incidents'])
    await expect(doors['thread-link']?.(prompt('topic:t1'), '  ', undefined)).rejects.toThrow(
      'Name a channel',
    )
  })

  it('gives a channel a follow rule, and refuses one with no kind it knows', async () => {
    const window = windowWith()
    await read(window)
    const doors = window.threads.prompts()
    await doors['channel-follow']?.(prompt('channel:incidents'), 'task * hotfix-*', undefined)
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_follows',
      detail: {
        place: 'channel:incidents',
        rule: { kind: 'task', projects: [], match: 'hotfix-*' },
      },
    })
    await expect(
      doors['channel-follow']?.(prompt('channel:incidents'), 'everything', undefined),
    ).rejects.toThrow('Say a kind')
  })

  it('refuses a channel with nothing in its name to make an id from, and writes nothing', async () => {
    const window = windowWith()
    await read(window)
    const before = window.appended.length
    await expect(
      window.threads.prompts()['channel-new']?.(prompt(), '!!!', undefined),
    ).rejects.toThrow('A channel needs a name')
    expect(window.appended.length).toBe(before)
  })
})

describe('a follow rule as typed', () => {
  it('reads a kind, the projects or every one, and a match', () => {
    expect(followRuleOf('task tade,tade-mobile release-*')).toEqual({
      kind: 'task',
      projects: ['tade', 'tade-mobile'],
      match: 'release-*',
    })
    expect(followRuleOf('finding * sentry.new-errors:*')).toEqual({
      kind: 'finding',
      projects: [],
      match: 'sentry.new-errors:*',
    })
    expect(followRuleOf('nonsense tade')).toBeNull()
  })
})
