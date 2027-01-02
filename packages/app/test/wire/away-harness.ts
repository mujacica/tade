import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import {
  type Arm,
  type Config,
  ConfigSchema,
  finishedFrom,
  type GitSnapshot,
  LOCAL,
  noSpend,
  type PlanSource,
  type Queued,
  type QueueState,
  type Spend,
  type TadeEvent,
  type TaskSize,
  taskDir,
  type WatchFinding,
  type Workspace,
  writeSetting,
} from '@tade/core'
import type { HistoryAsk, HistoryPage } from '@tade/harnesses-core'
import {
  digestOf,
  type Reach,
  type Snapshot,
  type TaskRow,
  type WebReading,
  writeDevices,
} from '@tade/web'
import type { FootIn } from '@tade/web/foot'
import type { Place, PlaceSource } from '@tade/web/places'
import type { Host } from '@tade/web/protocol'
import { Workbench, type WorkSource } from '@tade/workbench'
import type { AccountView } from '@tade/workbench/accounts'
import { parse } from 'yaml'
import { copyRepo, mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { ActionsView, CheckView } from '../../src/frame.ts'
import type { Live } from '../../src/live.ts'
import { type AppState, initialState, withTasks } from '../../src/model.ts'
import { notesShown } from '../../src/notes-shown.ts'
import { awayPanel } from '../../src/panels/away/state.ts'
import { NEVER_RAN } from '../../src/schedule-fold.ts'
import type { ServerHeld, ServerSource } from '../../src/servers.ts'
import type { Transcript } from '../../src/transcript.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Earlier } from '../../src/wire/earlier.ts'
import type { RecordDoor } from '../../src/wire/record-door.ts'
import { Away } from '../../src/wire/web.ts'
import type { Sent } from '../../src/wire/web-asking.ts'
import { type FactoryHeld, nothingHandedOver } from '../../src/wire/web-beat.ts'
import type { AwayDeps } from '../../src/wire/web-deps.ts'
import type { WorkDoor } from '../../src/wire/work-door.ts'
import { capabilities } from './away-capabilities.ts'
import { homeConfig, INTAKE } from './away-intake.ts'
import { type AgentLanes, laneDoor, lifecycleFor } from './away-lifecycle.ts'
import { realWriteKey, settingsDoor } from './away-settings.ts'
import { worldOf } from './away-world.ts'

// A window with a real workbench behind it, a real listener on loopback, and a
// phone making real requests.
//
// **Everything here is real but the browser.** A real git repository, a real
// workbench writing real task files, a real `node:http` listener, and requests
// made with `node:http` because `fetch` cannot set `Host`. What that buys is
// the thing a fake cannot say: that the value a phone echoes back (`was`) is
// the value the projection put on the row, that it is compared against what
// the workbench actually wrote, and that the journal says a device did it.
//
// The one thing that is a stand-in is `Live`. The window's held state needs
// `git`, `ps` and a driver to build, and none of that is what an act is about
// — so what is faked is exactly the set of accessors `Away` reads (`Held`),
// with the task's **real** park read back off its **real** file every time.
// That is what keeps `seen()` honest: the facts a verb is checked against come
// from the same place the row's revision did.
//
// **Where it answers nothing, nothing is the honest answer and not a kindness.**
// `seenActions` is null, which is `unknown` and is what a task nobody has
// looked at really reads; `spendToday` is empty, which is *nothing recorded*;
// `git` is null on every task, which is what a tree nobody has scanned says.
// Each of those is the direction that cannot make a test pass by accident —
// a fixture that said `pass`, `$0.00` or `ready` would. The two things a test
// has to be able to make true are real when it asks for them: `running` puts
// an agent in the world *and* answers for its harness through `offer()`, and
// `queued` puts a real `Queued` in front of the queue's own `queueStateOf`
// rather than asserting a word onto the row.

export const SECRET = 'A'.repeat(43)
export const DEVICE = '00112233445566aa'
export const COOKIE = `tade_away=${DEVICE}.${SECRET}`
export const KEY = 'abcdefgh12345678'

const open: Away[] = []
const shut: Workbench[] = []

/** Everything this harness opened, closed. Called from one `afterEach`. */
export async function closeAll(): Promise<void> {
  for (const one of open) await one.stop()
  open.length = 0
  for (const one of shut) await one.close().catch(() => {})
  shut.length = 0
}

/** A port the machine has just said is free, so nothing is guessed. */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((done) => server.close(() => done()))
  return port
}

