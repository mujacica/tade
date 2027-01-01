import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COPY, planLayoutSource } from '../scripts/plan-layout.ts'
import { StillDocument } from '../scripts/still-dom.ts'
import { agentsView, tabsView } from '../src/assets/next/agents.js'
import { HOME, pathOf, placeOf, planPlace } from '../src/assets/next/place.js'
import {
  pictureOf,
  placed,
  planIn,
  SIZE,
  STEP_MOST,
  stepsOf,
} from '../src/assets/next/plan-picture.js'
import { assetsDir } from '../src/assets.ts'
import { agent, only, ready, waits } from './desk-plan-world.ts'
import { NOW } from './fixtures.ts'

// A project's plan on the page (`plan-picture.js`), over rows put through the projection a phone
// gets: what is in it, its steps and lines, and how it opens. That it is the window's own plan is
// `packages/app/test/plan-page.test.ts`.

const names = (one: ReturnType<typeof stepsOf>) =>
  one.steps.map((slots) => slots.flatMap((slot) => (slot.box ? [slot.box.name] : [])))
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
    expect(plan.boxes.map((box) => [box.id, box.other, box.says.split(' · ')[0]])).toEqual([
      ['app/after', '', expect.any(String)],
      ['api/paging', 'api', 'api'],
    ])
    expect(plan.waits).toHaveLength(1)
  })
})

describe('its steps', () => {
  it('draws a step of 8 whole, and shortens one of more to its first 8 and the rest', () => {
    expect(stepsOf(planned(fan(STEP_MOST))).steps[1]).toHaveLength(STEP_MOST)
    const plan = planned(fan(20))
    const short = stepsOf(plan)
    expect(short.steps[1]).toHaveLength(STEP_MOST + 1)
    expect(short.steps[1]?.at(-1)).toMatchObject({ more: 12, step: 1 })
    // One line stands for the lines of all it folds.
    expect(short.lines).toHaveLength(STEP_MOST + 1)
    expect(stepsOf(plan, new Set([1])).steps[1]).toHaveLength(20)
  })

  it('never folds what is held, failed or waiting for somebody', () => {
    const plan = planned(
      [
        ...fan(12),
        {
          ...waits('stuck', ['first']),
          state: {
            kind: 'held' as const,
            on: null,
            because: 'first failed',
            changed: null,
            by: [],
          },
        },
      ],
      [
        agent('broke', ['first'], { state: 'failed', mark: 'failed' }),
        agent('asks', ['first'], { state: 'blocked', mark: 'needs-you', question: true }),
      ],
    )
    const shown = names(stepsOf(plan))[1]
    expect(shown).toEqual(expect.arrayContaining(['stuck', 'broke', 'asks']))
    expect(stepsOf(plan).steps[1]?.at(-1)?.more).toBe(15 - (shown?.length ?? 0))
  })

  it('goes across and down, a wait past a step running through it, no box over another', () => {
    const laid = stepsOf(
      planned([ready('a'), waits('b', ['a']), waits('c', ['b', 'a']), waits('d', ['a'])]),
    )
    expect(laid.lines.find((one) => one.from === 'app/a' && one.to === 'app/c')?.via).toHaveLength(
      1,
    )
    for (const how of ['across', 'down'] as const) {
      const { at, paths, width, height } = placed(laid, how, (id) => (id === 'app/b' ? 120 : 64))
      const spots = [...at.values()]
      for (const [i, one] of spots.entries()) {
        expect(one.x + one.wide).toBeLessThanOrEqual(width)
        expect(one.y + one.high).toBeLessThanOrEqual(height)
        for (const other of spots.slice(i + 1))
          expect(
            one.x + one.wide <= other.x ||
              other.x + other.wide <= one.x ||
              one.y + one.high <= other.y ||
              other.y + other.high <= one.y,
          ).toBe(true)
      }
      for (const path of paths) expect(path.d).toMatch(/^M[\d.]+ [\d.]+( [CL][\d. ]+)+$/)
    }
    // The widths the sheet draws them at.
    const sheet = readFileSync(join(assetsDir(), 'next/plan.css'), 'utf8')
    for (const wide of [SIZE.box, SIZE.down]) expect(sheet).toContain(`width: ${wide}px`)
  })

  it('draws 60 tasks in several chains, and two thousand in a moment', () => {
    const chains = (n: number, long: number) =>
      Array.from({ length: n }, (_, i) =>
        i % long === 0 ? ready(`t${i}`) : waits(`t${i}`, [`t${i - 1}`]),
      )
    expect(names(stepsOf(planned(chains(60, 10)))).map((one) => one.length)).toEqual(
      Array(10).fill(6),
    )
    const { rows } = only(chains(2_000, 2_000))
    let best = Number.POSITIVE_INFINITY
    for (let i = 0; i < 3; i++) {
      const began = performance.now()
      placed(stepsOf(planIn(rows, 'app', NOW)), 'across')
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

  it('opens the rest of a step in place', () => {
    const picture = pictureOf({ place: () => planPlace('app') })
    picture.update(planned(fan(20)), (step) => (step === 0 ? 'First' : 'Then'))
    const more = picture.node.querySelector('.pl-more')
    expect(more.textContent).toBe('12 more')
    expect(picture.node.querySelectorAll('.pl-box')).toHaveLength(1 + STEP_MOST + 1)
    more.click()
    expect(picture.node.querySelectorAll('.pl-box')).toHaveLength(21)
    expect(picture.node.querySelector('.pl-more')).toBeNull()
  })

  it('leads each box to its task, and one that is not here nowhere', () => {
    const picture = pictureOf({ place: () => planPlace('app') })
    picture.update(
      planned([
        {
          task: 'app/after',
          state: { kind: 'waiting' as const, on: ['api/paging'] },
          waitsOn: [{ task: 'api/paging', why: '' }],
        },
      ]),
      () => 'First',
    )
    const [other, after] = picture.node.querySelectorAll('.pl-box a')
    expect(other.getAttribute('href')).toBeNull()
    expect(after.getAttribute('href')).toBe(
      pathOf({ ...HOME, view: 'agents', project: 'app', task: 'app/after' }),
    )
  })
})
