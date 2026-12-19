import { describe, expect, it, vi } from 'vitest'
import { feedOf, PAGE, POLL_MS, workPath } from '../src/assets/next/agent-feed.js'
import { farSaid, kindSaid, searchOf } from '../src/assets/next/agent-find.js'
import { thoughtNow } from '../src/assets/next/agent-head.js'
import { heldOf, PASSES, WHY } from '../src/assets/next/agent-held.js'
import {
  agentItems,
  cannotSaid,
  eventsOf,
  helperSaid,
  textSaid,
  todoSaid,
} from '../src/assets/next/agent-items.js'
import { holds, restSaid } from '../src/assets/next/agent-row.js'
import { WORK_WHYS } from '../src/work.ts'

// An agent's work on the Desk, without a page: the events held, the items made
// of them, how they are asked for and how something in them is found.

const text = (words: string, more = 0) => ({ words, more, text: 0 })
const at = '2026-11-28T10:00:00.000Z'
const base = (n: number) => ({ n, at, taken: 0 })
const sent = (n: number, words: string, images: string[] = []) => ({
  ...base(n),
  kind: 'sent',
  text: text(words),
  images,
})
const reply = (n: number, words: string, message: string | null = null, part: unknown = null) => ({
  ...base(n),
  kind: 'reply',
  message,
  text: text(words),
  part,
})
const call = (n: number, id: string | null, tool = 'Read') => ({
  ...base(n),
  kind: 'call',
  call: id,
  tool,
  brief: `"a file"`,
  input: text('{}'),
})
const result = (n: number, id: string, ok: boolean | null, words = 'done') => ({
  ...base(n),
  kind: 'result',
  call: id,
  ok,
  text: text(words),
})
const turn = (n: number, state: string, words = '') => ({
  ...base(n),
  kind: 'turn',
  state,
  text: text(words),
})
const kinds = (made: { items: { kind: string }[] }) => made.items.map((one) => one.kind)

/** A page as the machine answers it. */
const page = (events: unknown[], over: object = {}) => ({
  v: 1,
  harness: 'claude',
  can: {},
  record: 'R',
  reset: false,
  events,
  earlier: null,
  next: (events.at(-1) as { n: number } | undefined)?.n ?? -1,
  more: false,
  threads: [],
  why: null,
  ...over,
})

describe('the events held', () => {
  it('keeps each once and in order, whichever way it came', () => {
    const held = heldOf()
    held.start(page([reply(5, 'e'), reply(6, 'f')], { earlier: 5 }))
    expect(held.after(page([reply(6, 'f'), reply(7, 'g')]))).toBe(true)
    expect(held.before(page([reply(3, 'c'), reply(4, 'd'), reply(5, 'e')], { earlier: 3 }))).toBe(
      true,
    )
    expect(held.after(page([reply(9, 'i'), reply(8, 'h')]))).toBe(true)
    expect(held.all().map((one) => one.n)).toEqual([3, 4, 5, 6, 7, 8, 9])
    expect([held.earlier(), held.next(), held.has(4), held.has(1)]).toEqual([3, 8, true, false])
    // A run of steps is not joined over where a page read back ended.
    expect([...held.breaks()]).toEqual([5])
  })

  it('takes nothing of another record', () => {
    const held = heldOf()
    held.start(page([reply(1, 'a')]))
    expect(held.after(page([reply(2, 'b')], { record: 'S' }))).toBe(false)
    expect(held.before(page([reply(0, 'b')], { record: 'S' }))).toBe(false)
    expect(held.after(page([], { reset: true }))).toBe(false)
    expect(held.all()).toHaveLength(1)
    // One that was not there yet is the record it turns out to be.
    held.start(page([], { record: '' }))
    expect(held.after(page([reply(0, 'a')]))).toBe(true)
    expect(held.record()).toBe('R')
    held.clear()
    expect([held.all(), held.record(), held.next()]).toEqual([[], null, -1])
  })

  it('lets go of the oldest, which are read back again when wanted', () => {
    const held = heldOf()
    held.start(page(Array.from({ length: 30 }, (_, n) => reply(n, 'x'))))
    held.trim(30)
    expect(held.all()).toHaveLength(30)
    held.trim(20)
    expect(held.all().map((one) => one.n)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29])
    expect(held.earlier()).toBe(20)
    expect(held.before(page([reply(19, 'x')], { earlier: 19 }))).toBe(true)
  })

  it('has a sentence for every reason there can be nothing', () => {
    for (const why of Object.keys(WORK_WHYS)) expect(WHY[why], why).toBeTypeOf('string')
    for (const why of PASSES) expect(WHY[why], why).toBeTypeOf('string')
  })
})

