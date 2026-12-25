import type { EventInput } from '@tade/core/events'
import { printable } from '@tade/core/pure'
import { type Stall, stallStep } from '@tade/core/stalls'
import type { PlaceActed } from '@tade/web'
import { foldForgotten } from '@tade/workbench/servers-forgotten'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import {
  forgetThere,
  goElsewhere,
  hiddenProjectsThere,
  hiddenThere,
  hideProjectThere,
  hideThere,
  type Machines,
  type Place,
  type RemoteScreen,
  selectAgent,
  standOn,
  toggleClosedThere,
  unhideProjectsThere,
  unhideThere,
  withoutHidden,
} from '../machines.ts'
import { type AppState, notice } from '../model.ts'
import { type MenuItem, projectsMenuItems, remoteProjectMenuItems } from '../panels/menu/state.ts'
import { forgetServerPanel } from '../panels/small/state.ts'
import {
  agentScreen,
  forgotSays,
  HISTORY_QUERY,
  type PeekAskThere,
  type PeekThere,
  type PeopleAsk,
  type PeopleThere,
  type PlaceRead,
  type ServerHeld,
  type ServerSource,
  type ServerTerminal,
  serverMachine,
} from '../servers.ts'
import { showTalk, talkTab } from '../talk-tab.ts'
import { refOf } from '../there.ts'
import { remoteStanding } from '../view/standing.ts'
import { projectSays } from '../view/top.ts'
import type { Actions, Menus, Prompts, Subject, Submits, Wiring } from './context.ts'
import { hereName } from './places.ts'
import {
  actOnServer,
  actThere,
  addOnServer,
  noteOnServer,
  pressOnServer,
  type ServerActsDeps,
  type ServerPress,
} from './server-acts.ts'
import { ServerAgents, type ThereDoor } from './server-agent.ts'
import { ServerHere } from './server-here.ts'
import { ServerTalks } from './server-talk.ts'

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
  '\u0000projects': unhideProjectsThere,
  // Asked first: linking it again takes its desk and the person's passkey.
  '\u0000forget': (state, machine) => ({ ...state, panel: forgetServerPanel(machine) }),
}

/** How often the window looks for servers a terminal forgot (`tade server unlink`). */
export const FORGOTTEN_EVERY_MS = 5_000

/** A project's page on a server's desk (`desk/for-you.js`'s `searchOf`). */
export function deskOf(url: string, project: string): string {
  const at = new URL(url)
  at.pathname = '/'
  at.search = `?v=project&name=${encodeURIComponent(project)}`
  at.hash = ''
  return at.toString()
}

/**
 * The view items of a server's menu, in the words of what pressing each does
 * now: its tabs closed or shown again, and the rows hidden here listed again
 * where there are any.
 */
export function thereViewItems(view: {
  closed: boolean
  hidden: number
  /** Its projects hidden here (Hide here on a project's tab). */
  projects?: number
}): MenuItem[] {
  const projects = view.projects ?? 0
  return [
    { id: '\u0000close', label: view.closed ? 'Show its tabs' : 'Close its tabs' },
    ...(view.hidden > 0 ? [{ id: '\u0000hidden', label: `Show ${view.hidden} hidden here` }] : []),
    ...(projects > 0
      ? [
          {
            id: '\u0000projects',
            label: `Show ${projects} hidden project${projects === 1 ? '' : 's'}`,
          },
        ]
      : []),
  ]
}

