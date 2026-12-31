import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { leaving } from '../src/assets/next/agent-lifecycle.js'
import { inboxFace, railOf } from '../src/assets/next/rail.js'
import { rowsOfTalk, tadesOf } from '../src/assets/next/talks.js'
import {
  boxSaid,
  CELL,
  countsSaid,
  doingOf,
  figuresOf,
  flightsIn,
  graphOf,
  headMarks,
  isActive,
  LEAVE,
  leavesAt,
  lineSaid,
  momentOf,
  parentOf,
  teamIn,
  toldBy,
} from '../src/assets/next/team.js'
import { teamKeptIn } from '../src/assets/next/team-kept.js'
import { teamOn } from '../src/assets/next/team-screen.js'
import { emptyStore } from '../src/assets/store.js'
import { NOW } from './fixtures.ts'

// Who works for one orchestrator, beside its conversation (`team.js`, `team-screen.js`), and every
// orchestrator in the navbar whichever project is open. Every name here is made up.

const MINUTE = 60_000
const MARKS: Record<string, string> = { need: 'needs-you', work: 'working', done: 'done' }
const row = (id: string, group: string, over: Record<string, unknown> = {}) => {
  const [project, name] = id.split('/') as [string, string]
  return {
    kind: 'task',
    key: `\u001f${id}`,
    id,
    project,
    name,
    group,
    what: 'Editing',
    at: NOW - MINUTE,
    task: { createdAt: new Date(NOW - 60 * MINUTE).toISOString(), mark: MARKS[group], can: [] },
    ...over,
  }
}
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString()
const line = (id: string, kind: string, minutes: number, over: Record<string, unknown> = {}) => ({
  id,
  kind,
  at: at(minutes),
  text: '',
  ...over,
})
const steer = (id: string, minutes: number, brief: string, outcome = 'ok') =>
  line(id, 'tool', minutes, { tool: 'tade_steer', outcome, call: { brief } })
const byId = (rows: { id: string }[]) => new Map(rows.map((one) => [one.id, one]))
const names = (rows: { name: string }[]) => rows.map((one) => one.name)
const seeing = (over: object = {}) => ({ seen: new Map(), minutes: LEAVE, now: NOW, ...over })

describe('what an agent was told', () => {
  const rows = [row('ledger/export', 'work'), row('tides/charts', 'work')]

  it('is read off a call that steers, makes or starts one', () => {
    expect(toldBy(steer('1', 1, 'ledger/export · "one file a day"'), byId(rows))).toEqual({
      row: rows[0],
      words: 'one file a day',
    })
    const made = line('2', 'tool', 1, {
      tool: 'tade_task_create',
      call: { brief: 'tides · charts · "draw the moon"' },
    })
    expect(toldBy(made, byId(rows))).toEqual({ row: rows[1], words: 'draw the moon' })
  })

  it('is nothing for another call, or an agent that is not here', () => {
    const look = line('1', 'tool', 1, { tool: 'tade_status', call: { brief: 'ledger/export' } })
    expect(toldBy(look, byId(rows))).toBeNull()
    expect(toldBy(steer('2', 1, 'ledger/gone · "hello"'), byId(rows))).toBeNull()
    expect(toldBy(line('3', 'reply', 1), byId(rows))).toBeNull()
  })
})

