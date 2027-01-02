import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { App } from '@tade/app'
import { thinkerOffers } from '@tade/app/panels/menu/state'
import {
  afterGates,
  type Config,
  carriedMessage,
  configFor,
  currentConversation,
  effortsIn,
  type FreshLook,
  type FreshStart,
  finishedFrom,
  forOrchestrator,
  GATE_READS,
  type GateStanding,
  gatesFrom,
  heardOf,
  heardTooMuch,
  heldFinished,
  keepYou,
  LOCAL,
  loadConfig,
  mayHearTask,
  modelDetail,
  namesUnheard,
  nextConversation,
  ORCHESTRATOR_SAID,
  orchestratorFolder,
  orchestratorName,
  orchestratorsOf,
  orchestratorUnset,
  perCompany,
  readFreshStarts,
  saidLinesOf,
  TADE,
  type ThinkingLevel,
  TOLD_EVENTS,
  type ToldPrint,
  tadeHome,
  withFinished,
  withGates,
  writeFreshStart,
  type YouPerson,
} from '@tade/core'
import type { ExtensionHost, ExtensionWorkbench } from '@tade/extensions-core'
import type { HarnessModels, SkillsHere, WorkerAdapter } from '@tade/harnesses-core'
import {
  keptApart,
  Orchestrator,
  type OrchestratorOptions,
  orchestratorExtensions,
  runsAs,
  scopedTade,
  statusFor,
  ToolHost,
  tellingOf,
} from '@tade/orchestrator'
import type { StatusCollector } from '@tade/status'
import { documentsOf, type Workbench } from '@tade/workbench'
import { livenessTableFrom } from '@tade/workbench/lane-liveness'
import { Fresh, type GoingFresh } from './going-fresh.ts'
import { againForToolsAt, TOOLS_AGAIN } from './tools-again.ts'

// The orchestrator, and the way back for its tools, for whatever holds the
// home: the window (`tade app`), or the window with no screen (`tade serve`).
//
// One of these for both, so that what the orchestrator is started with, what
// its tools reach and how it is started again can never say two things on two
// machines. It opens before what holds the home does — the socket has to exist
// for anything to be started on it — and every tool answers that Tade is still
// opening until it is handed that (`hold`); the orchestrator itself is started
// only once it is (`start`), because it is told what it missed out of the
// queue that holds it.

/**
 * What holds the home and answers the orchestrator's tools: the window, or the
 * heart alone (`@tade/app/heart`). The window's own parts — putting a terminal
 * in front, the files you attached, updating it, acting for other machines —
 * are optional, and a tool that needs one where there is none says so.
 */
export type Holding = Pick<
  App,
  | 'queueTools'
  | 'configTools'
  | 'watchTools'
  | 'awayTools'
  | 'removeAgents'
  | 'attachThinker'
  | 'keepThinkerModel'
  | 'thinkerMovedTo'
  | 'thinkerFailed'
> &
  Partial<
    Pick<
      App,
      | 'thinkerApart'
      | 'updateTools'
      | 'inventoryTools'
      | 'serverTools'
      | 'threadTools'
      | 'backgroundTools'
      | 'handOff'
      | 'dismissHanded'
      | 'documents'
      | 'showTerminal'
    >
  >

export interface OrchestratingOptions {
  client: Workbench
  home: string
  /** The config file, read again at every start: a model chosen since is in the file. */
  configPath: string
  /** The config as it was loaded, for a start that cannot read the file again. */
  config: Config
  safe: boolean
  /** The look the window takes too, so `tade_status` is what a person reads. */
  looking: StatusCollector
  extensions: ExtensionHost
  /** What an extension may ask of whatever holds the home, once something does. */
  forExtensions: () => ExtensionWorkbench | null
  /**
   * What is said of a part of the window that what holds the home does not
   * have, after the part's name: `updating Tade` and this.
   */
  without: string
  /**
   * `false`: it runs with none of its harness's own tools — no shell, no
   * files — and only Tade's: a server's orchestrator (design §4.2).
   */
  ownTools?: false
  /** A server's: the one orchestrator offered the tools that read what came in from outside. */
  intake?: true
  /**
   * The harness it talks through, handed over rather than made from the
   * config's (`orchestrator.harness`): what `orchestrating.test.ts` scripts.
   */
  adapter?: WorkerAdapter
  /**
   * The environment its harness starts in, asked at every start with the
   * config it starts on: a server's orchestrator is lent its node's way to a
   * model there (`Lending`). This process's own where it answers nothing.
   * A way lent is a key route on the node's egress proxy, which writes down
   * what every call through it spent, so a start on one writes no `usage` of
   * its own (`SpentBy`).
   */
  env?: (config: Config) => Promise<NodeJS.ProcessEnv | undefined>
  /**
   * Whose Tade it is, on a Tade Server, where every user's shares one home and
   * the owner's reads the whole journal: the "you" profile is counted from
   * this user's own `said` lines alone, and kept apart unless they are the
   * owner. None is a home with one person in it.
   */
  person?: YouPerson
}

