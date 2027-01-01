import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COPY, planLayoutSource } from '../scripts/plan-layout.ts'
import { StillDocument } from '../scripts/still-dom.ts'
import { agentsView, tabsView } from '../src/assets/next/agents.js'
import { HOME, pathOf, placeOf, planPlace } from '../src/assets/next/place.js'
import {
  CARD_KEEP,
  CARD_MOST,
  cardsOf,
  LANES,
  lineIn,
  pictureOf,
  planIn,
  RAIL,
  stepsOf,
} from '../src/assets/next/plan-picture.js'
import { agent, only, ready, waits } from './desk-plan-world.ts'
import { NOW } from './fixtures.ts'

// A project's plan on the page (`plan-picture.js`), over rows put through the projection a phone
// gets: what is in it, its steps and lines, and how it opens. That it is the window's own plan is
// `packages/app/test/plan-page.test.ts`.

const nameOf = (id: string) => id.slice(id.indexOf('/') + 1)
const names = (steps: string[][]) => steps.map((ids) => ids.map(nameOf))
type Card = ReturnType<typeof cardsOf>[number]
/** A card's rows, each by its name, or by how many it folds. */
const rowsOf = (card: Card | undefined) =>
  (card?.rows ?? []).map((row) => (row.box === null ? row.of.length : nameOf(row.id)))
const planned = (...of: Parameters<typeof only>) => planIn(only(...of).rows, 'app', NOW)
const fan = (n: number) => [
  ready('first'),
  ...Array.from({ length: n }, (_, i) => waits(`w${i}`, ['first'])),
]

describe('what is in a plan', () => {
  it('lays it out by the core’s own file, copied', () => {
    // If this fails: `node packages/web/scripts/plan-layout.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(planLayoutSource())
  })

  it('has nothing where nothing waits, and leaves out what is outside every wait', () => {
    expect(planned([ready('a')], [agent('b')]).boxes).toEqual([])
    expect(names(stepsOf(planned([ready('a'), waits('b', ['a']), ready('lonely')])))).toEqual([
      ['a'],
      ['b'],
    ])
  })

  it('keeps the links of work that started', () => {
    const plan = planned([waits('d', ['c'])], [agent('a'), agent('b', ['a']), agent('c', ['b'])])
    expect(names(stepsOf(plan))).toEqual([['a'], ['b'], ['c'], ['d']])
    expect(plan.waits.find((one) => one.to === 'app/b')?.why).toBe('after a')
  })

  it('gives a task of another project a box that names it, and a missing one none', () => {
    const plan = planned([
      {
        task: 'app/after',
        state: { kind: 'waiting' as const, on: ['api/paging', 'app/gone'] },
        waitsOn: [
          { task: 'api/paging', why: 'the list needs it' },
          { task: 'app/gone', why: '' },
        ],
      },
    ])
    expect(plan.boxes.map((box) => [box.id, box.other, box.name])).toEqual([
      ['app/after', '', 'After'],
      ['api/paging', 'api', 'Paging'],
    ])
    expect(plan.waits).toHaveLength(1)
  })
})

describe('what a task is called and how it stands', () => {
  const box = (plan: ReturnType<typeof planned>, id: string) =>
    plan.boxes.find((one) => one.id === id)

  it('reads by its title, or by its name in words, never by its id', () => {
    const plan = planned(
      [waits('threads-question_and-updates', ['map'])],
      [agent('map', [], { title: 'Project map in apps' })],
    )
    expect(plan.boxes.map((one) => one.name).sort()).toEqual([
      'Project map in apps',
      'Threads question and updates',
    ])
  })

  it('is next once all it waits for has started, and queued behind what has not', () => {
    const plan = planned(
      [waits('b', ['a']), waits('c', ['b']), waits('d', ['a', 'b'])],
      [agent('a')],
    )
    expect(['a', 'b', 'c', 'd'].map((id) => box(plan, `app/${id}`)?.word)).toEqual([
      'Working',
      'Next',
      'Queued',
      'Queued',
    ])
  })

  it('says another project’s queued task is queued, never idle or stopped', () => {
    const { rows } = only([waits('b', ['a'])], [agent('a', [], { state: 'queued', mark: 'idle' })])
    expect(box(planIn(rows, 'app', NOW), 'app/a')).toMatchObject({ queued: true, mark: 'queue' })
  })

  it('has on a project’s page what waits on nothing as well', () => {
    const { rows } = only([ready('a'), waits('b', ['a']), ready('lonely')], [agent('busy')])
    const ids = (all: boolean) => planIn(rows, 'app', NOW, null, all).boxes.map((one) => one.id)
    expect(ids(false)).toHaveLength(2)
    expect(ids(true).sort()).toEqual(['app/a', 'app/b', 'app/busy', 'app/lonely'])
  })
})

