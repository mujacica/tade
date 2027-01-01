import { chmod, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import {
  AGENT_STARTS,
  type Arm,
  capSays,
  type Document,
  type DoneRule,
  expandHome,
  inboxProvenance,
  inboxWaiting,
  type LaneId,
  LOCAL,
  mayHearTask,
  OutOfReach,
  OWN_SIGN_IN,
  type Plan,
  perCompany,
  planReport,
  steerWaitsSaid,
  stuckSays,
  TADE,
  TASK_KINDS,
  TaskId,
  type TaskKind,
  type TaskSize,
  type When,
} from '@tade/core'
import { commandIn, type WorkerImage } from '@tade/harnesses-core'
import {
  bringBackOldChat,
  chatSessions,
  chatsFrom,
  chatTaskNamed,
  clipped,
  inboxFrom,
  inboxItem,
  intakeWouldRun,
  openChat,
  readTaskFile,
  saidAsked,
  saidText,
  taskContextPath,
  theirLine,
  toldAnything,
  type Workbench,
  wouldRunSays,
} from '@tade/workbench'
import { asMaker, asOrchestrator } from '@tade/workbench/acting-as'
import { setTaskStartSize } from '@tade/workbench/tasks'
import { approvalMethods } from './host-approvals.ts'
import { documentMethods } from './host-documents.ts'
import { inboxMethods } from './host-inbox.ts'
import { type JobsHost, jobMethods } from './host-jobs.ts'
import {
  type InventoryHost,
  inventoryMethods,
  machineMethods,
  type UpdateHost,
} from './host-machine.ts'
import { noteMethods } from './host-notes.ts'
import { doneRuleOf, scheduleMethods, taskSizeOf } from './host-queue.ts'
import { heldBackSays, recentTalk, startedBefore, withRecent } from './host-recent.ts'
import { answered, callAllowed, failed, readForIt, scopedTade } from './host-scope.ts'
import { type ServersHost, serverMethods } from './host-servers.ts'
import { startedAs } from './host-started.ts'
import { createdIn, type ThreadsHost, threadMethods } from './host-threads.ts'
import { todoMethods } from './host-todos.ts'
import { wordsAllowed } from './host-words.ts'
import { type Arming, allowMethod, allowTool, waiting } from './origin.ts'

// How the orchestrator's tools reach the workbench.
//
// The orchestrator is pi, and its tools run inside pi, which is a separate
// process — so `tade_run_start` has to come back out to whoever is holding
// the lanes and the journal. This is that way back: one socket, hosted by the
// window that owns the workbench, for its own children only.
//
// It is not a daemon and must never grow into one. Nothing discovers it (the
// path is handed to the child in its environment), nothing outside this
// process tree may connect, and it dies with the window. The test is simple:
// if something that is not our own child would ever want to call it, it has
// stopped being a channel and become a service.

export interface ToolHostOptions {
  tade: Workbench
  /** Which orchestrator's tools these are (`host-scope.ts`); Tade's unless said. */
  orchestrator?: string
  /** Where the socket goes. One per host, so two windows never collide. */
  path: string
  /** A terminal was opened or used, so the window can put it in front of you. */
  onTerminal?: (terminal: string) => void
  /**
   * Finds the model the orchestrator was asked to think with and keeps it for
   * the next start. Without it, the orchestrator cannot change its own model.
   */
  orchestratorModel?: (model: string, said: string) => Promise<{ provider: string; id: string }>
  /**
   * What goes with the prompt of an agent the orchestrator starts: the files
   * attached to what it is answering, put where the agent works (`cwd`), a
   * sentence saying where, and the pictures among them.
   */
  handOff?: (task: string) => Promise<{ note: string; images: readonly WorkerImage[] }>
  /** Every document as the window folds it for its Inbox, or null where no window holds one. */
  documents?: () => Promise<readonly Document[] | null>
  /** Put away a stopped agent's Inbox item the person handed over, with why: what came of it. */
  dismissHanded?: (task: string, because: string) => Promise<string>
  /** Remove a batch through the window's own agent subject: each one's error, or null, in order. */
  removeAgents?: (tasks: readonly string[]) => Promise<readonly (string | null)[]>
  /**
   * Where everything stands, as the window sees it. Only the process
   * supervising the agents knows which of them are between turns; `tade
   * status` from outside it calls every running agent working.
   */
  status?: () => Promise<unknown>
  /**
   * The queue, as the window runs it: planning work, saying where it stands,
   * and changing it. Without a window there is nothing to start queued work,
   * so there is no queue.
   */
  queue?: {
    describe(): Promise<string>
    change(req: {
      task?: string
      schedule?: string
      project?: string
      change: string
      name?: string
      size?: TaskSize
      /** For `order`: the queued tasks, first to last. */
      order?: readonly string[]
      /** For `after`: what it waits on, each with why; with `replace`, instead of what it did. */
      after?: readonly { task: string; why: string }[]
      replace?: boolean
      /** For `retell`: what it is told when it starts, and what it says it will change. */
      prompt?: string
      touches?: readonly string[]
      /** For `start`: the person's words asking for it, which take it past `max_parallel`. */
      said?: string
      /** For `remove`: what waited on it is held (the default), or waits on what it waited on. */
      dependents?: 'hold' | 'inherit'
    }): Promise<string>
    plan(plan: Plan): Promise<string>
    schedule(req: {
      name: string
      project: string
      said: string
      when?: When
      agent?: string
      ask?: string
      watch?: string
      input?: Record<string, unknown>
      found?: 'agent' | 'ask'
      most?: number
      decides?: 'orchestrator' | 'itself'
      /** The size work it starts takes; none leaves routing to the project and role. */
      size?: TaskSize
      done?: DoneRule
      missed?: 'once' | 'skip'
      /** Where its runs land in the threads: a place, and `new` or a thread's key. */
      posts?: { place?: string; thread?: string }
      /** A watch's findings pushed and rung, not only counted in its thread. */
      loud?: boolean
    }): Promise<string>
    /** What was decided about work a schedule or a watch made parked for the orchestrator. */
    decide(req: {
      task: string
      decision: string
      because: string
      on?: string
      message?: string
      size?: TaskSize
      /** The person's own line this carries out, checked against what they said. */
      said?: string
    }): Promise<string>
    /** What was decided about one agent's list of leftovers, in one call. */
    leftovers?(req: {
      task: string
      start?: { items: number[]; size?: TaskSize }[]
      fold?: { items: number[]; into: string; message?: string }[]
      because: string
      said?: string
    }): Promise<string>
  }
  /**
   * Changing what Tade has been told: reading the settings it offers, writing
   * one back, and opening or closing a project.
   *
   * The window's, not the workbench's, and for the same reason the queue is:
   * a setting written has to be read back, checked against the schema and used
   * everywhere that holds a config — the window, the workbench, the extension
   * host — and only the window can do that. Where the boundary refuses, it
   * throws with what a person would do instead, which is what the model reads.
   */
  config?: {
    settings(find: string): Promise<string>
    change(req: { path: string; value: string; said: string }): Promise<string>
    openProject(req: { path: string; name?: string; create: boolean }): Promise<string>
    closeProject(req: { project: string; said: string }): Promise<string>
    renameProject(req: { project: string; name: string; said: string }): Promise<string>
    reorderProjects(req: { order: readonly string[] }): Promise<string>
    configureProject(req: {
      project: string
      setting: string
      value: string
      said: string
    }): Promise<string>
    /** Its branch kept in step with origin now, by the same rules a look keeps it by (`tade_project_sync`). */
    syncProject(req: { project: string; said?: string }): Promise<string>
  }
  /**
   * What Tade is watching for, and turning one watch on or off.
   *
   * The window's, like the config, and for the same reason: a watch is a
   * schedule in a project, the schedules are the window's, and the boundary
   * that decides whether the orchestrator may touch one is enforced there
   * rather than in the tool — a rule that lives where the model lives is a
   * rule the model can be talked out of.
   */
  watches?: {
    list(find: string): Promise<string>
    change(req: { watch: string; project: string; on: boolean; said: string }): Promise<string>
  }
  /**
   * How far the turn in flight reaches, and what a narrowed one is answered
   * with (`Arming`, in `origin.ts` beside the tables it is asked about).
   *
   * **Optional, and its absence is the guarantee.** With nothing handed over,
   * every call is `LOCAL` and this host behaves exactly as it did — which is
   * what a window with `surfaces.web.orchestrator` off hands over, so there is
   * no remote arm to be in and no narrowing to get wrong.
   */
  remote?: Arming
  /** Updating what Tade runs, and reloading the window: the window's (`host-machine.ts`). */
  updates?: UpdateHost
  /** What each machine has, and moving keys into one file: the window's (`host-machine.ts`). */
  inventory?: InventoryHost
  /** The linked Tade Servers, read and acted on over the window's link: the window's (`host-servers.ts`). */
  servers?: ServersHost
  /** The threads, acted on through the window's Threads place (`host-threads.ts`). */
  threads?: ThreadsHost
  /** Background jobs, run and told back by the window (`host-jobs.ts`). */
  jobs?: JobsHost
  /**
   * What the extensions say should happen before the orchestrator starts an
   * agent with something to do (`@tade/extensions-core` `hold.ts`; design
   * §12.3: an unclear request asks its requester before anything is spent).
   * Only ever a wait; without it, nothing is asked.
   */
  hold?: (request: {
    act: 'start'
    project: string
    task: string
    request: string
    /** The words the task was made with, where the instruction says something else. */
    asked?: string
    /** The task's context file, where it has one: the brief the instruction points at. */
    context?: string
  }) => Promise<{ wait: string | null; problems: readonly string[] }>
  /** Runs the orchestrator's extension tools. Without it, it has none. */
  extensions?: (call: {
    tool: string
    input: Record<string, unknown>
    callId: string
  }) => Promise<string>
}

type Handler = (params: Record<string, unknown>, arm: Arm) => unknown | Promise<unknown>

/** Which terminal a call names, as said: an id, a name, a number, or nothing when there is one. */
const said = (p: Record<string, unknown>): string => (p.terminal ? String(p.terminal) : '')
const project = (p: Record<string, unknown>): string | undefined =>
  p.project ? String(p.project) : undefined

export class ToolHost {
  readonly path: string
  private readonly server: Server
  private readonly sockets = new Set<Socket>()
  private readonly methods: Record<string, Handler>
  private readonly opts: ToolHostOptions

  private constructor(
    path: string,
    server: Server,
    methods: Record<string, Handler>,
    opts: ToolHostOptions,
  ) {
    this.path = path
    this.server = server
    this.methods = methods
    this.opts = opts
  }

  static async listen(whole: ToolHostOptions): Promise<ToolHost> {
    // Everything below is answered out of what this orchestrator may hear of.
    const id = whole.orchestrator ?? TADE
    const opts = { ...whole, tade: scopedTade(whole.tade, id) }
    const { tade } = opts
    const methods: Record<string, Handler> = {
      // Made in a topic (`thread`), it is attached there: `host-threads.ts`.
      'task/create': (p) =>
        createdIn(whole.tade, p.thread, () =>
          tade.createTask({
            project: String(p.project),
            slug: String(p.slug),
            intent: String(p.intent),
            ...(p.root ? { root: String(p.root) } : {}),
            ...(p.base ? { base: String(p.base) } : {}),
            ...(p.context ? { context: String(p.context) } : {}),
            ...(Array.isArray(p.links) ? { links: linksOf(p.links) } : {}),
            ...(p.done ? { done: doneRuleOf(p.done) } : {}),
            ...(p.produces ? { produces: String(p.produces) } : {}),
            ...(p.size ? { size: taskSizeOf(p.size) } : {}),
            ...(Array.isArray(p.needs) ? { needs: p.needs.map(String) } : {}),
            ...(Array.isArray(p.follows) ? { follows: p.follows.map(String) } : {}),
            ...((TASK_KINDS as readonly unknown[]).includes(p.kind)
              ? { kind: p.kind as TaskKind }
              : {}),
            by: 'orchestrator',
            ...(p.thread ? { inThread: true } : {}),
          }),
        ),
      'task/done': async (p) => {
        await tade.markDone(String(p.task), {
          by: 'orchestrator',
          ...(p.summary ? { summary: String(p.summary) } : {}),
        })
        return `${String(p.task)} is marked finished. Where a gate checks its project's work, it counts once the gate has answered.`
      },
      // Documents tasks produced: `host-documents.ts`, where the boundary is.
      ...documentMethods(tade, async () => {
        const all = (await opts.documents?.()) ?? null
        return (
          all?.filter((one) => mayHearTask(whole.tade.config, id, one.task, whole.tade.owners)) ??
          null
        )
      }),
      // Questions as Inbox items: `host-inbox.ts`.
      ...inboxMethods(tade),
      'inbox/dismiss': async (p) => {
        if (!opts.dismissHanded) throw new Error('the Inbox needs the Tade window open')
        const reason = String(p.reason ?? '').trim()
        if (!reason) throw new Error('say why it needs nothing more from them, in a sentence')
        return opts.dismissHanded(String(p.task ?? ''), reason.slice(0, 600))
      },
      // Updating what Tade runs and reloading the window: `host-machine.ts`.
      ...machineMethods(() => opts.updates),
      ...inventoryMethods(() => opts.inventory),
      ...serverMethods(() => opts.servers),
      // The whole workbench's: whose a thread is was asked of the call, and an owner that was
      // given a channel cannot read the lines it was made by (`callAllowed`).
      ...threadMethods(whole.tade, () => opts.threads),
      ...jobMethods(() => opts.jobs),
      'queue/plan': async (p) => queueOf(opts).plan(planOf(p)),
      'queue/list': async () => queueOf(opts).describe(),
      // Work that arrived from outside, read and never acted on. Two methods
      // and deliberately not a third: there is no way from here to approve,
      // refuse or retry one. A grant is a setting, changed through
      // `config/change` on the person's own words naming it (`settingReach`),
      // so the text the orchestrator reads all day cannot put itself on an
      // allowlist.
      //
      // Neither answer carries the request's own words. `inboxFrom` and
      // `inboxProvenance` have nowhere to put a body, which is the
      // enforcement: `openIntakeRow` is the door that reads one and it is not
      // called here, and could not be — an orchestrator that had read a
      // stranger's instructions is one whose next turn might act on them.
      'intake/list': async (p) => {
        const rows = await inboxFrom({
          home: tade.home,
          events: await tade.log.read({}),
          ...(p.project ? { project: String(p.project) } : {}),
        })
        return JSON.stringify(p.waiting === true ? inboxWaiting(rows) : rows, null, 2)
      },
      'intake/show': async (p) => {
        const item = String(p.item ?? '')
        const row = await inboxItem({ home: tade.home, events: await tade.log.read({}), item })
        if (!row) throw new Error(`nothing called ${item} has been handed to this machine`)
        const would = await intakeWouldRun(
          { home: tade.home, config: tade.config, events: (filter) => tade.log.read(filter) },
          row,
          planReport(tade.planUsage(), Date.now()).signIns.map((one) =>
            one.cannotTell ? `${one.label}: cannot tell — ${one.cannotTell}` : one.label,
          ),
        )
        return [
          ...inboxProvenance(row).map((fact) => `${fact.label}: ${fact.value}`),
          `state: ${row.state} — ${row.because}`,
          '',
          ...wouldRunSays(would),
        ].join('\n')
      },
      'queue/change': async (p) => {
        return queueOf(opts).change({
          ...(p.task ? { task: String(p.task) } : {}),
          ...(p.schedule ? { schedule: String(p.schedule) } : {}),
          ...(p.project ? { project: String(p.project) } : {}),
          ...(p.name ? { name: String(p.name) } : {}),
          ...(Array.isArray(p.order) ? { order: p.order.map(String) } : {}),
          ...(Array.isArray(p.after) ? { after: waitsOf(p.after) } : {}),
          ...(p.replace === true ? { replace: true } : {}),
          ...(typeof p.prompt === 'string' ? { prompt: p.prompt } : {}),
          ...(typeof p.said === 'string' && p.said.trim() ? { said: p.said } : {}),
          ...(Array.isArray(p.touches) ? { touches: p.touches.map(String) } : {}),
          ...(p.dependents === undefined ? {} : { dependents: dependentsOf(p.dependents) }),
          ...(p.size === undefined ? {} : { size: taskSizeOf(p.size) }),
          change: String(p.change ?? ''),
        })
      },
      // Work on a clock, and what is decided about what one makes: `host-queue.ts`.
      ...scheduleMethods(() => queueOf(opts)),
      'config/settings': async (p) => configOf(opts).settings(p.find ? String(p.find) : ''),
      'config/change': async (p) =>
        configOf(opts).change({
          path: String(p.path ?? ''),
          value: String(p.value ?? ''),
          said: String(p.said ?? ''),
        }),
      'watch/list': async (p) => watchesOf(opts).list(p.find ? String(p.find) : ''),
      'watch/change': async (p) =>
        watchesOf(opts).change({
          watch: String(p.watch ?? ''),
          project: String(p.project ?? ''),
          on: p.on === true,
          said: String(p.said ?? ''),
        }),
      'project/open': async (p) =>
        configOf(opts).openProject({
          path: String(p.path ?? ''),
          ...(p.name ? { name: String(p.name) } : {}),
          create: p.create === true,
        }),
      'project/close': async (p) =>
        configOf(opts).closeProject({
          project: String(p.project ?? ''),
          said: String(p.said ?? ''),
        }),
      'project/rename': async (p) =>
        configOf(opts).renameProject({
          project: String(p.project ?? ''),
          name: String(p.name ?? ''),
          said: String(p.said ?? ''),
        }),
      'project/reorder': async (p) => {
        // The window first, then the argument, like every other method here:
        // with nothing holding the config there is nothing to reorder whatever
        // was passed, and answering about the argument instead sends whoever
        // asked off to fix a list that was never the problem.
        const config = configOf(opts)
        if (!Array.isArray(p.order))
          throw new Error('order is the projects, first to last: a list of their names')
        return config.reorderProjects({ order: p.order.map((name) => String(name)) })
      },
      'project/configure': async (p) =>
        configOf(opts).configureProject({
          project: String(p.project ?? ''),
          setting: String(p.setting ?? ''),
          value: String(p.value ?? ''),
          said: String(p.said ?? ''),
        }),
      'project/sync': async (p) =>
        configOf(opts).syncProject({
          project: String(p.project ?? ''),
          ...(typeof p.said === 'string' && p.said.trim() !== '' ? { said: p.said } : {}),
        }),
      // Where each sign-in stands against its plan. Read from what the
      // harnesses already hold, so it asks nobody anything; it changes nothing
      // and there is no method here that would, because which sign-in agents
      // run as is a person's.
      'plan/limits': async () => planReport(tade.planUsage(), Date.now()),
      // The tools process's own trouble (`report` in `tools-mcp.ts`): a crash
      // there is Tade's, so it is written where Tade's own trouble goes — the
      // journal, and from there its reporter — in that process's words.
      'trouble/report': async (p) => {
        const where = String(p.where ?? '').slice(0, 200)
        await tade.log.append({
          type: 'warning',
          task: null,
          detail: {
            message: `the orchestrator's tools: ${String(p.message ?? 'they broke').slice(0, 300)}${where ? ` (${where})` : ''}`,
          },
        })
        return { ok: true }
      },
      // **The gate itself**, asked by Tade's own tools extension before every
      // tool this session has — its own and the harness's alike. It answers a
      // decision and nothing else, which is why a remote turn may reach it:
      // the alternative is a gate that cannot be asked during the turn it is
      // for.
      'origin/allow': (p, arm) => {
        const tool = String(p.tool ?? '')
        const said = allowTool(tool, arm)
        if (said.ok) return { allow: true }
        opts.remote?.refused(arm, tool, said.said)
        return { allow: false, reason: said.said }
      },
      'status/read': async (_p, arm) => {
        // A remote turn is answered with that device's own projection, which
        // is the narrowing rather than a filter over a wider answer: nothing
        // is taken out of `tade status` here, because `tade status` is never
        // built for one.
        if (arm.how === 'remote') {
          if (!opts.remote) throw new Error('this Tade cannot answer a paired device')
          return opts.remote.seen(arm)
        }
        if (!opts.status) throw new Error('this Tade has no window to ask')
        return opts.status()
      },
      'extension/call': async (p) => {
        if (!opts.extensions) throw new Error('Tade has no extensions loaded')
        const input = (p.input ?? {}) as Record<string, unknown>
        const tool = String(p.tool)
        // Written down before it runs: an act with a who and a why — how an
        // override is read back out of the journal — and one that failed
        // still happened.
        await tade.log.append({
          type: 'tool_call',
          detail: { tool, input: clipped(input), caller: 'orchestrator' },
        })
        const began = Date.now()
        const run = opts.extensions
        // Work its tool starts is the thread's it was asked for in, as `task/create`'s is.
        const text = await asMaker({ orchestrator: true }, () =>
          run({ tool, input, callId: String(p.callId ?? '') }),
        )
        if (
          tool === 'jev_verdict' &&
          tade.config.workers.bump.jev_confirmed &&
          typeof input.finding === 'string'
        ) {
          // The typed ledger is the evidence, not the tool's prose, an agent's
          // testimony, or a judge probability. Do not wake on a stale verdict
          // if the tool said it wrote one but its ledger could not be written.
          const { findingNamed, keyParts, readReviews } = await import('@tade/extension-jev')
          const subject = TaskId.safeParse(keyParts(input.finding).unit)
          if (subject.success) {
            const finding = findingNamed(readReviews(tade.home), input.finding)
            const verdict = finding?.verdict
            if (finding && verdict?.cited && Date.parse(verdict.at) >= began) {
              await tade.log.append({
                type: 'jev_confirmed',
                task: subject.data,
                detail: { finding: finding.key, confirmed: verdict.was === 'confirmed' },
              })
            }
          }
        }
        return text
      },
      // The orchestrator's own act, written down as its own: `resumed` by
      // anybody else reads as the person having picked it up (`proposalsIn`),
      // and lifting a park on work from outside is refused it (`NotYours`).
      'task/park': (p) => tade.parkTask(String(p.task), p.parked === true, { by: 'orchestrator' }),
      // Where one task works, for the tools that act on it (`worktreeOf` in
      // `tools-extension.ts`), which used to run all of `tade status` to find
      // one folder: seconds, every project's git looked at. Null where its own
      // records cannot say, and the tool asks `tade status` then.
      'task/worktree': (p) => whereTaskWorks(tade, String(p.task)),
      'task/rename': (p) =>
        tade.renameAgent({
          task: String(p.task),
          worktree: String(p.worktree),
          title: String(p.title),
        }),
      // That agent alone: what new agents start on is a setting, changed with
      // `config/change` and held to `settingReach` there, never on the side.
      'worker/model': (p) => tade.setAgentModel(String(p.task), String(p.model)),
      'worker/bump': (p) => {
        if (p.action !== 'bump' && p.action !== 'undo') throw new Error('choose bump or undo')
        if (typeof p.reason !== 'string') throw new Error('say why the task should change size')
        return tade.bumpTask({ task: String(p.task), action: p.action, reason: p.reason })
      },
      'worker/thinking': (p) => tade.setAgentThinking(String(p.task), String(p.level)),
      // One agent, its conversation carried where its harness can: which
      // account new agents run as is a setting, changed with `config/change`.
      'worker/account': (p) =>
        tade.setAgentAccount({
          task: String(p.task),
          worktree: String(p.worktree),
          account: p.account && p.account !== OWN_SIGN_IN ? String(p.account) : null,
        }),
      'orchestrator/model': (p) => {
        if (!opts.orchestratorModel)
          throw new Error('this window cannot change the orchestrator model')
        return opts.orchestratorModel(String(p.model), String(p.said ?? ''))
      },
      'worker/start': async (p) => {
        // The model is settled before anything starts: one that cannot be
        // found is a question for the human, never a run on some other model.
        const prompt = String(p.prompt ?? '')
        // The task's own folder for a call that sent none.
        const given = typeof p.cwd === 'string' ? p.cwd : ''
        const cwd = given === '' ? await whereTaskWorks(tade, String(p.task)) : given
        if (cwd === null) throw new Error(`no such task here: ${String(p.task)}`)
        // Nothing to say to an agent never told anything is an agent that sits
        // idle and reads as started (2026-11-22): refused before anything starts.
        if (!prompt.trim()) {
          const task = String(p.task)
          // A journal that would not answer refuses the start with why.
          const heard = await tade.events({ types: ['run_started', 'turn_started'], task })
          if (!toldAnything(heard)) {
            throw new Error(
              `${task}'s agent has never been told anything, so nothing was started: pass prompt with what it should do first — "do what your context file says" is enough when its context has the brief`,
            )
          }
        }
        // Among what the task's own harness offers.
        const size = p.size === undefined ? undefined : taskSizeOf(p.size)
        if (size && p.model) throw new Error('Choose a size or name a model, not both.')
        const model = p.model
          ? await tade.resolveModelFor(String(p.task), String(p.model))
          : undefined
        // Files go with something to say about them. A start that says nothing
        // opens the agent, and must not set it working on a picture alone.
        const handed = prompt.trim() && opts.handOff ? await opts.handOff(String(p.task)) : null
        // Past `max_parallel` only on the person's own words, checked against
        // what they said and never taken from the tool (`theirLine`).
        const said = typeof p.said === 'string' ? p.said.trim() : ''
        const pastLimit = said !== '' && (await theirLine(tade, said, 'start')) !== ''
        // Asked before anything is spent, and only of the orchestrator's own
        // judgement: where the person's own words said to start it, they were
        // the one asked. Only ever a wait, and what could not be asked is said.
        const project = String(p.task).split('/')[0] ?? ''
        const held =
          prompt.trim() && !pastLimit && opts.hold
            ? await opts.hold({
                act: 'start',
                project,
                task: String(p.task),
                request: prompt,
                ...(await askedOf(tade, String(p.task), prompt)),
                ...(await contextOf(tade, String(p.task))),
              })
            : { wait: null, problems: [] }
        if (held.wait) throw new Error(`not started: ${held.wait}`)
        // A first brief carries what led to it: the person's last messages and the orchestrator's reply.
        const first = prompt.trim() !== '' && !(await startedBefore(tade, String(p.task)))
        const recent = first
          ? await recentTalk(whole.tade, id, String(p.task), prompt)
          : { lines: [], heldBack: 0 }
        if (size) {
          const task = String(p.task)
          if ((await tade.events({ types: [...AGENT_STARTS], task })).length > 0) {
            throw new Error(
              `${task} has already started: omit size to keep its conversation and model`,
            )
          }
          await setTaskStartSize(tade.home, task, size)
        }
        const lane = await tade.startAgent({
          ...(pastLimit ? { pastLimit } : {}),
          task: String(p.task) as never,
          cwd,
          prompt: withRecent(handed?.note ? `${prompt}\n\n${handed.note}` : prompt, recent),
          ...(model ? { model } : {}),
          ...(handed?.images.length ? { images: handed.images } : {}),
        })
        const unasked =
          held.problems.length > 0
            ? { unasked: `asked first and not answered: ${held.problems.join('; ')}` }
            : {}
        return { ...startedAs(lane), ...unasked, ...heldBackSays(recent) }
      },
      // "Start fresh": a new conversation on the same task and branch, the old one kept whole.
      'worker/fresh': async (p) => {
        const task = String(p.task)
        const given = typeof p.cwd === 'string' ? p.cwd : ''
        const cwd = given === '' ? await whereTaskWorks(tade, task) : given
        if (cwd === null) throw new Error(`no such task here: ${task}`)
        const stuck = tade.stuckOf(task)
        if (stuck.kind === 'capped')
          throw new Error(
            `${task} is stopped at a cap, not a conversation that will not resume: ${capSays(stuck.cap)} A fresh conversation would be stopped the same way.`,
          )
        const lane = await tade.startFresh({
          task,
          cwd,
          why:
            stuck.kind === 'unresumable' ? stuckSays(stuck) : 'the orchestrator started it fresh',
          by: 'orchestrator',
        })
        return startedAs(lane)
      },
      // Past the give-up cap only on the person's own words, checked against what they said.
      'worker/calls': async (p) => {
        const task = String(p.task)
        await theirLine(tade, String(p.said ?? ''), 'asking for more model calls')
        const raised = await tade.raiseCalls(task, 'orchestrator')
        return `${task} may make ${raised.calls} model calls in all${raised.running ? ', its running agent from its next call' : ', from its next start'}.`
      },
      'worker/list': () => tade.runs(),
      // The tool's name, the run and the request, and never the harness's own
      // summary of the command. The page is shown the same (`TaskIn.approval`),
      // for the same reason.
      'worker/pending': (p) => waiting(tade.pendingApprovals(p.task ? String(p.task) : undefined)),
      'worker/steer': async (p) => {
        const task = String(p.task)
        const message = String(p.message)
        // `now`: its turn stopped and the words read at once (`steerAgent`).
        const opts = p.now === true ? { now: true } : {}
        const waits = await tade.steerAgent(task, message, opts).catch(async (err: unknown) => {
          throw (await notStartedYet(tade, task)) ?? err
        })
        // Behind a long call it is read when the call ends: said, never a bare ok (`steer-waits.ts`).
        const queued = waits ? { queued: steerWaitsSaid(waits, waits.at) } : {}
        return { ok: true, ...queued, ...(await ranAsCommand(tade, task, message)) }
      },
      'worker/stop': async (p) => {
        await tade.stopAgent(String(p.task))
        return { ok: true }
      },
      'worker/remove': (p) => {
        if (!opts.removeAgents) throw new Error('removing agents needs the Tade window open')
        if (!Array.isArray(p.tasks)) throw new Error('worker/remove needs a list of tasks')
        return opts.removeAgents(p.tasks.map(String))
      },
      // Allowing a hard command takes the person's phrase: `host-approvals.ts`.
      ...approvalMethods(tade),
      // A file of its own projects, for one with no shell (`host-scope.ts`).
      'file/read': (p) => readForIt(whole.tade, id, p),
      // Notes: `host-notes.ts`, where the boundary is.
      ...noteMethods(tade),
      // The to-do list and the person's tick: `host-todos.ts`.
      ...todoMethods(tade),
      'events/read': (p) => tade.events(p as never),
      // Chats: agents in the lower pane with no task. Listed and opened here;
      // steered and stopped through `worker/steer` and `worker/stop` by the
      // task id this hands back, because that is what they are — agents — and
      // a second pair of verbs for the same act is a second thing to keep in
      // step.
      // The closed ones too, whose harness still keeps the conversation: what
      // `chat/reopen` can bring back, said with when each closed and what was
      // first said in it, which is how a person names one.
      'chat/list': async () => {
        const found = await chatSessions(tade)
        return {
          open: chatsFrom(tade.lanes()),
          closed: found.closed.map((one) => ({
            id: one.task,
            name: one.name,
            harness: one.harness,
            cwd: one.cwd,
            closed: one.closedAt === null ? null : new Date(one.closedAt).toISOString(),
            first: one.first,
          })),
          ...(found.problems.length > 0 ? { problems: found.problems } : {}),
        }
      },
      // A chat from before threads ran in a harness Tade no longer runs, so it
      // comes back as the window brings one back (`bringBackOldChat`): on its
      // conversation where that is still kept, and otherwise as a new one told
      // what survives of it — never refused for its harness being gone.
      'chat/reopen': async (p) => {
        const name = String(p.chat ?? '')
        const task = chatTaskNamed(name)
        if (!task)
          throw new Error(`${name} is not a chat: a chat is named by its number, like chats/5`)
        const back = await bringBackOldChat(tade, task)
        opts.onTerminal?.(back.chat.id)
        return { ...back.chat, resumed: back.resumed, said: back.said }
      },
      'chat/open': async (p) => {
        const opened = await openChat(tade, {
          ...(p.harness ? { harness: String(p.harness) } : {}),
          ...(p.cwd ? { cwd: String(p.cwd) } : {}),
          ...(p.prompt ? { prompt: String(p.prompt) } : {}),
        })
        opts.onTerminal?.(opened.id)
        return opened
      },
      'terminal/list': (p) => tade.terminals(p.project ? String(p.project) : undefined),
      'terminal/open': async (p) => {
        const opened = await tade.openTerminal({
          project: String(p.project),
          ...(p.name ? { name: String(p.name) } : {}),
          ...(p.cwd ? { cwd: String(p.cwd) } : {}),
        })
        opts.onTerminal?.(opened.id)
        return opened
      },
      'terminal/close': (p) => tade.closeTerminal(said(p), project(p)),
      'terminal/rename': (p) => tade.renameTerminal(said(p), String(p.name), project(p)),
      'terminal/run': async (p) => {
        const ran = await tade.runInTerminal(said(p), String(p.command), {
          submit: p.submit !== false,
          ...(project(p) ? { project: project(p) } : {}),
        })
        opts.onTerminal?.(ran.id)
        return ran
      },
      'terminal/read': (p) =>
        tade.readTerminal(said(p), Number(p.lines) > 0 ? Number(p.lines) : 200, project(p)),
      'terminal/search': (p) => tade.searchTerminal(said(p), String(p.text), project(p)),
      // What agents said and did, searched by the window on the thread it reads their records
      // on (`@tade/workbench`'s `said.ts`): any project's, never what a command printed.
      'said/search': async (p) => {
        if (!tade.said)
          throw new Error('Tade cannot read agents’ records here, so it cannot search them')
        const { words, limit } = saidAsked(p)
        const named = typeof p.project === 'string' ? p.project.trim() : ''
        if (named && !tade.config.projects[named]) {
          throw new Error(`there is no project called ${named}`)
        }
        const task = typeof p.task === 'string' && p.task.trim() ? p.task.trim() : null
        const answer = await tade.said({ words, project: named || null, task, limit })
        return saidText(answer, words)
      },
      'lane/write': async (p) => {
        await tade.write(String(p.lane) as LaneId, String(p.data))
        return { ok: true }
      },
    }

    await mkdir(dirname(opts.path), { recursive: true, mode: 0o700 })
    await rm(opts.path, { force: true })
    const server = createServer()
    const host = new ToolHost(opts.path, server, methods, { ...opts, tade: whole.tade })
    server.on('connection', (socket) => host.accept(socket))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(opts.path, () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    // Only this user, and only ever this user's own agents.
    await chmod(opts.path, 0o600)
    return host
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket)
    let buffer = Buffer.alloc(0)
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const split = buffer.indexOf('\r\n\r\n')
        if (split < 0) return
        const header = buffer.subarray(0, split).toString('utf8')
        const length = Number(/content-length:\s*(\d+)/i.exec(header)?.[1] ?? 0)
        const start = split + 4
        if (buffer.byteLength < start + length) return
        const body = buffer.subarray(start, start + length).toString('utf8')
        buffer = buffer.subarray(start + length)
        void this.dispatch(socket, body)
      }
    })
  }

  /**
   * How far this call reaches, asked at the call and never cached.
   *
   * A throw out of the window's own reader is answered with `LOCAL`? No: the
   * safe answer to *whose turn is this* is the narrowest one there is, so a
   * reader that threw is read as a narrowed arm, which reaches nothing. A window that
   * cannot say who is asking must not be read as saying the person is.
   */
  private armOf(): Arm {
    const remote = this.opts.remote
    if (!remote) return LOCAL
    try {
      return remote.arm()
    } catch {
      return { how: 'remote', device: '' }
    }
  }

  private async dispatch(socket: Socket, body: string): Promise<void> {
    let id: unknown = null
    try {
      const message = JSON.parse(body) as {
        id?: unknown
        method?: string
        params?: Record<string, unknown>
      }
      id = message.id ?? null
      const method = message.method ?? ''
      const handler = this.methods[method]
      if (!handler) throw new Error(`no such method: ${message.method}`)
      const params = message.params ?? {}
      // **The gate, and it is in front of every method rather than inside the
      // ones somebody remembered.** A connection to this socket is the only
      // way in, so a tool the harness's own gate let through, a tool call Tade
      // never registered, and a second process of the same agent are all
      // judged here by the same table.
      const arm = this.armOf()
      // A narrowed turn, and a turn of a user whose role on a team's server
      // holds something back (`roleRefuses`): judged by the same tables.
      if (arm.how === 'remote' || (arm.how === 'owner' && arm.role !== undefined)) {
        const allowed = allowMethod(method, arm)
        if (!allowed.ok) {
          if (arm.how === 'remote') this.opts.remote?.refused(arm, method, allowed.said)
          throw new Error(allowed.said)
        }
      }
      reply(socket, { jsonrpc: '2.0', id, result: await this.answer(handler, method, params, arm) })
    } catch (err) {
      // A tool that fails must say why in words the model can act on, not
      // drop the connection and leave it guessing.
      reply(socket, {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32000,
          message: failed(
            this.opts.tade,
            this.opts.orchestrator ?? TADE,
            err instanceof Error ? err.message : String(err),
          ),
        },
      })
    }
  }

  /**
   * One of this host's methods, called in-process under an arm: judged by the
   * same gate every call over the socket is, so it reaches exactly what this
   * machine's own orchestrator would under that arm.
   */
  async act(method: string, params: Record<string, unknown>, arm: Arm): Promise<unknown> {
    const handler = this.methods[method]
    if (!handler) throw new Error(`no such method: ${method}`)
    if (arm.how === 'remote' || (arm.how === 'owner' && arm.role !== undefined)) {
      const allowed = allowMethod(method, arm)
      if (!allowed.ok) {
        if (arm.how === 'remote') this.opts.remote?.refused(arm, method, allowed.said)
        throw new OutOfReach(allowed.said)
      }
    }
    return this.answer(handler, method, params, arm)
  }

  /** A call as this orchestrator may make it, and its answer as it may be told it. */
  private async answer(
    handler: Handler,
    method: string,
    params: Record<string, unknown>,
    arm: Arm,
  ) {
    const { tade, orchestrator = TADE } = this.opts
    const asked = callAllowed(tade, orchestrator, method, params)
    // What it writes to an agent, where projects are linked to accounts (`host-words.ts`).
    await wordsAllowed(scopedTade(tade, orchestrator), method, asked, tade, orchestrator)
    const acting = perCompany(tade.config) ? orchestrator : null
    const result = await asOrchestrator(acting, () => handler(asked, arm))
    return answered(tade, orchestrator, method, result ?? null, asked)
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
    await rm(this.path, { force: true })
  }
}

