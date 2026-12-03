import { describe, expect, it } from 'vitest'
import type { Machine, Machines, RemoteAgent } from '../src/machines.ts'
import { NO_DETAIL } from '../src/machines.ts'
import {
  ANSWERED_MS,
  ENDED_MOST,
  ENDED_MS,
  nameTaken,
  notKnown,
  notSeen,
  notStarted,
  type StartAsked,
  startIn,
  stillAsked,
  withStarting,
} from '../src/starting.ts'
import { StartingThere } from '../src/wire/starting-there.ts'

const agent = (over: Partial<RemoteAgent> = {}): RemoteAgent => ({
  id: 'app/one',
  name: 'one',
  title: null,
  mark: 'stopped',
  counts: 'queued',
  queued: true,
  reason: 'waiting for room',
  movedAt: null,
  rev: 'r1',
  approval: null,
  parked: false,
  lane: 'none',
  can: [],
  cannot: [],
  ...over,
})

const machines = (row: RemoteAgent | null, link: Machine['link'] = 'live'): Machines => ({
  here: 'this Mac',
  remotes: [
    {
      name: 'ipax',
      link,
      rev: 4,
      said: null,
      asOf: 1,
      heard: true,
      projects: [
        {
          name: 'app',
          title: null,
          agents: row === null ? [] : [row],
          more: 0,
          watching: null,
          rev: null,
          can: [],
          cannot: [],
        },
      ],
      spend: null,
      talk: null,
      closed: false,
      seen: [],
      detail: NO_DETAIL,
    },
  ],
})

const asked = (over: Partial<StartAsked> = {}): StartAsked => ({
  machine: 'ipax',
  task: 'app/one',
  word: 'starting',
  was: { mark: 'stopped', lane: 'none' },
  answered: null,
  ...over,
})

const rows = (one: Machines) => one.remotes[0]?.projects[0]?.agents ?? []

describe('work asked to start on another machine', () => {
  it('is said on its row, and counted and marked as that machine last said', () => {
    const [row] = rows(withStarting(machines(agent()), [asked()]))
    expect(row).toEqual({ ...agent(), reason: 'starting', starting: 'starting' })
  })

  it('has a row of its own where that machine has said nothing of it, which nothing may be asked of', () => {
    const [row] = rows(withStarting(machines(null), [asked({ was: null })]))
    expect(row).toMatchObject({ id: 'app/one', mark: 'stopped', lane: 'none', rev: null, can: [] })
  })

  it('is not said of a machine that cannot be heard from', () => {
    const down = machines(agent(), 'down')
    expect(rows(withStarting(down, [asked()]))[0]).toEqual(agent())
  })

  it('is let go by its row moving, or a while after the yes, and never by its row staying', () => {
    const one = asked()
    expect(stillAsked(one, machines(agent()), 10)).toBe(true)
    // Let go from the queue and not begun: still only asked.
    expect(stillAsked(one, machines(agent({ queued: false, counts: 'stopped' })), 10)).toBe(true)
    expect(stillAsked(one, machines(agent({ lane: 'running' })), 10)).toBe(false)
    expect(stillAsked(one, machines(agent({ mark: 'working' })), 10)).toBe(false)
    expect(stillAsked(one, machines(agent({ mark: 'failed' })), 10)).toBe(false)
    const yes = asked({ answered: 1_000 })
    expect(stillAsked(yes, machines(agent()), 1_000 + ANSWERED_MS - 1)).toBe(true)
    expect(stillAsked(yes, machines(agent()), 1_000 + ANSWERED_MS)).toBe(false)
    // An agent that had finished, opened again: still finished is not an answer.
    const reopened = asked({ was: { mark: 'done', lane: 'stopped' } })
    expect(stillAsked(reopened, machines(agent({ mark: 'done', lane: 'stopped' })), 10)).toBe(true)
  })

  it('is held by the window until it is answered, and the same rows are handed back meanwhile', () => {
    let drawn = 0
    const starts = new StartingThere({ now: () => 0, draw: () => drawn++ })
    const said = machines(agent())
    expect(starts.over(said)).toBe(said)
    const asking = starts.begin('ipax', 'app/one', 'starting', said)
    expect(drawn).toBe(1)
    const once = starts.over(said)
    expect(rows(once)[0]?.starting).toBe('starting')
    expect(starts.over(said)).toBe(once)
    asking.no()
    expect(drawn).toBe(2)
    expect(starts.over(said)).toBe(said)
  })

  it('pressed again is the later press: the earlier answer takes nothing back', () => {
    const starts = new StartingThere({ now: () => 0, draw: () => {} })
    const said = machines(agent())
    const first = starts.begin('ipax', 'app/one', 'starting', said)
    starts.begin('ipax', 'app/one', 'starting', said)
    first.no()
    expect(rows(starts.over(said))[0]?.starting).toBe('starting')
  })
})

