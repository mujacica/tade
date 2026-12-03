import { heldFor } from '@tade/remotes-core'
import type { Snapshot } from '@tade/web'
import { describe, expect, it } from 'vitest'
import type { Target } from '../src/hits.ts'
import { goElsewhere, machineOf } from '../src/machines.ts'
import { type AgentPane, initialState, withProjects } from '../src/model.ts'
import { hereTarget, type SideThere, seenThere, thereTarget } from '../src/side.ts'
import { withStarting } from '../src/starting.ts'
import { there } from '../src/there.ts'
import { frame, NOW } from './screens/scenarios/fixtures.ts'

// What `side.ts` does between a project there and the views that draw it:
// every target drawn from it carried to its machine, and back for the pointer;
// and a project there whose Tade is too old to answer drawn from what its
// projection says, never from anything of this machine's.

const TASK = 'tade/door'

describe('a press on a project there, carried to its machine', () => {
  const cases: Target[] = [
    { kind: 'task', task: TASK },
    { kind: 'task-menu', task: TASK },
    { kind: 'lane', task: TASK, lane: 'remotes/vps/1' },
    { kind: 'action', name: `close-task:${TASK}` },
    { kind: 'action', name: `model:${TASK}` },
    { kind: 'action', name: `thinking:${TASK}` },
    { kind: 'action', name: `harness:${TASK}` },
    { kind: 'action', name: 'schedule-pause:nightly' },
    { kind: 'menu', subject: { kind: 'task', task: TASK } },
    { kind: 'menu', subject: { kind: 'schedule', id: 'nightly' } },
  ]

  it('carries every id of the project there, and reads it back for the pointer', () => {
    for (const one of cases) {
      const out = thereTarget(one, 'vps')
      expect(JSON.stringify(out), JSON.stringify(one)).toContain(
        JSON.stringify(there('vps', '')).slice(1, -1),
      )
      expect(hereTarget(out, 'vps')).toEqual(one)
    }
  })

  it('makes the card’s answers, opening its agent and opening a request that machine’s', () => {
    const action = (name: string) => thereTarget({ kind: 'action', name }, 'vps')
    expect(action('approve')).toEqual({ kind: 'action', name: 'remote-allow' })
    expect(action('deny')).toEqual({ kind: 'action', name: 'remote-deny' })
    expect(action('open-agent')).toEqual({ kind: 'action', name: 'remote-attach' })
    expect(action('intake-open:github:1')).toEqual({
      kind: 'action',
      name: 'remote-request:vps github:1',
    })
    expect(hereTarget(action('approve'), 'vps')).toEqual({ kind: 'action', name: 'approve' })
  })

  it('leaves what names nothing of the project, and another machine’s ids, as they are', () => {
    const own: Target[] = [
      { kind: 'section', section: 'files' },
      { kind: 'action', name: 'toggle-done' },
      { kind: 'action', name: 'new-agent-where' },
      { kind: 'folder', path: 'src' },
    ]
    for (const one of own) expect(thereTarget(one, 'vps')).toEqual(one)
    const elsewhere: Target = { kind: 'task', task: there('lab', TASK) }
    expect(thereTarget(elsewhere, 'vps')).toEqual(elsewhere)
    expect(hereTarget(elsewhere, 'vps')).toEqual(elsewhere)
  })
})

describe('a project there whose Tade does not answer for its side', () => {
  it('is drawn from its projection, with the header its row says, never this machine’s route', () => {
    const snapshot = {
      v: 1,
      fresh: { at: new Date(NOW).toISOString(), epoch: 'e1', rev: 3 },
      projects: [{ name: 'tade', open: true }],
      tasks: [
        {
          id: TASK,
          project: 'tade',
          name: 'door',
          mark: 'working',
          state: 'working',
          harness: 'claude-code',
          model: 'opus',
          rev: 'r1',
          lane: 'running',
        },
      ],
      queue: [],
    } as unknown as Snapshot
    const held = {
      ...heldFor('vps'),
      link: { kind: 'live' as const, since: NOW },
      heardAt: NOW,
      projection: snapshot,
    }
    const state = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'vps',
      project: 'tade',
      agent: TASK,
    })
    const seen = seenThere(
      state,
      frame({ machines: { here: 'this Mac', remotes: [machineOf(held, 0)] } }),
    )
    expect(seen?.state.project).toBe('tade')
    expect(seen?.state.focused).toBe(TASK)
    expect(seen?.state.panes.map((pane) => pane.task)).toEqual([TASK])
    expect(seen?.frame.route).toMatchObject({ harness: 'claude-code', model: 'opus' })
    expect(seen?.frame.vitals).toBeNull()
    // Of its checkout nothing was said: not looked at, never this machine's.
    expect(seen?.frame.changes).toBeNull()
    expect(seen?.frame.where).toBeNull()
  })

  it('is nothing to stand in where you stand here', () => {
    expect(seenThere(withProjects(initialState(), ['checkout']), frame())).toBeNull()
  })
})