describe('the items of an agent’s work', () => {
  it('folds its steps, one run under another, each with what came of it', () => {
    const made = agentItems([
      sent(0, 'do it', ['one.png']),
      reply(1, 'I look.'),
      call(2, 'a'),
      result(3, 'a', true),
      call(4, 'b'),
      result(5, 'b', false, 'no such file'),
      call(6, null),
      reply(7, 'Done.'),
    ])
    expect(kinds(made)).toEqual(['you', 'reply', 'calls', 'reply'])
    const run = made.items[2]
    expect(run.calls.map((one: { outcome: string }) => one.outcome)).toEqual([
      'ok',
      'failed',
      'none',
    ])
    expect(run.calls[1].result).toMatchObject({ words: 'no such file', n: 5 })
    expect(made.items[0].images).toEqual(['one.png'])
    expect([holds(run, 5), holds(run, 7), holds(made.items[3], 7)]).toEqual([true, false, true])
  })

  it('never says a step went well where nobody said so, or is going where nothing is', () => {
    const events = [call(0, 'a'), result(1, 'a', null), call(2, 'b')]
    const outcomes = (working: boolean) =>
      agentItems(events, { working }).items[0].calls.map((one: { outcome: string }) => one.outcome)
    expect(outcomes(true)).toEqual(['unknown', 'running'])
    expect(outcomes(false)).toEqual(['unknown', 'none'])
    // A turn that ended, or words after it, leaves nothing going.
    const after = agentItems([call(0, 'a'), turn(1, 'done'), reply(2, 'x')], { working: true })
    expect(after.items[0].calls[0].outcome).toBe('none')
  })

  it('keeps a result whose step is further back than what is here', () => {
    const made = agentItems([result(9, 'z', true, 'found')])
    expect(made.items[0].calls[0]).toMatchObject({ tool: null, outcome: 'ok' })
  })

  it('a run keeps its name as it grows, and is not joined over a page read back', () => {
    const steps = [call(1, 'a'), call(2, 'b'), call(3, 'c')]
    const [one] = agentItems(steps.slice(0, 1)).items
    expect(agentItems(steps).items[0].key).toBe(one.key)
    expect(agentItems(steps, { breaks: new Set([3]) }).items.map((item) => item.key)).toEqual([
      'c1',
      'c3',
    ])
  })

  it('puts the pieces of a message together, and the whole of it in their place', () => {
    const pieces = [reply(0, 'Hello', 'm', { from: 0 }), reply(1, ' there', 'm', { from: 5 })]
    expect(agentItems(pieces).items).toMatchObject([{ key: 'e0', text: { words: 'Hello there' } }])
    const whole = agentItems([...pieces, reply(2, 'Hello there.', 'm')])
    expect(whole.items).toMatchObject([{ key: 'e0', text: { words: 'Hello there.' } }])
    // A thought of the same message is its own, and is no row: its lane draws
    // its newest line under what it is doing, so it is what it thinks now.
    const thought = { ...reply(3, 'hm', 'm'), kind: 'thought' }
    expect(kinds(agentItems([...pieces, thought]))).toEqual(['reply'])
    expect(thoughtNow([...pieces, thought])).toBe('hm')
    // Once it did something after it, it is not what it thinks now.
    expect(thoughtNow([thought, call(4, 'a')])).toBe('')
  })

  it('says its opening was Tade’s only where these reach its first event', () => {
    const sent = (n: number) => ({ ...base(n), kind: 'sent', text: text('go'), images: [] })
    const from = (start: boolean) =>
      agentItems([sent(0), sent(1)], { start }).items.map((one) => one.tade)
    expect(from(true)).toEqual([true, false])
    expect(from(false)).toEqual([false, false])
  })

  it('draws a helper in the place of the step that started it, with what is known of it', () => {
    const helper = (n: number, state: string, over: object = {}) => ({
      ...base(n),
      kind: 'helper',
      thread: 'T',
      call: 'a',
      name: null,
      about: null,
      state,
      text: null,
      ...over,
    })
    const threads = [{ id: 'T', call: 'a', name: 'scout', about: null }]
    const going = agentItems([call(0, 'a', 'Task'), helper(1, 'working')], {
      working: true,
      threads,
    })
    expect(going.items).toMatchObject([{ kind: 'helper', state: 'working', thread: 'T' }])
    expect(helperSaid(going.items[0])).toBe('scout')
    const done = agentItems(
      [
        call(0, 'a', 'Task'),
        helper(1, 'working'),
        helper(2, 'done', { text: text('ok') }),
        result(3, 'a', true),
      ],
      { working: true },
    )
    expect(done.items).toMatchObject([{ kind: 'helper', state: 'done', text: { words: 'ok' } }])
    expect(helperSaid(done.items[0])).toBe('"a file"')
    // Its step answered, or its agent is not working: it is not at work, and never taken for done.
    const last = (events: unknown[], working: boolean) =>
      agentItems(events, { working }).items.at(-1).state
    expect(last([call(0, 'a'), helper(1, 'working'), result(2, 'a', null)], true)).toBe('unknown')
    expect(last([call(0, 'a'), helper(1, 'working')], false)).toBe('stopped')
    expect(last([helper(1, 'working', { call: null })], false)).toBe('unknown')
    expect(
      helperSaid(agentItems([helper(1, 'working', { call: null, about: text('x') })]).items[0]),
    ).toBe('x')
    expect(helperSaid({ call: null })).toBe('A helper')
  })

  it('folds its to-do list to what it is now', () => {
    const todo = (n: number, whole: boolean, items: unknown[]) => ({
      ...base(n),
      kind: 'todo',
      whole,
      items,
    })
    const item = (id: string | null, state: string | null, words: string | null = `do ${id}`) => ({
      id,
      state,
      text: words === null ? null : text(words),
    })
    const list = agentItems([
      todo(0, true, [item('1', 'done'), item('2', 'doing'), item('3', 'waiting')]),
      todo(1, false, [item('3', 'dropped', null), item('2', null, 'do it well')]),
    ]).todo
    expect(list.map((one) => [one.id, one.state, one.text.words])).toEqual([
      ['1', 'done', 'do 1'],
      ['2', 'doing', 'do it well'],
      ['3', 'dropped', 'do 3'],
    ])
    expect(todoSaid(list)).toBe('To do: 1 of 2 done. Now: do it well')
    expect(
      agentItems([todo(0, true, [item('1', 'done')]), todo(1, true, [item(null, null)])]).todo,
    ).toHaveLength(1)
    // Never a piece of what it is at: a long one is whole in the list.
    expect(todoSaid([{ state: 'doing', text: text('x'.repeat(200)) }])).toBe('To do: 0 of 1 done')
  })

  it('has the question it waits on, until something came after it', () => {
    const question = {
      ...base(1),
      kind: 'question',
      call: 'q',
      asks: [{ ask: text('Which?'), short: null, many: false, options: [] }],
      plan: null,
    }
    const answered = {
      ...base(2),
      kind: 'answered',
      call: 'q',
      ok: true,
      answers: [{ ask: text('Which?'), answer: text('both') }],
      text: text(''),
    }
    expect(agentItems([question], { working: true }).asked).toMatchObject({ key: 'e1' })
    expect(agentItems([question], { working: false }).asked).toBeNull()
    expect(agentItems([question, reply(2, 'x')], { working: true }).asked).toBeNull()
    // What its record ends in is told apart from what is not here to be told.
    expect(agentItems([question], { working: false }).ends).toBe('q')
    expect(agentItems([question, reply(2, 'x')], { working: true }).ends).toBe('')
    expect(agentItems([], { working: true }).ends).toBeUndefined()
    const over = agentItems([question, answered], { working: true })
    expect(over.asked).toBeNull()
    expect(over.items[0].answered.answers).toHaveLength(1)
    expect(holds(over.items[0], 2)).toBe(true)
    // One whose question is further back is drawn by itself.
    expect(kinds(agentItems([answered]))).toEqual(['answer'])
    expect(kinds(agentItems([{ ...answered, answers: [] }]))).toEqual([])
  })

  it('says what went wrong, and draws nothing for what only began', () => {
    const note = (n: number, about: string) => ({
      ...base(n),
      kind: 'note',
      about,
      text: text('x'),
    })
    const made = agentItems([
      turn(0, 'started'),
      turn(1, 'failed', 'no credit'),
      turn(2, 'stopped'),
      turn(3, 'done'),
      note(4, 'trouble'),
      note(5, 'shortened'),
      { ...base(6), kind: 'progress', call: null, text: text('halfway'), done: 1, of: 2 },
    ])
    expect(kinds(made)).toEqual(['problem', 'line', 'problem', 'line', 'line'])
    expect(made.items[0].lead).toBe('Its turn failed.')
    const going = agentItems(
      [call(0, 'a'), { ...base(1), kind: 'progress', call: 'a', text: text('x'), done: 1, of: 2 }],
      { working: true },
    )
    expect(going.items[0].calls[0].progress).toMatchObject({ done: 1, of: 2 })
  })

  it('says a day once, and what was sent from here last', () => {
    const waiting = [{ key: 'k', words: 'go', said: 'Sent' }]
    const made = agentItems(
      [
        sent(0, 'a'),
        { ...reply(1, 'b'), at: '2026-11-29T10:00:00.000Z' },
        { ...reply(2, 'c'), at: null },
      ],
      { waiting },
    )
    expect(made.items.map((one) => one.day)).toEqual([
      '2026-11-28',
      '2026-11-29',
      undefined,
      undefined,
    ])
    expect(made.items.at(-1)).toMatchObject({ key: 'wk', kind: 'waiting' })
  })

  it('draws a conversation as it is told, where its harness gives no events', () => {
    const turns = [
      { id: 's', kind: 'sent', at, text: { words: 'go' } },
      { id: 't', kind: 'tool', at, tool: 'Read', outcome: 'unknown', call: null },
      {
        id: 'u',
        kind: 'tool',
        at,
        tool: 'Read',
        outcome: 'none',
        call: { brief: 'x', input: { words: 'i' }, answer: null },
      },
      { id: 'r', kind: 'reply', at: null, text: null },
    ]
    const made = agentItems(eventsOf(turns), { working: true })
    expect(kinds(made)).toEqual(['you', 'calls', 'reply'])
    expect(made.items[1].calls.map((one: { outcome: string }) => one.outcome)).toEqual([
      'unknown',
      'none',
    ])
  })

  it('says what its harness does not tell, each once', () => {
    const can = {
      messages: null,
      calls: 'acp says no steps',
      helpers: 'acp says no steps',
      todo: 'x.',
    }
    expect(cannotSaid(can)).toEqual(['acp says no steps.', 'x.'])
    expect(cannotSaid(undefined)).toEqual([])
  })

  it('says how much of a short text is not here', () => {
    expect([textSaid(null), textSaid(text('a')), textSaid(text('a', 1_200))]).toEqual([
      '',
      'a',
      'a (and 1,200 more characters)',
    ])
    expect(restSaid({ more: 1, busy: false, failed: false })).toBe('Show more: 1 more character')
    expect(restSaid({ more: 2, busy: false, failed: true })).toMatch(/^Could not be read/)
    expect(restSaid({ more: 2, busy: true, failed: false })).toBe('Reading more…')
  })

  it('costs under 25 ms for four thousand events', () => {
    const events = Array.from({ length: 4_000 }, (_, n) =>
      n % 4 === 0 ? reply(n, 'words') : n % 2 === 0 ? result(n, `${n - 1}`, true) : call(n, `${n}`),
    )
    const took = Array.from({ length: 9 }, () => {
      const began = performance.now()
      agentItems(events, { working: true })
      return performance.now() - began
    }).sort((a, b) => a - b)
    expect(took[4]).toBeLessThan(25)
  })
})