/** The last item of a server's menu: forgetting the link here, which the server outlives. */
export const FORGET_ITEM: MenuItem = {
  id: '\u0000forget',
  label: 'Forget this server…',
  note: 'its link here, nothing there',
  danger: true,
  divider: true,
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
  viewOf?: (machine: string) => { closed: boolean; hidden: number; projects?: number }
  /** How every server is seen here, by its name: what the frame leaves out (`withoutHidden`). */
  there?: () => AppState['there']
  /**
   * A line into the journal this window holds: a server forgotten here, as
   * `server_unlinked` (`@tade/workbench/servers-forgotten`). Absent, nothing
   * is forgotten from here.
   */
  record?: (line: EventInput) => Promise<unknown>
  /**
   * Fold what a terminal forgot while this window held the journal (`tade
   * server unlink`): each written down by `record`, and handed back to drop.
   */
  foldForgotten?: (
    record: (line: EventInput) => Promise<unknown>,
  ) => Promise<{ taken: { server: string }[]; trouble: string | null }>
  /** Say that a press did what it said, where somebody is looking. */
  flash?: (said: string) => void
  /**
   * The Tade Servers this machine is linked to (`tade server link`), read by
   * whatever speaks `tade/1` (`servers.ts`). Absent, there are none.
   */
  linkedServers?: ServerSource
  /** Open an address in this machine's browser: where a server's passkey is pressed. */
  openLink?: (url: string) => Promise<void>
  /**
   * Something for this machine's orchestrator, to go with the next thing said:
   * what a linked server found stuck (`stall_found`). Absent, it is not told.
   */
  news?: (words: string) => void
}

/** The longest a server's sentence about a stall is told here: it was written there. */
const STALL_SAYS_MOST = 800

/** What one server's lines have said of stalls, read once each (`tellStalls`). */
interface StallsRead {
  /** The lines it was read from, so a beat with nothing new reads nothing. */
  lines: ServerHeld['lines'] | null
  /** The newest line read. */
  seq: number
  standing: Map<string, { seq: number; stall: Stall } | null>
  /** Which findings, by the line that said each, were told here. */
  told: Set<number>
}

export class Servers implements Subject {
  private readonly deps: ServersDeps
  /** The machines as last folded, and the held values they were folded from. */
  private folded: { servers: readonly ServerHeld[]; machines: Machines } | null = null
  /** Whether the linked servers have been opened: once, on the first beat. */
  private serversOpened = false
  /** When the window last looked for servers a terminal forgot, and whether it is looking now. */
  private forgottenAt = Number.NEGATIVE_INFINITY
  private folding = false
  /** What stopped the last fold, said once until it changes. */
  private foldTrouble: string | null = null
  private stopped = false
  /** An agent there, looked at, typed into and acted on (`server-agent.ts`), where the window has one. */
  private agents: ServerAgents | null = null
  /** Each server's orchestrator, talked to on its tab (`server-talk.ts`), where the window has one. */
  private talks: ServerTalks | null = null
  /** What a project's checkout and notes hold there, while you stand in it (`server-here.ts`). */
  private here: ServerHere | null = null
  /** What each server's lines have said of stalls, by its name. */
  private readonly stallsRead = new Map<string, StallsRead>()

  constructor(deps: ServersDeps) {
    this.deps = deps
  }

  /** Every server's projects, for the top row, the side and the strip — and nothing where there are none. */
  facts(): Partial<Frame> {
    const machines = this.machines()
    // Asked with none too: the tab of a server just unlinked hands its line back.
    const talks = this.talks?.facts() ?? {}
    if (machines.remotes.length === 0) return {}
    const there = this.deps.there?.()
    return {
      machines: there === undefined ? machines : withoutHidden(machines, there),
      ...this.agents?.facts(),
      ...this.here?.facts(),
      ...talks,
    }
  }

  /**
   * An agent on a linked server, opened with no terminal here: its history
   * there as `read`, else the words said to it on that server's surfaces.
   * Null where there is no such server.
   */
  serverScreen(machine: string, task: string, read: PlaceRead | null = null): RemoteScreen | null {
    const held = this.deps.linkedServers?.held().find((one) => one.name === machine)
    return held === undefined ? null : agentScreen(held, task, read)
  }

  /**
   * A page of an agent's history on a linked server — the newest, or the one
   * `query` asks for (`olderQuery`): null where nothing here reads one.
   */
  serverHistory(machine: string, task: string, query = HISTORY_QUERY): Promise<PlaceRead> | null {
    const source = this.deps.linkedServers
    if (!source?.read || !this.isServer(machine)) return null
    return source.read(machine, { name: 'work', task, n: null, query })
  }

  /** Whether a machine is a linked server, whose verbs are asked over `tade/1` (`server-acts.ts`). */
  /** Every linked server as it is held, in the window's order: where a link is handed out at (`wire/links.ts`). */
  linked(): readonly ServerHeld[] {
    return this.deps.linkedServers?.held() ?? []
  }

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