/** What a test holds: the window, the workbench, and the levers it needs. */
export interface Machine {
  away: Away
  home: string
  /** The project's checkout, which is where the world says its tasks work. */
  root: string
  client: Workbench
  /** The window's wiring the away view was built over: what a test asks the window's own state of. */
  wire: Wiring
  task: string
  port: number
  news: string[]
  /** The conversation the window holds now: what Tade itself said in it, among the rest. */
  transcript(): Transcript
  /** The conversation moved, as the orchestrator's subject says it did (`talkMoved`). */
  moved(next: Transcript): void
  /** Add a task to the faked world, so the projection has a row for it. */
  watch(task: string): void
  /** An agent is running on this task, as the world and the harness say. */
  running(task: string, harness?: string): void
  /**
   * What this task's agent last said it runs on (`Live.vitals`) and what it
   * has spent (`Live.spendByTask`): what the row's vitals are read from.
   */
  runsOn(
    task: string,
    said: { model: string; thinking: string; contextTokens: number; contextPercent: number },
    tokens: { input: number; output: number },
  ): void
  /**
   * The registry's own agent lane for this task: set it alive or kept with its
   * spec, or leave `alive` out to read it. Undefined for a task with none.
   */
  lane(task: string, alive?: boolean): boolean | undefined
  /**
   * This task is queued work, with nothing in front of it.
   *
   * **A real `Queued` and a real `QueueFacts`**, because the queue's own rule
   * is what decides the word on the row and a stand-in that just said `ready`
   * would make every queue test pass against a fixture rather than against
   * `queueStateOf`.
   */
  queued(task: string): void
  /**
   * The window's side draws this task as queued work, standing as `state`
   * says: what its pane carries (`withTasks`), which is what its menu is
   * built from (`queueMenuItems`) — the window's own list, not this file's.
   */
  queuedPane(task: string, state: QueueState): void
  /**
   * What the last look at this task's checks said: red, or nothing at all.
   *
   * Nothing at all is the default and is the honest one — a task nobody has
   * looked at reads `unknown`, and the away view may not start a look to find
   * out.
   */
  checked(task: string, rollup: 'pass' | 'fail'): void
  /** What the last look at this task's checks said, row by row, as the ACTIONS tab draws them. */
  checkedRows(task: string, checks: readonly CheckView[], rollup: ActionsView['rollup']): void
  /** The linked Tade Servers this window holds (`linkedServers.held`): what their glances said. */
  serversAre(servers: readonly ServerHeld[]): void
  /** This task works in a tree of its own at `root`, changed from `base` (`Live.worktreeOf`, `baseOf`). */
  worksIn(task: string, root: string, base: string | null): void
  /** An approval is waiting on this task, by that id. */
  waiting(task: string, requestId: string, tool?: string): void
  /**
   * This task's branch is out for review, as a forge answered.
   *
   * A real `GitSnapshot`, because what the row carries is read off one: a
   * fixture that asserted the state onto the row would pass while the
   * projection read a different field.
   */
  reviewed(task: string, state: 'draft' | 'open' | 'merged' | 'closed', url?: string): void
  /** That approval is not waiting any more, as a harness would stop holding it. */
  answered(requestId: string): void
  /** Take the intake grant out of the window's config, leaving the home's. */
  ungrant(): void
  /** What was decided, in the order it was decided. */
  decided: { run: string; requestId: string; allow: boolean; reason?: string }[]
  /** What was said to an agent, in the order it was said; `now` where it was to be read now. */
  told: { task: string; said: string; now?: true; pictures?: number }[]
  /** The tasks whose agents were hurried (`hurryAgent`), in the order they were. */
  hurried: string[]
  /** Re-read the journal into the faked `Live`, and drop the memoised beat. */
  refresh(): Promise<void>
  /** A watch schedule found this, as its looks would have written it down (`Live.watchedOf`). */
  finds(schedule: string, finding: WatchFinding): void
  /** Open the panel, which is what `panel()` draws only when it is open. */
  show(): void
  /** What a device said to Tade, in the order it was said. */
  said: { text: string; device: string }[]
  /** The arms every remote turn was handed, so a test can read what it narrowed to. */
  armed: Arm[]
  /** The files each remote turn was handed, by path. */
  handed: string[][]
  /** What each device's line was written down with: its key and its files. */
  sentWith: Sent[]
  /** What was kept as the person's own words (`theirSaid`). */
  theirs: string[]
  /** The machine rail the window holds now (`MachineOptions.rail`): what `Snapshot.places` is read from. */
  railIs(places: readonly Place[]): void
  /** What each sign-in said of its plan, as the harnesses hand it over (`planUsage`). */
  plansAre(plans: readonly PlanSource[]): void
  /** What was spent today, machine-wide (`Live.spendToday`'s total), and by model. */
  spentToday(spend: Spend | null, byModel?: Record<string, Spend>): void
  /** The machine's figures and the extensions' lines in the strip, as the heart and the window hand them. */
  footIs(host: Host | null, foot: readonly FootIn[]): void
}

