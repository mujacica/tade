import { sliceByColumn } from '@earendil-works/pi-tui'
import { IDLE_REASON } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import type { Hit, Target } from '../src/hits.ts'
import { RAIL } from '../src/layout.ts'
import { goElsewhere, type Machine, NO_DETAIL, type RemoteAgent } from '../src/machines.ts'
import {
  focusTask,
  initialState,
  ORCHESTRATOR_TAB,
  type TaskSnapshot,
  withProjects,
  withTasks,
} from '../src/model.ts'
import { hereTarget, seenThere } from '../src/side.ts'
import { COLOUR } from '../src/skin.ts'
import { talkTab } from '../src/talk-tab.ts'
import { type Drawn, draw } from '../src/view.ts'
import { agentScreen, frame, NOW } from './screens/scenarios/fixtures.ts'

// An agent on a linked Tade Server, drawn frame against frame with the same
// agent here: the whole window, in colour, row for row — identical apart from
// the top bar, which is where the machine's name is, and the rail, which says
// which machine is open. And every control in it is the same control, once
// what a press on it is for is carried back from that machine (`hereTarget`).
//
// Both are handed the same facts: what the server says of its agents over
// `tade/1` — what they run on too, where its lines said — and of the rest —
// its checkout, its notes — what a window here says when it has not looked.
// So any row that differs is a remote-only drawing, which there must never be
// (`side.ts`). Both windows have the server linked, so both draw the rail
// (`railShown`) and give the side and the pane the same columns.

const MACHINE = 'vps'
/** The terminal here that is the agent there (`Place.lane`). */
const TERMINAL = `remotes/${MACHINE}/1`

/** Each agent there, and the same agent as a task here. */
const AGENTS: { there: RemoteAgent; here: TaskSnapshot }[] = [
  {
    there: agentThere('door', 'working', 'running the suite'),
    here: { task: 'tade/door', state: 'working', reason: 'running the suite' },
  },
  {
    there: agentThere('asking', 'needs-you', 'wants approval: gh api'),
    here: {
      task: 'tade/asking',
      state: 'blocked',
      waiting: true,
      reason: 'wants approval: gh api',
    },
  },
  {
    there: agentThere('resting', 'idle', ''),
    here: { task: 'tade/resting', state: 'blocked', reason: IDLE_REASON },
  },
]

function agentThere(name: string, mark: RemoteAgent['mark'], reason: string): RemoteAgent {
  return {
    id: `tade/${name}`,
    name,
    title: null,
    mark,
    counts: mark,
    queued: false,
    reason,
    movedAt: NOW,
    rev: 'r1',
    parked: false,
    can: [],
    cannot: [],
  }
}

const server: Machine = {
  name: MACHINE,
  link: 'live',
  rev: 1,
  said: null,
  asOf: NOW,
  heard: true,
  projects: [
    {
      name: 'tade',
      title: null,
      more: 0,
      rev: 'p1',
      can: [],
      cannot: [],
      agents: AGENTS.map((one) => one.there),
    },
  ],
  talk: null,
  detail: NO_DETAIL,
}

/** What neither window has looked at, and what a server does not say over `tade/1`. */
const UNSAID: Partial<Frame> = {
  skin: COLOUR,
  route: { harness: 'agent', model: null, provider: null },
  vitals: null,
  offers: null,
  changes: null,
  base: null,
  files: null,
  where: null,
  notes: [],
}

/** The window with that agent here in front, its own lane in the pane. */
function drawnHere(task: string, over: Partial<Frame> = {}): Drawn {
  const tasks = AGENTS.map(({ here }) => ({ ...here, lane: `${here.task}/agent` }))
  const state = focusTask(withTasks(withProjects(initialState(), ['tade']), tasks), task)
  return draw(
    state,
    frame({ ...UNSAID, ...over, machines: { here: 'this Mac', remotes: [server] } }),
  )
}

/** The window standing in that project on the server, the same agent in front. */
function drawnThere(
  task: string,
  lane: string | undefined,
  over: Partial<Frame> = {},
  at: Machine = server,
): Drawn {
  const place = { machine: MACHINE, project: 'tade', agent: task, ...(lane ? { lane } : {}) }
  const state = goElsewhere(withProjects(initialState(), []), place)
  return draw(state, frame({ ...UNSAID, ...over, machines: { here: 'this Mac', remotes: [at] } }))
}

