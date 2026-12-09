import { stat } from 'node:fs/promises'
import {
  AWAKE,
  beat,
  CONNECT_SOURCES,
  CONNECT_TITLES,
  type Config,
  type ConnectSource,
  carriedSays,
  conflictDetail,
  type Inventory,
  loadConfig,
  machineLabel,
  printable,
  type RemoteConfig,
  type Waking,
  writtenAt,
} from '@tade/core'
import type { Held, MakeRemoteLink, Remote, RemoteLink } from '@tade/remotes-core'
import type { Snapshot, StartSaid } from '@tade/web'
import type { TakenWrite } from '@tade/workbench/carry'
import { heldIn } from '@tade/workbench/config-changes'
import type { HeldChange, NoteChange } from '@tade/workbench/memory'
import { runningCheckout, runningVersion } from '@tade/workbench/programs'
import {
  type LinkWord,
  lineFor,
  linkOf,
  REMOTE_LINKS,
  remoteOf,
  wordOf,
} from '@tade/workbench/remotes'
import type { Frame } from '../frame.ts'
import {
  type CommitOrder,
  machineThere,
  type Versus,
  versusByCommit,
  versusHere,
} from '../machine-there.ts'
import {
  goElsewhere,
  type Machine,
  type Machines,
  type Place,
  type RemoteProject,
  type RemoteScreen,
  skewOf,
  steadySkew,
  unheard,
} from '../machines.ts'
import { notice } from '../model.ts'
import { type RequestTherePanel, requestTherePanel } from '../panels/intake/there.ts'
import { projectsMenuItems } from '../panels/menu/state.ts'
import {
  type HeldNoteShown,
  REMOTES,
  type RemoteShown,
  remoteActions,
  type WaitingNoteShown,
} from '../panels/settings/remotes.ts'
import type { Panel } from '../panels.ts'
import type { Ui } from '../screen.ts'
import {
  type ServerHeld,
  type ServerSource,
  type ServerTerminal,
  serverMachine,
  serverScreen,
} from '../servers.ts'
import { showTalk, talkTab } from '../talk-tab.ts'
import { remoteStanding } from '../view/standing.ts'
import { projectSays } from '../view/top.ts'
import type { MachineActs } from './acts.ts'
import { Carries, type CarriesDeps } from './carry.ts'
import { recordChange } from './config-written.ts'
import {
  type Actions,
  clockOf,
  configPathOf,
  type Menus,
  type Prompts,
  type Subject,
  type Submits,
  type Wiring,
} from './context.ts'
import type { FleetFeeds, FleetSync } from './feeds.ts'
import { checkoutAt } from './fleet-checkout.ts'
import type { CheckoutHere } from './fleet-reload.ts'
import type { Tellable } from './handed.ts'
import type { InventoryThere } from './inventory.ts'
import { type Mirrors, mirrorsFor } from './mirrors.ts'
import { Moves, type MoveTools } from './moves.ts'
import {
  HELD_DOES,
  heldSaid,
  type SharedNotes,
  sharedNotesFor,
  type WaitingThere,
  waitingSaid,
} from './notes-shared.ts'
import type { Places } from './placing.ts'
import type { ProjectDoor } from './project-moves.ts'
import { ProjectionShared } from './projection-shared.ts'
import { type RemoteAgentDeps, RemoteAgents, type ThereDoor } from './remote-agent.ts'
import { RemoteAways } from './remote-away.ts'
import { RemoteMachines } from './remote-machine.ts'
import { closeThere, remoteProjectItems } from './remote-project.ts'
import { onlyActedOn, type RemoteReads, remoteReads, type ToldCopy } from './remote-reads.ts'
import { RemoteTalks, type RemoteTalkTools } from './remote-talk.ts'
import {
  actOnServer,
  addOnServer,
  noteOnServer,
  pressOnServer,
  type ServerActsDeps,
  type ServerPress,
} from './server-acts.ts'
import type { Settings } from './settings.ts'
import { type Asking, StartingThere } from './starting-there.ts'
import type { WatchTwinsHere } from './watch-where.ts'
import { MACHINE } from './web-panel.ts'

/** What the orchestrator's tools ask of other machines: a sentence passed on, work moved, and what each says. */
export type RemoteTools = RemoteTalkTools & RemoteReads & MoveTools

// The window's links to other machines' Tades it is an owner of: one link per
// `remotes.<name>`, held while the window is open.
//
// What it does on the window's beat, and nothing waits on any of it: carry the
// person's last keypress (so the remote does not buzz a phone at them), let the
// links dial what is due and drop what went quiet, and — when the gap between
// two beats says the machine was asleep (`core/src/sleep.ts`'s rule, the one
// the agents are woken by) — tell every link to let go and dial again now.
//
// **What it writes down is transitions** (`remote_linked`, `remote_unlinked`):
// up, down, ended, each once, never a line per redial. A remote that signed
// this machine out is also said in the strip, because that is the one thing
// about a link a person has to do something about.
//
// **It follows `remotes` in the file as well as in memory.** `tade remote add`
// writes the config from a shell, and a remote added with a window open should
// link without anybody restarting it, so each beat asks the file's modified
// time — one `stat` — and reads it again only when it moved. Nothing else in
// the config is taken from that read: every other key is still the window's
// own to apply (`Settings.use`), and this is the one reader of this one.
//
// **And it keeps this machine's setup in step there** (`carry.ts`): a carry
// when a link comes up, when the config moves, and hourly, and the presses on
// Settings › Remotes — which is the page this subject draws. **And the
// person's notes shared with each, both ways** (`notes-shared.ts`), so both
// orchestrators and every agent hear what they said to either. **And each
// one's branches fetched into a mirror** of every project here that is the
// same repository (`mirrors.ts`), for the forecast.
// **And work moved there** (`moves.ts`): queued work started on that machine
// instead, over the owner channel, and gone from this queue; and a running
// task handed over from the machine's menu — its agent told to commit and
// push, the work begun there on its branch, and the agent here stopped.
//
// **What each remote holds is drawn as its projects** (`facts`, folded by
// `machines.ts`, which is where everything another machine wrote is reduced
// to text): a tab per project under the machine's name, its agents down the
// side, and a row on the Spend page. Folded again only when a link's held
// value moved, because the frame asks four times a second.

/** No linked servers: one array, so a fold over none is kept. */
const NO_SERVERS: readonly ServerHeld[] = []

