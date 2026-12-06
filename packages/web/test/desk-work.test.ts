import { describe, expect, it } from 'vitest'
import { everyRow, type Row } from '../src/assets/next/folds.js'
import { HOME } from '../src/assets/next/place.js'
import {
  agentsOf,
  agentsSaid,
  checksOf,
  clocksOf,
  closedWaiting,
  closedWaitingSaid,
  costSaid,
  countsSaid,
  factsFor,
  finishedOf,
  type Host,
  hostsOf,
  momentSaid,
  pausedSaid,
  projectsView,
  projectView,
  type QueueView,
  queuesOf,
  queueView,
} from '../src/assets/next/work.js'
import { dropOf, pressOn, queueActs, standingOn, waitersOn } from '../src/assets/next/work-acts.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame } from '../src/copies.ts'
import type { DeskIn } from '../src/desk.ts'
import type { SnapshotInput } from '../src/input.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput, deskQueue } from './desk-world.ts'
import { fakeTade, noTade } from './fake-tade.ts'
import { checkTree, clock, desk, NOW, project, queued, reach, spend, task } from './fixtures.ts'

// What the Queue, the Projects and a project's screen draw, and what they press:
// over rows put through the projection a phone gets, so a field read here that
// nothing sends fails here.

const DEVICE = { device: 'dev_7f3a9c21' }

function storeOf(over: Partial<SnapshotInput> = {}) {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach(), ...over }), NOW).snapshot())
  for (const { machine, snapshot } of deskCopies()) {
    applyCopy(store, copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot }).data)
  }
  return store
}

/** One project with the queue and the facts given, and nothing else in the world. */
function only(
  items: Parameters<typeof queued>[0][],
  facts: Partial<DeskIn> | null = {},
  over: Partial<SnapshotInput> = {},
) {
  const store = storeOf({
    projects: [
      project({
        name: 'app',
        title: '',
        desk:
          facts === null
            ? null
            : desk({ queue: { paused: null, changes: 0 }, limit: null, running: 0, ...facts }),
      }),
    ],
    tasks: items.map((one) =>
      task({
        id: one?.task ?? '',
        project: 'app',
        state: 'queued',
        lane: 'none',
        agents: 0,
        queue: 'ready',
        parked: one?.state?.kind === 'paused' && one.state.parked,
        can: ['queue', 'place', 'park', 'remove'].map((verb) => ({ verb, how: 'now' as const })),
        cannot: [],
      }),
    ),
    queue: items.map((one, place) => queued({ project: 'app', place, waitsOn: [], ...one })),
    ...over,
  })
  const rows = everyRow(store)
  const host = hostsOf(store, HOME).find((one) => one.project === 'app') as Host
  return { store, rows, host, view: queueView(host, rows, NOW) }
}

const ready = (name: string, over = {}) => ({
  task: `app/${name}`,
  state: { kind: 'ready' as const },
  ...over,
})
const names = (view: QueueView) => view.items.map((one) => one.row.name)
const why = (view: QueueView, name: string) =>
  [...view.items, ...view.aside].find((one) => one.row.name === name)?.why