describe('what a page here is told is starting on a machine', () => {
  it('is what is drawn as starting on it, until it says no or its row moves', () => {
    const starts = new StartingThere({ now: () => 0, draw: () => {} })
    const said = machines(agent())
    expect(starts.on('ipax', said)).toBeUndefined()
    const asking = starts.begin('ipax', 'app/one', 'starting', said)
    expect(starts.on('ipax', said)).toEqual({ 'app/one': { said: 'starting', how: 'asked' } })
    expect(starts.on('cellar', said)).toBeUndefined()
    expect(starts.on('ipax', machines(agent({ lane: 'running' })))).toBeUndefined()
    starts.begin('ipax', 'app/one', 'starting', said)
    asking.no()
    expect(starts.on('ipax', said)).toEqual({ 'app/one': { said: 'starting', how: 'asked' } })
  })

  it('is what came of it, for work that machine has said nothing of, until it reports it', () => {
    let now = 0
    const starts = new StartingThere({ now: () => now, draw: () => {} })
    const none = machines(null)
    starts.begin('ipax', 'app/one', 'starting', none).no(notStarted('It is full'))
    expect(starts.on('ipax', none)).toEqual({
      'app/one': { said: 'Not started. It is full', how: 'no' },
    })
    // The terminal's rows are never drawn from it.
    expect(starts.over(none)).toBe(none)
    expect(starts.on('ipax', machines(agent()))).toBeUndefined()
    starts.begin('ipax', 'app/one', 'starting', none).no(notKnown('ipax'))
    expect(starts.on('ipax', none)?.['app/one']).toMatchObject({ how: 'unknown' })
    now = ENDED_MS
    expect(starts.on('ipax', none)).toBeUndefined()
  })

  it('is not known where it said yes and never reported it, and asked again is asked', () => {
    let now = 0
    const starts = new StartingThere({ now: () => now, draw: () => {} })
    const none = machines(null)
    starts.begin('ipax', 'app/one', 'starting', none).yes()
    now = ANSWERED_MS
    expect(starts.on('ipax', none)).toEqual({ 'app/one': notSeen('ipax') })
    starts.begin('ipax', 'app/one', 'starting', none)
    expect(starts.on('ipax', none)?.['app/one']?.how).toBe('asked')
  })

  it('is nothing for a name already used, and a cut sentence for a long refusal', () => {
    const starts = new StartingThere({ now: () => 0, draw: () => {} })
    starts.begin('ipax', 'app/one', 'starting', machines(null)).no(undefined)
    expect(starts.on('ipax', machines(null))).toBeUndefined()
    expect(nameTaken('task already exists: app/one')).toBe(true)
    expect(nameTaken('the queue is full')).toBe(false)
    expect(notStarted('x'.repeat(900)).said.length).toBeLessThan(240)
  })

  it('holds no more than a page of what came of them', () => {
    const starts = new StartingThere({ now: () => 0, draw: () => {} })
    for (let n = 0; n < ENDED_MOST + 5; n++)
      starts.begin('ipax', `app/t${n}`, 'starting', machines(null)).no(notKnown('ipax'))
    expect(Object.keys(starts.on('ipax', machines(null)) ?? {})).toHaveLength(ENDED_MOST)
  })

  it('is nothing once its answer is old', () => {
    let now = 0
    const starts = new StartingThere({ now: () => now, draw: () => {} })
    const said = machines(agent())
    starts.begin('ipax', 'app/one', 'starting', said).yes()
    now = ANSWERED_MS
    expect(starts.on('ipax', said)).toBeUndefined()
  })
})

describe('which of another machine’s tool calls ask for a start', () => {
  it('is an agent started, work let go, and a task made to be started', () => {
    expect(startIn('worker/start', { task: 'app/one' }, false)?.word).toBe('starting')
    expect(startIn('queue/change', { task: 'app/one', change: 'start' }, false)?.task).toBe(
      'app/one',
    )
    const made = { project: 'app', slug: 'one' }
    expect(startIn('task/create', made, true)).toEqual({ task: 'app/one', word: 'starting' })
    expect(startIn('task/create', made, false)).toEqual({ task: 'app/one', word: 'being made' })
  })

  it('is nothing else: queued work, another change, a schedule', () => {
    expect(startIn('task/create', { project: 'app', slug: 'one', start: {} }, true)).toBeNull()
    expect(startIn('queue/change', { task: 'app/one', change: 'pause' }, true)).toBeNull()
    expect(startIn('queue/change', { schedule: 's', change: 'start' }, true)).toBeNull()
    expect(startIn('worker/stop', { task: 'app/one' }, true)).toBeNull()
  })
})
