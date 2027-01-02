import { join } from 'node:path'
import type { Terminal } from '@earendil-works/pi-tui'
import type {
  Arm,
  CertificateLook,
  Config,
  DomainSeen,
  EventInput,
  FreshLook,
  Holding,
  KeyReading,
  ToldPrint,
} from '@tade/core'
import { THEIR_WORDS_TYPES, theirWords } from '@tade/core'
import type { Telling } from '@tade/core/telling'
import type { ExtensionHost, ExtensionWorkbench } from '@tade/extensions-core'
import type {
  HarnessModels,
  HistoryAsk,
  HistoryPage,
  SkillSaid,
  SkillsHere,
  ToolAnswer,
} from '@tade/harnesses-core'
import { copyText } from '@tade/input/clipboard'
import type { OAuthStore, ServerWhole } from '@tade/mcp-core'
import type { StatusCollector } from '@tade/status'
import type { Reporter } from '@tade/telemetry'
import type { Pusher, Signing } from '@tade/web'
import type { Workbench } from '@tade/workbench'
import type { UpdateLook } from '@tade/workbench/programs'
import type { Open } from '../editor.ts'
import { cannot, type FaceCapabilities } from '../faces.ts'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import type { clipboardImage, clipboardText, WatchClipboard } from '../images.ts'
import type { LayoutPrefs } from '../layout.ts'
import type { Live } from '../live.ts'
import { type AppState, notice } from '../model.ts'
import { panelOpenEvent } from '../panel-opened.ts'
import type { McpServerShown } from '../panels/extensions/state.ts'
import type { MenuItem, MenuSubject, ThinkerOffers } from '../panels/menu/state.ts'
import type { PromptPanel } from '../panels/small/state.ts'
import type { Panel, PanelInputs } from '../panels.ts'
import type { ServerSource } from '../servers.ts'
import { type ThinkerEvent, tadeTrouble } from '../transcript.ts'
import type { Hold } from './awake.ts'
import type { Following } from './follow-commit.ts'
import type { MachineNetwork } from './network.ts'
import { Outbox } from './outbox.ts'
import type { RecordDoor } from './record-door.ts'
import type { SaidReading } from './said.ts'
import type { PlainFace } from './web-plain.ts'
import type { WorkDoor } from './work-door.ts'

// What a subject of the window may reach, and nothing more.
//
// `app.ts` was twenty small objects sharing one `this`: of its 94 fields, 85
// were touched by six methods or fewer and clustered by subject exactly as the
// methods did. What every one of those subjects genuinely shares is five names
// — the options it was opened with, the state, the world as last looked at,
// the clock and the repaint — so that is what `Wiring` is, and a subject that
// wants more takes it as its own field or is handed it by `App`.
//
// The narrowness is the point: a subject cannot reach another subject's fields
// through it, which is what stops the file growing back. `Subject`, below, is
// the other half: what a subject offers back up, so the frame, the actions,
// the menus and the panels are folds over a list rather than five if-chains in
// one file that every feature had to be threaded through.

/**
 * Where free text goes: the orchestrator, seen from the window. Answers come
 * back from `ask`; everything it does on the way arrives through `onEvent`,
 * so the conversation can be watched rather than waited on.
 */
/**
 * What a `said` line holds. `typedAt` only where the words were typed earlier
 * than they are written down here, having waited on another machine: a phrase
 * never confirms a command that began to wait after it was typed.
 */
export function saidDetail(
  text: string,
  typedAt?: number,
  /** Whom they were said to, where there are several orchestrators (`forOrchestrator`). */
  whose: { with?: string } = {},
): Record<string, unknown> {
  return { text, ...(typedAt === undefined ? {} : { typedAt }), ...whose }
}