/** Where the side starts: past the rail, folded to its boxes, and its edge. */
const RIGHT_OF_RAIL = RAIL.boxes + 1

/**
 * The rail opens the machine each window stands on — this one here, the
 * server there — so the colours carried past its edge differ: what is cut is
 * every style up to the last reset before the first cell drawn.
 */
function beside(drawn: Drawn): string[] {
  return drawn.rows.slice(1).map((row) =>
    sliceByColumn(row, RIGHT_OF_RAIL, 10_000, true).replace(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: the escape is what is cut
      /^(?:\u001b\[[0-9;]*m)*\u001b\[0m/,
      '',
    ),
  )
}

/**
 * The controls below the top bar and right of the rail, each as a press on it
 * here would be: carried back from that machine, and the terminal here that is
 * its agent's lane read as that agent's own lane.
 */
function controls(drawn: Drawn, back: (target: Target) => Target = (target) => target): Hit[] {
  return drawn.hits
    .filter((hit) => hit.row > 0 && hit.from >= RIGHT_OF_RAIL)
    .map((hit) => ({ ...hit, target: back(hit.target) }))
}

function laneOf(task: string, terminal: string): (target: Target) => Target {
  return (target) => {
    const here = hereTarget(target, MACHINE)
    // Standing there, the orchestrator below is that machine's, as this one's
    // is here: the same tab, one machine's own.
    if (here.kind === 'bottom-tab' && here.tab === talkTab(MACHINE))
      return { ...here, tab: ORCHESTRATOR_TAB }
    return here.kind === 'lane' && here.task === task && here.lane === terminal
      ? { ...here, lane: `${task}/agent` }
      : here
  }
}

describe('an agent on a linked server, drawn frame against frame with the same agent here', () => {
  for (const { here } of AGENTS) {
    it(`draws ${here.task} (${here.state}) in the same rows, colours and controls`, () => {
      const local = drawnHere(here.task)
      const remote = drawnThere(here.task, TERMINAL)
      // The top bar is the one row that may differ, and it differs by the machine's name.
      expect(remote.rows[0]).toContain(` ${MACHINE} `)
      expect(local.rows[0]).not.toContain(` ${MACHINE} `)
      expect(beside(remote)).toEqual(beside(local))
      expect(remote.regions).toEqual(local.regions)
      expect(controls(remote, laneOf(here.task, TERMINAL))).toEqual(controls(local))
    })
  }

  it('draws what it runs on in its header as the same agent here draws its own', () => {
    const task = 'tade/door'
    const runsOn = { harness: 'claude-code', model: 'claude-opus-5-5' }
    const said: Machine = {
      ...server,
      projects: server.projects.map((project) => ({
        ...project,
        agents: project.agents.map((agent) => (agent.id === task ? { ...agent, runsOn } : agent)),
      })),
    }
    const local = drawnHere(task, {
      route: { harness: runsOn.harness, model: null, provider: null },
      vitals: { model: runsOn.model, contextPercent: null },
    })
    const remote = drawnThere(task, TERMINAL, {}, said)
    // Its header names the model, where one that said nothing names its
    // default; the harness is shed for room at this width, here as there.
    const plain = (drawn: Drawn) =>
      drawn.rows
        .join('\n')
        .split('\u001b')
        .map((part) => part.replace(/^\[[0-9;]*m/, ''))
        .join('')
    expect(plain(remote)).toContain('claude-opus-5-5 ▾')
    const place = { machine: MACHINE, project: 'tade', agent: task, lane: TERMINAL }
    const standing = goElsewhere(withProjects(initialState(), []), place)
    const seen = seenThere(standing, frame({ machines: { here: 'this Mac', remotes: [said] } }))
    expect(seen?.frame.route?.harness).toBe('claude-code')
    expect(beside(remote)).toEqual(beside(local))
    expect(controls(remote, laneOf(task, TERMINAL))).toEqual(controls(local))
  })

  it('draws how full its context is in its header as the same agent here draws its own', () => {
    const task = 'tade/door'
    const runsOn = { harness: 'claude-code', model: 'claude-opus-5-5', context: 72 }
    const said: Machine = {
      ...server,
      projects: server.projects.map((project) => ({
        ...project,
        agents: project.agents.map((agent) => (agent.id === task ? { ...agent, runsOn } : agent)),
      })),
    }
    // Wide enough that the meter is not shed for room, here as there.
    const wide = { width: 200 }
    const local = drawnHere(task, {
      ...wide,
      route: { harness: runsOn.harness, model: null, provider: null },
      vitals: { model: runsOn.model, contextPercent: 72 },
    })
    const remote = drawnThere(task, TERMINAL, wide, said)
    expect(remote.rows.join('\n')).toContain('72%')
    expect(beside(remote)).toEqual(beside(local))
  })

  it('draws its screen read over the link where its lane is, before a terminal here is it', () => {
    const task = 'tade/door'
    const lines = agentScreen.split('\n')
    // The lane here as deep as the screen, scrolled by the window, with no
    // cursor drawn: what a screen read over the link is drawn as (`screenOf`).
    const local = drawnHere(task, {
      paneScreen: { lines: lines.length, cursor: { back: 0, column: -1 }, scrolling: 'window' },
    })
    const remote = drawnThere(task, undefined, {
      remoteScreen: { task, at: null, lines, above: 0, why: null },
      // What a window with no terminal for it has in front: nothing of its own.
      screen: '',
    })
    expect(beside(remote)).toEqual(beside(local))
    expect(controls(remote, laneOf(task, 'there'))).toEqual(controls(local))
  })

  it('draws its CHANGES, FILES, GIT and NOTES as its peek said them, as the same agent here draws its own', () => {
    const task = 'tade/door'
    const checkout: Pick<Frame, 'changes' | 'base' | 'files' | 'fileMarks' | 'where' | 'notes'> = {
      changes: [{ path: 'src/door.ts', mark: 'M', added: 4, removed: 2 }],
      base: 'main',
      files: [
        { path: 'src', name: 'src', depth: 0, folder: true, open: true },
        { path: 'src/door.ts', name: 'door.ts', depth: 1, folder: false, open: false },
        { path: 'README.md', name: 'README.md', depth: 0, folder: false, open: false },
      ],
      fileMarks: { 'src/door.ts': 'M' },
      where: {
        repo: '~/src/tade',
        branch: 'tade/door',
        base: 'main',
        worktree: null,
        path: '~/src/tade',
        shownPath: '~/src/tade',
        links: [{ title: 'the door', url: 'https://example.com/issues/7' }],
      },
      notes: [{ text: 'the door opens inward', at: '2026-12-13T09:00:00.000Z', scope: 'tade' }],
    }
    const local = drawnHere(task, checkout)
    const remote = drawnThere(task, TERMINAL, {
      remoteHere: {
        machine: MACHINE,
        project: 'tade',
        task,
        changes: checkout.changes ?? null,
        base: checkout.base ?? null,
        files: checkout.files ?? null,
        marks: checkout.fileMarks ?? {},
        where: checkout.where ?? null,
        notes: checkout.notes ?? [],
      },
    })
    expect(remote.rows.join('\n')).toContain('door.ts')
    expect(beside(remote)).toEqual(beside(local))
    // Every press on them is the same press, carried back: none of them this machine's own file.
    expect(controls(remote, laneOf(task, TERMINAL))).toEqual(controls(local))
    expect(
      controls(remote).some((hit) => hit.target.kind === 'file' || hit.target.kind === 'change'),
    ).toBe(false)
  })

  it('draws a peek about another agent there as not looked at yet, never under the one in front', () => {
    const task = 'tade/door'
    const local = drawnHere(task)
    const remote = drawnThere(task, TERMINAL, {
      remoteHere: {
        machine: MACHINE,
        project: 'tade',
        task: 'tade/asking',
        changes: [{ path: 'src/asking.ts', mark: 'M', added: 1, removed: 0 }],
        base: null,
        files: null,
        marks: {},
        where: null,
        notes: [],
      },
    })
    expect(remote.rows.join('\n')).not.toContain('asking.ts')
    expect(beside(remote)).toEqual(beside(local))
  })
})