describe('which agents have a box', () => {
  it('is every one but queued work and a stopped agent, what is active first', () => {
    const team = teamIn(
      [
        row('ledger/a', 'done'),
        row('ledger/b', 'review'),
        row('ledger/c', 'queue'),
        row('ledger/d', 'off'),
        row('ledger/e', 'work'),
        row('ledger/f', 'need'),
        row('ledger/g', 'fail'),
      ],
      seeing(),
    )
    expect(names(team.boxes)).toEqual(['e', 'f', 'g', 'b', 'a'])
    expect(countsSaid(team).map((one) => one.said)).toEqual([
      '1 running',
      '1 needs you',
      '1 failed',
      '1 done',
    ])
  })

  it('says that nobody runs, and nothing else of nought', () => {
    expect(countsSaid(teamIn([], seeing())).map((one) => one.said)).toEqual(['0 running'])
  })

  it('lets a finished one go so long after it was seen, never one that waits for anybody', () => {
    const done = row('ledger/a', 'done', { at: NOW - 30 * MINUTE })
    const seen = new Map([[done.key, NOW - 9 * MINUTE]])
    expect(leavesAt(done, new Map(), LEAVE)).toBeNull()
    expect(leavesAt(done, seen, LEAVE)).toBe(NOW + MINUTE)
    expect(teamIn([done], seeing({ seen })).boxes).toEqual([done])
    const later = teamIn([done], seeing({ seen, now: NOW + MINUTE }))
    expect([later.boxes, later.gone]).toEqual([[], [done]])
    for (const group of ['need', 'fail', 'review', 'idle', 'work'])
      expect(leavesAt(row('ledger/a', group), seen, LEAVE), group).toBeNull()
  })

  it('keeps one that somebody has open, and every one where they are never to leave', () => {
    const done = row('ledger/a', 'done', { at: NOW - 70 * MINUTE })
    const seen = new Map([[done.key, NOW - 60 * MINUTE]])
    expect(teamIn([done], seeing({ seen })).gone).toEqual([done])
    expect(teamIn([done], seeing({ seen, open: done.key })).boxes).toEqual([done])
    expect(teamIn([done], seeing({ seen, minutes: null })).boxes).toEqual([done])
  })

  it('has gone where it finished days before anybody looked', () => {
    const done = row('ledger/a', 'done', { at: NOW - 5 * 24 * 60 * MINUTE })
    const seen = new Map([[done.key, NOW]])
    expect(teamIn([done], seeing({ seen, minutes: null })).gone).toEqual([done])
  })
})

describe('what a box says', () => {
  it('does not say one thing twice', () => {
    expect(boxSaid(row('ledger/a', 'work'))).toMatchObject({ state: 'Working', what: 'Editing' })
    expect(boxSaid(row('ledger/a', 'done', { what: 'Not running' })).what).toBe('Finished')
    expect(boxSaid(row('ledger/a', 'fail', { what: 'Failed' })).what).toBe('')
  })

  it('has the orchestrator thinking, telling, waiting for you, waiting for them, or free', () => {
    const work = row('ledger/a', 'work')
    const doing = (rows: ReturnType<typeof row>[], busy = false, lines: unknown[] = []) => {
      const { state, now } = doingOf(teamIn(rows, seeing()), lines, busy, byId(rows))
      return `${state}: ${now}`
    }
    expect(doing([work], true)).toBe('Working: Thinking')
    const call = steer('1', 1, 'ledger/a · "go on"', 'running')
    expect(doing([work], true, [call])).toBe('Working: Telling a')
    expect(doing([work, row('ledger/b', 'need')])).toBe('Needs you: b needs you')
    expect(doing([row('ledger/b', 'need'), row('ledger/c', 'need')])).toBe(
      'Needs you: b and 1 more need you',
    )
    expect(doing([work])).toBe('Waiting: Waiting for 1 agent')
    expect(doing([])).toBe('Quiet: Ready for your next message')
  })
})

describe('what a row and the head say', () => {
  it('heads it with a mark and a figure for each kind there is any of, never a 0', () => {
    const team = teamIn(
      [row('ledger/a', 'work'), row('ledger/b', 'work'), row('ledger/c', 'need')],
      seeing(),
    )
    expect(headMarks(team)).toEqual([
      { key: 'work', n: 2 },
      { key: 'need', n: 1 },
    ])
    expect(headMarks(teamIn([], seeing()))).toEqual([])
    const all = teamIn(
      [
        row('ledger/a', 'work'),
        row('ledger/b', 'need'),
        row('ledger/c', 'fail'),
        row('ledger/d', 'done'),
      ],
      seeing(),
    )
    expect(headMarks(all).map((one) => one.key)).toEqual(['work', 'need', 'fail', 'done'])
  })

  it('says what it does on its second line, else its state in a word, never nothing', () => {
    expect(lineSaid(row('ledger/a', 'work'))).toBe('Editing')
    expect(lineSaid(row('ledger/a', 'fail', { what: 'Failed' }))).toBe('Failed')
    expect(lineSaid(row('ledger/a', 'fail', { what: '' }))).toBe('Failed')
    expect(lineSaid(row('ledger/a', 'done', { what: 'Not running' }))).toBe('Finished')
    expect(lineSaid(row('ledger/a', 'need', { what: '' }))).toBe('Needs you')
  })

  it('carries tokens, worked time and key-paid money as the Agents side does, and nothing unsaid', () => {
    const spend = { tokens: 460_000, usd: 0.62, usdExact: 0.62, usdEstimated: 0, usdListed: 0 }
    const one = row('ledger/a', 'work')
    one.task = {
      ...one.task,
      vitals: { row: { spend }, worked: { ms: 200_000, unknown: false, since: NOW - 52_000 } },
    } as never
    expect(figuresOf(one, NOW)).toEqual({ tokens: '460k tok', runtime: '4m 12s · $0.62' })
    // Time it could not all count is a floor; a since that is a string is read too.
    one.task = {
      ...one.task,
      vitals: {
        row: { spend: { ...spend, usd: 0 } },
        worked: { ms: 60_000, unknown: true, since: new Date(NOW).toISOString() },
      },
    } as never
    expect(figuresOf(one, NOW)).toEqual({ tokens: '460k tok', runtime: '≥1m 00s' })
    // Nobody said: blank, never 0 tok or 0s.
    expect(figuresOf(row('ledger/b', 'work'), NOW)).toEqual({ tokens: '', runtime: '' })
    const none = row('ledger/c', 'work')
    none.task = {
      ...none.task,
      vitals: { row: { spend: { ...spend, tokens: 0, usd: 0 } } },
    } as never
    expect(figuresOf(none, NOW)).toEqual({ tokens: '', runtime: '' })
  })
})

