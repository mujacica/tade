import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  accountDir,
  accountFor,
  type Config,
  expandHome,
  extensionEnabled,
  extensionsRoot,
  folderTrouble,
  hasLinks,
  linkedTo,
  loadable,
  loadConfig,
  noAttributionFor,
  notClaudePlan,
  onOwnSignIn,
  orchestratorAccount,
  ownOffSays,
  ownSignInOn,
  projectsTold,
  routingOf,
  runProgram,
  runtimeDir,
  writeSetting,
} from '@tade/core'
import { renameSync } from '@tade/core/rename'
import { checksExtension } from '@tade/extension-checks'
import { connectorsExtension } from '@tade/extension-connectors'
import { depsExtension } from '@tade/extension-deps'
import { designExtension } from '@tade/extension-design'
import { doneGateExtension } from '@tade/extension-done-gate'
import { impeccableExtension } from '@tade/extension-impeccable'
import { jevExtension } from '@tade/extension-jev'
import { mcpExtension, mcpSkillPaths } from '@tade/extension-mcp-skills'
import { modelAdvisor } from '@tade/extension-models'
import { machineWatch, resourcesExtension } from '@tade/extension-resources'
import { reviewExtension } from '@tade/extension-review'
import { sentryExtension } from '@tade/extension-sentry'
import { videoExtension } from '@tade/extension-video'
import {
  type Audience,
  ExtensionHost,
  type ExtensionWorkbench,
  type RunsAs,
  type TadeExtension,
} from '@tade/extensions-core'
import type { WorkerExtras } from '@tade/harnesses-core'
import { signedInAs } from '@tade/harnesses-durable/claude-sign-in'
import { type Brokered, type BrokerOptions, brokered } from '@tade/mcp-broker'
import { branchSlug, type Workbench, type WorkbenchExtensions } from '@tade/workbench'
import {
  type ConfigChange,
  changeOf,
  heldIn,
  recordConfigChanges,
} from '@tade/workbench/config-changes'

// Finding the tools Tade wrote for itself. The rules about which files count
// are in core and tested there; this is the part that touches the disk.

/**
 * Absolute paths of the tools the orchestrator loads, in a stable order: the
 * files in the extensions directory somebody has turned on. Being there is
 * being listed; running is what a person says.
 *
 * Never throws: no extensions directory is the normal case, not an error.
 */
export function enabledTools(
  root: string,
  settings: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): string[] {
  return writtenTools(root)
    .filter((tool) => extensionEnabled(settings[tool.name], 'yours'))
    .map((tool) => tool.path)
}

// ── Tade's extensions ───────────────────────────────────────────────────────
//
// The ones that ship with Tade, and what loading them gives each part: the
// orchestrator its tools and a paragraph about them, every agent the tools it
// may call, what it is told, and the harness-native pieces extensions ship.

/** A tool Tade wrote for itself: one file in the extensions directory. */
export interface WrittenTool {
  name: string
  /** Why it was written, from the comment it starts with. */
  why: string
  path: string
}

/**
 * The single-file tools in the extensions directory, in name order — the ones
 * the orchestrator loads, as against the folders, which are whole Tade
 * extensions the window holds. Reading them says what they are; nothing here
 * runs one. Never throws.
 */
export function writtenTools(root: string): WrittenTool[] {
  let files: string[]
  try {
    files = loadable(readdirSync(root))
  } catch {
    return []
  }
  return files.map((file) => ({
    name: basename(file).replace(/\.(ts|js|mjs)$/, ''),
    why: firstComment(join(root, file)),
    path: join(root, file),
  }))
}

/** What a file says it is, from the comment it starts with. Reading, never running. */
function firstComment(file: string): string {
  try {
    const first =
      readFileSync(file, 'utf8')
        .split('\n')
        .find((line) => line.trim() !== '') ?? ''
    return first
      .replace(/^\s*(\/\/+|\/\*+|\*)\s?/, '')
      .replace(/\*\/\s*$/, '')
      .trim()
  } catch {
    return ''
  }
}

