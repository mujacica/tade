import type { PlaceView, TalkIn, Thread, ThreadFold, ThreadLine, Waiting } from '@tade/core/pure'
import { describe, expect, it, vi } from 'vitest'
import { asksOut } from '../src/channel-out.ts'
import { type RepliedNow, repliedBetween, repliedWas } from '../src/noticed.ts'
import { readHere, threadsWanted, type WebAttachmentReads } from '../src/reads.ts'
import {
  recentThreadsOut,
  snippetOf,
  type ThreadsIn,
  type ThreadsMore,
  threadOut,
  threadSearchOut,
  threadsOut,
  threadViewOut,
  waitingPlaces,
  whoSaid,
} from '../src/threads-out.ts'

// Threads' second shape (`threadModels`, design §5.4 and its addendum), as the
// projection says it: what a thread's agent runs on, true words for `last` and
// `opening` read from the thread's file where the journal keeps only a number,
// the sort keys, files on a line, search across what was said, recent threads,
// and the `replied` notice (§7.1).

const NOW = Date.parse('2026-12-29T12:00:00.000Z')

const said = (seq: number, by: ThreadLine['by'], says: string, more: Partial<ThreadLine> = {}) =>
  ({
    seq,
    at: NOW - (100 - seq) * 60_000,
    type: by === 'agent' ? 'said_back' : 'said',
    by,
    kind: 'said',
    says,
    ...more,
  }) as ThreadLine

const thread = (over: Partial<Thread> = {}): Thread =>
  ({
    key: 'topic:fan',
    kind: 'topic',
    home: 'channel:general',
    linkedInto: [],
    project: null,
    title: 'Fan noise on the laptop',
    task: null,
    lines: [
      said(1, 'you', 'why is the fan so loud'),
      // A thread agent's reply: its words are line 2 of the thread's file, not the journal's.
      said(2, 'agent', '', { n: 2 }),
      { ...said(3, 'tade', 'allowed: bash'), kind: 'notice' },
    ],
    left: 0,
    first: NOW - 99 * 60_000,
    last: NOW - 97 * 60_000,
    unread: 1,
    waiting: 0,
    subjects: [],
    pinned: false,
    followed: true,
    muted: false,
    archived: false,
    older: false,
    channels: ['channel:general'],
    messages: 2,
    automations: 1,
    titled: 'tade',
    agents: [],
    with: 'agent',
    root: null,
    replies: 1,
    replied: null,
    answered: [],
    asks: [],
    jobs: [],
    wrote: true,
    fresh: [],
    read: 0,
    ...over,
  }) as Thread

const model = {
  asked: 'small',
  model: 'openrouter/mistralai/mistral-5-flash',
  label: 'Mistral 5 flash',
  account: null,
  thinking: null,
  from: 'thread' as const,
  pending: false,
}

const more = (file: Record<number, string> | null = { 2: 'mds_stores is reindexing' }) =>
  ({
    modelOf: () => model,
    channelModel: () => ({ ...model, from: 'channel' as const }),
    notifyOf: () => 'all' as const,
    channelNotify: () => 'all' as const,
    wordsAt: (_thread: string, n: number) => (file === null ? null : (file[n] ?? null)),
  }) satisfies ThreadsMore

const input = (one: Thread, extra?: ThreadsMore): ThreadsIn => {
  const fold: ThreadFold = {
    threads: [one],
    byKey: new Map([[one.key, one]]),
    threadOfTask: () => 'task:x',
    threadOfAsked: () => null,
  }
  return {
    fold,
    area: { pinned: [], channels: [], archived: [] } as unknown as ThreadsIn['area'],
    places: { threads: new Map() } as unknown as ThreadsIn['places'],
    clean: (text) => text,
    agents: new Map(),
    now: NOW,
    ...(extra ? { more: extra } : {}),
  }
}