describe('a project’s queue', () => {
  it('is in the order it starts, whatever order it came in, with what starts next marked', () => {
    const { view } = only([
      ready('second', { place: 1 }),
      ready('third', { place: 2 }),
      ready('first', { place: 0 }),
    ])
    expect(names(view)).toEqual(['first', 'second', 'third'])
    expect(view.items.map((one) => one.n)).toEqual([1, 2, 3])
    expect(view.items.filter((one) => one.next).map((one) => one.row.name)).toEqual(['first'])
    expect(why(view, 'second')).toBe('Starts in a moment')
    expect(view.lead).toBe('')
  })

  it('says each thing’s own reason it has not started', () => {
    const { view } = only([
      ready('go'),
      { task: 'app/wait', state: { kind: 'waiting', on: ['app/go', 'lib/other'] } },
      {
        task: 'app/approve',
        state: { kind: 'waiting', on: ['app/plan'], approval: ['app/plan'] },
      },
      {
        task: 'app/far',
        state: {
          kind: 'waiting',
          on: ['vps:app/x'],
          there: [
            {
              on: 'vps:app/x',
              machine: 'vps',
              task: 'app/x',
              heardAt: null,
              silentDays: 4,
              why: null,
            },
          ],
        },
      },
      { task: 'app/later', state: { kind: 'scheduled', at: NOW + 26 * 3_600_000 } },
      {
        task: 'app/held',
        state: { kind: 'held', on: null, because: 'app/go failed', changed: null, by: [] },
      },
      { task: 'app/mine', state: { kind: 'paused', all: false, parked: false } },
      { task: 'app/parked', state: { kind: 'paused', all: false, parked: true } },
    ])
    expect(why(view, 'wait')).toBe('Waits for go and other to finish')
    expect(why(view, 'approve')).toBe('Waits for you to approve what plan wrote')
    expect(view.items.find((one) => one.row.name === 'approve')?.you).toBe(true)
    expect(why(view, 'far')).toContain('vps has not been heard from in 4 days')
    expect(why(view, 'later')).toMatch(/^Starts at \d\d:\d\d on \w+ \d+ \w+$/)
    expect(why(view, 'held')).toBe('Tade holds it: app/go failed')
    expect(why(view, 'mine')).toBe('Held: it starts only once you put it back')
    expect(why(view, 'parked')).toBe('Parked: it starts only once you put it back')
    // Held and parked take no turn, so they are beside the queue and not in it.
    expect(view.aside.map((one) => one.row.name)).toEqual(['held', 'mine', 'parked'])
    expect(view.aside.every((one) => one.n === null)).toBe(true)
  })

  it('says the project is full where it is, and what it waits for', () => {
    const { view } = only([ready('a'), ready('b')], { limit: 3, running: 3 })
    expect(why(view, 'a')).toBe('Starts next, when an agent here finishes')
    expect(why(view, 'b')).toBe('Ready, waits for its turn')
    const room = only([ready('a'), ready('b')], { limit: 3, running: 2 }).view
    expect(why(room, 'a')).toBe('Starts in a moment')
    expect(why(room, 'b')).toBe('Ready, waits for its turn')
  })

  it('names the first thing where nothing can start, and says an empty one is empty', () => {
    const stuck = only([{ task: 'app/wait', state: { kind: 'waiting', on: ['app/x'] } }]).view
    expect(stuck.lead).toBe('Nothing can start yet. First: wait.')
    expect(only([]).view.lead).toBe('The queue is empty.')
    const aside = only([
      { task: 'app/p', state: { kind: 'paused', all: false, parked: true } },
    ]).view
    expect(aside.lead).toBe('Nothing is waiting to start.')
  })

  it('says who paused it, when and how to resume, and that nothing starts next', () => {
    const paused = { by: 'you, from another device', at: NOW - 60_000, everywhere: false }
    const { view } = only(
      [{ task: 'app/a', state: { kind: 'paused', all: true, parked: false } }],
      {
        queue: { paused, changes: 1 },
      },
    )
    const said = pausedSaid(view, NOW, true)
    expect(said).toContain('Paused by you, from another device at ')
    expect(said).toContain('Press Resume, or tell Tade to resume app.')
    const noPress = pausedSaid(view, NOW, false)
    expect(noPress).toContain('keeps working. Tell Tade to resume app.')
    expect(noPress).not.toContain('Press')
    expect(view.items.map((one) => one.next)).toEqual([false])
    expect(why(view, 'a')).toBe('This queue is paused')
    const all = only([], { queue: { paused: { ...paused, everywhere: true }, changes: 1 } }).view
    expect(pausedSaid(all, NOW, true)).toContain('with every project’s queue')
    expect(pausedSaid(only([]).view, NOW, true)).toBe('')
  })

  it('knows a pause and a place even from a machine too old to say them', () => {
    const { host, view } = only(
      [{ task: 'app/a', state: { kind: 'paused', all: true, parked: false } }],
      null,
    )
    expect(host.desk).toBeNull()
    expect(pausedSaid(view, NOW, true)).toMatch(/^Paused\. Nothing new starts/)
    const going = only([ready('a'), ready('b')], null).view
    expect(why(going, 'a')).toBe('Starts next')
    expect(why(going, 'b')).toBe('Ready, waits for its turn')
  })
})