/**
 * One folder, whatever Tade used to do.
 *
 * Extensions once lived in `active/` or waited in `proposed/`, and where a
 * file sat is what decided whether it ran. Now there is one directory and a
 * setting, so anything left in the old places is moved up beside the rest —
 * once, quietly, keeping whatever was already there. What was in `active/` was
 * running, so it is turned on where a config path is given: a person who
 * upgrades must not silently lose a tool they were using. `rejected/` is left
 * exactly where it is — moving something back in that somebody turned down is
 * the one thing this must never do.
 *
 * Turning one on is a config change like any other, so what it was and is are
 * handed back as `config_changed` lines, `by: tade`, for whoever holds the
 * journal to write down (`loadExtensions`).
 *
 * Never throws: a directory that cannot be moved is not a reason to refuse to
 * start.
 */
export function oneExtensionsFolder(root: string, configPath?: string): Moved {
  const moved: string[] = []
  const turnedOn: ConfigChange[] = []
  for (const old of ['active', 'proposed'] as const) {
    const from = join(root, old)
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(from, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const target = join(root, entry.name)
      if (existsSync(target)) continue
      try {
        mkdirSync(root, { recursive: true })
        renameSync(join(from, entry.name), target)
      } catch {
        continue
      }
      const name = basename(entry.name).replace(/\.(ts|js|mjs)$/, '')
      moved.push(name)
      if (old === 'active' && configPath) {
        try {
          const key = `extensions.${name}.enabled`
          const change = changeOf(heldIn(configPath), key, true, 'tade')
          writeSetting(configPath, key, true)
          if (change) turnedOn.push(change)
        } catch {
          // A config that cannot be written is a tool that has to be turned on
          // by hand, not a window that refuses to open.
        }
      }
    }
    try {
      rmdirSync(from)
    } catch {
      // Something is still in it: leave it, and say nothing.
    }
  }
  return { names: moved, turnedOn }
}

/** What moving the old folders did: what moved, and the lines saying which it turned on. */
export interface Moved {
  names: string[]
  turnedOn: ConfigChange[]
}

/**
 * What the move turned on, written down in this home's journal — by whoever
 * holds it (`recordConfigChanges`) — and only where it is this home's config.
 * What stopped it is said, never thrown: the extensions are on either way.
 */