export interface Orchestrating {
  /** The socket Tade's own tools call back on, dead with whatever opened it. */
  readonly tools: ToolHost
  /** What holds the home, once it is up: until then every tool says Tade is still opening. */
  hold(holding: Holding): void
  /** Start it on what the config says now; said where it is waited for if it cannot be. */
  start(): void
  /**
   * Have one running, by which it is (`core/src/orchestrators.ts`): a company's is started
   * the first time anything needs it, and costs nothing until then. Throws why it cannot be.
   */
  need(id: string): Promise<void>
  /**
   * The skills one that is not running yet may be asked for by name, starting nothing: those of
   * `projects`, a root by name, of the account it would run as, and Tade's. Why, where it could
   * not run as it is set up.
   */
  skills(
    id: string,
    projects: Readonly<Record<string, string>>,
    taken: Iterable<string>,
  ): Promise<SkillsHere>
  /**
   * The config moved: whichever may hear of something else now, or runs in another
   * conversation, is started again there, and one there is no more of is stopped.
   */
  configured(): Promise<void>
  /** Start it again on what the config now says, carrying on its conversation. Tade's unless said, as below. */
  restart(id?: string): Promise<void>
  /**
   * Go on in a fresh conversation (`@tade/core`'s `fresh.ts`): the one it
   * talks in now writes what carries over, between turns, and it is started
   * again on the next, told that, every note and the briefing. Answers what
   * was done, in a line; throws why not, and then it goes on as it was.
   */
  fresh(id?: string): Promise<string>
  /** How large its record is and how old its conversation, for whether it is due (`freshDue`); null with none running here. */
  freshLook(id?: string): Promise<FreshLook | null>
  /** What it would be told if it started now. */
  toldNow(id?: string): Promise<ToldPrint>
  /** What its own harness offers to run, or why there is nobody to ask yet. */
  models(id?: string): Promise<HarnessModels>
  /** Stopped where it is, and the socket closed: what closing names, each on its own. */
  closes(): { name: string; close: () => Promise<void> }[]
}

const opening = () => new Error('Tade is still opening: ask again in a moment')

/** What holds the home, and its tools as it handed them over: asked for once, as they hold their own state. */
interface Held {
  holding: Holding
  queue: ReturnType<Holding['queueTools']>
  settings: ReturnType<Holding['configTools']>
  watches: ReturnType<Holding['watchTools']>
  updates: ReturnType<NonNullable<Holding['updateTools']>> | undefined
  inventory: ReturnType<NonNullable<Holding['inventoryTools']>> | undefined
  servers: ReturnType<NonNullable<Holding['serverTools']>> | undefined
  threads: ReturnType<NonNullable<Holding['threadTools']>> | undefined
  jobs: ReturnType<NonNullable<Holding['backgroundTools']>> | undefined
  away: ReturnType<Holding['awayTools']>
}

/** One orchestrator's own seat: its process, its tools' socket and its conversation. */
type Seat = Omit<Orchestrating, 'need' | 'configured' | 'skills'> & {
  /** Whether it is running, or on its way up. */
  readonly up: boolean
  /** Settled once its start under way is over, however it ended. */
  ready(): Promise<void>
  /** Which conversation it is in and what it may hear of, as it was started; null before that. */
  readonly as: string | null
}

/** What decides which conversation an orchestrator is in and what is in it: another one is another start. */
function standing(config: Config, id: string): string {
  return JSON.stringify([
    orchestratorFolder(config, id),
    keptApart(config, id),
    perCompany(config) ? heardOf(config, id) : null,
    // Not its model: that is moved by whoever chose it, and written down here where nobody did.
    id === TADE ? null : (config.groups[id]?.orchestrator?.account ?? null),
  ])
}