function reply(socket: Socket, message: unknown): void {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  socket.write(`Content-Length: ${body.byteLength}\r\n\r\n`)
  socket.write(body)
}

/** What changes the config, or why there is nothing to change it with. */
function configOf(opts: ToolHostOptions): NonNullable<ToolHostOptions['config']> {
  if (!opts.config)
    throw new Error(
      'changing how Tade is set up needs the Tade window open, which is what holds the config',
    )
  return opts.config
}

/** What the watches are, or why there is nothing to ask. */
function watchesOf(opts: ToolHostOptions): NonNullable<ToolHostOptions['watches']> {
  if (!opts.watches)
    throw new Error(
      'watches need the Tade window open: a watch is a schedule, and nothing runs one without it',
    )
  return opts.watches
}

/** The window's queue, or why there is none to use. */
function queueOf(opts: ToolHostOptions): NonNullable<ToolHostOptions['queue']> {
  if (!opts.queue) throw new Error('queued work needs the Tade window open, which starts it')
  return opts.queue
}

/** A plan as the orchestrator sent it, read carefully: anything malformed is said, not guessed. */
function planOf(p: Record<string, unknown>): Plan {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (!Array.isArray(p.agents)) throw new Error('a plan needs agents: a list of them')
  return {
    project: text(p.project),
    said: text(p.said),
    ...(p.effort ? { effort: text(p.effort) } : {}),
    ...(p.context ? { context: text(p.context) } : {}),
    ...(p.parked === true ? { parked: true } : {}),
    agents: p.agents.map((raw) => {
      const agent = (raw ?? {}) as Record<string, unknown>
      return {
        name: text(agent.name),
        ...(agent.project ? { project: text(agent.project) } : {}),
        said: text(agent.said),
        prompt: text(agent.prompt),
        ...(agent.done ? { done: doneRuleOf(agent.done) } : {}),
        ...(agent.produces ? { produces: text(agent.produces) } : {}),
        ...(agent.size ? { size: taskSizeOf(agent.size) } : {}),
        ...(Array.isArray(agent.needs) && agent.needs.length > 0
          ? { needs: agent.needs.map(text) }
          : {}),
        after: (Array.isArray(agent.after) ? agent.after : []).map((dep) => {
          const one = (dep ?? {}) as Record<string, unknown>
          const approved = one.approved === true ? { approved: true } : {}
          return { agent: text(one.agent), why: text(one.why), ...approved }
        }),
        ...(Array.isArray(agent.follows)
          ? { follows: agent.follows.map(text).filter(Boolean) }
          : {}),
        touches: (Array.isArray(agent.touches) ? agent.touches : []).map(text).filter(Boolean),
        ...(agent.at ? { at: text(agent.at) } : {}),
        ...(agent.model ? { model: text(agent.model) } : {}),
        ...(agent.thinking ? { thinking: text(agent.thinking) } : {}),
      }
    }),
  }
}

