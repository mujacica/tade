import { describe, expect, it, vi } from 'vitest'
import {
  crossPlace,
  HOME,
  onShells,
  pathOf,
  placeOf,
  shellList,
  shellPlace,
} from '../src/assets/next/place.js'
import {
  AGAIN_MS,
  bytesFor,
  followOf,
  heldBytes,
  heldLines,
  KEEP,
  KEYS,
  linesPathOf,
  MORE_KEYS,
  pressed,
  refusalSaid,
  shellAt,
  shellNamed,
  shellOfAt,
  shellsIn,
  sizeIn,
  streamPathOf,
  TYPE_MOST,
  typingOf,
} from '../src/assets/next/shells.js'

// A terminal on the Desk without the page. The page with a real browser is
// `scripts/browser-desk-shell.ts`.

const ONE = { id: 'parcel/api/shell-2', since: 17 }

/** A frame of a screen of `rows` lines, with the lines it carries. */
const frame = (all: number, lines: [number, string][], more: Record<string, unknown> = {}) => ({
  record: 'r',
  rev: 1,
  reset: false,
  top: lines[0]?.[0] ?? all,
  all,
  rows: 3,
  cols: 80,
  own: false,
  cursor: { line: all - 1, column: 0 },
  lines,
  ...more,
})
const numbered = (from: number, to: number): [number, string][] =>
  Array.from({ length: to - from }, (_, n) => [from + n, `line ${from + n}`])

describe('where the terminals are', () => {
  it('is in the address: all of them, a project’s, a task’s, and the one that is open', () => {
    const all = placeOf('?v=terminals')
    expect(all).toEqual({ ...HOME, view: 'terminals' })
    expect(onShells(all)).toBe(true)
    expect(pathOf(all)).toBe('/?v=terminals')
    for (const place of [
      shellPlace('parcel'),
      shellPlace('parcel', 'parcel/api'),
      shellPlace('parcel', 'parcel/api', shellAt(ONE)),
    ]) {
      expect(placeOf(new URL(pathOf(place), 'http://x').search)).toEqual(place)
    }
  })

  it('opens one machine list from a project, keeping that project only as New terminal’s default', () => {
    const from = shellList({ ...HOME, task: 'parcel/api', machine: 'build-box' })
    expect(from.project).toBe('parcel')
    const path = pathOf(from)
    expect(path).toBe('/?m=build-box&v=terminals&list=1&j=parcel')
    const place = placeOf(new URL(path, 'http://x').search)
    expect(place).toEqual(from)
    expect(crossPlace(place)).toBe(true)
    expect(pathOf(place)).toBe(path)
    expect(pathOf(shellList(HOME))).toBe('/?v=terminals&list=1')
  })

  it('of another machine, as an older address named one, are this machine’s', () => {
    expect(placeOf('?v=terminals&wm=attic')).toEqual({ ...HOME, view: 'terminals' })
  })

  it('is no task’s without a project, and no other screen’s', () => {
    expect(placeOf('?v=terminals&w=parcel/api').of).toBe('')
    expect(onShells(HOME)).toBe(false)
    expect(placeOf('?v=queue&j=parcel&w=a').of).toBe('')
  })

  it('names one by the lane and when it was opened', () => {
    expect(shellAt(ONE)).toBe('parcel/api/shell-2@17')
    expect(shellOfAt(shellAt(ONE))).toEqual(ONE)
    for (const bad of ['', 'parcel/shell-2', 'parcel/shell-2@', 'a@x', null]) {
      expect(shellOfAt(bad)).toBeNull()
    }
    expect(streamPathOf(ONE)).toBe('/api/shell/stream?id=parcel%2Fapi%2Fshell-2&since=17')
    expect(streamPathOf(ONE, 'r:4')).toMatch(/&from=r%3A4$/)
    expect(linesPathOf(ONE, 90)).toBe(
      '/api/shell/lines?id=parcel%2Fapi%2Fshell-2&since=17&before=90',
    )
  })

  it('shows a project only its own, and a task only those beside it', () => {
    const shells = [
      { project: 'a', task: '', n: 1 },
      { project: 'a', task: 'a/x', n: 2 },
      { project: 'b', task: '', n: 3 },
    ]
    expect(shellsIn(shells, 'a', '').map((one) => one.n)).toEqual([1])
    expect(shellsIn(shells, 'a', 'a/x').map((one) => one.n)).toEqual([2])
  })

  it('puts an agent’s own screen first among those beside it, and calls it Screen', () => {
    const shells = [
      { project: 'a', task: 'a/x', name: 'x shell', agent: false, n: 1 },
      { project: 'a', task: 'a/x', name: 'x', agent: true, n: 2 },
      { project: 'a', task: 'a/x', name: 'x shell-2', agent: false, n: 3 },
    ]
    const own = shellsIn(shells, 'a', 'a/x')
    expect(own.map((one) => one.n)).toEqual([2, 1, 3])
    expect(own.map(shellNamed)).toEqual(['Screen', 'x shell', 'x shell-2'])
  })

  it('fits the box, and stays inside what a terminal may be', () => {
    const cell = { width: 8, height: 18 }
    expect(sizeIn(808, 360, cell)).toEqual({ cols: 101, rows: 20 })
    expect(sizeIn(0, 0, cell)).toEqual({ cols: 20, rows: 4 })
    expect(sizeIn(99_999, 99_999, cell)).toEqual({ cols: 500, rows: 200 })
  })
})