export interface MachineOptions {
  /** The orchestrators a page may choose between, and each one's conversation (`Orchestrators`). */
  talks?: AwayDeps['talks']
  /** One of the orchestrator's background jobs, opened (`Jobs.opened`). */
  jobOpened?: AwayDeps['jobOpened']
  /** The share links this machine keeps, and where a copied link goes (`Heart.sharing`, `link`). */
  sharing?: AwayDeps['sharing']
  link?: AwayDeps['link']
  talkWith?: AwayDeps['talkWith']
  acting?: boolean
  /** The factory floor, where a test wants requests, doors, runs or workflows in it. */
  factory?: () => FactoryHeld
  /** The config the window reads, where a test needs a grant in it. */
  config?: (over: { root: string; port: number }) => Config
  /** What `steerAgent` does, where a test wants it to fail, or to say what the words wait behind. */
  steering?: (task: string, said: string) => Promise<unknown>
  /** A harness with no way to take a message mid-turn, as `offer()` reads one. */
  cannotSteer?: boolean
  /**
   * Intake on, with one grant, in **both** configs.
   *
   * Both because the two are read at different moments and for different
   * questions: the home file is what the workbench reads when a delivery
   * arrives (`takeIntake`), and the window's own is what a grant is re-read
   * from at the moment of approving. A fixture that wrote only one would pass
   * a test about the grant for the wrong reason.
   */
  intake?: boolean
  /** Talking to Tade on, as `surfaces.web.orchestrator` turns it on. */
  talking?: boolean
  /** The model each size starts on (`workers.sizes`), where a test reads a start's sizes. */
  sizes?: Partial<Record<TaskSize, string>>
  /** The conversation the window holds, where a test needs lines in it. */
  transcript?: Transcript
  /** Whether a turn is in flight, and whose: asked each time where it is a function. */
  busy?: boolean | (() => boolean)
  whose?: string
  /** What `askRemote` does, where a test wants it to fail or to record the arm. */
  ask?: (said: string, arm: Arm) => Promise<void>
  /** What stopping the turn answers: false for a harness that cannot. */
  stop?: () => Promise<boolean>
  /**
   * What writing the generated notification key does, where a test watches it.
   *
   * Unset, it writes into this harness's own `config.yaml` — see the default
   * below for why a stub that answered without writing would be a fixture
   * kinder than reality.
   */
  writeKey?: (key: string, value: string, was: string) => Promise<void>
  /** Keys written through the window's own `Settings.writeKey`, as a carry writes them. */
  realKeys?: boolean
  /** What the harnesses say of their sign-ins, where a test needs an answer. */
  accounts?: () => Promise<AccountView[]>
  /** Settings' Accounts and Projects halves (`AwayDeps.accounts`, `.projects`), where a test reads the card pages. */
  cards?: (wire: Wiring) => {
    accounts: NonNullable<AwayDeps['accounts']>
    projects: NonNullable<AwayDeps['projects']>
  }
  /**
   * The orchestrator's record, read back a page at a time, where a test reads
   * the conversation further back than the window holds — through the
   * window's own scrollback (`Earlier`), as the heart wires it.
   */
  history?: (ask: HistoryAsk) => Promise<HistoryPage>
  /** The thread that record is searched on, where a test looks for something in it. */
  record?: RecordDoor
  /** What of the record is held, where a test is of a window nobody sees. */
  earlierHeld?: 'all' | 'newest'
  /** The thread agents' own records are read on, and where each one's is, where a test reads one. */
  work?: WorkDoor
  agentWork?: (task: string) => Promise<WorkSource | null>
  /** An agent's record, a page at a time, where a test reads its conversation. */
  agentHistory?: (task: string, ask: HistoryAsk) => Promise<HistoryPage>
  /** What only a window has of the plain screens, where a test presses one. */
  plain?: AwayDeps['plain']
  /** What waits on the person, where a test needs the Inbox in the projection. */
  inbox?: AwayDeps['inbox']
  /** The threads for a paired device, made over the window's own wiring (`thread-reads.ts`). */
  threads?: (wire: Wiring) => AwayDeps['threads']
  /**
   * The person's own words written down as the window writes them (`theirSaid`
   * → `Keyboard.remember`): a `said` line, where a test reads the journal for it.
   */
  writesSaid?: boolean
  /** Notifications on (`surfaces.web.install` and `push`), as a phone's app is pushed. */
  pushes?: boolean
  /** Linked Tade Servers the window holds (`linkedServers`), as `serversAre` sets them. Off, none. */
  linked?: boolean
  /**
   * A machine rail (`AwayDeps.places`), as the heart hands one over: the
   * places `railIs` sets, carrying no verb anywhere. Off, the window has
   * none, as an older Tade had.
   */
  rail?: boolean
}

