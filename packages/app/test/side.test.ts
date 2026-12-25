import { describe, expect, it } from 'vitest'
import type { Target } from '../src/hits.ts'
import { goElsewhere, hideThere, type RemoteScreen, unhideThere } from '../src/machines.ts'
import { initialState, withProjects } from '../src/model.ts'
import { type ServerHeld, type StandingHeld, serverMachine } from '../src/servers.ts'
import { hereTarget, seenThere, thereTarget } from '../src/side.ts'
import { PLAIN } from '../src/skin.ts'
import { there } from '../src/there.ts'
import { NO_POINTER } from '../src/ui.ts'
import { actionRows } from '../src/view/actions.ts'
import { frame, NOW } from './screens/scenarios/fixtures.ts'

// What `side.ts` does between a project on a linked server and the views that
// draw it: every target drawn from it carried to its machine, and back for the
// pointer; and the project drawn from what the server said, never from
// anything of this machine's.

const TASK = 'tade/door'

describe('a press on a project there, carried to its machine', () => {
  const cases: Target[] = [
    { kind: 'task', task: TASK },
    { kind: 'task-menu', task: TASK },
    { kind: 'lane', task: TASK, lane: 'remotes/vps/1' },
    { kind: 'action', name: `close-task:${TASK}` },
    { kind: 'action', name: `model:${TASK}` },
    { kind: 'action', name: `thinking:${TASK}` },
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

describe('a project on a linked server, stood in', () => {
  it('is drawn from what the server said, never this machine’s route or checkout', () => {
    const held: ServerHeld = {
      name: 'vps',
      link: 'live',
      said: null,
      asOf: NOW,
      lines: [
        { seq: 1, ts: new Date(NOW).toISOString(), type: 'task_created', task: TASK, detail: {} },
        { seq: 2, ts: new Date(NOW).toISOString(), type: 'run_started', task: TASK, detail: {} },
      ],
    }
    const state = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'vps',
      project: 'tade',
      agent: TASK,
    })
    const seen = seenThere(
      state,
      frame({ machines: { here: 'this Mac', remotes: [serverMachine(held)] } }),
    )
    expect(seen?.state.project).toBe('tade')
    expect(seen?.state.focused).toBe(TASK)
    expect(seen?.state.panes.map((pane) => pane.task)).toEqual([TASK])
    // What it runs on is not said over `tade/1`: an agent, never this machine's route.
    expect(seen?.frame.route).toEqual({ harness: 'agent', model: null, provider: null })
    expect(seen?.frame.vitals).toBeNull()
    // Of its checkout nothing was said: not looked at, never this machine's.
    expect(seen?.frame.changes).toBeNull()
    expect(seen?.frame.where).toBeNull()
  })

  it('lists only what is running, queued or parked there, never a stopped or finished task file', () => {
    const at = new Date(NOW).toISOString()
    const line = (seq: number, type: string, task: string) => ({
      seq,
      ts: at,
      type,
      task,
      detail: {},
    })
    // What a server carried over from another's journal: task files its old
    // Tade made, ran and finished, each once drawn here as "not started".
    const held: ServerHeld = {
      name: 'tade',
      link: 'live',
      said: null,
      asOf: NOW,
      lines: [
        line(1, 'task_created', 'tade/merge-laptop-main'),
        line(2, 'run_started', 'tade/red-full-run'),
        line(3, 'task_done', 'tade/red-full-run'),
        line(4, 'run_exited', 'tade/red-full-run'),
        line(5, 'task_created', 'tade/fix-door'),
        line(6, 'turn_started', 'tade/fix-door'),
        line(7, 'task_created', 'tade/asking'),
        line(8, 'permission_request', 'tade/asking'),
      ],
    }
    const machine = serverMachine(held)
    const base = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'tade',
      project: 'tade',
    })
    const tasks = (state = base) =>
      seenThere(
        state,
        frame({ machines: { here: 'this Mac', remotes: [machine] } }),
      )?.state.panes.map((pane) => pane.task)
    expect(tasks()).toEqual(['tade/fix-door', 'tade/asking'])
    // A row's `×` hides it here; one asking for a person is listed whatever was hidden.
    const hidden = hideThere(hideThere(base, 'tade', 'tade/fix-door'), 'tade', 'tade/asking')
    expect(tasks(hidden)).toEqual(['tade/asking'])
    expect(tasks(unhideThere(hidden, 'tade'))).toEqual(['tade/fix-door', 'tade/asking'])
  })

  it('carries a row’s × there as hiding it here, and asks the server nothing', () => {
    const out = thereTarget({ kind: 'action', name: `close-task:${TASK}` }, 'vps')
    expect(out).toEqual({ kind: 'action', name: `there-hide:${there('vps', TASK)}` })
  })

  it('draws an agent’s screen read over the link with what it leaves out, and an empty one as why', () => {
    const held: ServerHeld = {
      name: 'vps',
      link: 'live',
      said: null,
      asOf: NOW,
      lines: [
        { seq: 1, ts: new Date(NOW).toISOString(), type: 'task_created', task: TASK, detail: {} },
      ],
    }
    const state = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'vps',
      project: 'tade',
      agent: TASK,
    })
    const machines = { here: 'this Mac', remotes: [serverMachine(held)] }
    const screen = (remoteScreen: RemoteScreen) =>
      seenThere(state, frame({ machines, remoteScreen }))?.frame.screen
    const read = { task: TASK, at: null }
    expect(screen({ ...read, lines: ['said', 'more'], above: 0, why: null })).toBe('said\nmore')
    expect(screen({ ...read, lines: ['said'], above: 41, why: null })).toBe(
      '… 41 earlier rows are not drawn\nsaid',
    )
    expect(screen({ ...read, lines: ['said'], above: 1, why: null })).toBe(
      '… 1 earlier row is not drawn\nsaid',
    )
    expect(
      screen({
        ...read,
        lines: [],
        above: 0,
        why: 'its history there was not read (it has nothing in it yet)',
      }),
    ).toBe('Its history there was not read (it has nothing in it yet).')
  })

  it('scrolls an agent’s screen read over the link as a lane here: cut by how far back, as deep as all its rows', () => {
    const held: ServerHeld = {
      name: 'vps',
      link: 'live',
      said: null,
      asOf: NOW,
      lines: [
        { seq: 1, ts: new Date(NOW).toISOString(), type: 'task_created', task: TASK, detail: {} },
      ],
    }
    const at = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'vps',
      project: 'tade',
      agent: TASK,
    })
    const machines = { here: 'this Mac', remotes: [serverMachine(held)] }
    const lines = Array.from({ length: 300 }, (_, n) => `row ${n}`)
    const remoteScreen = { task: TASK, at: null, lines, above: 0, why: null }
    const seen = (paneScroll: number) =>
      seenThere({ ...at, paneScroll }, frame({ machines, remoteScreen }))?.frame
    const newest = seen(0)
    expect(newest?.paneScreen?.lines).toBe(300)
    expect(newest?.paneScreen?.scrolling).toBe('window')
    expect(newest?.screen.split('\n').at(-1)).toBe('row 299')
    const back = seen(40)
    expect(back?.screen.split('\n').at(-1)).toBe('row 259')
    expect(back?.paneScreen?.lines).toBe(300)
    // The same screen and offset hand back the same objects, so the pane is kept from the last frame.
    expect(seen(40)?.screen).toBe(back?.screen)
  })

  it('is nothing to stand in where you stand here', () => {
    expect(seenThere(withProjects(initialState(), ['checkout']), frame())).toBeNull()
  })
})

