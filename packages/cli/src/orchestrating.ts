import { homedir } from 'node:os'
import { join } from 'node:path'
import type { App } from '@tade/app'
import { thinkerOffers } from '@tade/app/panels/menu/state'
import { clockOf } from '@tade/app/wire/context'
import {
  activityFrom,
  type Config,
  carriedMessage,
  currentConversation,
  effortsIn,
  type FreshLook,
  type FreshStart,
  finishedFrom,
  fleetOfFeeds,
  historyFrom,
  LOCAL,
  loadConfig,
  machineLabel,
  modelDetail,
  ORCHESTRATOR_SAID,
  queuedElsewhereSays,
  readFreshStarts,
  type ThinkingLevel,
  TOLD_EVENTS,
  type ToldPrint,
  tadeHome,
} from '@tade/core'
import type { ExtensionHost, ExtensionWorkbench } from '@tade/extensions-core'
import type { HarnessModels, MachineNamed, WorkerAdapter } from '@tade/harnesses-core'
import {
  Orchestrator,
  type OrchestratorOptions,
  orchestratorExtensions,
  ToolHost,
  tellingOf,
} from '@tade/orchestrator'
import type { StatusCollector } from '@tade/status'
import type { Workbench } from '@tade/workbench'
import { copyLines, linesSettled } from '@tade/workbench/copy-lines'
import { livenessTableFrom } from '@tade/workbench/lane-liveness'
import { Fresh, followFresh, type GoingFresh } from './going-fresh.ts'
import { shareConversation } from './one-conversation.ts'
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
 * in front, the files you attached, updating it, the links to other machines —
 * are optional, and a tool that needs one where there is none says so.
 */
export type Holding = Pick<
  App,
  | 'queueTools'
  | 'configTools'
  | 'watchTools'
  | 'awayTools'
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
      | 'remoteTools'
      | 'handOff'
      | 'showTerminal'
      | 'conversationPlace'
      | 'machineActs'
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
  /**
   * The harness it talks through, handed over rather than made from the
   * config's (`orchestrator.harness`): what `orchestrating.test.ts` scripts.
   */
  adapter?: WorkerAdapter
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
  remotes: ReturnType<NonNullable<Holding['remoteTools']>> | undefined
  acts: ReturnType<NonNullable<Holding['machineActs']>> | undefined
  away: ReturnType<Holding['awayTools']>
}