describe('a project there, answered for, while its projection moves on', () => {
  const row = (mark: string, state: string, id = TASK) => ({
    id,
    project: 'tade',
    name: id.split('/')[1],
    mark,
    state,
    reason: mark === 'idle' ? 'agent idle, waiting for input' : 'agent running',
    rev: 'r1',
    lane: 'running',
  })
  const machine = (rev: number, tasks: unknown[]) =>
    machineOf(
      {
        ...heldFor('vps'),
        link: { kind: 'live' as const, since: NOW },
        heardAt: NOW,
        projection: {
          v: 1,
          fresh: { at: new Date(NOW).toISOString(), epoch: 'e1', rev },
          projects: [{ name: 'tade', open: true }],
          tasks,
          queue: [],
        } as unknown as Snapshot,
      },
      0,
    )
  const pane = (over: Partial<AgentPane> = {}): AgentPane => ({
    task: TASK,
    project: 'tade',
    name: 'door',
    title: 'The door',
    branch: 'tade/door',
    lane: 'tade/door/agent',
    state: 'working',
    waiting: false,
    approval: null,
    lanes: [],
    ...over,
  })
  const side = (panes: AgentPane[]): SideThere => ({
    project: 'tade',
    looking: false,
    panes,
    spent: null,
    changes: null,
    base: null,
    files: null,
    marks: {},
    where: null,
    notes: [],
    retired: [],
    schedules: [],
    intake: [],
    intakeEmpty: { short: '', long: '' },
    agent: null,
    actions: null,
  })
  const state = goElsewhere(withProjects(initialState(), ['checkout']), {
    machine: 'vps',
    project: 'tade',
  })
  const drawn = (there: SideThere, asked: number | null, one: ReturnType<typeof machine>) =>
    seenThere(
      state,
      frame({
        machines: { here: 'this Mac', remotes: [one] },
        side: { machine: 'vps', project: 'tade', there, said: null, rev: asked },
      }),
    )?.state.panes ?? []

  it('draws each agent as the newer of the two says, and the rest as it was answered', () => {
    const answered = side([pane()])
    const [now] = drawn(answered, 3, machine(4, [row('idle', 'blocked')]))
    expect(now).toMatchObject({ state: 'blocked', title: 'The door', branch: 'tade/door' })
    // Asked at the revision held: the answer is at least as new.
    expect(drawn(answered, 4, machine(4, [row('idle', 'blocked')]))[0]).toEqual(pane())
    // Not known how new it is: the answer.
    expect(drawn(answered, null, machine(4, [row('idle', 'blocked')]))[0]).toEqual(pane())
  })

  it('has what was made since, not what has gone, and queued work that began is an agent', () => {
    const queued = pane({
      state: 'queued',
      queued: { state: { kind: 'ready' }, after: [], prompt: '', touches: [], at: null },
    })
    const gone = pane({ task: 'tade/gone', name: 'gone' })
    const panes = drawn(
      side([queued, gone]),
      3,
      machine(4, [row('working', 'working'), row('working', 'working', 'tade/new')]),
    )
    expect(panes.map((one) => [one.task, one.queued ?? null, one.state])).toEqual([
      [TASK, null, 'working'],
      ['tade/new', null, 'working'],
    ])
  })

  it('hands back the same panes while neither moves', () => {
    const answered = side([pane()])
    const one = machine(4, [row('idle', 'blocked')])
    expect(drawn(answered, 3, one)).toBe(drawn(answered, 3, one))
  })

  it('says what was asked to start, whichever is newer, and draws it as nothing more', () => {
    const queued = pane({
      state: 'queued',
      lane: null,
      queued: { state: { kind: 'ready' }, after: [], prompt: '', touches: [], at: null },
    })
    const still = { ...row('stopped', 'queued'), lane: 'none' }
    const asked = withStarting({ here: 'this Mac', remotes: [machine(4, [still])] }, [
      { machine: 'vps', task: TASK, word: 'starting', was: null, answered: null },
    ]).remotes[0] as ReturnType<typeof machine>
    const [now] = drawn(side([queued]), 4, asked)
    expect(now).toMatchObject({ starting: 'starting', state: 'queued', lane: null })
    expect(now?.queued).not.toBeNull()
  })
})