describe('what a row of a queue offers', () => {
  const acts = (view: QueueView, name: string) => {
    const item = [...view.items, ...view.aside].find((one) => one.row.name === name)
    return queueActs(view, item, DEVICE)
  }

  it('moves it past the one beside it, holds it, starts it and removes it', () => {
    const { view } = only([ready('a'), ready('b'), ready('c')])
    expect(acts(view, 'b').map((one) => one.word)).toEqual([
      'Move up',
      'Move down',
      'Hold',
      'Start now',
      'Remove',
    ])
    expect(acts(view, 'b')[0]?.typed).toEqual({ from: 1, before: 'app/a' })
    // Past the last there is nothing to go before: it goes to the end.
    expect(acts(view, 'b')[1]?.typed).toEqual({ from: 1, before: '' })
    expect(acts(view, 'a')[0]?.word).toBe('Move down')
    expect(acts(view, 'a')[0]?.typed).toEqual({ from: 0, before: 'app/c' })
    expect(acts(view, 'c').map((one) => one.word)).not.toContain('Move down')
  })

  it('moves past what is drawn beside it, over what is held between them', () => {
    const { view } = only([
      ready('a'),
      { task: 'app/mine', state: { kind: 'paused', all: false, parked: false } },
      ready('c'),
    ])
    expect(acts(view, 'c')[0]?.typed).toEqual({ from: 2, before: 'app/a' })
  })

  it('puts back what is held or parked, each by the act that let it go', () => {
    const { view } = only([
      { task: 'app/mine', state: { kind: 'paused', all: false, parked: false } },
      { task: 'app/parked', state: { kind: 'paused', all: false, parked: true } },
      { task: 'app/held', state: { kind: 'held', on: null, because: 'x', changed: null, by: [] } },
    ])
    expect(acts(view, 'mine')[0]).toMatchObject({ verb: 'queue', typed: { change: 'resume' } })
    expect(acts(view, 'parked')[0]).toMatchObject({ verb: 'park', word: 'Put back' })
    expect(acts(view, 'held').map((one) => one.word)).toEqual([
      'Let it wait again',
      'Start now',
      'Remove',
    ])
  })

  it('names what waits on it before it removes it', () => {
    const { view } = only([
      ready('a'),
      {
        task: 'app/b',
        state: { kind: 'waiting', on: ['app/a'] },
        waitsOn: [{ task: 'app/a', why: 'it needs it' }],
      },
    ])
    expect(waitersOn(view, view.items[0]?.row as Row)).toEqual(['b'])
    expect(acts(view, 'a').at(-1)?.sure).toBe('Remove it, and hold b? Press again')
    expect(acts(view, 'b').at(-1)?.sure).toBe('Remove it? Press again')
  })

  it('offers nothing on another machine but what that machine takes, and says why', () => {
    const store = storeOf()
    const rows = everyRow(store)
    const host = hostsOf(store, HOME).find((one) => one.machine === 'cellar') as Host
    expect(standingOn(host, 'queues', DEVICE)).toEqual({
      kind: 'no',
      why: 'Talking to Tade is turned off for this device, so this cannot be asked from here',
    })
    const tade = fakeTade()
    expect(standingOn(host, 'queues', DEVICE)).toMatchObject({ kind: 'yes', via: 'tade' })
    expect(standingOn(host, 'comment', DEVICE).kind).toBe('no')
    noTade()
    expect(tade.sent).toEqual([])
    expect(standingOn({ ...host, up: false }, 'add', DEVICE).why).toBe('cellar is not answering')
    const here = hostsOf(store, HOME).find((one) => one.machine === '') as Host
    expect(standingOn(here, 'add', DEVICE).kind).toBe('yes')
    expect(standingOn({ ...here, desk: null }, 'add', DEVICE).kind).toBe('no')
    expect(standingOn(here, 'add', { device: 'x', clear: true }).kind).not.toBe('yes')
    expect(queueView(host, rows, NOW).lead).toBe('The queue is empty.')
  })

  it('drops a row where it was let go, and nowhere it already is', () => {
    const { view } = only([ready('a'), ready('b'), ready('c')])
    const [a, b, c] = view.items.map((one) => one.key) as [string, string, string]
    expect(dropOf(view, c, a, false)?.typed).toEqual({ from: 2, before: 'app/a' })
    expect(dropOf(view, a, b, true)?.typed).toEqual({ from: 0, before: 'app/c' })
    expect(dropOf(view, a, c, true)?.typed).toEqual({ from: 0, before: '' })
    for (const [from, over, below] of [
      [a, a, false],
      [a, b, false],
      [b, a, true],
      [c, c, true],
      [c, b, true],
      [a, 'elsewhere', false],
    ] as const)
      expect(dropOf(view, from, over, below), `${over} ${below}`).toBeNull()
  })

  it('sends a press about the whole project with its own key, and says what came of it', async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    let status = 200
    const ctx = {
      ask: async (_: string, path: string, body: Record<string, unknown>) => {
        sent.push({ path, body })
        return { status, body: status === 200 ? { said: 'is paused' } : { error: 'stale' } }
      },
      revOf: () => 7,
      sentence: () => 'it changed since',
    }
    const { host } = only([])
    const came = await pressOn(ctx, host, 'queues', { change: 'pause' }, 'k'.repeat(16))
    expect(came).toEqual({ ok: true, said: 'is paused' })
    expect(sent[0]).toEqual({
      path: '/api/act/queues',
      body: {
        project: 'app',
        was: host.desk?.queue.rev,
        key: 'k'.repeat(16),
        rev: 7,
        change: 'pause',
      },
    })
    status = 409
    expect(await pressOn(ctx, host, 'add', { words: 'do it' })).toEqual({
      ok: false,
      said: 'it changed since',
    })
  })
})

