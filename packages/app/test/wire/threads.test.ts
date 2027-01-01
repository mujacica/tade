import { readFileSync } from 'node:fs'
import type { EventInput, TadeEvent, Waiting } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../../src/frame.ts'
import { type AppState, initialState, withProjects } from '../../src/model.ts'
import { AUTOMATIONS_ACTIONS } from '../../src/view/automations.ts'
import { factsOf } from '../../src/view/thread-list.ts'
import { THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import {
  type AutomationRequest,
  followRuleOf,
  postsHere,
  READ_AGAIN_MS,
  subjectOf,
  Threads,
} from '../../src/wire/threads.ts'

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
  opts: {
    readFails?: string
    schedulesFail?: string
    startTask?: ConstructorParameters<typeof Threads>[1]['startTask']
    summarise?: ConstructorParameters<typeof Threads>[1]['summarise']
    schedule?: ConstructorParameters<typeof Threads>[1]['schedule']
    begin?: ConstructorParameters<typeof Threads>[1]['begin']
    retry?: ConstructorParameters<typeof Threads>[1]['retry']
    fresh?: ConstructorParameters<typeof Threads>[1]['fresh']
    ahead?: ConstructorParameters<typeof Threads>[1]['ahead']
    /** A Tade Server's held Tade, for this user (`Workbench.scope`); a laptop's has none. */
    scope?: { user: string; owner: boolean }
  } = {},
) {
  let now = NOW
  let state: AppState = withProjects(initialState(), ['tade', 'tade-mobile', 'unsampled'])
  const appended: EventInput[] = []
  let seq = 5_000
  let reads = 0
  let waits = 0
  let archiveWaits = 0
  const noted: string[] = []
  const schedules = [
    { id: 'sentry-unsampled', project: 'unsampled', name: 'Sentry', does: { kind: 'watch' } },
    { id: 'github-tade', project: 'tade', name: 'GitHub', does: { kind: 'watch' } },
    { id: 'weekday-digest', project: 'tade', name: 'Digest', does: { kind: 'ask' } },
  ]
  const wire = {
    opts: {
      home: '/nowhere',
      config: { orchestrator: { per_company: false }, projects: {} },
      client: {
        scope: opts.scope ?? null,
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
  const threads = new Threads(wire, {
    waiting: () => {
      waits++
      return waiting
    },
    archiveWaiting: () => {
      archiveWaits++
      return waiting
    },
    ...(opts.startTask ? { startTask: opts.startTask } : {}),
    ...(opts.summarise ? { summarise: opts.summarise } : {}),
    ...(opts.schedule ? { schedule: opts.schedule } : {}),
    ...(opts.begin ? { begin: opts.begin } : {}),
    ...(opts.retry ? { retry: opts.retry } : {}),
    ...(opts.fresh ? { fresh: opts.fresh } : {}),
    ...(opts.ahead ? { ahead: opts.ahead } : {}),
  })
  return {
    threads,
    appended,
    noted,
    get reads() {
      return reads
    },
    get waits() {
      return waits
    },
    get archiveWaits() {
      return archiveWaits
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

  it('keeps a run’s lines only for work made in a thread', async () => {
    const window = windowWith()
    window.set({ side: 'threads' })
    await read(window)
    const held = () => (window.threads as unknown as { lines: TadeEvent[] }).lines.length
    const before = held()
    const say = (n: number, type: string, task: string, detail: object) =>
      window.threads.heard({
        seq: 9_000 + n,
        ts: new Date(NOW).toISOString(),
        type,
        urgency: 'routine',
        task,
        lane: null,
        run: null,
        detail,
      } as never)
    say(1, 'run_started', 'app/nobody', {})
    expect(held()).toBe(before)
    say(2, 'conversation_attached', 'app/mine', { integration: 'tade', thread: 'topic:zz' })
    say(3, 'run_started', 'app/mine', {})
    expect(held()).toBe(before + 2)
  })

  it('says it is reading, then hands the area and the fold, read once', async () => {
    const window = windowWith()
    window.set({ side: 'threads' })
    expect(window.threads.facts()).toEqual({ threads: { loading: 'reading the threads…' } })
    const shown = await read(window)
    // Channels only: #general first, then the person's own; no section per project.
    expect(shown.area.channels.map((one) => one.key)).toEqual([
      'channel:general',
      'channel:releases',
      'channel:incidents',
    ])
    expect(Object.keys(shown.area).sort()).toEqual(['archived', 'channels', 'pinned'])
    expect(shown.fold.byKey.has('general:tade')).toBe(false)
    window.threads.shown()
    expect(window.reads).toBe(1)
  })

  it('folds the hourly archive from the same lines without asking the Inbox', async () => {
    const window = windowWith()
    let quiet = window.threads.forArchive()
    for (let turn = 0; quiet === null && turn < 20; turn++) {
      await new Promise((resolve) => setImmediate(resolve))
      quiet = window.threads.forArchive()
    }
    if (quiet === null) throw new Error('the archive never read the threads')
    expect(window.waits).toBe(0)
    expect(window.archiveWaits).toBe(1)

    const shown = window.threads.shown()
    if (shown === null) throw new Error('the threads were never read')
    const pinned = new Set(
      shown.area.pinned.flatMap((one) => (one.kind === 'place' ? [one.place.key] : [])),
    )
    // Only what a channel shows: a project's own task thread in none is never swept.
    const filed = shown.fold.threads.filter((one) => one.channels.length > 0)
    expect(filed.length).toBeLessThan(shown.fold.threads.length)
    expect(quiet).toEqual(
      filed.map((one) => ({
        key: one.key,
        home: one.home,
        last: one.last,
        pinned: one.pinned,
        archived: one.archived,
        waiting: one.waiting,
        channelPinned: pinned.has(one.home),
      })),
    )
    expect(window.reads).toBe(1)
  })

  it('gives a push the task’s routed thread, and no guessed thread before the read', async () => {
    const window = windowWith()
    expect(window.threads.threadOfTask('tade/release-notes')).toBeNull()
    await read(window)
    expect(window.threads.threadOfTask('tade/release-notes')).toBe('topic:t1')
    expect(window.threads.threadOfTask('unsampled/fix-typeerror-checkout')).toBe(
      'finding:sentry-unsampled:UNSAMPLED-4F2',
    )
    expect(window.threads.threadOfTask('tade/apns-push-sender')).toBe('task:tade/apns-push-sender')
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

  it('sends a message in the open channel, whose thread opens beside it with the line still the channel’s', async () => {
    const told: Record<string, unknown>[] = []
    const window = windowWith(lines(), [], {
      begin: async (req) => {
        told.push(req)
        return 'topic:begun1'
      },
    })
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: 'topic:t1' } })
    const before = window.appended.length
    await window.threads.actions()[THREADS_ACTIONS.newThread]?.('')
    // `n`: the line on the channel, the open thread kept beside it, and nothing in the journal.
    expect(window.state.threads).toMatchObject({ thread: 'topic:t1', line: 'channel' })
    expect(window.state.dictation).not.toBeNull()
    expect(window.appended.length).toBe(before)
    // What the box chose goes with this message, and with this one alone.
    window.threads.draftModel('small')
    const key = await window.threads.sendDraft('@agent Ideas for 0.7', undefined, ['here/new'])
    expect(key).toBe('topic:begun1')
    expect(told).toEqual([
      {
        channel: 'channel:releases',
        text: '@agent Ideas for 0.7',
        model: 'small',
        to: ['here/new'],
      },
    ])
    expect(window.state.threads).toMatchObject({ thread: 'topic:begun1', line: 'channel' })
    expect(window.state.threads.draft).toBeUndefined()
    // The next message is another one, asked of nobody by name.
    await window.threads.sendDraft('and the notes?', undefined, [])
    expect(told[1]).toEqual({ channel: 'channel:releases', text: 'and the notes?', to: [] })
  })

  it('asks again on Try again', async () => {
    const did: unknown[] = []
    const window = windowWith(lines(), [], {
      retry: async (...a) => void did.push(['retry', ...a]),
    })
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: 'topic:t1' } })
    await window.threads.actions()[THREADS_ACTIONS.retry]?.('topic:t1')
    expect(did).toEqual([['retry', 'topic:t1']])
  })

  it('starts a thread in Threads wherever it is asked for, in the channel’s own box', async () => {
    const window = windowWith(lines(), [], { begin: async () => 'topic:begun2' })
    await read(window)
    window.set({
      side: 'agents',
      bottom: 'tade/terminals/1',
      bottomMode: 'min',
      threads: { place: null, thread: null },
    })
    const before = window.appended.length

    window.threads.newDraft('channel:releases')

    expect(window.state.side).toBe('threads')
    // What is below is left as it was: the box is the channel's, not the panel's.
    expect(window.state.bottom).toBe('tade/terminals/1')
    expect(window.state.bottomMode).toBe('min')
    expect(window.state.typingIn).toBe('channel:releases')
    expect(window.state.threads.draft).toEqual({ place: 'channel:releases' })
    expect(window.state.dictation).not.toBeNull()
    expect(window.appended.length).toBe(before)

    expect(await window.threads.sendDraft('the first line')).toBe('topic:begun2')
    expect(window.state.side).toBe('threads')
    // The cursor stays in the channel's box: the next message is another thread.
    expect(window.state.typingIn).toBe('channel:releases')
    expect(window.state.threads.thread).toBe('topic:begun2')
  })

  it('drops what the box chose where the channel is left, and never sends a command as a message', async () => {
    const window = windowWith(lines(), [], { begin: async () => 'topic:never' })
    await read(window)
    window.set({ side: 'threads', threads: { place: null, thread: null } })
    const before = window.appended.length
    await window.threads.actions()[THREADS_ACTIONS.newThread]?.('')
    expect(window.state.threads.draft).toEqual({ place: 'channel:general' })
    expect(await window.threads.sendDraft('/pin')).toBeNull()
    await window.threads.actions()[THREADS_ACTIONS.place]?.('channel:releases')
    expect(window.state.threads.draft).toBeUndefined()
    // In a thread the line is the thread's, and out of Threads it is Tade's.
    window.set({ threads: { place: null, thread: 'topic:t1' } })
    expect(await window.threads.sendDraft('anything')).toBeNull()
    window.set({ side: 'agents', threads: { place: null, thread: null } })
    expect(await window.threads.sendDraft('anything')).toBeNull()
    expect(window.appended.length).toBe(before)
  })

  it('cycles a channel’s order with s, kept per channel and back to its messages as sent', async () => {
    const window = windowWith()
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: null } })
    const sort = () => window.threads.actions()[THREADS_ACTIONS.sort]?.('')
    const said: (string | undefined)[] = []
    for (let i = 0; i < 4; i++) {
      await sort()
      said.push(window.state.threads.sorts?.['channel:releases'])
    }
    expect(said).toEqual(['recent', 'unread', 'created', 'name'])
    sort()
    expect(window.state.threads.sorts?.['channel:releases']).toBeUndefined()
  })

  it('restores an archived thread with the key that archived it', async () => {
    const window = windowWith()
    await read(window)
    window.set({
      side: 'threads',
      threads: { place: 'channel:general', thread: 'task:tade/apns-push-sender' },
    })
    await window.threads.actions()[THREADS_ACTIONS.archive]?.('task:tade/apns-push-sender')
    expect(window.appended.at(-1)?.type).toBe('thread_archived')
    await window.threads.actions()[THREADS_ACTIONS.archive]?.('task:tade/apns-push-sender')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_restored',
      detail: { thread: 'task:tade/apns-push-sender' },
    })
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

  it('never archives #general, by its name or the one it had', async () => {
    const window = windowWith()
    await read(window)
    const before = window.appended.length
    await window.threads.actions()[THREADS_ACTIONS.archive]?.('channel:general')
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
    // Where it is filed: #releases, by hand. There are no sections.
    expect(window.state.threads).toMatchObject({
      place: 'channel:releases',
      thread: 'task:tade/apns-push-sender',
      reveal: true,
    })
  })

  it('widens the open thread and back', async () => {
    const window = windowWith(lines(), [])
    await read(window)
    const press = (name: string, on = '') => window.threads.actions()[name]?.(on)
    press(THREADS_ACTIONS.thread, 'topic:t1')
    press(THREADS_ACTIONS.wide)
    expect(window.state.threads.wide).toBe(true)
    // Another thread opens on the width chosen.
    press(THREADS_ACTIONS.thread, 'task:tade/release-notes')
    expect(window.state.threads.wide).toBe(true)
    press(THREADS_ACTIONS.wide)
    expect(window.state.threads.wide).toBeUndefined()
  })

  it('hands the open channel how many its question waits behind, and keeps its marks turning', async () => {
    const asked = (to: string[]) =>
      ({
        seq: 1,
        ts: new Date(NOW - 60_000).toISOString(),
        type: 'thread_started',
        urgency: 'routine',
        task: null,
        lane: null,
        run: null,
        detail: {
          thread: 'topic:w',
          home: 'channel:general',
          title: 'CI',
          said: 'why is CI slow?',
          by: 'you',
          to,
        },
      }) as unknown as TadeEvent
    const handed = async (to: string[], ahead: number) => {
      const window = windowWith([asked(to)], [], { ahead: () => ahead })
      await read(window)
      window.threads.actions()[THREADS_ACTIONS.place]?.('channel:general')
      return window.threads.facts().threads as ThreadsFacts
    }
    const behind = await handed(['@tade'], 2)
    expect([...(behind.ahead ?? [])]).toEqual([[1, 2]])
    expect(behind.thinking).toBe(true)
    // None ahead is nothing said, and an old note asked nobody.
    expect((await handed(['@tade'], 0)).ahead).toBeUndefined()
    expect((await handed([], 2)).thinking).toBeUndefined()
  })

  it('opens the agent of the work started in the open thread, and asks which where there are several', async () => {
    const at = (seq: number, type: string, detail: object, task: string | null = null) =>
      ({
        seq,
        ts: new Date(NOW - 60_000 + seq).toISOString(),
        type,
        urgency: 'routine',
        task,
        lane: null,
        run: null,
        detail,
      }) as unknown as TadeEvent
    const asked = at(1, 'thread_started', {
      thread: 'topic:w',
      home: 'channel:general',
      title: 'CI',
      said: 'why is CI slow?',
      by: 'you',
      to: ['@tade'],
    })
    const made = (seq: number, task: string) =>
      at(seq, 'conversation_attached', { integration: 'tade', thread: 'topic:w' }, task)
    const pressed = async (events: TadeEvent[]) => {
      const window = windowWith(events)
      await read(window)
      const ran: string[] = []
      window.threads.run = (action) => void ran.push(action)
      window.threads.actions()[THREADS_ACTIONS.thread]?.('topic:w')
      await window.threads.actions()[THREADS_ACTIONS.agents]?.('')
      return { ran, window }
    }
    expect((await pressed([asked])).ran).toEqual([])
    expect((await pressed([asked, made(2, 'tade/ci')])).ran).toEqual(['show-agent:tade/ci'])
    const { ran, window } = await pressed([asked, made(2, 'tade/ci'), made(3, 'tade/tests')])
    expect(ran).toEqual([])
    expect(window.state.panel).toMatchObject({
      kind: 'menu',
      subject: { kind: 'thread-agents', thread: 'topic:w' },
    })
    const menu = window.threads.menus()['thread-agents']
    const subject = { kind: 'thread-agents', thread: 'topic:w' } as const
    expect((await menu?.items(subject))?.map((one) => one.label)).toEqual(['tests', 'ci'])
    await menu?.choose(subject, 'tade/tests')
    expect(ran).toEqual(['show-agent:tade/tests'])
  })

  it('goes back to the newest message of what is asked, and leaves the other where it was', async () => {
    const window = windowWith(lines(), [])
    await read(window)
    const press = (name: string, on = '') => window.threads.actions()[name]?.(on)
    press(THREADS_ACTIONS.thread, 'topic:t1')
    const back = { ...window.state, page: { of: 'topic:t1', offset: 9 }, listScroll: 7 }
    window.set(back)
    press(THREADS_ACTIONS.newest, 'channel')
    expect(window.state).toMatchObject({ listScroll: 0, page: { of: 'topic:t1', offset: 9 } })
    window.set(back)
    press(THREADS_ACTIONS.newest, 'thread')
    expect(window.state).toMatchObject({ listScroll: 7, page: { of: '', offset: 0 } })
  })

  it('writes what was seen once a look, and only while something is unread', async () => {
    const window = windowWith()
    await read(window)
    // Nothing was said in it since: only a notice and a card, so nothing is written.
    window.threads.actions()[THREADS_ACTIONS.thread]?.('task:tade/apns-push-sender')
    // Tade's answer at 09:31 came after the person last looked: opening it marks it seen.
    window.threads.actions()[THREADS_ACTIONS.thread]?.('topic:t1')
    await new Promise((resolve) => setImmediate(resolve))
    const seen = window.appended.filter((one) => one.type === 'thread_seen')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.detail).toMatchObject({ thread: 'topic:t1', surface: 'window' })
    expect(window.threads.shown()?.fold.byKey.get('topic:t1')?.unread).toBe(0)
  })
})

