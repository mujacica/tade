import { describe, expect, it } from 'vitest'
import { BOUNDS } from '../src/acting.ts'
import { shortClockOf } from '../src/assets/figures.js'
import { askedRows } from '../src/assets/next/asked-rows.js'
import {
  countOf,
  crossed,
  everyRow,
  GROUPS,
  groupOf,
  keyOf,
  limitsOf,
  MARK_WORDS,
  machinesIn,
  openedIn,
  projectsIn,
  queuedIn,
  type Row,
  sectionsOf,
} from '../src/assets/next/folds.js'
import { findIn } from '../src/assets/next/over.js'
import { factsOf, STEER_MOST, steerSaid } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { isDark, keepTheme, nextTheme, THEMES, themeKept } from '../src/assets/next/theme.js'
import { agentDoing, agoSaid, untilSaid } from '../src/assets/next/words.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame, type Starts } from '../src/copies.ts'
import type { SnapshotInput } from '../src/input.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { NOW, reach, task } from './fixtures.ts'

// What the Desk draws, from what the machine really sends: the world is put
// through the same projection a phone gets, so a field this reads that nothing
// sends fails here.

function storeOf(over: Partial<SnapshotInput> = {}) {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach(), ...over }), NOW).snapshot())
  for (const { machine, snapshot } of deskCopies()) {
    applyCopy(store, copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot }).data)
  }
  return store
}

const names = (rows: readonly Row[]) => rows.map((row) => row.name)
const held = (rows: Row[], key: string) =>
  names(sectionsOf(rows, HOME).find((section) => section.key === key)?.rows ?? [])

describe('work another machine was asked to start', () => {
  type Store = ReturnType<typeof storeOf>
  const say = (store: Store, machine: string, tasks: Starts | null) =>
    applyCopy(store, { v: PROTOCOL_VERSION, machine, kind: 'starting', tasks })
  const asked: Starts[string] = { said: 'starting', how: 'asked' }
  const others = new Set(deskCopies().map((one) => one.machine))
  const listed = (store: Store) => {
    const rows = everyRow(store)
    const made = askedRows(store, rows)
    return { rows, made, list: sectionsOf([...rows, ...made], HOME).flatMap((one) => one.rows) }
  }
  const up = (store: Store) => {
    const row = everyRow(store).find(
      (one) => one.kind === 'task' && one.up && others.has(one.machine),
    )
    if (row === undefined) throw new Error('no other machine is up in this world')
    return row
  }

  it('says so on the row it has, which is marked and counted as that machine last said', () => {
    const store = storeOf()
    const was = up(store)
    say(store, was.machine, { [was.id]: asked })
    const { rows, made } = listed(store)
    const is = rows.find((row) => row.key === was.key)
    expect(is).toMatchObject({ what: 'Starting', group: was.group, task: was.task })
    expect(made).toEqual([])
    expect(rows.filter((row) => row.what === 'Starting')).toHaveLength(1)
  })

  it('has a row for what its machine has not reported, in no count and nowhere to go', () => {
    const store = storeOf()
    const { machine } = up(store)
    const before = everyRow(store)
    say(store, machine, { 'app/brand-new': asked })
    const { rows, list } = listed(store)
    expect(rows).toEqual(before)
    const row = list.find((one) => one.id === 'app/brand-new')
    expect(row).toMatchObject({
      name: 'brand-new',
      project: 'app',
      what: 'Starting',
      mark: 'asked',
    })
    expect(openedIn(rows, { ...HOME, machine, task: 'app/brand-new' })).toBeNull()
    expect(countOf(rows, 'queue')).toBe(countOf(before, 'queue'))
    say(store, machine, null)
    expect(listed(store).list.some((one) => one.id === 'app/brand-new')).toBe(false)
  })

  it('becomes the reported row in the same place, once', () => {
    const store = storeOf()
    const row = up(store)
    const copy = deskCopies().find((one) => one.machine === row.machine)
    if (copy === undefined) throw new Error('no copy of it')
    say(store, row.machine, { 'app/brand-new': asked })
    const was = listed(store).list
    const reported = {
      ...copy.snapshot,
      tasks: [
        ...copy.snapshot.tasks,
        {
          ...row.task,
          id: 'app/brand-new',
          project: 'app',
          name: 'brand-new',
          mark: 'stopped',
          state: 'queued',
          approval: null,
          question: false,
        },
      ],
    }
    applyCopy(store, {
      v: PROTOCOL_VERSION,
      machine: row.machine,
      kind: 'whole',
      snapshot: reported,
    })
    say(store, row.machine, { 'app/brand-new': asked })
    const is = listed(store).list
    expect(is.map((one) => one.key)).toEqual(was.map((one) => one.key))
    expect(is.find((one) => one.id === 'app/brand-new')).toMatchObject({
      kind: 'task',
      what: 'Starting',
    })
  })

  it('says in its place that it was refused, that its machine is gone, and what is not known', () => {
    const store = storeOf()
    const { machine } = up(store)
    say(store, machine, {
      'app/no': { said: 'Not started. It is full', how: 'no' },
      'app/who-knows': { said: 'Not known whether it started', how: 'unknown' },
    })
    const said = Object.fromEntries(listed(store).made.map((one) => [one.id, [one.mark, one.what]]))
    expect(said).toEqual({
      'app/no': ['fail', 'Not started. It is full'],
      'app/who-knows': ['asked', 'Not known whether it started'],
    })
    const away = everyRow(store).find((row) => row.kind === 'task' && !row.up)
    if (away === undefined) throw new Error('every machine is up in this world')
    say(store, away.machine, { 'app/brand-new': asked, [away.id]: asked })
    const { made, rows } = listed(store)
    expect(made.find((one) => one.id === 'app/brand-new')?.what).toBe(
      `Asked to start, but ${away.machine} is not answering`,
    )
    expect(rows.some((row) => row.what === 'Starting')).toBe(false)
  })
})