describe('the lines a page holds', () => {
  it('start with a whole frame, and take only what changed after it', () => {
    const held = heldLines()
    expect(held.took(frame(5, numbered(2, 5))).anew).toBe(true)
    expect(held.first()).toBe(2)
    const changed = held.took(
      frame(
        6,
        [
          [4, 'changed'],
          [5, 'new'],
        ],
        { top: 2 },
      ),
    )
    expect(changed).toEqual({ anew: false, touched: new Set([4, 5]) })
    expect(held.lines()).toEqual(['line 2', 'line 3', 'changed', 'new'])
  })

  it('let go of what may have changed unseen', () => {
    const held = heldLines()
    held.took(frame(5, numbered(0, 5), { top: 0 }))
    // The screen was lines 2 to 4: a frame from line 4 says nothing of 2 and 3.
    held.took(frame(7, numbered(4, 7)))
    expect(held.first()).toBe(4)
    expect(held.lines()).toEqual(['line 4', 'line 5', 'line 6'])
  })

  it('start again over a hole, or another reading, or when told to forget', () => {
    const held = heldLines()
    held.took(frame(5, numbered(2, 5)))
    expect(held.took(frame(50, numbered(40, 50))).anew).toBe(true)
    expect(held.first()).toBe(40)
    expect(held.took(frame(3, numbered(0, 3), { reset: true })).anew).toBe(true)
    held.forget()
    expect(held.frame()).toBeNull()
    expect(held.more()).toBe(false)
  })

  it('a line that never came is an empty one, and one further back than is held is left', () => {
    const held = heldLines()
    held.took(
      frame(5, [
        [2, 'a'],
        [4, 'c'],
      ]),
    )
    expect(held.lines()).toEqual(['a', '', 'c'])
    held.took(
      frame(
        5,
        [
          [0, 'old'],
          [4, 'd'],
        ],
        { top: 2 },
      ),
    )
    expect(held.lines()).toEqual(['a', '', 'd'])
  })

  it('go further back where the two meet, and not where they do not', () => {
    const held = heldLines()
    held.took(frame(10, numbered(7, 10)))
    expect(held.more()).toBe(true)
    const page = (from: number, to: number) => ({
      from,
      lines: numbered(from, to).map(([, text]) => text),
    })
    expect(held.back(page(4, 8))).toBe(3)
    expect(held.lines()[0]).toBe('line 4')
    expect(held.back({ from: 2, lines: ['line 2', 'line 3', 'other'] })).toBeNull()
    expect(held.back(page(6, 8))).toBeNull()
    // Nothing further back: not asked again.
    expect(held.back(page(4, 6))).toBe(0)
    expect(held.more()).toBe(false)
  })

  it('there is nothing further back of a program that draws its own screen', () => {
    const held = heldLines()
    held.took(frame(10, numbered(7, 10), { own: true }))
    expect(held.more()).toBe(false)
  })

  it('are bounded', () => {
    const held = heldLines()
    held.took(frame(KEEP + 50, numbered(0, KEEP + 50), { top: 0 }))
    expect(held.trim()).toBe(50)
    expect(held.first()).toBe(50)
    expect(held.lines()).toHaveLength(KEEP)
    expect(held.trim()).toBe(0)
  })
})