export async function orchestrating(o: OrchestratingOptions): Promise<Orchestrating> {
  const seats = new Map<string, Seat>()
  const making = new Map<string, Promise<Seat>>()
  let holding: Holding | null = null
  let closed = false
  const tade = await seat(o, TADE)
  seats.set(TADE, tade)
  const of = (id: string = TADE): Seat => {
    const found = seats.get(id)
    if (!found)
      throw new Error(`${orchestratorName(o.client.config, id)}'s orchestrator is not running`)
    return found
  }
  const need = async (id: string): Promise<void> => {
    if (closed) throw new Error('Tade is closing')
    const { config } = o.client
    if (!orchestratorsOf(config).includes(id))
      throw new Error(`${orchestratorName(config, id)} has no orchestrator of its own here`)
    // Its accounts are lent by the server's node, which says nothing of whose each is.
    if (id !== TADE && o.intake)
      throw new Error(
        'a Tade Server has one orchestrator for each person, and none for a company yet',
      )
    const unset = orchestratorUnset(config, id)
    if (unset) throw new Error(unset)
    let one = seats.get(id)
    if (!one) {
      // Asked for twice at once is made once.
      const made = making.get(id) ?? seat(o, id)
      making.set(id, made)
      try {
        one = await made
      } finally {
        making.delete(id)
      }
      if (closed) {
        await Promise.all(one.closes().map((each) => each.close()))
        throw new Error('Tade is closing')
      }
      if (!seats.has(id)) {
        seats.set(id, one)
        if (holding) one.hold(holding)
      }
    }
    if (!one.up) one.start()
    await one.ready()
    if (!one.up) throw new Error(`${orchestratorName(config, id)}'s orchestrator did not start`)
  }
  let settling: Promise<void> = Promise.resolve()
  return {
    tools: tade.tools,
    hold: (held) => {
      holding = held
      for (const one of seats.values()) one.hold(held)
    },
    start: () => tade.start(),
    need,
    skills: async (id, projects, taken) => {
      const { client, home } = o
      const whole = client.config
      if (!orchestratorsOf(whole).includes(id))
        return {
          skills: [],
          why: `${orchestratorName(whole, id)} has no orchestrator of its own here`,
        }
      const unset = orchestratorUnset(whole, id)
      // As a line under the box, after `No skills:`, whose own full stop ends it.
      if (unset) return { skills: [], why: unset.replace(/\.$/, '') }
      const config = configFor(whole, id)
      const env = await o.env?.(config)
      const apart = keptApart(whole, id)
      return Orchestrator.skillsBefore(
        {
          home,
          runDir: join(home, orchestratorFolder(whole, id)),
          config,
          account: client.orchestratorSignIn(id),
          extensions: orchestratorExtensions(
            o.extensions,
            home,
            config.orchestrator.harness,
            apart
              ? {
                  id,
                  projects: heardOf(whole, id),
                  tells: (line) => !namesUnheard(whole, id, line),
                }
              : undefined,
          ),
          ...(o.adapter ? { adapter: o.adapter } : {}),
          ...(env ? { env } : {}),
        },
        projects,
        taken,
      )
    },
    configured: () => {
      settling = settling.then(async () => {
        if (closed) return
        const { config } = o.client
        const there = orchestratorsOf(config)
        for (const [id, one] of [...seats]) {
          if (id !== TADE && (!there.includes(id) || orchestratorUnset(config, id) !== null)) {
            seats.delete(id)
            await Promise.all(one.closes().map((each) => each.close()))
          } else if (one.as !== null && one.as !== standing(config, id)) await one.restart()
        }
      })
      return settling
    },
    // One that is not up starts on what the config says when it is next needed.
    restart: async (id = TADE) => {
      const one = seats.get(id)
      if (one && (id === TADE || one.up)) await one.restart()
    },
    fresh: (id) => of(id).fresh(),
    freshLook: async (id) => (await seats.get(id ?? TADE)?.freshLook()) ?? null,
    toldNow: (id) => of(id).toldNow(),
    models: (id) => (seats.get(id ?? TADE) ?? tade).models(),
    closes: () => [
      ...tade.closes(),
      {
        name: 'the companies’ orchestrators',
        close: async () => {
          closed = true
          const others = [...seats].filter(([id]) => id !== TADE).flatMap(([, one]) => one.closes())
          await Promise.all(others.map((one) => one.close()))
        },
      },
    ],
  }
}

