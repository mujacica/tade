import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { leaving } from '../src/assets/next/agent-lifecycle.js'
import { inboxFace, railOf } from '../src/assets/next/rail.js'
import { rowsOfTalk, tadesOf } from '../src/assets/next/talks.js'
import {
  boxSaid,
  countsSaid,
  doingOf,
  flightsIn,
  LEAVE,
  leavesAt,
  momentOf,
  TOLD_MOST,
  teamIn,
  toldBy,
  toldSaid,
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

  it('is its start on a closed box, saying it is cut, and all of it on an open one', () => {
    const long = 'a'.repeat(TOLD_MOST + 40)
    expect(toldSaid(long, false)).toBe(`${'a'.repeat(TOLD_MOST - 1)}…`)
    expect(toldSaid(long, true)).toBe(long)
    expect(toldSaid('short', false)).toBe('short')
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

const KEPT = ['document', 'matchMedia', 'localStorage', 'addEventListener'] as const
const was = KEPT.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

describe('on the page', () => {
  beforeEach(() => {
    const kept = new Map<string, string>()
    put('document', new StillDocument())
    put('addEventListener', () => {})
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

  it('names every orchestrator on the rail, the one in front lit, and a press opens it', () => {
    const chosen: unknown[] = []
    const ctx = { screen: () => {}, inbox: () => {}, talkWith: (id: unknown) => chosen.push(id) }
    const rail = railOf(ctx)
    const face = inboxFace({ total: 0, unseen: 0, tade: 0 })
    const rows = [row('ledger/a', 'need')]
    rail.update([], face, false, false, { tades: tadesOf(TALKS, rows), on: true })
    const tiles = (rail.node as StillElement).querySelectorAll('.rail-tade')
    expect(tiles.map((one) => one.getAttribute('aria-current'))).toEqual(['page', null])
    // Under the machines, at the rail's foot.
    const kids = (rail.node as StillElement).children
    expect(kids.at(-1)?.getAttribute('class')).toBe('rail-tades')
    tiles[1]?.dispatchEvent(new StillEvent('click'))
    expect(chosen).toEqual(['northwind'])
    // On another screen all of them are still there, and none is the page.
    rail.update([], face, true, false, { tades: tadesOf(TALKS, rows), on: false })
    const after = (rail.node as StillElement).querySelectorAll('.rail-tade')
    expect(after.map((one) => one.getAttribute('aria-current'))).toEqual([null, null])
  })

  it('opens, stops, starts and removes an agent from its box, as its row in the sidebar does', () => {
    const ctx = {
      session: () => ({ device: 'dev_7f3a9c21', acting: true }),
      paint: () => {},
      now: () => NOW,
    }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const talk = { type: () => {}, here: () => true, shown: () => [], store: (one: unknown) => one }
    const pane = { rowQuick: vi.fn(), rowMenu: vi.fn() }
    const team = teamOn(ctx, node, talk, null, pane)
    const store = Object.assign(emptyStore(), { had: true })
    const may = (...verbs: string[]) => {
      const one = row('ledger/a', 'work')
      one.task = { ...one.task, can: verbs.map((verb) => ({ verb, how: 'now' })) } as never
      return one
    }
    const working = may('stop', 'remove')
    team.look({ on: true, rows: [working], store, now: NOW })
    const box = node.querySelector('.team-agent') as StillElement
    const buttons = () => box.querySelectorAll('.team-acts button') as (StillElement & any)[]
    const offered = () =>
      buttons()
        .filter((one) => !one.hidden)
        .map((one) => one.getAttribute('aria-label'))
    expect(offered()).toEqual(['Stop a', 'Remove a', 'More about a'])
    expect(box.querySelector('.team-open')?.getAttribute('href')).toContain('ledger/a')
    const [stop, start, remove, more] = buttons()
    stop?.dispatchEvent(new StillEvent('click'))
    expect(pane.rowQuick).toHaveBeenLastCalledWith(working, { verb: 'stop', word: 'Stop' }, stop)
    remove?.dispatchEvent(new StillEvent('click'))
    expect(pane.rowQuick.mock.lastCall?.[1]).toEqual({ verb: 'remove', word: 'Remove' })
    more?.dispatchEvent(new StillEvent('click'))
    expect(pane.rowMenu.mock.lastCall?.[0]).toBe(working)

    // Stopped, it is started again; one it may do nothing to is opened all the same.
    team.look({ on: true, rows: [may('start')], store, now: NOW })
    expect(offered()).toEqual(['Start a', 'More about a'])
    start?.dispatchEvent(new StillEvent('click'))
    expect(pane.rowQuick.mock.lastCall?.[1]).toEqual({ verb: 'start', word: 'Start' })
    // Removed with its Undo still held, it has no box, as it has no row.
    leaving.add(working.key)
    team.look({ on: true, rows: [working], store, now: NOW })
    leaving.delete(working.key)
    expect(node.querySelectorAll('.team-agent')).toHaveLength(0)
  })

  it('has a box for each agent, and says what is typed in one to that agent', async () => {
    const asked: { path: string; body: unknown }[] = []
    const ctx = {
      ask: async (_method: string, path: string, body: unknown) => {
        asked.push({ path, body })
        return { status: 200, body: { did: true, rev: 'r2', said: 'Told it.' } }
      },
      session: () => ({ device: 'dev_7f3a9c21', acting: true }),
      revOf: () => 7,
      sentence: () => '',
      announce: () => {},
      paint: () => {},
      now: () => NOW,
    }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const type = vi.fn()
    const own = [
      { ...TALKS[0], on: false },
      { ...TALKS[1], on: true },
    ]
    const talk = { type, here: () => true, shown: () => own, store: (one: unknown) => one }
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const team = teamOn(ctx, node, talk, slot)
    const mine = row('ledger/a', 'work')
    mine.task = { ...mine.task, rev: 'r1', can: [{ verb: 'steer', how: 'next-turn' }] } as never
    const store = Object.assign(emptyStore(), { had: true })
    // Another orchestrator's agent among them, which has no box here.
    const rows = [mine, row('ledger/b', 'done'), row('notebook/c', 'work')]
    team.look({ on: true, rows, store, now: NOW })
    const boxes = node.querySelectorAll('.team-agent')
    expect(boxes).toHaveLength(2)
    expect(node.querySelector('.team-boss')?.textContent).toContain('1 running')
    // In the top bar, a press that says it calmly: the letter and one running, never a nought.
    const press = slot.querySelector('.team-press') as StillElement
    expect((press as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(press.querySelector('.team-press-n')?.textContent).toBe('⠿working1')
    expect(press.title).toBe('Northwind: Waiting, 1 running')
    expect((node as unknown as { hidden: boolean }).hidden).toBe(true)
    press.dispatchEvent(new StillEvent('click'))
    expect((node as unknown as { hidden: boolean }).hidden).toBe(false)
    expect(press.getAttribute('aria-expanded')).toBe('true')
    ;(node.querySelector('.team-boss') as StillElement).dispatchEvent(new StillEvent('click'))
    expect(type).toHaveBeenCalled()

    const [first] = boxes as [StillElement]
    ;(first.querySelector('.team-head') as StillElement).dispatchEvent(new StillEvent('click'))
    const input = first.querySelector('textarea') as unknown as { value: string }
    input.value = 'one file a day'
    ;(first.querySelector('form') as StillElement).dispatchEvent(new StillEvent('submit'))
    await expect.poll(() => first.querySelector('.team-came')?.textContent).toBe('Told it.')
    expect(asked[0]).toMatchObject({ path: '/api/act/steer', body: { said: 'one file a day' } })
    expect(input.value).toBe('')
    team.look({ on: true, rows, store, now: NOW })
    expect(first.querySelector('.team-told')?.textContent).toBe('You: one file a day')

    // Ten minutes on it is one line, and a press brings it back.
    team.look({ on: true, rows, store, now: NOW + 11 * MINUTE })
    expect(node.querySelectorAll('.team-agent')).toHaveLength(1)
    expect(node.querySelector('.team-foot')?.textContent).toContain('1 finished earlier')
    ;(node.querySelector('.team-foot .btn') as StillElement).dispatchEvent(new StillEvent('click'))
    team.look({ on: true, rows, store, now: NOW + 11 * MINUTE })
    expect(node.querySelectorAll('.team-agent')).toHaveLength(2)
    team.look({ on: false, rows, store, now: NOW })
    expect((node as unknown as { hidden: boolean }).hidden).toBe(true)
    expect((press as unknown as { hidden: boolean }).hidden).toBe(true)
  })

  it('has no press in the top bar where nobody works and nothing is being said', () => {
    const ctx = { session: () => ({}), paint: () => {}, now: () => NOW }
    const node = new StillDocument().createElement('aside') as unknown as StillElement
    const slot = new StillDocument().createElement('div') as unknown as StillElement
    const talk = { type: () => {}, here: () => true, shown: () => [], store: (one: unknown) => one }
    const team = teamOn(ctx, node, talk, slot)
    team.look({ on: true, rows: [], store: Object.assign(emptyStore(), { had: true }), now: NOW })
    const press = slot.querySelector('.team-press') as unknown as { hidden: boolean }
    expect(press.hidden).toBe(true)
  })
})
