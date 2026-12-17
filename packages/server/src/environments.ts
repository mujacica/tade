import { runProgram } from '@tade/core'
import {
  BLUEPRINT_FILE,
  type Blueprint,
  blueprintYaml,
  buildMsOf,
  environmentHash,
  limitsOf,
  parseBlueprint,
  rebuildDue,
} from '@tade/core/blueprint'
import {
  appliedBlueprint,
  applyBlueprint,
  blueprintRev,
  dismissBlueprint,
  type Proposal,
  type ProposalMeta,
  proposalsOf,
  proposeBlueprint,
} from '@tade/core/blueprint-store'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { NodeAnswer, Prepare } from '@tade/protocol/node'

// A server's projects' environments (design §14.2, phase 4), on the master:
// blueprints proposed and applied, built on the project's node, and named in
// every box start that can be made from one.
//
//   proposed ── a person presses Apply ──► applied ── prepare on the node ──► ready
//                                                     (install, test, snapshot)
//
// **The node does the work and says how it went.** It builds (`prepare`),
// keeps what passed, and writes `environment_built` in its own journal, which
// the master holds as a feed. **Which environment is ready is a fold over
// those lines** (`builtOf`), never a table here: the two newest that passed
// for a project are the ones the node keeps, and older ones are forgotten on
// it as soon as a newer one passed.
//
// **A person applies; nothing else does.** An agent or the orchestrator
// proposes (`environment_propose`), a repository's own `tade.env.yaml` is
// proposed when it says something new, and Apply is a person's press (the
// desk's API, a Slack button) whose `was` must still hold.
//
// **A project is not set up until its tests ran green in a build** (design
// §14.3, item 2): `stateOf` is what Setup and the desk say of each project.
// Tasks start plain meanwhile, and their `box_started` says so.
//
// **Built again**: when its `keys` (lockfiles) change at the project's head,
// and weekly unless the blueprint says `never` (`look`, asked on the server's
// clock). The look reads what is there each time, so a server that was down
// for a week builds once when it is back, not once per week missed.

/** What the master's view of a project's environment is. */
export type EnvironmentState =
  | { state: 'none' }
  | { state: 'proposed'; proposals: number }
  | { state: 'unbuilt'; proposals: number }
  | { state: 'building'; proposals: number }
  | { state: 'failed'; where: string; at: string; proposals: number }
  | { state: 'ready'; environment: string; at: string; proposals: number }

/** One `environment_built` line, as the fold reads it. */
export interface Built {
  project: string
  environment: string
  ok: boolean
  failed: string | null
  at: string
}

/** The task a project's environment builds are filed under (`Prepare.task`). */
export const environmentTask = (project: string) => `${project}/environment`

/** How many environments that passed a project keeps on its node. */
export const KEPT_BUILDS = 2

/** Every `environment_built` line folded into each project's builds, the oldest first. */
export function builtOf(events: readonly TadeEvent[]): Map<string, Built[]> {
  const out = new Map<string, Built[]>()
  for (const event of events) {
    if (event.type !== 'environment_built' || !event.task) continue
    const environment = event.detail.environment
    if (typeof environment !== 'string') continue
    const project = event.task.split('/')[0] ?? ''
    const list = out.get(project) ?? []
    list.push({
      project,
      environment,
      ok: event.detail.ok === true,
      failed: typeof event.detail.failed === 'string' ? event.detail.failed : null,
      at: event.ts,
    })
    out.set(project, list)
  }
  return out
}

/** The environments a project keeps: the newest that passed, at most `KEPT_BUILDS`, newest first. */
export function keptOf(builds: readonly Built[]): Built[] {
  const seen = new Set<string>()
  const kept: Built[] = []
  for (const one of [...builds].reverse()) {
    if (!one.ok || seen.has(one.environment)) continue
    seen.add(one.environment)
    kept.push(one)
    if (kept.length === KEPT_BUILDS) break
  }
  return kept
}

export interface EnvironmentsOptions {
  home: string
  append: (input: EventInput) => Promise<unknown>
  /** The server's journal and its nodes' feeds, read for these types. */
  read: (types: readonly TadeEvent['type'][]) => Promise<TadeEvent[]>
  /** Each project the server's Tade has, by name, and its repository on this machine. */
  projects: () => Readonly<Record<string, { root?: string }>>
  /** The nodes, as far as building asks them (`Nodes`). */
  nodes: {
    builder(): string | null
    prepare(device: string, body: Prepare): Promise<NodeAnswer<'prepare'>>
    forgetEnvironment(device: string, environment: string): Promise<void>
  }
  now?: () => number
}