describe('an orchestrator on a thread from its main conversation', () => {
  const on = (talk: TalkIn | null, over: Partial<Thread> = {}) =>
    asksOut(
      thread(over),
      input(thread(over), {
        ...more(),
        liveIn: () => ({ called: 'unknown', doing: null, worked: null }),
        talkIn: () => talk,
      } as ThreadsMore),
      () => 0,
    )

  it('is said at its foot with what it does, and only while it is known', () => {
    expect(on(null)).toEqual([])
    expect(on({ who: '@tade', seq: null, doing: 'Reading the checks' })).toMatchObject([
      { line: 1, to: '@tade', says: 'Tade · Reading the checks' },
    ])
    expect(on({ who: '@tade', seq: null, doing: null })[0]?.says).toBe('Tade is thinking…')
  })

  it('is one row where a question already waits for it', () => {
    const asks = [{ seq: 1, to: '@tade', at: NOW }] as Thread['asks']
    const rows = on({ who: '@tade', seq: null, doing: 'Reading the checks' }, { asks })
    expect(rows).toHaveLength(1)
    // What it does for somebody else's turn is never said of the question.
    expect(rows[0]?.says).toBe('Tade is thinking…')
  })
})

describe('a thread in the second shape', () => {
  it('says its model, counts, sort keys and who said its last message in words', () => {
    const out = threadOut(thread(), input(thread(), more()))
    expect(out.model).toEqual(model)
    expect(out).toMatchObject({ messages: 2, automations: 1, titled: 'tade', notify: 'all' })
    expect(out.sort).toEqual({
      active: new Date(NOW - 97 * 60_000).toISOString(),
      created: new Date(NOW - 99 * 60_000).toISOString(),
      title: 'fan noise on the laptop',
    })
    // Its last message, not the notice after it, and the agent's real words from the file.
    expect(out.last).toMatchObject({ by: 'agent', who: 'Agent', says: 'mds_stores is reindexing' })
    expect(out.opening).toMatchObject({ by: 'you', who: 'You', says: 'why is the fan so loud' })
  })

  it('says nothing — never "replied (line N)" — where the file cannot be read', () => {
    const out = threadOut(thread(), input(thread(), more(null)))
    expect(out.last?.says).toBe('')
  })

  it('omits an unknown message count rather than sending nought', () => {
    const unknown = thread({ messages: null })
    const out = threadOut(unknown, input(unknown, more()))
    expect(out).not.toHaveProperty('messages')
  })

  it('is today’s shape where the window gives no second shape', () => {
    const out = threadOut(thread(), input(thread()))
    for (const field of ['model', 'messages', 'sort', 'titled', 'notify'])
      expect(out).not.toHaveProperty(field)
    expect(out.last).not.toHaveProperty('who')
    // Today's last is the newest line, as it always was.
    expect(out.last?.says).toBe('allowed: bash')
  })

  it('names who said a line: you, Tade, or a task’s agent by its name', () => {
    expect(whoSaid({ by: 'device' }, { task: null })).toBe('You')
    expect(whoSaid({ by: 'orchestrator' }, { task: null })).toBe('Tade')
    expect(whoSaid({ by: 'agent' }, { task: 'tade/fix-login' })).toBe('fix-login')
  })

  it('carries what went with a line, by id, and the words of a reply from its file', () => {
    const picture = { id: 'abcdef0123456789abcdef01', name: 'header.png', picture: true }
    const one = thread({
      lines: [
        said(1, 'you', 'see this', { files: [picture] }),
        said(2, 'orchestrator', '', { n: 2 }),
      ],
    })
    const view = threadViewOut(input(one, more({ 2: 'cut off at 40px' })), one.key, [], null)
    expect(view.lines[0]?.files).toEqual([picture])
    expect(view.lines[1]?.says).toBe('cut off at 40px')
  })

  it('carries a long reply whole, never cut where a row’s preview is (Kenan, 30 Dec)', () => {
    // Past `THREAD_WORDS` (2,000), where Kenan's answer ended "His main …" with nothing to open.
    const long = `${'The second account has no logins since March. '.repeat(90)}His main account is 611159.`
    expect(long.length).toBeGreaterThan(2_000)
    const one = thread({ lines: [said(1, 'you', 'who has two?'), said(2, 'agent', '', { n: 2 })] })
    const view = threadViewOut(
      input(one, more({ 2: long })),
      one.key,
      [],
      [{ at: NOW, says: long }],
    )
    for (const line of view.lines.filter((each) => each.by === 'agent'))
      expect(line.says).toBe(long)
  })
})