describe('the graph over the conversation', () => {
  const from = (id: string, parent: string, kind = 'agent') => {
    const one = row(id, 'work')
    one.task = { ...one.task, origin: { kind, name: parent } } as never
    return one
  }
  const at = (graph: ReturnType<typeof graphOf>, name: string) => {
    const cell = graph.cells.find((one) => one.row.name === name)
    if (cell === undefined) throw new Error(`no ${name}`)
    return cell
  }

  it('hangs an agent under the one that is recorded as having made it, and only there', () => {
    const rows = [
      row('ledger/a', 'work'),
      from('ledger/b', 'ledger/a'),
      from('ledger/c', 'ledger/gone'),
      from('ledger/d', 'orchestrator', 'orchestrator'),
    ]
    expect(parentOf(rows[1], byId(rows))).toBe(rows[0])
    expect(parentOf(rows[2], byId(rows))).toBeNull()
    expect(parentOf(rows[3], byId(rows))).toBeNull()
    const graph = graphOf(rows, 700)
    expect(at(graph, 'b').y).toBe(at(graph, 'a').y + CELL.high + CELL.gap)
    expect(at(graph, 'b').x).toBe(at(graph, 'a').x)
    expect(at(graph, 'c').y).toBe(at(graph, 'a').y)
    // What is sent to it goes by its parent's own way.
    expect(graph.ways.get(rows[1]!.key)?.at(-1)).toEqual([at(graph, 'b').x, at(graph, 'b').y])
  })

  it('draws every agent once where two are recorded as each other’s', () => {
    const rows = [from('ledger/a', 'ledger/b'), from('ledger/b', 'ledger/a')]
    expect(graphOf(rows, 700).cells).toHaveLength(2)
  })

  it('wraps onto further lines, inside its room, with no two in one place', () => {
    const rows = Array.from({ length: 13 }, (_, n) => row(`ledger/a${n}`, 'work'))
    for (const room of [280, 366, 720, 1200]) {
      const graph = graphOf(rows, room)
      expect(graph.cells).toHaveLength(13)
      expect(new Set(graph.cells.map((one) => `${one.x},${one.y}`)).size).toBe(13)
      for (const { x } of graph.cells) {
        expect(x - graph.wide / 2).toBeGreaterThanOrEqual(0)
        expect(x + graph.wide / 2).toBeLessThanOrEqual(room)
      }
      // No line runs through a name or a circle of another row.
      for (const line of graph.lines.filter((one) => one.w > 2))
        for (const { y } of graph.cells)
          expect(line.y >= y + CELL.high || line.y + line.h <= y).toBe(true)
    }
    expect(graphOf([], 700)).toMatchObject({ cells: [], lines: [], high: 0 })
  })

  it('is one line where nobody is at work', () => {
    expect(isActive(teamIn([], seeing()))).toBe(false)
    expect(isActive(teamIn([row('ledger/a', 'idle'), row('ledger/b', 'review')], seeing()))).toBe(
      false,
    )
    expect(isActive(teamIn([row('ledger/a', 'idle'), row('ledger/b', 'work')], seeing()))).toBe(
      true,
    )
  })
})