export interface Thinker {
  /** `skill`: the one the words call (`skills`), sent to the model under them (`withSkill`). */
  ask(
    text: string,
    images?: readonly WorkerImageFile[],
    opts?: { skill?: SkillSaid },
  ): Promise<string>
  /**
   * Say something as a turn of its own and wait for all it says back, however
   * long that takes: what a thread asks (`thread-talk.ts`). After what is in
   * flight, and nothing said meanwhile goes into it. `text` is made as the turn
   * begins, which `began` tells. Throws, in words, where nothing was answered.
   */
  askAlone?(
    text: () => string | Promise<string>,
    images?: readonly WorkerImageFile[],
    opts?: { skill?: SkillSaid | undefined; began?: () => void },
  ): Promise<string>
  /** Tell it something without cutting across what it is doing: after its turn, if it is on one. */
  tell?(text: string): Promise<void>
  /**
   * The same, in words made as they are sent (`Notices`): kept until no turn is in flight and the
   * person's words are not waiting, so what is told is true when it is read. Settles once it is
   * sent or held. Absent where nothing can hold it, and `tell` or `ask` is handed the words.
   */
  tellWhenFree?(telling: Telling): Promise<void>
  /**
   * How hard it thinks, from its next reply on. Its conversation carries on:
   * the level is asked of the process it is already in, never a restart.
   */
  setThinking?(level: string): Promise<void>
  /**
   * Stop the turn it is on. Not stopping it: the conversation, its session and
   * everything it has already said stay exactly as they are, and the next
   * thing you say carries on from there.
   */
  interrupt?(): Promise<void>
  /** What its harness can be asked of a turn in flight, in `offer()`'s words. */
  offers?: ThinkerOffers
  onEvent?(listener: (event: ThinkerEvent) => void): () => void
  /**
   * Say something a paired device asked, under an arm that narrows what the
   * turn may reach.
   *
   * **A second method and not a parameter on `ask`**, which is what makes
   * "local control is unchanged" something a type says rather than something a
   * comment promises: there is no argument on the local path that could carry
   * an arm, and no default that could be forgotten. It answers nothing — the
   * reply streams through `onEvent` — and throws rather than reporting a
   * reason, because a harness that cannot be narrowed and a conversation that
   * is already busy are different refusals with different sentences.
   *
   * `began` is called as their turn begins, which may be long after the words
   * were taken: they wait for a turn in flight, here or on another machine.
   *
   * Absent on a thinker that has no notion of one, which is every one but the
   * real orchestrator: a window given such a thinker serves nothing from away
   * and says so.
   */
  askFrom?(
    text: string,
    arm: Arm,
    images?: readonly WorkerImageFile[],
    began?: () => void,
    as?: {
      message?: () => string
      ready?: () => Promise<void>
      unsent?: (err: unknown) => void
      skill?: SkillSaid
    },
  ): Promise<void>
  /** The skills a person may invoke by name here: `projects`' own, by name and root, and its account's. */
  skills?(projects: Readonly<Record<string, string>>, taken: Iterable<string>): Promise<SkillsHere>
  /** How far the turn in flight reaches: what the `ToolHost` asks at every call. */
  arm?(): Arm
  /** Whether a turn is in flight, so a surface says *still answering* rather than guessing. */
  busy?(): boolean
  /** Whether that turn is on the person's own words: what it makes is work they asked for. */
  forPerson?(): boolean
  /** Why this harness cannot answer a paired device, or null when it can. */
  unarmed?(): string | null
  /** The sign-in it was started as, null for its harness's own: a swap moves it where this differs. */
  signIn?(): string | null
  /**
   * Make its conversation shorter, keeping its session and its id: between
   * turns only, and only ever asked by the window (`Keeping`).
   */
  compact?(): Promise<void>
  /** How full its context is, as a percentage its harness last said; null before it has. */
  context?(): number | null
  /** What it was told when it started, and what of it its conversation does not hold. */
  told?(): Holding | null
}

/**
 * The five things a subject shares, built out of the window's own answers.
 *
 * **Here rather than in `app.ts` because this is where `Wiring` is declared**,
 * and because a getter inside an object literal has a `this` of its own: the
 * two fields that change — the state and the world as last looked at — have to
 * be read *as they are at every look*, not captured once. That is the whole
 * reason this is six accessors rather than six values, and the reason it is
 * easy to get wrong is why it is written down beside the type.
 */
