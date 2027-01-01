import { readFileSync } from 'node:fs'
import { ConfigSchema, type EventInput, NEW_AGENT, TADE, type TadeEvent } from '@tade/core'
import { ThreadAsks } from '@tade/workbench/thread-asks'
import { ThreadWords, threadFile } from '@tade/workbench/thread-words'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState, openBox, openLine, withProjects } from '../../src/model.ts'
import { askableIn } from '../../src/wire/askable.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { ThreadTalk, threadTyping, whereSaid, withPaths } from '../../src/wire/thread-talk.ts'
import { Threads } from '../../src/wire/threads.ts'

// The orchestrator in threads (THREADS.md §3.4, row 1.4): a line typed in a
// thread goes to whom it names — an agent's steer, or the orchestrator told
// where it was said, its answer filed back in the thread — and `tade_thread`
// writes the lines the Threads place's own buttons write, refusing what they
// refuse, with a channel made only on the person's words.

const JOURNAL = new URL('../../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const fixture = (): TadeEvent[] =>
  readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)

const NOW = Date.parse('2026-12-27T09:45:00.000Z')
const TASKS = ['tade/apns-push-sender', 'tade/release-notes', 'tade-mobile/mobile-0-1-0-testflight']

function talking(
  opts: {
    answer?: string
    said?: string[]
    /** Lines in the journal before these, in order: a question asked, an answer. */
    earlier?: EventInput[]
    refuseAgent?: string
    /** Whether an agent may be told what others wrote. */
    freely?: boolean
    /** The orchestrator answers nothing, in these words. */
    askFails?: string
    /** How each topic's own agent stands, by its key; absent, no topic has one. */
    agents?: Record<string, 'running' | 'stopped'>
    /** What bringing a chat from before threads back says; null for one running. Absent, none can be. */
    chatBack?: { said: string; resumed: boolean } | null
    /** The chats from before threads the Threads place folds in. */
    oldChats?: { task: string; title: string; first: number; last: number }[]
    /** Reading them fails, in these words. */
    oldChatsFail?: string
    /** The turn in flight is on the person's own words. */
    forPerson?: boolean
    /** Whether the orchestrator is in a turn of its own. */
    busy?: boolean
  } = {},
) {
  const home = tmp('tade-thread-talk-')
  const appended: TadeEvent[] = []
  let seq = 5_000
  const event = (line: EventInput): TadeEvent =>
    ({
      seq: ++seq,
      ts: new Date(NOW).toISOString(),
      urgency: 'routine',
      lane: null,
      run: null,
      task: line.task ?? null,
      type: line.type,
      detail: line.detail ?? {},
    }) as TadeEvent
  // What the person said lately, as `theirLine` reads it.
  const theirs = [
    ...(opts.earlier ?? []).map(event),
    ...(opts.said ?? []).map((text) => event({ type: 'said', task: null, detail: { text } })),
  ]
  const log = {
    append: async (line: EventInput) => {
      const one = event(line)
      appended.push(one)
      return one
    },
    read: async (filter: { types?: readonly string[] } = {}) =>
      [...theirs, ...appended].filter((one) => !filter.types || filter.types.includes(one.type)),
  }
  let state: AppState = withProjects(initialState(), ['tade', 'tade-mobile', 'unsampled'])
  const noted: string[] = []
  const wire = {
    opts: {
      home,
      config: { orchestrator: { per_company: false }, projects: {} },
      client: {
        async *eventPages(filter: { types?: readonly string[] }) {
          const want = new Set(filter.types ?? [])
          yield [...fixture(), ...appended].filter((one) => want.has(one.type))
        },
        schedules: () => [],
        log,
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
    note: (err: Error) => noted.push(err.message),
  } as unknown as Wiring
  let chatReads = 0
  const threads = new Threads(wire, {
    waiting: () => [],
    archiveWaiting: () => [],
    ...(opts.oldChats || opts.oldChatsFail
      ? {
          oldChats: async () => {
            chatReads++
            if (opts.oldChatsFail) throw new Error(opts.oldChatsFail)
            return opts.oldChats ?? []
          },
        }
      : {}),
  })
  const words = new ThreadWords(home, (line) => log.append(line))
  const broughtBack: string[] = []
  const steered: [string, string][] = []
  const asked: [string, string][] = []
  /** Each question as the orchestrator's own conversation draws it. */
  const shownAs: unknown[] = []
  const said: string[] = []
  const agents: [string, Record<string, unknown>][] = []
  const skills: [string, string][] = []
  const asks = new ThreadAsks({
    home,
    append: log.append,
    whose: () => ({}),
    trouble: (_task, why) => noted.push(why),
  })
  const heard = log.append
  log.append = async (line) => {
    const one = await heard(line)
    threads.heard(one)
    return one
  }
  const talk = new ThreadTalk({
    threads,
    words,
    log: log as never,
    tasks: () => TASKS,
    askable: async ({ thread }) =>
      askableIn({
        config: ConfigSchema.parse({}),
        owner: TADE,
        agents: TASKS.map((task) => ({ task, state: 'working' })),
        own:
          thread === null
            ? { id: NEW_AGENT, state: null }
            : thread === 'task:chats/30'
              ? { id: 'chats/30', state: 'stopped' }
              : opts.agents?.[thread]
                ? { id: `here/${thread.slice('topic:'.length)}`, state: 'idle' }
                : null,
        inThread: new Set(),
      }),
    asks,
    freely: async () => opts.freely ?? true,
    since: () => null,
    filePath: async () => null,
    lost: (err) => noted.push(String(err)),
    projects: () => ['tade', 'tade-mobile', 'unsampled'],
    steer: async (task, words, skill) => {
      steered.push([task, words])
      if (skill) skills.push(['steer', skill.name])
      return 'told'
    },
    ask: async (words, above, _thread, skill, _files, _began, drawn) => {
      asked.push([words, await above()])
      if (drawn) shownAs.push(drawn())
      if (opts.askFails) throw new Error(opts.askFails)
      if (skill) skills.push(['ask', skill.name])
      return opts.answer ?? 'Both agents landed; cut it now.'
    },
    said: (text) => said.push(text),
    forPerson: () => opts.forPerson ?? false,
    ...(opts.busy === undefined ? {} : { busy: () => opts.busy === true }),
    startAgent: async (thread, req) => {
      if (opts.refuseAgent) throw new Error(opts.refuseAgent)
      agents.push([thread, req])
      return { agent: `here/${thread.slice('topic:'.length)}`, harness: 'pi', cwd: '~' }
    },
    ...(opts.agents ? { agentIn: async (thread: string) => opts.agents?.[thread] ?? null } : {}),
    ...(opts.chatBack !== undefined
      ? {
          bringBackChat: async (task: string) => {
            broughtBack.push(task)
            return opts.chatBack ?? null
          },
        }
      : {}),
  })
  const tools = talk.tools()
  return {
    home,
    talk,
    threads,
    shownAs,
    log,
    appended,
    steered,
    asked,
    said,
    agents,
    asks,
    skills,
    broughtBack,
    noted,
    chatReads: () => chatReads,
    act: tools.act,
    list: tools.list,
  }
}

const file = (home: string, thread: string) =>
  readFileSync(threadFile(home, thread as never), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { n: number; author: string; text: string })

describe('a chat from before threads (THREADS-FLOW.md §4.8)', () => {
  const DAY = 24 * 60 * 60_000
  const NEW =
    'chats/30 is back as a new conversation: its old one could not be carried on, because it ran in claude-code, which Tade no longer runs.'

  it('is brought back under its old id before what was typed reaches it, and says so in its thread', async () => {
    const window = talking({ chatBack: { said: NEW, resumed: false } })
    const went = await window.talk.typed('task:chats/30', '@agent did the API answer?')
    expect(went).toEqual({ to: 'chats/30' })
    expect(window.broughtBack).toEqual(['chats/30'])
    expect(window.steered).toEqual([['chats/30', 'did the API answer?']])
    expect(window.asked).toEqual([])
    // The person's words, then Tade's sentence saying what bringing it back was.
    expect(file(window.home, 'task:chats/30').map((one) => [one.author, one.text])).toEqual([
      ['you', '@agent did the API answer?'],
      ['tade', NEW],
    ])
  })

  it('says nothing more of one that is running, and steers it', async () => {
    const window = talking({ chatBack: null })
    await window.talk.typed('task:chats/30', '@agent and now?')
    expect(window.broughtBack).toEqual(['chats/30'])
    expect(window.steered).toEqual([['chats/30', 'and now?']])
    expect(file(window.home, 'task:chats/30').map((one) => one.author)).toEqual(['you'])
  })

  it('never brings back a chat for a line in some other thread', async () => {
    const window = talking({ chatBack: { said: NEW, resumed: false } })
    await window.talk.typed('task:tade/release-notes', 'chats/30 hello')
    expect(window.broughtBack).toEqual([])
    await expect(window.talk.bringBackChat('task:tade/release-notes')).rejects.toThrow(
      'is not a chat from before threads',
    )
  })

  it('is drawn in #general › Older, titled by its first line, once the chats are read', async () => {
    const window = talking({
      oldChats: [
        {
          task: 'chats/24',
          title: 'what is eating my disk?',
          first: NOW - 60 * DAY,
          last: NOW - 60 * DAY,
        },
      ],
    })
    const shown = await window.threads.ready()
    // Read beside the journal, and folded in when it answers.
    await new Promise((resolve) => setImmediate(resolve))
    const three = window.threads.shown()?.fold.byKey.get('task:chats/24')
    expect(shown).not.toBeNull()
    expect(three).toMatchObject({
      home: 'channel:general',
      title: 'what is eating my disk?',
      chat: true,
      older: true,
    })
  })
})

describe('the chats from before threads, when they cannot be read', () => {
  it('says so at the machine, draws none of them, and does not read again at once', async () => {
    const window = talking({ oldChatsFail: 'EACCES: history.jsonl' })
    await window.threads.ready()
    await new Promise((resolve) => setImmediate(resolve))
    expect(window.noted).toEqual([
      'threads: the chats from before threads could not be read: EACCES: history.jsonl',
    ])
    expect(window.threads.shown()?.fold.threads.some((one) => one.chat)).toBe(false)
    // Tried again only after `READ_AGAIN_MS`: the clock here stands still.
    window.threads.facts()
    expect(window.chatReads()).toBe(1)
  })
})

describe('a line typed in a thread', () => {
  it('reaches the agent an @mention names from a channel’s thread, and not the orchestrator', async () => {
    const window = talking()
    const went = await window.talk.typed('topic:t1', '@apns-push-sender ship it')
    expect(went).toEqual({ to: 'tade/apns-push-sender' })
    // Told which thread asks and what was said there, with their words under their own heading.
    const [[to, told]] = window.steered as [[string, string]]
    expect(to).toBe('tade/apns-push-sender')
    expect(told).toContain('in the thread "Release 0.6.0" (topic:t1), question 5001')
    expect(told).toContain('tade_thread_reply')
    expect(told).toContain('the person: Track it here.')
    expect(told.endsWith('What they said:\nship it')).toBe(true)
    expect(window.asked).toEqual([])
    // Their words are the thread's, verbatim, mention and all.
    expect(window.appended.at(-1)).toMatchObject({
      type: 'said',
      detail: { text: '@apns-push-sender ship it', thread: 'topic:t1', n: 1 },
    })
  })

  it('asks the orchestrator a line that names nobody, in every kind of thread, and starts no agent', async () => {
    const window = talking({
      agents: { 'topic:t1': 'stopped' },
      chatBack: { said: '', resumed: false },
    })
    for (const thread of ['topic:t1', 'task:tade/release-notes', 'task:chats/30'])
      expect((await window.talk.typed(thread, 'is it in?')).to).toBe('tade')
    expect(window.asked.map(([words]) => words)).toEqual(['is it in?', 'is it in?', 'is it in?'])
    expect([window.steered, window.agents, window.broughtBack]).toEqual([[], [], []])
    const said = window.appended.filter((one) => one.type === 'said')
    expect(said.map((one) => one.detail.to)).toEqual([[TADE], [TADE], [TADE]])
  })

  it('takes @tade as @orch in any case, and asks once where both are named', async () => {
    const window = talking()
    for (const line of ['@tade is it in?', '@Tade is it in?', '@TADE is it in?', '@orch is it in?'])
      await window.talk.typed('topic:t1', line)
    await window.talk.typed('topic:t1', '@orch and @tade, is it in?')
    expect(window.asked).toHaveLength(5)
    expect(window.asked.slice(0, 4).map(([words]) => words)).toEqual(Array(4).fill('is it in?'))
  })

  it('asks only the agent a line names', async () => {
    const window = talking()
    await window.talk.typed('topic:t1', '@release-notes is it in?')
    expect(window.steered).toHaveLength(1)
    expect(window.asked).toEqual([])
  })

  it('never asks a pasted name, as the surface says, and refuses one it begins with that is nobody', async () => {
    const window = talking()
    await window.talk.typed(
      'topic:t1',
      'they wrote: @release-notes ship it',
      undefined,
      undefined,
      [],
      [],
    )
    expect(window.steered).toEqual([])
    expect(window.asked).toHaveLength(1)
    await expect(window.talk.typed('topic:t1', '@kenan ship it')).rejects.toThrow('is nobody here')
    expect(window.appended.filter((one) => one.type === 'said')).toHaveLength(1)
  })

  it('asks nobody what an orchestrator writes in a thread', async () => {
    const window = talking()
    await window.act({ act: 'start', title: 'Flights', text: 'Here are three. @tade @orch' })
    const thread = String(
      window.appended.find((one) => one.type === 'thread_started')?.detail.thread,
    )
    await window.act({ act: 'post', thread, text: 'And a fourth, @release-notes.' })
    expect([window.asked, window.steered, window.agents]).toEqual([[], [], []])
    expect(window.threads.shown()?.fold.byKey.get(thread as never)?.asks).toEqual([])
  })

  it('says it is on a thread from its main conversation once it does something there, until its turn ends', async () => {
    const window = talking({ busy: true })
    await window.threads.ready()
    await window.threads.told(
      'thread_started',
      { thread: 'topic:m1', home: 'channel:general', title: 'Price', said: 'the price', to: [] },
      'you',
    )
    expect(window.talk.atWork().size).toBe(0)
    await window.act({ act: 'post', thread: 'topic:m1', text: 'Looking now.' })
    expect([...window.talk.atWork()]).toEqual([['topic:m1', { who: TADE, seq: null }]])
    window.talk.turnOver(TADE)
    expect(window.talk.atWork().size).toBe(0)
  })

  it('steers a task thread’s own agent on its @name', async () => {
    const window = talking()
    await window.talk.typed('task:tade/release-notes', '@release-notes add the threads section')
    expect(window.steered).toEqual([['tade/release-notes', 'add the threads section']])
    expect(window.asked).toEqual([])
  })

  it('takes the skill a line calls to whoever the line is for', async () => {
    const window = talking()
    const deploy = { name: 'deploy', path: '/x/SKILL.md', text: 'Run it.' }
    await window.talk.typed(
      'task:tade/release-notes',
      '/deploy now @release-notes',
      undefined,
      deploy,
    )
    await window.talk.typed('topic:t1', '/deploy now @orch', undefined, deploy)
    expect(window.skills).toEqual([
      ['steer', 'deploy'],
      ['ask', 'deploy'],
    ])
  })

  it('goes to the orchestrator, told where it was said, and files its answer in the thread', async () => {
    const window = talking()
    const went = await window.talk.typed('topic:t1', '@orch is it time to cut 0.6.0?')
    expect(went).toEqual({ to: 'tade', answer: 'Both agents landed; cut it now.' })
    expect(window.steered).toEqual([])
    const [[words, above]] = window.asked as [[string, string]]
    expect(words).toBe('is it time to cut 0.6.0?')
    expect(above).toBe(
      'Said in the thread "Release 0.6.0" (topic:t1), in #releases; your answer is filed there.',
    )
    expect(file(window.home, 'topic:t1').map((one) => [one.n, one.author, one.text])).toEqual([
      [1, 'you', '@orch is it time to cut 0.6.0?'],
      [2, 'tade', 'Both agents landed; cut it now.'],
    ])
    // The answer is a said_back with its line and never its words.
    expect(window.appended.at(-1)).toMatchObject({
      type: 'said_back',
      detail: { thread: 'topic:t1', n: 2 },
    })
    expect(window.appended.at(-1)?.detail).not.toHaveProperty('text')
  })

  it('lets @tade in a task thread go to the orchestrator rather than the agent', async () => {
    const window = talking()
    await window.talk.typed('task:tade/apns-push-sender', '@tade what is left?')
    expect(window.steered).toEqual([])
    expect(window.asked[0]?.[0]).toBe('what is left?')
  })

  it('is the thread’s whose box the cursor is in, and never a slash command', () => {
    const open: AppState = {
      ...initialState(),
      side: 'threads',
      threads: { place: null, thread: 'topic:t1' },
    }
    const inBox = openBox(open, 'topic:t1')
    expect(threadTyping(inBox, 'is it time?')).toBe('topic:t1')
    expect(threadTyping(inBox, ' /pin')).toBeNull()
    expect(threadTyping(inBox, '  ')).toBeNull()
    // In the orchestrator's own line, or the channel's box, it is not the thread's.
    expect(threadTyping(openLine(open), 'hi')).toBeNull()
    expect(threadTyping(openBox(open, 'channel:general'), 'hi')).toBeNull()
    // A phone says it with no cursor in this window: the thread in front.
    expect(threadTyping(open, 'hi')).toBe('topic:t1')
    expect(threadTyping({ ...open, side: 'decisions' }, 'hi')).toBeNull()
  })

  it('steers a topic’s own agent on @agent, and asks Tade on @tade', async () => {
    const window = talking({ agents: { 'topic:t1': 'running' } })
    expect(await window.talk.typed('topic:t1', '@agent look at the logs')).toEqual({
      to: 'here/t1',
    })
    expect(window.steered).toEqual([['here/t1', expect.stringMatching(/look at the logs$/)]])
    expect(window.agents).toEqual([])
    await window.talk.typed('topic:t1', '@tade is it worth it?')
    expect(window.asked[0]?.[0]).toBe('is it worth it?')
    expect(window.steered).toHaveLength(1)
  })

  it('draws a line steered to a topic’s own agent once, as the person’s (Kenan, 30 Dec)', async () => {
    // A scripted thread agent: steering it writes what the workbench writes for a steer
    // (`message_sent`, the same words), and it answers in its thread as `ThreadAsks` files one.
    const window = talking({ agents: { 'topic:c10dd852': 'running' } })
    await window.threads.ready()
    await window.threads.told(
      'thread_started',
      { thread: 'topic:c10dd852', home: 'channel:general', title: 'Admin access', said: '' },
      'you',
    )
    const asked = '@agent who runs this thread, what orchestrator?'
    await window.talk.typed('topic:c10dd852', asked)
    for (const [task, words] of window.steered)
      await window.log.append({ type: 'message_sent', task, detail: { how: 'steer', said: words } })
    const answer = `This thread runs inside your **control room**.\n\n- one\n- two\n\n${'More. '.repeat(500)}His main account.`
    window.asks.began('here/c10dd852')
    window.asks.ended('here/c10dd852', answer)
    await vi.waitFor(() => expect(window.appended.at(-1)?.type).toBe('said_back'))
    for (const one of window.appended) window.threads.heard(one)
    const thread = (await window.threads.ready()).fold.byKey.get('topic:c10dd852')
    const said = (thread?.lines ?? []).filter(
      (one) => one.kind === 'said' && one.type !== 'thread_started',
    )
    expect(said.map((one) => [one.by, one.type])).toEqual([
      ['you', 'said'],
      ['agent', 'said_back'],
    ])
    expect(said.filter((one) => one.says === asked)).toHaveLength(1)
    // The reply's words are in its thread's file, whole: what every surface reads them from.
    expect(file(window.home, 'topic:c10dd852').at(-1)?.text).toBe(answer)
  })

  it('brings a topic’s stopped agent back on its conversation, then tells it (A.6)', async () => {
    const window = talking({ agents: { 'topic:t1': 'stopped' } })
    await window.talk.typed('topic:t1', '@agent carry on')
    expect(window.agents).toEqual([['topic:t1', { instead: 'Tade' }]])
    expect(window.steered).toEqual([['here/t1', expect.stringMatching(/carry on$/)]])
    expect(window.said.at(-1)).toBe(
      'brought here/t1 back on its conversation, to tell it what you said',
    )
  })

  it('names a thread still called “New thread” by the first line said in it', async () => {
    const window = talking()
    await window.threads.ready()
    await window.threads.told(
      'thread_started',
      { thread: 'topic:n1', home: 'channel:general', title: 'New thread', said: '' },
      'you',
    )
    await window.talk.typed('topic:n1', 'why is my laptop’s fan going?')
    expect(window.appended.filter((one) => one.type === 'thread_renamed')).toMatchObject([
      // Tade's, not the person's: the small model's title may replace it (`thread-titles.ts`).
      {
        detail: {
          thread: 'topic:n1',
          title: 'why is my laptop’s fan going?',
          by: 'tade',
          auto: true,
        },
      },
    ])
    // Only once: the second line leaves its name alone.
    await window.talk.typed('topic:n1', 'and the disk?')
    expect(window.appended.filter((one) => one.type === 'thread_renamed')).toHaveLength(1)
  })

  it('begins a thread with a message in a channel, and asks whoever it mentions', async () => {
    const window = talking()
    const asked = await window.talk.start({
      channel: 'channel:releases',
      text: '@orch what is left for 0.7?',
      by: 'device d_1',
    })
    expect(await asked.answered).toEqual({ answer: 'Both agents landed; cut it now.' })
    const started = window.appended.find((one) => one.type === 'thread_started')
    expect(started?.detail).toMatchObject({
      thread: asked.thread,
      home: 'channel:releases',
      said: '@orch what is left for 0.7?',
      title: 'what is left for 0.7?',
      to: [TADE],
      by: 'device d_1',
    })
    expect(window.appended.at(-1)?.detail).toMatchObject({
      thread: asked.thread,
      from: TADE,
      answers: started?.seq,
    })
    expect(window.asked[0]?.[1]).toContain('came from the person’s own device')
  })

  it('begins a thread asking its channel’s orchestrator, whoever it mentions, or with an agent of its own', async () => {
    const window = talking()
    const start = async (text: string, more = {}) => {
      const asked = await window.talk.start({
        channel: 'channel:general',
        text,
        by: 'you',
        ...more,
      })
      await asked.answered
      const said = window.appended.findLast((one) => one.type === 'thread_started')?.detail
      return said?.to
    }
    expect(await start('what is Regal’s price?')).toEqual([TADE])
    expect(window.asked.map(([words]) => words)).toEqual(['what is Regal’s price?'])
    // An app from before sends a plain message with nobody in `to`: it asks the same.
    expect(await start('and the tax?', { to: [] })).toEqual([TADE])
    expect(window.agents).toEqual([])
    expect(await start('@release-notes is 0.6 in?')).toEqual(['tade/release-notes'])
    const to = await start('@agent dig into my disk', { to: [NEW_AGENT] })
    expect(to).toEqual([expect.stringMatching(/^here\//)])
    // Its own agent is started on the words, not steered.
    expect(window.agents.at(-1)?.[1]).toMatchObject({ prompt: 'dig into my disk' })
    await expect(start('@release-notes')).resolves.toBeDefined()
    await expect(start('x', { to: ['tade/gone'] })).rejects.toThrow('There is no tade/gone here')
  })

  it('asks once where the same words arrive twice, and the agent does not go on answering', async () => {
    const window = talking()
    const from = { device: 'd_1', key: 'samekey-1' }
    const first = await window.talk.say('topic:t1', '@release-notes how far?', { from })
    const second = await window.talk.say('topic:t1', '@release-notes how far?', { from })
    expect([first.again, second.again, second.seq]).toEqual([false, true, first.seq])
    await first.answered
    expect(window.steered).toHaveLength(1)
    await window.talk.typed('topic:t1', 'thanks')
    expect(window.steered).toHaveLength(1)
    expect(window.asked.map(([words]) => words)).toEqual(['thanks'])
  })

  it('says why nobody answered on the line that asked, and asks it once more on Try again', async () => {
    const window = talking({ askFails: 'overloaded_error: 529' })
    await window.talk.typed('topic:t1', '@orch is it time?')
    const said = window.appended.find((one) => one.type === 'said')
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_trouble',
      detail: { answers: said?.seq, from: TADE, says: expect.stringContaining('Tade could not') },
    })
    await window.talk.retry('topic:t1', said?.seq ?? 0, 'device d_1')
    await vi.waitFor(() => expect(window.asked).toHaveLength(2))
    expect(window.asked[1]?.[0]).toBe('is it time?')
    expect(window.appended.filter((one) => one.type === 'said')).toHaveLength(1)
    await vi.waitFor(() =>
      expect(window.appended.filter((one) => one.type === 'thread_trouble')).toHaveLength(2),
    )
    await expect(window.talk.retry('topic:t1', 1, 'you')).rejects.toThrow('Nothing in it waits')
  })

  it('tells an agent of another account only what the person wrote', async () => {
    const window = talking({ freely: false, answer: 'A company secret.' })
    await window.talk.typed('topic:t1', '@orch what is the plan?')
    await window.talk.typed('topic:t1', '@release-notes agree?')
    expect(window.steered[0]?.[1]).toContain('the person: @orch what is the plan?')
    expect(window.steered[0]?.[1]).not.toContain('company secret')
  })

  it('says why where it was said cannot be told, rather than nothing', () => {
    expect(whereSaid('topic:new', 'could not read the threads from the journal: EIO')).toBe(
      'Said in the thread topic:new (where it is homed cannot be said: could not read the threads from the journal: EIO); your answer is filed there.',
    )
  })
})

describe('tade_thread', () => {
  it('starts a thread for a request that is no project’s, in #general, and answers there', async () => {
    const window = talking()
    const answer = await window.act({
      act: 'start',
      title: 'Flights to Lisbon',
      text: 'Here are three options.',
    })
    const started = window.appended.find((one) => one.type === 'thread_started')
    expect(started?.detail).toMatchObject({
      home: 'channel:general',
      title: 'Flights to Lisbon',
      by: 'orchestrator',
    })
    const key = String(started?.detail.thread)
    expect(key).toMatch(/^topic:[0-9a-f]{8}$/)
    expect(file(window.home, key).map((one) => one.text)).toEqual(['Here are three options.'])
    expect(answer).toContain(`(${key}) in #general`)
    // Said in the main conversation too.
    expect(window.said).toEqual([answer])
    expect(window.threads.shown()?.fold.byKey.get(key)?.home).toBe('channel:general')
  })

  it('says a thread it starts on the person’s words is one they asked for, so they follow it', async () => {
    for (const forPerson of [true, false]) {
      const window = talking({ forPerson })
      await window.act({ act: 'start', title: 'Fan noise' })
      const started = window.appended.find((one) => one.type === 'thread_started')
      expect(started?.detail.their_words).toBe(forPerson || undefined)
      const thread = window.threads.shown()?.fold.byKey.get(String(started?.detail.thread))
      expect(thread?.followed).toBe(forPerson)
    }
  })

  it('starts a thread named for a project in #general, its project its filter, and refuses a place that is none', async () => {
    const window = talking()
    await window.act({ act: 'start', title: 'Flaky checkout test', place: 'tade' })
    expect(window.appended.at(-1)?.detail).toMatchObject({ home: 'project:tade' })
    const key = String(window.appended.at(-1)?.detail.thread)
    expect(window.threads.shown()?.fold.byKey.get(key)).toMatchObject({
      home: 'channel:general',
      project: 'tade',
    })
    await expect(window.act({ act: 'start', title: 'x', place: 'nowhere' })).rejects.toThrow(
      'nowhere is no channel here',
    )
  })

  it('makes a channel on the person’s words, and refuses one they never asked for', async () => {
    const refused = talking()
    await expect(
      refused.act({ act: 'channel', name: 'Weekly reports', said: 'make a reports channel' }),
    ).rejects.toThrow('nothing the person has said lately')
    expect(refused.appended.some((one) => one.type === 'place_made')).toBe(false)

    const window = talking({ said: ['make a channel for weekly reports'] })
    await window.act({
      act: 'channel',
      name: 'Weekly reports',
      said: 'make a channel for weekly reports',
    })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'place_made',
      detail: { place: 'channel:weekly-reports', name: 'Weekly reports', by: 'orchestrator' },
    })
    // The same door refuses a name with nothing to make an id from.
    await expect(
      window.act({ act: 'channel', name: '!!!', said: 'make a channel for weekly reports' }),
    ).rejects.toThrow('A channel needs a name with a letter or a digit in it.')
  })

  describe('asked once for repeatable work (THREADS-FLOW.md §3.4)', () => {
    const asked: EventInput = {
      type: 'question_asked',
      detail: {
        id: 'q-disk',
        question: 'Make #disk for this, and a schedule at 08:00 that posts there?',
        options: ['yes', 'put it in #general', 'no'],
        recommended: 0,
        to: 'person',
        by: 'orchestrator',
      },
    }
    const made = (window: ReturnType<typeof talking>) =>
      window.appended.filter((one) => one.type === 'place_made')

    it('makes the channel on a bare yes to the question that named it, typed or pressed', async () => {
      const typed = talking({ earlier: [asked], said: ['yes'] })
      await typed.act({ act: 'channel', name: 'disk' })
      expect(made(typed)[0]?.detail).toMatchObject({ place: 'channel:disk', said: 'yes' })

      const pressed = talking({
        earlier: [
          asked,
          {
            type: 'question_answered',
            detail: { id: 'q-disk', answer: 'yes', picked: 0, by: 'you' },
          },
        ],
      })
      await pressed.act({ act: 'channel', name: 'disk', said: 'yes' })
      expect(made(pressed)).toHaveLength(1)
    })

    it('refuses it on a no or #general, saying the work goes to #general', async () => {
      for (const answer of ['no', 'put it in #general', 'put it in #tade-here']) {
        const window = talking({ earlier: [asked], said: [answer] })
        await expect(window.act({ act: 'channel', name: 'disk', said: answer })).rejects.toThrow(
          /so it is not made: put what it was for in #general/,
        )
        expect(made(window)).toEqual([])
      }
      const pressed = talking({
        earlier: [
          asked,
          {
            type: 'question_answered',
            detail: { id: 'q-disk', answer: 'put it in #general', picked: 1, by: 'you' },
          },
        ],
      })
      await expect(pressed.act({ act: 'channel', name: 'disk' })).rejects.toThrow(/not made/)
    })

    it('never reads a yes to nothing, or to another question, as a channel asked for', async () => {
      const unasked = talking({ said: ['yes'] })
      await expect(unasked.act({ act: 'channel', name: 'disk', said: 'yes' })).rejects.toThrow(
        /names no channel.*ask them once with tade_ask/,
      )
      // A yes after the orchestrator asked something else answers that, not the channel.
      const other: EventInput = {
        type: 'question_asked',
        detail: {
          id: 'q-other',
          question: 'Start the release now?',
          to: 'person',
          by: 'orchestrator',
        },
      }
      const later = talking({ earlier: [asked, other], said: ['yes'] })
      await expect(later.act({ act: 'channel', name: 'disk', said: 'yes' })).rejects.toThrow(
        /names no channel/,
      )
      // An agent's question naming it is not the orchestrator's proposal.
      const agents = talking({
        earlier: [{ ...asked, detail: { ...asked.detail, by: 'agent' } }],
        said: ['yes'],
      })
      await expect(agents.act({ act: 'channel', name: 'disk' })).rejects.toThrow()
      expect([...made(unasked), ...made(later), ...made(agents)]).toEqual([])
    })
  })

  it('files a task into a channel with a link, never a copy', async () => {
    const window = talking()
    await window.act({ act: 'file', task: 'tade/apns-push-sender', into: '#incidents' })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_linked',
      task: null,
      detail: {
        thread: 'task:tade/apns-push-sender',
        into: 'channel:incidents',
        by: 'orchestrator',
      },
    })
    const thread = window.threads.shown()?.fold.byKey.get('task:tade/apns-push-sender')
    expect(thread?.home).toBe('project:tade')
    expect(thread?.linkedInto).toContain('channel:incidents')
    // A task already a topic's is shown by the thread its lines are in.
    await window.act({ act: 'file', task: 'tade/release-notes', into: 'tade-mobile' })
    expect(window.appended.at(-1)?.detail).toMatchObject({
      thread: 'topic:t1',
      into: 'project:tade-mobile',
    })
  })

  it('files a task into a topic, whose conversation it becomes', async () => {
    const window = talking()
    await window.act({ act: 'file', task: 'tade/apns-push-sender', into: 'topic:t1' })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'conversation_attached',
      task: 'tade/apns-push-sender',
      detail: { integration: 'tade', thread: 'topic:t1', by: 'orchestrator' },
    })
    expect(window.threads.shown()?.fold.threadOfTask('tade/apns-push-sender')).toBe('topic:t1')
    await expect(window.act({ act: 'file', task: 'tade/nope', into: '#releases' })).rejects.toThrow(
      'tade/nope is not a task here',
    )
  })

  it('moves a topic, and refuses to move a task’s thread out of its project', async () => {
    const window = talking()
    await window.act({ act: 'move', thread: 'topic:t1', place: 'tade' })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_moved',
      detail: { thread: 'topic:t1', from: 'channel:releases', into: 'project:tade' },
    })
    await expect(
      window.act({ act: 'move', thread: 'task:tade/apns-push-sender', place: '#releases' }),
    ).rejects.toThrow('Only a topic moves')
  })

  it('posts, links and renames through the same lines, and says what it does not do', async () => {
    const window = talking()
    await window.act({ act: 'post', thread: 'general:tade', text: 'CI is green again.' })
    expect(file(window.home, 'general:tade').map((one) => one.text)).toEqual(['CI is green again.'])
    await window.act({ act: 'link', thread: 'task:tade/apns-push-sender', place: 'incidents' })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_linked',
      detail: { into: 'channel:incidents' },
    })
    await window.act({ act: 'rename', thread: 'topic:t1', title: 'Release 0.6.1' })
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_renamed',
      detail: { thread: 'topic:t1', title: 'Release 0.6.1' },
    })
    await expect(
      window.act({ act: 'rename', place: '#releases', name: 'ships', said: 'rename it' }),
    ).rejects.toThrow('nothing the person has said lately')
    await expect(window.act({ act: 'archive' })).rejects.toThrow(
      'is not something tade_thread does',
    )
  })

  it('files a summary beside the thread’s words, as the orchestrator’s line', async () => {
    const window = talking()
    await window.act({ act: 'post', thread: 'topic:t1', text: 'Both agents landed.' })
    await window.act({ act: 'summary', thread: 'topic:t1', text: 'Release 0.6.1 is ready.' })
    expect(file(window.home, 'topic:t1').map((one) => one.text)).toEqual([
      'Both agents landed.',
      'Release 0.6.1 is ready.',
    ])
    expect(window.appended.at(-1)).toMatchObject({
      type: 'thread_summary',
      detail: { thread: 'topic:t1', n: 2, author: 'tade' },
    })
    expect(typeof window.appended.at(-1)?.detail.upTo).toBe('number')
    expect(window.said.at(-1)).toContain('summed up')
    await expect(window.act({ act: 'summary', thread: 'topic:t1' })).rejects.toThrow(
      'summary needs the words',
    )
  })

  it('asks the orchestrator for a summary on /summary, as Tade’s sentence above the command', async () => {
    const window = talking()
    await window.talk.summarise('topic:t1')
    const [words, above] = window.asked.at(-1) ?? []
    expect(words).toBe('/summary')
    expect(above).toContain('tade_thread summary, thread topic:t1')
    // The person typed a command, not words in the thread: nothing is said there for them.
    expect(window.appended.some((one) => one.type === 'said')).toBe(false)
    await expect(window.talk.summarise('nope')).rejects.toThrow('is not a thread')
  })

  it('starts a thread with an agent of its own, by the topic it made', async () => {
    const window = talking()
    const answer = await window.act({
      act: 'start',
      title: 'Fan noise',
      agent: true,
      prompt: 'why is the fan running',
    })
    const key = String(window.appended.find((one) => one.type === 'thread_started')?.detail.thread)
    expect(window.agents).toEqual([[key, { prompt: 'why is the fan running' }]])
    expect(answer).toContain(`with here/${key.slice('topic:'.length)} in it (pi, in ~)`)
    expect(answer).toContain(`tade_thread stop with thread ${key}`)
    expect(window.said).toEqual([answer])
  })

  it('keeps the thread when its agent is refused, and says why', async () => {
    const window = talking({ refuseAgent: '~/tade is inside the project tade' })
    await expect(window.act({ act: 'start', title: 'Look', agent: true })).rejects.toThrow(
      'but its agent did not start: ~/tade is inside the project tade',
    )
    expect(window.appended.some((one) => one.type === 'thread_started')).toBe(true)
    expect(window.said.at(-1)).toContain('started the thread "Look"')
  })

  it('lists the threads newest first, narrowed by place, words and what waits', async () => {
    const window = talking()
    const all = await window.list({})
    expect(all.threads.length).toBeGreaterThan(0)
    const lasts = all.threads.map((one) => Date.parse(one.last))
    expect([...lasts].sort((a, b) => b - a)).toEqual(lasts)
    const releases = await window.list({ in: '#releases' })
    expect(releases.threads.map((one) => one.thread)).toContain('topic:t1')
    // Its own and those linked into it: topic:t1 is homed there.
    expect(releases.threads.find((one) => one.thread === 'topic:t1')?.home).toBe('#releases')
    expect(releases.threads.length).toBeLessThan(all.threads.length)
    const title = releases.threads.find((one) => one.thread === 'topic:t1')?.title ?? ''
    const word = title.split(/\s+/)[0] ?? ''
    expect(
      (await window.list({ q: word.toUpperCase() })).threads.map((one) => one.thread),
    ).toContain('topic:t1')
    expect((await window.list({ q: 'zzzz-no-such-words' })).threads).toEqual([])
    expect((await window.list({ kind: 'waiting' })).threads).toEqual([])
    await expect(window.list({ in: 'nowhere' })).rejects.toThrow('no channel here')
  })
})

describe('files said in a thread', () => {
  const log = { id: 'a'.repeat(24), name: 'build.log', picture: false, path: '/k/build.log' }

  it('begin one with no words, called by the first of them', async () => {
    const window = talking()
    const asked = await window.talk.start({
      channel: 'channel:general',
      text: '',
      files: [log],
      by: 'you',
    })
    await asked.answered
    const started = window.appended.find((one) => one.type === 'thread_started')
    expect(started?.detail).toMatchObject({
      title: 'build.log',
      files: [{ id: log.id, name: 'build.log', picture: false }],
    })
    await expect(
      window.talk.start({ channel: 'channel:general', text: ' ', by: 'you' }),
    ).rejects.toThrow('Say something')
  })

  it('reach an agent as where each is kept, called a picture only where all of them are', () => {
    expect(withPaths('look', ['/k/a.png'])).toBe('look\n\n(A picture went with this: /k/a.png)')
    expect(withPaths('look', ['/k/a.png', '/k/b.log'])).toBe(
      'look\n\n(2 files went with this: /k/a.png, /k/b.log)',
    )
    expect(withPaths('', ['/k/b.log'])).toBe('(A file went with this: /k/b.log)')
    expect(withPaths('look', [])).toBe('look')
  })
})