describe('the Queue screen', () => {
  it('has every project’s queue inside the filter, and counts them', () => {
    const store = storeOf()
    const rows = everyRow(store)
    const all = queuesOf(store, rows, HOME, NOW)
    expect(all.views.map((one) => one.host.project)).toEqual([
      'harbor-web',
      'parcel-api',
      'tally-billing',
    ])
    expect(countsSaid(all)).toBe('8 queued, 3 held or parked, 2 working, 1 waits for you')
    const some = queuesOf(store, rows, { ...HOME, projects: ['parcel-api'] }, NOW)
    expect(some.views.map((one) => one.host.project)).toEqual(['parcel-api'])
    expect(queuesOf(store, rows, { ...HOME, machines: ['cellar'] }, NOW).views).toEqual([])
    expect(deskQueue().length).toBe(11)
  })

  it('says the agents of a project the same way at the top, beside it and on its screen', () => {
    const store = storeOf()
    const rows = everyRow(store)
    const all = queuesOf(store, rows, { ...HOME, projects: ['parcel-api'] }, NOW)
    const said = '1 working, 1 waits for you'
    expect(countsSaid(all)).toBe(`4 queued, 2 held or parked, ${said}`)
    expect(agentsSaid((all.views[0] as QueueView).agents)).toBe(said)
    const host = all.views[0]?.host as Host
    expect(factsFor(host, rows, NOW)[1]?.under).toBe(`${said}, 3 at most`)
    // With nobody working or waiting, what counts against the limit is idle.
    expect(agentsSaid(agentsOf(host, []))).toBe('2 idle')
    expect(agentsSaid(agentsOf({ ...host, desk: null }, rows))).toBe(said)
    expect(agentsSaid({ work: 0, wait: 2, idle: 0 })).toBe('2 wait for you')
    // Work somebody ended, or whose agent is gone, holds no place.
    const over = rows.map((row) =>
      row.group === 'need' && row.task !== null
        ? { ...row, task: { ...row.task, finished: true } }
        : row,
    )
    expect(agentsOf(host, over).wait).toBe(0)
  })

  it('counts what it cannot show: a machine that is not answering', () => {
    const store = storeOf()
    const away = queuesOf(store, everyRow(store), HOME, NOW).away
    expect(away).toBe(1)
    expect(countsSaid({ queued: 0, aside: 0, agents: { work: 0, wait: 0, idle: 0 } })).toBe(
      'nothing queued, nobody working',
    )
  })
})

