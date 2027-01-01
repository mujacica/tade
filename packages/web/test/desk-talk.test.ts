import { describe, expect, it } from 'vitest'
import { dateSaid, findIn, lookedSaid, passageOf } from '../src/assets/next/find.js'
import { everyRow } from '../src/assets/next/folds.js'
import {
  callSaid,
  DETAIL_MOST,
  daySaid,
  detailOf,
  fromSaid,
  type Item,
  itemsOf,
  refsIn,
  threadSaid,
  wordsOf,
} from '../src/assets/next/talk-items.js'
import { beatOver, linesOf, partsIn, writingOf } from '../src/assets/next/talk-lines.js'
import {
  applyDelta,
  applySnapshot,
  chatOf,
  emptyStore,
  omitted,
  talkOf,
} from '../src/assets/store.js'
import type { ChatIn, TalkIn } from '../src/input.ts'
import { Parts } from '../src/parts.ts'
import { projector } from '../src/reading.ts'
import { chatBefore, chatRows } from '../src/snapshot.ts'
import { deskLines, deskTalk, manyLines, said, used } from './desk-talk-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The conversation with Tade as the Desk holds and draws it, over lines put
// through the projection a phone gets.

const inputOf = (talk: TalkIn) => deskInput({ reach: reach(), talk })
const DEVICE = 'dev_7f3a9c21'

/** The page's store, and the window behind it moving on. */
function page(lines: ChatIn[], over: Partial<TalkIn> = {}) {
  const store = emptyStore()
  let talk = deskTalk({ lines, ...over })
  const held = projector(inputOf(talk), NOW)
  applySnapshot(store, held.snapshot())
  return {
    store,
    /** The window has these lines now, and beats. */
    beat(next: ChatIn[], more: Partial<TalkIn> = {}) {
      talk = { ...talk, lines: next, ...more }
      const delta = held.beat(inputOf(talk), NOW)
      if (delta !== null) {
        applyDelta(store, delta)
        beatOver(store, delta, false)
      }
    },
    /** It was away: whatever it missed, it is handed the whole again. */
    whole(next: ChatIn[]) {
      talk = { ...talk, lines: next }
      const snapshot = projector(inputOf(talk), NOW).snapshot()
      applySnapshot(store, snapshot)
    },
    before: (id: string) => chatBefore(talk, id),
  }
}

type Page = ReturnType<typeof page>
const take = (lines: ReturnType<typeof linesOf>, at: Page, epoch = 'e1') =>
  lines.newest(
    chatOf(at.store),
    epoch,
    omitted(at.store, 'chat') > 0 || talkOf(at.store)?.earlier === true,
  )
const ids = (lines: ReturnType<typeof linesOf>) => lines.all().map((one) => one.id)
/** Read back until there is no more, as scrolling to the top does. */
function readAll(lines: ReturnType<typeof linesOf>, at: Page) {
  let pages = 0
  for (let next = lines.next(); next !== null && pages < 200; next = lines.next()) {
    lines.older(at.before(next.before))
    pages += 1
  }
  return pages
}