class FakeSource {
  readyState = 1
  closed = false
  readonly path: string
  private readonly on = new Map<string, (event: { data: string }) => void>()
  constructor(path: string) {
    this.path = path
  }
  addEventListener(kind: string, does: (event: { data: string }) => void) {
    this.on.set(kind, does)
  }
  close() {
    this.closed = true
  }
  sends(kind: string, data: unknown = '') {
    this.on.get(kind)?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }
}

describe('a terminal followed', () => {
  const followed = () => {
    const sources: FakeSource[] = []
    const timers: { does: () => unknown; ms: number }[] = []
    const on = { took: vi.fn(), over: vi.fn(), lost: vi.fn(), ended: vi.fn() }
    const follow = followOf({
      one: ONE,
      ...on,
      source: (path) => {
        const made = new FakeSource(path)
        sources.push(made)
        return made
      },
      later: (does, ms) => timers.push({ does, ms }),
      unlater: () => {},
    })
    const at = (n: number) => {
      const found = sources.at(n)
      if (found === undefined) throw new Error('no stream was opened')
      return found
    }
    return { sources, timers, on, follow, at, waits: async () => await timers.at(-1)?.does() }
  }

  it('carries on from where it got to after it was lost', async () => {
    const { at, on, timers, waits } = followed()
    at(0).sends('shell', frame(3, numbered(0, 3), { record: 'q', rev: 9 }))
    expect(on.took).toHaveBeenCalledOnce()
    expect(on.lost).toHaveBeenLastCalledWith(false)
    at(0).readyState = 2
    at(0).sends('error')
    expect(on.lost).toHaveBeenLastCalledWith(true)
    expect(timers.at(-1)?.ms).toBe(1_000)
    await waits()
    // Asked first whether there is still a session.
    expect(on.ended).toHaveBeenCalledOnce()
    expect(at(1).path).toBe(streamPathOf(ONE, 'q:9'))
  })

  it('waits longer each time, and lets the browser try by itself first', async () => {
    const { at, on, timers, sources, waits } = followed()
    at(0).sends('error')
    expect(on.lost).toHaveBeenLastCalledWith(true)
    expect(timers).toEqual([])
    for (let n = 0; n < 5; n++) {
      at(-1).sends('notice')
      await waits()
    }
    expect(timers.map((one) => one.ms)).toEqual([1_000, 2_000, 5_000, 10_000, 10_000])
    expect(sources).toHaveLength(6)
  })

  it('asks for the whole of it after half a frame', async () => {
    const { at, waits } = followed()
    at(0).sends('shell', frame(3, numbered(0, 3)))
    at(0).sends('shell', '{"rec')
    await waits()
    expect(at(1).path).toBe(streamPathOf(ONE))
  })

  it('that is closed stays closed, and one that could not be read is tried again', () => {
    const closed = followed()
    closed.at(0).sends('over', { why: 'gone', said: 'It was closed.' })
    expect(closed.on.over).toHaveBeenCalledWith('gone', 'It was closed.')
    expect(closed.timers).toEqual([])
    const unread = followed()
    unread.at(0).sends('over', 'not words')
    expect(unread.on.over).toHaveBeenCalledWith('unread', '')
    expect(unread.timers).toHaveLength(1)
  })

  it('says there are too many, and does not ask again', () => {
    const { at, on, timers } = followed()
    at(0).sends('too_many')
    expect(on.over.mock.lastCall?.[0]).toBe('too_many')
    expect(timers).toEqual([])
  })

  it('that was left answers nothing more', async () => {
    const { at, on, follow, sources, waits } = followed()
    at(0).sends('revoked')
    follow.close()
    await waits()
    expect(sources).toHaveLength(1)
    for (const kind of ['shell', 'over', 'too_many', 'error', 'notice']) at(0).sends(kind)
    expect(on.took).not.toHaveBeenCalled()
    expect(on.over).not.toHaveBeenCalled()
  })
})