export class Environments {
  private readonly opts: EnvironmentsOptions
  /** Projects whose build is under way here, and the build: one at a time each. */
  private readonly building = new Map<string, Promise<unknown>>()

  constructor(opts: EnvironmentsOptions) {
    this.opts = opts
  }

  private now(): number {
    return (this.opts.now ?? Date.now)()
  }

  /** A blueprint proposed for `project`, and `blueprint_proposed` written. Thrown, in words, where it is not one. */
  async propose(project: string, text: string, meta: Omit<ProposalMeta, 'at'>): Promise<Proposal> {
    this.known(project)
    const proposal = await proposeBlueprint(this.opts.home, project, text, {
      ...meta,
      at: new Date(this.now()).toISOString(),
    })
    await this.said(proposal)
    return proposal
  }

  /**
   * A proposal applied by a person (`by`, on `surface`), where the applied
   * blueprint is still what they were shown (`was`): written, journalled,
   * and its environment built — waited for only as far as starting it.
   */
  async apply(
    project: string,
    id: string,
    was: string,
    by: string,
    surface: string,
  ): Promise<Proposal> {
    this.known(project)
    const proposal = await applyBlueprint(this.opts.home, project, id, was)
    await this.opts.append({
      type: 'blueprint_applied',
      task: environmentTask(project),
      actor: by,
      detail: { project, id, by, surface },
    })
    this.buildLater(project)
    return proposal
  }

  /** A proposal set aside by a person. */
  async dismiss(project: string, id: string, by: string): Promise<void> {
    this.known(project)
    await dismissBlueprint(this.opts.home, project, id)
    await this.opts.append({
      type: 'blueprint_dismissed',
      task: environmentTask(project),
      actor: by,
      detail: { project, id, by },
    })
  }

  /** Every open proposal of a project, with the applied blueprint each is drawn against. */
  async proposals(
    project: string,
  ): Promise<{ applied: string | null; was: string; open: Proposal[] }> {
    const applied = await appliedBlueprint(this.opts.home, project)
    return { applied, was: blueprintRev(applied), open: await proposalsOf(this.opts.home, project) }
  }

  /** What Setup and the desk say of a project's environment. */
  async stateOf(project: string): Promise<EnvironmentState> {
    const proposals = (await proposalsOf(this.opts.home, project)).length
    const applied = await this.blueprintOf(project)
    if (!applied) return proposals > 0 ? { state: 'proposed', proposals } : { state: 'none' }
    if (this.building.has(project)) return { state: 'building', proposals }
    const builds = (await this.builds()).get(project) ?? []
    const want = await this.hashAt(project, applied, 'HEAD')
    const mine = builds.filter((one) => one.environment === want)
    const last = mine.at(-1)
    const ready = keptOf(builds).find((one) => one.environment === want)
    if (ready) return { state: 'ready', environment: ready.environment, at: ready.at, proposals }
    if (last && !last.ok)
      return { state: 'failed', where: last.failed ?? 'a step', at: last.at, proposals }
    return { state: 'unbuilt', proposals }
  }

  /**
   * The environment a box of `project` working at `base` is made from: the
   * one built for its blueprint and its keys at that commit, where it passed
   * and the node keeps it. Null where there is none — the box starts plain.
   */
  async readyFor(project: string, base: string): Promise<string | null> {
    const applied = await this.blueprintOf(project)
    if (!applied) return null
    const want = await this.hashAt(project, applied, base)
    if (want === null) return null
    const kept = keptOf((await this.builds()).get(project) ?? [])
    return kept.some((one) => one.environment === want) ? want : null
  }

  /**
   * The project's environment built at its head, where it is not built
   * already: asked of its node, and older environments forgotten on it once
   * this one passed. Answers what the node said; null where there was nothing
   * to build. Thrown, in words, where it could not be asked.
   */
  build(project: string, opts: { again?: boolean } = {}): Promise<NodeAnswer<'prepare'> | null> {
    const before = this.building.get(project)
    if (before) return before.then(() => null)
    const doing = this.building0(project, opts.again === true).finally(() => {
      if (this.building.get(project) === doing) this.building.delete(project)
    })
    this.building.set(project, doing)
    return doing
  }