  /**
   * One verb carried to a linked server for the away view's rail (`places.ts`):
   * answered as a place answers, never thrown — but for a window that reads
   * no linked servers, where there is no such place.
   */
  placeAct(machine: string, verb: string, body: Record<string, unknown>): Promise<PlaceActed> {
    const source = this.deps.linkedServers
    if (!source) return Promise.reject(new Error('this window reads no linked servers'))
    return actThere({ source }, machine, verb, body)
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
    return { source }
  }

  /** What was typed, sent to the server whose orchestrator's tab is in front: false where none is. */
  say(said: string): boolean {
    return this.talks?.say(said) ?? false
  }

  /** Escape on a server's orchestrator's tab: its turn stopped there. False where none is in front. */
  interrupt(): boolean {
    return this.talks?.interrupt() ?? false
  }

  /** What is that server's while you stand in one of its projects (`ServerAgents.elsewhere`, `ServerHere.elsewhere`). */
  elsewhere(): Actions {
    return { ...this.agents?.elsewhere(), ...this.here?.elsewhere() }
  }

  /** What a project's checkout and notes hold on a linked server (`peek`): null for any other machine. */
  serverPeek(machine: string, ask: PeekAskThere): Promise<PeekThere> | null {
    const source = this.deps.linkedServers
    if (!source || !this.isServer(machine)) return null
    return source.peek(machine, ask)
  }

  /**
   * A linked server's people for one share here, or one of them picked for it
   * (`pick`): rejects with why where that server hands this machine's shares
   * to nobody, or is not one.
   */
  serverPeople(machine: string, ask: PeopleAsk): Promise<PeopleThere> {
    const source = this.deps.linkedServers
    if (!source?.people || !this.isServer(machine))
      return Promise.reject(new Error(`${machine} hands no share of this machine to its people`))
    return source.people(machine, ask)
  }

