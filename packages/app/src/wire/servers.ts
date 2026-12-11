import type { Frame } from '../frame.ts'
import {
  goElsewhere,
  hiddenThere,
  hideThere,
  type Machines,
  type Place,
  type RemoteScreen,
  toggleClosedThere,
  unhideThere,
} from '../machines.ts'
import { type AppState, notice } from '../model.ts'
import { type MenuItem, projectsMenuItems, remoteProjectMenuItems } from '../panels/menu/state.ts'
import {
  type ServerHeld,
  type ServerSource,
  type ServerTerminal,
  serverMachine,
  serverScreen,
} from '../servers.ts'
import { showTalk, talkTab } from '../talk-tab.ts'
import { refOf } from '../there.ts'
import { remoteStanding } from '../view/standing.ts'
import { projectSays } from '../view/top.ts'
import type { Actions, Menus, Prompts, Subject, Wiring } from './context.ts'
import {
  actOnServer,
  addOnServer,
  noteOnServer,
  pressOnServer,
  type ServerActsDeps,
  type ServerPress,
} from './server-acts.ts'
import { ServerAgents, type ThereDoor } from './server-agent.ts'
import { ServerTalks } from './server-talk.ts'
import { MACHINE } from './web-panel.ts'

// The Tade Servers this machine is linked to (`tade server link`, design
// §8.4), in the window: each drawn as a machine of its own — a tab per project
// under its name, its agents down the side, its orchestrator's tab in the
// strip — and acted on over `tade/1`.
//
// **The window does not speak `tade/1`.** Whatever does — the CLI's
// `linked-servers.ts` — hands it each server's lines (`ServerSource`), and
// `servers.ts` folds them into the `Machine` every other part of the window
// draws. What is asked of a server — an agent's verbs, a steer, a note, the
// `+` into its queue, a press about its queued work, schedules or checks — is
// one of the away view's verbs over `tade/1` (`server-acts.ts`), and an agent
// opened there is its conversation, or a terminal here running `tade server
// attach` (`server-agent.ts`, `server-terminals.ts`).
//
// **Nothing waits on any of it.** The source is opened on the first beat and
// says when anything moved; the fold is kept while the held array is the same
// one, because the frame asks four times a second.

/**
 * A server's name's menu ends in how it is seen here, by ids no project can
 * have: a project's name is a folder's, and never starts with a NUL.
 */
const VIEW_ITEMS: Readonly<Record<string, (state: AppState, machine: string) => AppState>> = {
  '\u0000close': toggleClosedThere,
  '\u0000hidden': unhideThere,
}

/**
 * The view items of a server's menu, in the words of what pressing each does
 * now: its tabs closed or shown again, and the rows hidden here listed again
 * where there are any.
 */
export function thereViewItems(view: { closed: boolean; hidden: number }): MenuItem[] {
  return [
    { id: '\u0000close', label: view.closed ? 'Show its tabs' : 'Close its tabs' },
    ...(view.hidden > 0 ? [{ id: '\u0000hidden', label: `Show ${view.hidden} hidden here` }] : []),
  ]
}

/** No linked servers: one array, so a fold over none is kept. */
const NO_SERVERS: readonly ServerHeld[] = []

/** What the linked servers need of the window, named once so a test can hand it over. */
export interface ServersDeps {
  now: () => number
  /** Said in the strip, where somebody has to act. */
  say: (said: string) => void
  /** Stand in a project on a server. */
  go: (place: Place) => void
  /** Put a server's orchestrator's tab in front, the line open on it. */
  talk?: (machine: string) => void
  /** Something a server holds moved: a frame, to draw it. */
  draw: () => void
  /**
   * How a server is seen here changed (`ThereView`): the state put and drawn.
   * Written to `window.json` by the window (`Window.facts`), whoever changed it.
   */
  view?: (change: (state: AppState) => AppState) => void
  /** How a server is seen here now, for its menu's words. */
  viewOf?: (machine: string) => { closed: boolean; hidden: number }
  /**
   * The Tade Servers this machine is linked to (`tade server link`), read by
   * whatever speaks `tade/1` (`servers.ts`). Absent, there are none.
   */
  linkedServers?: ServerSource
  /** Open an address in this machine's browser: where a server's passkey is pressed. */
  openLink?: (url: string) => Promise<void>
}

export class Servers implements Subject {
  private readonly deps: ServersDeps
  /** The machines as last folded, and the held values they were folded from. */
  private folded: { servers: readonly ServerHeld[]; machines: Machines } | null = null
  /** Whether the linked servers have been opened: once, on the first beat. */
  private serversOpened = false
  private stopped = false
  /** An agent there, looked at, typed into and acted on (`server-agent.ts`), where the window has one. */
  private agents: ServerAgents | null = null
  /** Each server's orchestrator, talked to on its tab (`server-talk.ts`), where the window has one. */
  private talks: ServerTalks | null = null

  constructor(deps: ServersDeps) {
    this.deps = deps
  }