describe('on a team’s Tade Server: each person’s own places (THREADS.md §3.6)', () => {
  const T = '2026-12-27T09:40:00.000Z'
  const said = (seq: number, type: string, user: string | null, detail: object): TadeEvent =>
    ({
      seq,
      ts: T,
      type,
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      for: user,
      detail,
    }) as TadeEvent
  const theirs = [
    said(9_001, 'place_made', 'u_2', { place: 'channel:theirs', name: 'theirs', by: 'you' }),
    said(9_002, 'thread_started', 'u_2', {
      thread: 'topic:u2a',
      home: 'channel:general',
      title: 'Somebody else’s topic',
      by: 'you',
    }),
  ]
  const mine = said(9_003, 'thread_started', 'u_1', {
    thread: 'topic:u1a',
    home: 'channel:general',
    title: 'Mine',
    by: 'you',
  })

  it('folds only the owner’s lines and those naming nobody, though it reads the whole journal', async () => {
    const window = windowWith([...lines(), ...theirs, mine], [], {
      scope: { user: 'u_1', owner: true },
    })
    window.set({ side: 'threads' })
    const shown = await read(window)
    expect(shown.area.channels.map((one) => one.key)).not.toContain('channel:theirs')
    expect(shown.fold.byKey.has('topic:u2a')).toBe(false)
    expect(shown.fold.byKey.has('topic:u1a')).toBe(true)
    // What arrives later is held to the same: somebody else's line is never folded in.
    window.threads.heard(
      said(9_004, 'thread_started', 'u_2', {
        thread: 'topic:u2b',
        home: 'channel:general',
        title: 'x',
        by: 'you',
      }),
    )
    expect(window.threads.shown()?.fold.byKey.has('topic:u2b')).toBe(false)
  })

  it('says no kind word under a thread begun in Slack: its facts and who spoke last', async () => {
    const window = windowWith([
      said(9_010, 'task_created', 'u_1', {}),
      {
        ...said(9_011, 'conversation_attached', 'u_1', {
          integration: 'slack',
          place: 'C0123',
          thread: '1735.0001',
        }),
        task: 'pay/refunds',
      } as TadeEvent,
    ])
    window.set({ side: 'threads' })
    const thread = (await read(window)).fold.byKey.get('task:pay/refunds')
    if (!thread) throw new Error('no thread for the Slack task')
    const told = factsOf(thread, null, undefined)
    expect(`${told.agent} ${told.rest}`).not.toMatch(/\b(chat|conversation|topic|task)\b/)
  })

  it('folds every line on a laptop, which has one person', async () => {
    const window = windowWith([...lines(), ...theirs, mine])
    window.set({ side: 'threads' })
    expect((await read(window)).fold.byKey.has('topic:u2a')).toBe(true)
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

  it('says the schedules could not be read, and leaves their findings where they were filed', async () => {
    const window = windowWith(lines(), [], { schedulesFail: 'schedules.jsonl is not readable' })
    const shown = await read(window)
    expect(window.noted.some((one) => one.includes('schedules.jsonl is not readable'))).toBe(true)
    // Never all of them in #general: only where a channel's follow rule files it.
    expect(shown.fold.byKey.get('finding:sentry-unsampled:UNSAMPLED-4F2')?.channels).toEqual([
      'channel:incidents',
    ])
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

// THREADS.md row 1.7: a command typed in a thread is the act its button is —
// the same journal line, written the same way — and never words for a model.
describe('the slash commands in a thread', () => {
  const inThread = (window: ReturnType<typeof windowWith>, thread: string, place: string) =>
    window.set({ side: 'threads', threads: { place, thread } })

  it('pins, mutes and archives with the line each button writes', async () => {
    const pressed = windowWith()
    const typed = windowWith()
    await read(pressed)
    await read(typed)
    for (const window of [pressed, typed])
      inThread(window, 'task:tade/apns-push-sender', 'project:tade')
    for (const [command, button] of [
      ['/pin', THREADS_ACTIONS.pin],
      ['/mute', THREADS_ACTIONS.mute],
      ['/archive', THREADS_ACTIONS.archive],
    ] as const) {
      await pressed.threads.actions()[button]?.('')
      await typed.threads.actions()[command]?.('')
    }
    const lineOf = (one: EventInput) => ({ type: one.type, detail: one.detail })
    expect(typed.appended.map(lineOf)).toEqual(pressed.appended.map(lineOf))
    expect(typed.appended.map((one) => one.type)).toEqual([
      'place_pinned',
      'thread_muted',
      'thread_archived',
    ])
  })

  it('tells the bell with /notify — only asks, off as a mute, all as unmuted and followed — and starts fresh with /fresh', async () => {
    const asked: string[] = []
    const window = windowWith(lines(), [], {
      fresh: async (thread) => {
        asked.push(thread)
        return 'Started fresh.'
      },
    })
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    const types = (from: number) =>
      window.appended.slice(from).map((one) => [one.type, one.detail?.notify])
    let from = window.appended.length
    await window.threads.actions()['/notify']?.('asks')
    expect(types(from)).toEqual([['thread_notify', 'asks']])
    expect(window.threads.shown()?.fold.byKey.get('topic:t1')?.notify).toBe('asks')
    from = window.appended.length
    await window.threads.actions()['/notify']?.('off')
    expect(types(from)).toEqual([['thread_muted', undefined]])
    from = window.appended.length
    await window.threads.actions()['/notify']?.('all')
    expect(types(from).slice(0, 2)).toEqual([
      ['thread_notify', 'all'],
      ['thread_unmuted', undefined],
    ])
    // Every reply is told only in a thread followed (`replyTells`), so `all` follows it too.
    expect(window.threads.shown()?.fold.byKey.get('topic:t1')).toMatchObject({
      notify: 'all',
      muted: false,
      followed: true,
    })
    // A word it does not know writes nothing.
    from = window.appended.length
    await window.threads.actions()['/notify']?.('loudly')
    expect(window.appended.length).toBe(from)
    await window.threads.actions()['/fresh']?.('')
    expect(asked).toEqual(['topic:t1'])
  })

  it('renames and links with the words said after it, as the prompt would have', async () => {
    const window = windowWith()
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    await window.threads.actions()['/rename']?.('Release 0.6.0, cut')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_renamed',
      detail: { thread: 'topic:t1', title: 'Release 0.6.0, cut', by: 'you' },
    })
    await window.threads.actions()['/link']?.('#incidents')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_linked',
      detail: { thread: 'topic:t1', into: 'channel:incidents' },
    })
    await window.threads.actions()['/link']?.('pr 612')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_linked',
      detail: { thread: 'topic:t1', subject: 'pr:612' },
    })
    expect(window.threads.shown()?.fold.byKey.get('topic:t1')?.subjects).toEqual(['pr:612'])
  })

  it('asks for the words, as the button does, when none were said', async () => {
    const window = windowWith()
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    await window.threads.actions()['/rename']?.('')
    expect(window.state.panel).toMatchObject({ kind: 'prompt', purpose: 'thread-rename' })
    expect(window.appended).toEqual([])
  })

  it('makes a channel from the name said after it', async () => {
    const window = windowWith()
    await read(window)
    await window.threads.actions()['/channel']?.('incidents-eu')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_made',
      detail: { place: 'channel:incidents-eu', name: 'incidents-eu', by: 'you' },
    })
    expect(window.state.threads.place).toBe('channel:incidents-eu')
  })

  it('moves a topic to another home, and says a task’s thread is linked instead', async () => {
    const window = windowWith()
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    await window.threads.actions()['/move']?.('#incidents')
    // Opened where it lives now, which writes what was seen there after it.
    expect(window.appended.findLast((one) => one.type === 'thread_moved')).toMatchObject({
      type: 'thread_moved',
      detail: { thread: 'topic:t1', from: 'channel:releases', into: 'channel:incidents' },
    })
    expect(window.threads.shown()?.fold.byKey.get('topic:t1')?.home).toBe('channel:incidents')
    const before = window.appended.length
    inThread(window, 'task:tade/apns-push-sender', 'project:tade')
    await window.threads.actions()['/move']?.('#incidents')
    expect(window.appended.length).toBe(before)
    expect(window.state.notice).toContain('Only a topic moves')
  })

  it('starts a task whose thread is this one', async () => {
    const asked: { project: string; words: string; by: string }[] = []
    const window = windowWith(lines(), [], {
      startTask: async (req) => {
        asked.push({ project: req.project, words: req.words, by: req.by })
        return { id: 'tade/changelog' }
      },
    })
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    await window.threads.actions()['/task']?.('write the changelog')
    expect(asked).toEqual([{ project: 'tade', words: 'write the changelog', by: 'you' }])
    expect(window.appended.at(-1)).toMatchObject({
      type: 'conversation_attached',
      task: 'tade/changelog',
      detail: { integration: 'tade', thread: 'topic:t1' },
    })
  })

  it('starts nothing without words, and says what to type', async () => {
    let started = 0
    const window = windowWith(lines(), [], {
      startTask: async () => {
        started++
        return { id: 'x/y' }
      },
    })
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    await window.threads.actions()['/task']?.('  ')
    expect(started).toBe(0)
    expect(window.state.notice).toContain('/task what it should do')
  })

  it('asks the orchestrator for a summary of the thread open, and writes nothing itself', async () => {
    const asked: string[] = []
    const window = windowWith(lines(), [], {
      summarise: async (thread) => {
        asked.push(thread)
      },
    })
    await read(window)
    inThread(window, 'topic:t1', 'channel:releases')
    const before = window.appended.length
    await window.threads.actions()['/summary']?.('')
    expect(asked).toEqual(['topic:t1'])
    // The summary is the orchestrator's line (`tade_thread summary`), never the window's.
    expect(window.appended.length).toBe(before)
    expect(window.state.notice).toContain('summary')
  })

  it('reads a subject out of what /link was told, and a place out of anything else', () => {
    expect(subjectOf('pr 612')).toBe('pr:612')
    expect(subjectOf('PR #612')).toBe('pr:612')
    expect(subjectOf('sentry:TADE-1A')).toBe('sentry:TADE-1A')
    expect(subjectOf('#releases')).toBeNull()
    expect(subjectOf('tade')).toBeNull()
  })
})