describe('the whole conversation', () => {
  it('is every line, in order, once, however many pages it took', () => {
    const all = manyLines(700)
    const at = page(all)
    const lines = linesOf()
    take(lines, at)
    expect(lines.all().length).toBeLessThan(700)
    expect(lines.earlier()).toBe(true)
    expect(readAll(lines, at)).toBeGreaterThan(1)
    expect(ids(lines)).toEqual(all.map((one) => one.id))
    expect(lines.earlier()).toBe(false)
    expect(lines.next()).toBeNull()
  })

  it('is read back on a page that opened before anything had come', () => {
    const all = manyLines(300)
    const at = page(all)
    const lines = linesOf()
    lines.newest([], null, false)
    expect(lines.next()).toBeNull()
    take(lines, at)
    expect(lines.earlier()).toBe(true)
    readAll(lines, at)
    expect(ids(lines)).toEqual(all.map((one) => one.id))
  })

  it('keeps what falls off the newest stretch while more is said', () => {
    const all = manyLines(400)
    const at = page(all.slice(0, 200))
    const lines = linesOf()
    take(lines, at)
    const first = ids(lines)[0]
    for (let n = 210; n <= 400; n += 10) {
      at.beat(all.slice(0, n))
      take(lines, at)
    }
    expect(ids(lines)[0]).toBe(first)
    expect(ids(lines)).toEqual(all.map((one) => one.id).slice(all.findIndex((x) => x.id === first)))
    expect(lines.gap()).toBeNull()
  })

  it('reads what it missed while away, and draws where until it has', () => {
    const all = manyLines(1_200)
    const at = page(all.slice(0, 100))
    const lines = linesOf()
    take(lines, at)
    at.whole(all)
    take(lines, at)
    const gap = lines.gap()
    expect(gap).not.toBeNull()
    expect(lines.next()).toEqual({ before: gap, gap: true })
    expect(itemsOf(lines.all(), [], gap).some((one) => one.kind === 'gap')).toBe(true)
    readAll(lines, at)
    expect(lines.gap()).toBeNull()
    expect(ids(lines)).toEqual(all.map((one) => one.id))
  })

  it('that was away twice before the first gap was read reads the older of it again', () => {
    const all = manyLines(1_500)
    const at = page(all.slice(0, 60))
    const lines = linesOf()
    take(lines, at)
    at.whole(all.slice(0, 700))
    take(lines, at)
    at.whole(all)
    take(lines, at)
    readAll(lines, at)
    expect(ids(lines)).toEqual(all.map((one) => one.id))
  })

  it('takes away a line the window took away, and starts over after Tade restarts', () => {
    const all = manyLines(20)
    const at = page(all)
    const lines = linesOf()
    take(lines, at)
    at.beat(all.slice(0, 19))
    take(lines, at)
    expect(ids(lines)).toHaveLength(19)
    const other = manyLines(4)
    at.whole(other)
    take(lines, at, 'e2')
    expect(ids(lines)).toEqual(other.map((one) => one.id))
    at.whole([])
    take(lines, at, 'e2')
    expect(lines.all()).toEqual([])
  })

  it('costs nothing where nothing was said', () => {
    const at = page(deskLines())
    const lines = linesOf()
    expect(take(lines, at)).toBe(true)
    const moves = lines.moves()
    expect(take(lines, at)).toBe(false)
    expect(lines.moves()).toBe(moves)
  })
})