  /** Every server's projects, for the top row, the side and the strip — and nothing where there are none. */
  facts(): Partial<Frame> {
    const machines = this.machines()
    // Asked with none too: the tab of a server just unlinked hands its line back.
    const talks = this.talks?.facts() ?? {}
    if (machines.remotes.length === 0) return {}
    return { machines, ...this.agents?.facts(), ...talks }
  }

  /** An agent on a linked server, opened on its conversation as its tasks were read: null where there is none. */
  serverScreen(machine: string, task: string): RemoteScreen | null {
    const held = this.deps.linkedServers?.held().find((one) => one.name === machine)
    return held === undefined ? null : serverScreen(held, task)
  }

  /** Whether a machine is a linked server, whose verbs are asked over `tade/1` (`server-acts.ts`). */
  isServer(machine: string): boolean {
    return this.deps.linkedServers?.held().some((one) => one.name === machine) ?? false
  }

  /** How words are said into the person's conversation on a linked server: null for any other machine. */
  serverSay(machine: string): ((text: string, key: string) => Promise<void>) | null {
    const source = this.deps.linkedServers
    if (!source || !this.isServer(machine)) return null
    return (text, key) => source.say(machine, text, key)
  }

  /** How the person's orchestrator's turn on a linked server is stopped: null for any other machine. */
  serverStop(machine: string): ((turn: number) => Promise<void>) | null {
    const source = this.deps.linkedServers
    if (!source || !this.isServer(machine)) return null
    return (turn) => source.interrupt(machine, turn)
  }

  /** How a lane on a linked server is a terminal here, or why not: null for any other machine. */
  serverTerminal(machine: string, lane: string): ServerTerminal | string | null {
    const source = this.deps.linkedServers
    if (!source || !this.isServer(machine)) return null
    return source.terminal(machine, lane)
  }

  /** One verb asked of a linked server: what it answered, as the sentence to say, or thrown with why. */
  serverAct(machine: string, verb: string, body: Record<string, unknown>): Promise<string> {
    return actOnServer(this.serverActsDeps(), machine, verb, body)
  }

  /** Words put in a project's queue on a linked server: its `+`. */
  addOnServer(machine: string, project: string, words: string): Promise<string> {
    return addOnServer(this.serverActsDeps(), this.machines(), machine, project, words)
  }

  /** A press about a linked server's queued work, schedules or checks, as the verb its look's `was` is for. */
  serverPress(machine: string, press: ServerPress): Promise<string> {
    return pressOnServer(this.serverActsDeps(), machine, press)
  }

  /** A note about a project on a linked server, kept by the person's Tade there. */
  serverNote(machine: string, project: string, words: string): Promise<string> {
    return noteOnServer(this.serverActsDeps(), this.machines(), machine, project, words)
  }

  private serverActsDeps(): ServerActsDeps {
    const source = this.deps.linkedServers
    if (!source) throw new Error('this window reads no linked servers')
    return {
      source,
      say: (said) => this.deps.say(said),
      ...(this.deps.openLink ? { openLink: this.deps.openLink } : {}),
    }
  }

  /** What was typed, sent to the server whose orchestrator's tab is in front: false where none is. */
  say(said: string): boolean {
    return this.talks?.say(said) ?? false
  }

  /** Escape on a server's orchestrator's tab: its turn stopped there. False where none is in front. */
  interrupt(): boolean {
    return this.talks?.interrupt() ?? false
  }

  /** What is that server's while you stand in one of its projects (`ServerAgents.elsewhere`). */
  elsewhere(): Actions {
    return this.agents?.elsewhere() ?? {}
  }

  /** What an agent there may be asked from here: looked at, typed into, told, stopped, parked. */
  actions(): Actions {
    return {
      ...this.agents?.actions(),
      // How a server is seen here: a view each, never a word to the server.
      'there-close:': (machine) => this.deps.view?.((state) => toggleClosedThere(state, machine)),
      // A row's `×` there (`side.ts`): out of this window's list.
      'there-hide:': (id) => {
        const ref = refOf(id)
        if (ref.machine === null || ref.id === '') return
        const machine = ref.machine
        this.deps.view?.((state) => hideThere(state, machine, ref.id))
      },
    }
  }

  prompts(): Prompts {
    return this.agents?.prompts() ?? {}
  }

  /** Stand in a project on a server. */
  go(place: Place): void {
    this.deps.go(place)
  }

  /** Where a row of a server's goes (`there.ts`): the agents there, which carry every press. */
  there(): ThereDoor | null {
    return this.agents
  }

  /** Hand it what opens an agent there, which reaches the servers through it. */
  withAgents(make: (servers: Servers) => ServerAgents): this {
    this.agents = make(this)
    return this
  }

  /** Hand it what talks to each server's orchestrator, which reaches the servers through it. */
  withTalks(make: (servers: Servers) => ServerTalks): this {
    this.talks = make(this)
    return this
  }