/** What the links need of the window, named once so a test can hand it over. */
export interface RemotesDeps {
  home: string
  /** The remotes as the window's config has them now. */
  remotes: () => Readonly<Record<string, RemoteConfig>>
  /** Where the config is, so a remote added from a shell is seen. */
  configPath: string
  /** When somebody last pressed a key in this window. */
  lastInputAt: () => number | null
  now: () => number
  /** One line for the journal. */
  log: (told: {
    type: 'remote_linked' | 'remote_unlinked' | 'remote_carried'
    detail: Record<string, string | number>
  }) => Promise<void>
  /** Said in the strip, where somebody has to act. */
  say: (said: string) => void
  /** The registry, or a test's. */
  links?: Readonly<Record<string, MakeRemoteLink>>
  /** What carrying this machine's setup there needs beyond the links. */
  carrying: Pick<
    CarriesDeps,
    | 'config'
    | 'secrets'
    | 'from'
    | 'onScreenWith'
    | 'said'
    | 'draw'
    | 'fold'
    | 'lines'
    | 'found'
    | 'take'
    | 'conflicted'
  >
  /** Whether Settings is open, so its Remotes page is drawn. */
  settingsOpen: () => boolean
  /** The panel open now, for the AWAY VIEW panel's tabs; absent, none ever is. */
  panel?: () => Panel | null
  /** What this machine is called in a sentence: `this Mac`. */
  here: string
  /** Stand in a project on another machine. */
  go: (place: Place) => void
  /** Stop standing in it, where you are: it was closed there. */
  leave?: (place: Place) => void
  /** Put a machine's orchestrator's tab in front, the line open on it. */
  talk?: (machine: string) => void
  /** Something a remote holds moved: a frame, to draw it. */
  draw: () => void
  /**
   * The Tade Servers this machine is linked to (`tade server link`), read by
   * whatever speaks `tade/1` (`servers.ts`): drawn after the remotes, as
   * machines whose work is only read from here. Absent, there are none.
   */
  linkedServers?: ServerSource
  /** Open a file here in the viewer: a copy of another machine's document, once it is read. */
  open?: (path: string) => void
  /** Put a page in front: one of another machine's requests, read-only. */
  show?: (panel: RequestTherePanel) => void
  /** Open an address in this machine's browser: GitHub's or Slack's, for connecting it on a remote. */
  openLink?: (url: string) => Promise<void>
  /** This machine's Tade, which each remote's is held against: `runningVersion` unless a test says. */
  version?: string
  /**
   * This machine's Tade checkout, which a checkout there is held against by
   * commit where the versions are the same: absent, the one this window runs
   * from (`runningCheckout`), which for an install is none.
   */
  checkout?: CheckoutHere
  /**
   * A link moved: what it says of the machine at its other end, for the
   * record of which machines are up (`machines-seen.ts`). Absent, nothing is
   * written of it.
   */
  seen?: (held: Held) => void
  /** What was asked of another machine to start moved: the pages open here are told. */
  startsMoved?: () => void
  /**
   * This machine's own figures (`host-figures.ts`), said to every remote with
   * this machine's word that it is up. Absent, none are said.
   */
  figures?: () => unknown
  /** The hub that owns this machine's conversation, none of which is written down here. */
  ownedBy?: () => string | null
  /** What each machine that links here told this one of itself, for the reading tools. */
  told?: () => readonly ToldCopy[]
}

/** How often a checkout there is held against HEAD here again, while it says the same commit. */
const COMMIT_LOOK_MS = 60_000

export class Remotes implements Subject {
  private readonly deps: RemotesDeps
  /** One link per kind in use, made the first time a remote needs it. */
  private readonly links = new Map<string, RemoteLink>()
  /** Which kind of link holds each remote, by its name in the registry. */
  private readonly holder = new Map<string, string>()
  /** The word each remote was last written down as, so a line goes only on a change. */
  private readonly words = new Map<string, LinkWord>()
  /** The remotes read out of the file, once it has moved since the window opened. */
  private fromFile: Readonly<Record<string, RemoteConfig>> | null = null
  private fileAt: number | null = null
  private reading = false
  private waking: Waking = AWAKE
  /** The remotes no registered link reaches, each said once. */
  private readonly unreachable = new Set<string>()
  /** Each remote whose Tade was said to be behind this one's, and which two versions it was said of. */
  private readonly behindSaid = new Map<string, string>()
  /** This machine's checkout, which each checkout there is held against by commit. */
  private readonly checkout: CheckoutHere
  /** Each checkout there against HEAD here, by commit, and which commit and when it was asked of. */
  private readonly commits = new Map<string, { of: string; at: number; versus: Versus | null }>()
  /** The remotes whose commit is being asked of git now: one ask each at a time. */
  private readonly askingCommit = new Set<string>()
  /** Why what is held of each remote could not be kept on disk, as last said: said once. */
  private readonly keptSaid = new Map<string, string | null>()
  /** What reading the file last said went wrong, so it is said once and not every beat. */
  private trouble: string | null = null
  private stopped = false
  /** This machine's setup, kept in step on each remote (`carry.ts`). */
  private readonly carries: Carries
  /** The machines as last folded, and the held values and answers they were folded from. */
  private folded: {
    names: readonly string[]
    helds: readonly (Held | null)[]
    about: number
    servers: readonly ServerHeld[]
    machines: Machines
  } | null = null
  /** Whether the linked servers have been opened: once, on the first beat. */
  private serversOpened = false
  /** What was asked to start on them and not yet said to have (`starting-there.ts`). */
  private readonly starts = new StartingThere({
    now: () => this.deps.now(),
    draw: () => {
      if (this.stopped) return
      this.deps.draw()
      this.deps.startsMoved?.()
    },
  })
  /** How far this clock is ahead of each remote's, as of the projection it was told with. */
  private readonly skews = new Map<string, { projection: object; skew: number }>()
  /** An agent there, looked at, typed into and acted on (`remote-agent.ts`), where the window has one. */
  private agents: RemoteAgents | null = null
  /** Each machine's orchestrator, talked to on its tab (`remote-talk.ts`), where the window has one. */
  private talks: RemoteTalks | null = null
  /** The person's notes, shared with each machine (`notes-shared.ts`), where the window has them. */
  private notes: SharedNotes | null = null
  /** Every machine's journal, kept here and handed on (`feeds.ts`), where the heart keeps them. */
  private feeds: FleetFeeds | null = null
  /** Each machine's branches, mirrored here (`mirrors.ts`), where the window has them. */
  private mirrors: Mirrors | null = null
  /** What each machine says it is, asked as its owner (`remote-machine.ts`), where the window asks. */
  private about: RemoteMachines | null = null
  /** Work moved to another machine (`moves.ts`), where the window moves any. */
  private moves: Moves | null = null
  /** This machine's projection, told every machine it links to (`projection-shared.ts`). */
  private projection: ProjectionShared | null = null
  /** Each machine's away view, on its tab of the AWAY VIEW panel (`remote-away.ts`). */
  private aways: RemoteAways | null = null

  constructor(deps: RemotesDeps) {
    this.deps = deps
    this.checkout = deps.checkout ?? checkoutAt(runningCheckout()?.root ?? null)
    this.carries = new Carries({
      ...deps.carrying,
      home: deps.home,
      configPath: deps.configPath,
      reach: (name) => this.reach(name),
      log: (line) => deps.log(line),
      say: (said) => deps.say(said),
      now: deps.now,
    })
  }

  /** Every remote's projects, for the top row, the side and Spend — and nothing where there are none. */
  facts(): Partial<Frame> {
    const machines = this.machines()
    // Asked with none too: the tab of a remote just taken out hands its line back.
    const talks = this.talks?.facts() ?? {}
    if (machines.remotes.length === 0) return {}
    return { machines, ...this.agents?.facts(), ...talks, ...this.moves?.facts() }
  }

  /**
   * An agent on a linked server, opened on its conversation as its tasks were
   * read: null where that machine is no linked server, or a remote has its name.
   */
  serverScreen(machine: string, task: string): RemoteScreen | null {
    if (machine in (this.fromFile ?? this.deps.remotes())) return null
    const held = this.deps.linkedServers?.held().find((one) => one.name === machine)
    return held === undefined ? null : serverScreen(held, task)
  }

