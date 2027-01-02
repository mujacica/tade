import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Heart, Said } from '@tade/app/heart'
import { hereOf } from '@tade/app/wire/here'
import { peeker } from '@tade/app/wire/peek-said'
import { standingOf, startSizesOf } from '@tade/app/wire/standing-said'
import type { ThreadTalk } from '@tade/app/wire/thread-talk'
import { serverWhole } from '@tade/app/wire/web-plain-whole'
import {
  type Arm,
  BackgroundWork,
  type Config,
  extensionEnabled,
  extensionsRoot,
  loadConfig,
  TASK_SOURCES,
  type TaskId,
  type Unclosed,
} from '@tade/core'
import { expandHome, projectDir, taskDir } from '@tade/core/home'
import { confluenceExtension } from '@tade/extension-confluence'
import { intakeExtension } from '@tade/extension-intake'
import { notionExtension } from '@tade/extension-notion'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { makeOAuthStore, shownServers, wholeServers } from '@tade/mcp-broker'
import {
  brokerFor,
  extensionWorkbench,
  loadExtensions,
  workbenchExtensions,
  writtenTools,
} from '@tade/orchestrator'
import { PUSHED_KINDS } from '@tade/protocol/client'
import type { ConversationId } from '@tade/protocol/frames'
import type { LaneDoing } from '@tade/protocol/node'
import type { Server } from '@tade/server'
import { signInDoor } from '@tade/server/acting'
import type { Role } from '@tade/server/home'
import { mcpCallbackUrl } from '@tade/server/mcp-oauth'
import { routeFor } from '@tade/server/nodes'
import { journalFor } from '@tade/server/user-journal'
import { makeCollector } from '@tade/status'
import type { Reporter } from '@tade/telemetry'
import { NotOffered } from '@tade/web'
import { Workbench } from '@tade/workbench'
import type { BoxedAgents, BoxedDoing } from '@tade/workbench/boxed'
import { parse } from 'yaml'
import { agentsWork } from './agents-work.ts'
import { changeAsYou, parkAsYou } from './change-queued.ts'
import { type Orchestrating, orchestrating } from './orchestrating.ts'
import { closeAll } from './quitting.ts'
import { environmentExtension, environmentSetupStart } from './server-environment.ts'
import { sayFailedTurn } from './server-failed-turn.ts'
import { asTheApp, rightsAt } from './server-github.ts'
import { glanceOf } from './server-glance.ts'
import { heldIntake } from './server-intake.ts'
import { serverKnowledge } from './server-knowledge.ts'
import { reviewOfTask } from './server-reviews.ts'
import { saidOnServer } from './server-said.ts'
import { toolsSaidOn } from './server-tools-said.ts'

// Your Tade, on a server (design §4): today's whole Tade with no screen — the
// heart (`@tade/app/heart`) over a workbench, the orchestrator and its tools —
// held by a Tade Server for one of its users, over the server's own home and
// its one journal (`journalFor`, `Workbench`'s `held`).
//
// So everything a person plans with today is there, unchanged, because it is
// the same code: multi-agent plans with waits and reasons, efforts, work parked
// until they say go, starting, pausing and retelling queued work, schedules and
// watches, documents with their approval gates, the queue and the efforts —
// reached from local Tade, the desk or a phone over `tade/1` (design §8.4).
//
// **One conversation, every surface** (§4.1, §8.5). What a person says to
// `orchestrator:<user>` over `tade/1` is written down once, as theirs, by the
// server's conversation (`Conversations.say`), and handed to the heart's
// orchestrator as a paired phone's words are — a turn of the owner's
// (`askRemote`), never `say`, which needs a voice and would write the line a
// second time; what Tade says back is that conversation's reply, on the
// surface the person last spoke from. The device is checked against the
// server's own list at every tool call (`Away.linkedElsewhere`).
//
// **Its agents run in boxes on the server's nodes** (§6.2, §7), never on the
// server's machine: every start the queue, a plan or a person makes is handed
// to `server.nodes` (`held.agents`, `@tade/workbench`'s `boxed.ts`), which
// makes the box, launches the harness in it and journals `box_started`; their
// lanes open over `tade/1` from the node holding them. With no node linked a
// start is refused in words, and the queue holds the work with them.
//
// **Its boxed agents are full agents** (§6.2): each told Tade's agent prompt
// and lent its tools, working in a checkout of its task's repository, steered
// and answered through its node, brought back to its box's conversation, and
// read as its node tells it (`Nodes.doings`) — which the extensions' watches
// read too (`agents()`) — until its node says it ended, which ends its run and
// frees the queue's room. The tools it calls run here (`Nodes.answerCalls`),
// where the extensions and their keys are, so no key is ever in a box, and a
// call it gives up stops here too. Its skills, native extensions and MCP
// configs are carried in, read-only and without a key, and what it commits is
// brought back to the project's repository after every turn it ends
// (`Workbench.bringBack`). What a
// person says into an agent's conversation (`agent:<task>`) is a steer of
// that agent, host or boxed alike; one that cannot reach it is said back there.
//
// **Its turns are said, and stopped from a device** (`server.turns`): a line on
// the person's conversation as its orchestrator's turn begins and ends, and a
// device's `interrupt` for the turn a line began stopped as Escape stops one.
//
// **Verbs never reach it** (§4.5): a device's act is the heart's own acting
// half (`Away.serverActing`), handed to the server's acts (`holdActs`).
//
// **It has no shell** (§4.2): its harness runs with none of its own tools —
// no shell, no files — and only Tade's (`ownTools: false`), so it reads code
// only by starting an agent. A harness that cannot is refused at the start, in
// the harness's own words, and the conversation says so.
//
// **One per user** (§4.2, §7.1). Personal mode is one user, the owner, and
// one Tade. A team's server opens this once for every user using it
// (`server-tades.ts`): each with its own conversation, its own queue and
// schedules, its tasks filed as theirs (`TaskFile.for`, `Workbench.scope`), its
// look reading only those, and — but for the owner's — reading only the
// journal's lines that are theirs. What is the server's and not a person's —
// its doorbells, its reviews off the forge, its projects' repositories, its
// burst budget — is the owner's Tade's alone. **Its turns are armed with its
// user's role** (`Arm` `role`, read off `people.yaml` at each turn, never from
// the words): a member's Tade may not change what is everybody's, and a
// viewer's only reads.

/** What is said of a part of the window a server's Tade does not have. */
const WITHOUT = 'is not done by a Tade Server, which has no screen of its own: ask from the desk'