/**
 * Why a task cannot be steered, when the reason is that it is queued and its
 * agent has never run: what does reach it, instead of "no agent running".
 *
 * Told only that, the orchestrator removed queued work to plan it again with
 * the new words — a design task made three times on 2026-10-11 — when a note
 * scoped to the task was already in what its agent is told when it starts
 * (`agentPrompt`). Here and not in `steerAgent`, because the words name the
 * orchestrator's tools and the CLI steers through the workbench too.
 */
/**
 * Where a task works, out of its file and the line that made it — what the
 * window reads it from too (`whereItWorks`): the project's checkout for one
 * that shares it, as the config has it now, and otherwise the worktree it was
 * made in. Null where there is no task file, or the folder is not there any
 * more (a worktree moved by hand), since only `tade status` finds that one.
 */
async function whereTaskWorks(tade: Workbench, task: string): Promise<string | null> {
  const file = await readTaskFile(tade.home, task)
  if (!file) return null
  const configured = tade.config.projects[file.project]?.root
  const [made] = await tade.log.read({ task, types: ['task_created'] })
  const shared = file.workspace === 'checkout' || made?.detail.workspace === 'checkout'
  const recorded = typeof made?.detail.worktree === 'string' ? made.detail.worktree : null
  const where = shared && configured ? expandHome(configured) : recorded
  if (!where) return null
  const seen = await stat(where).catch((err: NodeJS.ErrnoException) => {
    // Gone is an answer — the tool asks `tade status` then — and a look that failed is not.
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  })
  return seen?.isDirectory() ? where : null
}

