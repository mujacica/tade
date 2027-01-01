import type { EventInput, TadeEvent } from '@tade/core'
import { placesFrom, threadsFrom } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { asMaker } from '../src/acting-as.ts'
import { madeFor, ThreadAsks } from '../src/thread-asks.ts'
import { readThreadWords } from '../src/thread-words.ts'

// What an agent was asked in a thread is answered there (F3): by its tool, else by what it ends
// that turn on, and said where it could do neither — never by a turn that had not read it.

function asking(before: EventInput[] = []) {
  const home = tmp('tade-thread-asks-')
  const lines: TadeEvent[] = []
  const append = async (input: EventInput): Promise<TadeEvent> => {
    const event = {
      seq: lines.length + 1,
      ts: new Date(Date.parse('2026-12-30T09:00:00Z') + lines.length * 1_000).toISOString(),
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      ...input,
    } as TadeEvent
    lines.push(event)
    return event
  }
  const troubled: string[] = []
  const asks = new ThreadAsks({
    home,
    append,
    whose: () => ({}),
    trouble: (_task, why) => troubled.push(why),
  })
  const start = (async () => {
    for (const one of before) await append(one)
  })()
  const words = async (thread: string) =>
    (await readThreadWords(home, thread)).map((one) => [one.author, one.text])
  const backs = () => lines.filter((one) => one.type === 'said_back').map((one) => one.detail)
  const troubles = () =>
    lines.filter((one) => one.type === 'thread_trouble').map((one) => one.detail)
  return { asks, words, backs, troubles, troubled, lines, start }
}

const CI = 'tade/ci-cache'

describe('an agent asked in a thread', () => {
  it('answers there with its tool, once, and its turn’s last words are then its own', async () => {
    const { asks, words, backs } = asking()
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'how far?' })
    asks.read(CI, 'how far?')
    await asks.reply({ task: CI, input: { text: 'Half way.' } })
    asks.ended(CI, 'Tests pass; pushing.')
    await new Promise((resolve) => setImmediate(resolve))
    expect(await words('topic:t1')).toEqual([['agent', 'Half way.']])
    expect(backs()).toEqual([expect.objectContaining({ from: CI, answers: 7, thread: 'topic:t1' })])
    await expect(asks.reply({ task: CI, input: { text: 'again' } })).rejects.toThrow(
      'nothing asked',
    )
  })

  it('answers with its last words where it ends the turn without the tool', async () => {
    const { asks, words, backs } = asking()
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'how far?' })
    asks.asked(CI, { thread: 'topic:t2', seq: 9, words: 'and the docs?' })
    asks.began(CI)
    asks.ended(CI, 'Half way, docs after.')
    await vi.waitFor(() => expect(backs()).toHaveLength(2))
    expect(await words('topic:t1')).toEqual([['agent', 'Half way, docs after.']])
    expect(await words('topic:t2')).toEqual([['agent', 'Half way, docs after.']])
  })

  it('is not answered by a turn that ended before it read the question', async () => {
    const { asks, backs } = asking()
    asks.began(CI)
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'how far?' })
    asks.ended(CI, 'All 40 tests pass.')
    await new Promise((resolve) => setImmediate(resolve))
    expect(backs()).toEqual([])
    asks.began(CI)
    asks.ended(CI, 'Half way.')
    await vi.waitFor(() => expect(backs()).toHaveLength(1))
  })

  it('says which question where several wait, and refuses to guess', async () => {
    const { asks, words } = asking()
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'a' })
    asks.asked(CI, { thread: 'topic:t2', seq: 9, words: 'b' })
    await expect(asks.reply({ task: CI, input: { text: 'x' } })).rejects.toThrow('7, 9 wait')
    await asks.reply({ task: CI, input: { text: 'x', question: 9 } })
    expect(await words('topic:t2')).toEqual([['agent', 'x']])
    expect(asks.waiting(CI).map((one) => one.seq)).toEqual([7])
  })

  it('says in the thread where it ended saying nothing, or stopped first', async () => {
    const { asks, troubles } = asking()
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'a' })
    asks.began(CI)
    asks.ended(CI, null)
    asks.asked(CI, { thread: 'topic:t1', seq: 8, words: 'b' })
    asks.gone(CI)
    expect(troubles()).toEqual([
      expect.objectContaining({
        answers: 7,
        from: CI,
        says: 'ci-cache ended its turn without answering.',
      }),
      expect.objectContaining({
        answers: 8,
        from: CI,
        says: 'ci-cache stopped before it answered.',
      }),
    ])
  })

  it('is waited for again after Tade is opened again', async () => {
    const { asks, backs, lines, start } = asking([
      {
        type: 'thread_started',
        detail: {
          thread: 'topic:t1',
          home: 'channel:general',
          title: 'x',
          said: '@ci-cache how far?',
          to: [CI],
        },
      },
    ])
    await start
    await asks.recall(async () => lines)
    expect(asks.waiting(CI)).toEqual([expect.objectContaining({ thread: 'topic:t1', seq: 1 })])
    asks.ended(CI, 'Half way.')
    await vi.waitFor(() => expect(backs()).toHaveLength(1))
    const fold = threadsFrom(lines, { places: placesFrom(lines), now: 0 })
    expect(fold.byKey.get('topic:t1')).toMatchObject({ asks: [], answered: [CI], replies: 1 })
  })
})

