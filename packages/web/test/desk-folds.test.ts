import { describe, expect, it } from 'vitest'
import { BOUNDS } from '../src/acting.ts'
import {
  crossed,
  everyRow,
  GROUPS,
  groupOf,
  limitsOf,
  MARK_WORDS,
  machinesIn,
  openedIn,
  projectsIn,
  queuedIn,
  type Row,
  rowMark,
  sectionsOf,
  shareSaid,
} from '../src/assets/next/folds.js'
import { signInsOf } from '../src/assets/next/machine-screen.js'
import { findIn } from '../src/assets/next/over.js'
import { factsOf, STEER_MOST, steerSaid } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { agentDoing, agoSaid, untilSaid } from '../src/assets/next/words.js'
import { applySnapshot, emptyStore, projectsOf } from '../src/assets/store.js'
import type { SnapshotInput } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, plan, reach, task } from './fixtures.ts'
import { countOf } from './uncalled-helpers.ts'

// What the Desk draws, from what the machine really sends: the world is put
// through the same projection a phone gets, so a field this reads that nothing
// sends fails here.

function storeOf(over: Partial<SnapshotInput> = {}) {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach(), ...over }), NOW).snapshot())
  return store
}

const names = (rows: readonly Row[]) => rows.map((row) => row.name)
const held = (rows: Row[], key: string) =>
  names(sectionsOf(rows, HOME).find((section) => section.key === key)?.rows ?? [])

describe('the For you list', () => {
  const store = storeOf()
  const rows = everyRow(store)

  it('has one row for everything on the machine', () => {
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
    // Nothing on a row says which machine: the page draws one.
    expect(rows.some((row) => 'machine' in row || 'up' in row)).toBe(false)
    expect(names(rows)).toContain('card-errors')
    for (const row of rows) expect(MARK_WORDS[row.group], row.key).toBeDefined()
  })

  it('puts what needs a person first, the one that has waited longest at the top', () => {
    const needs = held(rows, 'need')
    expect(needs).toEqual([
      'Export button does nothing on Safari',
      'camera-crash',
      'cert-renewal',
      'webhook-retries',
    ])
    expect(sectionsOf(rows, HOME)[0]?.key).toBe('need')
  })

  it('loses nothing to the groups: every row is in exactly one', () => {
    for (const byProject of [false, true]) {
      const drawn = sectionsOf(rows, { ...HOME, byProject }).flatMap((one) => [
        ...one.rows,
        ...(one.rest ?? []),
      ])
      expect(drawn.map((row) => row.key).sort()).toEqual(rows.map((row) => row.key).sort())
    }
  })

  it('says what each wants, in words', () => {
    const said = new Map(rows.map((row) => [row.name, row.what]))
    expect(said.get('webhook-retries')).toBe('Approve: npm install undici@8')
    expect(said.get('cert-renewal')).toMatch(/^Approve: terraform plan -out next\.plan -var-file=/)
    expect(said.get('camera-crash')).toBe('Answer: Which iOS versions should the fix support?')
    expect(said.get('refill-limiter')).toBe('Running the tests')
    expect(said.get('shell-completions')).toMatch(/^Quiet for a while/)
  })

  it('by project, has what needs you first in each', () => {
    const sections = sectionsOf(rows, { ...HOME, byProject: true })
    const words = sections.map((one) => one.word)
    const needing = ['fieldnotes-ios', 'harbor-web', 'orbit-infra', 'parcel-api']
    expect(words.slice(0, 4)).toEqual(needing)
    expect(words.slice(4)).toEqual([...words.slice(4)].sort())
    const parcel = sections.find((one) => one.word === 'parcel-api')
    expect(names(parcel?.rows ?? [])[0]).toBe('webhook-retries')
    expect(names(parcel?.rest ?? [])).toEqual(['audit-log-export'])
  })

  it('holds back what the filter leaves out, and can still count it', () => {
    const place = { ...HOME, projects: ['parcel-api'] }
    const inside = sectionsOf(rows, place).flatMap((one) => one.rows)
    expect(new Set(inside.map((row) => row.project))).toEqual(new Set(['parcel-api']))
    expect(countOf(rows, 'need', place)).toBe(1)
    expect(countOf(rows, 'need')).toBe(4)
  })

  it('opens the row the address names, and none it does not', () => {
    const at = { ...HOME, task: 'parcel-api/webhook-retries' }
    expect(openedIn(rows, at)?.name).toBe('webhook-retries')
    expect(openedIn(rows, { ...at, task: 'parcel-api/nobody' })).toBeNull()
    expect(openedIn(rows, HOME)).toBeNull()
  })
})