describe('what is typed', () => {
  /** A machine that answers when told to, and everything it was asked. */
  const typed = () => {
    const asks: { body: any; answer(status: number, body?: unknown): Promise<void> }[] = []
    const said: string[] = []
    const waits: number[] = []
    let n = 0
    const typing = typingOf({
      ask: (_method, _path, body) =>
        new Promise((done) => {
          asks.push({
            body,
            async answer(status, answered = {}) {
              done({ status, body: answered })
              for (let turn = 0; turn < 8; turn++) await Promise.resolve()
            },
          })
        }),
      keyOf: () => `key-${++n}`,
      one: () => ONE,
      sentence: (answer) => `refused ${answer.status}`,
      said: (words) => said.push(words),
      later: (does, ms) => {
        waits.push(ms)
        does()
      },
    })
    return { typing, asks, said, waits }
  }

  it('goes one act at a time, in order, and what came meanwhile goes together', async () => {
    const { typing, asks } = typed()
    typing.type('l')
    typing.type('s')
    typing.type('\r')
    expect(asks).toHaveLength(1)
    expect(asks[0]?.body.act).toEqual({ do: 'type', ...ONE, data: 'l', pasted: false })
    await asks[0]?.answer(200)
    expect(asks[1]?.body.act.data).toBe('s\r')
    expect(typing.waiting()).toBe(true)
    await asks[1]?.answer(200)
    expect(typing.waiting()).toBe(false)
  })

  it('is sent again as it was, with the same key, where nobody answered', async () => {
    const { typing, asks, waits, said } = typed()
    typing.type('rm a')
    await asks[0]?.answer(0)
    await asks[1]?.answer(503)
    await asks[2]?.answer(200)
    expect(asks.map((one) => one.body.key)).toEqual(['key-1', 'key-1', 'key-1'])
    expect(waits).toEqual(AGAIN_MS.slice(0, 2))
    expect(said.at(-1)).toBe('')
  })

  it('stops at a refusal, and says how much was not typed', async () => {
    const { typing, asks, said } = typed()
    typing.type('ab')
    typing.type('cde')
    await asks[0]?.answer(403, { error: 'bad_origin' })
    expect(asks).toHaveLength(1)
    expect(said.at(-1)).toBe('refused 403 5 characters were not typed.')
    expect(typing.waiting()).toBe(false)
  })

  it('that may have been done is not counted as not typed', async () => {
    const { typing, asks, said } = typed()
    typing.type('ab')
    await asks[0]?.answer(409, { error: 'unsure' })
    expect(said.at(-1)).toBe('Not known whether it was done. Look before you do it again.')
    typing.type('a')
    typing.type('b')
    await asks[1]?.answer(409, { error: 'unsure' })
    expect(said.at(-1)).toMatch(/ 1 character was not typed\.$/)
    // What something in between answered is no answer either; a no of Tade's is.
    typing.type('ab')
    await asks[2]?.answer(502)
    expect(said.at(-1)).toBe('Not known whether it was done. Look before you do it again.')
    typing.type('ab')
    await asks[3]?.answer(403, { error: 'locked' })
    expect(said.at(-1)).toMatch(/ 2 characters were not typed\.$/)
  })

  it('gives up in the end, and says so', async () => {
    const { typing, asks, said } = typed()
    typing.type('x')
    for (let n = 0; n <= AGAIN_MS.length; n++) await asks[n]?.answer(0)
    expect(asks).toHaveLength(AGAIN_MS.length + 1)
    expect(said.at(-1)).toBe('Not known whether it was done. Look before you do it again.')
  })

  it('pasted is an act of its own, and a long one is several', async () => {
    const { typing, asks } = typed()
    typing.type('a')
    typing.type('b\rc', true)
    typing.type('d')
    await asks[0]?.answer(200)
    expect(asks[1]?.body.act).toMatchObject({ data: 'b\rc', pasted: true })
    await asks[1]?.answer(200)
    expect(asks[2]?.body.act).toMatchObject({ data: 'd', pasted: false })
    await asks[2]?.answer(200)
    // Never through the middle of a character.
    const long = `${'x'.repeat(TYPE_MOST - 1)}🙂y`
    typing.type(long, true)
    await asks[3]?.answer(200)
    const [first, second] = [asks[3]?.body.act.data, asks[4]?.body.act.data]
    expect(first).toHaveLength(TYPE_MOST - 1)
    expect(first + second).toBe(long)
  })

  it('for a terminal that was left is thrown away, and never sent beside the next one’s', async () => {
    const { typing, asks } = typed()
    typing.type('old')
    typing.type('older')
    typing.clear()
    typing.type('n')
    expect(asks.map((one) => one.body.act.data)).toEqual(['old', 'n'])
    await asks[0]?.answer(200)
    typing.type('ew')
    // The new one is still on its way: nothing is sent beside it.
    expect(asks).toHaveLength(2)
    await asks[1]?.answer(200)
    expect(asks.at(-1)?.body.act.data).toBe('ew')
  })

  it('nothing is nothing', () => {
    const { typing, asks } = typed()
    typing.type('')
    expect(asks).toEqual([])
  })

  it('a refusal the machine has no words for has its own', () => {
    const sentence = () => 'theirs'
    expect(refusalSaid({ status: 409, body: { error: 'gone' } }, sentence)).toMatch(/was closed/)
    expect(refusalSaid({ status: 403, body: { error: 'origin' } }, sentence)).toBe('theirs')
    expect(refusalSaid({ status: 500, body: null }, sentence)).toBe('theirs')
  })
})