describe('a line found far back', () => {
  const all = manyLines(600)
  const rowsOf = (from: number, to: number) => chatRows(all.slice(from, to), [])
  /** A page holding the newest, and the stretch around line 200 opened on it. */
  function opened() {
    const at = page(all)
    const lines = linesOf()
    take(lines, at)
    const first = all.findIndex((one) => one.id === ids(lines)[0])
    lines.stretch({ rows: rowsOf(180, 240), older: 'p3', newer: 'p2^x' }, ['p0', 'p1'])
    return { at, lines, first }
  }

  it('is searched for before the newest lines, which the page looks through itself', () => {
    const { at, lines, first } = opened()
    expect(lines.from()).toBe(all[first]?.id)
    expect(linesOf().from()).toBeNull()
    expect(take(lines, at)).toBe(false)
  })

  it('opens as a stretch of its own, with the gap after it', () => {
    const { lines, first } = opened()
    expect(lines.has(all[200]?.id ?? '')).toBe(true)
    expect(ids(lines)[0]).toBe(all[180]?.id)
    expect(lines.gap()).toBe(all[first]?.id)
    expect(lines.further(true)).toBe('p3')
    expect(lines.further(false)).toBe('p2^x')
  })

  it('is read on from both ways by places in the record, and never by what the window holds', () => {
    const { lines } = opened()
    lines.on({ rows: rowsOf(100, 180), older: 'p4', newer: null }, true)
    expect(ids(lines)[0]).toBe(all[100]?.id)
    expect(lines.further(true)).toBe('p4')
    lines.on({ rows: rowsOf(240, 260), older: null, newer: null }, false)
    // The rest of its own page, then each newer one from its start.
    expect(lines.further(false)).toBe('p1^')
    lines.on({ rows: rowsOf(260, 300), older: null, newer: 'p1^y' }, false)
    expect(lines.further(false)).toBe('p1^y')
    lines.on({ rows: rowsOf(300, 320), older: null, newer: null }, false)
    expect(lines.further(false)).toBe('p0^')
    lines.on({ rows: [], older: null, newer: null }, false)
    expect(lines.further(false)).toBeNull()
    lines.on({ rows: rowsOf(0, 100), older: null, newer: null }, true)
    expect(lines.further(true)).toBeNull()
    expect(lines.earlier()).toBe(false)
    // What is left between is the window's, read back from the newest lines.
    expect(lines.next()).toMatchObject({ gap: true })
  })

  it('joins up with the newest lines, none lost and none twice', () => {
    const { at, lines } = opened()
    lines.on({ rows: rowsOf(0, 180), older: null, newer: null }, true)
    for (let n = 0; lines.next() !== null && n < 50; n += 1)
      lines.older(at.before(lines.next()?.before ?? ''))
    expect(lines.gap()).toBeNull()
    expect(lines.next()).toBeNull()
    expect(ids(lines)).toEqual(all.map((one) => one.id))
  })

  it('gives its place to the next one that is opened', () => {
    const { lines, first } = opened()
    lines.stretch({ rows: rowsOf(20, 40), older: null, newer: null }, ['p0'])
    expect(ids(lines)[0]).toBe(all[20]?.id)
    expect(lines.has(all[200]?.id ?? '')).toBe(false)
    expect(lines.gap()).toBe(all[first]?.id)
  })

  it('stays where it is when the page was away, and is let go when Tade restarts', () => {
    const { at, lines } = opened()
    const more = manyLines(300).map((one) => ({ ...one, id: `2027${one.id.slice(4)}` }))
    at.whole([...all, ...more])
    take(lines, at)
    expect(lines.has(all[200]?.id ?? '')).toBe(true)
    expect(lines.gap()).toBe(chatOf(at.store)[0]?.id)
    expect(lines.has(all[599]?.id ?? '')).toBe(false)
    take(lines, at, 'e2')
    expect(lines.has(all[200]?.id ?? '')).toBe(false)
    expect(lines.further(true)).toBeNull()
  })

  it('says how far back it has looked, and when that is everything', () => {
    const now = Date.parse('2026-12-02T12:00:00Z')
    expect(dateSaid('2026-10-03T12:00:00Z', now)).toBe('3 Oct')
    expect(dateSaid('2025-10-03T12:00:00Z', now)).toBe('3 Oct 2025')
    expect(dateSaid('never')).toBe('')
    const at = { going: false, done: false, failed: false, to: null }
    expect(lookedSaid(null)).toBe('')
    expect(lookedSaid({ ...at, going: true })).toBe('Looking through the conversation…')
    expect(lookedSaid(at)).toBe('There is more of the conversation.')
    expect(lookedSaid({ ...at, done: true })).toBe('That is the whole conversation.')
    expect(lookedSaid({ ...at, failed: true })).toContain('could not be read')
    expect(lookedSaid({ ...at, going: true, to: '2025-10-03T12:00:00Z' })).toContain('3 Oct 2025')
  })
})