describe('a project’s screen', () => {
  const store = storeOf()
  const rows = everyRow(store)

  it('has its own work in groups, what needs a person first and what is over folded', () => {
    const view = projectView(store, rows, 'parcel-api', HOME, NOW)
    expect(view.sections.map((one) => one.word)).toEqual(['Needs you', 'Working'])
    expect(view.over.flatMap((one) => one.rows).map((one) => one.name)).toContain(
      'audit-log-export',
    )
    expect(view.over.every((one) => !one.open)).toBe(true)
    expect(view.hosts).toHaveLength(1)
    expect(view.quiet).toBe(false)
    const gone = projectView(store, rows, 'nowhere', HOME, NOW)
    expect(gone).toMatchObject({ here: false, quiet: true, hosts: [] })
  })

  it('has one half for each machine that has it, and the filter’s machines only', () => {
    const both = projectView(store, rows, 'tally-billing', HOME, NOW)
    expect(both.hosts.map((one) => one.host.machine)).toEqual(['', 'cellar'])
    const one = projectView(store, rows, 'tally-billing', { ...HOME, machines: ['cellar'] }, NOW)
    expect(one.hosts.map((each) => each.host.machine)).toEqual(['cellar'])
    // The project filter is about the list: a project that was opened is drawn.
    const other = projectView(
      store,
      rows,
      'tally-billing',
      { ...HOME, projects: ['lumen-cli'] },
      NOW,
    )
    expect(other.hosts).toHaveLength(2)
  })

  it('says its facts, and what is not known as not known', () => {
    const facts = (over: Partial<DeskIn> | null) =>
      factsFor(only([], over).host, [], NOW).map((one) => `${one.key}: ${one.said} | ${one.under}`)
    expect(facts({ limit: 3, running: 1 })).toEqual([
      'Branch: main at a1b2c3d | 2 ahead of origin/main, 3 files not committed',
      'Machine: This machine | 1 idle, 3 at most',
      'Checks: Not read yet | ',
      'Cost: $4.50 today · ≈$0.40 on plans, not billed | $31.00 in 7 days · ≈$0.40 on plans, not billed',
    ])
    const bare = { name: 'main', head: null, dirty: null, ahead: null, base: null }
    expect(facts({ branch: bare })[0]).toBe(
      'Branch: main | no branch to compare it with, cannot tell what is uncommitted',
    )
    const level = { name: 'main', head: null, dirty: 0, ahead: 0, base: 'origin/main' }
    expect(facts({ branch: level })[0]).toContain(
      'nothing ahead of origin/main, nothing uncommitted',
    )
    expect(facts({ branch: { ...level, dirty: 1 } })[0]).toContain('1 file not committed')
    expect(facts({ branch: null })[0]).toBe(
      'Branch: Not known | No agent works in it, so it was not looked at',
    )
    expect(facts({ limit: null, running: 2 })[1]).toBe('Machine: This machine | 2 idle, no limit')
    expect(facts({ today: null, week: null })[3]).toBe(
      'Cost: Not read yet today | Not read yet in 7 days',
    )
    expect(facts(null)[0]).toContain('Branch: Not known | This machine runs an older Tade')
    expect(factsFor({ ...only([], null).host, up: false }, [], NOW)[0]?.under).toBe(
      'This machine is not answering',
    )
  })

  it('never says a cost nobody recorded is nought', () => {
    expect(costSaid(null)).toBe('not read yet')
    const bare = (usd: number) => ({ ...spend(usd), usdOnPlan: 0 })
    expect(costSaid(bare(0))).toBe('none recorded')
    expect(costSaid(bare(2.5))).toBe('$2.50')
    expect(costSaid(spend(0))).toBe('≈$0.40 on plans, not billed')
    expect(costSaid(spend(0), ' today')).toBe('≈$0.40 today on plans, not billed')
    expect(costSaid(null, ' today')).toBe('not read yet today')
  })

  it('says how its checks last answered, red ones first by name', () => {
    const host = (checks: unknown) =>
      ({ ...only([]).host, row: { ...only([]).host.row, checks } }) as Host
    expect(checksOf(host(null), NOW).none).toBe('Not read yet.')
    expect(checksOf(host([]), NOW).none).toBe('No run of them is recorded in its checkout.')
    const at = new Date(NOW - 60_000).toISOString()
    const track = (check: string, state: 'pass' | 'fail' | null, required = true) => ({
      check,
      required,
      runs: [{ at, state: state ?? 'other', ms: 95_000 }],
      by: 'app/fix',
      streak: state === null ? null : { state, since: at, runs: 1, atLeast: false },
    })
    const tree = (...checks: unknown[]) => host([{ task: null, checks }])
    const red = checksOf(tree(track('tests', 'fail'), track('types', 'pass')), NOW)
    expect(red).toMatchObject({ said: 'Red: tests', bad: true })
    expect(red.list[0]?.said).toMatch(/^Red, red since .*, took 2 min, asked for by app\/fix$/)
    expect(checksOf(tree(track('types', 'pass')), NOW)).toMatchObject({
      said: 'All passed',
      bad: false,
    })
    expect(checksOf(tree(track('lint', 'fail', false), track('types', null)), NOW)).toMatchObject({
      bad: false,
      said: 'Passed, 1 with no answer',
    })
    expect(checksOf(tree(track('types', null)), NOW).said).toBe('No answer yet')
    // A worktree's own record is its agent's, and no answer about the project.
    expect(checksOf(host([{ task: 'app/fix', checks: [track('tests', 'fail')] }]), NOW).bad).toBe(
      false,
    )
    expect(checkTree).toBeDefined()
  })

  it('says each schedule’s next time, who paused it, and a look that failed', () => {
    const { host } = only([], {
      clocks: [
        clock({ name: 'Nightly', last: null }),
        clock({ id: 'b', paused: true, turned: null }),
        clock({ id: 'c', paused: true, turned: { by: 'Tade', at: NOW }, times: 1 }),
        clock({ id: 'd', last: { at: NOW, failed: true } }),
        clock({ id: 'e', next: null, last: { at: NOW, failed: false } }),
      ],
    })
    const said = clocksOf(host, NOW)
    expect(said[0]).toMatchObject({ name: 'Nightly', bad: false })
    expect(said[0]?.when).toMatch(/^Next at .*, not run yet$/)
    expect(said[1]?.when).toBe('Paused')
    expect(said[2]?.when).toMatch(/^Paused by Tade at \d\d:\d\d$/)
    expect(said[3]).toMatchObject({ bad: true })
    expect(said[3]?.when).toContain('failed')
    expect(said[4]?.when).toMatch(/^Nothing left to run, last at/)
    expect(clocksOf({ ...host, desk: null }, NOW)).toEqual([])
  })

  it('says what finished today, and opens it only where it is still here', () => {
    const { host, rows: mine } = only([ready('a')], {
      finished: [
        { task: 'app/a', at: NOW, by: 'its agent' },
        { task: 'app/gone', at: NOW, by: 'you' },
      ],
    })
    const done = finishedOf(host, mine, NOW)
    expect(done.map((one) => [one.name, one.row !== null])).toEqual([
      ['a', true],
      ['gone', false],
    ])
    expect(done[1]?.said).toMatch(/said by you$/)
  })
})