describe('a group', () => {
  it('never calls work it knows nothing about working', () => {
    expect(groupOf({ mark: 'something-newer' })).toBe('off')
    expect(groupOf(null)).toBe('off')
  })

  it('keeps queued work that asks something with what needs you', () => {
    expect(groupOf({ mark: 'needs-you' }, { state: { kind: 'held' } })).toBe('need')
    expect(groupOf({ mark: 'stopped' }, { state: { kind: 'ready' } })).toBe('queue')
    expect(groupOf({ mark: 'done', review: { state: 'open' } })).toBe('review')
    expect(groupOf({ mark: 'done', review: { state: 'merged' } })).toBe('done')
  })

  it('draws parked rows with the pause sign, and waiting rows with the dotted circle', () => {
    expect(
      rowMark({ group: 'queue', task: { mark: 'stopped' }, queued: { state: { kind: 'paused' } } }),
    ).toBe('parked')
    expect(
      rowMark({
        group: 'queue',
        task: { mark: 'stopped' },
        queued: { state: { kind: 'waiting' } },
      }),
    ).toBe('queue')
    expect(rowMark({ group: 'off', task: { mark: 'parked' }, queued: null })).toBe('parked')
  })

  it('has a word for its mark, each its own', () => {
    // No group: `stall` is working that went quiet (filed as stuck), `pass` a
    // check that passed, and `parked` a row filed with the queue or stopped work.
    const BESIDE = ['stall', 'pass', 'parked']
    expect(
      Object.keys(MARK_WORDS)
        .filter((key) => !BESIDE.includes(key))
        .sort(),
    ).toEqual(GROUPS.map((one) => one.key).sort())
    expect(new Set(Object.values(MARK_WORDS)).size).toBe(GROUPS.length + BESIDE.length)
  })
})

describe('the sidebar', () => {
  const store = storeOf()
  const rows = everyRow(store)

  it('lists every project, with and without work, and its counts', () => {
    const list = projectsIn(store, rows)
    expect(list.find((one) => one.name === 'harbor-web')).toMatchObject({
      need: 1,
      work: 1,
      queue: 3,
    })
    expect(list.find((one) => one.name === 'kestrel-etl')).toBeDefined()
  })

  it('lists the projects in the window’s own tab order, never by name', () => {
    const order = ['lumen-cli', 'parcel-api', 'atlas-docs']
    const input = deskInput({ reach: reach() })
    const placed = storeOf({
      projects: input.projects.map((one) =>
        order.includes(one.name) ? { ...one, order: order.indexOf(one.name) } : one,
      ),
    })
    const tabs = projectsOf(placed).map((one) => one.name)
    expect(tabs.slice(0, 3)).toEqual(order)
    // Every one the window does not place comes after, in the order they came.
    const rest = input.projects.map((one) => one.name).filter((name) => !order.includes(name))
    expect(tabs.slice(3)).toEqual([...rest].sort())
    expect(
      projectsIn(placed, everyRow(placed))
        .map((one) => one.name)
        .slice(0, 3),
    ).toEqual(order)
  })

  it('says how the machine is, and nothing of any other', () => {
    expect(machinesIn(rows, false)).toEqual([
      expect.objectContaining({ name: 'This machine', up: false, said: 'not answering' }),
    ])
    expect(machinesIn(rows, true)).toEqual([
      expect.objectContaining({ up: true, said: 'up', need: countOf(rows, 'need') }),
    ])
  })

  it('says a plan limit nobody could read as that, never as nought', () => {
    const limits = limitsOf(store)
    expect(limits.map((one) => one.windows.length)).toEqual([2, 0])
    expect(limits[0]?.windows[0]).toMatchObject({ label: '5 hours', used: 62 })
    expect(limits[1]?.why).toBe('codex was not asked yet')
  })

  it('says a remembered share as at least that, and a window that started over as reset', () => {
    const recalled = storeOf({
      plans: [
        plan({
          account: 'work',
          remembered: true,
          windows: [{ label: '5h', used: 62, resetsAt: NOW + 3_600_000 }],
          reset: [{ label: '7d', resetAt: NOW - 2 * 3_600_000 }],
        }),
        // Every window started over: no share at all, and still not a sign-in that cannot say.
        plan({
          harness: 'codex',
          account: null,
          windows: [],
          at: null,
          cannotTell: 'every window it named has started over',
          reset: [{ label: '5h', resetAt: NOW - 60_000 }],
        }),
      ],
    })
    const [claude, codex] = limitsOf(recalled)
    expect(claude).toMatchObject({ remembered: true, why: null })
    expect(claude?.reset).toEqual([{ label: '7d', at: NOW - 2 * 3_600_000 }])
    expect(shareSaid(claude ?? { remembered: false }, 62)).toBe('≥62%')
    expect(codex).toMatchObject({ remembered: false, why: null, windows: [] })
    expect(codex?.reset).toEqual([{ label: '5h', at: NOW - 60_000 }])
    expect(shareSaid(codex ?? { remembered: true }, 12)).toBe('12%')
    const signIns = signInsOf(recalled)
    expect(signIns.map((one) => one.words)).toEqual(['5h ≥62%, 7d reset', '5h reset'])
  })
})

describe('the queue', () => {
  it('is counted with what is held and parked, inside the filter', () => {
    const rows = everyRow(storeOf())
    expect(queuedIn(rows, HOME)).toBe(11)
    expect(queuedIn(rows, { ...HOME, projects: ['harbor-web'] })).toBe(3)
  })
})