describe('who said it, and what Tade runs on', () => {
  const asked = (over: Partial<ChatIn> = {}) => said('asked', 5, 'Hello', over)

  const rowFor = (line: ChatIn, devices?: Map<string, string>) =>
    chatRows([line], [], devices)[0] as ReturnType<typeof chatRows>[number]

  it('names the device as the person named it, and sends nothing else about it', () => {
    const devices = new Map([
      ['0123456789abcdef', 'Kitchen iPad'],
      ['fedcba9876543210', ' '],
    ])
    const row = rowFor(asked({ from: 'device 0123456789abcdef' }), devices)
    expect(row.device).toBe('Kitchen iPad')
    expect(fromSaid(row, 'another')).toBe('from Kitchen iPad, not from you')
    // This device's own line is nobody else's.
    expect(fromSaid(row, '0123456789abcdef')).toBe('')
    const bare = rowFor(asked({ from: 'device 0123456789abcdef' }))
    expect(Object.keys(row).filter((key) => !(key in bare))).toEqual(['device'])
  })

  it('stays another device where it has no name, and the machine is no device', () => {
    const devices = new Map([['fedcba9876543210', ' ']])
    for (const from of ['device fedcba9876543210', 'device 1111111111111111', 'a paired device']) {
      const row = rowFor(asked({ from }), devices)
      expect(row.device).toBeUndefined()
      expect(fromSaid(row, 'another')).toBe('from another device, not from you')
    }
    expect(
      chatRows([asked({ from: 'you' })], [], new Map([['you', 'x']]))[0]?.device,
    ).toBeUndefined()
  })

  it('says the model with the conversation, and null where none was chosen', () => {
    expect(talkOf(page(deskLines(), { model: 'claude-opus-5-5' }).store)?.model).toBe(
      'claude-opus-5-5',
    )
    expect(talkOf(page(deskLines()).store)?.model).toBeNull()
  })
})

describe('words as they are written', () => {
  const answer = (words: string, streaming = true) =>
    said('reply', 0.1, words, { id: '2026-12-31T00:00:00.000Z#9', streaming })
  const parts = new Parts()
  const partsOf = (line: ChatIn) => parts.of(chatRows([line], []))

  it('join what is held, and a beat after them changes nothing', () => {
    parts.clear()
    const base = deskLines()
    const at = page(base)
    const words = 'The retry loop gives up after three tries. '
    expect(partsIn(at.store, partsOf(answer('The retry ')))).toBe(true)
    expect(partsIn(at.store, partsOf(answer(words)))).toBe(true)
    const row = chatOf(at.store).at(-1)
    expect(row?.text?.words).toBe(words)
    at.beat([...base, answer(words)])
    expect(chatOf(at.store).at(-1)?.text?.words).toBe(row?.text?.words)
    expect(chatOf(at.store)).toHaveLength(base.length + 1)
  })

  it('are whole when a call is being written, and the page is told what comes next at once', () => {
    parts.clear()
    const base = deskLines()
    const at = page(base, { busy: true, since: NOW })
    partsIn(at.store, partsOf(answer('adding to it.')))
    expect(chatOf(at.store).at(-1)?.text?.words).toBe('adding to ')
    expect(writingOf(at.store)).toBeNull()
    const whole = [...base, answer('adding to it.', false)]
    const next = 'about to run a command'
    partsIn(at.store, parts.of(chatRows(whole.slice(-1), []), next))
    expect(chatOf(at.store).at(-1)?.text?.words).toBe('adding to it.')
    expect(writingOf(at.store)).toBe(next)
    at.beat(whole, { writing: next })
    expect(writingOf(at.store)).toBe(next)
    partsIn(at.store, parts.of(chatRows(whole.slice(-1), [])))
    expect(writingOf(at.store)).toBeNull()
    at.beat(whole, { busy: false, writing: null })
    expect(writingOf(at.store)).toBeNull()
  })

  it('that do not continue what is held are left for the beat', () => {
    const at = page([...deskLines(), answer('One two three ')])
    const held = chatOf(at.store).at(-1)
    for (const part of [
      { in: 'chat', id: held?.id, was: 3, words: 'lost' },
      { in: 'chat', id: 'nobody', was: 0, words: 'lost' },
      { in: 'agent', id: held?.id, was: 0, words: 'another kind' },
      null,
    ])
      expect(partsIn(at.store, [part])).toBe(false)
    expect(partsIn(at.store, 'not a list')).toBe(false)
    expect(partsIn(emptyStore(), [])).toBe(false)
    expect(chatOf(at.store).at(-1)).toEqual(held)
  })

  it('of a line taken away before any beat saw it go with the second beat', () => {
    parts.clear()
    const base = deskLines()
    const at = page(base)
    partsIn(at.store, partsOf(answer('gone soon ')))
    expect(chatOf(at.store)).toHaveLength(base.length + 1)
    beatOver(at.store, { set: {} }, false)
    expect(chatOf(at.store)).toHaveLength(base.length + 1)
    beatOver(at.store, { set: {} }, false)
    expect(chatOf(at.store)).toHaveLength(base.length)
    partsIn(at.store, partsOf(answer('said again ')))
    beatOver(at.store, null, true)
    beatOver(at.store, { set: {} }, false)
    beatOver(at.store, { set: {} }, false)
    expect(chatOf(at.store)).toHaveLength(base.length + 1)
  })

  it('of a line that waited, moved to the end as its turn begins, take the waiting one down', () => {
    parts.clear()
    const key = 'k'.repeat(16)
    const waited = said('asked', 3, 'after that', { key, waits: true })
    const base = [...deskLines(), waited]
    const at = page(base)
    const begun = { ...said('asked', 0.1, 'after that', { key }), at: NOW }
    expect(partsIn(at.store, parts.of(chatRows([begun], [])))).toBe(true)
    const mine = chatOf(at.store).filter((row) => row.key === key)
    expect(mine.map((row) => row.id)).toEqual([begun.id])
    at.beat([...deskLines(), begun])
    expect(chatOf(at.store).filter((row) => row.key === key)).toHaveLength(1)
  })
})