/** Off here unless a test turns one on, though each is on by default: nothing rides along. */
const ONLY_WHAT_IS_ASKED = {
  install: false,
  offline: false,
  push: false,
  push_details: false,
} as const

/** One quiet hour a few hours from now, written as a person writes them: never the hour a test runs in. */
function quietNotNow(): string {
  const from = (new Date().getHours() + 6) % 24
  return `${from}:00-${(from + 1) % 24}:00`
}

/** The repository every machine starts from, built once a file and copied (`copyRepo`). */
let template: ReturnType<typeof mkrepo> | null = null

export async function machine(over: MachineOptions = {}): Promise<Machine> {
  template ??= mkrepo()
  const repo = copyRepo(template)
  const home = tmp('tade-away-act-')
  writeFileSync(join(home, 'config.yaml'), homeConfig(repo.root, over.intake === true))
  const port = await freePort()
  const client = await Workbench.open({ home })
  shut.push(client)
  const first = await client.createTask({
    project: 'app',
    slug: 'migration',
    intent: 'the migration keeps failing',
  })

  let state: AppState =
    over.transcript === undefined
      ? initialState()
      : { ...initialState(), transcript: over.transcript }
  const news: string[] = []
  const config =
    over.config?.({ root: repo.root, port }) ??
    ConfigSchema.parse({
      projects: { app: { root: repo.root } },
      surfaces: {
        web: {
          enabled: true,
          port,
          acting: over.acting ?? true,
          orchestrator: over.talking === true,
          ...ONLY_WHAT_IS_ASKED,
          ...(over.pushes === true ? { install: true, push: true } : {}),
          // Quiet hours that are never now where a test is pushed to: a notice
          // is the clock's otherwise, and the suite runs at any hour.
          ...(over.pushes === true ? { attention: { quiet: quietNotNow() } } : {}),
        },
        ...(over.intake === true ? { intake: INTAKE } : {}),
      },
      ...(over.sizes === undefined ? {} : { workers: { sizes: over.sizes } }),
    })
  const watched: string[] = [first.id]
  const agents = new Map<string, string>()
  /** What each task's agent said it runs on, and what it spent: what `runsOn` sets. */
  const saidOn = new Map<
    string,
    {
      said: { model: string; thinking: string; contextTokens: number; contextPercent: number }
      tokens: { input: number; output: number }
    }
  >()
  const lanes: AgentLanes = new Map()
  // As a harness hands one over: the summary is the call itself, as `describeToolCall` writes it.
  const pending: {
    run: string
    task: string
    requestId: string
    tool: string
    summary: string
    at: number
  }[] = []
  const queued: Queued[] = []
  const looked = new Map<string, ActionsView>()
  /**
   * The git snapshot per task, where a test asked for one.
   *
   * **Null is still the default**, which is what a tree nobody has scanned
   * says: a fixture that handed every task a clean snapshot would make a
   * review state and a branch appear on work nobody has pushed.
   */
  const reviews = new Map<string, GitSnapshot>()
  const decided: Machine['decided'] = []
  const told: Machine['told'] = []
  const hurried: Machine['hurried'] = []
  let events: TadeEvent[] = []
  let rail: readonly Place[] = []
  let plans: readonly PlanSource[] = []
  let spent: Spend | null = null
  let spentOn: Record<string, Spend> = {}
  let host: Host | null = null
  let footLines: readonly FootIn[] = []
  let servers: readonly ServerHeld[] = []
  const trees = new Map<string, { root: string; base: string | null }>()
  const found = new Map<string, WatchFinding[]>()
  let revision = 0

  const live = {
    // No gate in this harness: what says it is finished is.
    holdsFinish: () => false,
    gatedProjects: (): [string, string][] => [],
    afterGates: (read: readonly TadeEvent[]) => ({ events: [...read], held: new Map() }),
    get events() {
      return events
    },
    get rootLines() {
      return events
    },
    get overrideLines() {
      return events
    },
    get pending() {
      return pending
    },
    get world(): Workspace {
      // A project the window's config no longer has is not in the world.
      const world = worldOf(home, repo.root, watched, agents, reviews, lanes)
      return Object.hasOwn(held.projects, 'app') ? world : { ...world, projects: [] }
    },
    seenActions: (task: string) => looked.get(task) ?? null,
    // No schedule here has come due yet, which is what `Live` answers for one.
    runsOf: () => NEVER_RAN,
    watchedOf: (schedule: string) => ({
      since: null,
      seen: new Set<string>(),
      looks: [],
      findings: found.get(schedule) ?? [],
    }),
    // Moves as the journal is read again: what a fold kept on it (`FoundKept`) is made again.
    get revision() {
      return revision
    },
    // Nothing spent unless a test says so, which is what `Live` answers before its first fold.
    spendToday: () =>
      spent === null ? { byTask: {}, byModel: {} } : { byTask: {}, byModel: spentOn, total: spent },
    // No API key is set here, which is what `Live` answers for none.
    apiKeySpend: () => [],
    keyReadingsHeld: () => [],
    // The usage lines, folded, as the scorecards read each task's cost from them.
    spending: { size: 0, events: [] },
    get queued() {
      return queued
    },
    lookAtTrees: async () => {},
    queueFacts: () => ({
      tasks: new Map(),
      // Folded from the whole journal, as `Live` folds it: an empty map here
      // would be a window that never saw anything finish.
      finished: finishedFrom(events),
      events,
      now: Date.now(),
    }),
    // The workbench's own notes, as `Live.notes` reads them: what a peek says of a project.
    notes: (project: string | null) => notesShown(client.recallAll(), project),
    plans: [],
    titles: {},
    tasks: [],
    machineUpSince: null,
    spendSince: null,
    talk: null,
    worktreeOf: (task: string) => trees.get(task)?.root ?? repo.root,
    // What a peek reads of a checkout, as `Live` answers before it has looked: nothing yet.
    files: () => null,
    filesUnread: () => null,
    marksAt: () => ({}),
    branchAt: () => null,
    changesAt: () => null,
    baseOf: (task: string | null) => (task === null ? null : (trees.get(task)?.base ?? null)),
    // What an agent's menu reads, as `Live` answers it for a task in the
    // project's own checkout: its branch, no changes counted, and nothing it
    // said it runs on.
    factsOf: (task: string) => ({
      project: task.split('/')[0] ?? '',
      branch: `tade/${task.split('/')[1] ?? task}`,
      ahead: null,
      workspace: 'checkout' as const,
      links: [],
    }),
    changes: () => [],
    vitals: (task: string) => saidOn.get(task)?.said ?? null,
    spendByTask: () => {
      const out = new Map<string, Spend>()
      for (const [task, one] of saidOn) out.set(task, { ...noSpend(), ...one.tokens })
      return out
    },
    useConfig: () => {},
    // What `Agents.removeAll` asks of `Live` around a removal. Nothing here is
    // a list held between looks — the world is read from the files each time,
    // so one removed is gone from the next look — and there is nothing to hide.
    hide: () => {},
    removed: () => {},
    unhide: () => {},
    refresh: async () => {
      events = await client.events({})
    },
  }

  let held = config
  const wire = {
    opts: {
      home,
      ...(over.history === undefined ? {} : { history: over.history }),
      ...(over.record === undefined ? {} : { record: over.record }),
      ...(over.earlierHeld === undefined ? {} : { earlierHeld: over.earlierHeld }),
      ...(over.work === undefined ? {} : { work: over.work }),
      // The linked Tade Servers, as the window holds them: only what a test said they last glanced.
      ...(over.linked === true
        ? { linkedServers: { held: () => servers } as unknown as ServerSource }
        : {}),
      get config() {
        return held
      },
      // What `Settings.use` hands everything that holds a config, after a write.
      set config(next: Config) {
        held = next
      },
      client: new Proxy(client, {
        get(target, name) {
          // The three doors a verb reaches that a real harness would answer,
          // stood in for here: what is running, what is waiting, and what
          // happens when something is said to an agent. Everything else —
          // the task files, the journal, the notes, the queue — is the real
          // workbench's.
          const door = laneDoor(name, lanes, agents, client)
          if (door !== undefined) return door
          // What each sign-in said of its plan, folded by the window's own `planStandings`.
          if (name === 'planUsage') return () => plans
          if (name === 'runs') {
            return () => [...agents].map(([task, harness]) => ({ task, harness, run: task }))
          }
          if (name === 'accounts' && over.accounts !== undefined) return over.accounts
          if (name === 'agentWork' && over.agentWork !== undefined) return over.agentWork
          if (name === 'agentHistory' && over.agentHistory !== undefined) return over.agentHistory
          if (name === 'capabilitiesOf') {
            return () => capabilities(over.cannotSteer === true ? 'none' : 'live')
          }
          if (name === 'pendingApprovals') {
            return (task?: string) => pending.filter((one) => !task || one.task === task)
          }
          if (name === 'decideApproval') {
            return (run: string, requestId: string, how: { allow: boolean; reason?: string }) => {
              const at = pending.findIndex((one) => one.requestId === requestId)
              if (at >= 0) pending.splice(at, 1)
              decided.push({ run, requestId, ...how })
              return Promise.resolve()
            }
          }
          if (name === 'hurryAgent') {
            return async (task: string) => {
              hurried.push(task)
            }
          }
          if (name === 'steerAgent') {
            return async (
              task: string,
              said: string,
              opts?: { now?: boolean; images?: readonly unknown[] },
            ) => {
              const waits = over.steering ? await over.steering(task, said) : undefined
              told.push({
                task,
                said,
                ...(opts?.now === true ? { now: true as const } : {}),
                ...(opts?.images?.length ? { pictures: opts.images.length } : {}),
              })
              return waits
            }
          }
          return Reflect.get(target, name) as unknown
        },
      }),
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    get live() {
      return live as unknown as Live
    },
    now: () => Date.now(),
    openedAt: 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring

  const said: { text: string; device: string }[] = []
  const armed: Arm[] = []
  const handed: string[][] = []
  const sentWith: Sent[] = []
  const theirs: string[] = []
  const earlier = new Earlier(wire)
  if (over.earlierHeld === 'newest') await earlier.load()
  const away = new Away(wire, {
    ...(over.history === undefined ? {} : { earlier: () => earlier.more() }),
    ...(over.plain === undefined ? {} : { plain: over.plain }),
    ...(over.inbox === undefined ? {} : { inbox: over.inbox }),
    ...(over.threads === undefined ? {} : { threads: over.threads(wire) }),
    ...(over.cards === undefined ? {} : over.cards(wire)),
    ...(over.rail === true ? { places: railSource(() => rail) } : {}),
    ...(over.talks === undefined ? {} : { talks: over.talks }),
    ...(over.jobOpened === undefined ? {} : { jobOpened: over.jobOpened }),
    ...(over.sharing === undefined ? {} : { sharing: over.sharing }),
    ...(over.link === undefined ? {} : { link: over.link }),
    ...(over.talkWith === undefined ? {} : { talkWith: over.talkWith }),
    host: () => host,
    foot: () => footLines,
    decided: () => {},
    news: (one) => news.push(one),
    talk: {
      arm: () =>
        over.busy === true ? { how: 'remote', device: DEVICE, projects: null, may: [] } : LOCAL,
      busy: () => (typeof over.busy === 'function' ? over.busy() : over.busy === true),
      whose: () => over.whose ?? '',
      askRemote: async (text: string, arm: Arm, files: readonly string[] = []) => {
        armed.push(arm)
        handed.push([...files])
        await over.ask?.(text, arm)
      },
      stopTurn: over.stop ?? (() => Promise.resolve(true)),
      remoteSaid: (text: string, device: string, sent: Sent = {}) => {
        said.push({ text, device })
        sentWith.push(sent)
      },
      theirSaid: (text: string) => {
        theirs.push(text)
        if (over.writesSaid === true)
          void client.log.append({ type: 'said', task: null, detail: { text } })
      },
    },
    factory: over.factory ?? (() => nothingHandedOver()),
    // A fixture must not be kinder than reality: a key written here goes into
    // the harness's own config file, so a test that turns notifications on
    // reads a key back the way the window does.
    // **A fixture must not be kinder than reality**, and a stub that answered
    // *written* without writing is the kindest shape there is: the one key
    // that goes through this door is generated, so a test whose key silently
    // vanished would be a window minting a new one on every beat and nothing
    // saying so. The default writes it into this harness's own `config.yaml`
    // through the one writer a setting goes through — and deliberately does
    // **not** hand it to the window, which is the direction that makes a test
    // depending on it fail rather than pass.
    settings: settingsDoor(
      wire,
      over.writeKey ??
        (over.realKeys === true
          ? realWriteKey(wire)
          : (key, value) => {
              writeSetting(join(home, 'config.yaml'), key, value)
              return Promise.resolve()
            }),
    ),
    lifecycle: lifecycleFor(wire, {
      get: () => held,
      set: (next) => {
        held = next
      },
    }),
    copy: () => Promise.resolve(true),
  })
  open.push(away)
  const made: Machine = {
    away,
    home,
    root: repo.root,
    client,
    wire,
    task: first.id,
    port,
    news,
    transcript: () => state.transcript,
    moved: (next) => {
      state = { ...state, transcript: next }
      away.talkMoved()
    },
    said,
    theirs,
    armed,
    handed,
    sentWith,
    decided,
    told,
    hurried,
    watch: (task) => void watched.push(task),
    running: (task, harness = 'pi') => void agents.set(task, harness),
    runsOn: (task, said, tokens) => void saidOn.set(task, { said, tokens }),
    lane: (task, alive) => {
      if (alive !== undefined) lanes.set(task, alive)
      return lanes.get(task)
    },
    checked: (task, rollup) =>
      void looked.set(task, {
        task,
        branch: null,
        base: null,
        ahead: null,
        behind: null,
        dirty: 0,
        shared: true,
        commit: 'abc1234',
        mine: [],
        others: [],
        review: null,
        checks: [
          {
            id: 'tests',
            required: true,
            state: rollup === 'fail' ? 'failed' : 'passed',
          },
        ],
        rollup,
        source: 'its commit hook',
        unread: [],
        running: null,
        notes: [],
      } as unknown as ActionsView),
    checkedRows: (task, checks, rollup) =>
      void looked.set(task, {
        task,
        branch: null,
        base: null,
        ahead: null,
        behind: null,
        dirty: 0,
        shared: true,
        commit: 'abc1234',
        mine: [],
        others: [],
        review: null,
        checks,
        rollup,
        source: 'its commit hook',
        unread: [],
        running: null,
        notes: [],
      }),
    serversAre: (next) => {
      servers = next
    },
    worksIn: (task, root, base) => void trees.set(task, { root, base }),
    queuedPane: (task, standing) => {
      state = withTasks(state, [
        {
          task,
          state: 'queued',
          queued: { state: standing, after: [], prompt: 'do the thing', touches: [], at: null },
        },
      ])
    },
    queued: (task) =>
      void queued.push({
        task,
        project: 'app',
        parked: false,
        start: { after: [], prompt: 'do the thing', touches: [] },
      } as unknown as Queued),
    waiting: (task, requestId, tool = 'Bash') =>
      void pending.push({
        run: task,
        task,
        requestId,
        tool,
        summary: `${tool}: pnpm test`,
        at: Date.now(),
      }),
    answered: (requestId) => {
      const at = pending.findIndex((one) => one.requestId === requestId)
      if (at >= 0) pending.splice(at, 1)
    },
    reviewed: (task, state, url = `https://forge.invalid/app/pull/${state}`) => {
      reviews.set(task, {
        branch: `tade/${task.split('/')[1] ?? task}`,
        head: 'a'.repeat(40),
        headSubject: 'the fix',
        headTime: Date.now(),
        dirty: [],
        xy: {},
        ahead: 2,
        behind: 0,
        baseRef: 'main',
        mergedIntoBase: state === 'merged',
        upstreamGone: false,
        pr: { state, url },
      })
    },
    ungrant: () => {
      held = ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: {
          web: {
            enabled: true,
            port,
            acting: over.acting ?? true,
            orchestrator: over.talking === true,
            ...ONLY_WHAT_IS_ASKED,
          },
        },
      })
    },
    refresh: async () => {
      events = await client.events({})
      revision++
      away.beat()
    },
    finds: (schedule, finding) => {
      found.set(schedule, [...(found.get(schedule) ?? []), finding])
    },
    show: () => {
      state = { ...state, panel: awayPanel() }
    },
    railIs: (places) => {
      rail = places
    },
    plansAre: (next) => {
      plans = next
    },
    spentToday: (spend, byModel = {}) => {
      spent = spend
      spentOn = byModel
    },
    footIs: (figures, lines) => {
      host = figures
      footLines = lines
    },
  }
  return made
}