describe('a report in a thread of several agents', () => {
  it('is named for the agent that made it, by the line it was read from', () => {
    const report = said(4, 'agent', 'It ran.', {
      kind: 'notice',
      type: 'task_done',
      from: 'tade/second',
    })
    const one = thread({ task: 'tade/first', lines: [report] })
    expect(threadViewOut(input(one, more({})), one.key, [], null).lines[0]).toMatchObject({
      from: 'tade/second',
      who: 'second',
    })
  })
})

describe('a card in a thread', () => {
  const waits = (key: string, over: Partial<Waiting>) =>
    ({ key, rev: `rev of ${key}`, kind: 'asked', task: null, ...over }) as Waiting
  const card = (type: string, over: Partial<ThreadLine> = {}) =>
    said(4, 'agent', 'waits', { kind: 'card', type, ...over })

  it('is the Inbox item it names: its question, else what of its kind waits on its task', () => {
    const waiting = [
      waits('asked:q1', { asked: 'q1' }),
      waits('approval:other', { kind: 'approval', task: 'tade/other' }),
      waits('approval:x', { kind: 'approval', task: 'tade/x' }),
      waits('document:x', { kind: 'document', task: 'tade/x' }),
      waits('proposal:y', { kind: 'proposal', task: 'tade/y' }),
    ]
    const cardIn = (line: ThreadLine) => {
      const one = thread({ task: 'tade/x', lines: [line] })
      return threadViewOut(input(one), one.key, waiting, null).lines[0]?.card
    }
    const is = (key: string) => ({ waiting: key, rev: `rev of ${key}` })
    expect(cardIn(card('question_asked', { asked: 'q1' }))).toEqual(is('asked:q1'))
    expect(cardIn(card('permission_request'))).toEqual(is('approval:x'))
    expect(cardIn(card('document_ready'))).toEqual(is('document:x'))
    // The line's own task before the thread's.
    expect(cardIn(card('watch_found', { task: 'tade/y' }))).toEqual(is('proposal:y'))
    // And whose agent it is from: one agent's card never answers what another's waits on.
    expect(cardIn(card('permission_request', { from: 'tade/other' }))).toEqual(is('approval:other'))
    expect(cardIn(card('document_ready', { from: 'tade/other' }))).toBeUndefined()
    // Answered since, or never an item: a line with no card, never another's.
    expect(cardIn(card('question_asked', { asked: 'gone' }))).toBeUndefined()
    expect(cardIn(card('something_else'))).toBeUndefined()
    expect(cardIn(said(4, 'agent', 'just words'))).toBeUndefined()
  })

  it('says there is no such thread rather than an empty one', () => {
    expect(threadViewOut(input(thread()), 'topic:nothing', [], null)).toMatchObject({
      thread: null,
      why: 'there is no such thread',
    })
  })
})

