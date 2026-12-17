import { type Machine, type Machines, machineAlone } from '../machines.ts'
import { notice } from '../model.ts'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import { promptPanel } from '../panels/small/state.ts'
import {
  type Actions,
  flash,
  type Menus,
  type Pressed,
  type Prompts,
  type Subject,
  type Wiring,
} from './context.ts'

// Where a new agent goes, once a Tade Server is linked: the `+` asks, and this
// machine is the first answer, so enter does what the `+` did before there
// was a server. This machine's answer is the door it always was (`newAgent`).
//
// A server's is words put in that project's queue there (`addThere`), whose
// own rule starts an agent on them; it never starts one told nothing, so the
// words come first, on a line (`new-there`). A server that cannot take any now
// is in the list all the same, off, with why: down, or with no project open.

export interface NewWhereDeps {
  /** The machines as folded now. */
  machines(): Machines
  /** A new agent here, as the `+` always made one. */
  newHere(): Promise<void>
  /** Words put in a project's queue on a linked server (`add`): what it answered, or thrown with why. */
  addThere(machine: string, project: string, words: string): Promise<string>
}

/** Where a dropdown opens: at the control pressed, or the middle where it was typed (`routes.ts`). */
function atControl(from: Pressed | undefined): { row: number; col: number; control: true } | null {
  return from ? { row: from.row, col: from.col, control: true } : null
}

/** Why a machine takes nothing new now, or null where it does. */
function notNow(machine: Machine): string | null {
  if (machine.link !== 'live') return machine.said ?? `${machine.name} is not linked right now`
  if (machine.projects.length === 0) {
    return machine.heard ? 'no project is open there' : 'nothing heard from it yet'
  }
  return null
}

/**
 * The places the `+` offers, this machine first: `here`, then a row per
 * project on each machine — `there:<machine> <project>` — or one row for a
 * machine that takes nothing now, off with why. `item` is what a row there
 * opens, said in its label.
 */
export function placesOffered(
  machines: Machines,
  here: { label: string; note?: string },
  item: string,
  prefix: string,
): MenuItem[] {
  const rows: MenuItem[] = []
  for (const machine of machines.remotes) {
    const off = notNow(machine)
    if (off !== null) {
      rows.push({ id: '', label: `${item} on ${machine.name}`, off, divider: rows.length === 0 })
      continue
    }
    for (const project of machine.projects) {
      rows.push({
        id: `${prefix}${machine.name} ${project.name}`,
        label: `${item} on ${machine.name}`,
        note: project.title ?? project.name,
        divider: rows.length === 0,
      })
    }
  }
  return [{ id: 'here', ...here }, ...rows]
}

export class NewWhere implements Subject {
  private readonly wire: Wiring
  private readonly deps: NewWhereDeps

  constructor(wire: Wiring, deps: NewWhereDeps) {
    this.wire = wire
    this.deps = deps
  }

  actions(): Actions {
    return {
      // The `+` beside AGENTS and on a project with none: where, once there is
      // a second machine to ask about, and a new agent here at once until then.
      'new-agent-where': (_rest, from) => {
        if (this.deps.machines().remotes.length === 0) return this.deps.newHere()
        this.wire.put({
          ...this.wire.state,
          panel: menuPanel({ kind: 'new-where', what: 'agent' }, 'New agent', atControl(from)),
        })
        this.wire.draw()
      },
    }
  }

  /**
   * The `+` while you stand on a server in none of its projects
   * (`machineAlone`): where on *that* machine, never this one's — the side and
   * the pane are that machine's, so a new agent from them is too. A server
   * with no project to take one says why rather than offering this machine.
   */
  elsewhere(): Actions {
    const alone = machineAlone(this.wire.state)
    if (alone === null) return {}
    return {
      'new-agent-where': (_rest, from) => {
        const machine = this.deps.machines().remotes.find((one) => one.name === alone)
        const off = machine === undefined ? `${alone} is not linked right now` : notNow(machine)
        this.wire.put(
          off !== null
            ? notice(this.wire.state, `no new agent on ${alone}: ${off}`, this.wire.now())
            : {
                ...this.wire.state,
                panel: menuPanel(
                  { kind: 'new-where', what: 'agent', on: alone },
                  'New agent',
                  atControl(from),
                ),
              },
        )
        this.wire.draw()
      },
    }
  }

  menus(): Menus {
    return {
      'new-where': {
        title: () => 'New agent',
        items: (subject) => {
          const machines = this.deps.machines()
          if (subject.on !== undefined) {
            const on = subject.on
            const offered = placesOffered(
              { ...machines, remotes: machines.remotes.filter((one) => one.name === on) },
              { label: '' },
              'New agent',
              'there:',
            )
            return offered.slice(1).map((item, i) => (i === 0 ? { ...item, divider: false } : item))
          }
          const project = this.wire.state.project
          return placesOffered(
            machines,
            { label: `New agent on ${machines.here}`, ...(project ? { note: project } : {}) },
            'New agent',
            'there:',
          )
        },
        choose: (_subject, item) => this.choose(item),
      },
    }
  }

  prompts(): Prompts {
    return {
      'new-there': async (panel, text) => {
        const [machine = '', project = ''] = (panel.target ?? '').split('\0')
        if (text === '') {
          throw new Error(`say what it is for: ${machine} starts an agent on your words`)
        }
        // A linked server takes the words into that project's queue, whose own
        // rule starts an agent on them: there is no task to stand in yet.
        const said = await this.deps.addThere(machine, project, text)
        this.wire.put({ ...this.wire.state, panel: null })
        flash(this.wire, said)
        this.wire.draw()
      },
    }
  }

  private async choose(item: string): Promise<void> {
    if (item === 'here') return this.deps.newHere()
    if (!item.startsWith('there:')) return
    const [machine = '', project = ''] = item.slice('there:'.length).split(' ')
    this.wire.put({
      ...this.wire.state,
      panel: {
        ...promptPanel('new-there', `New agent on ${machine} in ${project}`, 'For'),
        target: `${machine}\0${project}`,
      },
    })
    this.wire.draw()
  }
}

/** The subject, over the window's own doors: its agents and the servers' acts. */
export function newWhereFor(
  wire: Wiring,
  doors: Pick<NewWhereDeps, 'machines' | 'newHere' | 'addThere'>,
): NewWhere {
  return new NewWhere(wire, doors)
}