describe('the Projects list', () => {
  const store = storeOf()
  const view = projectsView(store, everyRow(store), HOME, NOW)

  it('has each project once, what needs a person first, with its figures', () => {
    expect(new Set(view.map((one) => one.name)).size).toBe(view.length)
    const needs = view.map((one) => one.need)
    expect(needs).toEqual([...needs].sort((a, b) => b - a))
    const tally = view.find((one) => one.name === 'tally-billing')
    expect(tally?.where).toBe('this machine and cellar')
    // Neither machine has a cost on record, and none is made up.
    expect(tally?.said).toBe('1 queued, 1 held or parked')
    expect(tally?.paused).toBe(true)
    expect(view.find((one) => one.name === 'harbor-web')?.red).toBe('Red: tests')
    expect(view.find((one) => one.name === 'pantry-app')?.said).toBe(
      'Nobody is working and nothing is queued',
    )
    const parcel = view.find((one) => one.name === 'parcel-api')
    expect(parcel?.said).toMatch(/^1 working, 4 queued, 2 held or parked/)
  })

  it('keeps to the filter', () => {
    const some = projectsView(store, everyRow(store), { ...HOME, projects: ['orbit-infra'] }, NOW)
    expect(some.map((one) => one.name)).toEqual(['orbit-infra'])
  })
})