  private async building0(project: string, again: boolean): Promise<NodeAnswer<'prepare'> | null> {
    const blueprint = await this.blueprintOf(project)
    if (!blueprint) return null
    const root = this.rootOf(project)
    const device = this.opts.nodes.builder()
    if (!device) throw new Error(`${project}'s environment cannot be built: no node is linked`)
    const base = (await git(root, ['rev-parse', 'HEAD'])).trim()
    const environment = environmentHash(blueprint, {
      on: device,
      keys: await this.keysAt(root, blueprint, base),
    })
    if (
      !again &&
      keptOf((await this.builds()).get(project) ?? []).some(
        (one) => one.environment === environment,
      )
    )
      return null
    const limits = limitsOf(blueprint)
    const answer = await this.opts.nodes.prepare(device, {
      environment,
      task: environmentTask(project),
      repo: { from: root, branch: `tade/environment-${environment.slice(0, 12)}`, base },
      install: blueprint.install,
      test: blueprint.test,
      ...(blueprint.egress?.length ? { allow: blueprint.egress } : {}),
      ...(limits ? { limits } : {}),
      ms: buildMsOf(blueprint),
    })
    if (answer.ok) await this.forgetOlder(project, device, environment)
    return answer
  }

  /** Every environment of the project but the newest kept ones, forgotten on its node. */
  private async forgetOlder(project: string, device: string, newest: string): Promise<void> {
    const builds = (await this.builds()).get(project) ?? []
    // The one just built may not be in the feed yet: it is kept whatever the fold says.
    const kept = new Set(
      [...new Set([newest, ...keptOf(builds).map((one) => one.environment)])].slice(0, KEPT_BUILDS),
    )
    const gone = new Set(
      builds.filter((one) => one.ok && !kept.has(one.environment)).map((one) => one.environment),
    )
    for (const environment of gone) await this.opts.nodes.forgetEnvironment(device, environment)
  }

  /**
   * What the server's clock asks: proposals somebody wrote as files journalled,
   * each repository's own `tade.env.yaml` proposed where it says something new,
   * and each applied blueprint built where its head has none, or its newest is
   * a week old and it says `weekly`. Never throws: what could not be done is
   * handed to `trouble`, and the next look tries again.
   */
  async look(trouble: (message: string) => void): Promise<void> {
    const builds = await this.builds().catch((cause: Error) => {
      trouble(`the environments' builds could not be read: ${cause.message}`)
      return new Map<string, Built[]>()
    })
    for (const project of Object.keys(this.opts.projects())) {
      try {
        await this.journalWritten(project)
        await this.fromRepository(project)
        const blueprint = await this.blueprintOf(project)
        if (!blueprint || this.building.has(project) || !this.opts.nodes.builder()) continue
        const state = await this.stateOf(project)
        const newest = keptOf(builds.get(project) ?? [])[0]
        const due =
          state.state === 'unbuilt' ||
          (state.state === 'ready' &&
            newest !== undefined &&
            rebuildDue(blueprint, newest.at, this.now()))
        if (!due) continue
        if (state.state === 'ready') {
          // Built again from nothing: what it installed a week ago is not what it would install now.
          await this.opts.nodes.forgetEnvironment(
            this.opts.nodes.builder() as string,
            state.environment,
          )
        }
        this.buildLater(project, trouble, state.state === 'ready')
      } catch (cause) {
        trouble(`${project}'s environment: ${(cause as Error).message}`)
      }
    }
  }

  /**
   * A failed build tried again now, by a person's press (Boxes & nodes' Build
   * again), rather than left until its keys change: started and not waited
   * for, so how it went is the node's `environment_built` line, read as the
   * state, and who pressed it is `environment_retried`, which Records' audit
   * reads. Thrown, in words, where there is nothing failed to build again or
   * nowhere to build it.
   */
  async again(project: string, by: string): Promise<void> {
    this.known(project)
    // First: with no node, which environment the head wants cannot be said, so neither can whether it failed.
    if (!this.opts.nodes.builder())
      throw new Error(`${project}'s environment cannot be built: no node is linked`)
    const now = await this.stateOf(project)
    if (now.state === 'building') throw new Error(`${project}'s environment is building now`)
    if (now.state !== 'failed')
      throw new Error(
        `${project}'s environment has not failed, so there is nothing to build again: it is ${now.state}`,
      )
    this.buildLater(project, undefined, true)
    await this.opts.append({
      type: 'environment_retried',
      task: environmentTask(project),
      actor: by,
      detail: { project, by },
    })
  }

  /** A build started and not waited for; how it ended is the node's line, and a throw is said. */
  private buildLater(project: string, trouble?: (message: string) => void, again = false): void {
    this.build(project, { again }).catch((cause: Error) => {
      const message = `${project}'s environment could not be built: ${cause.message}`
      if (trouble) trouble(message)
      else
        void this.opts
          .append({ type: 'warning', actor: 'system', detail: { message } })
          .catch(() => {})
    })
  }

