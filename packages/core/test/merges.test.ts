import { describe, expect, it } from 'vitest'
import type { EventType, TadeEvent } from '../src/events.ts'
import type { FleetMachine } from '../src/fleet-waits.ts'
import { mergeHad, mergeNamed, mergesKnown, openMerge } from '../src/merges.ts'

// Which merges of one branch were proposed, on any machine, out of the journals.

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const FORK = 'f'.repeat(40)

let seq = 0
const line = (
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
): TadeEvent =>
  ({
    seq: ++seq,
    ts: '2026-12-02T15:00:00.000Z',
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

const proposed = (task: string, over: Record<string, unknown> = {}) => [
  line('task_created', task),
  line('project_sync_held', null, {
    project: 'tade',
    branch: 'main',
    held: 'diverged',
    proposal: task,
    source: 'ipax',
    target: A,
    fork: FORK,
    repository: 'github.com/acme/tade',
    ...over,
  }),
]

const machine = (name: string, lines: TadeEvent[], called?: string): FleetMachine => ({
  name,
  ...(called ? { called } : {}),
  heardAt: 0,
  lines,
})

const OF = {
  project: 'tade',
  repository: 'github.com/acme/tade',
  branch: 'main',
  stems: ['merge-main', 'merge-ipax-main'],
}

describe('the merges proposed of one branch', () => {
  it('counts one waiting on another machine as open, under whatever the project is called there', () => {
    const there = machine('server', proposed('app/merge-main-1', { project: 'app' }), 'ipax')
    const open = openMerge(mergesKnown([], [there], OF))
    expect(open).toMatchObject({ machine: 'ipax', task: 'app/merge-main-1', state: 'open' })
    expect(open && mergeNamed(open)).toBe('app/merge-main-1 on ipax')
  })

  it('counts one made and not yet written down, and one an older Tade wrote with no repository', () => {
    const made = [line('task_created', 'tade/merge-main-9')]
    expect(openMerge(mergesKnown(made, [], OF))?.task).toBe('tade/merge-main-9')
    const old = proposed('tade/merge-main-8', { repository: undefined, fork: undefined })
    expect(openMerge(mergesKnown([], [machine('mac', old)], OF))?.machine).toBe('mac')
  })

  it('is about its own repository and branch, and nothing else', () => {
    const other = proposed('tade/merge-x', { repository: 'github.com/acme/other' })
    const side = proposed('tade/merge-y', { branch: 'side' })
    expect(mergesKnown([...other, ...side], [], OF)).toEqual([])
  })

  it('is not open once finished, declined or taken away', () => {
    for (const [type, state] of [
      ['task_done', 'finished'],
      ['task_removed', 'removed'],
    ] as const) {
      const lines = [...proposed('tade/merge-main-1'), line(type, 'tade/merge-main-1')]
      const known = mergesKnown([], [machine('mac', lines)], OF)
      expect(openMerge(known)).toBeNull()
      expect(known[0]?.state).toBe(state)
    }
  })

  it('follows one that moved, and leaves one open that no journal here shows taken', () => {
    const moved = [
      ...proposed('tade/merge-main-1'),
      line('task_moved', 'tade/merge-main-1', { to: 'ipax', as: 'tade/merge-main-1' }),
      line('task_removed', 'tade/merge-main-1'),
    ]
    expect(openMerge(mergesKnown(moved, [], OF))).not.toBeNull()
    const took = [
      line('task_taken', 'tade/merge-main-1', { from: 'mac', was: 'tade/merge-main-1' }),
      line('task_done', 'tade/merge-main-1'),
    ]
    expect(openMerge(mergesKnown(moved, [machine('server', took)], OF))).toBeNull()
  })

  it('knows one for a parting by where the two parted, never by a head that moves', () => {
    const declined = [...proposed('tade/merge-main-1'), line('task_removed', 'tade/merge-main-1')]
    const known = mergesKnown([], [machine('mac', declined)], OF)
    expect(mergeHad(known, { fork: FORK, from: 'laptop', target: B })?.task).toBe(
      'tade/merge-main-1',
    )
    // They met and parted again: another fork, and nothing had for it.
    expect(mergeHad(known, { fork: B, from: 'laptop', target: B })).toBeNull()
  })

  it('falls back to this machine’s own older line, by the head it was for', () => {
    const known = mergesKnown(
      [
        ...proposed('tade/merge-main-1', { fork: undefined }),
        line('task_removed', 'tade/merge-main-1'),
      ],
      [],
      OF,
    )
    expect(mergeHad(known, { fork: FORK, from: 'ipax', target: A })).not.toBeNull()
    expect(mergeHad(known, { fork: FORK, from: 'ipax', target: B })).toBeNull()
    expect(mergeHad(known, { fork: null, from: 'ipax', target: B })).toBeNull()
  })
})