// THREADS.md row 2.1: `/every` and `/watch` make the schedule their buttons
// make, posting where they were said — and `a` opens what posts there.
describe('automations from a thread or a place', () => {
  const asked: AutomationRequest[] = []
  const automating = () =>
    windowWith(lines(), [], {
      schedule: async (req) => {
        asked.push(req)
        return `${req.name} is made`
      },
    })

  it('makes the same schedule from /every as from Every…, a thread each run in the place', async () => {
    asked.length = 0
    const typed = automating()
    const pressed = automating()
    for (const window of [typed, pressed]) {
      await read(window)
      window.set({ side: 'threads', threads: { place: 'channel:releases', thread: null } })
    }
    await typed.threads.actions()['/every']?.('fri 16:00 summarise merged PRs')
    await pressed.threads.actions()[AUTOMATIONS_ACTIONS.every]?.('channel:releases')
    expect(pressed.state.panel).toMatchObject({
      kind: 'prompt',
      purpose: 'automation-every',
      target: 'channel:releases',
    })
    await pressed.threads
      .prompts()
      ['automation-every']?.(
        pressed.state.panel as never,
        'fri 16:00 summarise merged PRs',
        undefined,
      )
    expect(asked).toHaveLength(2)
    expect(asked[0]).toEqual(asked[1])
    expect(asked[0]).toEqual({
      name: 'Summarise merged PRs',
      // A channel is nobody's project, and an ask needs none (THREADS-FLOW.md §4.6).
      project: 'here',
      said: 'fri 16:00 summarise merged PRs',
      by: 'you',
      when: { every: 'week', on: ['fri'], times: ['16:00'] },
      ask: 'summarise merged PRs',
      posts: { place: 'channel:releases', thread: 'new' },
    })
    expect(pressed.state.panel).toBeNull()
  })

  it('watches into the thread open, telling there, with /watch and Watch… alike', async () => {
    asked.length = 0
    const typed = automating()
    const pressed = automating()
    for (const window of [typed, pressed]) {
      await read(window)
      window.set({
        side: 'threads',
        threads: { place: 'project:tade', thread: 'task:tade/apns-push-sender' },
      })
    }
    await typed.threads.actions()['/watch']?.('review.checks-failed')
    await pressed.threads.actions()[AUTOMATIONS_ACTIONS.watch]?.('')
    await pressed.threads
      .prompts()
      ['automation-watch']?.(pressed.state.panel as never, 'review.checks-failed', undefined)
    expect(asked[0]).toEqual(asked[1])
    expect(asked[0]).toMatchObject({
      project: 'tade',
      watch: 'review.checks-failed',
      found: 'ask',
      by: 'you',
      posts: { thread: 'task:tade/apns-push-sender' },
    })
    expect(asked[0]).not.toHaveProperty('ask')
  })

  it('asks for the words when none were said, and refuses ones it cannot read', async () => {
    asked.length = 0
    const window = automating()
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: 'topic:t1' } })
    await window.threads.actions()['/every']?.('')
    expect(window.state.panel).toMatchObject({ purpose: 'automation-every', target: 'topic:t1' })
    const every = window.threads.prompts()['automation-every']
    await expect(every?.(window.state.panel as never, 'sometime soon', undefined)).rejects.toThrow(
      /Say when, then what/,
    )
    const watch = window.threads.prompts()['automation-watch']
    await expect(
      watch?.({ kind: 'prompt', target: 'topic:t1' } as never, 'sentry', undefined),
    ).rejects.toThrow(/Say which watch/)
    expect(asked).toEqual([])
  })

  it('says it cannot where the window makes no schedules', async () => {
    const window = windowWith()
    await read(window)
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: null } })
    const every = window.threads.prompts()['automation-every']
    await expect(
      every?.({ kind: 'prompt', target: 'channel:releases' } as never, '2h check it', undefined),
    ).rejects.toThrow(/makes no schedules/)
  })

  it('opens and closes what is open’s Automations, and choosing a thread shows its lines again', async () => {
    const window = windowWith()
    await read(window)
    await window.threads.actions()[AUTOMATIONS_ACTIONS.toggle]?.('')
    // Nothing open: nothing for the tab to be about.
    expect(window.state.threads.automations).toBeUndefined()
    window.set({ side: 'threads', threads: { place: 'channel:releases', thread: null } })
    await window.threads.actions()[AUTOMATIONS_ACTIONS.toggle]?.('')
    expect(window.state.threads.automations).toBe(true)
    await window.threads.actions()[THREADS_ACTIONS.thread]?.('topic:t1')
    // Its lines again, not its Automations (`since` is where its `─ New ─` rule goes).
    expect(window.state.threads).toMatchObject({ place: 'channel:releases', thread: 'topic:t1' })
    expect(window.state.threads.automations).toBeUndefined()
    await window.threads.actions()[AUTOMATIONS_ACTIONS.toggle]?.('')
    expect(window.state.threads.automations).toBe(true)
    await window.threads.actions()[AUTOMATIONS_ACTIONS.toggle]?.('')
    expect(window.state.threads.automations).toBeUndefined()
  })

  it('posts into a thread, or a thread each run in a place', () => {
    expect(postsHere('channel:releases')).toEqual({ place: 'channel:releases', thread: 'new' })
    expect(postsHere('project:tade')).toEqual({ place: 'project:tade', thread: 'new' })
    expect(postsHere('topic:t1')).toEqual({ thread: 'topic:t1' })
  })
})