describe('a line that waited for another turn', () => {
  it('is held once when it moves to the end, even where it had left the newest stretch', () => {
    const key = 'k'.repeat(16)
    const all = manyLines(400)
    const waited = { ...said('asked', 399.5, 'after that', { key, waits: true }) }
    const before = [...all.slice(0, 1), waited, ...all.slice(1, 50)]
    const at = page(before)
    const lines = linesOf()
    take(lines, at)
    expect(ids(lines)).toContain(waited.id)
    for (let n = 60; n <= 400; n += 10) {
      at.beat([...all.slice(0, 1), waited, ...all.slice(1, n)])
      take(lines, at)
    }
    expect(chatOf(at.store).map((row) => row.id)).not.toContain(waited.id)
    expect(ids(lines)).toContain(waited.id)
    const begun = said('asked', 0.1, 'after that', { key })
    at.beat([...all, begun])
    take(lines, at)
    expect(
      lines
        .all()
        .filter((row) => row.key === key)
        .map((row) => row.id),
    ).toEqual([begun.id])
  })
})

describe('what is drawn', () => {
  const drawn = (lines: ChatIn[], waiting: unknown[] = []) =>
    itemsOf(chatOf(page(lines).store), waiting)
  const kinds = (items: Item[]) => items.map((one) => one.kind)

  it('is what was said, each call a line of its own as the window draws it', () => {
    const lines = deskLines()
    const all = drawn(lines)
    // The window folds no run of calls: each is its line, `✓ name · what it was handed`.
    const calls = lines.filter((line) => line.kind === 'tool')
    expect(all.filter((one) => one.kind === 'tool').map((one) => one.key)).toEqual(
      calls.map((line) => line.id),
    )
    expect(kinds(all).filter((kind) => kind !== 'tool')).toEqual([
      ...['you', 'answer'],
      ...['you', 'note', 'answer'],
      ...['you', 'answer'],
      ...['note', 'offer', 'problem', 'you', 'answer'],
    ])
  })

  it('says a day once, over the first thing said in it', () => {
    const days = drawn(deskLines()).filter((one) => typeof one.day === 'string')
    expect(days).toHaveLength(2)
    expect(daySaid(String(days[1]?.day), NOW)).toBe('Today')
    expect(daySaid(String(days[0]?.day), NOW)).toBe('Yesterday')
    expect(daySaid('2024-02-29', NOW)).toBe('Thursday 29 February 2024')
    expect(daySaid('2026-01-02', Date.parse('2026-10-08T12:00:00Z'))).toBe('Friday 2 January')
  })

  it('keeps each call its own item as more come, and where Tade routed something its own', () => {
    const run = [1, 2, 3, 4, 5].map((n) => used('Read', 10 - n, { file: `a${n}.ts` }))
    const items = drawn([...run, used('Bash', 1, { command: 'pnpm test' }, 'running')])
    expect(kinds(items)).toEqual(['tool', 'tool', 'tool', 'tool', 'tool', 'tool'])
    expect(items[0]?.key).toBe(drawn(run.slice(0, 1))[0]?.key)
    expect(items.map((one) => one.key)).toEqual([...run.map((line) => line.id), items[5]?.key])
    expect(kinds(drawn([said('routed', 1, 'start · tade/one')]))).toEqual(['routed'])
  })

  it('cuts each value a call was handed as the window does, and keeps its quotes', () => {
    const long = 'x'.repeat(80)
    expect(detailOf(`tade · "${long}" · checks 2`)).toBe(
      `tade · "${'x'.repeat(DETAIL_MOST - 1)}…" · checks 2`,
    )
    expect(detailOf('"git status"')).toBe('"git status"')
    expect(detailOf(null)).toBe('')
  })

  it('puts what is not in the conversation yet under it', () => {
    const items = drawn(deskLines(), [{ key: 'k1' }])
    expect(items.at(-1)).toMatchObject({ key: 'wk1', kind: 'waiting' })
  })

  it('leaves out an answer with nothing in it yet, unless it is being written', () => {
    const blank = said('reply', 1, '')
    expect(drawn([blank])).toEqual([])
    expect(drawn([{ ...blank, streaming: true }])).toHaveLength(1)
  })

  it('draws a line of a kind it does not know rather than losing it', () => {
    expect(itemsOf([{ id: 'x', at: '', kind: 'new', text: null }])[0]?.kind).toBe('note')
  })
})