describe('what goes along the wires', () => {
  const work = row('ledger/a', 'work')
  const old = [line('1', 'asked', 5), steer('2', 4, 'ledger/a · "old"')]

  it('is what was said since the last look, and never what was there already', () => {
    const was = momentOf([work], old)
    expect(flightsIn(was, [work], old)).toEqual([])
    const lines = [...old, line('3', 'asked', 2), steer('4', 1, 'ledger/a · "new"')]
    expect(flightsIn(was, [work], [...lines, line('5', 'reply', 0)])).toEqual([
      { from: 'you', to: 'tade', tone: 'you' },
      { from: 'tade', to: work.key, tone: 'tade' },
      { from: 'tade', to: 'you', tone: 'tade' },
    ])
    // Read back from before, or numbered anew by a Tade started again, it is not news.
    expect(flightsIn(was, [work], [...old, line('0', 'asked', 90)])).toEqual([])
  })

  it('is an answer once, when it is whole', () => {
    const half = [...old, line('3', 'reply', 1, { streaming: true })]
    expect(flightsIn(momentOf([work], old), [work], half)).toEqual([])
    const whole = [...old, line('3', 'reply', 1)]
    expect(flightsIn(momentOf([work], half), [work], whole)).toHaveLength(1)
    expect(flightsIn(momentOf([work], whole), [work], whole)).toEqual([])
  })

  it('is a question, a failure or a finish back, and a new agent out', () => {
    const was = momentOf([work], [])
    for (const [group, tone] of [
      ['need', 'need'],
      ['fail', 'fail'],
      ['done', 'done'],
    ] as const)
      expect(flightsIn(was, [row('ledger/a', group)], [])).toEqual([
        { from: work.key, to: 'tade', tone },
      ])
    const fresh = row('ledger/new', 'work')
    expect(flightsIn(was, [work, fresh], [])).toEqual([
      { from: 'tade', to: fresh.key, tone: 'tade' },
    ])
    const rested = momentOf([row('ledger/a', 'done')], [])
    expect(flightsIn(rested, [row('ledger/a', 'idle')], [])).toEqual([])
  })
})

describe('what is kept on the device', () => {
  it('is how long they stay and when each was seen, and where it starts for anything else', () => {
    expect(teamKeptIn('{"minutes":30,"seen":{"a":5,"b":"x"}}')).toEqual({
      minutes: 30,
      seen: new Map([['a', 5]]),
    })
    expect(teamKeptIn('{"minutes":null}').minutes).toBeNull()
    for (const text of [null, 'no', '7', 'null', '{"minutes":7}'])
      expect(teamKeptIn(text), String(text)).toEqual({ minutes: LEAVE, seen: new Map() })
  })
})

const TALKS = [
  { id: null, name: 'Tade', projects: ['notebook'], on: true, busy: false, fresh: false },
  { id: 'northwind', name: 'Northwind', projects: ['ledger'], on: false, busy: true, fresh: false },
]

describe('who there is to talk to', () => {
  const rows = [row('ledger/a', 'need'), row('notebook/b', 'work'), row('stray/c', 'work')]

  it('is every orchestrator with its own agents counted, and a project of nobody’s is Tade’s', () => {
    expect(names(rowsOfTalk(rows, TALKS, 'northwind'))).toEqual(['a'])
    expect(names(rowsOfTalk(rows, TALKS, null))).toEqual(['b', 'c'])
    const [tade, northwind] = tadesOf(TALKS, rows, false, 'laptop')
    // Each says where it runs, so Tade is never read as a Tade Server named `tade`.
    expect(tade?.said).toBe('Tade 2 running, orchestrator on laptop')
    expect(northwind?.said).toBe('Northwind 1 waiting, orchestrator on laptop')
    expect([tade?.running, tade?.waiting, northwind?.running, northwind?.waiting]).toEqual([
      2, 0, 0, 1,
    ])
  })

  it('never says the machine’s count again under the orchestrator that has every agent', () => {
    // On one machine every agent is Tade's too: `12 run` under laptop and under Tade said nothing.
    const all = [row('notebook/a', 'work'), row('notebook/b', 'work'), row('stray/c', 'need')]
    expect(tadesOf([], all).map((one) => [one.tip, one.tipTone])).toEqual([['waiting', 'waiting']])
    expect(tadesOf([], [row('notebook/a', 'work')], true)[0]?.tip).toBe('thinking')
    expect(tadesOf([], [row('notebook/a', 'work')])[0]?.tip).toBe('idle')
    // A company's, with some of them, has a count of its own; never a nought.
    const some = [row('ledger/a', 'work'), row('notebook/b', 'work'), row('notebook/c', 'work')]
    const [tade, northwind] = tadesOf(TALKS, some)
    expect([tade?.tip, northwind?.tip]).toEqual(['2 running', '1 running'])
  })

  it('is one, over every agent, where there is one', () => {
    expect(tadesOf([], rows).map((one) => [one.name, one.on])).toEqual([['Tade', true]])
    expect(rowsOfTalk(rows, [], null)).toEqual(rows)
  })
})