export function wiringFor(
  opts: AppOptions,
  window: {
    state: () => AppState
    put: (next: AppState) => void
    live: () => Live | null
    now: () => number
    layout: () => LayoutPrefs
    draw: () => void
    /** Something was typed into a lane (`Outbox`). */
    typed: () => void
    /** What the face being served now can do on its machine (`faces.ts`). */
    face: () => FaceCapabilities
  },
): Wiring {
  const outbox = new Outbox(
    opts.client,
    () => window.typed(),
    (lane) => {
      // Only where somebody sits at this window, which is the size it is drawn
      // at: never for a phone, which draws at its own, nor with nobody looking.
      if (!window.face().fronts) return
      void opts.client
        .used(lane)
        .catch((err) => window.put(notice(window.state(), why(err), window.now())))
    },
  )
  const record = (event: EventInput): void => {
    const failed = (err: unknown): void => {
      window.put(
        notice(
          window.state(),
          `the panel open could not be written down: ${why(err)}`,
          window.now(),
        ),
      )
    }
    try {
      // A trace must never stop the window. A failure is still said, rather
      // than leaving a usage fold that quietly missed an open.
      void Promise.resolve(opts.client.log?.append(event)).catch(failed)
    } catch (err) {
      failed(err)
    }
  }
  return {
    get opts() {
      return opts
    },
    get state() {
      return window.state()
    },
    put: (next) => {
      const face = window.face()
      const surface = face.recordsPanels === true ? (face.fronts ? 'tui' : 'away') : null
      const opened =
        surface === null ? null : panelOpenEvent(window.state().panel, next.panel, surface)
      window.put(next)
      if (opened !== null) record(opened)
    },
    get live() {
      return window.live()
    },
    get face() {
      return window.face()
    },
    now: () => window.now(),
    layout: () => window.layout(),
    openedAt: opts.now?.() ?? Date.now(),
    draw: () => window.draw(),
    // `notice`, for what went wrong: counted on its one line where it goes on.
    note: (err) => {
      const state = window.state()
      const said = why(err)
      const transcript = tadeTrouble(state.transcript, said, window.now())
      window.put({ ...state, notice: said, transcript })
    },
    outbox,
  }
}

/** A picture to send with what you said: where it is, and what kind. */
export interface WorkerImageFile {
  path: string
  data: string
  mimeType: string
}