// ── how they are asked for ─────────────────────────────────────────────────

class Source {
  static made: Source[] = []
  readonly path: string
  closed = false
  private readonly on = new Map<string, (event: { data: string }) => void>()
  constructor(path: string) {
    this.path = path
    Source.made.push(this)
  }
  addEventListener(kind: string, hear: (event: { data: string }) => void) {
    this.on.set(kind, hear)
  }
  say(kind: string, data: unknown = {}) {
    this.on.get(kind)?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }
  close() {
    this.closed = true
  }
}

type Answer = object | null
function fed(answers: (path: string) => Answer | Promise<Answer>, over: object = {}) {
  Source.made = []
  const asked: string[] = []
  const later: { does: () => void; ms: number }[] = []
  const changed = vi.fn()
  const ended = vi.fn()
  const feed = feedOf({
    ask: async (_method, path) => {
      asked.push(path)
      const body = await answers(path)
      return body === null ? { status: 0, body: null } : { status: 200, body }
    },
    path: workPath('shop/refunds'),
    thread: null,
    streams: true,
    changed,
    ended,
    source: (path: string) => new Source(path),
    later: (does: () => void, ms: number) => {
      const one = { does, ms }
      later.push(one)
      return one
    },
    unlater: (one: unknown) => {
      const place = later.indexOf(one as { does: () => void; ms: number })
      if (place >= 0) later.splice(place, 1)
    },
    ...over,
  })
  const settled = async () => {
    for (let n = 0; n < 20; n += 1) await Promise.resolve()
  }
  return {
    feed,
    asked,
    later,
    changed,
    ended,
    settled,
    stream: () => Source.made.at(-1) as Source,
    /** The next thing it waits to do. */
    async next() {
      const one = later.shift()
      one?.does()
      await settled()
      return one?.ms
    },
  }
}
const ns = (feed: ReturnType<typeof feedOf>) => feed.held.all().map((one) => one.n)