async function recordMove(
  opts: { home: string; configPath?: string; onWarning?: (message: string) => void },
  changes: readonly ConfigChange[],
): Promise<void> {
  if (changes.length === 0 || !opts.configPath) return
  if (resolve(opts.configPath) !== resolve(join(opts.home, 'config.yaml'))) return
  try {
    await recordConfigChanges(opts.home, changes)
  } catch (err) {
    const say = opts.onWarning ?? ((message: string) => process.stderr.write(`${message}\n`))
    say(
      `${changes.map((one) => one.path).join(', ')} turned on, but not yet in the journal: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * The extensions that ship with Tade, by name.
 *
 * Intake is not among them: it is a Tade Server's (design §16), whose held Tade
 * hands it in through `also` (`cli/src/server-tade.ts`). A local Tade takes no
 * work from outside the machine, so it never loads intake's watches.
 */
export const BUILTIN_EXTENSIONS: readonly TadeExtension[] = [
  checksExtension,
  depsExtension,
  // On like the rest, though every run spends their plan: it says what one costs.
  doneGateExtension,
  designExtension,
  impeccableExtension,
  videoExtension,
  // Off until somebody turns it on: it reaches whatever their claude.ai account does.
  connectorsExtension(),
  jevExtension,
  modelAdvisor(),
  reviewExtension,
  sentryExtension,
  // The one watch of this machine, which the away view reads too.
  resourcesExtension({ watch: machineWatch }),
  // Tade's own watch over brokered servers' read-only tools (`mcp.poll`).
  mcpExtension,
]

/**
 * Every extension this window runs with: the built-in ones, then yours from
 * the extensions directory. Yours are listed whether or not they are on, and
 * only the ones turned on are loaded. Never throws: a broken one is listed as
 * broken.
 */
export async function loadExtensions(opts: {
  config: Config
  home: string
  safe?: boolean
  env?: NodeJS.ProcessEnv
  fetch?: typeof fetch
  /** Where the settings are, so what used to be in `active/` stays on. */
  configPath?: string
  /** Where trouble that stops nothing is said: standard error where nobody says. */
  onWarning?: (message: string) => void
  /**
   * The MCP servers, already brokered, for whoever has to end their sessions.
   * One is made from the config when nothing is handed in, so every surface
   * that loads extensions gets the servers a person turned on.
   */
  mcp?: Brokered
  /**
   * Extensions that ship with Tade but only one surface runs, loaded as
   * built-in ones after the rest: intake, which only a Tade Server's held Tade
   * is handed.
   */
  also?: readonly TadeExtension[]
}): Promise<ExtensionHost> {
  const root = extensionsRoot(opts.home, opts.config.orchestrator.extensions)
  // What the move turned on is read back before anything loads: an extension
  // that was running before the upgrade has to still be running after it.
  const moved = oneExtensionsFolder(root, opts.configPath)
  await recordMove(opts, moved.turnedOn)
  const settings =
    moved.names.length > 0 && opts.configPath
      ? await loadConfig(opts.configPath).then(
          (again) => (again.ok ? again.config.extensions : opts.config.extensions),
          () => opts.config.extensions,
        )
      : opts.config.extensions
  // The whole of the wiring. An MCP server somebody turned on is an extension
  // whose tools are that server's tools, and every harness and the
  // orchestrator are already handed extensions' tools in their own terms — so
  // this one line reaches every agent and the thing you talk to,
  // without a single adapter knowing MCP exists.
  const mcp = opts.mcp ?? brokerFor(opts)
  return ExtensionHost.load({
    builtin: opts.also?.length ? [...BUILTIN_EXTENSIONS, ...opts.also] : BUILTIN_EXTENSIONS,
    brokered: mcp.extensions,
    root,
    ...(opts.safe ? { safe: true } : {}),
    config: {
      extensions: settings,
      projects: projectsTold(opts.config),
      agents: opts.config.agents,
    },
    routing: routingOf(opts.config),
    home: opts.home,
    // As a `claude` started here is: what a durable agent is given is nothing of an extension's.
    signedIn: (env) =>
      signedInAs({
        ...env,
        PI_CLAUDE_CODE_CONFIG_DIR: undefined,
        PI_CLAUDE_CODE_COMMAND: undefined,
      }),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  })
}

/**
 * The MCP servers a person has turned on, brokered.
 *
 * Made here so that every surface which loads extensions gets the same ones,
 * and handed the things the warm-up cannot ask an extension for: the settings
 * a credential is written in, the environment it may already be in, and the
 * projects — because a server that runs one per project has to be opened in
 * one to be asked what it offers at all.
 */
export function brokerFor(opts: {
  config: Config
  home: string
  safe?: boolean
  env?: NodeJS.ProcessEnv
  onWarning?: (message: string) => void
  /**
   * The sign-in door's reach, where one is wired: which store keeps a grant,
   * who it is kept for, and the address its callback comes back to. Left out,
   * an `oauth` server honestly says it has no sign-in door.
   */
  oauth?: BrokerOptions['oauth']
}): Brokered {
  return brokered({
    servers: opts.config.mcp.servers,
    home: opts.home,
    projects: Object.entries(opts.config.projects).map(([name, project]) => ({
      name,
      root: expandHome(project.root),
    })),
    settings: opts.config.extensions,
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.onWarning ? { onWarning: opts.onWarning } : {}),
    ...(opts.safe ? { safe: true } : {}),
    ...(opts.oauth ? { oauth: opts.oauth } : {}),
  })
}

/**
 * The tools one kind of caller is offered, written where its harness reads
 * them at launch. Somewhere short, because it rides along in an environment
 * variable and in every agent's process listing.
 */
export function writeToolList(
  host: ExtensionHost,
  audience: Audience,
  home: string,
  /** The project whose agents it is for, where they are not given every connection. */
  project?: string,
  /** The orchestrator it is for and the projects it hears of, where that is not all. */
  only?: { id: string; projects: readonly string[] },
): string {
  const dir = runtimeDir(home)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // A list of its own where it is not everybody's: agents of several projects read theirs at once.
  const path = join(
    dir,
    `extension-tools-${audience}${project ? `-${project}` : only ? `-${only.id.replace(/\W/g, '')}` : ''}.json`,
  )
  writeFileSync(path, `${JSON.stringify(host.specs(audience, project, only?.projects), null, 2)}\n`)
  return path
}

/** Tade's skills for servers ready now, beside any skills an agent already had. */
function skillsFor(
  host: ExtensionHost,
  harness: string,
  inherited: readonly string[] = [],
  project?: string,
): string[] {
  const listed = project === undefined ? host.list() : host.listFor(project)
  return [...new Set([...inherited, ...mcpSkillPaths(listed, harness)])]
}

/** What the orchestrator gets from the extensions: a paragraph about them, and their tools. */
export function orchestratorExtensions(
  host: ExtensionHost,
  home: string,
  harness: string,
  /** Which orchestrator, and what it hears of, where that is not everything. */
  only?: { id: string; projects: readonly string[]; tells: (line: string) => boolean },
  /** Who it runs as (`runsAs`). */
  as?: RunsAs,
): { prompt: string; extras: WorkerExtras } {
  // A module of an extension's own runs with nothing holding it, so one that hears of some
  // projects alone is given none, nor the skills of what reads everybody's.
  const pieces = only ? { extensions: [] } : host.harness(harness)
  const skills = only ? [] : skillsFor(host, harness)
  return {
    prompt: host.orchestratorPrompt(only, as),
    extras: {
      tools: writeToolList(host, 'orchestrator', home, undefined, only),
      ...(skills.length > 0 ? { skills } : {}),
      ...(pieces.extensions.length > 0 ? { extensions: pieces.extensions } : {}),
    },
  }
}

/** Who a model is about to run as, as an extension is told of it. */
export function runsAs(config: Pick<Config, 'accounts'>, account: string | null): RunsAs {
  const notClaude = notClaudePlan(config, account)
  return { account, ...(notClaude ? { notClaude } : {}) }
}

/**
 * What an open window can do for an extension: start an agent on something,
 * with its context written and its links kept.
 */
export function extensionWorkbench(
  tade: Workbench,
  onStarted?: (task: string) => void,
): ExtensionWorkbench {
  return {
    pid: process.pid,
    lanes: () =>
      tade.lanes().map((lane) => ({
        id: lane.id,
        task: lane.task,
        kind: lane.kind,
        pid: lane.pid,
        alive: lane.alive,
        ...(lane.lost ? { lost: true } : {}),
      })),
    agents: () => [
      ...tade.workers.doingByTask().map((agent) => ({
        task: agent.task,
        project: agent.task.split('/')[0] ?? '',
        startedAt: tade.workers.list().find((one) => one.run === agent.run)?.startedAt ?? 0,
        turn: tade.workers.turnOf(agent.run),
        did: agent.did,
        ends: agent.ends,
      })),
      // And every agent in a box, as its node tells it: on a server, all of them.
      ...tade.boxedDoings().map((agent) => ({
        task: agent.task,
        project: agent.task.split('/')[0] ?? '',
        startedAt: agent.startedAt,
        turn: agent.turn,
        did: agent.did,
        ends: agent.ends,
      })),
    ],
    bringBack: (task) => tade.bringBack(task),
    inBox: (task) => tade.inBox(task),
    boxes: () => tade.boxes,
    settling: (project) => tade.settling(project),
    reviewing: (project) => tade.reviewing(project),
    settled: async (task, review) => {
      await tade.reviewSettled(task, review)
    },
    opened: async (task, review) => {
      await tade.log.append({ type: 'review_opened', task, detail: { ...review } })
    },
    ciWaiting: (project) => tade.ciWaiting(project),
    ciSettled: async (task, ci) => {
      await tade.ciSettled(task, ci)
    },
    async tell(task, words) {
      // Only an agent running here is told; one that has gone has nobody to read it.
      if (!tade.lanes().some((lane) => lane.id === `${task}/agent` && lane.alive)) return false
      await tade.steerAgent(task, words)
      return true
    },
    signIn: async ({ task, project }) => {
      if (task && (await tade.inBox(task)))
        throw new Error('this agent is in a box, whose sign-in is not on this machine')
      const { config, home } = tade
      // Its own lane says what it runs as: the project's answer may have changed under it.
      const lane = task ? tade.lanes().find((one) => one.id === `${task}/agent`) : undefined
      const account = lane
        ? (lane.account ?? null)
        : project
          ? accountFor(config, project, 'durable')
          : orchestratorAccount(config)
      const { notClaude } = runsAs(config, account)
      const more = {
        ...(notClaude ? { notClaude } : {}),
        ...(project && hasLinks(config, project)
          ? { linked: linkedTo(config, project).includes(account) }
          : {}),
      }
      if (onOwnSignIn(config, account)) {
        if (!ownSignInOn(config))
          throw new Error(ownOffSays('this', account, 'choose an account for it'))
        return { account: null, folder: null, ...more }
      }
      const name = account as string
      const trouble = folderTrouble(config, home, name)
      if (trouble) throw new Error(trouble)
      return { account: name, folder: accountDir(home, name, config.accounts[name]), ...more }
    },
    wrote: () => tade.workers.wrote(),
    async letThrough(task, said) {
      await tade.log.append({
        type: 'commit_let_through',
        task,
        detail: {
          project: said.project,
          sha: said.sha,
          paths: [...said.paths],
          sentence: said.sentence,
          run: said.run,
          breaking: said.breaking.map((one) => ({ path: one.path, tasks: [...one.tasks] })),
          told: [...said.told],
        },
      })
    },
    async ask(question) {
      // One item for one thing: asked again under the same id is not asked twice.
      const asked = await tade.log.read({ types: ['question_asked'] })
      if (asked.some((line) => line.detail.id === question.id)) return
      await tade.log.append({
        type: 'question_asked',
        task: question.task,
        detail: {
          id: question.id,
          question: question.question,
          ...(question.options.length > 0 ? { options: [...question.options] } : {}),
          ...(question.about ? { about: question.about } : {}),
          to: 'person',
          by: 'tade',
        },
      })
    },
    async gate(task, said) {
      // On the task it judges, so its standing is a fold over the task's own
      // lines (`gatesFrom`), and what it found is said in its thread.
      const { kind, gate, ...rest } = said
      const type =
        kind === 'checking'
          ? 'gate_checking'
          : kind === 'judged'
            ? 'gate_judged'
            : kind === 'passed'
              ? 'gate_passed'
              : 'gate_settled'
      await tade.log.append({ type, task, detail: { gate: gate ?? 'a gate', ...rest } })
    },
    sendBack: (task, words) => sendBack(tade, task, words, onStarted),
    async startAgent(request) {
      const base = branchSlug(request.title)
      let slug = base
      for (let n = 2; ; n++) {
        try {
          const task = await tade.createTask({
            project: request.project,
            slug,
            intent: request.prompt,
            ...(request.context ? { context: request.context } : {}),
            ...(request.links ? { links: request.links } : {}),
            // Work that cannot share a tree says so, and then it gets one of
            // its own wherever the project has its agents work. Only ever
            // narrower than the project's answer: there is nothing an extension
            // can say here that moves work *into* a shared checkout.
            ...(request.alone ? { workspace: 'worktree' as const } : {}),
            by: request.by ?? 'extension:unknown',
          })
          await request.prepare?.(task.worktree)
          await tade.startAgent({ task: task.id, cwd: task.worktree, prompt: request.prompt })
          onStarted?.(task.id)
          return { task: task.id, worktree: task.worktree }
        } catch (err) {
          // The same work started twice gets a second name, not an error.
          if (!/already exists|used before/.test(err instanceof Error ? err.message : '') || n > 20)
            throw err
          slug = `${base}-${n}`
        }
      }
    },
  }
}

/**
 * A finished task's agent put back to work with a gate's points: its own agent
 * on its own conversation while the task is there, which is what "send it back"
 * means. A task the person removed anyway is made again from its record — what
 * it was asked, on the branch it left where that is still there — under its
 * name with `-again`, since a task's name is never used twice (`guardName`).
 *
 * An agent still running on it is told rather than started: starting a second
 * one in its worktree is refused (`launchAgent`), and on 26 Dec that refusal
 * left a red verdict nobody could settle while the agent fixed it anyway.
 */
export async function sendBack(
  tade: Workbench,
  task: string,
  words: string,
  onStarted?: (task: string) => void,
): Promise<{ task: string; again: boolean; steered?: boolean }> {
  const running =
    tade.lanes().some((lane) => lane.id === `${task}/agent` && lane.alive) ||
    tade.boxedDoings().some((one) => one.task === task)
  if (running) {
    await tade.steerAgent(task, words)
    return { task, again: false, steered: true }
  }
  const lines = await tade.log.read({ task, types: ['task_created', 'task_removed'] })
  const made = lines.find((one) => one.type === 'task_created')
  const removed = lines.findLast((one) => one.type !== 'task_created')?.type === 'task_removed'
  const where = typeof made?.detail.worktree === 'string' ? made.detail.worktree : ''
  if (made && !removed && where !== '') {
    await tade.startAgent({ task: task as never, cwd: where, prompt: words })
    onStarted?.(task)
    return { task, again: false }
  }
  if (!made) throw new Error(`there is no record of a task called ${task} to send back`)
  const project = task.split('/')[0] ?? ''
  const name = task.slice(project.length + 1)
  const intent = typeof made.detail.intent_spoken === 'string' ? made.detail.intent_spoken : ''
  const branch = typeof made.detail.branch === 'string' ? made.detail.branch : ''
  const shared = made.detail.workspace === 'checkout'
  const root = tade.config.projects[project]?.root
  // Its own branch where it had one and it is still there: the work it left is what is sent back.
  const kept =
    !shared && branch !== '' && root
      ? (
          await runProgram('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
            cwd: expandHome(root),
            timeoutMs: 10_000,
          })
        ).code === 0
      : false
  const again = await tade.createTask({
    project,
    slug: freeSlug(
      `${name}-again`,
      new Set((await tade.log.read({ types: ['task_created'] })).map((one) => one.task ?? '')),
      project,
    ),
    intent,
    ...(kept ? { base: branch } : {}),
    ...(shared ? { workspace: 'checkout' as const } : {}),
    context: [
      `${task} finished and was removed while a done-gate verdict on it still waited. It was sent back, so this task carries it on.`,
      kept
        ? `It begins from ${branch}, the branch that task left.`
        : shared
          ? 'That task worked in the project’s own checkout: its commits are already in it.'
          : `Its branch is not there any more, so this begins from the base${noAttributionFor(tade.config, project) ? '.' : ': read what was committed under its Tade-Task trailer.'}`,
      '',
      'What it was asked, verbatim:',
      intent,
    ].join('\n'),
    by: 'extension:done-gate',
  })
  await tade.startAgent({ task: again.id, cwd: again.worktree, prompt: words })
  onStarted?.(again.id)
  return { task: again.id, again: true }
}

/** The first of `slug`, `slug-2`, `slug-3` … no task in the project has had. */
function freeSlug(slug: string, used: ReadonlySet<string>, project: string): string {
  for (let n = 1; ; n++) {
    const one = n === 1 ? slug : `${slug}-${n}`
    if (!used.has(`${project}/${one}`)) return one
  }
}

/** How the workbench hands extensions to agents, and runs the tools they call. */
export function workbenchExtensions(
  host: ExtensionHost,
  home: string,
  window: () => ExtensionWorkbench | null,
): WorkbenchExtensions {
  return {
    extras: ({ project, cwd, harness, boxed, as }) => {
      // Written for each agent as it starts, so an extension turned on or off
      // since the window opened is what the next agent gets.
      const all = host.specs('agent').length === host.specs('agent', project).length
      const tools = writeToolList(host, 'agent', home, all ? undefined : project)
      const pieces = host.harness(harness, project)
      const skills = skillsFor(host, harness, pieces.skills, project)
      const instructions = host.agentPrompt(
        { name: project, root: cwd },
        { boxed: !!boxed, ...(as ? { as } : {}) },
      )
      return {
        tools,
        ...(instructions ? { instructions } : {}),
        ...(skills.length > 0 ? { skills } : {}),
        ...(pieces.extensions.length > 0 ? { extensions: pieces.extensions } : {}),
      }
    },
    call: async (call) =>
      (
        await host.call(call.tool, call.input, {
          caller: { kind: 'agent', task: call.task, project: call.project, cwd: call.cwd },
          id: call.callId,
          tade: window(),
          ...(call.signal ? { signal: call.signal } : {}),
        })
      ).text,
    useWork: (freely) => host.useWork(freely),
    connections: () => host.connections(),
    connectionsRead: () => host.connectionsRead(),
    // Asked with an agent held at the command, so it goes straight to the
    // extensions rather than through a tool call: nothing about this is the
    // agent's, and an agent judged at this gate does not get to answer it.
    caution: (request) => host.caution(request),
    wroteSays: (about) => host.wroteSays(about),
  }
}
