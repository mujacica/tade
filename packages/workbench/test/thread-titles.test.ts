import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ConfigSchema, type EventInput, placesFrom, type TadeEvent } from '@tade/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import {
  type DraftModel,
  firstWords,
  SUMMARY_LEAST,
  summaryOf,
  type ThreadDrafter,
  type ThreadDrafters,
  ThreadTitles,
  TITLE_FALLBACK,
  TITLE_MOST,
  TITLE_TOKENS,
  titleOf,
} from '../src/thread-titles.ts'
import { readThreadWords, replyInThread, ThreadWords, threadFile } from '../src/thread-words.ts'

// Tade naming and summarising threads (design §3.3, §9.1; D5, D7, D9): the small route answers
// first, then Haiku, then the first words stay — each on a real journal, with drafters that answer
// from a table, so what a model said is the only thing made up.

/** The machine of the design: small on Mistral through OpenRouter, medium on Claude Code. */
const config = (threads: Record<string, unknown> = {}) =>
  ConfigSchema.parse({
    workers: {
      routes: { default: { harness: 'durable', thinking: 'high' } },
      sizes: {
        small: 'openrouter/mistralai/mistral-5-flash',
        medium: { model: 'claude-code/claude-opus-5-5' },
      },
    },
    threads,
  })

/** What each model answers: words, a refusal (thrown), or why it cannot be reached here (a string). */
type Scripted = Record<string, string | Error | { unreachable: string } | { never: true }>

function scripted(answers: Scripted) {
  const asked: { model: string; system: string; prompt: string; maxTokens: number }[] = []
  const drafters: ThreadDrafters = async (model: DraftModel) => {
    const name = `${model.provider ? `${model.provider}/` : ''}${model.id}`
    const said = answers[name]
    if (said === undefined) return `nothing reaches ${name} here`
    if (typeof said === 'object' && 'unreachable' in said) return said.unreachable
    const drafter: ThreadDrafter = {
      async draft(request) {
        asked.push({
          model: name,
          system: request.system,
          prompt: request.prompt,
          maxTokens: request.maxTokens,
        })
        if (said instanceof Error) throw said
        if (typeof said === 'object' && 'never' in said) {
          // A model that does not answer: only the deadline ends it.
          return new Promise((_, reject) => {
            if (request.signal.aborted) reject(request.signal.reason)
            request.signal.addEventListener('abort', () => reject(request.signal.reason))
          })
        }
        return { text: said, model: name, usd: null, inputTokens: 40, outputTokens: 9 }
      },
    }
    return drafter
  }
  return { drafters, asked }
}

/** Every journal a test opened, each closed after it: one left to the collector throws there. */
const logs: EventLog[] = []
afterEach(async () => {
  await Promise.all(logs.splice(0).map((one) => one.close().catch(() => {})))
})

async function opened(answers: Scripted, threads: Record<string, unknown> = {}, draftMs = 200) {
  const home = tmp('tade-thread-titles-')
  const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  logs.push(journal)
  const { drafters, asked } = scripted(answers)
  const titles = new ThreadTitles(
    {
      home,
      log: journal,
      config: () => config(threads),
      events: (filter) => journal.read(filter),
      eventPages: (filter, size) => journal.pages(filter, size),
    },
    drafters,
    { draftMs },
  )
  const append = (input: EventInput) => journal.append(input)
  return { home, log: journal, titles, asked, append }
}

const SMALL = 'openrouter/mistralai/mistral-5-flash'
const HAIKU = `${TITLE_FALLBACK.provider}/${TITLE_FALLBACK.id}`

const startedWith = (said: string, more: Record<string, unknown> = {}) => ({
  type: 'thread_started' as const,
  task: null,
  detail: {
    thread: 'topic:fan',
    home: 'channel:general',
    title: firstWords(said),
    said,
    by: 'you',
    ...more,
  },
})

const renames = async (journal: EventLog) =>
  (await journal.read({ types: ['thread_renamed'] })).map((one) => one.detail)

