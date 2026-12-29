import { describe, expect, it } from 'vitest'
import { treeStems } from '../../app/src/plan-graph.ts'
import {
  askedMark,
  queueLook,
  queueSays,
  queueTreeOf,
  shownBy,
  stemsOf,
  toldOf,
} from '../src/assets/next/queue-tree.js'

// The away view's SMART QUEUE is the window's (`view/queue.ts`, `model.ts`'s `queueTree`), so
// the page and the terminal draw the same tree: what comes next first, under each piece what
// waits on it, joined by the same lines, with the same words beside and under each.

type State =
  | { kind: 'waiting'; on: string[] }
  | { kind: 'ready' }
  | { kind: 'held'; because: string }
  | { kind: 'scheduled'; at: string }
  | { kind: 'paused'; all: boolean; parked: boolean }

const row = (
  id: string,
  state: State,
  more: { why?: string; intent?: string; origin?: { kind: string; name: string } } = {},
) => ({
  id,
  key: id,
  name: id.slice(id.indexOf('/') + 1),
  task: {
    origin: more.origin ?? { kind: 'you', name: 'you' },
    intent: more.intent === undefined ? null : { words: more.intent, more: false },
  },
  queued: {
    state,
    waitsOn:
      state.kind === 'waiting'
        ? state.on.map((task) => ({
            task,
            why: more.why ? { words: more.why, more: false } : null,
          }))
        : [],
  },
})

// The screenshot's chain: one behind two running agents, the next behind it.
const FRONT = row(
  'tade/apps-company-orchestrators',
  { kind: 'waiting', on: ['tade/tade1-company-orchestrators', 'tade/web-threads'] },
  { origin: { kind: 'orchestrator', name: 'orchestrator' }, intent: 'Agent E2 in §4\nmore' },
)
const BEHIND = row(
  'tade/testflight-company-orchestrators',
  { kind: 'waiting', on: ['tade/apps-company-orchestrators'] },
  {
    origin: { kind: 'orchestrator', name: 'orchestrator' },
    intent: 'Make the next TestFlight build',
  },
)
const READY = row('tade/docs', { kind: 'ready' })
const HELD = row('tade/bulk', { kind: 'held', because: 'Tade holds it: a file is changing' })

describe('the queue as a tree', () => {
  it('puts what comes next first and hangs what waits on it under it, a column right', () => {
    const tree = queueTreeOf([BEHIND, FRONT, READY, HELD])
    expect(tree.map((one) => [one.row.id, one.depth, one.parent])).toEqual([
      ['tade/bulk', 0, null],
      ['tade/docs', 0, null],
      ['tade/apps-company-orchestrators', 1, null],
      ['tade/testflight-company-orchestrators', 2, 'tade/apps-company-orchestrators'],
    ])
  })

  it('draws the very lines the window draws (`treeStems`)', () => {
    const tree = queueTreeOf([FRONT, BEHIND])
    const index = new Map(tree.map((one, i) => [one.row.id, i]))
    const parents = tree.map((one) => (one.parent === null ? -1 : (index.get(one.parent) ?? -1)))
    const front = Math.min(...tree.map((one) => one.depth))
    expect(stemsOf(tree)).toEqual(
      treeStems(
        parents,
        tree.map((one) => one.depth - front),
      ),
    )
    expect(stemsOf(tree).map((one) => one.stem)).toEqual(['', '╰─'])
    expect(stemsOf(tree)[0]?.bars).toBe('│')
  })

  it('says `N ahead` at the front, `after` and who asked under it, and the prompt as a quote', () => {
    const clock = (at: string) => at
    expect(queueLook(FRONT, true, clock)).toMatchObject({ glyph: '◌', when: '2 ahead' })
    // Deeper in a chain the column says how far back it is: no count.
    expect(queueLook(BEHIND, false, clock).when).toBe('')
    expect(queueLook(READY, true, clock)).toMatchObject({ when: 'next', tone: 'work' })
    expect(queueLook(HELD, true, clock)).toMatchObject({ glyph: '!', when: 'held' })
    expect(queueSays(BEHIND, 'tade')).toBe('◆ after apps-company-orchestrators')
    expect(queueSays(FRONT, 'tade')).toBe('◆ after tade1-company-orchestrators +1')
    expect(queueSays(READY, 'tade')).toBe('❯ waiting for room')
    const why = row('tade/x', { kind: 'waiting', on: ['tade/y'] }, { why: 'it needs its schema' })
    expect(queueSays(why, 'tade')).toBe('❯ after y — it needs its schema')
    expect(toldOf(FRONT)).toBe('“Agent E2 in §4”')
    expect(toldOf(READY)).toBe('')
    expect(askedMark({ kind: 'schedule', name: 'nightly' })).toBe('nightly')
  })

  it('shows the whole tree under `all`, and its front that starts by itself under `next`', () => {
    const tree = queueTreeOf([BEHIND, FRONT, READY, HELD])
    expect(tree.filter((one) => shownBy('all', one))).toHaveLength(4)
    expect(tree.filter((one) => shownBy('next', one)).map((one) => one.row.id)).toEqual([
      'tade/docs',
      'tade/apps-company-orchestrators',
    ])
  })

  it('lists work a ring of waits keeps out of the walk, rather than losing it', () => {
    const a = row('p/a', { kind: 'waiting', on: ['p/b'] })
    const b = row('p/b', { kind: 'waiting', on: ['p/a'] })
    expect(
      queueTreeOf([a, b])
        .map((one) => one.row.id)
        .sort(),
    ).toEqual(['p/a', 'p/b'])
  })
})