describe('following an agent', () => {
  it('asks by the agent’s own address', () => {
    expect(workPath('shop/a b')).toBe('/api/agent/shop/a%20b/work')
  })

  it('reads the newest page and carries on from its end', async () => {
    const it = fed(() =>
      page([reply(7, 'a'), reply(8, 'b')], { earlier: 7, threads: [{ id: 'T' }] }),
    )
    expect(it.feed.read()).toBe(false)
    it.feed.look(true)
    it.feed.look(true)
    await it.settled()
    expect(it.asked).toEqual([`/api/agent/shop/refunds/work?limit=${PAGE}`])
    expect(it.stream().path).toBe('/api/agent/shop/refunds/work/stream?record=R&after=8')
    expect(it.feed.meta().threads).toHaveLength(1)
    it.stream().say('work', { v: 1, record: 'R', next: 9, events: [reply(9, 'c')] })
    expect(ns(it.feed)).toEqual([7, 8, 9])
    // Nobody looks: nothing is followed, and it carries on from there.
    it.feed.look(false)
    expect(it.stream().closed).toBe(true)
    it.feed.look(true)
    expect(it.stream().path).toContain('after=9')
    expect(it.asked).toHaveLength(1)
  })

  it('starts again where the record is another one', async () => {
    let record = 'R'
    const it = fed(() => page([reply(record === 'R' ? 8 : 0, 'a')], { record }))
    it.feed.look(true)
    await it.settled()
    record = 'S'
    const was = it.stream()
    was.say('start', { record: 'R', next: 8, why: 'new' })
    expect(was.closed).toBe(false)
    was.say('work', { record: 'S', next: 0, events: [reply(0, 'b')] })
    expect(was.closed).toBe(true)
    // What is here stays until what takes its place has come.
    expect(ns(it.feed)).toEqual([8])
    await it.settled()
    expect(ns(it.feed)).toEqual([0])
    it.stream().say('start', { record: 'S', next: 0, why: 'reset' })
    await it.settled()
    expect(it.asked).toHaveLength(3)
    // What the first stream still had to say is nothing to it.
    was.say('work', { record: 'S', next: 4, events: [reply(4, 'x')] })
    expect(ns(it.feed)).toEqual([0])
  })

  it('asks again, longer each time, after a stream that ended', async () => {
    const it = fed(() => page([reply(1, 'a')]))
    it.feed.look(true)
    await it.settled()
    it.stream().say('open')
    it.stream().say('error')
    expect(it.feed.why()).toBe('silent')
    expect(await it.next()).toBe(1_000)
    it.stream().say('unread', { why: 'unread' })
    expect(it.feed.why()).toBe('unread')
    expect(await it.next()).toBe(2_000)
    it.stream().say('work', 'not a frame')
    expect(await it.next()).toBe(4_000)
    it.stream().say('open')
    expect(it.feed.why()).toBeNull()
    it.stream().say('notice')
    expect(await it.next()).toBe(1_000)
    // Each time from where it got to.
    expect(it.stream().path).toContain('after=1')
    it.stream().say('revoked')
    expect(it.ended).toHaveBeenCalled()
    expect(it.later).toEqual([])
  })

  it('says why there is nothing, and asks again now and then', async () => {
    let why: string | null = 'busy'
    const it = fed(() =>
      why === 'gone' ? null : page([], { record: '', why, can: { messages: 'x' } }),
    )
    it.feed.look(true)
    await it.settled()
    expect([it.feed.why(), it.feed.read()]).toEqual(['busy', false])
    why = 'none'
    expect(await it.next()).toBe(1_000)
    expect([it.feed.why(), it.feed.read(), it.feed.meta().can.messages]).toEqual([
      'none',
      true,
      'x',
    ])
    why = 'gone'
    expect(await it.next()).toBe(20_000)
    expect(it.feed.why()).toBe('silent')
    why = null
    it.feed.now()
    await it.settled()
    expect(it.feed.why()).toBeNull()
    it.feed.look(false)
    it.feed.now()
    expect(it.later).toEqual([])
  })

  it('asks every so often where there is no stream, and one with no events of its own yet', async () => {
    let events: unknown[] = []
    let over: object = { record: '' }
    const it = fed((path) => page(path.includes('after') ? events : [], over), {
      streams: false,
      path: workPath('shop/x'),
      thread: 'T',
    })
    it.feed.look(true)
    await it.settled()
    expect(it.asked[0]).toBe('/api/agent/shop/x/work?thread=T&limit=100')
    events = [reply(0, 'a')]
    over = { more: true }
    expect(await it.next()).toBe(POLL_MS)
    expect(it.asked[1]).toBe('/api/agent/shop/x/work?thread=T&after=-1&limit=500')
    expect(ns(it.feed)).toEqual([0])
    // There is more there already: it is asked for at once.
    events = [reply(1, 'b')]
    over = {}
    expect(await it.next()).toBe(0)
    over = { why: 'down' }
    expect(await it.next()).toBe(POLL_MS)
    expect(it.feed.why()).toBe('down')
    over = { record: 'S' }
    await it.next()
    expect(it.asked.at(-1)).toContain('limit=100')
    expect(Source.made).toEqual([])
  })

  it('reads back a page at a time, and says where it could not', async () => {
    let bad = true
    const it = fed((path) => {
      if (!path.includes('before')) return page([reply(8, 'b')], { earlier: 8 })
      return bad ? page([], { why: 'busy' }) : page([reply(7, 'a')], { earlier: null })
    })
    it.feed.look(true)
    await it.settled()
    expect(await it.feed.back()).toBe(false)
    bad = false
    const both = await Promise.all([it.feed.back(), it.feed.back()])
    expect(both).toEqual([true, true])
    expect(it.asked.filter((path) => path.includes('before=8'))).toHaveLength(2)
    expect(ns(it.feed)).toEqual([7, 8])
    expect(await it.feed.back()).toBe(true)
    expect(it.asked).toHaveLength(3)
  })

  it('goes to a place further back, reads on from it, and follows again at the end', async () => {
    const it = fed((path) => {
      if (path.includes('before=4')) return page([reply(2, 'x'), reply(3, 'x')], { earlier: 2 })
      if (path.includes('after=3')) return page([reply(4, 'x')], { more: true })
      if (path.includes('after=4')) return page([reply(5, 'x')])
      return page([reply(90, 'new')], { earlier: 90 })
    })
    it.feed.look(true)
    await it.settled()
    expect(await it.feed.go(90)).toBe(true)
    expect(await it.feed.go(3)).toBe(true)
    // Back at once: the newest page takes its place.
    it.feed.newest()
    await it.settled()
    expect(ns(it.feed)).toEqual([90])
    expect(await it.feed.go(3)).toBe(true)
    expect(ns(it.feed)).toEqual([2, 3, 4])
    expect([it.feed.held.more(), Source.made.at(-1)?.closed]).toEqual([true, true])
    expect(await it.feed.forth()).toBe(true)
    expect([ns(it.feed), it.feed.held.more()]).toEqual([[2, 3, 4, 5], false])
    expect(it.stream().path).toContain('after=5')
    // It is at the end already, so there is nothing newer to go to.
    const asked = it.asked.length
    it.feed.newest()
    expect(it.asked).toHaveLength(asked)
  })

  it('says a place that could not be read, and keeps what is here', async () => {
    const it = fed((path) =>
      path.endsWith('work?limit=100') ? page([reply(9, 'x')]) : page([], { why: 'unread' }),
    )
    it.feed.look(true)
    await it.settled()
    expect(await it.feed.go(3)).toBe(false)
    expect(ns(it.feed)).toEqual([9])
    expect(await it.feed.forth()).toBe(false)
  })

  it('brings the rest of a long text in pieces', async () => {
    const answers: Answer[] = [
      { why: null, words: 'cd', more: 2, from: 2 },
      null,
      { why: null, words: 'ef', more: 0, from: 4 },
    ]
    const it = fed((path) =>
      path.includes('/at/') ? (answers.shift() ?? null) : page([reply(3, 'x')]),
    )
    it.feed.look(true)
    await it.settled()
    const long = { words: 'ab', more: 4, text: 1, n: 3 }
    expect(it.feed.whole(long)).toMatchObject({ words: 'ab', more: 4 })
    const going = it.feed.rest(long)
    expect(it.feed.whole(long).busy).toBe(true)
    await Promise.all([going, it.feed.rest(long)])
    expect(it.asked.at(-1)).toBe('/api/agent/shop/refunds/work/at/3?record=R&text=1&from=2')
    expect(it.feed.whole(long)).toMatchObject({ words: 'abcd', more: 2, busy: false })
    await it.feed.rest(long)
    expect(it.feed.whole(long)).toMatchObject({ words: 'abcd', more: 2, failed: true })
    await it.feed.rest(long)
    expect(it.feed.whole(long)).toMatchObject({ words: 'abcdef', more: 0, failed: false })
    await it.feed.rest(long)
    expect(it.asked).toHaveLength(4)
  })
})