describe('queued work in a closed project', () => {
  const closed = (queued: number | undefined, name = 'vrolta') =>
    project({
      name,
      title: '',
      open: false,
      desk: null,
      ...(queued === undefined ? {} : { queued }),
    })
  const world = (...more: ReturnType<typeof project>[]) =>
    storeOf({ projects: [...deskInput({ reach: reach() }).projects, ...more] })

  it('is one line a project, with the count the machine read, and never in a queue', () => {
    const store = world(closed(133), closed(2, 'riftwright'))
    const lines = closedWaiting(store, HOME)
    expect(lines.map((one) => [one.project, one.machine, one.n])).toEqual([
      ['vrolta', '', 133],
      ['riftwright', '', 2],
    ])
    expect(lines.map(closedWaitingSaid)).toEqual([
      'vrolta is closed here: 133 wait until it is opened',
      'riftwright is closed here: 2 wait until it is opened',
    ])
    expect(closedWaitingSaid({ ...lines[0]!, n: 1, machine: 'ipax' })).toBe(
      'vrolta is closed on ipax: 1 waits until it is opened',
    )
    // Not one of the projects, whose rows are the open ones.
    expect(projectsView(store, everyRow(store), HOME, NOW).map((one) => one.name)).not.toContain(
      'vrolta',
    )
  })

  it('says nothing of one with none waiting, one nobody counted, or one outside the filter', () => {
    expect(closedWaiting(world(closed(0), closed(undefined, 'unread')), HOME)).toEqual([])
    const store = world(closed(133))
    expect(closedWaiting(store, { ...HOME, projects: ['orbit-infra'] })).toEqual([])
    expect(closedWaiting(store, { ...HOME, projects: ['vrolta'] })).toHaveLength(1)
  })
})

describe('a moment in words', () => {
  it('is the time today, and the day as well on any other', () => {
    expect(momentSaid(NOW, NOW)).toMatch(/^\d\d:\d\d$/)
    expect(momentSaid(new Date(NOW - 3 * 86_400_000).toISOString(), NOW)).toMatch(
      /^\d\d:\d\d on \w{3},? \d+ \w+$/,
    )
    expect(momentSaid(null, NOW)).toBe('')
    expect(momentSaid('nothing', NOW)).toBe('')
  })
})

describe('what a busy day costs', () => {
  it('folds a queue of two thousand within a frame or two', () => {
    const many = Array.from({ length: 2_000 }, (_, i) => ready(`t${i}`))
    const { store, rows, view } = only(many)
    expect(view.items).toHaveLength(2_000)
    const took = (does: () => unknown) => {
      does()
      const began = performance.now()
      for (let i = 0; i < 5; i++) does()
      return (performance.now() - began) / 5
    }
    // A paint comes every five seconds and with every change: a phone is four
    // times slower than this and still draws.
    expect(took(() => queuesOf(store, rows, HOME, NOW))).toBeLessThan(60)
    expect(took(() => projectView(store, rows, 'app', HOME, NOW))).toBeLessThan(60)
    expect(took(() => projectsView(store, rows, HOME, NOW))).toBeLessThan(60)
    const item = view.items[1_000]
    expect(took(() => queueActs(view, item, DEVICE))).toBeLessThan(10)
  })
})