/**
 * What the task was made with, beside the instruction a start is about to give
 * (design §12.3): the request a plan is read against for what it adds. Nothing
 * where they are the same words, since then there is no plan to read, and
 * nothing where there is no task file to say (`readTaskFile` never throws).
 */
async function askedOf(tade: Workbench, task: string, prompt: string): Promise<{ asked?: string }> {
  const file = await readTaskFile(tade.home, task)
  const asked = file?.intent_spoken.trim() ?? ''
  return asked && asked !== prompt.trim() ? { asked } : {}
}

/**
 * The task's context file, for the hold to read beside the instruction that
 * points at it. None is nothing to hand over; one that is there and cannot be
 * read is a failed look, and refuses the start with why — its agent could not
 * read it either.
 */
async function contextOf(tade: Workbench, task: string): Promise<{ context?: string }> {
  const context = await readFile(taskContextPath(tade.home, task), 'utf8').catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return ''
      throw err
    },
  )
  return context.trim() ? { context } : {}
}

/**
 * Words steered that ran as one of the harness's own commands (`/compact`)
 * begin no turn and reach the agent as no words, so a bare ok would read as
 * "it was told": what happened is said instead. Anything else beginning with
 * "/" was said as words by the harness (`steeredWords`), and needs nothing.
 */