describe('the For you list', () => {
  const store = storeOf()
  const rows = everyRow(store)

  it('has one row for everything on every machine', () => {
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
    expect(rows.filter((row) => row.machine === 'cellar')).toHaveLength(2)
    expect(names(rows)).toContain('card-errors')
    for (const row of rows) expect(MARK_WORDS[row.group], row.key).toBeDefined()
  })

  it('puts what needs a person first, the one that has waited longest at the top', () => {
    const needs = held(rows, 'need')
    expect(needs.slice(-4)).toEqual([
      'tax-rounding',
      'camera-crash',
      'cert-renewal',
      'webhook-retries',
    ])
    expect(needs[0]).toBe('Export button does nothing on Safari')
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

  it('puts work on a machine that is not answering in its own group, never in working', () => {
    expect(held(rows, 'away')).toEqual(['dedupe-orders'])
    expect(held(rows, 'work')).not.toContain('dedupe-orders')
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
    const needing = ['fieldnotes-ios', 'harbor-web', 'orbit-infra', 'parcel-api', 'tally-billing']
    expect(words.slice(0, 5)).toEqual(needing)
    expect(words.slice(5)).toEqual([...words.slice(5)].sort())
    const parcel = sections.find((one) => one.word === 'parcel-api')
    expect(names(parcel?.rows ?? [])[0]).toBe('webhook-retries')
    expect(names(parcel?.rest ?? [])).toEqual(['audit-log-export'])
  })

  it('holds back what the filter leaves out, and can still count it', () => {
    const place = { ...HOME, projects: ['parcel-api'] }
    const inside = sectionsOf(rows, place).flatMap((one) => one.rows)
    expect(new Set(inside.map((row) => row.project))).toEqual(new Set(['parcel-api']))
    expect(countOf(rows, 'need', place)).toBe(1)
    expect(countOf(rows, 'need')).toBe(5)
    expect(
      sectionsOf(rows, { ...HOME, machines: ['cellar'] }).flatMap((one) => one.rows),
    ).toHaveLength(2)
  })

  it('opens the row the address names, on the machine it names', () => {
    const at = { ...HOME, task: 'tally-billing/tax-rounding', machine: 'cellar' }
    expect(openedIn(rows, at)?.name).toBe('tax-rounding')
    expect(openedIn(rows, { ...at, machine: '' })).toBeNull()
    expect(openedIn(rows, HOME)).toBeNull()
    expect(keyOf('', 'a/b')).not.toBe(keyOf('a', '/b'))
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

  it('has a word for its mark, each its own', () => {
    // No group: `asked` is what its machine has not reported yet, `stall` working
    // that went quiet (filed as stuck), `pass` a check that passed.
    const BESIDE = ['asked', 'stall', 'pass']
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
    expect(projectsIn(store, rows, ['cellar']).map((one) => one.name)).toEqual([
      'atlas-docs',
      'tally-billing',
    ])
  })

  it('says how each machine is, this one first', () => {
    const list = machinesIn(store, rows, false)
    expect(list[0]).toMatchObject({ machine: '', up: false, said: 'not answering' })
    expect(list.find((one) => one.name === 'attic')).toMatchObject({ up: false })
    // Beside its name, in every state, in a few words: the sentence is for where there is room.
    const since = NOW - 3_600_000
    const said = (['up', 'asleep', 'closed', 'lost'] as const).map((state) => {
      const machines = [{ name: 'mac', way: 'from' as const, state, since }]
      return machinesIn(storeOf({ machines }), rows, true)[1]?.said ?? ''
    })
    const at = shortClockOf(new Date(since).toISOString())
    expect(said).toEqual(['up', `asleep ${at}`, `closed ${at}`, `lost ${at}`])
    expect(list.find((one) => one.name === 'cellar')).toMatchObject({ up: true, need: 1 })
  })

  it('says a plan limit nobody could read as that, never as nought', () => {
    const limits = limitsOf(store)
    expect(limits.map((one) => one.windows.length)).toEqual([2, 0])
    expect(limits[0]?.windows[0]).toMatchObject({ label: '5 hours', used: 62 })
    expect(limits[1]?.why).toBe('codex was not asked yet')
  })
})

describe('the queue', () => {
  it('is counted with what is held and parked, inside the filter', () => {
    const rows = everyRow(storeOf())
    expect(queuedIn(rows, HOME)).toBe(11)
    expect(queuedIn(rows, { ...HOME, projects: ['harbor-web'] })).toBe(3)
    expect(queuedIn(rows, { ...HOME, machines: ['cellar'] })).toBe(0)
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

describe('the colours', () => {
  it('go round, and follow the system until one is picked', () => {
    expect(THEMES.map(nextTheme)).toEqual(['dark', 'light', 'system'])
    expect([isDark('system', true), isDark('light', true), isDark('dark', false)]).toEqual([
      true,
      false,
      true,
    ])
    expect(themeKept()).toBe('system')
    expect(keepTheme).toBeTypeOf('function')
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
      machinesIn(store, all, true)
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