describe('naming a thread (design §3.3, D5)', () => {
  it('asks the small route first, and writes its title as Tade’s', async () => {
    const t = await opened({ [SMALL]: 'Laptop fan suddenly running loudly.', [HAIKU]: 'unused' })
    await t.append(startedWith('why is my laptop’s fan going so loud since this morning?'))
    expect(await t.titles.name('topic:fan')).toBe('Laptop fan suddenly running loudly')
    // Asked once, of the small route alone, with room to reason before it answers.
    expect(t.asked.map((one) => one.model)).toEqual([SMALL])
    expect(t.asked[0]?.maxTokens).toBe(TITLE_TOKENS)
    expect(t.asked[0]?.prompt).toBe('why is my laptop’s fan going so loud since this morning?')
    expect(await renames(t.log)).toEqual([
      {
        thread: 'topic:fan',
        title: 'Laptop fan suddenly running loudly',
        by: 'tade',
        auto: true,
        drafted: SMALL,
      },
    ])
    // The fold reads it as Tade's title, which a person's rename would still replace.
    const told = placesFrom(await t.log.read()).threads.get('topic:fan')
    expect(told).toMatchObject({ title: 'Laptop fan suddenly running loudly', titled: 'tade' })
    // What it cost is a usage line every spend fold reads.
    expect((await t.log.read({ types: ['usage'] })).map((one) => one.detail)).toMatchObject([
      { by: 'threads', model: SMALL, input: 40, output: 9, tokens: 49 },
    ])
    // And it is never asked again, in this window or the next.
    expect(await t.titles.name('topic:fan')).toBeNull()
    expect(t.asked).toHaveLength(1)
  })

  it('falls back to Haiku where the small route refuses, cannot be reached or does not answer', async () => {
    for (const small of [
      new Error('the model refused the draft (400): reasoning is mandatory'),
      { unreachable: 'no OpenRouter key here' },
      { never: true as const },
    ]) {
      const t = await opened({ [SMALL]: small, [HAIKU]: '"Laptop fan running loud"' })
      await t.append(startedWith('why is my laptop’s fan going so loud?'))
      // A model that never answers is given up on at its deadline, here made short.
      const named = await t.titles.name('topic:fan')
      expect(named).toBe('Laptop fan running loud')
      expect((await renames(t.log)).at(-1)).toMatchObject({ drafted: HAIKU, auto: true })
      expect(await t.log.read({ types: ['warning'] })).toEqual([])
    }
  })

  it('keeps the first words where neither answers, and says why rather than nothing', async () => {
    const t = await opened({ [SMALL]: new Error('the model could not be reached: ENOTFOUND') })
    await t.append(startedWith('why is my laptop’s fan going so loud since this morning?'))
    expect(await t.titles.name('topic:fan')).toBeNull()
    expect(await renames(t.log)).toEqual([])
    const [warning] = await t.log.read({ types: ['warning'] })
    expect(warning?.detail.message).toBe(
      `topic:fan was not named by a model, so it keeps its first words: ${SMALL}: the model could not be reached: ENOTFOUND; ${HAIKU}: nothing reaches ${HAIKU} here`,
    )
    // Nothing is said in the thread.
    expect(await readThreadWords(t.home, 'topic:fan')).toEqual([])
  })

  it('lets a warning whose append fails throw, rather than dropping the failure', async () => {
    const t = await opened({ [SMALL]: new Error('the model could not be reached') })
    await t.append(startedWith('why is my laptop’s fan going so loud?'))
    vi.spyOn(t.log, 'append').mockRejectedValue(new Error('the journal is full'))
    await expect(t.titles.name('topic:fan')).rejects.toThrow('the journal is full')
  })

  it('never replaces a title somebody chose, and asks nothing where titles are off', async () => {
    const t = await opened({ [SMALL]: 'Fan noise' })
    // The orchestrator named the topic it started.
    await t.append(startedWith('why is the fan going?', { title: 'Fan', by: 'orchestrator' }))
    expect(await t.titles.name('topic:fan')).toBeNull()
    // The person renamed it.
    await t.append({
      type: 'thread_started',
      task: null,
      detail: {
        thread: 'topic:disk',
        home: 'channel:general',
        title: 'disk',
        said: 'disk',
        by: 'you',
      },
    })
    await t.append({
      type: 'thread_renamed',
      task: null,
      detail: { thread: 'topic:disk', title: 'Downloads', by: 'you' },
    })
    expect(await t.titles.name('topic:disk')).toBeNull()
    expect(t.asked).toEqual([])

    const off = await opened({ [SMALL]: 'Fan noise' }, { titles: 'off' })
    await off.append(startedWith('why is the fan going?'))
    expect(await off.titles.name('topic:fan')).toBeNull()
    expect(off.asked).toEqual([])
  })

  it('replaces the first words a thread was renamed to as Tade’s, and names from the first said line', async () => {
    const t = await opened({ [SMALL]: 'Fan noise' })
    await t.append(startedWith('', { title: 'New thread' }))
    await t.append({
      type: 'said',
      task: null,
      detail: { thread: 'topic:fan', text: 'why is my laptop’s fan going?' },
    })
    await t.append({
      type: 'thread_renamed',
      task: null,
      detail: {
        thread: 'topic:fan',
        title: 'why is my laptop’s fan going?',
        by: 'tade',
        auto: true,
      },
    })
    expect(await t.titles.name('topic:fan')).toBe('Fan noise')
    expect(t.asked[0]?.prompt).toBe('why is my laptop’s fan going?')
  })

  it('names a topic as it begins, once its first words are heard', async () => {
    const t = await opened({ [SMALL]: 'Fan noise' })
    t.titles.start()
    try {
      await t.append(startedWith('why is my laptop’s fan going?'))
      await t.append({
        type: 'said',
        task: null,
        detail: { thread: 'topic:fan', text: 'and now?' },
      })
      await expect.poll(() => renames(t.log)).toHaveLength(1)
      await t.titles.settled()
      expect(await renames(t.log)).toHaveLength(1)
    } finally {
      t.titles.stop()
    }
  })

  it('reads a model’s answer as a title: one line, no quotes or full stop, cut at a word', () => {
    expect(titleOf('Title: "Laptop fan noise."\n\nThis title…')).toBe('Laptop fan noise')
    expect(titleOf('**Fan noise**')).toBe('Fan noise')
    expect(titleOf('   \n')).toBe('')
    const long = titleOf('A very long title that goes on well past forty characters here')
    expect(long.length).toBeLessThanOrEqual(TITLE_MOST)
    expect(long).toBe('A very long title that goes on well…')
    expect(firstWords('why   is\nthe fan going')).toBe('why is the fan going')
  })
})