  /** The project's repository's own `tade.env.yaml`, at its head, proposed where it says something new. */
  private async fromRepository(project: string): Promise<void> {
    const root = this.opts.projects()[project]?.root
    if (!root) return
    const text = await git(root, ['show', `HEAD:${BLUEPRINT_FILE}`]).catch((cause: Error) =>
      notAtCommit(cause) ? null : Promise.reject(cause),
    )
    if (text === null) return
    const read = parseBlueprint(text)
    if (!read.ok) return
    try {
      await this.propose(project, text, {
        by: 'repository',
        why: `the repository's own ${BLUEPRINT_FILE} at its head says this`,
      })
    } catch (cause) {
      // Already applied, or already proposed: nothing new to say. Anything else is said.
      if (!/already (says exactly that|proposed)/.test((cause as Error).message)) throw cause
    }
  }

  /** Each open proposal written as a file by a tool that does not hold the journal, journalled once. */
  private async journalWritten(project: string): Promise<void> {
    const said = new Set(
      (await this.opts.read(['blueprint_proposed']))
        .map((event) => event.detail.id)
        .filter((id): id is string => typeof id === 'string'),
    )
    for (const proposal of await proposalsOf(this.opts.home, project)) {
      if (!said.has(proposal.id)) await this.said(proposal)
    }
  }

  private async said(proposal: Proposal): Promise<void> {
    await this.opts.append({
      type: 'blueprint_proposed',
      task: environmentTask(proposal.project),
      actor: 'system',
      detail: { project: proposal.project, id: proposal.id, by: proposal.by, why: proposal.why },
    })
  }

  private async builds(): Promise<Map<string, Built[]>> {
    return builtOf(await this.opts.read(['environment_built']))
  }

  private async blueprintOf(project: string): Promise<Blueprint | null> {
    const text = await appliedBlueprint(this.opts.home, project)
    if (text === null) return null
    const read = parseBlueprint(text)
    return read.ok ? read.blueprint : null
  }

  /** The environment's hash for `blueprint` at `at` in the project's repository; null where it cannot be said. */
  private async hashAt(project: string, blueprint: Blueprint, at: string): Promise<string | null> {
    const device = this.opts.nodes.builder()
    const root = this.opts.projects()[project]?.root
    if (!device || !root) return null
    try {
      const commit = (await git(root, ['rev-parse', at])).trim()
      return environmentHash(blueprint, {
        on: device,
        keys: await this.keysAt(root, blueprint, commit),
      })
    } catch (cause) {
      // A commit the repository does not have: no environment can be said to be it.
      if (notAtCommit(cause as Error)) return null
      throw cause
    }
  }

  private async keysAt(
    root: string,
    blueprint: Blueprint,
    commit: string,
  ): Promise<Record<string, string | null>> {
    const keys: Record<string, string | null> = {}
    for (const path of blueprint.keys ?? []) {
      // A key file the commit does not have is part of the hash as absent.
      keys[path] = await git(root, ['show', `${commit}:${path}`]).catch((cause: Error) =>
        notAtCommit(cause) ? null : Promise.reject(cause),
      )
    }
    return keys
  }

  private rootOf(project: string): string {
    const root = this.opts.projects()[project]?.root
    if (!root)
      throw new Error(`${project} has no repository on this machine to build an environment of`)
    return root
  }

  private known(project: string): void {
    if (!(project in this.opts.projects())) throw new Error(`there is no project called ${project}`)
  }
}

/** One git command in `cwd`, its output; thrown with what git said. */
/** git saying a path or commit is not there — an answer, unlike git failing to look. */
function notAtCommit(cause: Error): boolean {
  return /does not exist|exists on disk, but not in|bad revision|unknown revision|invalid object name|Needed a single revision/.test(
    cause.message,
  )
}

async function git(cwd: string, args: string[]): Promise<string> {
  const ran = await runProgram('git', args, { cwd, timeoutMs: 30_000, maxBuffer: 4 * 1024 * 1024 })
  if (ran.code !== 0)
    throw new Error(`git ${args[0]} failed: ${ran.stderr.trim() || `exit ${ran.code}`}`)
  return ran.stdout
}

/** The applied blueprint and a proposal, as YAML read the same way, for a card to draw a diff over. */
export function canonicalText(text: string | null): string | null {
  if (text === null) return null
  const read = parseBlueprint(text)
  return read.ok ? blueprintYaml(read.blueprint) : text
}