  /** Whether a machine is a linked server, whose verbs are asked over `tade/1` (`server-acts.ts`). */
  isServer(machine: string): boolean {
    if (machine in (this.fromFile ?? this.deps.remotes())) return false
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

  /** A note about a project on a linked server, kept by the person's Tade there. */
  /** A press about a linked server's queued work, schedules or checks, as the verb its look's `was` is for. */
  serverPress(machine: string, press: ServerPress): Promise<string> {
    return pressOnServer(this.serverActsDeps(), machine, press)
  }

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

  /** What was typed, sent to the machine whose orchestrator's tab is in front: false where none is. */
  say(said: string): boolean {
    return this.talks?.say(said) ?? false
  }

  /** Escape on a machine's orchestrator's tab: its turn stopped there. False where none is in front. */
  interrupt(): boolean {
    return this.talks?.interrupt() ?? false
  }

  /** A machine's orchestrator's turn stopped there, said in the strip. */
  async stopOn(name: string): Promise<void> {
    await this.talks?.stopOn(name)
  }

  /** `/login` on a machine's orchestrator's tab: its orchestrator's own sign-in, there. */
  signInOrchestrator(name: string): Promise<void> {
    return this.carries.signInOrchestrator(name)
  }

  /**
   * What the orchestrator's `tade_remote_tell` does, and what its reading tools
   * answer when they name a machine (`remote-reads.ts`), answered from this window.
   */
  tools(): RemoteTools {
    return {
      tell: async (req) => {
        const there = onlyActedOn(this, req.machine, 'nothing is passed to its orchestrator')
        if (there !== null) throw new Error(there)
        if (this.talks === null) throw new Error('this window talks to no other machine')
        return this.talks.tell(req)
      },
      move: async (req) => {
        const there = onlyActedOn(this, req.machine, 'no work is moved to it')
        if (there !== null) throw new Error(there)
        if (this.moves === null) throw new Error('this window moves no work to another machine')
        return this.moves.tools().move(req)
      },
      ...remoteReads(this, (at) => clockOf(at)),
    }
  }

  /**
   * Where a plan's work may go (`placing.ts`): the machines linked here, which
   * are up, the one project each has that is a project here's repository, and
   * sending queued work there as a take. Null where this window moves none.
   */
  places(): Places | null {
    const moves = this.moves
    if (moves === null) return null
    return {
      machines: () => this.machines().remotes.map((one) => one.name),
      up: (machine) => this.reachFor(machine)?.live === true,
      projectThere: (machine, project) => {
        const there = (this.mirrors?.sameAs(project) ?? []).filter((one) => one.machine === machine)
        return there.length === 1 && there[0] ? there[0].project : null
      },
      send: (task, machine, how) => moves.startThere(task, machine, 'orchestrator', how),
    }
  }

  /**
   * What an agent there may be asked from here — looked at, typed into, told,
   * stopped, parked — and one of a machine's documents read here.
   */
  /** What is that machine's while you stand in one of its projects (`RemoteAgents.elsewhere`). */
  elsewhere(): Actions {
    return this.agents?.elsewhere() ?? {}
  }

  actions(): Actions {
    return {
      ...this.agents?.actions(),
      ...this.moves?.actions(),
      // A name ending in `:` is handed the rest of a press's name; without it no press reaches it.
      'remote-document:': (rest) => this.readDocument(rest),
      // `<machine> <project>`: a project's tab there, its `×` — that machine's own close.
      'remote-close:': (rest) => this.closeThere(rest),
      // `<machine> <item>`: one of its requests, on a page that only reads.
      'remote-request:': (rest) => {
        const [machine = '', ...item] = rest.split(' ')
        const one = this.machines()
          .remotes.find((there) => there.name === machine)
          ?.detail.requests.find((request) => request.item === item.join(' '))
        if (one === undefined) return this.deps.say(`${machine} no longer lists that request`)
        this.deps.show?.(requestTherePanel(machine, one.item, one.title ?? one.item))
      },
    }
  }

  /** The machine and its project a `<machine> <project>` names, as folded now, or null. */
  private projectThere(rest: string): { machine: Machine; project: RemoteProject } | null {
    const [name = '', project = ''] = rest.split(' ')
    const machine = this.machines().remotes.find((one) => one.name === name)
    const found = machine?.projects.find((one) => one.name === project)
    return machine && found ? { machine, project: found } : null
  }

  /** A project's tab on another machine, closed there — or why not, said. */
  private async closeThere(rest: string): Promise<void> {
    const there = this.projectThere(rest)
    if (there === null)
      return this.deps.say(`${rest.replace(' ', ' on ')} is not open there any more`)
    try {
      this.deps.say(await closeThere((name) => this.reach(name), there.machine, there.project))
      this.deps.leave?.({ machine: there.machine.name, project: there.project.name })
    } catch (err) {
      this.deps.say(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * `<machine> <task> <name>`: one of that machine's documents, read into a copy
   * here (`RemoteMachines.document`) and opened in the viewer — or why not, said.
   */
  private async readDocument(rest: string): Promise<void> {
    const [machine = '', task = '', ...name] = rest.split(' ')
    try {
      if (this.about === null || this.deps.open === undefined) {
        throw new Error('this window reads no other machine’s documents')
      }
      this.deps.open(await this.about.document(machine, task, name.join(' ')))
    } catch (err) {
      this.deps.say(err instanceof Error ? err.message : String(err))
    }
  }

  prompts(): Prompts {
    return this.agents?.prompts() ?? {}
  }

  /** The panels that are another machine's, carried out there (`remote-disk.ts`, `remote-away.ts`). */
  submitsThere(): Submits {
    return { ...this.agents?.submitsThere(), ...this.aways?.submitsThere() }
  }

  promptsThere(): Prompts {
    return this.agents?.promptsThere() ?? {}
  }

  /** Stand in a project on another machine. */
  go(place: Place): void {
    this.deps.go(place)
  }

  /** A shell in one of that machine's projects, in a lane here — or why not, said. */
  async shellThere(machine: string, project: string): Promise<void> {
    if (this.agents === null)
      return this.deps.say('this window opens no terminal to another machine')
    await this.agents.shell(machine, project)
  }

  /** Words said to an agent on another machine, as its own `steer`: what it answered, or thrown. */
  async steerThere(machine: string, agent: string, said: string): Promise<string> {
    if (this.agents === null)
      throw new Error('this window tells no agent on another machine anything')
    return this.agents.steerThere(machine, agent, said)
  }

  /** Where a row of another machine's goes (`there.ts`): the agents there, which carry every press. */
  there(): ThereDoor | null {
    return this.agents
  }

  /** Hand it what opens an agent there, which reaches the links through it. */
  withAgents(make: (remotes: Remotes) => RemoteAgents): this {
    this.agents = make(this)
    return this
  }

  /** Hand it what talks to each machine's orchestrator, which reaches the links through it. */
  withTalks(make: (remotes: Remotes) => RemoteTalks): this {
    this.talks = make(this)
    return this
  }

  /** Hand it what shares the person's notes with each machine, which reaches the links through it. */
  withNotes(make: (remotes: Remotes) => SharedNotes): this {
    this.notes = make(this)
    return this
  }

  /** Hand it the heart's journals of other machines, shared with each machine this one links to. */
  /** Tell every machine linked here this one's projection, so a page there draws it. */
  withProjection(shared: ProjectionShared): this {
    this.projection = shared
    return this
  }

  withFeeds(feeds: FleetFeeds | undefined): this {
    this.feeds = feeds ?? null
    return this
  }

  /** Where this machine and one it links to last stood (`feeds.ts`), or null where they have not compared. */
  syncedWith(name: string): FleetSync | null {
    return this.feeds?.syncedWith(name) ?? null
  }

  /** Hand it what mirrors each machine's branches here, which reaches the links through it. */
  withMirrors(make: (remotes: Remotes) => Mirrors): this {
    this.mirrors = make(this)
    return this
  }

  /** Hand it what asks each machine what it is, which reaches the links through it. */
  withMachines(make: (remotes: Remotes) => RemoteMachines): this {
    this.about = make(this)
    return this
  }

  /** Hand it what shows each machine's away view on its tab, which reaches the links through it. */
  withAways(make: (remotes: Remotes) => RemoteAways): this {
    this.aways = make(this)
    return this
  }

  /** Hand it what moves work to another machine, which reaches the links through it. */
  withMoves(make: (remotes: Remotes) => Moves): this {
    this.moves = make(this)
    return this
  }

  /** What asks each machine what it is, reads its documents and runs its tools that read; or null. */
  asked(): RemoteMachines | null {
    return this.about
  }

  /**
   * What each remote last said it has (`/api/machine`'s inventory), with when
   * — kept when its link goes down, so it is drawn as of then.
   */
  inventories(): InventoryThere[] {
    return Object.keys(this.fromFile ?? this.deps.remotes()).map((name) => {
      const held = this.about?.held(name) ?? null
      const answer = held?.answer ?? null
      const link = this.links.get(this.holder.get(name) ?? '')?.held(name)?.link.kind ?? null
      return {
        name,
        inventory: answer?.inventory ?? null,
        at: answer?.inventory ? (held?.at ?? null) : null,
        trouble:
          link === 'down'
            ? 'down'
            : link === 'ended'
              ? 'signed_out'
              : answer !== null && answer.inventory === undefined
                ? 'too_old'
                : null,
        said:
          held?.said ??
          (answer === null
            ? 'it has not answered yet'
            : answer.inventory === undefined
              ? 'it runs a Tade that does not say what it has yet: update it there'
              : null),
      }
    })
  }

  /** What moves work to another machine, for an agent's own menu; or null. */
  moved(): Moves | null {
    return this.moves
  }

  /** Each machine's branches as mirrored here, or null where the window keeps no mirrors. */
  mirrored(): Mirrors | null {
    return this.mirrors
  }

  /** The link holding one remote, the remote as opened, and whether it is up — or null. */
  reachFor(name: string): { link: RemoteLink; remote: Remote; live: boolean } | null {
    return this.reach(name)
  }

  /** How far this clock is ahead of a remote's, as its last projection said: 0 where unknown. */
  skewOf(name: string): number {
    return this.skews.get(name)?.skew ?? 0
  }

  /**
   * A machine's name along the top opens its projects; choosing one stands in
   * it. An agent there's models are its own (`RemoteAgents.menus`).
   */
  menus(): Menus {
    return {
      machine: {
        title: (subject) => subject.machine,
        items: (subject) => {
          const machine = this.machines().remotes.find((one) => one.name === subject.machine)
          if (machine === undefined) return []
          // What can go there from here: agents running here, handed over.
          const moves = this.moves?.menuItems(machine.name) ?? []
          if (machine.projects.length === 0) {
            const why = machine.heard ? 'no project is open there' : 'nothing heard from it yet'
            return [{ id: '', label: machine.said ?? why, off: why }, ...moves]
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
            ...moves,
          ]
        },
        choose: (subject, project) => {
          if (this.moves?.chose(subject.machine, project) === true) return
          if (project !== '') this.deps.go({ machine: subject.machine, project })
        },
      },
      'remote-project': {
        title: (subject) => `${subject.project} on ${subject.machine}`,
        items: (subject) => {
          const there = this.projectThere(`${subject.machine} ${subject.project}`)
          if (there === null) {
            const why = `it is not open on ${subject.machine} any more`
            return [{ id: '', label: subject.project, off: why }]
          }
          return remoteProjectItems(there.machine, there.project)
        },
        choose: (subject, id) => {
          if (id === 'ask') this.deps.talk?.(subject.machine)
          if (id === 'close') return this.closeThere(`${subject.machine} ${subject.project}`)
        },
      },
      ...this.agents?.menus(),
    }
  }

  /** What each machine that links here told this one of itself (`ProjectionsHeld`): none, absent. */
  told(): readonly ToldCopy[] {
    return this.deps.told?.() ?? []
  }

  /** What every remote holds, folded, in the order the config names them. */
  machines(): Machines {
    return this.starts.over(this.heard())
  }

  /** What is said of the starts asked of one machine, by task id: what a page here is told of it. */
  startingOn(machine: string): Record<string, StartSaid> | undefined {
    return this.starts.on(machine, this.heard())
  }

  /**
   * Work asked to start on a machine, drawn there as starting from now until
   * its row there says how it stands; how the asking went is told on what
   * comes back.
   */
  startAsked(machine: string, task: string, word: string): Asking {
    return this.starts.begin(machine, task, word, this.heard())
  }

  /** The machines, as each last said it stands. */
  private heard(): Machines {
    const names = Object.keys(this.fromFile ?? this.deps.remotes())
    const helds = names.map(
      (name) => this.links.get(this.holder.get(name) ?? '')?.held(name) ?? null,
    )
    const about = this.about?.revision() ?? 0
    const servers = this.deps.linkedServers?.held() ?? NO_SERVERS
    const was = this.folded
    if (
      was !== null &&
      was.about === about &&
      was.servers === servers &&
      was.names.length === names.length &&
      was.names.every((name, at) => name === names[at]) &&
      was.helds.every((held, at) => held === helds[at])
    )
      return was.machines
    const machines: Machines = {
      here: this.deps.here,
      remotes: names.map((name, at) => {
        const held = helds[at] ?? null
        const told = this.about?.held(name) ?? null
        if (held !== null) return machineThere(held, this.skewFor(name, held), told)
        return unheard(name, this.unreachable.has(name) ? 'no link here can reach it' : null)
      }),
    }
    // A server is drawn after the remotes, and never in place of one: a remote
    // of the same name keeps it, and the server is said once and not drawn.
    const taken = new Set(names)
    const shown = servers.filter((one) => !taken.has(one.name))
    if (shown.length !== servers.length)
      this.sameNamed(servers.filter((one) => taken.has(one.name)))
    const all: Machines =
      shown.length === 0
        ? machines
        : { ...machines, remotes: [...machines.remotes, ...shown.map((one) => serverMachine(one))] }
    this.folded = { names, helds, about, servers, machines: all }
    return all
  }

  /**
   * What the links know of other machines for one project here's watches
   * (`watchWhere`): every remote, the ones that have said what their projects
   * are and whose projection is held, and their projects that are this one's
   * repository with the watches each says it looks with there.
   */
  watchTwins(project: string): WatchTwinsHere {
    const machines = this.machines().remotes
    const mirrors = this.mirrors
    const told = new Set(
      machines
        .filter((one) => one.heard && mirrors?.toldBy(one.name) === true)
        .map((one) => one.name),
    )
    const twins = (mirrors?.sameAs(project) ?? []).map((one) => ({
      ...one,
      watching:
        machines
          .find((machine) => machine.name === one.machine)
          ?.projects.find((there) => there.name === one.project)?.watching ?? null,
    }))
    return { remotes: machines.map((one) => one.name), told, twins }
  }

  /** How far apart the two clocks are, asked once per projection (`skewOf`). */
  private skewFor(name: string, held: Held): number {
    const kept = this.skews.get(name)
    if (held.projection === null || kept?.projection === held.projection) return kept?.skew ?? 0
    const skew = steadySkew(kept?.skew ?? null, skewOf(held))
    this.skews.set(name, { projection: held.projection, skew })
    return skew
  }

  /**
   * What the Remotes page draws, while Settings is open — and the AWAY VIEW
   * panel's tabs, one per machine, with the away view of the one in front
   * where that is another machine's.
   */
  panel(): Frame['panel'] {
    const shown = this.deps.panel?.()
    if (shown?.kind === 'away' && this.aways !== null) {
      const machines = this.machines().remotes
      const there = shown.there
      if (there !== undefined) this.aways.looking(there)
      const machine = machines.find((one) => one.name === there) ?? null
      return {
        awayTabs: this.aways.tabs(machines),
        ...(there !== undefined &&
          machine !== null && {
            awayThere: this.aways.view(there, machine),
          }),
      }
    }
    return this.deps.settingsOpen() ? { remotes: this.shown() } : {}
  }

  inputs() {
    if (this.deps.panel?.()?.kind === 'away') {
      return { awayMachines: this.machines().remotes.map((one) => one.name) }
    }
    return this.deps.settingsOpen() ? { remoteActions: remoteActions(this.shown()) } : {}
  }

  /**
   * A press on the Remotes page — with the window's door that closes a project
   * here, for the last step of moving one there (`moves.ts`).
   */
  action(choice: string, projects?: ProjectDoor): Promise<void> {
    // A change that machine gave to a note taken here, taken or left on the person's press here.
    const note = /^remote:note-(take|leave):[^:]+:([0-9a-f]{16})$/.exec(choice)
    if (note?.[1] && note[2]) {
      this.settleNote(note[2], note[1] === 'take' ? 'take' : 'leave')
      return Promise.resolve()
    }
    if (this.moves !== null && choice.startsWith('remote:move-')) {
      return this.moves.projects.step(choice, projects)
    }
    // Look again at its records, there: the look's own rule, a press somebody made.
    if (choice.startsWith('remote:records:')) {
      return this.about?.lookAgain(choice.slice('remote:records:'.length)) ?? Promise.resolve()
    }
    // A step of connecting a source there: that machine mints the word, and
    // the source opens in this machine's browser to make or install the app.
    const connect = /^remote:connect:([^:]+):([a-z]+):(make|install)$/.exec(choice)
    const source = CONNECT_SOURCES.find((one) => one === connect?.[2])
    if (connect?.[1] && source !== undefined && connect[3]) {
      return this.connect(connect[1], source, connect[3] as 'make' | 'install')
    }
    return this.carries.action(choice)
  }

  /** One press on a held change to a note, said on the page whatever came of it. */
  private settleNote(digest: string, answer: 'take' | 'leave'): void {
    if (this.notes === null) return
    try {
      this.deps.carrying.said(this.notes.settle(digest, answer, 'window'), null)
    } catch (err) {
      this.deps.carrying.said(null, err instanceof Error ? err.message : String(err))
    }
    this.deps.draw()
  }

  /** One press on connecting a source there, said where somebody is looking whatever came of it. */
  private async connect(
    name: string,
    source: ConnectSource,
    act: 'make' | 'install',
  ): Promise<void> {
    const about = this.about
    if (about === null || about === undefined) return
    const title = CONNECT_TITLES[source]
    const app = source === 'github' ? 'the App' : 'the app'
    try {
      const open = await about.connectPress(name, source, act)
      await this.deps.openLink?.(open)
      this.deps.say(
        act === 'make'
          ? source === 'github'
            ? `${title} opens in your browser to make ${app} for ${name}; it sends you to ${name} after`
            : `${title} opens in your browser to make ${app} for ${name}; its secrets go in at ${name}'s own /connect`
          : `${title} opens in your browser to install ${app} for ${name}`,
      )
    } catch (err) {
      this.deps.say(err instanceof Error ? err.message : String(err))
    }
  }

  private shown(): RemoteShown[] {
    const remotes = this.fromFile ?? this.deps.remotes()
    const machines = this.machines().remotes
    return this.carries.shown(
      Object.entries(remotes).map(([name, one]) => {
        const held = this.reach(name)
        return {
          name,
          address: one.ssh,
          link: linkSaid(
            held === null
              ? null
              : (this.links.get(this.holder.get(name) ?? '')?.held(name) ?? null),
          ),
          live: held?.live === true,
          machine: machines.find((machine) => machine.name === name) ?? null,
          versus: this.versusOf(machines.find((machine) => machine.name === name) ?? null),
          ...(this.moves === null ? {} : { moves: this.moves.projects.projectMoves(name) }),
          held: heldShown(this.notes?.held() ?? [], name),
          waiting: waitingShown(this.notes?.waitingOn(name) ?? [], name),
        }
      }),
    )
  }

  /**
   * One remote's Tade against this machine's, out of what it last said it is:
   * by version, and where that says nothing, by its checkout's commit against
   * HEAD here, as git last answered (`lookAtCommits`).
   */
  private versusOf(machine: Machine | null): Versus | null {
    const about = machine?.detail.about
    if (machine === null || !about?.version) return null
    const versus = versusHere(about.version, this.deps.version ?? runningVersion(), this.deps.here)
    if (versus !== null || about.commit === null) return versus
    const known = this.commits.get(machine.name)
    return known?.of === about.commit ? known.versus : null
  }

  /**
   * Each checkout there held against HEAD here, by commit, off the beat: git
   * asked asynchronously, once for each commit it says and again every
   * `COMMIT_LOOK_MS` as HEAD here moves, one ask a remote at a time, and drawn
   * when the answer changes what the line says.
   */
  private lookAtCommits(now: number): void {
    for (const machine of this.machines().remotes) {
      const there = machine.detail.about?.commit ?? null
      const name = machine.name
      if (there === null || this.askingCommit.has(name)) continue
      const known = this.commits.get(name)
      if (known?.of === there && now - known.at < COMMIT_LOOK_MS) continue
      this.askingCommit.add(name)
      void this.commitVersus(there)
        .then((versus) => {
          const was = this.commits.get(name)
          this.commits.set(name, { of: there, at: now, versus })
          if (was?.of !== there || was.versus?.said !== versus?.said) this.deps.draw()
        })
        .finally(() => this.askingCommit.delete(name))
    }
  }

  /**
   * A commit there against HEAD here: behind where it is an ancestor of HEAD,
   * ahead where HEAD is one of its, and apart where git here can place it
   * neither way; `cannot tell` where git here failed to say whether it is
   * behind. No HEAD here says nothing.
   */
  private async commitVersus(there: string): Promise<Versus | null> {
    const head = await this.checkout.head()
    if (head === null || there === head) return null
    const behind = await this.checkout.behind(there, head)
    // Not behind is already the answer, so a second look that cannot tell leaves it apart.
    const order: CommitOrder =
      behind !== 'not behind'
        ? behind
        : (await this.checkout.behind(head, there)) === 'behind'
          ? 'ahead'
          : 'apart'
    return versusByCommit(there, head, this.deps.here, order)
  }

  /**
   * Say in the strip, once, a remote whose Tade is behind this one's — and
   * again only once either moves — where it can be upgraded from: Settings ›
   * Remotes, or `tade host upgrade` there. Nothing while it is not behind.
   */
  private sayBehind(): void {
    for (const machine of this.machines().remotes) {
      const versus = this.versusOf(machine)
      const there = machine.detail.about?.version ?? ''
      const key = `${there}<${this.deps.version ?? runningVersion()}`
      // Behind by commit is the line's, not the strip's: a reload moves it, not an upgrade there.
      if (!versus?.behind || versus.commit) {
        this.behindSaid.delete(machine.name)
        continue
      }
      if (this.behindSaid.get(machine.name) === key) continue
      this.behindSaid.set(machine.name, key)
      this.deps.say(
        `${machine.name} runs Tade ${there}, ${versus.said}: Upgrade Tade there in Settings › Remotes, or \`tade host upgrade\` on it`,
      )
    }
  }

  /** The link holding one remote, the remote as opened, and whether it is up. */
  private reach(name: string) {
    const kind = this.holder.get(name)
    const link = kind === undefined ? undefined : this.links.get(kind)
    const config = (this.fromFile ?? this.deps.remotes())[name]
    if (link === undefined || config === undefined) return null
    return {
      link,
      remote: remoteOf(name, config),
      live: link.held(name)?.link.kind === 'live',
    }
  }

  /**
   * How each linked server's link stands, told the terminals to it: one that
   * lost its link is run again once its server is linked again. A remote of
   * the same name is that machine, not the server (`isServer`).
   */
  private serversMoved(): void {
    if (this.agents === null || !this.deps.linkedServers) return
    const remotes = this.fromFile ?? this.deps.remotes()
    for (const one of this.deps.linkedServers.held()) {
      if (!(one.name in remotes)) this.agents.serverMoved(one.name, one.link)
    }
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
    const now = this.deps.now()
    this.follow(this.fromFile ?? this.deps.remotes())
    this.waking = beat(this.waking, now)
    const woke = this.waking.slept !== null
    for (const link of this.links.values()) {
      link.present(this.deps.lastInputAt())
      // When it went is told to each remote once the link is back, so its
      // record says this machine slept rather than that it was lost.
      if (woke) link.wake(now, now - (this.waking.slept ?? 0))
      link.beat(now)
    }
    this.carries.beat([...this.holder.keys()])
    void this.notes?.beat([...this.holder.keys()])
    void this.feeds?.beat([...this.holder.keys()], (name) => this.reachFor(name))
    this.projection?.beat([...this.holder.keys()], (name) => this.reachFor(name))
    void this.mirrors?.beat([...this.holder.keys()])
    this.about?.beat([...this.holder.keys()])
    // The away view of the machine whose tab is in front, while it is.
    const shown = this.deps.panel?.()
    if (shown?.kind === 'away' && shown.there !== undefined) this.aways?.looking(shown.there)
    this.lookAtCommits(now)
    this.sayBehind()
    this.serversMoved()
    this.agents?.beat()
    this.moves?.beat(this.waking.slept)
    void this.reread()
  }

  /** What is held for every remote, in the order they were opened. */
  held(): Held[] {
    const all: Held[] = []
    for (const link of this.links.values()) {
      for (const name of link.names()) {
        const held = link.held(name)
        if (held !== null) all.push(held)
      }
    }
    return all
  }

  /**
   * Every link closed, each remote told goodbye first — this machine's Tade is
   * closing, so each records it `closed` rather than lost (`seen.ts`). The
   * goodbye has its own short deadline and is never waited on past it. Safe
   * twice.
   */
  async stop(): Promise<void> {
    this.talks?.closing()
    this.feeds?.stop()
    this.projection?.stop()
    if (!this.stopped) await Promise.all([...this.links.values()].map((link) => link.goodbye()))
    this.stopped = true
    await Promise.all([
      ...[...this.links.values()].map((link) => link.shutdown()),
      this.deps.linkedServers?.close(),
    ])
  }

  /** Servers drawn under no name, because a remote has theirs: said once each. */
  private readonly sameNamedSaid = new Set<string>()
  private sameNamed(servers: readonly ServerHeld[]): void {
    for (const one of servers) {
      if (this.sameNamedSaid.has(one.name)) continue
      this.sameNamedSaid.add(one.name)
      this.deps.say(
        `The server linked as ${one.name} is not drawn: a machine in remotes has that name. Link it again with \`tade server link --name\` another.`,
      )
    }
  }

  /**
   * What another machine a watch is left to has already found with it, as it
   * answered (`/api/watch/seen`): asked over its link, in its own project that
   * is this one's repository. Null where it has nothing to say about it — an
   * older Tade there — and a throw, in words, where it could not be asked.
   */
  async watchThere(machine: string, project: string, watch: string): Promise<unknown> {
    const there = this.mirrors?.sameAs(project).find((one) => one.machine === machine)
    if (there === undefined) {
      throw new Error(
        `${machine} has said of no project of its own that it is ${project}'s repository`,
      )
    }
    const reach = this.reach(machine)
    if (reach === null || !reach.live) throw new Error(`${machine} is not linked now`)
    const answer = await reach.link.request(machine, '/api/watch/seen', {
      project: there.project,
      watch,
    })
    if (answer.status === 404) return null
    if (answer.status !== 200) throw new Error(`${machine} answered ${answer.status}`)
    return answer.body
  }

  /** Open what the config names, and close what it no longer does. */
  private follow(remotes: Readonly<Record<string, RemoteConfig>>): void {
    for (const [name, kind] of this.holder) {
      const still = remotes[name]
      if (still !== undefined && linkOf(still) === kind) continue
      this.holder.delete(name)
      this.words.delete(name)
      this.skews.delete(name)
      this.commits.delete(name)
      this.carries.forget(name)
      this.talks?.forget(name)
      this.notes?.forget(name)
      this.feeds?.forget(name)
      this.mirrors?.forget(name)
      this.about?.forget(name)
      this.aways?.forget(name)
      void this.links.get(kind)?.close(name)
    }
    for (const [name, config] of Object.entries(remotes)) {
      const kind = linkOf(config)
      const link = this.linkFor(kind)
      if (link === null) {
        // Named once, never skipped in silence: a remote nothing here can reach.
        if (!this.unreachable.has(name))
          this.deps.say(`${name} is reached by a link this Tade does not have (${kind})`)
        this.unreachable.add(name)
        continue
      }
      this.unreachable.delete(name)
      this.holder.set(name, kind)
      link.open(remoteOf(name, config))
    }
  }

  private linkFor(kind: string): RemoteLink | null {
    const held = this.links.get(kind)
    if (held !== undefined) return held
    const make = (this.deps.links ?? REMOTE_LINKS)[kind]
    if (make === undefined) return null
    const link = make({
      home: this.deps.home,
      now: this.deps.now,
      ...(this.deps.figures && { figures: this.deps.figures }),
      keeps: (name, projection) =>
        this.deps.ownedBy?.() === name ? { ...projection, chat: [] } : projection,
    })
    link.watch((name) => this.changed(link, name))
    this.links.set(kind, link)
    return link
  }

  private changed(link: RemoteLink, name: string): void {
    const held = link.held(name)
    if (held !== null && !this.stopped) this.deps.seen?.(held)
    if (held !== null && held.kept !== null && held.kept !== this.keptSaid.get(name)) {
      this.deps.say(held.kept)
    }
    if (held !== null) this.keptSaid.set(name, held.kept)
    if (held !== null) this.talks?.moved(name, held)
    if (held !== null) this.agents?.moved(name, held)
    if (held !== null) this.notes?.moved(name, held)
    if (held !== null) this.mirrors?.moved(name, held)
    if (held !== null) this.feeds?.linkMoved(name, held)
    this.deps.draw()
    if (held !== null) {
      const word = wordOf(held)
      if (word !== null && word !== this.words.get(name)) {
        this.words.set(name, word)
        const line = lineFor(held, word)
        this.deps.log(line).catch((err: unknown) => {
          this.deps.say(`the link to ${name} could not write ${line.type} down: ${String(err)}`)
        })
        if (word === 'ended' && held.link.kind === 'ended') {
          // The remote's own words, as text: nothing it wrote reaches the terminal as it came.
          this.deps.say(`${name} signed this machine out: ${printable(held.link.said)}`)
        }
        if (word === 'up') this.carries.up(name)
        if (word === 'up') this.notes?.up(name)
        if (word === 'up') this.feeds?.up(name)
        if (word === 'up') this.mirrors?.up(name)
        if (word === 'up') this.about?.up(name)
      }
    }
  }

  /** The file's remotes, read again only when the file moved. */
  private async reread(): Promise<void> {
    if (this.reading) return
    this.reading = true
    try {
      const at = (await stat(this.deps.configPath)).mtimeMs
      if (this.fileAt === null) this.fileAt = at
      if (at === this.fileAt) return
      this.fileAt = at
      const loaded = await loadConfig(this.deps.configPath)
      // A file that does not load keeps the remotes as they were, and says so.
      if (loaded.ok) this.fromFile = loaded.config.remotes
      // Edited by hand is changed all the same: carried on the next beat.
      if (loaded.ok) this.carries.moved()
      this.troubled(
        loaded.ok
          ? null
          : `the config would not load (${loaded.issues[0]?.message ?? 'no reason given'}), so the remotes stay as they were`,
      )
    } catch (err) {
      // No file is no change: the window's own config stands. Anything else is said.
      const code = (err as NodeJS.ErrnoException).code
      this.troubled(
        code === 'ENOENT'
          ? null
          : `the remotes could not be read again from the config: ${String(err)}`,
      )
    } finally {
      this.reading = false
    }
  }

  /** Said once for as long as it stays the same trouble, and forgotten once it has gone. */
  private troubled(said: string | null): void {
    if (said !== null && said !== this.trouble) this.deps.say(said)
    this.trouble = said
  }
}

/**
 * How a link stands, in the few words the Remotes page has for it. Why it is
 * down can be the remote's own words — a `notice` frame's, or a parser's quote
 * of what it sent — so it is drawn as text and nothing else (`printable`).
 */
function linkSaid(held: Held | null): string {
  if (held === null) return 'not linked'
  const link = held.link
  if (link.kind === 'live' && held.busy !== null) {
    return `◌ linked · its Tade is too busy to answer, as of ${clockOf(held.busy)}`
  }
  if (link.kind === 'live') return '● linked'
  if (link.kind === 'down') return `○ down · ${printable(link.said)}`
  if (link.kind === 'ended') return `○ signed out there · ${printable(link.said)}`
  return '· linking…'
}

/** What a flow that needs a screen is told on a machine with none: `tade serve`. */
const NO_SCREEN =
  'this machine has no screen to do it on — do it in tade app there, or on another machine'

/** The window's remotes, read off its wiring. */

export function remotesFor(
  wire: Wiring,
  subjects: {
    /** The window's screens, for a flow that borrows one; absent where nothing draws (`tade serve`). */
    screens?: () => { onScreenWith(flow: (ui: Ui) => Promise<void>): Promise<void> }
    /** The window's viewer, for a file or a change there; absent where nothing draws. */
    files?: () => {
      openFile(path: string): void
      openLink(url: string): Promise<void>
    } & NonNullable<ReturnType<NonNullable<RemoteAgentDeps['files']>>>
    /** Something put on the clipboard, said in the strip: a path or a branch there, copied. */
    copy?: (text: string) => Promise<void>
    /**
     * Something put on the clipboard and said nowhere: another machine's
     * pairing link, which is a credential. False where it would not go.
     */
    copyQuietly?: (text: string) => Promise<boolean>
    /** The record of which machines are up (`machines-seen.ts`), which a link's moves are written to. */
    seen?: (held: Held) => void
    /** What was asked of another machine to start moved: the pages open here are told. */
    startsMoved?: () => void
    /** This machine's own figures, said to every remote with its word that it is up. */
    figures?: () => unknown
    /** The hub that owns this machine's conversation, none of which is written down here. */
    ownedBy?: () => string | null
    /** What each machine that links here told this one of itself, for the reading tools. */
    told?: () => readonly ToldCopy[]
    /** What this machine has, as its last look found it: told each remote that asks (`inventory.ts`). */
    inventory?: () => Inventory | null
    /** A remote's branches in one project's mirror moved: that project's branch is looked at again. */
    synced?: (project: string) => void
    /** The one door a setting is written by, for one that came back newer from another machine. */
    settings: () => Pick<Settings, 'writeKey'>
    /** A terminal's changes to the config, folded into the journal now and awaited (`Heart.foldConfig`). */
    fold: () => Promise<void>
    /** The heart's journals of other machines (`feeds.ts`), shared with each machine linked here. */
    feeds?: FleetFeeds
    /** Told what each remote holds of this machine's changes to its notes, for the away view's Machines page. */
    waiting?: WaitingThere
    /** The hub this machine's own conversation is one with, whose turn escape here stops (`conversation.ts`). */
    oneWith?: () => string | null
    /** The hub whose turns are this conversation's, link up or not: its tab folds into the strip (`sharesWith`). */
    sharesWith?: () => string | null
    /** This machine's orchestrator, told what another's answered to something passed on. */
    orchestrator?: () => Tellable
    /** Another machine's own tool calls, through its gate (`acts.ts`): what a press on a schedule there is. */
    acts?: () => Pick<MachineActs, 'pressed'>
    /** This machine's own projection, told every machine it links to so a page there draws it. */
    own?: () => Snapshot | null
  },
): Remotes {
  const say = (said: string) => {
    wire.put(notice(wire.state, said, wire.now()))
    wire.draw()
  }
  /** Said on the Settings page where it is open, and in the strip where it is not. */
  const told = (saved: string | null, error: string | null) => {
    const panel = wire.state.panel
    if (panel?.kind === 'settings') wire.put({ ...wire.state, panel: { ...panel, saved, error } })
    else if (error !== null || saved !== null) {
      wire.put(notice(wire.state, error ?? saved ?? '', wire.now()))
    }
    wire.draw()
  }
  return new Remotes({
    carrying: {
      config: (): Config => wire.opts.config,
      secrets: () => new Set((wire.opts.extensions?.secrets() ?? []).map((one) => one.path)),
      from: () => machineLabel(),
      onScreenWith: (flow) => {
        const screens = subjects.screens?.()
        if (screens === undefined) return Promise.reject(new Error(NO_SCREEN))
        return screens.onScreenWith(flow)
      },
      said: (saved, error) => {
        const panel = wire.state.panel
        if (panel?.kind === 'settings')
          wire.put({ ...wire.state, panel: { ...panel, saved, error } })
        else if (error !== null) wire.put(notice(wire.state, error, wire.now()))
        wire.draw()
      },
      draw: () => wire.draw(),
      fold: () => subjects.fold(),
      lines: () => wire.opts.client.events({ types: ['config_changed'] }),
      found: async (edits) => {
        for (const one of edits) await recordChange(wire, { ...one, by: 'file' })
      },
      take: (write, from) => takeHere(wire, subjects.settings(), write, from),
      conflicted: async (conflict, other) => {
        await wire.opts.client.log.append({
          type: 'settings_conflict',
          detail: conflictDetail(conflict, other),
        })
      },
    },
    settingsOpen: () => wire.state.panel?.kind === 'settings',
    panel: () => wire.state.panel,
    here: MACHINE,
    go: (place) => {
      wire.put(goElsewhere(wire.state, place))
      wire.draw()
    },
    leave: (place) => {
      const here = wire.state.elsewhere
      if (here?.machine !== place.machine || here.project !== place.project) return
      wire.put({ ...wire.state, elsewhere: null })
      wire.draw()
    },
    talk: (machine) => {
      wire.put(showTalk(wire.state, talkTab(machine)))
      wire.draw()
    },
    draw: () => wire.draw(),
    // Where nothing draws there is no viewer and no browser: neither is offered.
    ...(subjects.files && {
      open: (path: string) => subjects.files?.().openFile(path),
      openLink: async (url: string) => await subjects.files?.().openLink(url),
    }),
    show: (panel) => {
      wire.put({ ...wire.state, panel })
      wire.draw()
    },
    home: wire.opts.home,
    ...(wire.opts.remoteLinks ? { links: wire.opts.remoteLinks } : {}),
    ...(wire.opts.linkedServers ? { linkedServers: wire.opts.linkedServers } : {}),
    remotes: () => wire.opts.config.remotes,
    configPath: configPathOf(wire.opts),
    lastInputAt: () => wire.state.lastKeyAt,
    now: () => wire.now(),
    ...(subjects.seen && { seen: subjects.seen }),
    ...(subjects.startsMoved && { startsMoved: subjects.startsMoved }),
    ...(subjects.figures && { figures: subjects.figures }),
    ...(subjects.ownedBy && { ownedBy: subjects.ownedBy }),
    ...(subjects.told && { told: subjects.told }),
    log: async (told) => {
      await wire.opts.client.log.append(told)
    },
    say,
  })
    .withAgents((remotes) => {
      const acts = subjects.acts
      const copy = subjects.copy
      return new RemoteAgents(wire, {
        ...reachingOf(remotes),
        starting: (machine, task, word) => remotes.startAsked(machine, task, word),
        serverScreen: (machine, task) => remotes.serverScreen(machine, task),
        server: (machine) => remotes.isServer(machine),
        serverTerminal: (machine, lane) => remotes.serverTerminal(machine, lane),
        serverAct: (machine, verb, body) => remotes.serverAct(machine, verb, body),
        serverNote: (machine, project, words) => remotes.serverNote(machine, project, words),
        serverPress: (machine, press) => remotes.serverPress(machine, press),
        ...(acts && { pressed: (req) => acts().pressed(req) }),
        // A file, a change or the branches there, read and opened in this window's own panels.
        ...(subjects.files && { files: subjects.files }),
        ...(copy && { copy }),
      })
    })
    .withTalks(
      (remotes) =>
        new RemoteTalks(wire, {
          ...reachingOf(remotes),
          oneWith: subjects.oneWith,
          sharesWith: subjects.sharesWith,
          server: (machine) => remotes.serverSay(machine),
          serverStop: (machine) => remotes.serverStop(machine),
          ...(subjects.orchestrator && { orchestrator: subjects.orchestrator }),
        }),
    )
    .withNotes((remotes) =>
      sharedNotesFor(wire, (name) => remotes.reachFor(name), say, subjects.waiting),
    )
    .withFeeds(subjects.feeds)
    .withProjection(
      new ProjectionShared({ own: subjects.own ?? (() => null), now: () => wire.now(), say }),
    )
    .withMirrors((remotes) =>
      mirrorsFor(wire, (name) => remotes.reachFor(name), say, subjects.synced),
    )
    .withMoves((remotes) => {
      const moves = new Moves(wire, {
        ...reachingOf(remotes),
        sameAs: (project) => remotes.mirrored()?.sameAs(project) ?? [],
        say,
        told,
      })
      // Asked by the workbench before work nobody answered for starts here.
      wire.opts.client.movedAsk = (task, last, by) => moves.became(task, last, by)
      return moves
    })
    .withAways(
      (remotes) =>
        new RemoteAways(wire, {
          reach: (name) => remotes.reachFor(name),
          ...(subjects.copyQuietly && { copy: subjects.copyQuietly }),
        }),
    )
    .withMachines(
      (remotes) =>
        new RemoteMachines({
          home: wire.opts.home,
          reach: (name) => remotes.reachFor(name),
          now: () => wire.now(),
          draw: () => wire.draw(),
          looking: () => lookingAt(wire.state.panel),
          ...(subjects.inventory && { inventory: subjects.inventory }),
        }),
    )
}

/**
 * What somebody is looking at that another machine is asked about only then
 * (`RemoteMachines`): Settings › Remotes itself, not a search over Settings,
 * and /evals on a grouping, not its Judge or Replays tab.
 */
export function lookingAt(panel: Wiring['state']['panel']): {
  records: boolean
  scorecards: boolean
} {
  return {
    records: panel?.kind === 'settings' && panel.category === REMOTES && !panel.search,
    scorecards: panel?.kind === 'evaluations' && panel.tab !== 'judge' && panel.tab !== 'replays',
  }
}

/** What a subject of the remotes reaches them through: the link, the fold, the clocks. */
function reachingOf(remotes: Remotes) {
  return {
    reach: (name: string) => remotes.reachFor(name),
    machines: () => remotes.machines(),
    skew: (name: string) => remotes.skewOf(name),
  }
}

/**
 * One setting another machine's answer said is newer, written through the
 * window's one door: read back, applied now, and written down as carried from
 * that machine with the register it came with — its stamp, what it was made
 * over and who changed it first — so the next carry finds both machines the
 * same rather than this one newer.
 */
async function takeHere(
  wire: Wiring,
  settings: Pick<Settings, 'writeKey'>,
  write: TakenWrite,
  from: string,
): Promise<void> {
  const path = configPathOf(wire.opts)
  const was = carriedSays('kept', writtenAt(heldIn(path), write.path))
  await settings.writeKey(write.path, write.value as Parameters<Settings['writeKey']>[1], was, {
    by: `machine ${from}`,
    now: carriedSays('kept', write.value),
    carried: from,
    ...write.stamp,
  })
}

/** The changes one remote gave to notes taken here, as its block on the Remotes page draws them. */
export function heldShown(held: readonly HeldChange[], name: string): HeldNoteShown[] {
  return held
    .filter((one) => one.from === name)
    .map((one) => ({
      digest: one.digest,
      label: `${HELD_DOES[one.kind]} there`,
      note: printable(one.note.text),
      said: heldSaid(one),
    }))
}

/** This machine's changes to notes taken on one remote, waiting for a press there, as its block draws them. */
export function waitingShown(changes: readonly NoteChange[], name: string): WaitingNoteShown[] {
  return changes.map((one) => ({
    digest: one.digest,
    label: `${HELD_DOES[one.kind]} here`,
    note: printable(one.note.text),
    said: waitingSaid(name, one),
  }))
}