describe('retitling the chats from before threads, once (D7)', () => {
  /** A chat as the journal remembers one: its launch line carrying what it was opened with. */
  const chat = (n: number, opening: string): EventInput[] => [
    {
      type: 'run_started',
      task: `chats/${n}`,
      detail: { adapter: 'durable', cwd: '/Users/me' },
    },
    {
      type: 'lane_opened',
      task: `chats/${n}`,
      lane: `chats/${n}/agent`,
      detail: { cwd: '/Users/me', args: ['pi', '--append-system-prompt', 'x', opening] },
    },
  ]

  it('names each chat with a first line, three at a time, and never again', async () => {
    const titles = ['Fan noise', 'Disk space', 'Refund flow', 'Release notes']
    let i = 0
    const t = await opened({})
    const asked: string[] = []
    const many = new ThreadTitles(
      {
        home: t.home,
        log: t.log,
        config: () => config(),
        events: (filter) => t.log.read(filter),
        eventPages: (filter, size) => t.log.pages(filter, size),
      },
      async () => ({
        async draft(request) {
          asked.push(request.prompt)
          return {
            text: titles[i++] ?? 'Other',
            model: SMALL,
            usd: null,
            inputTokens: 1,
            outputTokens: 1,
          }
        },
      }),
    )
    for (const [n, opening] of [
      [1, 'why is my fan loud?'],
      [2, 'how full is the disk'],
      [3, 'research the refund flow and write up what double-charges'],
      [4, 'draft the release notes for 0.6'],
    ] as const)
      for (const one of chat(n, opening)) await t.append(one)
    // One that says nothing about itself is left as its number.
    for (const one of chat(5, '')) await t.append(one)
    expect(await many.retitleOldChats()).toBe(4)
    expect(asked.sort()).toEqual(
      [
        'draft the release notes for 0.6',
        'how full is the disk',
        'research the refund flow and write up what double-charges',
        'why is my fan loud?',
      ].sort(),
    )
    const renamed = await renames(t.log)
    expect(renamed.map((one) => one.thread).sort()).toEqual([
      'task:chats/1',
      'task:chats/2',
      'task:chats/3',
      'task:chats/4',
    ])
    expect(renamed.every((one) => one.auto === true && one.drafted === SMALL)).toBe(true)
    // Once: the next window finds them named, and asks nothing.
    expect(await many.retitleOldChats()).toBe(0)
    expect(asked).toHaveLength(4)
  })

  it('stops at the first batch nothing answered, saying each, and tries again next time', async () => {
    const t = await opened({ [SMALL]: new Error('down') })
    for (const [n, opening] of [
      [1, 'one'],
      [2, 'two'],
      [3, 'three'],
      [4, 'four'],
    ] as const)
      for (const one of chat(n, opening)) await t.append(one)
    expect(await t.titles.retitleOldChats()).toBe(0)
    expect(await t.log.read({ types: ['warning'] })).toHaveLength(3)
    expect(await renames(t.log)).toEqual([])
  })
})