export interface ServerTade {
  readonly user: string
  readonly heart: Heart
  readonly client: Workbench
  readonly tools: Orchestrating
  /** Let go of everything it holds; its agents carry on, as closing a window leaves them. */
  close(): Promise<Unclosed[]>
}

export interface ServerTadeOptions {
  server: Server
  /** Whose Tade it is: the owner, in personal mode. */
  user?: string
  /** Load none of the extensions somebody wrote. */
  safe?: boolean
  /** Where its own trouble is said beside the journal: the server's log. */
  trouble?: (message: string) => void
  /**
   * Where its own trouble goes — the server's reporter (`reporterIn`), so its
   * agents' turns are timed as the window times them. None unless said.
   */
  report?: Reporter
  /** Overrides of the workbench's harness adapters, for a test. */
  harnesses?: Parameters<typeof Workbench.open>[0]['harnesses']
  /** Where its agents run, for a test that scripts the boxes; the server's nodes otherwise. */
  agents?: BoxedAgents
}

/**
 * A boxed agent as its node told it, what it left running read as such before
 * anything believes it: background work of a kind this Tade does not know is
 * none it can say, never nothing running. What an older node says is up in its
 * lane (`inLane`) is not read: nothing puts anything up to be answered so.
 */
export function boxedDoing(now: LaneDoing): BoxedDoing {
  const away = now.background ? BackgroundWork.array().safeParse(now.background) : null
  return {
    task: now.task,
    startedAt: now.startedAt,
    turn: now.turn,
    did: now.did,
    ends: now.ends,
    ...(away?.success ? { background: away.data } : {}),
  }
}

/** The task an agent's lane is, as every surface names one (`<task>/agent`); null for any other lane. */
const taskOfLane = (lane: string): string | null =>
  lane.endsWith('/agent') ? lane.slice(0, -'/agent'.length) : null

/** The surface a conversation's reply goes to: where the person last said something. */
/** How long a device's words in a thread are waited for to be written down: as a laptop's Away waits. */
const THREAD_SAID_MS = 5_000

/**
 * A device's words in one of its person's threads, said through their Tade's
 * Threads place as a laptop's Away says them (`ThreadTalk.typed`): answered
 * with the `said` line's seq once it is written — the orchestrator's answer
 * comes on the thread's stream after — or why not, in words.
 */
export function saidInThread(
  server: { journal: Pick<Server['journal'], 'subscribe' | 'read'> },
  heart: { threadTalk: Pick<ThreadTalk, 'typed'> },
  said: { thread: string; text: string; key: string; device: string; to?: readonly string[] },
): Promise<{ seq: number; again: boolean } | string> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe()
      resolve('said, though nothing here wrote it down')
    }, THREAD_SAID_MS)
    const unsubscribe = server.journal.subscribe(
      (event) => {
        if (event.detail.thread !== said.thread || event.detail.key !== said.key) return
        clearTimeout(timer)
        unsubscribe()
        resolve({ seq: event.seq, again: false })
      },
      { types: ['said'] },
    )
    heart.threadTalk
      .typed(
        said.thread,
        said.text,
        { device: said.device, key: said.key },
        undefined,
        undefined,
        said.to,
      )
      // The same key again writes no new line (`ThreadWords.say`): the one it wrote first is the
      // answer, so a phone that asks twice is told it was said rather than that nothing wrote it.
      .then(() => server.journal.read({ types: ['said'] }))
      .then((lines) => {
        const first = lines.find(
          (event) => event.detail.thread === said.thread && event.detail.key === said.key,
        )
        if (first === undefined) return
        clearTimeout(timer)
        unsubscribe()
        resolve({ seq: first.seq, again: true })
      })
      .catch((err: unknown) => {
        clearTimeout(timer)
        unsubscribe()
        resolve((err instanceof Error ? err.message : String(err)).slice(0, 300))
      })
  })
}

function surfaceOf(detail: Record<string, unknown>): string {
  return typeof detail.surface === 'string' ? detail.surface : 'server'
}

