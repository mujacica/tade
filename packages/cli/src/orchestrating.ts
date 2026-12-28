import { homedir } from 'node:os'
import { join } from 'node:path'
import type { App } from '@tade/app'
import { thinkerOffers } from '@tade/app/panels/menu/state'
import {
  activityFrom,
  type Config,
  carriedMessage,
  currentConversation,
  effortsIn,
  type FreshLook,
  type FreshStart,
  finishedFrom,
  GATE_READS,
  gatesFrom,
  historyFrom,
  keepYou,
  LOCAL,
  loadConfig,
  modelDetail,
  ORCHESTRATOR_SAID,
  personaProposalsIn,
  personaRecord,
  personasWorthAnother,
  readFreshStarts,
  saidLinesOf,
  type ThinkingLevel,
  TOLD_EVENTS,
  type ToldPrint,
  tadeHome,
  withGates,
  type YouPerson,
} from '@tade/core'
import type { ExtensionHost, ExtensionWorkbench } from '@tade/extensions-core'
import type { HarnessModels, WorkerAdapter } from '@tade/harnesses-core'
import {
  Orchestrator,
  type OrchestratorOptions,
  orchestratorExtensions,
  ToolHost,
  tellingOf,
} from '@tade/orchestrator'
import type { StatusCollector } from '@tade/status'
import type { Workbench } from '@tade/workbench'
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
      | 'updateTools'
      | 'inventoryTools'
      | 'serverTools'
      | 'threadTools'
      | 'backgroundTools'
      | 'handOff'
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
  /** The socket its tools call back on, dead with whatever opened it. */
  readonly tools: ToolHost
  /** What holds the home, once it is up: until then every tool says Tade is still opening. */
  hold(holding: Holding): void
  /** Start it on what the config says now; said where it is waited for if it cannot be. */
  start(): void
  /** Start it again on what the config now says, carrying on its conversation. */
  restart(): Promise<void>
  /**
   * Go on in a fresh conversation (`@tade/core`'s `fresh.ts`): the one it
   * talks in now writes what carries over, between turns, and it is started
   * again on the next, told that, every note and the briefing. Answers what
   * was done, in a line; throws why not, and then it goes on as it was.
   */
  fresh(): Promise<string>
  /** How large its record is and how old its conversation, for whether it is due (`freshDue`); null with none running here. */
  freshLook(): Promise<FreshLook | null>
  /** What it would be told if it started now. */
  toldNow(): Promise<ToldPrint>
  /** What its own harness offers to run, or why there is nobody to ask yet. */
  models(): Promise<HarnessModels>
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