describe('looking through it', () => {
  const hit = (n: number) => ({ n, at, kind: 'reply', tool: null, said: `x ${n}` })
  const answer = (found: unknown[], next: number | null, over: object = {}) => ({
    v: 1,
    record: 'R',
    reset: false,
    found,
    next,
    to: at,
    why: null,
    ...over,
  })
  const settled = async () => {
    for (let n = 0; n < 30; n += 1) await Promise.resolve()
  }

  it('looks on until there is a page of them, and the rest when asked', async () => {
    const asked: (number | null)[] = []
    const states: { found: unknown[]; done: boolean; going: boolean }[] = []
    const found = searchOf(
      {
        find: async (_words, from) => {
          asked.push(from)
          const before = from ?? 100
          return answer(
            Array.from({ length: 10 }, (_, n) => hit(before - n - 1)),
            before <= 70 ? null : before - 10,
          )
        },
      },
      'x',
      (state) => states.push({ ...state }),
    )
    await settled()
    expect(asked).toEqual([null, 90])
    expect(states.at(-1)).toMatchObject({ going: false, done: false })
    await found.more()
    expect(states.at(-1)).toMatchObject({ done: true })
    await found.more()
    expect(asked).toEqual([null, 90, 80, 70])
  })

  it('waits for a machine that is busy, and says one that cannot look', async () => {
    const answers = [{ why: 'busy' }, answer([hit(3)], 3), answer([], null, { record: 'S' })]
    const wait = vi.fn(async () => {})
    const states: { failed: boolean; found: unknown[] }[] = []
    searchOf({ find: async () => answers.shift() }, 'x', (state) => states.push({ ...state }), wait)
    await settled()
    expect(wait).toHaveBeenCalledTimes(1)
    expect(states.at(-1)).toMatchObject({ failed: true })
    expect(states.at(-1)?.found).toHaveLength(1)
  })

  it('says nothing more once it has stopped', async () => {
    const heard = vi.fn()
    let answered = (_: unknown) => {}
    const it = searchOf({ find: () => new Promise((done) => (answered = done)) }, 'x', heard)
    it.stop()
    heard.mockClear()
    answered(answer([hit(1)], null))
    await settled()
    expect(heard).not.toHaveBeenCalled()
  })

  it('says how far it looked, and never that there is none before it knows', () => {
    const state = { found: 0, going: false, done: false, failed: false, to: null }
    const now = Date.parse(at)
    expect(farSaid({ ...state, going: true }, now)).toBe('Looking…')
    expect(farSaid({ ...state, to: at }, now)).toBe('Looked back to 28 Nov. There is more.')
    expect(farSaid({ ...state, done: true }, now)).toBe('Not in this conversation.')
    expect(farSaid({ ...state, done: true, found: 2 }, now)).toBe('That is all of them.')
    expect(farSaid({ ...state, failed: true, done: true }, now)).toMatch(/could not look/)
    expect([kindSaid({ kind: 'reply' }), kindSaid({ kind: 'new' })]).toEqual(['Reply', 'Found'])
    expect(kindSaid({ kind: 'call', tool: 'Read' })).not.toBe('Step')
  })
})