  /** A server's name along the top opens its projects; choosing one stands in it. */
  menus(): Menus {
    return {
      machine: {
        title: (subject) => subject.machine,
        items: (subject) => {
          const machine = this.machines().remotes.find((one) => one.name === subject.machine)
          if (machine === undefined) return []
          if (machine.projects.length === 0) {
            const why = machine.heard ? 'no project is open there' : 'nothing heard from it yet'
            return [{ id: '', label: machine.said ?? why, off: why }]
          }
          const now = this.deps.now()
          return [
            ...projectsMenuItems(
              machine.projects.map((project) => ({
                project: project.name,
                label: project.title ?? project.name,
                says: projectSays(remoteStanding(project), now),
              })),
            ),
            ...(this.deps.view && this.deps.viewOf
              ? thereViewItems(this.deps.viewOf(machine.name))
              : []),
          ]
        },
        choose: (subject, project) => {
          const view = VIEW_ITEMS[project]
          if (view !== undefined)
            return void this.deps.view?.((state) => view(state, subject.machine))
          if (project !== '') this.deps.go({ machine: subject.machine, project })
        },
      },
      'remote-project': {
        title: (subject) => `${subject.project} on ${subject.machine}`,
        items: (subject) => {
          const machine = this.machines().remotes.find((one) => one.name === subject.machine)
          const project = machine?.projects.find((one) => one.name === subject.project)
          if (machine === undefined || project === undefined) {
            const why = `it is not open on ${subject.machine} any more`
            return [{ id: '', label: subject.project, off: why }]
          }
          return remoteProjectMenuItems({
            machine: machine.name,
            live: machine.link === 'live',
            talks: machine.talk !== null,
          })
        },
        choose: (subject, id) => {
          if (id === 'ask') this.deps.talk?.(subject.machine)
        },
      },
    }
  }

  /** Every linked server, folded, in the order the source holds them. */
  machines(): Machines {
    const servers = this.deps.linkedServers?.held() ?? NO_SERVERS
    const was = this.folded
    if (was !== null && was.servers === servers) return was.machines
    const machines: Machines = { here: MACHINE, remotes: servers.map((one) => serverMachine(one)) }
    this.folded = { servers, machines }
    return machines
  }

  /**
   * How each linked server's link stands, told the terminals to it: one that
   * lost its link is run again once its server is linked again.
   */
  private serversMoved(): void {
    if (this.agents === null || !this.deps.linkedServers) return
    for (const one of this.deps.linkedServers.held()) this.agents.serverMoved(one.name, one.link)
  }

  /** The window's beat. Returns at once. */
  beat(): void {
    if (this.stopped) return
    if (!this.serversOpened && this.deps.linkedServers) {
      this.serversOpened = true
      // A server's orchestrator on a turn or off one is escape's and the spinner's at once.
      this.deps.linkedServers.open(() => {
        this.talks?.turnsMoved()
        this.deps.draw()
      })
    }
    this.serversMoved()
  }

  /** Every server let go of. Safe twice. */
  async stop(): Promise<void> {
    this.stopped = true
    await this.deps.linkedServers?.close()
  }
}

/** The window's linked servers, read off its wiring. */
export function serversFor(
  wire: Wiring,
  subjects: {
    /** The window's viewer, for a server's passkey page; absent where nothing draws (`tade serve`). */
    files?: () => { openLink(url: string): Promise<void> }
  } = {},
): Servers {
  return new Servers({
    go: (place) => {
      wire.put(goElsewhere(wire.state, place))
      wire.draw()
    },
    talk: (machine) => {
      wire.put(showTalk(wire.state, talkTab(machine)))
      wire.draw()
    },
    draw: () => wire.draw(),
    view: (change) => {
      wire.put(change(wire.state))
      wire.draw()
    },
    viewOf: (machine) => ({
      closed: wire.state.there[machine]?.closed === true,
      hidden: hiddenThere(wire.state, machine),
    }),
    // Where nothing draws there is no browser: none is offered.
    ...(subjects.files && {
      openLink: async (url: string) => await subjects.files?.().openLink(url),
    }),
    ...(wire.opts.linkedServers ? { linkedServers: wire.opts.linkedServers } : {}),
    now: () => wire.now(),
    say: (said) => {
      wire.put(notice(wire.state, said, wire.now()))
      wire.draw()
    },
  })
    .withAgents(
      (servers) =>
        new ServerAgents(wire, {
          machines: () => servers.machines(),
          serverScreen: (machine, task) => servers.serverScreen(machine, task),
          serverTerminal: (machine, lane) => servers.serverTerminal(machine, lane),
          serverAct: (machine, verb, body) => servers.serverAct(machine, verb, body),
          serverNote: (machine, project, words) => servers.serverNote(machine, project, words),
          serverPress: (machine, press) => servers.serverPress(machine, press),
        }),
    )
    .withTalks(
      (servers) =>
        new ServerTalks(wire, {
          machines: () => servers.machines(),
          say: (machine) => servers.serverSay(machine),
          stop: (machine) => servers.serverStop(machine),
        }),
    )
}