const KEPT = [
  'document',
  'matchMedia',
  'localStorage',
  'addEventListener',
  'requestAnimationFrame',
] as const
const was = KEPT.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

describe('on the page', () => {
  beforeEach(() => {
    const kept = new Map<string, string>()
    put('document', new StillDocument())
    put('addEventListener', () => {})
    put('requestAnimationFrame', (run: () => void) => {
      run()
      return 0
    })
    put('matchMedia', (query: string) => ({ matches: !query.includes('max-width') }))
    put('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    })
  })
  afterEach(() => {
    for (const [name, value] of was)
      if (value === undefined) Reflect.deleteProperty(globalThis, name)
      else Object.defineProperty(globalThis, name, value)
  })

  it('lists no orchestrator on the rail where no machine is drawn to stand under', () => {
    const ctx = { screen: () => {}, inbox: () => {}, talkWith: () => {} }
    const rail = railOf(ctx)
    const face = inboxFace({ total: 0, unseen: 0, tade: 0 })
    rail.update([], face, false, false)
    expect((rail.node as StillElement).querySelector('.rail-tade, .rail-tades')).toBeNull()
    expect((rail.node as StillElement).querySelector('.rail-pages')).toBeNull()
    expect((rail.node as StillElement).children.at(-1)?.getAttribute('class')).toBe('rail-tiles')
    // Each still counts its own, which its tab says (`talks.js`'s `tabsOf`).
    const rows = [row('ledger/a', 'need')]
    expect(tadesOf(TALKS, rows).map((one) => one.waiting)).toEqual([0, 1])
  })

  it('is a two-line row an agent: a tap opens it, and ⋯ is its menu, where Stop and Remove are', () => {
    const ctx = {
      session: () => ({ device: 'dev_7f3a9c21', acting: true }),
      paint: () => {},
      now: () => NOW,
    }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const talk = {
      type: () => {},
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => [],
      store: (one: unknown) => one,
    }
    const pane = { rowQuick: vi.fn(), rowMenu: vi.fn() }
    const team = teamOn(ctx, node, talk, null, pane)
    const store = Object.assign(emptyStore(), { had: true })
    const working = row('ledger/a', 'work')
    working.task = {
      ...working.task,
      vitals: {
        row: {
          spend: { tokens: 460_000, usd: 0.62, usdExact: 0.62, usdEstimated: 0, usdListed: 0 },
        },
        worked: { ms: 252_000, unknown: false, since: null },
      },
    } as never
    team.look({ on: true, rows: [working], store, now: NOW })
    const box = node.querySelector('.team-agent') as StillElement
    // Line one: its mark, name, project and tokens; line two: what it does, its time and money.
    expect(box.querySelector('.ag-1 b')?.textContent).toBe('a')
    expect(box.querySelector('.team-project')?.textContent).toBe('ledger')
    expect(box.querySelector('.ag-t')?.textContent).toBe('460k tok')
    expect(box.querySelector('.ag-w')?.textContent).toBe('Editing')
    expect(box.querySelector('.ag-r')?.textContent).toBe('4m 12s · $0.62')
    expect(box.querySelector('.team-row')?.getAttribute('href')).toContain('ledger/a')
    // No row of presses on it: its menu is ⋯, the sidebar's own.
    const presses = box.querySelectorAll('button') as StillElement[]
    expect(presses.map((one) => one.getAttribute('aria-label'))).toEqual(['More about a'])
    presses[0]?.dispatchEvent(new StillEvent('click'))
    expect(pane.rowMenu.mock.lastCall?.[0]).toBe(working)
    expect(pane.rowQuick).not.toHaveBeenCalled()
    // Removed with its Undo still held, it has no row, as it has none in the sidebar.
    leaving.add(working.key)
    team.look({ on: true, rows: [working], store, now: NOW })
    leaving.delete(working.key)
    expect(node.querySelectorAll('.team-agent')).toHaveLength(0)
  })

  it('opens an agent’s own box on its circle, with what it said, and sends as its page does', async () => {
    const ctx = {
      session: () => ({ device: 'dev_7f3a9c21', acting: true }),
      paint: () => {},
      now: () => NOW,
    }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    let graph: StillElement | null = null
    const talk = {
      type: () => {},
      here: () => true,
      over: (one: StillElement) => {
        graph = one
      },
      through: (does: () => void) => does(),
      shown: () => [],
      store: (one: unknown) => one,
    }
    const say = vi.fn(async () => ({ ok: true }))
    const keep = vi.fn()
    const box = {
      asleep: () => null,
      goes: (words: string) => ({ goes: words !== '', said: '' }),
      words: () => '',
      keep,
      say,
    }
    const pane = { rowMenu: vi.fn(), boxFor: async () => box }
    const team = teamOn(ctx, node, talk, null, pane)
    const store = Object.assign(emptyStore(), { had: true })
    const done = row('ledger/a', 'done')
    done.task = {
      ...done.task,
      can: [{ verb: 'steer', how: 'now' }],
      cannot: [],
      finishSaid: { words: 'The export is one file a day.', more: false },
    } as never
    const look = (rows: unknown[], over = {}) =>
      team.look({ on: true, rows, store, now: NOW, ...over })
    look([done])
    const all = () => graph as unknown as StillElement
    const press = all().querySelector('.tg-press') as StillElement
    expect(press.getAttribute('aria-label')).toBe('Message a, Done')
    press.dispatchEvent(new StillEvent('click'))
    await vi.waitFor(() =>
      expect(all().querySelector('.tg-words')?.textContent).toBe('The export is one file a day.'),
    )
    const input = all().querySelector('.tg-field textarea') as StillElement
    input.value = 'and its totals'
    input.dispatchEvent(new StillEvent('input'))
    expect(keep).toHaveBeenCalledWith(done.key, 'and its totals')
    ;(all().querySelector('.tg-say') as StillElement).dispatchEvent(new StillEvent('submit'))
    await vi.waitFor(() => expect(input.value).toBe(''))
    expect(say).toHaveBeenCalledWith(done, 'and its totals', expect.anything())
    // Gone from the machine, its box goes with it, and the graph is one line.
    look([])
    expect(all().querySelector('.tg-say')).toBeNull()
    expect((all().querySelector('.tg-body') as unknown as { hidden: boolean }).hidden).toBe(true)
    // Docked at a side it is drawn too; along the bottom it is not.
    look([done], { on: false, side: true })
    expect((all() as unknown as { hidden: boolean }).hidden).toBe(false)
    look([done], { on: false })
    expect((all() as unknown as { hidden: boolean }).hidden).toBe(true)
  })

  it('hides the graph with no agents, even while Tade answers, and shows it with one', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    let graph: StillElement | null = null
    const talk = {
      type: () => {},
      here: () => true,
      over: (one: StillElement) => {
        graph = one
      },
      through: (does: () => void) => does(),
      shown: () => [],
      store: (one: unknown) => one,
    }
    const pane = { rowMenu: vi.fn(), rowQuick: vi.fn() }
    const team = teamOn(ctx, node, talk, null, pane)
    const store = Object.assign(emptyStore(), { had: true })
    const look = (rows: ReturnType<typeof row>[]) => team.look({ on: true, rows, store, now: NOW })
    const hidden = () => (graph as unknown as { hidden: boolean }).hidden

    look([])
    expect(hidden()).toBe(true)
    look([row('ledger/a', 'work')])
    expect(hidden()).toBe(false)
    look([])
    expect(hidden()).toBe(true)

    const call = steer('1', 1, 'ledger/a · "go on"', 'running')
    store.rows.chat.set(call.id, call)
    store.you = { talk: { busy: true } }
    look([])
    expect(hidden()).toBe(true)
    look([row('ledger/a', 'work')])
    expect(hidden()).toBe(false)
  })

  it('moves its top-bar slot before the flexible project row', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const dom = new StillDocument()
    const top = dom.createElement('header') as unknown as StillElement
    const projects = dom.createElement('div') as unknown as StillElement
    projects.className = 'top-tabs'
    const slot = dom.createElement('div') as unknown as StillElement
    slot.className = 'top-team'
    const find = dom.createElement('button') as unknown as StillElement
    find.className = 'find-press'
    top.append(projects, slot, find)
    const node = dom.createElement('aside') as unknown as StillElement
    const talk = {
      type: () => {},
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => [],
      store: (one: unknown) => one,
    }

    teamOn(ctx, node, talk, slot)

    expect(top.children.map((one) => one.className)).toEqual(['top-team', 'top-tabs', 'find-press'])
    expect((slot as unknown as { hidden: boolean }).hidden).toBe(true)
  })

  it('heads it in one line with no nought, and lets finished ones go to a count', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const type = vi.fn()
    const own = [
      { ...TALKS[0], on: false },
      { ...TALKS[1], on: true },
    ]
    const talk = {
      type,
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => own,
      store: (one: unknown) => one,
    }
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const team = teamOn(ctx, node, talk, slot)
    const store = Object.assign(emptyStore(), { had: true })
    // Another orchestrator's agent among them, which has no row here.
    const rows = [row('ledger/a', 'work'), row('ledger/b', 'done'), row('notebook/c', 'work')]
    team.look({ on: true, rows, store, now: NOW })
    expect(node.querySelectorAll('.team-agent')).toHaveLength(2)
    const head = node.querySelector('.team-boss') as StillElement
    expect(head.querySelector('.team-counts')?.textContent).toBe('⠿working1✓finished1')
    expect(head.querySelector('.team-state')?.textContent).toBe('Waiting')
    // The top bar is the project tabs' own component: the selected one opens the team.
    const bar = slot.querySelector('.team-talks-wrap') as StillElement
    const press = slot.querySelector('.team-talks .ptab.on') as StillElement
    expect((bar as unknown as { hidden: boolean }).hidden).toBe(false)
    expect((slot as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(press.querySelector('.ptab-name')?.textContent).toBe('Northwind')
    expect(press.querySelector('.ptab-n')?.textContent).toBe('⠿1')
    expect(press.title).toBe('Northwind, 1 running, selected; open who is working')
    expect((node as unknown as { hidden: boolean }).hidden).toBe(true)
    press.dispatchEvent(new StillEvent('click'))
    expect((node as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(press.getAttribute('aria-expanded')).toBe('true')
    head.dispatchEvent(new StillEvent('click'))
    expect(type).toHaveBeenCalled()

    // Ten minutes on, the finished one is a count, and a press brings it back.
    team.look({ on: true, rows, store, now: NOW + 11 * MINUTE })
    expect(node.querySelectorAll('.team-agent')).toHaveLength(1)
    expect(node.querySelector('.team-foot')?.textContent).toContain('1 finished earlier')
    ;(node.querySelector('.team-foot .btn') as StillElement).dispatchEvent(new StillEvent('click'))
    team.look({ on: true, rows, store, now: NOW + 11 * MINUTE })
    expect(node.querySelectorAll('.team-agent')).toHaveLength(2)
    team.look({ on: false, rows, store, now: NOW })
    expect((node as unknown as { hidden: boolean }).hidden).toBe(true)
    expect((bar as unknown as { hidden: boolean }).hidden).toBe(true)
    expect((slot as unknown as { hidden: boolean }).hidden).toBe(true)
  })

  it('keeps its To-do and Documents beside the tabs on a desk, and under its name where the row is narrow', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const own = [{ ...TALKS[0], on: true }]
    const talk = {
      type: () => {},
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => own,
      store: (one: unknown) => one,
    }
    const team = teamOn(ctx, node, talk, slot)
    const store = Object.assign(emptyStore(), { had: true })
    const look = () => team.look({ on: true, rows: [], store, now: NOW })
    const counts = () => [slot, node].map((one) => one.querySelectorAll('.team-todos').length)
    look()
    expect(counts()).toEqual([2, 0])
    put('matchMedia', () => ({ matches: true }))
    look()
    expect(counts()).toEqual([0, 2])
    put('matchMedia', () => ({ matches: false }))
    look()
    expect(counts()).toEqual([2, 0])
  })

  it('switches on another tab in one press, then opens the team on the selected tab', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const own = [
      { ...TALKS[0], on: true },
      { ...TALKS[1], on: false },
    ]
    const pick = vi.fn()
    const talk = {
      type: () => {},
      pick,
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => own,
      store: (one: unknown) => one,
    }
    const team = teamOn(ctx, node, talk, slot)
    const store = Object.assign(emptyStore(), { had: true })
    const rows = [row('notebook/a', 'work'), row('ledger/b', 'work'), row('ledger/c', 'need')]
    team.look({ on: true, rows, store, now: NOW })
    const tabs = slot.querySelectorAll('.team-talks .ptab') as StillElement[]
    expect(tabs.map((one) => one.querySelector('.ptab-name')?.textContent)).toEqual([
      'Tade',
      'Northwind',
    ])
    expect(tabs.map((one) => one.querySelector('.ptab-n')?.textContent)).toEqual(['⠿1', '⠿1!1'])
    expect(tabs[1]?.title).toBe('Switch to Northwind, 1 running, 1 waiting')
    expect(tabs[0]?.querySelector('.pdot')?.getAttribute('class')).toContain('pdot accent-')
    expect(tabs[0]?.getAttribute('aria-current')).toBe('page')
    tabs[1]?.dispatchEvent(new StillEvent('click'))
    expect(pick).toHaveBeenCalledWith('northwind')
    expect((node as unknown as { hidden: boolean }).hidden).toBe(true)

    own[0]!.on = false
    own[1]!.on = true
    team.look({ on: true, rows, store, now: NOW })
    const selected = slot.querySelector('.team-talks .ptab.on') as StillElement
    expect(selected.querySelector('.ptab-name')?.textContent).toBe('Northwind')
    selected.dispatchEvent(new StillEvent('click'))
    expect((node as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(pick).toHaveBeenCalledTimes(1)
  })

  it('keeps the selected tab and a ▾ when the row does not fit, listing the others as tabs', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const pick = vi.fn()
    const talk = {
      type: () => {},
      pick,
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => TALKS,
      store: (one: unknown) => one,
    }
    const team = teamOn(ctx, node, talk, slot)
    const tabRow = slot.querySelector('.team-talks .ptabs-row') as StillElement
    Object.defineProperties(tabRow, {
      scrollWidth: { value: 500 },
      clientWidth: { value: 200 },
    })
    team.look({
      on: true,
      rows: [row('notebook/a', 'work')],
      store: Object.assign(emptyStore(), { had: true }),
      now: NOW,
    })
    const bar = slot.querySelector('.team-talks-wrap') as StillElement
    const more = slot.querySelector('.team-talk-more') as StillElement
    const menu = slot.querySelector('.team-talk-menu') as StillElement
    expect(bar.classList.contains('is-compact')).toBe(true)
    expect((more as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(menu.querySelectorAll('.ptab')).toHaveLength(1)
    expect(menu.querySelector('.ptab-name')?.textContent).toBe('Northwind')
    more.dispatchEvent(new StillEvent('click'))
    expect((menu as unknown as { hidden: boolean }).hidden).toBe(false)
    ;(menu.querySelector('.ptab') as StillElement).dispatchEvent(new StillEvent('click'))
    expect(pick).toHaveBeenCalledWith('northwind')
    expect((menu as unknown as { hidden: boolean }).hidden).toBe(true)
  })

  it('has one tab with no nought where nobody works, and it still opens the panel', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const talk = {
      type: () => {},
      here: () => true,
      over: () => {},
      through: (does: () => void) => does(),
      shown: () => [],
      store: (one: unknown) => one,
    }
    const team = teamOn(ctx, node, talk, slot)
    team.look({ on: true, rows: [], store: Object.assign(emptyStore(), { had: true }), now: NOW })
    const bar = slot.querySelector('.team-talks-wrap') as unknown as { hidden: boolean }
    const press = slot.querySelector('.team-talks .ptab.on') as StillElement
    expect(bar.hidden).toBe(false)
    expect(press.querySelector('.ptab-name')?.textContent).toBe('Tade')
    expect(press.querySelector('.ptab-n')?.textContent).toBe('')
    expect(slot.querySelector('.team-talk-more')?.hidden).toBe(true)
    press.dispatchEvent(new StillEvent('click'))
    expect((node as unknown as { hidden: boolean }).hidden).toBe(false)
  })
})