describe('a call in words', () => {
  it('says what it did, what it is doing, and names what it does not know', () => {
    expect(callSaid('Bash', 'ok')).toBe('Ran')
    expect(callSaid('Bash', 'running')).toBe('Running')
    expect(callSaid('tade_task_create', 'ok')).toBe('Started work')
    expect(callSaid('tade_status', 'ok')).toBe('Looked at the work')
    expect(callSaid('tade_steer', 'failed')).toBe('Told an agent')
    expect(callSaid('deps_check', 'ok')).toBe('Used deps check')
    expect(callSaid('deps_check', 'running')).toBe('Using deps check')
  })

  it('and a line’s words are what Find looks through', () => {
    const rows = chatOf(page([used('Bash', 1, { command: 'pnpm test' })]).store)
    expect(wordsOf(rows[0])).toContain('Bash pnpm test')
    expect(wordsOf({ kind: 'reply', text: null })).toBe('')
  })
})

describe('something said, in Find', () => {
  const said = (words: string) => ({ name: 'You', said: '', group: 'Said', words })
  const named = { name: 'retry-agent', said: '', group: 'Agent' }

  it('is found by its words, after what is called that, and only once something is typed', () => {
    const items = [said('Why does the retry give up?'), named, said('Good morning')]
    expect(findIn(items, '')).toEqual([named])
    expect(findIn(items, 'retry').map((one) => one.name)).toEqual(['retry-agent', 'You'])
    expect(findIn(items, 'give retry')[0]?.said).toBe('Why does the retry give up?')
    expect(findIn(items, 'nowhere')).toEqual([])
  })

  it('is shown by whole words around what was found', () => {
    const long = `${'before it '.repeat(60)}the retry loop ${'after it '.repeat(60)}`
    const shown = passageOf(long, 'retry')
    expect(shown).toContain('the retry loop')
    expect(shown.length).toBeLessThan(200)
    expect(long).toContain(shown)
    expect(passageOf(`retry ${'x'.repeat(400)}`, 'retry')).toBe('retry')
    expect(passageOf('two\n lines', 'lines')).toBe('two lines')
  })
})