export async function orchestrating(o: OrchestratingOptions): Promise<Orchestrating> {
  const { client, home, extensions } = o
  // Written as it happens and never waited on. The journal shuts with the window, and a line
  // begun after that is refused (`EventLogClosedError`): said as a warning of Node's, never a
  // rejection nobody holds — one of those under a plain SIGTERM ended `tade app` with 1.
  const written = (input: Parameters<typeof client.log.append>[0]): void => {
    client.log.append(input).catch((err: unknown) => {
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
    // as done; a journal that could not be read holds nothing, and is said.
    const read = await client.log.read({ types: [...GATE_READS] }).then(
      (lines) => ({ gates: gatesFrom(lines), why: null }),
      (err: unknown) => ({ gates: new Map(), why: String(err) }),
    )
    const ws = withGates(answer.workspace, read.gates, Date.now())
    return read.why === null
      ? ws
      : {
          ...ws,
          warnings: [...ws.warnings, `which tasks a gate holds could not be read: ${read.why}`],
        }
  }

  // Held so it can be stopped on the way out, whenever it finishes coming up.
  // Typed explicitly: assigned only from inside a callback, which is not
  // something inference can see.
  let orchestrator: Orchestrator | null = null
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
    path: join(home, 'runs', `tools-${process.pid}.sock`),
    // A terminal the orchestrator opens or runs something in comes to the
    // front of the window, where there is one.
    onTerminal: (terminal) => void held?.holding.showTerminal?.(terminal),
    // Files you attached go to the agents the orchestrator starts in answer.
    handOff: async (task) => (await held?.holding.handOff?.(task)) ?? { note: '', images: [] },
    removeAgents: (tasks) => part((one) => one.holding.removeAgents, 'removing agents')(tasks),
    queue: {
      describe: async () => queue().describe(),
      change: async (req) => queue().change(req),
      plan: async (plan) => queue().plan(plan),
      schedule: async (req) => queue().schedule(req),
      decide: async (req) => queue().decide(req),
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
      list: async (find) => watches().watches(find),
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
      arm: () => held?.away.arm() ?? LOCAL,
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
          caller: { kind: 'orchestrator' },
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
  const freshStarts = async (): Promise<FreshStart[]> =>
    readFreshStarts(home).catch((err: unknown) => {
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

  const thinkerOptions = async (): Promise<OrchestratorOptions & { config: Config }> => {
    // Read again: a model chosen in the window is in the file, not in what was
    // loaded when this started.
    const now = await loadConfig(o.configPath)
    const config = now.ok ? now.config : o.config
    const current = currentConversation(await freshStarts())
    // The journal it opens on: what its own lessons are measured against, and
    // what it is told happened while it was not running.
    const journal = await client.events({ limit: 2_000 }).catch(() => [])
    await learnYou(config)
    return {
      home,
      socket: tools.path,
      runDir: join(home, 'orchestrator'),
      cwd: process.cwd(),
      config,
      // The sign-in it runs as: `orchestrator.account`, or where a plan that
      // ran low sent that one's work (`workers.swap`).
      account: client.orchestratorSignIn(),
      session: current.session,
      carried: current.start ? carriedMessage(current.start) : null,
      // So it knows what you have told it, not just what it can do: said in
      // its conversation, each once, and asked again before each message.
      notes: client.recallAll(),
      recall: () => client.recallAll(),
      // Not read is said: it hears every note once more rather than none.
      heardBefore: await client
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
      // And which of its own lessons still apply.
      activity: activityFrom(historyFrom(journal, Date.now()), Object.keys(config.projects)),
      journal,
      // Which personas' briefs keep being rewritten, from the whole journal.
      personas: await personasToSay(client),
      // What it was tracking: the queue's own words, so the briefing and
      // tade_queue can never say different things.
      queue: await held?.queue.describe().catch(() => ''),
      // And what spans repositories, which the journal alone cannot say: an
      // effort is the fold of the task files that name it, read out of the
      // same status answer everything else reads.
      efforts: effortsIn(
        (await status().catch(() => null))?.projects.flatMap((project) => project.tasks) ?? [],
        new Set(finishedFrom(journal).keys()),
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
      extensions: orchestratorExtensions(extensions, home, config.orchestrator.harness),
      // What its conversation was told before, read for that alone: it may be
      // older than the briefing's two thousand lines.
      toldBefore: await client.events({ types: TOLD_EVENTS, limit: 20 }).catch(() => []),
      onUsage: ({ model, ...usage }) => {
        void client.log
          .append({
            type: 'usage',
            task: null,
            // The model written the one way everything writes it: what the
            // orchestrator costs is the same question as what an agent costs,
            // and a second spelling of one model here is a second row of it
            // on the Spend page.
            detail: { by: 'orchestrator', ...usage, ...modelDetail(model) },
          })
          .catch(() => {})
      },
    }
  }

  const startThinker = async (holding: Holding, after?: Orchestrator) => {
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
    const options = await thinkerOptions()
    const config = options.config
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
          holding.attachThinker({
            // Through `freshly`: what is typed while it goes on fresh, or is
            // started again, goes to the one started after it, not to this
            // one, stopped.
            ask: (text, images = []) =>
              freshly.askFor(
                started,
                text,
                120_000,
                images.map(({ data, mimeType }) => ({ data, mimeType })),
              ),
            tell: (text) => freshly.tell(started, text),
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
            unarmed: () => started.unarmed,
            skills: (projects, taken) => started.skills(projects, taken),
            // Which sign-in it runs as, for a swap to move it between turns.
            signIn: () => started.signIn,
            // Its conversation, kept short and told what it is told now: the
            // window decides when (`Keeping`), never mid-turn.
            compact: () => started.compact(),
            context: () => started.context,
            told: () => started.told,
          })
          // Nothing chosen, so the harness picked: keep what it picked, so the
          // next time an agent switches model the orchestrator does not follow.
          if (!config.orchestrator.model) {
            const model = await started.model().catch(() => null)
            if (model) holding.keepThinkerModel(model)
          }
        })
        // Said in the conversation, where you would have waited for an answer
        // — unless it was closing that stopped it.
        .catch((err: unknown) => {
          if (quitting.signal.aborted) return
          holding.thinkerFailed(err instanceof Error ? err.message : String(err))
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
            harness: o.config.orchestrator.harness,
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

/**
 * The personas whose tasks' briefs keep being rewritten, a line each, from the
 * whole journal: a month of tasks is more than the opening journal holds. Not
 * read is said where Tade's trouble goes, and the briefing goes without it.
 */
async function personasToSay(client: Workbench): Promise<string[]> {
  try {
    const events = await client.events({
      types: [
        'task_created',
        'task_done',
        'queue_changed',
        'leftovers_reported',
        'persona_proposed',
        'persona_decided',
      ],
    })
    return personasWorthAnother(
      personaRecord(events, Date.now() - 30 * 86_400_000),
      personaProposalsIn(events),
    ).map((one) => one.said)
  } catch (err) {
    await client.log
      .append({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}the personas' record could not be read, so the briefing says nothing of it: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
      .catch((written: unknown) => {
        process.emitWarning(`tade: a warning could not be written: ${String(written)}`)
      })
    return []
  }
}
