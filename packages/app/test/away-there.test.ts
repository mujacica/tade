import { projector } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { placeCollections, workedThere } from '../src/away-there.ts'
import type { GlanceHeld, ServerHeld, ServerLine } from '../src/servers.ts'

// A linked Tade Server as the away view draws this machine (`away-there.ts`):
// its projects and agents folded into this machine's own projection's shapes,
// so the page draws it by the very components. Out of what the server said,
// and only that: its lines for tokens and time, its glance for marks and revs.

const NOW = Date.parse('2026-12-23T22:00:00.000Z')
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

let seq = 0
const line = (task: string, type: string, minutes: number, detail = {}): ServerLine => ({
  seq: ++seq,
  ts: at(minutes),
  type,
  task,
  detail,
})

const glance = (over: Partial<GlanceHeld['tasks'][number]> & { task: string }): GlanceHeld => ({
  projects: [
    {
      name: 'tade',
      open: true,
      tasks: 2,
      wantsYou: 0,
      working: 1,
      queued: 0,
      limit: 2,
      paused: null,
      rev: 'o1.c1',
    },
  ],
  projectsMore: 0,
  tasks: [
    {
      project: 'tade',
      title: 'Search the roam',
      mark: 'working',
      reason: 'on a turn',
      wantsYou: false,
      question: false,
      stalled: false,
      parked: false,
      checks: 'unknown',
      approval: null,
      movedAt: at(1),
      rev: 'p0.a0.q0.g1.f0.knone.lrunning.r1',
      ...over,
    },
  ],
  tasksMore: 0,
  queue: [],
  queueMore: 0,
})

function held(over: Partial<ServerHeld> = {}): ServerHeld {
  return {
    name: 'ipax',
    link: 'live',
    said: null,
    asOf: NOW,
    lines: [
      line('tade/roam-search', 'task_created', 60, { title: 'Search the roam' }),
      line('tade/roam-search', 'box_started', 50),
      line('tade/roam-search', 'turn_started', 40),
      line('tade/roam-search', 'usage', 39, {
        model: 'claude-opus-5-5',
        input: 10,
        output: 200,
        cacheRead: 1_000,
        cacheWrite: 90,
      }),
      line('tade/roam-search', 'turn_done', 30),
      line('tade/roam-search', 'turn_started', 5),
      line('tade/old-done', 'task_created', 600),
      line('tade/old-done', 'task_done', 500),
    ],
    glance: { said: glance({ task: 'tade/roam-search' }), at: NOW },
    ...over,
  }
}

const snapshotOf = (one: ServerHeld) =>
  projector(
    {
      ...placeCollections(one, NOW),
      plans: [],
      reach: { device: 'd', place: 'ipax' },
      lifetime: { epoch: 'e', rev: 0, openedAt: 0 },
    },
    NOW,
  ).snapshot()

describe('a linked server, as this machine’s page draws it', () => {
  it('lists what its own Tade holds, with its mark, its revision and its verbs', () => {
    const snap = snapshotOf(held())
    expect(snap.projects.map((one) => [one.name, one.rev])).toEqual([['tade', 'o1.c1']])
    // A task its Tade let go of long ago is in its stream and in no list there.
    expect(snap.tasks.map((one) => one.id)).toEqual(['tade/roam-search'])
    const [row] = snap.tasks
    expect(row).toMatchObject({
      mark: 'working',
      reason: 'on a turn',
      rev: 'p0.a0.q0.g1.f0.knone.lrunning.r1',
      title: { words: 'Search the roam' },
    })
    expect(row?.can.map((one) => one.verb)).toContain('stop')
    // What a server sends nothing of is said, never offered.
    expect(row?.cannot.map((one) => one.verb)).toEqual(expect.arrayContaining(['model', 'account']))
  })

  it('keeps what a started task had waited on, with the reason, as this machine’s own row does', () => {
    const waitsOn = [
      { task: 'tade/schema', why: 'it reads the new columns' },
      { task: 'apps/client', why: null },
    ]
    const told = { ...glance({ task: 'tade/roam-search', waitsOn }) }
    const [row] = snapshotOf(held({ glance: { said: told, at: NOW } })).tasks
    expect(row?.waitsOn).toEqual([
      { task: 'tade/schema', why: { words: 'it reads the new columns', more: false } },
      { task: 'apps/client', why: null },
    ])
    // An older server says none, which is no wait rather than an empty list.
    expect(snapshotOf(held()).tasks[0]).not.toHaveProperty('waitsOn')
  })

  it('counts its tokens and its working time out of its lines, as this machine counts its own', () => {
    const [row] = snapshotOf(held()).tasks
    expect(row?.vitals?.tokens).toEqual({ input: 1_100, output: 200 })
    expect(row?.vitals?.worked).toMatchObject({ ms: 10 * 60_000, unknown: false })
    expect(row?.vitals?.worked?.since).toBe(at(5))
    // A turn that ended and never began makes the time unanswerable, never nought.
    const odd = workedThere([line('x/y', 'turn_done', 3)])
    expect(odd.get('x/y')).toMatchObject({ unknown: true })
  })

  it('offers nothing where the server said no revision, and says why', () => {
    const [row] = snapshotOf(held({ glance: { unsaid: 'too old' } })).tasks
    expect(row?.can).toEqual([])
    expect(row?.cannot.find((one) => one.verb === 'stop')?.why).toMatch(
      /not said where this stands/,
    )
  })

  it('is the same answer for the same held value, and a new one when it moves', () => {
    const one = held()
    expect(placeCollections(one, NOW)).toBe(placeCollections(one, NOW + 5_000))
    expect(placeCollections({ ...one }, NOW)).not.toBe(placeCollections(one, NOW))
  })
})
