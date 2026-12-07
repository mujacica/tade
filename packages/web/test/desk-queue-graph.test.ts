import { describe, expect, it } from 'vitest'
import { everyRow, queuedIn } from '../src/assets/next/folds.js'
import { factsOf } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { chainsOf, graphSaid, placed, SIZES, stepsOf } from '../src/assets/next/queue-graph.js'
import {
  glanceOf,
  glanceSplit,
  type Host,
  hostsOf,
  projectView,
  queuesOf,
  queueView,
} from '../src/assets/next/work.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame } from '../src/copies.ts'
import type { SnapshotInput } from '../src/input.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { desk, NOW, project, queued, reach, task } from './fixtures.ts'

// A project's queue drawn as what waits on what (`queue-graph.js`), over rows put
// through the projection a phone gets: which boxes, in which steps, the lines
// between them, what starts next and why each wait is there — and the queue a
// copy of another machine reports, which is drawn once, by its owner.

type Item = Parameters<typeof queued>[0]

/** One project, `app`, with this queue and these agents, and nothing else. */
function only(items: Item[], agents: Parameters<typeof task>[0][] = []) {
  const store = emptyStore()
  const input: Partial<SnapshotInput> = {
    projects: [
      project({
        name: 'app',
        title: '',
        desk: desk({ queue: { paused: null, changes: 0 }, limit: 2, running: agents.length }),
      }),
    ],
    tasks: [
      ...items.map((one) =>
        task({
          id: one?.task ?? '',
          project: 'app',
          state: 'queued',
          lane: 'none',
          agents: 0,
          queue: 'ready',
          parked: false,
          can: [],
          cannot: [],
        }),
      ),
      ...agents.map((one) => task({ project: 'app', ...one })),
    ],
    queue: items.map((one, place) => queued({ project: 'app', place, waitsOn: [], ...one })),
  }
  applySnapshot(store, projector(deskInput({ reach: reach(), ...input }), NOW).snapshot())
  const rows = everyRow(store)
  const host = hostsOf(store, HOME).find((one) => one.project === 'app') as Host
  const view = queueView(host, rows, NOW)
  return { store, rows, host, view, drawn: chainsOf(view, rows) }
}