describe('the words', () => {
  it('says a time the same way everywhere, and nothing where there is none', () => {
    expect(agoSaid(null, NOW)).toBe('')
    expect(agoSaid(NOW + 5_000, NOW)).toBe('now')
    expect(agoSaid(NOW - 59 * 60_000, NOW)).toBe('59 min')
    expect(agoSaid(NOW - 47 * 3_600_000, NOW)).toBe('47 h')
    expect(agoSaid(NOW - 72 * 3_600_000, NOW)).toBe('3 d')
    expect(untilSaid(null, NOW)).toBe('')
    expect(untilSaid(NOW + 90 * 60_000, NOW)).toBe('starts again in 1 h 30 min')
  })

  it('never leaves a row with no words on it', () => {
    for (const group of GROUPS) {
      expect(agentDoing({ approval: null }, null, group.key), group.key).not.toBe('')
    }
    // A long command is named, never shown in part.
    const long = { tool: 'Bash', command: { text: 'x'.repeat(5_000) } }
    expect(agentDoing({ approval: long }, null, 'need')).toBe(
      'Approve: a command of 5000 characters',
    )
    // A command this device may not see is still said to be one.
    expect(agentDoing({ approval: { tool: 'Bash', command: null } }, null, 'need')).toBe(
      'Approve: Bash',
    )
  })

  it('says what came and what went, and nothing on the way in', () => {
    const one = { key: 'a', name: 'one' }
    const two = { key: 'b', name: 'two' }
    expect(crossed(null, [one])).toBe('')
    expect(crossed([one], [one])).toBe('')
    expect(crossed([one], [two])).toBe('Needs you: two. No longer needs you: one')
  })
})

describe('the facts of an agent', () => {
  const facts = (checks: unknown) => {
    const row = everyRow(storeOf()).find((one) => one.name === 'webhook-retries')
    return factsOf({ ...row, task: { ...row?.task, checks } }, NOW).find(
      (one) => one.key === 'Checks',
    )?.said
  }

  it('says checks nobody ran as that, and names what is red', () => {
    expect(facts({ state: 'unknown', missing: ['tests'], failed: [] })).toBe('not run: tests')
    expect(facts({ state: 'fail', missing: ['types'], failed: ['tests'] })).toMatch(
      /red: tests, not run: types$/,
    )
    expect(facts({ state: 'pass', missing: [], failed: [] })).not.toMatch(/red|not run/)
  })
})

describe('a message to an agent', () => {
  it('goes with words in it, and is never cut to fit', () => {
    expect(STEER_MOST).toBe(BOUNDS.said)
    expect(steerSaid('  ')).toEqual({ goes: false, said: '' })
    expect(steerSaid('go on')).toEqual({ goes: true, said: '' })
    expect(steerSaid('a'.repeat(STEER_MOST)).goes).toBe(true)
    expect(steerSaid('a'.repeat(STEER_MOST + 2))).toEqual({
      goes: false,
      said: '2 characters too long to send. Nothing is cut.',
    })
  })
})

describe('Find', () => {
  const item = (name: string, said = '') => ({ name, said, group: 'Agent' })

  it('holds everything where nothing was typed, and every word where something was', () => {
    const items = [item('camera-crash', 'fieldnotes-ios'), item('crash-log', 'parcel-api')]
    expect(findIn(items, '  ')).toEqual(items)
    expect(findIn(items, 'CRASH').map((one) => one.name)).toEqual(['crash-log', 'camera-crash'])
    expect(findIn(items, 'crash ios').map((one) => one.name)).toEqual(['camera-crash'])
    expect(findIn(items, 'nowhere')).toEqual([])
  })
})

describe('what it costs', () => {
  // Drawn on every change the stream sends, so a busy machine pays it often.
  const best = (run: () => unknown) => {
    let least = Number.POSITIVE_INFINITY
    for (let at = 0; at < 5; at += 1) {
      const from = performance.now()
      run()
      least = Math.min(least, performance.now() - from)
    }
    return least
  }

  const store = storeOf({
    tasks: Array.from({ length: 2_000 }, (_, at) =>
      task({ id: `p${at % 40}/work-${at}`, project: `p${at % 40}`, title: `work ${at}` }),
    ),
  })
  const rows = everyRow(store)

  it('folds two thousand tasks in well under a frame’s worth of a slow machine', () => {
    const spent = best(() => {
      const all = everyRow(store)
      sectionsOf(all, HOME)
      sectionsOf(all, { ...HOME, byProject: true })
      projectsIn(store, all)
      machinesIn(all, true)
    })
    // About 15 ms here alone. The ceiling is for a machine running the suite beside it.
    expect(rows.length).toBeGreaterThan(1_000)
    expect(spent).toBeLessThan(250)
  })

  it('finds in two thousand as each letter is typed', () => {
    const items = rows.map((row) => ({ name: row.name, said: row.what, group: 'Agent' }))
    expect(best(() => findIn(items, 'work 19'))).toBeLessThan(100)
  })
})