export interface AppOptions {
  client: Workbench
  config: Config
  /** Whether the config file was read; false preserves readers that have no open-project list. */
  configExists?: boolean
  /**
   * The system clipboard: watching it for a picture, saving one, reading
   * its text for ctrl+v, and putting anything the window copies on it. The
   * machine's own unless given.
   */
  clipboard?: {
    watch: WatchClipboard
    image: typeof clipboardImage
    text: typeof clipboardText
    write?: (text: string, write: (data: string) => void) => Promise<boolean>
  }
  /**
   * How a file, a link or a folder is handed to the desktop — your editor,
   * your browser, your file manager. The machine's own unless given, for the
   * same reason `clipboard` is: a test suite may never reach the machine it
   * runs on, and one that opens Finder is worse than one that opens a socket.
   */
  open?: Open
  /** Whether a browser opened here would be in front of the person (`signInHere`), unless given. */
  browser?: () => boolean
  /**
   * How sleep is held off, for the same reason `open` and `clipboard` are
   * given: a suite may not ask the machine it runs on to stay awake, and could
   * assert nothing about it afterwards. The machine's `caffeinate` unless
   * given.
   */
  hold?: Hold
  /** Tade's state directory. */
  home: string
  /** The loaded config file, which `--config` may place outside `home`. */
  configPath?: string
  cwd?: string
  /**
   * Where the window looks at status: a child process of its own, made and
   * closed by whoever opens the window, so the fork storm and the garbage of a
   * look are never on the thread that draws. In this process unless given.
   */
  status?: StatusCollector
  terminal?: Terminal
  /**
   * Where anything the grammar does not recognise goes. Without it, free text
   * gets "I didn't catch that", which is a poor answer to a real question.
   */
  thinker?: Thinker
  /**
   * The conversation with the orchestrator as its harness kept it, a page at a
   * time from the newest end, so a window opened again shows what was said
   * before it closed. Without it the conversation starts empty.
   */
  history?: (ask: HistoryAsk, id?: string) => Promise<HistoryPage>
  /**
   * How much of that is held. `all`, the default, keeps every page somebody
   * scrolled back to. `newest` keeps the first one read, for a window nobody
   * sees that stays open: a page further back is read for the one who asked,
   * out of `record`, and let go (`web-earlier.ts`).
   */
  earlierHeld?: 'all' | 'newest'
  /**
   * The whole of what one of the orchestrator's calls answered, out of the
   * same record (`WorkerAdapter.callAnswer`): what the away view reads when a
   * call of the conversation with Tade is opened. Without it, none was kept.
   */
  callAnswer?: (call: string) => Promise<ToolAnswer | null>
  /**
   * Searches that same record, on a thread of its own (`record-door.ts`): what
   * the away view's Find looks through. Without it, only what a page holds can
   * be searched.
   */
  record?: RecordDoor
  /**
   * Reads agents' own records, on a thread of its own (`work-door.ts`): what a
   * paired device reads of an agent's words and work. Without it, that is said.
   */
  work?: WorkDoor
  /**
   * What agents said, searched another way than reading their records here: a
   * Tade Server's one index of every conversation, inside what this Tade's
   * person may see. Absent, it is searched through `work` (`wire/said.ts`).
   */
  said?: SaidReading
  /**
   * What one harness offers to run, asked of that harness: never a list
   * gathered across them, because no harness could run one. The workbench
   * answers this unless something else is given.
   */
  models?: (harness: string, account?: string | null) => Promise<HarnessModels>
  /** How each provider with credentials is paid for: signed in, or a key. */
  credentials?: () => Promise<Record<string, 'signed-in' | 'api-key' | 'env-key'>>
  /** Providers' own API-key figures, read by `Live` on a slow clock and cached. */
  keyReadings?: () => Promise<readonly KeyReading[]>
  /**
   * The environment variable each provider's key is read from, by provider,
   * where one is set: names only, never a value, read once by whoever started
   * the window — so the model list can say which key pays.
   */
  keyVariables?: Readonly<Record<string, string>>
  /** The extensions this window runs with: their actions, their answers, their brief. */
  extensions?: ExtensionHost
  /** What the window lets an extension do: start an agent on something. */
  extensionWorkbench?: ExtensionWorkbench
  /**
   * Where Tade's own trouble goes. The window reports what it cannot show
   * you: a look at the tasks that took far longer than the time between two.
   */
  report?: Reporter
  /**
   * Start the orchestrator again, on what the config now says, carrying on its
   * conversation. Without it, a new model applies when Tade next starts.
   */
  restartThinker?: (id?: string) => Promise<void>
  /**
   * Have a company's orchestrator running (`core/src/orchestrators.ts`), started the first
   * time it is needed; throws why it cannot be. Without it there is only Tade's.
   */
  needThinker?: (id: string) => Promise<void>
  /** The skills an orchestrator not running yet may be asked for by name; it starts nothing. */
  skillsBefore?: (
    id: string,
    projects: Readonly<Record<string, string>>,
    taken: Iterable<string>,
  ) => Promise<SkillsHere>
  /** The config moved: each orchestrator goes on in the conversation it has under it, and one there is no more of is stopped. */
  thinkersConfigured?: () => Promise<void>
  /**
   * Have the orchestrator go on in a fresh conversation (`@tade/core`'s
   * `fresh.ts`), between turns: answers what was done, in a line, and throws
   * why not. Without it, its conversation is never started fresh.
   */
  freshThinker?: (id?: string) => Promise<string>
  /** How large the orchestrator's record is and how old its conversation (`freshDue`); null with none running here. */
  freshLook?: (id?: string) => Promise<FreshLook | null>
  /**
   * What the orchestrator would be told if it started now. Asked only when the
   * config moved, to know whether starting it again is worth a turn.
   */
  toldNow?: (id?: string) => Promise<ToldPrint>
  /** What the orchestrator could run on, as its own harness offers them, and nobody else's. */
  orchestratorModels?: (id?: string) => Promise<HarnessModels>
  /**
   * How what is installed here, and — asked — what is current, are read. Given,
   * the window also asks on a clock (`surfaces.window.check_updates`); without
   * it nothing is asked on one, which is what a test suite is: it may never
   * reach the network it runs on. Settings › Updates reads the workbench's own
   * where this is not given.
   */
  updates?: (config: Config, home: string, ask: boolean) => Promise<UpdateLook>
  /**
   * The repository this Tade runs from, where it runs from source
   * (`ownCheckout`). Given, its HEAD is noted at start and looked at once a
   * minute, and a change to Tade's own code is a reload owed (`own-code.ts`);
   * without it — an installed Tade, a test's window — none ever is.
   */
  checkout?: string
  /**
   * A look at the certificate a public name answers with (`lookAtCertificate`).
   * Given, the away view looks on a clock of its own while a public listener
   * is up (`web-public.ts`); without it nothing dials — a test's window.
   */
  certificate?: (name: string) => Promise<CertificateLook>
  /**
   * A look at the records a public name needs (`lookAtDomain`). Given, the
   * Public name row in Settings looks when it is shown (`web-domain.ts`);
   * without it nothing dials — a test's window.
   */
  domain?: (name: string) => Promise<DomainSeen>
  /**
   * Restart the window with the same arguments so changes can be tried live.
   * The callback should stop the app, release the home lock, and re-exec.
   */
  reloadWindow?: () => Promise<void>
  /**
   * Given with `checkout`, a commit there that changes Tade's code is reloaded
   * onto (`follow-commit.ts`): `tade serve`'s alone, as a window with a screen
   * is reloaded by whoever is looking at it.
   */
  followCommits?: Following
  /** What went wrong while Tade was starting again, said in the conversation as it opens. */
  startTrouble?: string
  /**
   * The tools Tade wrote for itself, to list. Whether each is on is a
   * setting, which the window reads and writes like any other.
   */
  written?: () => { name: string; why: string; path: string }[]
  /** Extensions and servers each harness loads by itself, which Tade lists but does not run. */
  harnessExtensions?: () => Promise<{ name: string; where: string }[]>
  /**
   * The MCP servers Tade has been told about — the catalogue's among them,
   * all off until somebody says otherwise. Read again whenever the extensions
   * are, because turning one on is a setting like any other.
   */
  mcpServers?: (config: Config) => readonly McpServerShown[]
  /** The same servers in full, read before one is turned on from a device. */
  mcpWhole?: (config: Config) => readonly ServerWhole[]
  /** A team server's per-user OAuth store; absent, credentials stay in config. */
  mcpRemoval?: { file: { store: OAuthStore; user?: string } }
  /**
   * End the sessions of each MCP server the config now has off — a program's
   * process with them — and open none of them again in this window
   * (`Brokered.useServers`). Absent, nothing was ever opened: a test's window.
   */
  endServers?: (servers: Config['mcp']['servers']) => Promise<void>
  /**
   * Sign one MCP server in through its browser flow (`auth: 'oauth'`): open
   * the person's browser at the authorization address and finish on the
   * callback, keeping the grant where this Tade keeps its keys. Absent, the
   * window has no door for one and the press says so.
   */
  connectServer?: (name: string) => Promise<void>
  /**
   * What a Tade with no screen answers on the Desk's plain screens itself,
   * handed by whoever starts it — `tade serve`, whose Connect answers the
   * authorization address, and a Tade Server's held Tade, whose Tool servers
   * page begins a sign-in through the server's own door (`server-tade.ts`).
   * A window with a screen answers them through its face instead (`app.ts`),
   * which overrides these.
   */
  plain?: PlainFace
  /**
   * How the machine is asked whether it can reach a network at all — the one
   * thing that decides whether the watches look. The machine's own unless
   * given, for the reason `clipboard` is: a test suite may never reach the
   * network it runs on.
   */
  network?: MachineNetwork
  /**
   * What sends a notification to a phone's push service. The real one unless
   * given, for `network`'s reason: a test suite may never reach the network it
   * runs on, and what it would have sent is what a test asks about.
   */
  pusher?: (signing: Signing) => Pusher
  /**
   * The Tade Servers this machine is linked to, read by whatever speaks
   * `tade/1` (the CLI, over `@tade/protocol`): drawn beside the other
   * machines (`servers.ts`). Absent, none are.
   */
  linkedServers?: ServerSource
  /**
   * What keeps this window open, where a service manager does (`keptByService`,
   * read once by whoever starts the window): the always-on box, said in
   * Settings and in whether anybody is here. Absent is a window a person opened.
   */
  keptBy?: string | null
  now?: () => number
  /**
   * What the window's skin is read from (`skinFor`): the environment that says
   * whether colour is wanted and true colour shown, and whether the window is
   * on a terminal. The process's own unless given, so a test can draw a window
   * whose terminal says its colours and watch the skin change.
   */
  skinFrom?: { env: NodeJS.ProcessEnv; tty: boolean }
  frameMs?: number
  /**
   * How often status is looked at again (`Live`'s beat), two seconds unless
   * given: for tests, whose "nothing more happens" waits are counted in beats
   * and should not each cost the one a person gets.
   */
  beatMs?: number
  /**
   * Called once, just before the window takes the terminal: whatever was
   * drawn on it while Tade opened stops there, so nothing but the window ever
   * writes to the screen it draws on.
   */
  takingScreen?: () => void
  /**
   * Draw every region the window keeps from the last frame again anyway, and
   * throw where the two differ (`view/last-frame.ts`). What the wire tests run under:
   * a subject that changes something in place is otherwise a region that goes
   * stale with nothing failing.
   */
  checkLastFrame?: boolean
}