describe('where a thread is filed', () => {
  it('is its channels, its home first, and nowhere for one filed in none', () => {
    const link = { thread: 'topic:fan' }
    expect(waitingPlaces(link, thread({ channels: ['channel:general', 'channel:ops'] }))).toEqual({
      thread: 'topic:fan',
      places: ['channel:general', 'channel:ops'],
    })
    expect(waitingPlaces(link, thread({ channels: [] }))).toBeNull()
    expect(waitingPlaces(link, undefined)).toBeNull()
    // A fold that does not say its channels: its home and what it was linked into, sections left out.
    const older: Pick<Thread, 'home' | 'linkedInto'> = {
      home: 'channel:general',
      linkedInto: ['project:tade', 'channel:general', 'channel:ops'],
    }
    expect(waitingPlaces(link, older)?.places).toEqual(['channel:general', 'channel:ops'])
  })

  it('lists a channel’s threads with those that wait on the person first, then the newest', () => {
    const threads = [
      thread({ key: 'topic:old', last: NOW - 3_000 }),
      thread({ key: 'topic:new', last: NOW - 1_000 }),
      thread({ key: 'topic:waits', last: NOW - 9_000, waiting: 1 }),
    ]
    const place = {
      key: 'channel:general',
      name: 'general',
      threads,
      unread: 0,
      waiting: 1,
      muted: false,
      archived: false,
      pinned: false,
      follows: [],
    } as unknown as PlaceView
    const asked = {
      ...input(thread()),
      area: { pinned: [], channels: [place], archived: [] },
    }
    const out = threadsOut(asked, 'channel:general', '', [])
    expect(out?.threads.map((one) => one.key)).toEqual(['topic:waits', 'topic:new', 'topic:old'])
    expect(threadsOut(asked, 'channel:nowhere', '', [])).toBeNull()
  })
})

describe('searching what was said', () => {
  it('finds titles and lines, archived too, with the span of what it found', () => {
    const one = thread({ archived: true })
    const out = threadSearchOut(input(one), 'reindexing', null, () => [
      {
        n: 2,
        at: new Date(NOW).toISOString(),
        author: 'agent',
        text: 'mds_stores is reindexing ~/Library',
      },
    ])
    expect(out.hits).toHaveLength(1)
    const hit = out.hits[0]
    expect(hit).toMatchObject({
      thread: 'topic:fan',
      in: 'line',
      n: 2,
      archived: true,
      by: 'agent',
    })
    expect(hit?.snippet.slice(hit.span.from, hit.span.from + hit.span.length)).toBe('reindexing')
    const titled = threadSearchOut(input(one), 'laptop fan', null, () => [])
    expect(titled.hits[0]).toMatchObject({ in: 'title' })
  })

  it('keeps to one channel where asked, and searches the fold where the file cannot be read', () => {
    const one = thread()
    expect(threadSearchOut(input(one), 'fan', 'channel:releases', () => []).hits).toEqual([])
    const unread = threadSearchOut(input(one), 'loud', null, () => null)
    expect(unread.unread).toBe(1)
    expect(unread.hits.some((hit) => hit.in === 'line')).toBe(true)
  })

  it('cuts a long line around the words, and says where they are in the piece', () => {
    const long = `${'a '.repeat(200)}needle ${'b '.repeat(200)}`
    const got = snippetOf(long, ['needle'])
    expect(got?.snippet.startsWith('…')).toBe(true)
    expect(got?.snippet.slice(got.span.from, got.span.from + 6)).toBe('needle')
    expect(snippetOf('nothing here', ['needle'])).toBeNull()
  })
})

describe('recent threads', () => {
  it('are the ones the person last wrote in or opened, newest first', () => {
    const one = thread()
    const wrote = recentThreadsOut(input(one), () => 0)
    expect(wrote.threads[0]).toMatchObject({ how: 'wrote' })
    const opened = recentThreadsOut(input(one), () => NOW)
    expect(opened.threads[0]).toMatchObject({ how: 'opened', at: new Date(NOW).toISOString() })
    const never = thread({ lines: [said(2, 'agent', 'hi')] })
    expect(recentThreadsOut(input(never), () => 0).threads).toEqual([])
  })
})