/** Whether a task's own file says it is parked. */
export function parkedIn(home: string, task: string): boolean {
  const file = parse(readFileSync(join(taskDir(home, task), 'task.yaml'), 'utf8')) as {
    parked?: boolean
  }
  return file.parked === true
}

/** What `context.md` holds for a task, or the empty string for none. */
export function contextIn(home: string, task: string): string {
  try {
    return readFileSync(join(taskDir(home, task), 'context.md'), 'utf8')
  } catch {
    return ''
  }
}

/**
 * The row the projection put on one task, as the page would read it.
 *
 * Through the window's own `readingFor`, with this device's reach, so what a
 * test echoes back as `was` is literally the value a phone would have had —
 * never a revision the test built itself, which would make every act pass
 * against a rule nobody checked.
 */
export function rowOf(one: Machine, task: string): TaskRow {
  const made = (
    one.away as unknown as { readingFor: (reach: Reach) => WebReading }
  ).readingFor.call(one.away, { device: DEVICE })
  const row = made.snapshot().tasks.find((each) => each.id === task)
  if (row === undefined) throw new Error(`no row for ${task}`)
  return row
}

/**
 * The whole projection, as a device reads it.
 *
 * Through `readingFor` for `rowOf`'s reason: what a test reads is literally
 * what a phone would have been sent, built by the one function that decides
 * what leaves the machine — never a shape the test assembled, which would make
 * every assertion about the fixture.
 */