async function ranAsCommand(
  tade: Workbench,
  task: string,
  message: string,
): Promise<{ said?: string; unasked?: string }> {
  let known: Awaited<ReturnType<Workbench['agentHarness']>>
  try {
    known = await tade.agentHarness(task)
  } catch (err) {
    // Delivered already, so the ok stands, and what could not be asked is said beside it.
    if (!message.trimStart().startsWith('/')) return {}
    const why = err instanceof Error ? err.message : String(err)
    return { unasked: `whether it ran as one of its harness's own commands: ${why}` }
  }
  const name = commandIn(message, known.capabilities.commands)
  if (name === null) return {}
  return {
    said: `/${name} is one of ${known.harness}'s own commands, so it ran as that command and was not said to the agent: it begins no turn, and the agent read none of it as words. To tell it something, steer words that do not begin with /${name}.`,
  }
}

async function notStartedYet(tade: Workbench, task: string): Promise<Error | null> {
  const file = await readTaskFile(tade.home, task).catch(() => null)
  if (!file?.start) return null
  // A box on a server's node is its start there (`AGENT_STARTS`).
  const ran = await tade.events({ types: [...AGENT_STARTS], task, limit: 1 }).catch(() => null)
  // A journal that would not answer cannot say it never ran.
  if (ran === null || ran.length > 0) return null
  return new Error(
    `${task} has not started: tade_queue_change retell changes what it will be told; a note scoped to it (tade_remember about: ${task}) is in what it is told when it starts`,
  )
}