describe('a thread’s own agent', () => {
  it('speaks in its thread at the end of every turn, asked or not, answering all it was asked', async () => {
    const { asks, backs } = asking()
    asks.ended('here/k7f2', 'Woken: the build is green.')
    await vi.waitFor(() => expect(backs()).toHaveLength(1))
    expect(backs()[0]).toMatchObject({ thread: 'topic:k7f2', author: 'agent', from: 'here/k7f2' })
    expect(backs()[0]).not.toHaveProperty('answers')
    asks.asked('here/k7f2', { thread: 'topic:k7f2', seq: 3, words: 'a' })
    asks.asked('here/k7f2', { thread: 'topic:k7f2', seq: 4, words: 'b' })
    asks.began('here/k7f2')
    asks.ended('here/k7f2', 'Both.')
    await vi.waitFor(() => expect(backs()).toHaveLength(2))
    expect(backs()[1]).toMatchObject({ answers: 3, also: [4] })
  })
})

describe('work made while a thread’s question is being answered', () => {
  const hearing = () => ({ thread: 'topic:t1', place: 'channel:general', answers: 7 })
  const nobody = { answering: () => null }

  it('is the thread’s whichever tool the orchestrator made it with', () => {
    const mine = { ...hearing(), by: 'orchestrator' }
    expect(madeFor('orchestrator', hearing, nobody)).toEqual(mine)
    const made = () => madeFor('extension:deps', hearing, nobody)
    expect(asMaker({ orchestrator: true }, made)).toEqual(mine)
  })

  it('is no thread’s where a person, a schedule or Tade itself makes it meanwhile', () => {
    expect(madeFor('you', hearing, nobody)).toBeNull()
    expect(madeFor('extension:deps', hearing, nobody)).toBeNull()
    expect(madeFor('orchestrator', () => null, nobody)).toBeNull()
  })

  it('is the thread an agent was asked in once it has read the question, or its own topic', () => {
    const { asks } = asking()
    const made = (task: string) =>
      asMaker({ agent: task }, () => madeFor('extension:deps', hearing, asks))
    asks.asked(CI, { thread: 'topic:t1', seq: 7, words: 'how far?' })
    expect(made(CI)).toBeNull()
    asks.read(CI, 'how far?')
    expect(made(CI)).toEqual({ thread: 'topic:t1', answers: 7, by: 'agent' })
    expect(made('here/t9')).toEqual({ thread: 'topic:t9', by: 'agent' })
  })
})