describe('an agent on a linked server, its ACTIONS tab', () => {
  const lines = [
    {
      seq: 1,
      ts: new Date(NOW).toISOString(),
      type: 'task_created',
      task: 'shop/refund',
      detail: {},
    },
  ]
  const standing = (checks: StandingHeld['checks'], checksSaid: string | null = null) =>
    new Map<string, StandingHeld>([
      ['shop', { queued: [], queuedMore: 0, schedules: [], schedulesMore: 0, checks, checksSaid }],
    ])
  const seen = (held: ServerHeld) =>
    seenThere(
      goElsewhere(withProjects(initialState(), ['checkout']), {
        machine: 'next',
        project: 'shop',
        agent: 'shop/refund',
      }),
      frame({ machines: { here: 'this Mac', remotes: [serverMachine(held)] } }),
    )
  const server = (checks: StandingHeld['checks'], checksSaid: string | null = null) => ({
    name: 'next',
    link: 'live' as const,
    said: null,
    asOf: 1,
    lines,
    standing: standing(checks, checksSaid),
  })

  it('draws its checkout’s checks as the server’s look said them, with Run all, and its commits as not sent', () => {
    const held = server({
      state: 'fail',
      running: false,
      checks: [
        { id: 'types', required: true, state: 'passed', at: new Date(NOW - 60_000).toISOString() },
        { id: 'tests', required: true, state: 'failed', at: null },
      ],
      rev: 'c1',
    })
    const got = seen(held)
    const actions = got?.frame.actions ?? null
    expect(actions).toMatchObject({ task: 'shop/refund', rollup: 'fail', running: null })
    expect(actions?.checks.map((one) => [one.id, one.state])).toEqual([
      ['types', 'passed'],
      ['tests', 'failed'],
    ])
    const pane = got?.state.panes[0]
    if (!got || !pane) throw new Error('no agent there')
    const rows = actionRows(actions, pane, got.state, got.frame, 100, PLAIN, NO_POINTER)
    const text = rows.map((row) => row.text).join('\n')
    expect(text).toContain('Run all')
    expect(text).toContain('red')
    expect(text).toContain('its branch and commits are not sent here')
    // Not known is never drawn as none.
    expect(text).not.toContain('nothing committed yet')
    expect(text).not.toContain('Nothing uncommitted')
    expect(text).not.toContain('no commit to check yet')
    expect(rows.flatMap((row) => row.hits).map((hit) => hit.target)).toContainEqual({
      kind: 'action',
      name: 'checks-run:shop/refund',
    })
    // The same objects for the same inputs, so the region is kept from the last frame.
    expect(seen(held)?.frame.actions).toBe(actions)
  })

  it('says a run going there as going, with nothing to press again', () => {
    const got = seen(
      server({
        state: 'unknown',
        running: true,
        checks: [
          { id: 'types', required: true, state: 'passed', at: null },
          { id: 'tests', required: true, state: 'running', at: null },
        ],
        rev: 'c2',
      }),
    )
    expect(got?.frame.actions?.running).toMatchObject({ since: null, done: 1, total: 2 })
    const pane = got?.state.panes[0]
    if (!got || !pane) throw new Error('no agent there')
    const text = actionRows(
      got.frame.actions ?? null,
      pane,
      got.state,
      got.frame,
      100,
      PLAIN,
      NO_POINTER,
    )
      .map((row) => row.text)
      .join('\n')
    expect(text).toContain('Running…')
    expect(text).toContain('1 of 2')
  })

  it('knows nothing of the work where the server could not read its checks, or has not been asked', () => {
    expect(seen(server(null, 'its checks could not be read'))?.frame.actions).toBeNull()
    expect(seen({ ...server(null), standing: undefined })?.frame.actions).toBeNull()
  })
})