/** Links as a model sent them: only the ones with somewhere to go. */
function linksOf(value: unknown[]): { title: string; url: string }[] {
  return value.flatMap((one) => {
    const link = one as { title?: unknown; url?: unknown }
    return typeof link?.url === 'string' && link.url !== ''
      ? [{ title: typeof link.title === 'string' ? link.title : link.url, url: link.url }]
      : []
  })
}

/** What becomes of what waited on removed work, as a model sent it, or why that is not one. */
function dependentsOf(value: unknown): 'hold' | 'inherit' {
  if (value === 'hold' || value === 'inherit') return value
  throw new Error(
    `dependents is hold, which leaves what waited on it held, or inherit, which has it wait on what the removed work waited on — not ${JSON.stringify(value)}`,
  )
}

/**
 * Waits as a model sent them. A plain name, or `agent` where the tool says
 * `task`, is the plan's spelling of the same thing, so it is read rather than
 * refused; one naming nothing reaches the rule as nothing, and is refused there.
 */
function waitsOf(value: unknown[]): { task: string; why: string; approved?: boolean }[] {
  return value.map((one) => {
    if (typeof one === 'string') return { task: one, why: '' }
    const dep = (one ?? {}) as {
      task?: unknown
      agent?: unknown
      why?: unknown
      approved?: unknown
    }
    const task = typeof dep.task === 'string' ? dep.task : dep.agent
    return {
      task: typeof task === 'string' ? task : '',
      why: typeof dep.why === 'string' ? dep.why : '',
      ...(dep.approved === true ? { approved: true } : {}),
    }
  })
}