export function projectionOf(
  one: Machine,
  /**
   * The device this reading is for. The window keeps one projector per device
   * (`projectorFor`), so two reads under one id share what was built first.
   */
  device = DEVICE,
): Snapshot {
  const made = (
    one.away as unknown as { readingFor: (reach: Reach) => WebReading }
  ).readingFor.call(one.away, { device })
  return made.snapshot()
}

/** A second device id, for the read that is compared with the first. */
export const OTHER = '00112233445566bb'

/** Just its revision, which is what every verb echoes back. */
export function revOf(one: Machine, task: string): string {
  return rowOf(one, task).rev
}

/** One act, as a browser would send it. */
export function act(
  port: number,
  verb: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return sendTo(port, `/api/act/${verb}`, body)
}

/** One answer to what an agent on another machine waits on, as the Desk sends it. */
export function answerThere(
  port: number,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return sendTo(port, '/api/there/answer', body)
}

/** One `POST` with everything the guard asks of a mutation on it. */
export function sendTo(
  port: number,
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const text = JSON.stringify(body)
  return new Promise((done, failed) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          host: `127.0.0.1:${port}`,
          cookie: COOKIE,
          origin: `http://127.0.0.1:${port}`,
          'content-type': 'application/json',
          'x-tade-csrf': 'x'.repeat(43),
          'sec-fetch-site': 'same-origin',
          'content-length': String(Buffer.byteLength(text)),
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const said = Buffer.concat(chunks).toString('utf8')
          done({
            status: res.statusCode ?? 0,
            body: said === '' ? {} : (JSON.parse(said) as Record<string, unknown>),
          })
        })
      },
    )
    req.on('error', failed)
    req.write(text)
    req.end()
  })
}