describe('the replied notice (design §7.1)', () => {
  const now = (over: Partial<RepliedNow> = {}): RepliedNow => ({
    thread: 'topic:fan',
    repliedAt: 2_000,
    tells: true,
    open: false,
    read: false,
    title: 'Fan noise',
    channel: '#general',
    says: 'mds_stores is reindexing',
    ...over,
  })

  it('is a reply newer than the last beat in a thread that tells, nobody looking at it', () => {
    const before = repliedWas([now({ repliedAt: 1_000 })])
    const changes = repliedBetween(before, [now()])
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      what: 'replied',
      thread: 'topic:fan',
      title: 'Fan noise · #general: mds_stores is reindexing',
    })
  })

  it('is nothing on the first beat, for a reply already seen, a quiet thread or an open one', () => {
    expect(repliedBetween(null, [now()])).toEqual([])
    const before = repliedWas([now()])
    expect(repliedBetween(before, [now()])).toEqual([])
    const older = repliedWas([now({ repliedAt: 1_000 })])
    expect(repliedBetween(older, [now({ tells: false })])).toEqual([])
    expect(repliedBetween(older, [now({ open: true })])).toEqual([])
  })
})

describe('the page’s /api/threads', () => {
  it('asks for search and recent by `of`, the rest the read’s own query', () => {
    const asked = (path: string) => threadsWanted(new URL(path, 'http://here').searchParams)
    expect(asked('/api/threads?of=thread+search&q=flaky&channel=channel%3Ageneral')).toEqual({
      name: 'thread search',
      query: 'q=flaky&channel=channel%3Ageneral',
    })
    expect(asked('/api/threads?of=recent+threads')).toEqual({ name: 'recent threads', query: '' })
  })
})

describe('a channel’s archived threads', () => {
  it('are their own list in the second shape, and in neither list of today’s', async () => {
    const { threadsOut } = await import('../src/threads-out.ts')
    const one = thread({ archived: true })
    const area = {
      pinned: [],
      channels: [{ key: 'channel:general', name: 'general', threads: [], follows: [] }],
      archived: [],
    } as unknown as ThreadsIn['area']
    const v2 = threadsOut({ ...input(one, more()), area }, 'channel:general', '', [])
    expect(v2?.threads).toEqual([])
    expect(v2?.archived?.map((each) => each.key)).toEqual(['topic:fan'])
    expect(v2?.archivedLeft).toBe(0)
    const today = threadsOut({ ...input(one), area }, 'channel:general', '', [])
    expect(today).not.toHaveProperty('archived')
  })
})

describe('a thread line’s picture, read by its handed id', () => {
  const ask = (query: string) => ({ name: 'attachment' as const, task: 'here', n: null, query })
  const asked: string[] = []
  const half = {
    said: async (id: string) => {
      asked.push(id)
      return { type: 'image/png', bytes: Buffer.from([1, 2, 3]) }
    },
    sent: async () => null,
    small: async (picture: { type: string; bytes: Buffer }) => picture,
    base64: (bytes: Uint8Array) => Buffer.from(bytes).toString('base64'),
    trouble: (_what: string, err: unknown) => {
      throw err
    },
  }
  const read = (query: string, reads: WebAttachmentReads = half) =>
    readHere(
      ask(query),
      undefined,
      new AbortController().signal,
      56 * 1024,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      reads,
    )

  it('takes 24 hex as a conversation’s id is taken, and nothing else of that length', async () => {
    const got = await read('id=abcdef0123456789abcdef01&size=thumb')
    expect(JSON.parse(got.body ?? '{}')).toMatchObject({ why: null, bytes: 3 })
    expect(asked).toEqual(['abcdef0123456789abcdef01'])
    for (const bad of [
      'id=ABCDEF0123456789ABCDEF01&size=thumb',
      'id=abcdef0123456789abcdef0&size=thumb',
      'id=..%2F..%2Fetc%2Fpasswd&size=thumb',
    ])
      expect((await read(bad)).body).toBeNull()
    expect(asked).toHaveLength(1)
  })

  it('says why an attachment read failed, and answers unread', async () => {
    const failure = new Error('the attachment could not be read')
    const trouble = vi.fn()
    const got = await read('id=abcdef0123456789abcdef01&size=thumb', {
      ...half,
      said: async () => {
        throw failure
      },
      trouble,
    })
    expect(JSON.parse(got.body ?? '{}')).toMatchObject({ why: 'unread', bytes: 0 })
    expect(trouble).toHaveBeenCalledWith('picture abcdef0123456789abcdef01', failure)
  })
})