async function seat(o: OrchestratingOptions, id: string): Promise<Seat> {
  const { client, home, extensions } = o
  // What it may read of the journal and the notes (`host-scope.ts`).
  const mine = scopedTade(client, id)
  // Written as it happens and never waited on. The journal shuts with the window, and a line
  // begun after that is refused (`EventLogClosedError`): said as a warning of Node's, never a
  // rejection nobody holds — one of those under a plain SIGTERM ended `tade app` with 1.
  const written = (input: Parameters<typeof client.log.append>[0]): void => {
    const whose = forOrchestrator(client.config, id)
    const line = { ...input, detail: { ...input.detail, ...whose } } as typeof input
    client.log.append(line).catch((err: unknown) => {
      process.emitWarning(`tade: ${input.type} could not be written: ${String(err)}`)
    })
  }
  let held: Held | null = null
  /** A part of what holds the home, or why it cannot be had. */
  const part = <T>(get: (one: Held) => T | undefined, what: string): T => {
    if (!held) throw opening()
    const got = get(held)
    if (got === undefined) throw new Error(`${what} ${o.without}`)
    return got
  }
  // The queue is what holds the home's to run, and it comes up after this.
  const queue = () => part((one) => one.queue, 'the queue')
  // The config is its too: a setting written has to be read back and used
  // everywhere that holds one, and the boundary saying what the orchestrator
  // may touch is checked there rather than in its own process.
  const settings = () => part((one) => one.settings, 'the settings')
  const watches = () => part((one) => one.watches, 'the watches')
  // Updating and reloading are what holds the home's, and the person's words
  // are checked there: a run is in a terminal a window puts in front, so with
  // no screen only reading and reloading are answered.
  const updates = () => part((one) => one.updates, 'updating and reloading Tade')
  // What each machine has is the heart's, so a box with no screen answers it too.
  const inventory = () => part((one) => one.inventory, 'what each machine has')
  // The linked Tade Servers are read over the heart's own link to each.
  const servers = () => part((one) => one.servers, 'the linked Tade Servers')
  // The threads are folded by what holds the home, and their lines go through its door.
  const threads = () => part((one) => one.threads, 'the threads')
  // Background jobs are the window's: it is what tells the orchestrator one ended.
  const jobs = () => part((one) => one.jobs, 'background jobs')
  const status = async () => {
    const answer = await o.looking.collect({
      config: client.config,
      now: Date.now(),
      home: homedir(),
      tadeHome: tadeHome(),
      cwd: process.cwd(),
      pr: false,
      lanes: await livenessTableFrom(client),
    })
    // A tool fails by throwing: a look that could not be had is said, never
    // answered with a workspace that has nothing in it.
    if (!answer.known) throw new Error(answer.why)
    // What a gate holds reads as being checked or waiting on its verdict, never
    // as done, and what it does not hold reads as finished, as `tade status` has it; a
    // journal that could not be read holds and finishes nothing, and is said.
    const now = Date.now()
    const read = await client.log.read({ types: [...GATE_READS] }).then(
      (lines) => {
        const gates = gatesFrom(lines, client.gated)
        return { gates, finished: heldFinished(finishedFrom(lines), gates, now), why: null }
      },
      (err: unknown) => ({
        gates: new Map<string, GateStanding>(),
        finished: new Map(),
        why: String(err),
      }),
    )
    const ws = withFinished(withGates(answer.workspace, read.gates, now), read.finished)
    const whole =
      read.why === null
        ? ws
        : {
            ...ws,
            warnings: [
              ...ws.warnings,
              `which tasks are finished, or held by a gate, could not be read: ${read.why}`,
            ],
          }
    return statusFor(client, id, whole)
  }

  // Held so it can be stopped on the way out, whenever it finishes coming up.
  // Typed explicitly: assigned only from inside a callback, which is not
  // something inference can see.
  let orchestrator: Orchestrator | null = null
  /** `standing`, as it was last started; and the folder that was in. */
  let startedAs: { as: string; folder: string } | null = null
  let coming = false
  // Closing, for a start still under way: it is stopped where it is
  // (`Orchestrator.start`'s `signal`) rather than waited out and stopped.
  const quitting = new AbortController()
  let starting: Promise<void> = Promise.resolve()
  // How many times this window has begun starting it: every one after the
  // first is a start again inside the window.
  let starts = 0
  const stopOrchestrator = async () => {
    await orchestrator?.stop().catch(() => {})
  }

  // The way back for the orchestrator's own tools: it runs as pi in its own
  // process, so `tade_run_start` has to reach us somehow. One socket, named
  // after this process, gone when what opened it is.
  const tools = await ToolHost.listen({
    tade: client,
    orchestrator: id,
    path: join(home, 'runs', `tools-${process.pid}${id === TADE ? '' : `-${id}`}.sock`),
    // A terminal the orchestrator opens or runs something in comes to the
    // front of the window, where there is one.
    onTerminal: (terminal) => void held?.holding.showTerminal?.(terminal),
    // Files you attached go to the agents the orchestrator starts in answer.
    handOff: async (task) => (await held?.holding.handOff?.(task, id)) ?? { note: '', images: [] },
    // Called on what holds it, never taken off it: the window's is a method that reads `this`.
    removeAgents: (tasks) => part((one) => one.holding, 'removing agents').removeAgents(tasks),
    // What its Inbox lists documents from, so `tade_documents` answers the same.
    documents: async () => (await held?.holding.documents?.()) ?? null,
    dismissHanded: async (task, because) => {
      const holding = part((one) => one.holding, 'the Inbox')
      if (!holding.dismissHanded) throw new Error('the Inbox needs the Tade window open')
      return holding.dismissHanded(task, because, id)
    },
    queue: {
      describe: async () => queue().describe(hears()),
      change: async (req) => queue().change(req),
      plan: async (plan) => queue().plan(plan),
      schedule: async (req) => queue().schedule(req),
      decide: async (req) => queue().decide(req),
      leftovers: async (req) => queue().leftovers(req),
    },
    config: {
      settings: async (find) => settings().settings(find),
      change: async (req) => settings().change(req),
      openProject: async (req) => settings().openProject(req),
      closeProject: async (req) => settings().closeProject(req),
      renameProject: async (req) => settings().renameProject(req),
      reorderProjects: async (req) => settings().reorderProjects(req),
      configureProject: async (req) => settings().configureProject(req),
      syncProject: async (req) => settings().syncProject(req),
    },
    watches: {
      list: async (find) => watches().watches(find, hears()),
      change: async (req) => watches().change(req),
    },
    updates: {
      read: async (check) => updates().read(check),
      run: async (req) => updates().run(req),
      reload: async (req) => updates().reload(req),
    },
    inventory: {
      read: async () => inventory().read(),
      move: async (req) => inventory().move(req),
    },
    servers: {
      read: async (req) => servers().read(req),
      conversation: async (req) => servers().conversation(req),
      act: async (req) => servers().act(req),
      say: async (req) => servers().say(req),
    },
    threads: {
      act: async (req) => threads().act(req),
      list: async (req) => threads().list(req),
    },
    jobs: {
      start: async (ask) => jobs().start(ask),
      stop: async (job) => jobs().stop(job),
      list: async (all) => jobs().list(all),
    },
    status,
    // How far the turn in flight reaches, and what a narrowed one is answered
    // with. **A remote arm is impossible until something holds the home**: the
    // host reads `LOCAL` for every call, which is the right answer because
    // nothing from away can have arrived yet — the listener is the holder's too.
    remote: {
      arm: () => held?.away.arm(id) ?? LOCAL,
      seen: async (arm) => part((one) => one.away, 'the away view').seen(arm),
      refused: (arm, method, why) => held?.away.refused(arm, method, why),
    },
    orchestratorModel: async (model, said) => {
      // Among what the orchestrator's own harness offers, and kept for the
      // next start either way. Only its own: a model is resolved by the
      // harness it is for, so with nobody there to ask, the honest answer is
      // that there is nobody there to ask — another harness's catalog is not
      // its to answer out of.
      const asked = settings()
      if (id !== TADE)
        throw new Error(
          `your own model is the setting groups.${id}.orchestrator.model: change it with tade_setting_change, on their words`,
        )
      if (!orchestrator) throw opening()
      // It writes the orchestrator's own Model row, so it takes the person's
      // words that row takes, before anything is resolved.
      await asked.ownModelAsked()
      const chosen = await orchestrator.resolveModel(model)
      // And off the provider it keeps only on their words naming that too:
      // where its conversation is sent is a row of its own, asked before it is kept.
      await asked.ownProviderHeld(chosen)
      held?.holding.thinkerMovedTo(chosen, said)
      // A harness that takes a model only when it starts is started again on
      // it, on the same conversation.
      if (orchestrator.capabilities.model !== 'live') await restart()
      return chosen
    },
    // What should happen before the orchestrator starts an agent: Jev reading
    // the request (design §12.3), and only ever a wait.
    hold: async (request) => {
      const held = await extensions.hold({ ...request, signal: quitting.signal })
      return { wait: held.hold?.wait ?? null, problems: held.problems }
    },
    extensions: async (call) =>
      (
        await extensions.call(call.tool, call.input, {
          caller: {
            kind: 'orchestrator',
            ...(keptApart(client.config, id) ? { projects: heardOf(client.config, id) } : {}),
          },
          id: call.callId,
          tade: o.forExtensions(),
        })
      ).text,
  })

  // Everything it is started with, read again at every start: also what
  // `toldNow` composes, so the two can only differ by what really moved.
  // Its fresh starts: which conversation it talks in, and what the one before
  // carried. What could not be read is written down, and it talks in the
  // first, which is the one a home always had.
  const folder = () => orchestratorFolder(client.config, id)
  /** Which projects it is told of, for the window's own lists; undefined is every one. */
  const hears = () =>
    keptApart(client.config, id)
      ? (project: string) => heardOf(client.config, id).includes(project)
      : undefined
  const freshStarts = async (): Promise<FreshStart[]> =>
    readFreshStarts(home, folder()).catch((err: unknown) => {
      written({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}which conversation it talks in could not be read, so it talks in its first: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
      return []
    })

  // The "you" personality's profile (`personality-you-file.ts`): counted when
  // learning is first on and again only as it goes on fresh, deleted once
  // learning is off — before what it is told is composed, which reads it.
  let youFresh = false
  // On a server, this user's own, counted from their lines alone (`saidLinesOf`).
  const youOf = o.person && !o.person.owner ? o.person.user : null
  const learnYou = async (config: Config): Promise<void> => {
    const fresh = youFresh
    youFresh = false
    await keepYou({
      home,
      person: youOf,
      learn: config.orchestrator.learn_you,
      fresh,
      now: Date.now(),
      said: async () =>
        saidLinesOf(await client.events({ types: ['said'], limit: 20_000 }), o.person),
    }).catch((err: unknown) => {
      written({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}how you talk could not be ${config.orchestrator.learn_you ? 'learned' : 'forgotten'}: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
    })
  }

  /** The documents its briefing names: the window's own, less what it may not hear of. */
  const documentsNow = async (): Promise<Pick<OrchestratorOptions, 'documents'>> => {
    try {
      const all = (await held?.holding.documents?.()) ?? null
      if (all === null) return { documents: await documentsOf(mine) }
      return {
        documents: all.filter((one) => mayHearTask(client.config, id, one.task, client.owners)),
      }
    } catch (err) {
      written({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}the documents waiting could not be read whole, so its briefing names them from the newest lines: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
      return {}
    }
  }

  const thinkerOptions = async (): Promise<OrchestratorOptions & { config: Config }> => {
    // Read again: a model chosen in the window is in the file, not in what was
    // loaded when this started.
    const now = await loadConfig(o.configPath)
    const whole = now.ok ? now.config : o.config
    const apart = keptApart(whole, id)
    // What it may know of the config, with its own account and model as the orchestrator's.
    const config = configFor(whole, id)
    const runDir = join(home, orchestratorFolder(whole, id))
    const current = await inItsOwn(whole, runDir)
    // The journal it opens on: what its own lessons are measured against, and
    // what it is told happened while it was not running.
    const journal = await mine.events({ limit: 2_000 }).catch(() => [])
    // Counted from everything the person says, so it is for one that hears of everything.
    if (!apart) await learnYou(config)
    const tells = (line: string) => !namesUnheard(whole, id, line)
    // The sign-in it runs as: the one chosen for it, or where it was told to go
    // on while that one's plan is full (`when_full`).
    const account = client.orchestratorSignIn(id)
    return {
      home,
      socket: tools.path,
      runDir,
      // Where Tade was opened may be anybody's folder.
      cwd: apart ? runDir : process.cwd(),
      config: apart
        ? { ...config, orchestrator: { ...config.orchestrator, learn_you: false } }
        : config,
      id,
      ...(apart ? { apart: true, ownTools: false as const, tells } : {}),
      ...(perCompany(whole) ? { whose: whoseSaid(whole, id) } : {}),
      account,
      session: current.session,
      carried: current.start ? carriedMessage(current.start) : null,
      // So it knows what you have told it, not just what it can do: said in
      // its conversation, each once, and asked again before each message.
      notes: mine.recallAll(),
      recall: () => mine.recallAll(),
      // Not read is said: it hears every note once more rather than none.
      heardBefore: await mine
        .events({ types: ['orchestrator_heard'], limit: 1 })
        .catch((err: unknown) => {
          written({
            type: 'warning',
            task: null,
            detail: {
              message: `${ORCHESTRATOR_SAID}which notes it has heard could not be read, so it is told them again: ${err instanceof Error ? err.message : String(err)}`,
            },
          })
          return []
        }),
      onHeard: (notes) => {
        written({
          type: 'orchestrator_heard',
          task: null,
          detail: { notes: [...notes] },
        })
      },
      journal,
      // From the whole history, as the Inbox lists them: the lines above are its newest alone.
      ...(await documentsNow()),
      // What it was tracking: the queue's own words, so the briefing and
      // tade_queue can never say different things.
      queue: await held?.queue.describe(hears()).catch(() => ''),
      // And what spans repositories, which the journal alone cannot say: an
      // effort is the fold of the task files that name it, read out of the
      // same status answer everything else reads.
      efforts: effortsIn(
        (await status().catch(() => null))?.projects.flatMap((project) => project.tasks) ?? [],
        new Set(finishedFrom(afterGates(journal, Date.now()).events).keys()),
      ),
      safe: o.safe,
      ...(youOf ? { person: youOf } : {}),
      ...(o.ownTools === false ? { ownTools: false as const } : {}),
      ...(o.intake ? { intake: true as const } : {}),
      ...(o.adapter ? { adapter: o.adapter } : {}),
      signal: quitting.signal,
      // What starting it had to say — its conversation not carried to the
      // account it runs as, a model it could not place — written down where
      // Tade's own trouble goes, rather than nowhere.
      onWarning: (message) => {
        written({
          type: 'warning',
          task: null,
          detail: { message: `${ORCHESTRATOR_SAID}${message}` },
        })
      },
      onToolsMissing: () => againForTools(),
      extensions: orchestratorExtensions(
        extensions,
        home,
        config.orchestrator.harness,
        apart ? { id, projects: heardOf(whole, id), tells } : undefined,
        runsAs(whole, account),
      ),
      // What its conversation was told before, read for that alone: it may be
      // older than the briefing's two thousand lines.
      toldBefore: await mine.events({ types: TOLD_EVENTS, limit: 20 }).catch(() => []),
      onUsage: ({ model, ...usage }) => {
        void client.log
          .append({
            type: 'usage',
            task: null,
            // The model written the one way everything writes it: what the
            // orchestrator costs is the same question as what an agent costs,
            // and a second spelling of one model here is a second row of it
            // on the Spend page.
            detail: {
              by: 'orchestrator',
              ...usage,
              ...modelDetail(model),
              // Whose plan it came out of, as an agent's says: left out, every
              // turn of it was filed under your own sign-in.
              ...(account ? { account } : {}),
              ...forOrchestrator(client.config, id),
            },
          })
          .catch(() => {})
      },
    }
  }

  /**
   * The conversation it goes on in. One with a project in it that it may not hear of any
   * more is left as it is, and it starts an empty one: nothing is carried over (`apart`).
   */
  const inItsOwn = async (whole: Config, runDir: string) => {
    const current = currentConversation(await freshStarts())
    if (!perCompany(whole)) return current
    const path = join(runDir, 'heard.json')
    const read = await readFile(path, 'utf8').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    const kept =
      read === null ? null : (JSON.parse(read) as { session: string; projects: string[] })
    const had = kept?.session === current.session ? kept.projects : []
    const now = heardOf(whole, id)
    const keep = async (session: string, projects: readonly string[]) => {
      await mkdir(runDir, { recursive: true, mode: 0o700 })
      await writeFile(path, `${JSON.stringify({ session, projects })}\n`, { mode: 0o600 })
    }
    if (heardTooMuch(whole, id, { projects: had }) === null) {
      await keep(current.session, [...new Set([...had, ...now])])
      return current
    }
    const start: FreshStart = {
      session: nextConversation(current.session),
      from: current.session,
      began: new Date().toISOString(),
      why: 'apart',
    }
    await keep(start.session, now)
    await writeFreshStart(home, start, orchestratorFolder(whole, id))
    written({
      type: 'orchestrator_fresh',
      task: null,
      detail: { session: start.session, from: start.from, why: start.why },
    })
    return currentConversation([start])
  }

  const startThinker = async (holding: Holding, before?: Orchestrator) => {
    coming = true
    try {
      await beginThinker(holding, before)
    } finally {
      coming = false
    }
  }
  const beginThinker = async (holding: Holding, before?: Orchestrator) => {
    // Written as it begins, before anything it finds is said: what an earlier
    // start said of the orchestrator stops standing here (`standingWarnings`),
    // and this one says again whatever still holds. Its number is taken as it
    // is appended, so it is before them without waiting on the write; a write
    // that fails is a promise nobody awaited, reported as one (`watchProcess`),
    // and the earlier start's lines then stay listed rather than the start.
    written({
      type: 'orchestrator_started',
      task: null,
      detail: { again: starts++ > 0 },
    })
    const now = { as: standing(client.config, id), folder: folder() }
    // Only where there is one to take over from: a first start reads it once, below.
    const was = before ? currentConversation(await freshStarts()).session : null
    const options = await thinkerOptions()
    const config = options.config
    // The one before hands over its words and its conversation only where this is that same one.
    const same = startedAs === null || startedAs.folder === now.folder
    const after = same && options.session === was ? before : undefined
    if (startedAs !== null && after === undefined && before) holding.thinkerApart?.(id)
    startedAs = now
    const env = await o.env?.(config)
    // On a lent way the node's egress proxy writes a `usage` line for every
    // call, as it does for a box on a key route (`SpentBy`): the harness's own
    // line beside it would count each turn twice in the one index the server
    // folds, and file its half as a plan's, its harness's own sign-in being one.
    const spent = env ? { env, onUsage: () => {} } : {}
    return (
      Orchestrator.start({ ...options, ...spent, ...(after ? { after } : {}) })
        .then(async (started) => {
          orchestrator = started
          holding.attachThinker(
            {
              // Through `freshly`: what is typed while it goes on fresh, or is
              // started again, goes to the one started after it, not to this
              // one, stopped.
              ask: (text, images = [], opts = {}) =>
                freshly.askFor(
                  started,
                  text,
                  120_000,
                  images.map(({ data, mimeType }) => ({ data, mimeType })),
                  opts,
                ),
              askAlone: (text, images = [], opts = {}) =>
                freshly.askAlone(
                  started,
                  text,
                  images.map(({ data, mimeType }) => ({ data, mimeType })),
                  opts,
                ),
              tell: (text) => freshly.tell(started, text),
              tellWhenFree: (telling) => freshly.tell(started, telling),
              // Its thinking level, moved without restarting it: the
              // conversation carries on at the new level.
              setThinking: (level) => started.setThinking(level as ThinkingLevel),
              // Stopping a turn without ending the conversation, and what its
              // harness says about being asked to.
              interrupt: () => started.interrupt(),
              offers: thinkerOffers(config.orchestrator.harness, started.capabilities),
              onEvent: (listener) => started.onEvent(listener),
              // The away half: a turn under an arm, and the three questions
              // anything outside the window asks about one. All four are the
              // orchestrator's own, so there is no second answer to *whose turn
              // is this* anywhere.
              // A device's words and Tade's own tells through `freshly` too,
              // so what is said while it goes on fresh is carried over.
              askFrom: (text, arm, images, began, as) =>
                freshly.askFrom(started, text, arm, images, began, as),
              arm: () => started.arm,
              busy: () => started.busy,
              forPerson: () => started.forPerson,
              unarmed: () => started.unarmed,
              skills: (projects, taken) => started.skills(projects, taken),
              // Which sign-in it runs as, for a swap to move it between turns.
              signIn: () => started.signIn,
              // Its conversation, kept short and told what it is told now: the
              // window decides when (`Keeping`), never mid-turn.
              compact: () => started.compact(),
              context: () => started.context,
              told: () => started.told,
            },
            id,
          )
          // Nothing chosen, so the harness picked: keep what it picked, so the
          // next time an agent switches model the orchestrator does not follow.
          if (!config.orchestrator.model) {
            const model = await started.model().catch(() => null)
            if (model) holding.keepThinkerModel(model, id)
          }
        })
        // Said in the conversation, where you would have waited for an answer
        // — unless it was closing that stopped it.
        .catch((err: unknown) => {
          if (quitting.signal.aborted) return
          holding.thinkerFailed(err instanceof Error ? err.message : String(err), id)
        })
    )
  }

  // A new model for the orchestrator: the old one stops, and the new one
  // carries on the same conversation — the one `conversations.jsonl` names, so
  // there is nothing to ask for beyond starting it again. Through `freshly`
  // (`restart`), so what is typed meanwhile goes to the new one.
  const startAgain = async () => {
    const holding = held?.holding
    if (!holding) return
    await starting
    // Stopped first, so what it said last is in its conversation before that
    // is carried to another account, where one was chosen (`after`).
    const before = orchestrator ?? undefined
    await stopOrchestrator()
    orchestrator = null
    starting = startThinker(holding, before)
    await starting
  }

  // Going on in a fresh conversation (`going-fresh.ts`): written down where
  // Tade's record of what happened is, and started again on what the home says.
  const going: GoingFresh = {
    home,
    folder,
    current: () => orchestrator,
    restart: () => startAgain(),
    said: (start: FreshStart) => {
      // A fresh conversation reads everything again anyway: the one time the
      // profile is counted again for free.
      youFresh = true
      written({
        type: 'orchestrator_fresh',
        task: null,
        detail: {
          session: start.session,
          from: start.from,
          why: start.why,
          ...(start.bytes === undefined ? {} : { bytes: start.bytes }),
          ...(start.machine === undefined ? {} : { machine: start.machine }),
        },
      })
    },
    unsent: (err: unknown) => {
      written({
        type: 'warning',
        task: null,
        detail: {
          message: `what a paired device said while the orchestrator started again could not be sent to it: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
    },
  }
  const freshly = new Fresh(going)
  const restart = () => freshly.restart()
  const fresh = async (): Promise<string> => {
    await starting
    return freshly.go()
  }

  // Started without its tools: started again on the same conversation once
  // the turn that found out is over — never cut across, since that turn is
  // answering somebody — and only so often (`TOOLS_AGAIN`).
  let againAt: number[] = []
  const againForTools = (): string => {
    const next = againForToolsAt(againAt, Date.now())
    if (!next) {
      return `Tade has started it again ${TOOLS_AGAIN} times in the last hour and they still did not connect, so it will not again by itself: once the machine is less busy, start the orchestrator again (switch its model, or reopen Tade).`
    }
    againAt = next
    const missing = orchestrator
    void (async () => {
      await starting
      const on = missing ?? orchestrator
      if (!on) return
      if (on.busy) {
        await new Promise<void>((resolve) => {
          const off = on.onIdle(() => {
            off()
            resolve()
          })
        })
      }
      // Already started again, or stopped, by somebody else meanwhile.
      if (orchestrator !== on || quitting.signal.aborted) return
      await restart()
    })().catch((err: unknown) => {
      written({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}starting it again for its tools failed: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
    })
    return `Tade is starting it again on the same conversation once this turn is over (${againAt.length} of ${TOOLS_AGAIN}); ask again then.`
  }

  return {
    tools,
    get up() {
      return coming || orchestrator !== null
    },
    get as() {
      return startedAs?.as ?? null
    },
    ready: () => starting,
    hold: (holding) => {
      held = {
        holding,
        queue: holding.queueTools(),
        settings: holding.configTools(),
        watches: holding.watchTools(),
        updates: holding.updateTools?.(),
        inventory: holding.inventoryTools?.(),
        servers: holding.serverTools?.(),
        threads: holding.threadTools?.(),
        jobs: holding.backgroundTools?.(),
        away: holding.awayTools(),
      }
    },
    start: () => {
      // The window does not wait for it: it is a model in another process and
      // takes a few seconds to come up, and if it never does — no model
      // configured yet — everything except free text still works, which is
      // the honest outcome.
      if (held) starting = startThinker(held.holding)
    },
    restart,
    fresh,
    freshLook: async () => {
      const on = orchestrator
      if (!on) return null
      const current = currentConversation(await freshStarts())
      return { bytes: await on.recordBytes(), began: current.began, now: Date.now() }
    },
    toldNow: async () => {
      if (!held) throw opening()
      return tellingOf(await thinkerOptions()).told
    },
    // The orchestrator's own harness may offer other models than agents'.
    // Before it is up there is nobody to ask, which is said rather than
    // answered with somebody else's list.
    models: async () =>
      orchestrator
        ? await orchestrator.models()
        : {
            harness: id === TADE ? o.config.orchestrator.harness : 'durable',
            models: [],
            why: 'is still starting: ask again in a moment',
          },
    closes: () => [
      // An orchestrator still starting is stopped under its start, which then
      // settles at once — closing while it starts would otherwise leave a
      // model process behind with nothing to talk to, or wait for one.
      {
        name: 'the orchestrator',
        close: () => {
          quitting.abort()
          return starting.then(stopOrchestrator)
        },
      },
      { name: "the orchestrator's tools", close: () => tools.close() },
    ],
  }
}

/** Whose an orchestrator is, as its own instructions say it. */
function whoseSaid(config: Config, id: string): string {
  if (id !== TADE)
    return `You are ${orchestratorName(config, id)}'s orchestrator: ${orchestratorName(config, id)}'s projects are all you are told of, and all your tools reach. What is about Tade itself, this machine or anything else, the person asks Tade, in its own conversation: say so rather than guessing. The threads in your own channels are yours to list, read, post in and answer (tade_threads, tade_thread), and nobody else’s are. You have no shell, terminals or background jobs, and #general is Tade’s: say so, or start an agent in one of your projects.`
  return 'You are Tade’s own orchestrator, for Tade itself and the projects listed below. Some of the person’s projects may have an orchestrator of their own, which you are told nothing of: where something is not here, say that it is not one you are told of, never that there is none.'
}