describe('the keys', () => {
  const event = (key: string, more: Record<string, boolean> = {}) => ({
    key,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...more,
  })

  it('a phone does not have each send what they say', () => {
    const sent = [...KEYS, ...MORE_KEYS]
      .filter((one) => one.holds !== true)
      .map((one) => [one.label, bytesFor(one)])
    expect(Object.fromEntries(sent)).toMatchObject({
      esc: '\x1b',
      tab: '\t',
      '←': '\x1b[D',
      '↑': '\x1b[A',
      '^C': '\x03',
      '^D': '\x04',
      '^Z': '\x1a',
      '^R': '\x12',
      '^L': '\x0c',
      '⇧tab': '\x1b[Z',
    })
    for (const [label, bytes] of sent) expect(bytes, String(label)).toBeTruthy()
  })

  it('of a keyboard are the terminal’s, but letters are the field’s and one is the way out', () => {
    expect(pressed(event('Enter'))).toEqual({ bytes: '\r' })
    expect(pressed(event('c', { ctrlKey: true }))).toEqual({ bytes: '\x03' })
    expect(pressed(event(']', { ctrlKey: true }))).toEqual({ leave: true })
    expect(pressed(event('a'))).toBeNull()
    for (const key of ['C', 'v']) {
      expect(pressed(event(key, { ctrlKey: true, shiftKey: true }))).toBeNull()
    }
  })

  it('a letter with ctrl held is its control, and what has none is itself', () => {
    expect(heldBytes('c')).toBe('\x03')
    expect(heldBytes('é')).toBe('é')
  })
})