  /** What an agent there may be asked from here: looked at, typed into, told, stopped, parked. */
  actions(): Actions {
    return {
      ...this.agents?.actions(),
      // How a server is seen here: a view each, never a word to the server.
      'there-close:': (machine) => this.deps.view?.((state) => toggleClosedThere(state, machine)),
      // A machine's box down the rail: standing on it, this one for none named.
      'stand:': (machine) => this.stand(machine === '' ? null : machine),
      // The leader, then a digit: the machine in that place down the rail,
      // this one first.
      'stand-nth:': (n) => {
        const at = Number(n) - 2
        if (at === -1) return this.stand(null)
        const name = this.machines().remotes[at]?.name
        if (name !== undefined) this.stand(name)
      },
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

  /**
   * Stand on a machine (`standOn`): in the project there you are in, or its
   * first shown here, or — with none to stand in — on the machine itself,
   * where its orchestrator is the one below.
   */
  private stand(machine: string | null): void {
    const there = this.deps.there?.()
    const machines = there === undefined ? this.machines() : withoutHidden(this.machines(), there)
    // A machine's tile is the agents' list there: off the Inbox, if it was open.
    this.deps.view?.((state) => {
      const stood = standOn(state, machine, machines)
      return stood.side === 'decisions' ? { ...stood, side: 'agents' } : stood
    })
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

  /** Hand it what reads a project's checkout and notes there, which reaches the servers through it. */
  withHere(make: (servers: Servers) => ServerHere): this {
    this.here = make(this)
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
          const all = this.machines().remotes.find((one) => one.name === subject.machine)
          if (all === undefined) return []
          const there = this.deps.there?.()
          const machine =
            there === undefined
              ? all
              : (withoutHidden(this.machines(), there).remotes.find(
                  (one) => one.name === subject.machine,
                ) ?? all)
          const viewItems =
            this.deps.view && this.deps.viewOf ? thereViewItems(this.deps.viewOf(machine.name)) : []
          const forget = this.deps.record ? [FORGET_ITEM] : []
          if (machine.projects.length === 0) {
            const why =
              all.projects.length > 0
                ? 'every project there is hidden here'
                : machine.heard
                  ? 'no project is open there'
                  : 'nothing heard from it yet'
            return [{ id: '', label: machine.said ?? why, off: why }, ...viewItems, ...forget]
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
            ...viewItems,
            ...forget,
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
          const url = this.deps.linkedServers?.held().find((one) => one.name === machine.name)?.url
          return remoteProjectMenuItems({
            machine: machine.name,
            live: machine.link === 'live',
            talks: machine.talk !== null,
            desk: url === undefined || !this.deps.openLink ? null : deskOf(url, project.name),
          })
        },
        choose: async (subject, id) => {
          if (id === 'ask') this.deps.talk?.(subject.machine)
          if (id === 'hide') {
            this.deps.view?.((state) => hideProjectThere(state, subject.machine, subject.project))
            this.deps.flash?.(`${subject.project} hidden here · ${subject.machine} keeps it`)
          }
          if (id === 'desk') {
            const url = this.deps.linkedServers
              ?.held()
              .find((one) => one.name === subject.machine)?.url
            if (url !== undefined) await this.deps.openLink?.(deskOf(url, subject.project))
          }
        },
      },
    }
  }

  /** The question before a server is forgotten here, answered. */
  submits(): Submits {
    return { 'forget-server': (panel) => this.forget(panel.server) }
  }

  /**
   * Forget a linked server here (the chip's Forget, asked first): let go of
   * at once, asked to let this machine go, its folder removed, the journal
   * told, and how it was seen here gone with it. What could not be done is
   * put back into the question rather than behind it.
   */
  async forget(server: string): Promise<void> {
    const source = this.deps.linkedServers
    const record = this.deps.record
    const failed = (err: unknown) =>
      this.deps.view?.((state) =>
        state.panel?.kind === 'forget-server'
          ? { ...state, panel: { ...state.panel, busy: false, error: words(err) } }
          : state,
      )
    if (!source || !record) return void failed(new Error('this window cannot forget a server'))
    let forgot: Awaited<ReturnType<ServerSource['forget']>>
    try {
      forgot = await source.forget(server)
    } catch (err) {
      return void failed(err)
    }
    this.deps.view?.((state) =>
      forgetThere(
        state.panel?.kind === 'forget-server' ? { ...state, panel: null } : state,
        server,
      ),
    )
    this.deps.say(forgotSays(forgot))
    await record({
      type: 'server_unlinked',
      detail: {
        server: forgot.server,
        url: forgot.url,
        device: forgot.device,
        by: 'window',
        letGo: forgot.letGo,
        ...(forgot.why !== undefined ? { why: forgot.why } : {}),
        at: this.deps.now(),
      },
    }).catch((err: unknown) =>
      this.deps.say(`Forgetting ${server} is not in the journal: ${words(err)}`),
    )
  }

  /** Servers a terminal forgot while this window held the journal: written down, then dropped. */
  private async takeForgotten(): Promise<void> {
    const fold = this.deps.foldForgotten
    const record = this.deps.record
    const source = this.deps.linkedServers
    if (!fold || !record) return
    const { taken, trouble } = await fold(record)
    for (const one of taken) {
      await source?.forgotten(one.server)
      this.deps.view?.((state) => forgetThere(state, one.server))
      this.deps.say(`${one.server} was forgotten on this machine from a terminal.`)
    }
    if (trouble !== null && trouble !== this.foldTrouble)
      this.deps.say(`A server forgotten from a terminal is not in the journal yet: ${trouble}`)
    this.foldTrouble = trouble
  }

  /**
   * Every linked server, folded, in the order the source holds them, and this
   * machine by the one name every surface gives it (`hereName`: `machine.name`,
   * or `laptop`) — the away view's tile and a server's rail say the same, so
   * the window's rail does not call it `this Mac`. Read each time, so a rename
   * in Settings is on the rail at the next frame.
   */
  machines(): Machines {
    const servers = this.deps.linkedServers?.held() ?? NO_SERVERS
    const here = hereName()
    const was = this.folded
    if (was !== null && was.servers === servers && was.machines.here === here) return was.machines
    const machines: Machines = { here, remotes: servers.map((one) => serverMachine(one)) }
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
    this.tellStalls()
    const now = this.deps.now()
    if (!this.folding && now - this.forgottenAt >= FORGOTTEN_EVERY_MS) {
      this.forgottenAt = now
      this.folding = true
      void this.takeForgotten()
        .catch((err: unknown) => this.deps.say(`Servers forgotten from a terminal: ${words(err)}`))
        .finally(() => {
          this.folding = false
        })
    }
  }

  /**
   * What a linked server found stuck, told this machine's orchestrator: its
   * `stall_found` lines, as its `tasks` stream carried them. Each finding
   * standing is told once — on the first read of a server, those its lines
   * leave standing, and after it each new one — and one that went is not
   * told. A window opened again tells again what still stands, once: that is
   * the orchestrator here meeting it for the first time. Only the lines that
   * arrived since the last beat are read.
   */
  private tellStalls(): void {
    const news = this.deps.news
    if (!news) return
    for (const held of this.deps.linkedServers?.held() ?? NO_SERVERS) {
      let read = this.stallsRead.get(held.name)
      if (read?.lines === held.lines) continue
      const last = held.lines.at(-1)?.seq ?? 0
      // Its journal began again (a restore), or its lines were let go of here: read afresh.
      if (!read || last < read.seq) {
        read = { lines: null, seq: 0, standing: new Map(), told: read?.told ?? new Set() }
        this.stallsRead.set(held.name, read)
      }
      let from = held.lines.length
      while (from > 0 && (held.lines[from - 1]?.seq ?? 0) > read.seq) from--
      for (let at = from; at < held.lines.length; at++) {
        const line = held.lines[at]
        if (line) stallStep(read.standing, line)
      }
      read.lines = held.lines
      read.seq = Math.max(read.seq, last)
      for (const one of read.standing.values()) {
        if (!one || read.told.has(one.seq) || !one.stall.says) continue
        read.told.add(one.seq)
        const says = printable(one.stall.says).slice(0, STALL_SAYS_MOST)
        news(`On ${held.name}, the Tade Server: ${says}`)
        this.deps.say(`${held.name}: ${says}`)
      }
    }
  }

  /** Every server let go of. Safe twice. */
  async stop(): Promise<void> {
    this.stopped = true
    await this.deps.linkedServers?.close()
  }
}

/** An error as words. */
function words(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The window's linked servers, read off its wiring. */
export function serversFor(
  wire: Wiring,
  subjects: {
    /** The window's viewer, for a server's passkey page; absent where nothing draws (`tade serve`). */
    files?: () => { openLink(url: string): Promise<void> }
    /** A server's agent's address there, on the clipboard (`wire/links.ts`). */
    copyLink?: (server: string, task: string) => Promise<void>
  } = {},
  /** This machine's orchestrator's news: what a linked server found stuck. */
  news?: (words: string) => void,
): Servers {
  return new Servers({
    ...(news ? { news } : {}),
    go: (place) => {
      wire.put(
        place.agent
          ? selectAgent(wire.state, place.agent, place.machine)
          : goElsewhere(wire.state, place),
      )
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
      projects: hiddenProjectsThere(wire.state, machine),
    }),
    there: () => wire.state.there,
    record: (line) => wire.opts.client.log.append(line),
    foldForgotten: (record) => foldForgotten(wire.opts.home, record),
    flash: (said) => {
      wire.put(acknowledge(wire.state, said, wire.now()))
      wire.draw()
    },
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
          serverScreen: (machine, task, read) => servers.serverScreen(machine, task, read),
          serverHistory: (machine, task, query) => servers.serverHistory(machine, task, query),
          serverTerminal: (machine, lane) => servers.serverTerminal(machine, lane),
          serverAct: (machine, verb, body) => servers.serverAct(machine, verb, body),
          serverNote: (machine, project, words) => servers.serverNote(machine, project, words),
          serverPress: (machine, press) => servers.serverPress(machine, press),
          ...(subjects.copyLink ? { copyLink: subjects.copyLink } : {}),
        }),
    )
    .withHere(
      (servers) =>
        new ServerHere(wire, {
          machines: () => servers.machines(),
          peek: (machine, ask) => servers.serverPeek(machine, ask),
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