describe('its cards', () => {
  it('is a card a chain, each task under what it waits for, and the loose ones together', () => {
    const { rows } = only(
      [
        ready('a'),
        waits('b', ['a']),
        waits('c', ['b']),
        ready('x'),
        waits('y', ['x']),
        ready('one'),
      ],
      [agent('two')],
    )
    const cards = cardsOf(planIn(rows, 'app', NOW, null, true))
    expect(cards.map(rowsOf)).toEqual([
      ['two', 'one'],
      ['a', 'b', 'c'],
      ['x', 'y'],
    ])
  })

  it('draws no wait the chain already says', () => {
    const [card] = cardsOf(planned([ready('a'), waits('b', ['a']), waits('c', ['b', 'a'])]))
    expect(card?.lines.map((one) => [one.from, one.to])).toEqual([
      [0, 1],
      [1, 2],
    ])
  })

  it('folds a long one to what is worth seeing and a count, and opens it', () => {
    expect(rowsOf(cardsOf(planned(fan(CARD_MOST - 1)))[0])).toHaveLength(CARD_MOST)
    const plan = planned(fan(20))
    const [card] = cardsOf(plan)
    expect(rowsOf(card)).toHaveLength(CARD_KEEP + 1)
    expect(rowsOf(card)).toContain(21 - CARD_KEEP)
    expect(cardsOf(plan, new Set([card?.key ?? '']))[0]?.rows).toHaveLength(21)
  })

  it('never folds what is held, failed or waiting for somebody', () => {
    const held = { kind: 'held' as const, on: null, because: 'first failed', changed: null, by: [] }
    const plan = planned(
      [...fan(12), { ...waits('stuck', ['first']), state: held }],
      [
        agent('broke', ['first'], { state: 'failed', mark: 'failed' }),
        agent('asks', ['first'], { state: 'blocked', mark: 'needs-you', question: true }),
      ],
    )
    expect(rowsOf(cardsOf(plan)[0])).toEqual(expect.arrayContaining(['stuck', 'broke', 'asks']))
  })

  it('gives what is waited for twenty times two rails, and no plan more than it has room for', () => {
    const open = (plan: ReturnType<typeof planned>) =>
      cardsOf(plan, new Set(cardsOf(plan).map((one) => one.key)))
    expect(open(planned(fan(20)))[0]?.wide).toBe(2)
    const join = planned([
      ...Array.from({ length: 20 }, (_, i) => ready(`r${i}`)),
      waits(
        'end',
        Array.from({ length: 20 }, (_, i) => `r${i}`),
      ),
    ])
    expect(open(join)[0]?.wide).toBe(2)
    const tangle = planned(
      Array.from({ length: 40 }, (_, i) =>
        waits(
          `t${i}`,
          [7, 11, 13]
            .map((by) => i - by)
            .filter((on) => on >= 0)
            .map((on) => `t${on}`),
        ),
      ),
    )
    for (const card of open(tangle)) expect(card.wide).toBeLessThanOrEqual(LANES)
    // What has no rail is counted where it is waited for.
    const waited = open(tangle).flatMap((card) => card.undrawn)
    expect(waited.reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
  })

  it('runs no line down a rail somebody else stands on', () => {
    const plans = [
      planned(fan(6)),
      planned([
        ready('a'),
        waits('b', ['a']),
        waits('c', ['a']),
        waits('d', ['b', 'c']),
        waits('e', ['a', 'd']),
      ]),
      planned(
        Array.from({ length: 30 }, (_, i) =>
          waits(
            `t${i}`,
            [2, 3, 5]
              .map((by) => i - by)
              .filter((on) => on >= 0)
              .map((on) => `t${on}`),
          ),
        ),
      ),
    ]
    for (const plan of plans)
      for (const card of cardsOf(plan, new Set(cardsOf(plan).map((one) => one.key))))
        for (const line of card.lines)
          for (let row = line.from + 1; row < line.to; row++)
            if (card.lanes[row] === line.lane)
              expect(card.lines.some((one) => one.to === row && one.lane === line.lane)).toBe(true)
  })

  it('draws a straight line down its own rail and one round turn into another', () => {
    const [a, b] = [RAIL.first, RAIL.first + RAIL.wide]
    const ys = [24, 72]
    expect(lineIn({ lanes: [0, 0] }, { from: 0, to: 1, lane: 0 }, ys)).toBe(`M${a} 24V72`)
    expect(lineIn({ lanes: [0, 1] }, { from: 0, to: 1, lane: 0 }, ys)).toBe(
      `M${a} 24V${72 - RAIL.turn}Q${a} 72 ${a + RAIL.turn} 72H${b}`,
    )
  })

  it('survives a ring of waits, and draws two thousand in a moment', () => {
    const ring = cardsOf(planned([waits('a', ['b']), waits('b', ['a'])]))
    expect(ring.flatMap(rowsOf).sort()).toEqual(['a', 'b'])
    const { rows } = only(
      Array.from({ length: 2_000 }, (_, i) =>
        i === 0 ? ready('t0') : waits(`t${i}`, [`t${i - 1}`]),
      ),
    )
    let best = Number.POSITIVE_INFINITY
    for (let i = 0; i < 3; i++) {
      const began = performance.now()
      cardsOf(planIn(rows, 'app', NOW))
      best = Math.min(best, performance.now() - began)
    }
    expect(best).toBeLessThan(500)
  })
})

describe('how it opens', () => {
  const at = { ...HOME, view: 'agents', project: 'app' }

  it('has an address of its own', () => {
    expect(placeOf(pathOf(planPlace('app')).split('?')[1] ?? '')).toEqual(planPlace('app'))
  })

  it('is the chosen tab’s second press and the queue’s, and the next press leads out', () => {
    const { store, rows } = only([ready('a'), waits('b', ['a'])])
    const tab = (place: typeof at) => tabsView(['app'], rows, 'app', place)[0]
    const plan = pathOf(planPlace('app'))
    expect(tab(at)).toMatchObject({ more: true, open: false, href: plan })
    expect(agentsView(store, rows, 'app', at, NOW)).toMatchObject({ plan, planned: false })
    const open = planPlace('app') as typeof at
    expect(tab(open)).toMatchObject({ more: true, open: true, href: pathOf(at) })
    expect(agentsView(store, rows, 'app', open, NOW)).toMatchObject({
      plan: pathOf(at),
      planned: true,
    })
  })

  it('is offered while anything here waited, started or not, and not where nothing did', () => {
    const begun = only([], [agent('a'), agent('b', ['a'])])
    expect(agentsView(begun.store, begun.rows, 'app', at, NOW)?.plan).toBe(pathOf(planPlace('app')))
    const none = only([ready('a')])
    expect(agentsView(none.store, none.rows, 'app', at, NOW)?.plan).toBe('')
    expect(tabsView(['app'], none.rows, 'app', at)[0]?.more).toBe(false)
  })
})

describe('the picture drawn', () => {
  const was = Reflect.get(globalThis, 'document')
  const put = (value: unknown) =>
    Object.defineProperty(globalThis, 'document', { value, configurable: true, writable: true })
  beforeEach(() => put(new StillDocument()))
  afterEach(() => put(was))

  const ctx = { place: () => planPlace('app') }

  it('opens a fold in place, and folds it again', () => {
    const picture = pictureOf(ctx)
    picture.update(planned(fan(20)))
    const rows = () => picture.node.querySelectorAll('.pl-row').length
    expect(rows()).toBe(CARD_KEEP + 1)
    picture.node.querySelector('.is-more button').click()
    expect(rows()).toBe(21)
    picture.node.querySelector('.pl-fewer').click()
    expect(rows()).toBe(CARD_KEEP + 1)
  })

  it('has no reason in it until a task is pressed, then that one’s, and leads to it', () => {
    const picture = pictureOf(ctx)
    picture.update(
      planned([
        ready('a'),
        waits('b', ['a'], { a: 'it writes the list b reads' }),
        ready('x'),
        waits('y', ['x']),
      ]),
    )
    const row = (id: string) => picture.node.querySelector(`.pl-row[data-key="${id}"]`)
    expect(picture.node.textContent).not.toContain('it writes the list')
    row('app/b').querySelector('button').click()
    expect(row('app/b').querySelector('.pl-d').textContent).toContain(
      'Waits for A: it writes the list b reads',
    )
    expect(row('app/b').querySelector('.pl-d a').getAttribute('href')).toBe(
      pathOf({ ...HOME, view: 'agents', project: 'app', task: 'app/b' }),
    )
    // Its own chain is lit, and the other stands back.
    expect(['a', 'b', 'x', 'y'].map((id) => row(`app/${id}`).classList.contains('is-dim'))).toEqual(
      [false, false, true, true],
    )
    row('app/b').querySelector('button').click()
    expect(row('app/b').querySelector('.pl-d').hidden).toBe(true)
  })

  it('tells a screen reader what a line says, in an ordered list', () => {
    const picture = pictureOf(ctx)
    picture.update(planned([ready('a'), waits('b', ['a'])]))
    expect(picture.node.querySelector('.pl-card > ol')).not.toBeNull()
    const said = picture.node.querySelectorAll('.pl-p > .sr-only')
    expect(said.map((one: { textContent: string }) => one.textContent)).toEqual(['', 'after A'])
  })
})