const ready = (name: string, over: Partial<NonNullable<Item>> = {}) => ({
  task: `app/${name}`,
  state: { kind: 'ready' as const },
  ...over,
})
const waits = (name: string, on: string[], why: Record<string, string> = {}) => ({
  task: `app/${name}`,
  state: { kind: 'waiting' as const, on: on.map((one) => `app/${one}`) },
  waitsOn: on.map((one) => ({ task: `app/${one}`, why: why[one] ?? '' })),
})
const ids = (column: { id: string; through: unknown }[]) =>
  column.filter((one) => one.through === null).map((one) => one.id.replace(/^app\//, ''))

describe('a queue drawn as what waits on what', () => {
  it('puts each piece one step after the last thing it waits on, with the work it waits on as a box', () => {
    const { drawn } = only(
      [
        waits('ship', ['docs', 'api'], { api: 'the release notes name the endpoints' }),
        waits('docs', ['api']),
        waits('api', ['schema']),
        ready('lonely'),
      ],
      [{ id: 'app/schema', state: 'working', mark: 'working', lane: 'running' }],
    )
    expect(drawn.chains).toHaveLength(1)
    const [chain] = drawn.chains
    expect(chain?.steps.columns.map(ids)).toEqual([['schema'], ['api'], ['docs'], ['ship']])
    // The agent at work is in the picture, said as working; the queued ones as waiting.
    const tone = (id: string) => chain?.boxes.find((box) => box.id === `app/${id}`)?.tone
    expect(tone('schema')).toBe('busy')
    expect(tone('ship')).toBe('wait')
    // A wait that skips a step runs through it as a line of its own.
    const skip = chain?.steps.lines.find((one) => one.from === 'app/api' && one.to === 'app/ship')
    expect(skip?.via).toHaveLength(1)
    // What waits on nothing and nothing waits on stays a row of the list.
    expect(drawn.loose.map((one) => one.row.name)).toEqual(['lonely'])
    // Why, in the words somebody wrote; a wait nobody gave a reason for is just a line.
    expect(drawn.because).toEqual([
      { from: 'app/api', to: 'app/ship', open: true, why: 'the release notes name the endpoints' },
    ])
  })

  it('marks what starts next, and the line into it', () => {
    const { view, drawn } = only([ready('first'), waits('second', ['first'])])
    const [chain] = drawn.chains
    expect(chain?.boxes.find((box) => box.next)?.name).toBe('first')
    expect(chain?.boxes.find((box) => box.next)?.word).toBe('Starts next')
    expect(graphSaid(view, drawn.chains)).toBe('Next: first · 1 chain · 1 waiting on other work')
  })

  it('draws a finished wait as met, and one on a task nowhere here as not here', () => {
    // `done` finished and is gone: still written as a wait, no longer waited on.
    const { drawn } = only([
      {
        task: 'app/after',
        state: { kind: 'waiting' as const, on: ['app/missing'] },
        waitsOn: [
          { task: 'app/done', why: '' },
          { task: 'app/missing', why: '' },
        ],
      },
    ])
    const [chain] = drawn.chains
    const box = (id: string) => chain?.boxes.find((one) => one.id === `app/${id}`)
    expect(box('done')?.tone).toBe('done')
    expect(box('missing')?.tone).toBe('gone')
    expect(chain?.waits.find((one) => one.from === 'app/done')?.open).toBe(false)
    expect(chain?.waits.find((one) => one.from === 'app/missing')?.open).toBe(true)
  })

  it('keeps two chains apart, the one that starts first first', () => {
    const { drawn } = only([ready('a1'), waits('a2', ['a1']), ready('b1'), waits('b2', ['b1'])])
    expect(drawn.chains.map((one) => one.boxes.map((box) => box.name))).toEqual([
      ['a1', 'a2'],
      ['b1', 'b2'],
    ])
  })

  it('never goes round a loop for ever', () => {
    const steps = stepsOf(
      ['a', 'b'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    )
    expect(
      steps.columns
        .flat()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['a', 'b'])
  })

  it('sits each box near what it waits on', () => {
    // x waits on the second of two firsts, so it goes level with it, not the first.
    const steps = stepsOf(
      ['p', 'q', 'x', 'y'],
      [
        { from: 'q', to: 'x' },
        { from: 'p', to: 'y' },
      ],
      (id) => ['p', 'q', 'x', 'y'].indexOf(id),
    )
    expect(steps.columns[1]?.map((one) => one.id)).toEqual(['y', 'x'])
  })

  it('lays a chain across on a wide screen and down on a phone, every line ending at a box', () => {
    const { drawn } = only([ready('a'), waits('b', ['a']), waits('c', ['a'])])
    const [chain] = drawn.chains
    if (chain === undefined) throw new Error('no chain')
    const across = placed(chain, 'across')
    const { box, high, step, gap } = SIZES.across
    expect(across.width).toBe(2 * box + step)
    expect(across.height).toBe(2 * high + gap)
    const down = placed(chain, 'down')
    expect(down.width).toBe(2 * SIZES.down.box + SIZES.down.gap)
    expect(down.height).toBe(2 * SIZES.down.high + SIZES.down.step)
    for (const laid of [across, down]) {
      expect(laid.paths).toHaveLength(2)
      for (const path of laid.paths) expect(path.d).toMatch(/^M[\d. ]+ C[\d. ]+$/)
    }
  })

  it('draws a chain of two thousand within a frame or two', () => {
    const chain = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        i === 0 ? ready('t0') : waits(`t${i}`, [`t${i - 1}`, ...(i > 2 ? [`t${i - 3}`] : [])]),
      )
    // The best of three, so what is measured is the work and not what else the machine did.
    const timed = (n: number) => {
      const { view, rows } = only(chain(n))
      let best = Number.POSITIVE_INFINITY
      for (let i = 0; i < 3; i++) {
        const began = performance.now()
        const drawn = chainsOf(view, rows)
        for (const one of drawn.chains) placed(one, 'across')
        best = Math.min(best, performance.now() - began)
        expect(drawn.chains[0]?.steps.columns).toHaveLength(n)
      }
      return best
    }
    timed(100)
    // About 30 ms on a laptop, where a union-find without path compression took
    // over 600: a phone is four times slower than the one and still draws.
    expect(timed(2_000)).toBeLessThan(500)
  })
})

describe('a project at a glance', () => {
  it('counts what needs you, who works, what is queued and what starts next', () => {
    const { store, rows } = only(
      [ready('first'), waits('second', ['first'])],
      [{ id: 'app/busy', state: 'working', mark: 'working', lane: 'running' }],
    )
    const view = projectView(store, rows, 'app', HOME, NOW)
    const tiles = new Map(glanceOf(view, NOW).map((one) => [one.key, one]))
    expect(tiles.get('work')?.n).toBe(1)
    expect(tiles.get('queue')?.n).toBe(2)
    expect(tiles.get('queue')?.said).toBe('Next: first')
    expect(tiles.get('need')?.n).toBe(0)
    // Before the list of checks is read, nothing is said green.
    expect(tiles.get('checks')?.shown).toBe('—')
  })

  it('draws a tile only where there is something to say, and the rest as one line', () => {
    const { store, rows } = only(
      [ready('first')],
      [{ id: 'app/busy', state: 'working', mark: 'working', lane: 'running' }],
    )
    const split = glanceSplit(glanceOf(projectView(store, rows, 'app', HOME, NOW), NOW))
    // The fixture's desk finished something today, so that is a tile too.
    expect(split.tiles.map((one) => one.key)).toEqual(['work', 'queue', 'done'])
    expect(split.rest).toBe('Needs you: 0 · Checks: — · Open for review: 0 · To decide: 0')
  })

  it('says the checks as the list under it says them', () => {
    const { store, rows } = only([])
    const view = projectView(store, rows, 'app', HOME, NOW)
    const red = { word: 'Red', said: 'tests, lint.', group: 'fail' }
    const checks = glanceOf(view, NOW, [red]).find((one) => one.key === 'checks')
    expect(checks).toMatchObject({ shown: 'Red', said: 'tests, lint', tone: 'fail' })
  })
})

describe('another machine’s copy of this machine’s queue', () => {
  it('is never counted, so the badge says what the screens draw', () => {
    const { store } = only([ready('mine')])
    // Another machine (`cellar`, up) reports a queued task in a project it does
    // not have open — ipax listing the laptop's closed vrolta, before the window
    // folds those out (`copiesFolded`): it is not drawn, so it is not counted.
    const ipax = projector(
      deskInput({
        reach: reach(),
        projects: [project({ name: 'agewright', title: '', desk: desk({}) })],
        tasks: [],
        queue: [
          queued({
            task: 'agewright/gate',
            project: 'agewright',
            state: { kind: 'ready' },
            waitsOn: [],
          }),
          queued({
            task: 'vrolta/lesson',
            project: 'vrolta',
            state: { kind: 'ready' },
            waitsOn: [],
          }),
        ],
      }),
      NOW,
    ).snapshot()
    applyCopy(
      store,
      copyFrame({ v: PROTOCOL_VERSION, machine: 'cellar', kind: 'whole', snapshot: ipax }).data,
    )
    const rows = everyRow(store)
    const all = queuesOf(store, rows, HOME, NOW)
    expect(queuedIn(rows, HOME)).toBe(all.queued + all.aside)
    expect(all.views.map((one) => one.host.project).sort()).toEqual(['agewright', 'app'])
  })
})

describe('a queued task’s own page', () => {
  it('says why once, and what it waits for as a way to each, finished or not', () => {
    const { rows } = only([
      ready('api'),
      {
        task: 'app/ship',
        state: { kind: 'waiting' as const, on: ['app/api'] },
        waitsOn: [
          { task: 'app/api', why: 'the notes name the endpoints' },
          { task: 'app/schema', why: '' },
        ],
      },
    ])
    const ship = rows.find((row) => row.id === 'app/ship')
    const facts = factsOf(ship, NOW)
    expect(facts.filter((one) => one.key === 'Why' || one.key === 'Queue')).toHaveLength(1)
    expect(facts.find((one) => one.key === 'Waits for api')).toMatchObject({
      said: 'the notes name the endpoints',
      href: '/?t=app/api',
    })
    expect(facts.find((one) => one.key === 'Waits for schema')?.said).toBe(
      'finished: no reason was written down',
    )
  })
})