/**
 * Where the config is, which is one file under `home`.
 *
 * Here rather than with the settings subject because eight of the twenty
 * subjects write a setting of their own — muting, a model, an extension being
 * turned on — and a second `join(home, …)` anywhere is a second answer to
 * where Tade's config lives.
 */
export function configPathOf(opts: AppOptions): string {
  return opts.configPath ?? join(opts.home, 'config.yaml')
}

/** The time of day something happened, the way news is said: `14:02`. */
export function clockOf(at: number): string {
  const time = new Date(at)
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
}

/** A moment as short as it can be said: the time today, or the day and time otherwise. */
export function whenShort(at: number, now: number): string {
  const time = new Date(at)
  const today = new Date(now)
  const clock = clockOf(at)
  const sameDay =
    time.getFullYear() === today.getFullYear() &&
    time.getMonth() === today.getMonth() &&
    time.getDate() === today.getDate()
  if (sameDay) return clock
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][time.getDay()] ?? ''} ${clock}`
}

/**
 * A one-line panel that could not be carried out: the reason goes in the
 * panel, with everything typed still in it.
 */
export function promptFailed(wire: Wiring, panel: PromptPanel, error: string): void {
  wire.put({ ...wire.state, panel: { ...panel, busy: false, error } })
}

/** What went wrong, in words. The one reading of an unknown throw there is. */
export function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** What every subject of the window may reach, and nothing more. */
/**
 * The last things the person themselves said, verbatim, newest among them.
 *
 * What a person typed or spoke is journalled as `said`, and what they typed in
 * the Inbox as its answer (`theirWords`) — never an option they pressed, whose
 * words are the asker's — so this is the one list in Tade that text an agent
 * read can never get into, which is what makes it worth checking against
 * before acting on somebody's behalf. Bounded because "they said it" has to
 * mean lately.
 */
export async function saidLately(wire: Wiring, most: number): Promise<string[]> {
  return (await wordsLately(wire, most)).said
}

/** `saidLately`, with the Inbox options they pressed beside it, for a refusal to name. */
export async function wordsLately(
  wire: Wiring,
  most: number,
): Promise<{ said: string[]; pressed: string[] }> {
  const events = await wire.opts.client
    .events({ types: [...THEIR_WORDS_TYPES], limit: most })
    .catch(() => [])
  return theirWords(events)
}

export interface Wiring {
  /** What the window was opened with: the workbench, the config, the callbacks. */
  readonly opts: AppOptions
  /** The state as it is. */
  readonly state: AppState
  /** The only writer. A subject never assigns the state it was handed. */
  put(next: AppState): void
  /** The world as last looked at, or null before the first look. */
  readonly live: Live | null
  /**
   * What the face being served now can do on its machine — the one whose frame
   * is being made, or whose press is being answered (`Heart.as`): declared by
   * whoever made the face, never sniffed (`faces.ts`).
   */
  readonly face: FaceCapabilities
  /** The clock, which is the window's and never a subject's own. */
  now(): number
  /**
   * When this window opened: the start of "This window" wherever it is offered.
   *
   * The window's own, so the Spend page and an extension's page mean the same
   * moment by it. Two subjects each reading the clock in their own constructor
   * would be two answers to one question, which is the shape of drift that
   * makes one page disagree with another about what happened this morning.
   *
   * A value rather than a call, unlike `now()`, because it is the one fact about
   * the window that cannot change while the window is open.
   */
  readonly openedAt: number
  /**
   * How the window is divided right now: the config's sizes, then the ones
   * dragged to, then how the bottom is shown.
   *
   * Here rather than in each subject's own `Deps` because it is derived from
   * what this object already carries — the options and the state — and more
   * than one subject needs it: what a lane is resized to, and where a divider
   * was dragged to. A callback each to one pure derivation is a chance for
   * them to be handed different ones.
   */
  layout(): LayoutPrefs
  /** Ask for a frame. */
  draw(): void
  /**
   * Say what went wrong in the conversation: the `notice(state, why(err), now)`
   * pattern, written once. It does not draw — most callers are mid-flow and draw at the
   * end — so a caller that is finished asks for the frame itself.
   */
  note(err: unknown): void
  /**
   * How a key or the pointer reaches a lane — typed, pressed or turned — in
   * the order it was sent, and a write a turn rather than one per sequence
   * (`outbox.ts`). One for every subject, because two queues are two orders.
   */
  readonly outbox: Outbox
}

/**
 * A subject of the window, as the hubs see it.
 *
 * Each of these is one flat table — the frame's fields, the panel's, an
 * action's name, a menu's kind, a panel's answer — and every one of them was
 * an if-chain in `app.ts` that every new feature added a branch to. Inverted,
 * the branch arrives in the subject that owns it and the hub never changes:
 * `frameOf` folds the first three, `Router` looks up the last four.
 *
 * All of them are optional, because most subjects answer two or three. A
 * subject that answers none of them is still a subject — it is simply one
 * nothing asks anything of from here.
 */
export interface Subject {
  /** Its slice of the frame, folded in by `frameOf`. */
  facts?(width: number): Partial<Frame>
  /** Its slice of what the open panel needs to draw. */
  panel?(width: number): Frame['panel']
  /** Its slice of what a panel needs to answer a key or a click. */
  inputs?(): PanelInputs
  /** The actions it answers, by name. */
  actions?(): Actions
  /**
   * Actions that, while you stand on another machine — in one of its projects
   * or on it alone (`machineAlone`) — are that machine's: looked up before
   * `actions` (`Router.lookUp`), so a control the side or the pane draws the
   * same there as here does what it does here, to that machine — a new agent,
   * a note, a shell, the finished ones closed, Open project.
   */
  elsewhere?(): Actions
  /** The menus it answers, by the kind of thing each is about. */
  menus?(): Menus
  /** The panels it carries out, by kind. */
  submits?(): Submits
  /** The one-line panels it carries out, by what each is for. */
  prompts?(): Prompts
}

/**
 * What an action does, by the name it is asked for.
 *
 * A name ending in `:` is a prefix and is handed whatever follows it —
 * `close-task:` answers `close-task:search/pagination` with `search/pagination`.
 * Anything else is the whole name, and is handed the empty string. The longest
 * matching prefix wins, so `queue-start:` and `queue-filter:` can both be in
 * the table without either shadowing the other.
 *
 * `from` is the control that was pressed, where a click pressed one: what a
 * dropdown opens at. Typed, said or searched for, there is none.
 */
export type Actions = Record<string, (rest: string, from?: Pressed) => Promise<void> | void>

/** Where a control was pressed: its row, and the column it starts at. */
export interface Pressed {
  row: number
  col: number
}

/** A menu's own words, its items, and what choosing one does. */
export type Menus = {
  [K in MenuSubject['kind']]?: {
    /** What the menu is called, over the thing it is about. */
    title(subject: Extract<MenuSubject, { kind: K }>): string
    /** Its items, from what is true of that thing now — never remembered. */
    items(subject: Extract<MenuSubject, { kind: K }>): readonly MenuItem[]
    /** What choosing one does. */
    choose(subject: Extract<MenuSubject, { kind: K }>, item: string): Promise<void> | void
  }
}

/** The same, with the subject as wide as the lookup can know it. */
export interface MenuKind {
  title(subject: MenuSubject): string
  items(subject: MenuSubject): readonly MenuItem[]
  choose(subject: MenuSubject, item: string): Promise<void> | void
}

/** Carrying a panel out: what it holds, and which of its buttons was pressed. */
export type Submits = {
  [K in Panel['kind']]?: (
    panel: Extract<Panel, { kind: K }>,
    choice: string | undefined,
  ) => Promise<void> | void
}

/** Carrying out a one-line panel, by what it is for. */
export type Prompts = Partial<
  Record<
    PromptPanel['purpose'],
    (panel: PromptPanel, text: string, choice: string | undefined) => Promise<void> | void
  >
>

/**
 * The first subject that answers for a kind of menu.
 *
 * Widened on the way out: a table keyed by kind cannot prove to the compiler
 * that the handler it found is the one for the subject in hand, and the key it
 * was registered under is what says so.
 */
export function menuOf(subjects: readonly Subject[], kind: MenuSubject['kind']): MenuKind | null {
  for (const subject of subjects) {
    const found = subject.menus?.()[kind]
    if (found) return found as MenuKind
  }
  return null
}

/**
 * Say something in the conversation: `notice`, with the window's clock. Like
 * `note`, it does not draw.
 */
export function notify(wire: Wiring, text: string | null): void {
  wire.put(notice(wire.state, text, wire.now()))
}

/**
 * Say that a press did what it was asked, for a moment, where you are looking
 * (`acknowledge`) — never what went wrong, which is `notify`'s. It does not draw.
 */
export function flash(wire: Wiring, text: string): void {
  wire.put(acknowledge(wire.state, text, wire.now()))
}

/** A path the way you would type it. */
export function tilde(path: string): string {
  const home = process.env.HOME
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

/**
 * Put something on the clipboard and say in the strip that it is there.
 *
 * Here rather than in a subject because three of them copy — a note, a path,
 * a selection dragged over the window — and what is said back has to be the
 * same sentence whichever did it.
 */
export async function copySaying(
  wire: Wiring,
  text: string,
  write: (data: string) => void,
): Promise<void> {
  if (refusedCopy(wire)) return
  const copied = await (wire.opts.clipboard?.write ?? copyText)(text, write)
  if (copied) flash(wire, `copied ${text}`)
  else notify(wire, text)
  wire.draw()
}

/** The same for text dragged over: said as how much of it there was, never as itself. */
export async function copySpanSaying(
  wire: Wiring,
  text: string,
  write: (data: string) => void,
): Promise<void> {
  if (refusedCopy(wire)) return
  const copied = await (wire.opts.clipboard?.write ?? copyText)(text, write)
  const lines = text.split('\n').length
  if (copied) flash(wire, `copied ${lines > 1 ? `${lines} lines` : `${text.length} characters`}`)
  else notify(wire, 'could not copy')
  wire.draw()
}

/**
 * Whether the face that asked has no clipboard here (`faces.ts`): said, and
 * nothing copied, since the machine's clipboard is not the one in front of it.
 */
function refusedCopy(wire: Wiring): boolean {
  const no = cannot(wire.face, 'clipboard')
  if (no === null) return false
  notify(wire, no)
  wire.draw()
  return true
}

/** Put text on the clipboard: `@tade/input`'s, which a durable agent's lane copies with too. */
export { copyText }