export async function orchestrating(o: OrchestratingOptions): Promise<Orchestrating> {
  const { client, home, extensions } = o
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
  const remotes = () => part((one) => one.remotes, 'linking to other machines')
  // Acting on another machine is the heart's, so a hub with no screen acts on
  // the machines that link to it too, through its outbox.
  const acts = () => part((one) => one.acts, 'acting on another machine')
  // What each machine has is the heart's, so a box with no screen answers it too.
  const inventory = () => part((one) => one.inventory, 'what each machine has')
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
    return answer.workspace
  }

  // Held so it can be stopped on the way out, whenever it finishes coming up.
  // Typed explicitly: assigned only from inside a callback, which is not
  // something inference can see.
  let orchestrator: Orchestrator | null = null
  // Closing, for a start still under way: it is stopped where it is
  // (`Orchestrator.start`'s `signal`) rather than waited out and stopped.
  const quitting = new AbortController()
  let starting: Promise<void> = Promise.resolve()
  /** The hub whose orchestrator answers here, where it owns the conversation. */
  let owned: string | null = null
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
    queue: {
      // With every other machine's queued work after this one's, each its own
      // section out of the copy of its journal kept here: only it starts any.
      describe: async () => {
        const here = await queue().describe()
        const there = queuedElsewhereSays(
          fleetOfFeeds(machineLabel(), await feedsHere()),
          Date.now(),
          clockOf,
        )
        return there.length > 0 ? [here, '', ...there].join('\n') : here
      },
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
    // A race is a plan the queue starts, and its pick is checked there against
    // the person's own lines.
    race: {
      start: async (req) => queue().race.start(req),
      standing: async (req) => queue().race.standing(req),
      pick: async (req) => queue().race.pick(req),
    },
    // A replay is a plan the queue starts and paces, and starting one is
    // checked there against the person's own lines.
    replay: {
      start: async (req) => queue().replay.start(req),
      standing: async (req) => queue().replay.standing(req),
    },
    // Another machine's orchestrator, over the window's link to it, and
    // checked there against the person's own lines.
    remotes: {
      tell: async (req) => remotes().tell(req),
      // Work moved there, held to the same line of theirs.
      move: async (req) => remotes().move(req),
      // What another machine says of itself and its work, read the same way.
      status: async (machine) => remotes().status(machine),
      documents: async (req) => remotes().documents(req),
      intake: async (req) => remotes().intake(req),
      tool: async (req) => remotes().tool(req),
    },
    // One of these tool calls run on another machine through its own gate.
    acts: { act: async (req) => acts().act(req) },
    updates: {
      read: async (check) => updates().read(check),
      run: async (req) => updates().run(req),
      reload: async (req) => updates().reload(req),
    },
    inventory: {
      read: async () => inventory().read(),
      move: async (req) => inventory().move(req),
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
      // that there is nobody there to ask — pi's catalog is not Claude Code's
      // or Codex's to answer out of.
      const asked = settings()
      if (!orchestrator && owned !== null) {
        throw new Error(`the orchestrator runs on ${owned}: its model is changed there`)
      }
      if (!orchestrator) throw opening()
      // It writes the orchestrator's own Model row, so it takes the person's
      // words that row takes, before anything is resolved.
      await asked.ownModelAsked()
      const chosen = await orchestrator.resolveModel(model)
      // And never off the provider it keeps: where its conversation is sent is
      // the person's to move, so that is refused before it is kept.
      asked.ownProviderHeld(chosen)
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

  // Every other machine's journal as the copies under this home have it, each
  // labelled; what could not be read is written down and left out. The
  // window's one reader of them, which keeps its place: a start here reads
  // what each copy grew by and parses none of it twice.
  const feedsHere = async () =>
    (
      await copyLines(home)
        .all()
        .catch((err: unknown) => {
          void client.log.append({
            type: 'warning',
            task: null,
            detail: {
              message: `${ORCHESTRATOR_SAID}other machines' journals could not be read for it: ${err instanceof Error ? err.message : String(err)}`,
            },
          })
          return []
        })
    ).map((feed) => ({ name: feed.name, events: linesSettled(feed.events), lastAt: feed.lastAt }))

  // Everything it is started with, read again at every start: also what
  // `toldNow` composes, so the two can only differ by what really moved.
  // Its fresh starts: which conversation it talks in, and what the one before
  // carried. What could not be read is written down, and it talks in the
  // first, which is the one a home always had.
  const freshStarts = async (): Promise<FreshStart[]> =>
    readFreshStarts(home).catch((err: unknown) => {
      void client.log.append({
        type: 'warning',
        task: null,
        detail: {
          message: `${ORCHESTRATOR_SAID}which conversation it talks in could not be read, so it talks in its first: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
      return []
    })

  const thinkerOptions = async (): Promise<OrchestratorOptions & { config: Config }> => {
    // Read again: a model chosen in the window is in the file, not in what was
    // loaded when this started.
    const now = await loadConfig(o.configPath)
    const config = now.ok ? now.config : o.config
    const current = currentConversation(await freshStarts())
    // The journal it opens on: what its own lessons are measured against, and
    // what it is told happened while it was not running.
    const journal = await client.events({ limit: 2_000 }).catch(() => [])
    // And every other machine's, as the copies kept here have it: a section each.
    const fleet = await feedsHere()
    return {
      home,
      socket: tools.path,
      runDir: join(home, 'orchestrator'),
      cwd: process.cwd(),
      config,
      session: current.session,
      carried: current.start ? carriedMessage(current.start) : null,
      // So it knows what you have told it, not just what it can do: said in
      // its conversation, each once, and asked again before each message.
      notes: client.recallAll(),
      recall: () => client.recallAll({ retired: true }),
      // Not read is said: it hears every note once more rather than none.
      heardBefore: await client
        .events({ types: ['orchestrator_heard'], limit: 1 })
        .catch((err: unknown) => {
          void client.log.append({
            type: 'warning',
            task: null,
            detail: {
              message: `${ORCHESTRATOR_SAID}which notes it has heard could not be read, so it is told them again: ${err instanceof Error ? err.message : String(err)}`,
            },
          })
          return []
        }),
      onHeard: (notes) => {
        void client.log.append({
          type: 'orchestrator_heard',
          task: null,
          detail: { notes: [...notes] },
        })
      },
      // And which of its own lessons still apply.
      activity: activityFrom(historyFrom(journal, Date.now()), Object.keys(config.projects)),
      journal,
      fleet,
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
      ...(o.ownTools === false ? { ownTools: false as const } : {}),
      ...(o.adapter ? { adapter: o.adapter } : {}),
      signal: quitting.signal,
      // What starting it had to say — its conversation not carried to the
      // account it runs as, a model it could not place — written down where
      // Tade's own trouble goes, rather than nowhere.
      onWarning: (message) => {
        void client.log.append({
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
    void client.log.append({
      type: 'orchestrator_started',
      task: null,
      detail: { again: starts++ > 0 },
    })
    // Another machine's orchestrator is this machine's, where a person said so
    // and it has everything said here: none is started, and none of what is
    // said is kept here.
    const at = holding.conversationPlace?.()
    const owner = await at?.owner?.().catch((err: unknown) => {
      at.warn(
        `who owns it could not be settled, so this machine's own orchestrator answers: ${err instanceof Error ? err.message : String(err)}`,
      )
      return null
    })
    if (owner) {
      owned = owner
      return
    }
    owned = null
    const options = await thinkerOptions()
    const config = options.config
    return (
      Orchestrator.start({ ...options, ...(after ? { after } : {}) })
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
            // Its conversation, kept short and told what it is told now: the
            // window decides when (`Keeping`), never mid-turn.
            compact: () => started.compact(),
            context: () => started.context,
            told: () => started.told,
          })
          // One conversation on every machine, where its harness can keep one:
          // what it could not open is written down, and it runs as this
          // machine's alone meanwhile.
          const place = holding.conversationPlace?.()
          if (place) {
            await shareConversation(
              started,
              place,
              options.cwd ?? process.cwd(),
              undefined,
              follow,
            ).catch((err: unknown) => {
              place.use(null)
              place.warn(
                `it could not be made one across the machines, so it is this machine's alone for now: ${err instanceof Error ? err.message : String(err)}`,
              )
            })
            // Only now, so what waited starts from the whole conversation.
            place.ownUp?.()
          }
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
          // Not starting any more: a machine asking is told why, not to wait.
          holding.conversationPlace?.().use(null)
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
    // Its conversation is answered for by the one that starts next.
    holding.conversationPlace?.().use('starting')
    before?.useTurns(null)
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
      void client.log.append({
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
      void client.log.append({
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
    if (!orchestrator && owned !== null) throw new Error(`it runs on ${owned}`)
    return freshly.go()
  }

  // Another machine's conversation went on fresh first: followed once, between
  // turns, and said where the conversation is drawn.
  let following: Promise<void> | null = null
  const follow = (session: string, from: MachineNamed) => {
    if (following) return
    following = (async () => {
      await starting
      const place = held?.holding.conversationPlace?.()
      if (await followFresh(going, session, from)) {
        place?.say(
          `${from.name}'s orchestrator went on in a fresh conversation, so this machine's follows it; the one before is kept here.`,
        )
      }
    })()
      .catch((err: unknown) => {
        void client.log.append({
          type: 'warning',
          task: null,
          detail: {
            message: `${ORCHESTRATOR_SAID}following ${from.name} into a fresh conversation failed, so the two are kept apart: ${err instanceof Error ? err.message : String(err)}`,
          },
        })
      })
      .finally(() => {
        following = null
      })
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
      void client.log.append({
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
        remotes: holding.remoteTools?.(),
        acts: holding.machineActs?.(),
        away: holding.awayTools(),
      }
      // What another machine of the person's asks done here goes through this
      // machine's own gate: the same methods, judged the same way.
      held.acts?.useRunner((method, params, arm) => tools.act(method, params, arm))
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
            why:
              owned === null
                ? 'is still starting: ask again in a moment'
                : `runs on ${owned}, which owns the conversation: its model is chosen there`,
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