/**
 * One message to Tade, as a browser would send it.
 *
 * A sibling of `act` and not a parameter on it, because the two paths are two
 * tables with two settings behind them: a test that reached the asking route
 * by passing `'ask'` as a verb would be a test that passes while they are one
 * route.
 */
export function ask(
  port: number,
  what: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return sendTo(port, `/api/ask/${what}`, body)
}

/** A device in the file: every paired device is the person's own. */
export async function paired(home: string, port: number): Promise<void> {
  await writeDevices(home, [
    {
      kind: 'paired',
      device: DEVICE,
      at: new Date().toISOString(),
      label: 'iPhone',
      digest: digestOf(SECRET),
      host: `127.0.0.1:${port}`,
      csrf: 'x'.repeat(43),
      until: new Date(Date.now() + 86_400_000).toISOString(),
      from: '127.0.0.1',
    },
  ])
}

/**
 * Wait for one journal line, because the audit is written **beside** the
 * answer and not before it.
 *
 * A reporter that blocked a response would mean a phone waiting on a disk, and
 * the rule everywhere else in Tade is that a reporter never throws or blocks.
 * So the line lands a tick later, and a test that read the journal the
 * microsecond the answer arrived would be a test about scheduling. So would
 * one that gave up after a count of ticks: half a second was not enough on a
 * loaded ubuntu runner, so it waits on the line until a deadline.
 */
export async function waitFor(client: Workbench, type: string): Promise<Record<string, unknown>[]> {
  const until = Date.now() + 5000
  while (Date.now() < until) {
    const found = await client.events({ types: [type as 'web_did'] })
    if (found.length > 0) return found as unknown as Record<string, unknown>[]
    await new Promise((done) => setTimeout(done, 10))
  }
  return []
}

/** A rail of the places a test says, carrying no verb anywhere: the window's `links` source, stood in for. */
function railSource(places: () => readonly Place[]): PlaceSource {
  return {
    name: 'links',
    capabilities: {
      acts: false,
      tells: false,
      views: false,
      reads: false,
      why: { acts: 'this harness carries nothing to another place' },
    },
    places,
    act: () => Promise.reject(new Error('this harness carries nothing to another place')),
  }
}