describe('summarising a thread beside its words (D9)', () => {
  async function talked(t: Awaited<ReturnType<typeof opened>>, lines: number) {
    await t.append(startedWith('why is my fan loud?', { title: 'Fan noise', by: 'orchestrator' }))
    for (let n = 1; n < lines; n++) {
      if (n % 2 === 1)
        await replyInThread(t.home, t.append, 'topic:fan', `reply ${n}`, {
          author: 'agent',
          surface: 'tade',
        })
      else
        await new ThreadWords(t.home, t.append).say('topic:fan', `and ${n}?`, {
          key: `k${n}`,
          surface: 'tade',
        })
    }
  }

  it('summarises a thread of four messages or more, beside its words and never twice', async () => {
    const t = await opened({
      [SMALL]: '- Spotlight was reindexing.\n- Excluded ~/Library.\n- Fixed.\n- extra',
    })
    await talked(t, SUMMARY_LEAST)
    expect(await t.titles.summarise('topic:fan')).toBe(
      'Spotlight was reindexing.\nExcluded ~/Library.\nFixed.',
    )
    const [line] = await t.log.read({ types: ['thread_summary'] })
    expect(line?.detail).toMatchObject({ thread: 'topic:fan', author: 'tade' })
    expect(line?.detail).not.toHaveProperty('text')
    const words = await readThreadWords(t.home, 'topic:fan')
    expect(words.at(-1)?.text).toBe('Spotlight was reindexing.\nExcluded ~/Library.\nFixed.')
    // Every word before it is kept.
    expect(words.slice(0, -1).map((one) => one.text)).toEqual(['reply 1', 'and 2?', 'reply 3'])
    // Asked of what was said, as material.
    expect(t.asked[0]?.prompt).toBe('agent: reply 1\nperson: and 2?\nagent: reply 3')
    // Nothing new said since: not asked again.
    expect(await t.titles.summarise('topic:fan')).toBeNull()
    expect(t.asked).toHaveLength(1)
  })

  it('leaves a short thread alone', async () => {
    const t = await opened({ [SMALL]: 'summary' })
    await talked(t, SUMMARY_LEAST - 1)
    expect(await t.titles.summarise('topic:fan')).toBeNull()
    expect(t.asked).toEqual([])
  })

  it('summarises a thread when its agent stops', async () => {
    const t = await opened({ [SMALL]: 'It was Spotlight.' })
    await talked(t, SUMMARY_LEAST)
    t.titles.start()
    try {
      await t.append({ type: 'run_exited', task: 'here/fan', detail: { code: 0 } })
      await expect
        .poll(async () => (await t.log.read({ types: ['thread_summary'] })).length)
        .toBe(1)
    } finally {
      t.titles.stop()
    }
  })

  it('reads a model’s answer as at most three plain lines', () => {
    expect(summaryOf('* one\n\n- two\n• three\nfour')).toBe('one\ntwo\nthree')
  })
})

describe('summarising the threads gone quiet', () => {
  it('summarises a topic quiet for a day, and leaves one still talking', async () => {
    const home = tmp('tade-thread-quiet-')
    const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    logs.push(journal)
    const { drafters, asked } = scripted({ [SMALL]: 'Quiet one.' })
    const lines: TadeEvent[] = []
    let seq = 0
    const at = (iso: string, type: string, detail: Record<string, unknown>) =>
      lines.push({
        seq: ++seq,
        ts: iso,
        type,
        urgency: 'routine',
        task: null,
        lane: null,
        run: null,
        detail,
      } as TadeEvent)
    for (const [thread, day] of [
      ['topic:old', '2026-12-26'],
      ['topic:new', '2026-12-29'],
    ] as const) {
      at(`${day}T09:00:00.000Z`, 'thread_started', {
        thread,
        home: 'channel:general',
        title: thread,
        said: 'begin',
        by: 'orchestrator',
      })
      // Its words as its file keeps them, dated when they were said rather than now.
      const words: string[] = []
      for (let n = 1; n <= 4; n++) {
        const ts = `${day}T09:0${n}:00.000Z`
        at(ts, 'said', { thread, text: `line ${n}`, n })
        words.push(JSON.stringify({ n, at: ts, author: 'you', surface: 'tade', text: `line ${n}` }))
      }
      mkdirSync(dirname(threadFile(home, thread)), { recursive: true })
      writeFileSync(threadFile(home, thread), `${words.join('\n')}\n`)
    }
    const titles = new ThreadTitles(
      {
        home,
        log: journal,
        config: () => config(),
        events: async (filter) => {
          const want = new Set(filter.types ?? [])
          return [...lines, ...(await journal.read(filter))].filter((one) => want.has(one.type))
        },
        eventPages: (filter, size) => journal.pages(filter, size),
      },
      drafters,
      { now: () => Date.parse('2026-12-29T12:00:00.000Z') },
    )
    expect(await titles.summariseQuiet()).toBe(1)
    expect(asked).toHaveLength(1)
    const [summary] = await journal.read({ types: ['thread_summary'] })
    expect(summary?.detail.thread).toBe('topic:old')
  })
})