describe('who said it', () => {
  it('is said only where it was not this device', () => {
    expect(fromSaid({ from: DEVICE }, DEVICE)).toBe('')
    expect(fromSaid({ from: `device ${DEVICE}` }, DEVICE)).toBe('')
    expect(fromSaid({ from: null }, DEVICE)).toBe('')
    // The person's own words carry no line, at the machine as in the window.
    expect(fromSaid({ from: 'you' }, DEVICE)).toBe('')
    expect(fromSaid({ from: 'device other' }, DEVICE)).toBe('from another device, not from you')
  })
})

describe('the agents an answer names', () => {
  const rows = everyRow(page([]).store)
  const named = (words: string) => refsIn(words, rows).map((row: { id: string }) => row.id)

  it('are found by their whole name, in the order they are said', () => {
    expect(named('`camera-crash` first, then **parcel-api/webhook-retries**.')).toEqual([
      'fieldnotes-ios/camera-crash',
      'parcel-api/webhook-retries',
    ])
  })

  it('and never inside another name, or by an ordinary word', () => {
    expect(named('camera-crash-two, my-camera-crash and camera-crash.ts')).toEqual([])
    expect(named('nothing here')).toEqual([])
    expect(named('')).toEqual([])
  })
})

describe('what it costs', () => {
  const half = (run: () => unknown) => {
    const took = Array.from({ length: 15 }, () => {
      const began = performance.now()
      run()
      return performance.now() - began
    }).sort((a, b) => a - b)
    return took[7] ?? 0
  }
  const many = chatRows(manyLines(5_000), [])

  it('is under 25 ms for 5,000 lines made into what is drawn', () => {
    expect(half(() => itemsOf(many))).toBeLessThan(25)
  })

  it('is under 2 ms for one part into 5,000 lines’ store', () => {
    const at = page(deskLines())
    for (const row of many) at.store.rows.chat.set(row.id, row)
    let n = 0
    expect(
      half(() => {
        n += 1
        partsIn(at.store, [{ in: 'chat', id: many[1]?.id, was: -n, words: 'x' }])
      }),
    ).toBeLessThan(2)
  })

  it('is under 40 ms for Find through 5,000 lines', () => {
    const items = many.map((row) => ({ name: 'You', said: '', group: 'Said', words: wordsOf(row) }))
    expect(half(() => findIn(items, 'work 19'))).toBeLessThan(40)
  })

  it('is under 10 ms for an answer of 20 KB looked through for every agent', () => {
    const rows = everyRow(page([]).store)
    const words = 'some words about the work that was done. '.repeat(500)
    expect(half(() => refsIn(words, rows))).toBeLessThan(10)
  })
})

describe('a question asked in a thread', () => {
  const at = { key: 'topic:t1', channel: '#releases', title: 'The cut', fresh: false }
  const asked = (over: Partial<ChatIn>) =>
    chatRows([said('asked', 1, 'is it time?', { from: 'you', inThread: at, ...over })], [])[0]

  it('says where it was asked and by whom, and keeps the way to its thread', () => {
    const line = asked({})
    expect(line?.inThread).toEqual(at)
    expect(threadSaid(line, DEVICE)).toBe('#releases · thread “The cut” · you asked')
    expect(threadSaid(asked({ from: DEVICE }), DEVICE)).toContain('you asked')
    expect(threadSaid(asked({ from: 'dev_other', inThread: { ...at, fresh: true } }), DEVICE)).toBe(
      '#releases · new thread · asked from dev_other',
    )
  })

  it('says no name where none is known, and nothing of a thread on a line from none', () => {
    const line = asked({ from: '', inThread: { ...at, channel: null, title: null } })
    expect(threadSaid(line, DEVICE)).toBe('thread')
    expect(chatRows([said('asked', 1, 'hm')], [])[0]).not.toHaveProperty('inThread')
  })

  it('cleans the thread’s name as the words are, keys included', () => {
    const line = said('asked', 1, 'hm', { inThread: { ...at, title: 'why hunter2hunter2 fails' } })
    expect(chatRows([line], ['hunter2hunter2'])[0]?.inThread?.title).not.toContain('hunter2')
  })

  it('is one entry of yours, once', () => {
    const items = itemsOf([asked({})] as never)
    expect(items.filter((one) => one.kind === 'you')).toHaveLength(1)
  })
})