export async function openServerTade(opts: ServerTadeOptions): Promise<ServerTade> {
  const { server } = opts
  const user = opts.user ?? server.owner
  const home = server.home
  const configPath = join(home, 'config.yaml')
  const loaded = await loadConfig(configPath)
  const trouble = opts.trouble ?? ((message: string) => process.stderr.write(`${message}\n`))
  if (!loaded.ok)
    trouble(`${configPath} is invalid, so your Tade on the server runs on the defaults`)
  const config: Config = loaded.ok
    ? loaded.config
    : (await import('@tade/core')).ConfigSchema.parse({})
  const safe = opts.safe === true
  // A server whose only sign-in is a browser flow is reached through the
  // server's own door (`mcp-oauth.ts`): the grant kept per user under
  // `users/<id>/`, by the `file` store, and the callback route on the server's
  // origin. The origin is read when the reach is asked for, not here, because
  // the server may not be listening yet — where it never is, the server
  // honestly says it has no sign-in door.
  const mcp = brokerFor({
    config,
    home,
    safe,
    onWarning: trouble,
    oauth: {
      store: 'file',
      user,
      callbackUrl: (declared) => {
        const origin = server.linked?.originNow
        return origin ? mcpCallbackUrl(origin, declared.name) : ''
      },
      // A call that found this person's sign-in missing: a private Connect button where they
      // asked, and their turn told to go on once they have signed in (`link-mcp.ts`).
      onSignIn: (name) => {
        // Its catalogue title where it has one (`Linear`), its name otherwise.
        const title = mcp.servers.find((one) => one.declaration.name === name)?.title ?? name
        void server
          .needsToolSignIn(user, name, title)
          .catch((cause: unknown) =>
            trouble(
              `a Connect ${title} button could not be shown: ${cause instanceof Error ? cause.message : String(cause)}`,
            ),
          )
      },
    },
  })
  // Intake is a server's alone (design §16): its GitHub and Linear doors, and
  // the `/tade` command answered as the App, run here and in no local Tade.
  // So are knowledge and answers (§5), over the server's own index and notes,
  // and Notion (§5.5): its documents go into the server's knowledge layer, and
  // its door is the server's.
  const knowledge = serverKnowledge({ server, user, config })
  const extensions = await loadExtensions({
    config,
    home,
    safe,
    configPath,
    mcp,
    also: [
      intakeExtension,
      knowledge.extension,
      notionExtension,
      confluenceExtension,
      // Proposing a project's environment, which the server builds once a person applies it.
      environmentExtension({
        propose: (project, text, meta) => server.environments.propose(project, text, meta),
      }),
    ],
  })
  let forExtensions: ExtensionWorkbench | null = null
  // The owner's agents are filed as nobody's in particular; anybody else's are theirs.
  const person = user === server.owner ? null : user
  // What a box may tunnel to beside its route's own, as the config says now:
  // a list somebody changed reaches the next box started, and a box come back
  // to — its agent working on after the server restarted — as well.
  // Its projects as the config said when it was last read: at the start, and again at every box start.
  let projectsNow = config.projects
  // Whether a hosted node may take a box, and its month's budget: the owner's, as last read.
  let burstNow = config.boxes.burst
  // The CPU and memory each new agent box gets, read by the same look as its tunnels.
  let boxLimitsNow = config.boxes.limits
  const allowNow = async (): Promise<readonly string[]> => {
    const now = await loadConfig(configPath)
    if (now.ok) {
      projectsNow = now.config.projects
      burstNow = now.config.boxes.burst
      boxLimitsNow = now.config.boxes.limits
    }
    return (now.ok ? now.config : config).boxes.allow
  }
  // The owner's config says whether boxes may burst to a hosted node; read at each placing.
  const stopBurst =
    user === server.owner
      ? server.nodes.burstFrom(() => ({ allowed: burstNow.allowed, monthUsd: burstNow.month_usd }))
      : () => {}
  // A person's day, the month and optionally one turn (`boxes.budgets`):
  // the owner's config read again at every node's report, so a change reaches
  // every node's proxy within one; the last that read, where the file does not now.
  let budgetsNow = config.boxes.budgets
  const stopBudgets =
    user === server.owner
      ? server.nodes.limitsFrom(async () => {
          const now = await loadConfig(configPath)
          if (now.ok) budgetsNow = now.config.boxes.budgets
          return {
            personDayUsd: budgetsNow.person_day_usd,
            orgMonthUsd: budgetsNow.month_usd,
            turnUsd: budgetsNow.turn_usd,
          }
        })
      : () => {}
  // A start the gate refused for want of a sign-in (`start-gate.ts`), kept until that sign-in is
  // done and the server asks this Tade to start it again (`holdStarts`), when the gate is asked
  // anew. In memory: after a restart the next try is refused again, and a fresh button sent.
  const refusedStarts = new Map<string, Parameters<BoxedAgents['start']>[0]>()
  const client = await Workbench.open({
    home,
    held: {
      // The owner reads the whole journal; anybody else the lines that are theirs.
      journal: journalFor(server, user, user === server.owner),
      // Its schedules and watches are this user's alone, and what they make is
      // parked for this user's orchestrator (design §3): the owner's Tade also
      // runs those that name nobody, as every one carried over from a laptop does.
      user: { user, owner: user === server.owner },
      // Where the turn in progress was heard (`surface`, below): `slack:T…/C…/…` is Slack.
      via: () => TASK_SOURCES.find((one) => surface.startsWith(`${one}:`)) ?? null,
      agents: opts.agents ?? {
        start: async (agent) => {
          // May this user start it, from where it was begun, and — a change in
          // a team — write where it works? Asked by the server, at the start,
          // never by a model; the forge only where it must be (`start-gate.ts`).
          const refused = await server.startRefused(user, agent.task, async () =>
            agent.repo ? rightsAt(agent.repo, { config, env: process.env }) : null,
          )
          if (refused !== null) {
            refusedStarts.set(agent.task, agent)
            throw new Error(refused)
          }
          refusedStarts.delete(agent.task)
          // By the GitHub App's bot, with the person who asked as co-author,
          // where it pushes (§8.3): as people.yaml keeps them now.
          const asker = server.users.users.find((one) => one.id === user)
          const made = agent.repo
            ? await asTheApp(agent.repo, agent.task, {
                config,
                env: process.env,
                asker: {
                  ...(asker?.name ? { name: asker.name } : {}),
                  ...(asker?.email ? { email: asker.email } : {}),
                  owner: user === server.owner,
                },
                origin: server.linked?.originNow ?? null,
              })
            : null
          if (made?.warning) trouble(made.warning)
          const allow = await allowNow()
          const limits = {
            cpus: boxLimitsNow.cpus,
            memoryBytes: Math.round(boxLimitsNow.memory * 1024 ** 3),
          }
          // Its project's environment where one passed its tests at the commit it
          // starts from (design §14.2); a box made plain otherwise, which is said.
          const project = agent.task.split('/')[0] ?? ''
          const environment = made
            ? await server.environments.readyFor(project, made.repo.base).catch((cause: Error) => {
                trouble(
                  `${agent.task} starts plain: its environment could not be looked up (${cause.message})`,
                )
                return null
              })
            : null
          return server.nodes.start({
            task: agent.task,
            person,
            harness: agent.harness,
            route: routeFor(agent.provider),
            prompt: agent.prompt,
            ...(agent.model ? { model: agent.model } : {}),
            ...(agent.fallback ? { fallback: agent.fallback } : {}),
            ...(agent.told ? { told: agent.told } : {}),
            ...(made ? { repo: made.repo } : {}),
            ...(allow.length ? { allow } : {}),
            limits,
            ...(agent.budgetUsd !== undefined ? { budgetUsd: agent.budgetUsd } : {}),
            ...(agent.capMinutes !== undefined ? { capMinutes: agent.capMinutes } : {}),
            ...(agent.calls !== undefined ? { calls: agent.calls } : {}),
            ...(environment ? { environment } : {}),
            ...(agent.needs?.length ? { needs: agent.needs } : {}),
          })
        },
        stop: (task) => server.nodes.stop(task, person),
        // Asked by the queue on every look, so the handed-over queue a switch
        // brings waits for a node rather than throwing at the first (TADE-16).
        nowhere: () => server.nodes.nowhere(),
        // Work that needs a label waits with the router's sentence while no node carries it.
        unmet: (needs) => {
          const why = server.nodes.unmet(needs)
          if (why === null) return null
          // Their own laptops count as places too: one that carries the
          // labels is named, since work there is that Tade's to start.
          const there = server.laptopsWith(user, needs)
          return there.length > 0
            ? `${why}; ${there.join(', ')} ${there.length === 1 ? 'is' : 'are'} labelled ${needs.join(', ')}: start it there`
            : why
        },
        holds: (task) => server.nodes.holds(task),
        reopen: async (agent) =>
          server.nodes.reopen({
            task: agent.task,
            person,
            allow: await allowNow(),
            ...(agent.model ? { model: agent.model } : {}),
            ...(agent.fallback ? { fallback: agent.fallback } : {}),
            ...(agent.told ? { told: agent.told } : {}),
          }),
        steer: (task, message, opts) => server.nodes.steer(task, message, opts),
        hurry: (task) => server.nodes.hurry(task),
        pause: (task) => server.nodes.pause(task),
        budget: (task, budgetUsd) => server.nodes.budget(task, budgetUsd),
        calls: (task, calls) => server.nodes.calls(task, calls),
        doingOf: (task) => {
          const now = server.nodes.doingOf(task)
          return now ? boxedDoing(now) : null
        },
        doings: () => server.nodes.doings().map(boxedDoing),
        onEnded: (listener) =>
          server.nodes.onTold((lane, now) => {
            const task = taskOfLane(lane)
            if (now === null && task) listener(task)
          }),
        // A turn that ended since its node last told, or the agent gone: its work may have moved.
        onSettled: (listener) => {
          const lastEnd = new Map<string, number>()
          return server.nodes.onTold((lane, now) => {
            const task = taskOfLane(lane)
            if (!task) return
            const end = now?.ends.at(-1)?.at
            if (now === null) lastEnd.delete(lane)
            else if (end === undefined || lastEnd.get(lane) === end) return
            else lastEnd.set(lane, end)
            listener(task)
          })
        },
        workdirOf: (task) => server.nodes.workdirOf(task),
        // Its own work and older history, read where its record is: on its node.
        work: (task, ask) => server.nodes.work(task, ask),
        // From a node on another machine, whose checkout is not on this disk: over the link.
        carryBack: (task, branch, have, file) => server.nodes.carryBack(task, branch, have, file),
        // A project's own checks, run in the box its agent works in (`tade/1`'s `run`),
        // and stopped there when the run is (`run-stop`).
        // What its agents show people: a port of the box as a preview, and
        // what a test recorded there kept with the task (design §14.3 #9, §14.2).
        preview: (task, port, label) =>
          server.previews.offer({ task, port, ...(label ? { label } : {}), for: person }),
        unpreview: async (task, port) => {
          const one = (await server.previews.of(task)).find((open) => open.port === port)
          return one ? server.previews.close(one.id, 'its agent took it down', task) : false
        },
        keep: async (task, paths, label) => {
          const kept = await server.recordings.keep({
            task,
            paths,
            ...(label ? { label } : {}),
            for: person,
          })
          return {
            files: kept.files.map((file) => file.name),
            at: server.recordingOnDesk(task, kept.id),
          }
        },
        run: (task, line) =>
          server.nodes.run(
            task,
            {
              line: line.line,
              ms: line.ms,
              ...(line.cwd ? { cwd: line.cwd } : {}),
              ...(line.env ? { env: { ...line.env } } : {}),
            },
            line.signal,
          ),
      },
    },
    extensions: workbenchExtensions(extensions, home, () => forExtensions),
    ...(opts.report ? { report: opts.report } : {}),
    ...(opts.harnesses ? { harnesses: opts.harnesses } : {}),
  })
  forExtensions = extensionWorkbench(client)
  // Once its sign-in is done, a refused start is made again through the workbench, as it was
  // asked — its opening instruction, its model — and the gate is asked anew on the way.
  const unstarted = server.holdStarts(user, async (task) => {
    const agent = refusedStarts.get(task)
    if (!agent) throw new Error(`${task} was not waiting to start here: ask for it again`)
    const [made] = await client.log.read({ task, types: ['task_created'] })
    const cwd = typeof made?.detail.worktree === 'string' ? made.detail.worktree : home
    await client.startAgent({
      task: task as TaskId,
      cwd,
      prompt: agent.prompt,
      ...(agent.model ? { model: { id: agent.model } } : {}),
    })
  })
  const looking = makeCollector('child')
  const work = agentsWork()
  const conversation = `orchestrator:${user}` as ConversationId
  let surface = 'server'
  const closings: { name: string; close: () => Promise<unknown> }[] = []
  closings.push({ name: 'the reading of agents’ records', close: async () => work.close() })
  closings.push({ name: 'its starts after a sign-in', close: async () => unstarted() })
  // Its turn told to go on once a tool server's sign-in it waited on is done: told to its
  // orchestrator once the heart holds one, and said as not running until then.
  let heartTell = async (_text: string): Promise<void> => {
    throw new Error('its orchestrator is not running yet')
  }
  const untold = server.holdToolSignIns(user, (text) => heartTell(text))
  closings.push({ name: 'its tool server sign-ins', close: async () => untold() })
  const closeEverything = () =>
    closeAll({
      together: [
        ...closings,
        { name: 'the MCP servers', close: () => mcp.close() },
        { name: 'the status child', close: () => looking.close() },
        { name: 'the knowledge index', close: async () => knowledge.close() },
      ],
      last: { name: 'the workbench', close: () => client.close() },
      meanwhile: [],
    })
  try {
    const tools = await orchestrating({
      client,
      home,
      configPath,
      config,
      safe,
      looking,
      extensions,
      forExtensions: () => forExtensions,
      without: WITHOUT,
      ownTools: false,
      intake: true,
      // Its "you" profile is this user's alone, counted from their own words.
      person: { user, owner: user === server.owner },
      // Its way to a model, lent at every start by this machine's node: what
      // the owner kept in Setup › Models (`Lending`), or for anybody else
      // their own key or seat first. Where there is none, its
      // harness's own sign-in, and why there was none is in the checklist.
      env: async (now) => {
        const lent = await server.lending.lend(now.orchestrator.harness, person)
        return typeof lent === 'string' ? undefined : { ...process.env, ...lent.env }
      },
    })
    closings.push(...tools.closes())
    // Started with nothing lent — its node not linked yet, which is every boot,
    // or no key kept yet — it starts again once something can be: tried when
    // a node joins and when a turn fails for want of a sign-in, never while
    // it runs on something already.
    let lendingAgain: Promise<boolean> | null = null
    const lendAgain = (): Promise<boolean> => {
      if (server.lending.lentTo(person)) return Promise.resolve(false)
      lendingAgain ??= (async () => {
        const now = await loadConfig(configPath)
        const harness = (now.ok ? now.config : config).orchestrator.harness
        if (typeof (await server.lending.lend(harness, person)) === 'string') return false
        await tools.restart()
        return true
      })().finally(() => {
        lendingAgain = null
      })
      return lendingAgain
    }
    const unjoined = server.nodes.onJoined(() => {
      void lendAgain().catch((cause: unknown) =>
        trouble(
          `your orchestrator could not be started again on what its node lends: ${cause instanceof Error ? cause.message : String(cause)}`,
        ),
      )
    })
    closings.unshift({ name: 'its node joining', close: async () => unjoined() })
    // Whether a box's task is still this person's, for the boxes no task
    // claims (`Nodes.sweep`): a project they do not have is not theirs to say.
    const unclaimed = server.nodes.claim((task) => {
      const [project] = task.split('/')
      if (!project || !existsSync(projectDir(home, project))) return null
      return existsSync(taskDir(home, task))
    }, person)
    closings.unshift({ name: 'its claim on boxes', close: async () => unclaimed() })
    closings.unshift({ name: 'its word on bursting', close: async () => stopBurst() })
    closings.unshift({ name: 'its word on budgets', close: async () => stopBudgets() })
    // What the orchestrator answers, and what Tade itself notices or could
    // not do, said back into the conversation the person spoke in — each as
    // whose it is, as local Tade's line draws them: the orchestrator's reply is
    // its own, a notice or a problem is the server's.
    // The tools it reached for, said on the conversation as each settles, each once
    // (`server-tools-said.ts`).
    const toolLines = toolsSaidOn(server, user, home, trouble)
    const toolsSaid = () => toolLines.say(heldHeart?.state.transcript.entries ?? [])
    let heldHeart: Heart | null = null
    const said = (line: Said) => {
      toolsSaid()
      if (line.kind === 'tool' || line.kind === 'you') return
      if (line.kind === 'said' && line.by !== 'orchestrator') return
      const author = line.kind === 'said' ? `orchestrator:${user}` : 'system'
      // A turn that ended in an error is said where they asked as a sentence, and the owner
      // is told the raw reason (`server-failed-turn.ts`).
      if (
        line.kind === 'problem' &&
        sayFailedTurn(server, { user, person, conversation, surface }, line.text, trouble)
      )
        return
      // Claude Code's "Not logged in · Please run /login" is said as what to
      // do about it, by the server; and its node asked again, since a key kept
      // since is something to run on.
      const plain = server.lending.plainly(line.text, person)
      if (plain !== line.text) {
        void lendAgain()
          .then((again) =>
            again
              ? server.conversations.reply(
                  conversation,
                  `Your orchestrator now runs on ${server.lending.runsOn(person) ?? 'what Setup › Models keeps'}: say that again.`,
                  { author: 'system', for: user, surface },
                )
              : undefined,
          )
          .catch((cause: unknown) =>
            trouble(
              `your orchestrator could not be started again on what its node lends: ${cause instanceof Error ? cause.message : String(cause)}`,
            ),
          )
      }
      void server.conversations
        .reply(conversation, plain, {
          author: plain === line.text ? author : 'system',
          for: user,
          surface,
        })
        .catch((cause: unknown) =>
          trouble(
            `your orchestrator's reply was not written down: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        )
    }
    const { Heart } = await import('@tade/app/heart')
    // The Desk's plain screens this Tade answers itself, with no screen: its
    // Tool servers page, read off the config as the heart holds it now and
    // the sign-in state kept for this user, and a Connect press begun through
    // the server's own door (`mcp-oauth.ts`) — the one the desk's Setup row
    // presses — which answers the address the person's browser is sent to,
    // the callback coming back to the server. The owner also has its switch,
    // written through the heart's one path; anybody else sees it disabled with
    // why, and a crafted press is refused here rather than trusted to the page.
    const signIn = signInDoor(home, () => server.linked?.originNow ?? null)
    const OWNER_SWITCH = 'Only the server’s owner can turn tool servers on or off.'
    async function flip(name: string, on: boolean, by: string): Promise<string> {
      if (user !== server.owner) throw new NotOffered(OWNER_SWITCH)
      const path = `mcp.servers.${name}.enabled`
      const was = client.config.mcp.servers[name]?.enabled === true
      await heart.settings.writeKey(path, on, String(was), { by })
      return on
        ? `${name} is on — it connects the next time Tade starts, and its tools are offered to every agent and the orchestrator`
        : `${name} is off — its session ends and its tools stop being offered`
    }
    const heart = await Heart.alone(
      {
        client,
        config,
        configExists: loaded.ok ? loaded.exists : false,
        home,
        configPath,
        mcpRemoval: { file: { store: makeOAuthStore('file', { home }), user } },
        cwd: home,
        // What agents said, out of the server's one index, inside what this person may see.
        said: saidOnServer(server, user),
        // And agents' own records read, for the pages that follow one.
        work,
        status: looking,
        extensions,
        extensionWorkbench: forExtensions,
        // A server turned off through the heart's write ends its session at once.
        endServers: (servers) => mcp.useServers(servers),
        restartThinker: () => tools.restart(),
        freshThinker: () => tools.fresh(),
        freshLook: () => tools.freshLook(),
        toldNow: () => tools.toldNow(),
        plain: {
          tools: {
            switches: ['server'],
            get switchOff() {
              return user === server.owner ? '' : OWNER_SWITCH
            },
            shown: async () => {
              // The config as the heart holds it now (`Settings.use` keeps
              // `client.config` current), as the window's own page reads it.
              const now = client.config
              const rows = await signIn.rows(user)
              const signIns = Object.fromEntries(
                rows.map((one) => [one.name, one.signedIn === true]),
              )
              return {
                extensions: extensions.list(),
                servers: shownServers(brokerFor({ config: now, home, safe }).servers, {
                  home,
                  servers: now.mcp.servers,
                  signIns,
                }),
                written: writtenTools(extensionsRoot(home, now.orchestrator.extensions)).map(
                  (tool) => ({
                    ...tool,
                    on: extensionEnabled(now.extensions[tool.name], 'yours'),
                  }),
                ),
              }
            },
            whole: async (kind, name) => {
              if (kind !== 'server') return null
              const read = await loadConfig(configPath)
              if (!read.ok) return null
              const found = wholeServers(brokerFor({ config: read.config, home, safe }).servers, {
                home,
              }).find((one) => one.name === name)
              return found === undefined ? null : serverWhole(found)
            },
            turnOff: async (kind, name, by) => {
              if (kind !== 'server')
                throw new NotOffered('only a tool server can be turned off from this page')
              return flip(name, false, by)
            },
            turnOn: async (kind, name, by) => {
              if (kind !== 'server')
                throw new NotOffered('only a tool server can be turned on from this page')
              return flip(name, true, by)
            },
            connect: async (name) => {
              const one = (await signIn.rows(user)).find((each) => each.name === name)
              const url = await signIn.begin(user, name)
              return `Open ${url} in a browser to finish signing in to ${one?.title ?? name}`
            },
          },
        },
      },
      said,
    )
    closings.unshift({ name: 'the heart', close: () => heart.stop() })
    heldHeart = heart
    // What was there as it started was the record's: never said again.
    toolLines.already(heart.state.transcript.entries)
    heartTell = (text) => heart.orchestrator.tell(text)
    // Words that come while the orchestrator is still starting wait for it, in
    // order, rather than being answered "still starting": on a server nobody is
    // at a keyboard to say them again.
    let up: () => void = () => {}
    const ready = new Promise<void>((resolve) => {
      up = resolve
    })
    const attach = heart.attachThinker.bind(heart)
    heart.attachThinker = (thinker) => {
      attach(thinker)
      up()
    }
    tools.hold(heart)
    // Its orchestrator's turns, said on the person's conversation as they begin
    // and end — whoever began one — and stopped from a device as Escape stops
    // one at a keyboard: the turn, never the conversation.
    const turns = server.turns.hold(user, () => heart.orchestrator.stopTurn())
    const unturned = heart.onTurn((busy) => turns.moved(busy))
    tools.start()
    const unheard = server.conversations.onSaid((event, text) => {
      if (event.type !== 'said') return
      // Said to an agent: a steer of it, by this Tade's person, wherever it runs.
      const into = String(event.detail.conversation ?? '')
      if (into.startsWith('agent:') && event.actor === user) {
        const task = into.slice('agent:'.length)
        void client
          .steerAgent(task, text)
          .catch((cause: unknown) =>
            server.conversations
              .reply(
                into as ConversationId,
                `That did not reach ${task}'s agent: ${cause instanceof Error ? cause.message : String(cause)}`,
                { author: 'system', for: user, surface: surfaceOf(event.detail) },
              )
              .catch((err: unknown) =>
                trouble(
                  `a say to ${task}'s agent did not reach it, and that could not be said back: ${err instanceof Error ? err.message : String(err)}`,
                ),
              ),
          )
        return
      }
      if (event.detail.conversation !== conversation) return
      surface = surfaceOf(event.detail)
      // A device the person linked is theirs, so its words are a turn of the
      // owner's (`Arm` `owner`, `theirs`) — the paired phone's path, because
      // a server has no keyboard and no voice for `say` to go through. The
      // `said` line is already the conversation's, so it is not written twice.
      const device = typeof event.detail.device === 'string' ? event.detail.device : surface
      heart.orchestrator.remoteSaid(text, device)
      // Armed with whatever this user may do now, read at the turn (`armOf`).
      const arm = armOf(server.team.user(user)?.role ?? null, device)
      void ready
        .then(() => {
          if (arm === null)
            throw new Error(
              'you do not use this Tade Server now, so nothing you say here runs: ask its owner',
            )
          return heart.orchestrator.askRemote(text, arm)
        })
        .catch((err: unknown) =>
          said({
            kind: 'problem',
            text: err instanceof Error ? err.message : String(err),
            at: Date.now(),
          }),
        )
    })
    // The person's devices are the server's to list: one linked there and not
    // revoked is theirs, and a node never is (it says no words).
    heart.away.linkedElsewhere((device) =>
      server.linked
        ?.devicesOf(user)
        .some((one) => one.id === device && one.kind !== 'node' && one.revoked !== true)
        ? {}
        : null,
    )
    // Where each task and project stands, on every line a device is sent, so
    // local Tade and the desk have the `was` its acting half compares with.
    const unheld = server.holdActs(user, heart.away.serverActing(), {
      task: (task) => heart.away.taskRevOf(task),
      project: (project) => heart.away.projectRevOf(project),
    })
    // And where each project stands past its tasks — its queued work, schedules
    // and checks, each with the `was` those verbs compare — asked by `look`.
    // Its agents' work, older history and all, for a machine linked to the server (`work`).
    // Every agent this Tade starts is in a box on the server's nodes: a file's diff is read there.
    heart.away.workInBoxes((task) => client.inBox(task))
    const reads = heart.away.readsHere()
    const unread = server.holdReads(user, (ask, by) => reads(ask, by))
    // Words a device says in a thread by its key — a topic, a channel's run, a
    // task filed in a channel — go where this person's typed there go
    // (`ThreadTalk.typed`), as on a laptop's Away; the thread verbs are its
    // acting half's already (`serverActing`). One model on every surface.
    const unthreaded = server.holdThreads(user, {
      say: (thread, text, key, device, to) =>
        saidInThread(server, heart, { thread, text, key, device, ...(to ? { to } : {}) }),
    })
    // **Its Away, at the server's own address** (Away replaces the desk at `/`,
    // 23 Dec): this Tade's own page, drawn by the same parts as a laptop's,
    // for this user's devices by their tade/1 session (`linked-door.ts`).
    const awayDoor = server.awayDoor(user)
    const unaway =
      awayDoor === null ? () => {} : server.holdAway(user, heart.away.serveLinked(awayDoor))
    const standing = heart.away.standingDoors()
    const unlooked = server.looks.hold(user, (project) =>
      standingOf(standing, project, () =>
        startSizesOf(
          project,
          heart.away.own()?.tasks ?? [],
          heart.live?.queueFacts().events ?? [],
          home,
          heart.wire.opts.config,
        ),
      ),
    )
    // And what waits on the person and how each queue stands — the Desk's
    // "For you" and a project's queue — off the away view's own projection.
    // With each task's checks as the ACTIONS tab last read them, and the queued
    // page's made-at moment and persona; its rail is the hub's (`glances.ts`).
    const beside = heart.away.glanceBeside()
    const unglanced = server.glances.hold(user, async () =>
      glanceOf(heart.away.own(), {
        checks: beside.checks,
        queuedTasks: beside.queuedTasks,
        strip: beside.strip,
      }),
    )
    // And where their phones are pushed (`push` over tade/1): kept among this
    // Tade's own subscriptions, and pushed only to a phone — or a desktop app,
    // the Mac's (THREADS.md §7.10) — linked here and not revoked, asked of the
    // server's list at every beat.
    const unpushed = server.pushes.hold(
      user,
      heart.away.pushesThere(() =>
        (server.linked?.devicesOf(user) ?? [])
          .filter((one) => PUSHED_KINDS.has(one.kind) && one.revoked !== true)
          .map((one) => ({ id: one.id, label: one.label })),
      ),
    )
    // And a notice for each of their devices with a socket open here that posts
    // its own (`notices`): this person's alone, down the server's own sockets.
    // And a nudge for each of their devices that reads a glance, when what it shows moved
    // (`changed`): this person's alone, down the server's own sockets, on this Tade's beat.
    const unnudged = heart.away.nudgesThere(() => server.linked?.changed(user) ?? 0)
    const unposted = heart.away.postsThere({
      devices: () => {
        const mine = new Set((server.linked?.devicesOf(user) ?? []).map((one) => one.id))
        return (server.linked?.noticed() ?? []).filter((device) => mine.has(device))
      },
      post: (device, notice) =>
        (server.linked?.devicesOf(user) ?? []).some((one) => one.id === device)
          ? (server.linked?.notify(device, notice) ?? 0)
          : 0,
      clear: (device, threads) => {
        if ((server.linked?.devicesOf(user) ?? []).some((one) => one.id === device))
          server.linked?.clear(device, threads)
      },
    })
    // And what a project's checkout and notes hold for the agent in front of a
    // window there — CHANGES, FILES, GIT and NOTES — by this Tade's own side's
    // rule (`hereOf`), an agent's checkout read in its box (`peek-said.ts`).
    const unpeeked = server.looks.holdPeek(
      user,
      peeker({
        projects: () => standing.projects(),
        here: (ask) => {
          const live = heart.live
          const root = heart.wire.opts.config.projects[ask.project]?.root
          if (!live) return null
          return hereOf(
            {
              panes: heart.state.panes,
              focused: ask.task,
              project: ask.project,
              expanded: ask.open ?? [],
            },
            live,
            root ? expandHome(root) : null,
            { files: ask.open !== null },
          )
        },
        notes: (project) => heart.live?.notes(project) ?? [],
        // Every agent this Tade starts is in a box on the server's nodes (`held.agents`).
        boxes: true,
        inBox: (task) => client.inBox(task),
        baseOf: (task) => heart.live?.baseOf(task) ?? null,
        links: (task) => heart.live?.factsOf(task)?.links ?? [],
        now: () => Date.now(),
      }),
    )
    // The doorbells (§8.6): a Sentry issue — or an intake
    // source's delivery — wakes this Tade's matching watches, whose looks read
    // the source themselves and park what they find for its orchestrator.
    // The server's, not a person's: held by the owner's Tade alone.
    const owner = user === server.owner
    const hooks = owner ? heart.away.serverHooks() : null
    const unrung = hooks ? server.holdHooks(hooks) : () => {}
    // A key the desk's Setup kept is written straight to the config and said as
    // `config_changed`: the owner's Tade takes it at once — its doorbell's
    // secrets, its extensions' keys (`ctx.secret` reads the config now) — so
    // keeping a key never asks for a restart (`server-setup-simple.md` §3).
    const untaken = owner
      ? server.journal.subscribe(
          (event) => {
            if ((event.detail as { by?: unknown } | undefined)?.by !== 'desk') return
            void heart
              .takeConfig()
              .catch((cause: unknown) =>
                heart.orchestrator.note(
                  `A key kept on the desk is not taken here yet: ${String(cause)}`,
                ),
              )
          },
          { types: ['config_changed'] },
        )
      : () => {}
    // A task's pull request, off the forge, for the surfaces to link where it
    // was asked for (§8.2): Slack's plan, Linear's session.
    // A request from outside, approved, refused or tried again at the machine
    // over the server's socket (`tade server intake approve|refuse|retry`).
    const unintaken = owner
      ? server.holdIntake(heldIntake({ client, extensions, configPath, config }))
      : () => {}
    const unreviewed = owner
      ? server.holdReviews((task) => reviewOfTask(extensions, task))
      : () => {}
    // How its tasks stand and which projects it has, for the API and the MCP
    // server (§6.1): what its last look derived (`deriveState`), never a guess.
    // The owner's `tade queue` on this machine, asked over the server's socket
    // because this Tade holds the home: written as theirs, from the CLI, with the
    // checks it makes where it opens the home itself (`changeAsYou`).
    const unqueued = server.holdQueue(user, async (ask) => ({
      start: await changeAsYou(client, ask),
    }))
    // And `tade task park|unpark`, the same way: the one park door, as theirs.
    const unparked = server.holdPark(user, (ask) => parkAsYou(client, ask))
    // Where each project's repository is, which its environment is built from:
    // the owner's, since the projects are the server's (design §14.2).
    const unprojected =
      user === server.owner
        ? server.holdProjects(() =>
            Object.fromEntries(
              Object.entries(projectsNow).map(([name, one]) => [
                name,
                one.root ? { root: expandHome(one.root) } : {},
              ]),
            ),
          )
        : () => {}
    // And the desk's Setup putting an agent to work on a project's environment, by the owner's Tade.
    const unset =
      user === server.owner
        ? server.holdEnvironmentSetup((project) => {
            if (!forExtensions) throw new Error('your Tade on the server is still opening')
            return environmentSetupStart(forExtensions, project, 'desk')
          })
        : () => {}
    // And Setup opening a project: through the one door every other opening goes through.
    const unopened =
      user === server.owner
        ? server.holdProjectOpener(async (req) => {
            const said = await heart.projects.openAt(req)
            // What the server asks of its projects answers with it at once, not at the next box start.
            await allowNow()
            return said
          })
        : () => {}
    const untasked = server.holdTasks(user, {
      projects: () => standing.projects(),
      standing: (task) => {
        const facts = heart.live?.queueFacts()
        const row = facts?.tasks.get(task)
        if (!facts || !row) return null
        return { state: row.state, reason: row.reason, finished: facts.finished.has(task) }
      },
      // A question through the API or the MCP server: this Tade's own knowledge_ask,
      // as its orchestrator calls it, answered for this user (design §6.1).
      ...(extensions.specs('orchestrator').some((one) => one.name === 'knowledge_ask')
        ? {
            ask: async (question: {
              question: string
              repos: readonly string[]
              project?: string
            }) => {
              const answered = await extensions.call(
                'knowledge_ask',
                {
                  question: question.question,
                  ...(question.repos.length > 0 ? { repos: [...question.repos] } : {}),
                  ...(question.project ? { project: question.project } : {}),
                },
                { caller: { kind: 'orchestrator' } },
              )
              return { text: answered.text, data: answered.data }
            },
          }
        : {}),
    })
    // Its Settings, for the desk's: the rows its own page draws and the one
    // write they go through (`config_changed` included), so a setting changed
    // there is changed as one changed at a window is.
    const unsettled = server.holdSettings(user, {
      rows: () => heart.settings.rows(),
      advisedRows: () => heart.settings.advisedRows(),
      write: (path, value, by) => heart.settings.write(path, value, by),
    })
    // The server updating and restarting itself, from this person's orchestrator
    // as from the desk's Settings › Updates (`self-update.ts`): only the owner's
    // or an admin's, read off `people.yaml` at the call, never from the words;
    // the person's own words asking for it are checked by `Updates` first.
    const mayUpdate = () => {
      const role = server.team.user(user)?.role ?? null
      if (role !== 'owner' && role !== 'admin')
        throw new Error(
          'Only the server’s owner or an admin updates or restarts it: ask one of them.',
        )
    }
    const unupdating = heart.holdServerUpdates({
      state: () => server.selfUpdate.state(),
      update: async () => {
        mayUpdate()
        const { run, done } = await server.selfUpdate.update(user)
        void done.catch((cause: unknown) =>
          trouble(
            `the server's update failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        )
        return `Updating the server from Tade ${run.from}: \`${run.command}\`, the command its install says, running now with nobody at a terminal. What it printed is kept on the desk, in Settings › Updates. Where it moves Tade, the server starts itself again onto it, says so to everyone using it, and this conversation carries on after.`
      },
      restart: async () => {
        mayUpdate()
        return server.selfUpdate.restart(user)
      },
    })
    // What this Tade runs in the server's own process, which a restart ends:
    // its terminals, and an agent in a lane here rather than in a box.
    const uninterrupted = server.holdInterrupts(user, () =>
      client
        .lanes()
        .filter((lane) => lane.alive && lane.pid !== null)
        .map((lane) =>
          lane.kind === 'agent'
            ? {
                kind: 'agent' as const,
                what: `${lane.task}’s agent, which runs on the server itself`,
              }
            : { kind: 'terminal' as const, what: `the terminal ${lane.title || lane.id}` },
        ),
    )
    // The MCP servers turned on here, lent to this person's linked machines
    // while their `mcp.server_held` is on (`lent-tools.ts`), asked at each
    // call. Only a server scoped to the window: one that runs per project runs
    // in a checkout here, which a laptop's agent has nothing to do with. Each
    // call goes through this Tade's host and broker, so the allow-list, a
    // server turned off and a credential gone are answered here, then.
    const windowServers = () =>
      new Set(
        mcp.servers
          .filter((one) => one.declaration.scope !== 'project')
          .map((one) => one.declaration.name),
      )
    const lentNames = () => {
      const servers = windowServers()
      return extensions
        .specs('agent')
        .filter((spec) => spec.server !== undefined && servers.has(spec.server))
    }
    const unlent = server.lent.hold(user, {
      lends: () =>
        client.config.mcp.server_held
          ? null
          : 'this server lends no tools: its mcp.server_held is off',
      tools: () =>
        lentNames().map((spec) => ({
          name: spec.name,
          server: spec.server ?? '',
          ...(spec.title ? { title: spec.title.slice(0, 200) } : {}),
          description: spec.description,
          parameters: spec.parameters,
        })),
      use: async (use, device, signal) => {
        if (!lentNames().some((spec) => spec.name === use.tool))
          throw new Error(`${use.tool} is not a tool this server lends`)
        // Called as an agent of the machine that asked: not drawn here, and
        // no project of this server's, which only a per-project server reads.
        const task = use.task ?? `${device}/lent`
        const answered = await extensions.call(use.tool, use.input, {
          caller: { kind: 'agent', task, project: '', cwd: home },
          signal,
        })
        return answered.text
      },
    })
    // The tools its boxed agents call, run here as a host agent's are. A test
    // that scripts the boxes has no node to call them over.
    // Each user's Tade answers its own tasks' agents; the owner's, any other.
    const unanswered = opts.agents
      ? () => {}
      : server.nodes.answerCalls(
          (call, signal) =>
            client.answerAgentTool({
              run: call.run,
              task: call.task as TaskId,
              cwd: call.cwd,
              tool: call.tool,
              input: call.input,
              callId: call.callId,
              // Its agent gave it up: what the tool started here stops.
              ...(signal ? { signal } : {}),
            }),
          owner ? null : (task) => isFor(home, task, user),
        )
    closings.unshift({
      name: 'what the server hands it',
      close: async () => {
        unheard()
        unturned()
        await turns.release()
        unheld()
        unlooked()
        unglanced()
        unpushed()
        unposted()
        unnudged()
        unpeeked()
        unread()
        unthreaded()
        unaway()
        unrung()
        untaken()
        unreviewed()
        unintaken()
        untasked()
        unprojected()
        unset()
        unopened()
        unsettled()
        unupdating()
        uninterrupted()
        unlent()
        unqueued()
        unparked()
        unanswered()
      },
    })
    return {
      user,
      heart,
      client,
      tools,
      close: closeEverything,
    }
  } catch (cause) {
    // What opened before it failed is closed, and what would not close is
    // said beside the reason it failed, which is what the caller is told.
    const unclosed = await closeEverything().catch((err: unknown) => [
      { name: 'what it had opened', error: err },
    ])
    for (const left of unclosed)
      trouble(
        `${left.name} did not close after your Tade failed to open${left.error === undefined ? '' : `: ${left.error instanceof Error ? left.error.message : String(left.error)}`}`,
      )
    throw cause
  }
}

/**
 * How a user's turn is armed (design §4.2, §7.1): the owner's as the keyboard
 * is; anybody else's with their role, which the tool host's gates read
 * (`roleRefuses`); null for somebody who does not use the server now, whose
 * words run nothing.
 */
export function armOf(role: Role | null, device: string): Arm | null {
  if (role === null) return null
  return role === 'owner'
    ? { how: 'owner', device, theirs: true }
    : { how: 'owner', device, theirs: true, role }
}

/** Whether a task's file says it is this user's (`TaskFile.for`): read at the call, as a tool is. */
function isFor(home: string, task: string, user: string): boolean {
  try {
    const text = readFileSync(join(taskDir(home, task), 'task.yaml'), 'utf8')
    return (parse(text) as { for?: unknown } | null)?.for === user
  } catch (err) {
    // No task file is no task of theirs; one that cannot be read is said, by throwing.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}
