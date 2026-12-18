import { describe, expect, it } from 'vitest'
import type { Frame } from '../../src/frame.ts'
import type { Target } from '../../src/hits.ts'
import { type Machine, type Machines, NO_DETAIL, standOn } from '../../src/machines.ts'
import { type AppState, initialState, withProjects } from '../../src/model.ts'
import { draw } from '../../src/view.ts'
import { Router } from '../../src/wire/actions.ts'
import { NewWhere } from '../../src/wire/new-where.ts'
import { Projects } from '../../src/wire/projects.ts'

// The empty pane's `+ New agent` and Open project, and the side's `+`, while
// you stand on a server: alone on it, or in an empty project there. The side
// and the pane are that machine's, so what they open is on that machine, or
// said in words — never this machine's folders or a new agent here, as the
// top row there has no `+` (`view/top.ts`).

const server = (name: string, projects: readonly string[]): Machine => ({
  name,
  link: 'live',
  rev: 1,
  said: null,
  asOf: 0,
  heard: true,
  projects: projects.map((project) => ({
    name: project,
    title: null,
    more: 0,
    rev: 'p1',
    can: [],
    cannot: [],
    agents: [],
  })),
  talk: null,
  detail: NO_DETAIL,
})

const linked = (...remotes: Machine[]): Machines => ({ here: 'this Mac', remotes })

const here = (): AppState => withProjects(initialState(), ['checkout'])

const frame = (machines: Machines): Frame =>
  ({ now: 0, width: 140, height: 30, screen: '', clock: () => '13:52', machines }) as Frame

/** The window's actions over a state, with the subjects that answer these presses. */
function window(start: AppState, machines: Machines) {
  const made: string[] = []
  const wire = {
    state: start,
    put(next: AppState) {
      wire.state = next
    },
    draw() {},
    now: () => 0,
  }
  const subjects = [
    new Projects(wire as never, {} as never),
    new NewWhere(wire as never, {
      machines: () => machines,
      newHere: async () => {
        made.push('here')
      },
      addThere: async () => 'queued',
    }),
  ]
  const router = new Router(wire as never, { subjects: () => subjects } as never)
  return { router, made, state: () => wire.state }
}

const actionsDrawn = (state: AppState, machines: Machines): string[] =>
  draw(state, frame(machines))
    .hits.map((hit) => hit.target)
    .filter((target): target is Extract<Target, { kind: 'action' }> => target.kind === 'action')
    .map((target) => target.name)

describe('standing on a server alone', () => {
  const machines = linked(server('lab', ['hello', 'tade']), server('vps', ['other']))
  const alone = standOn(here(), 'lab', linked(server('lab', [])))

  it('draws the pane’s Open project as that machine’s, and nothing that opens this one’s folders', () => {
    const names = actionsDrawn(alone, linked(server('lab', [])))
    expect(names).toContain('open-project-there')
    expect(names).not.toContain('open-project')
  })

  it('says a project there is opened there, rather than opening this machine’s folders', async () => {
    const win = window(alone, machines)
    await win.router.run('open-project-there')
    expect(win.state().panel).toBeNull()
    expect(win.state().notice).toBe(
      'a project on lab is opened on lab: ask its orchestrator, below',
    )
  })

  it('answers ctrl+o and search’s Open project the same way, never with this machine’s folders', async () => {
    const win = window(alone, machines)
    await win.router.run('open-project')
    expect(win.state().panel).toBeNull()
    expect(win.state().notice).toBe(
      'a project on lab is opened on lab: ask its orchestrator, below',
    )
  })

  it('offers a new agent in that machine’s projects only, never here', async () => {
    const win = window(alone, machines)
    await win.router.run('new-agent-where')
    expect(win.made).toEqual([])
    const panel = win.state().panel
    expect(panel?.kind).toBe('menu')
    const subject = panel?.kind === 'menu' ? panel.subject : null
    expect(subject).toEqual({ kind: 'new-where', what: 'agent', on: 'lab' })
    const items = new NewWhere(
      { state: win.state() } as never,
      { machines: () => machines } as never,
    )
      .menus()
      ['new-where']?.items({ kind: 'new-where', what: 'agent', on: 'lab' })
    expect(items?.map((item) => item.id)).toEqual(['there:lab hello', 'there:lab tade'])
    expect(items?.[0]?.divider).toBe(false)
  })

  it('says why where that machine has no project to take one', async () => {
    const win = window(alone, linked(server('lab', [])))
    await win.router.run('new-agent-where')
    expect(win.made).toEqual([])
    expect(win.state().panel).toBeNull()
    expect(win.state().notice).toBe('no new agent on lab: no project is open there')
  })
})

describe('standing in an empty project on a server', () => {
  const machines = linked(server('vps', ['tade']))
  const there = standOn(here(), 'vps', machines)

  it('says Open project in its pane is that machine’s too', async () => {
    expect(there.elsewhere?.project).toBe('tade')
    expect(actionsDrawn(there, machines)).toContain('open-project-there')
    const win = window(there, machines)
    await win.router.run('open-project-there')
    expect(win.state().panel).toBeNull()
    expect(win.state().notice).toBe(
      'a project on vps is opened on vps: ask its orchestrator, below',
    )
  })

  it('says the same for ctrl+o', async () => {
    const win = window(there, machines)
    await win.router.run('open-project')
    expect(win.state().panel).toBeNull()
    expect(win.state().notice).toBe(
      'a project on vps is opened on vps: ask its orchestrator, below',
    )
  })
})

describe('standing here', () => {
  it('opens this machine’s folders, and offers this machine first', async () => {
    const machines = linked(server('vps', ['tade']))
    const win = window(here(), machines)
    await win.router.run('open-project')
    expect(win.state().panel?.kind).toBe('open-project')
    const back = window(here(), machines)
    // A press drawn on a server and answered after you came back is this machine's.
    await back.router.run('open-project-there')
    expect(back.state().panel?.kind).toBe('open-project')
    const add = window(here(), machines)
    await add.router.run('new-agent-where')
    const panel = add.state().panel
    expect(panel?.kind === 'menu' ? panel.subject : null).toEqual({
      kind: 'new-where',
      what: 'agent',
    })
  })
})
