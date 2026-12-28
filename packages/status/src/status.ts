import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  type AgentSignal,
  answersFor,
  type Config,
  checksFor,
  deriveState,
  expandHome,
  isLive,
  type Lane,
  type Project,
  projectDir,
  readAttribution,
  recordsDir,
  SETUP_ENDED,
  type SetupEnded,
  setupEndedFrom,
  TASK_BRANCH_PREFIX,
  type Task,
  type TaskFile,
  TaskId,
  taskDir,
  taskFolder,
  type Workspace,
} from '@tade/core'
import { KeptFile } from '@tade/core/kept-read'
import { readTaskFileAt } from '@tade/core/task-file-read'
import { type ConflictsHeld, forecastConflicts } from './conflicts.ts'
import { type ProbeGate, touchedMark } from './gate.ts'
import { type BaseRef, type GitProbeResult, git, probeGit, type WorktreeEntry } from './git.ts'
import { type LivenessProbe, noLanes } from './liveness.ts'
import { pooled } from './pool.ts'
import { type PortsHeld, portsFor } from './ports.ts'
import { newProcessSampler, type ProcessSampler, type Sampled } from './proc-table.ts'
import { type AgentProcess, isAgentOrServer, listAgentProcesses } from './processes.ts'
import { askProject, type ProjectGate } from './project-gate.ts'
import { verifiedAt } from './tests.ts'

// Assembles `tade status`: runs every probe fresh, then derives each task's
// state with the pure state machine. Never throws: every failure becomes a
// warning and a partial answer.

export { TASK_BRANCH_PREFIX }

function sizeOf(
  file: TaskFile | null | undefined,
): Pick<Task, 'size' | 'initial_size' | 'bump' | 'bump_hold'> {
  return {
    ...(file?.size ? { size: file.size } : {}),
    ...(file?.initial_size ? { initial_size: file.initial_size } : {}),
    ...(file?.bump ? { bump: file.bump } : {}),
    ...(file?.bump_hold ? { bump_hold: file.bump_hold } : {}),
  }
}

/**
 * How many git probes run at once.
 *
 * Bounded, and never unbounded. Each worktree's probe is three or four spawns
 * and they used to be awaited one worktree at a time, which on thirteen
 * worktrees is fifty serial spawns a beat — the beat is missed and the view
 * goes stale. Four at a time turns that into rounds; forty at a time would be
 * worse than serial, because a spawn on a machine that now has forty more
 * things to schedule is the slowest thing status does.
 *
 * Each project's worktree list and base are read through it first, then each
 * project's worktrees in turn, so this is the whole of what status asks of
 * the machine at once rather than four of them per project.
 */
const GIT_POOL = 4

export interface StatusOptions {
  config: Config
  now: number
  /** $HOME, where provider transcripts live. */
  home: string
  /** Tade's own home, where every task's file is. */
  tadeHome: string
  /** Used as an implicit project when the config lists none. */
  cwd?: string
  /** Query `gh` for PR state (network). */
  pr: boolean
  /** Whose tasks are read (`StatusAsk.whose`); every task where absent. */
  whose?: { user: string; owner: boolean } | undefined
  /**
   * Reuse a worktree's snapshot while nothing a `stat` can see has changed.
   * Belongs to whoever polls — the window makes one and keeps it for as long
   * as it is open. A one-shot `tade status` is given none and asks everything.
   */
  gate?: ProbeGate | undefined
  liveness?: LivenessProbe
  /** Look at which ports each live lane listens on (`ports.ts`): two spawns a look. */
  ports?: boolean | undefined
  /** The last look at the ports, which stands for a while. Belongs to whoever polls, as the gate does. */
  portsHeld?: PortsHeld | undefined
  /** What merges and commits the conflict forecast has asked about. Belongs to whoever polls, as the gate does. */
  conflicts?: ConflictsHeld | undefined
  /**
   * Each project's own git answers — its worktrees and its base — held while a
   * stat of its refs reads the same (`project-gate.ts`). Belongs to whoever
   * polls, as the gate does; without one both are asked every look.
   */
  projectGate?: ProjectGate | undefined
  /**
   * The machine's processes, sampled once a look and shared by agent
   * detection and ports (`proc-table.ts`). Belongs to whoever polls; without
   * one a look takes a whole sample of its own.
   */
  sampler?: ProcessSampler | undefined
  /** Whose processes are read fresh every look: the window's own pid, and its lanes'. */
  follow?: readonly number[] | undefined
  processes?: () => Promise<{ processes: AgentProcess[]; warnings: string[] }>
}

interface ProjectRef {
  name: string
  root: string
  brief: string | null
}

type Located = AgentSignal & { cwd: string }

export async function collectStatus(opts: StatusOptions): Promise<Workspace> {
  const warnings: string[] = []
  try {
    return await collect(opts, warnings)
  } catch (err) {
    warnings.push(`status: unexpected error: ${err instanceof Error ? err.message : String(err)}`)
    return {
      generatedAt: new Date(opts.now).toISOString(),
      projects: [],
      elsewhere: [],
      warnings,
    }
  }
}

/**
 * The same look, for whoever keeps the last one that could: a look that went
 * wrong throws rather than answering with a workspace that has nothing in it,
 * so it can be answered with what was seen before instead of with nothing.
 */
export async function lookAtStatus(opts: StatusOptions): Promise<Workspace> {
  return collect(opts, [])
}

async function collect(opts: StatusOptions, warnings: string[]): Promise<Workspace> {
  const { now } = opts
  const liveness = opts.liveness ?? noLanes
  const projects = await resolveProjects(opts, warnings)
  // Whose the commits with no trailer are. One that cannot be read is said, and they are nobody's.
  const recorded = await readAttribution(opts.tadeHome).then(
    (read) => read.commits,
    (err: Error) => {
      warnings.push(`status: whose commits are could not be read: ${err.message}`)
      return new Map<string, string>()
    },
  )
  // One look at the machine's processes, whatever else is wanted from it: it
  // proves a quiet agent alive, and ports and Tade's own use read the same sample.
  //
  // Beside it, every project's worktree list and base branch: three spawns a
  // project that a warm beat asks even when the gate asks nothing else, and
  // awaited one project at a time they were the whole of a beat — nine
  // projects, twenty-seven spawns in a row, 650 ms at load 5 and seconds at
  // load 20, which is how late a task's new state was drawn here and on every
  // machine linked to this one. Through the pool, and all read before any
  // project's worktrees are probed, so `GIT_POOL` is still the whole of it;
  // with a `projectGate`, a project whose refs did not move asks nothing.
  const [{ sampled, sessions }, heads] = await Promise.all([
    (async () => {
      const sampled = opts.processes
        ? undefined
        : await (opts.sampler ?? newProcessSampler()).sample({
            roots: opts.follow ?? [],
            pin: isAgentOrServer,
            now,
          })
      const procs = await (
        opts.processes ?? (() => listAgentProcesses(sampled ? { sampled } : {}))
      )()
      warnings.push(...procs.warnings)
      // Sessions started outside Tade were read out of other programs' transcripts once; every
      // agent is Tade's own now, so there are none to find.
      const sessions: Located[] = []
      return { sampled, sessions }
    })(),
    pooled(projects, GIT_POOL, (ref) =>
      opts.projectGate ? opts.projectGate.look(ref.root, now) : askProject(ref.root),
    ),
  ])
  const claimed = new Set<Located>()

  const out: Project[] = []
  for (const [i, ref] of projects.entries()) {
    const tasks: Task[] = []
    const { list, base } = heads[i]!
    if ('error' in list) {
      warnings.push(`${ref.name}: ${ref.root}: ${list.error.split('\n')[0]}`)
      out.push({ ...ref, tasks, untracked: [] })
      continue
    }
    if (base === null) warnings.push(`${ref.name}: no base branch (main/master) found`)

    // Every task file this project has, read once: they are all in Tade's own
    // home now, whether the task works in a worktree of its own or beside the
    // others in the checkout, so there is one place to look rather than two.
    const files = await taskFilesOf(opts.tadeHome, ref, warnings, opts.whose)
    const used = new Set<string>()
    const named = new Map(
      [...files].flatMap(([folder, file]) =>
        file?.branch ? [[file.branch, folder] as const] : [],
      ),
    )
    const candidates: Candidate[] = []
    for (const wt of list) {
      // A `tade/*` branch, or a worktree with no branch at all: an agent that
      // has not changed anything yet has nothing to name one after.
      // One made with no attribution is known by its task file instead.
      const said = wt.branch?.startsWith(TASK_BRANCH_PREFIX)
      if (wt.branch ? !said && !keptFor(named, ref.name, wt) : wt.bare) continue
      const one = candidateOf(ref, wt, warnings, { files, used, named })
      if (one) candidates.push(one)
    }
    // Looking is what takes the time, and no worktree's look depends on
    // another's, so they go several at a time — bounded by `GIT_POOL`.
    // Everything after them is in order again, because claiming a session and
    // taking a task folder are first-come.
    const looks = await pooled(candidates, GIT_POOL, async (one) =>
      probeOf(one, base, opts, touchedMark((await liveness.wrote?.(one.id)) ?? []), recorded),
    )
    for (const [i, one] of candidates.entries()) {
      tasks.push(await buildTask(ref, one, looks[i]!, opts, liveness, sessions, claimed, warnings))
    }
    tasks.push(...(await sharedTasks(ref, opts, liveness, warnings, { files, used })))
    tasks.push(...(await sweptTasks(ref, opts, liveness, warnings, { files, used })))
    for (const [folder, file] of files) {
      if (used.has(folder) || file?.workspace === 'checkout') continue
      // A task whose worktree somebody took away by hand: its folder is all
      // that is left of it, and saying so is what stops it being a task that
      // simply vanished.
      warnings.push(
        `${ref.name}/${folder}: no worktree of its own any more; its files are in ${join(projectDir(opts.tadeHome, ref.name), 'tasks', folder)}`,
      )
    }

    const inRepo = list.map((w) => w.path)
    const untracked = sessions.filter(
      (s) => !claimed.has(s) && inRepo.some((p) => within(s.cwd, p)) && isLive(s, now),
    )
    for (const s of untracked) claimed.add(s)
    tasks.sort((a, b) => cmp(a.id, b.id))
    // What its live work would collide over, out of what was just looked at.
    const forecast = await forecastConflicts({
      root: ref.root,
      tasks,
      base,
      wrote: async (task) => (await liveness.wrote?.(task)) ?? [],
      pool: GIT_POOL,
      held: opts.conflicts,
    })
    warnings.push(...forecast.warnings)
    out.push({
      ...ref,
      tasks,
      untracked: untracked.sort(bySession),
      conflicts: forecast.conflicts,
    })
  }

  if (opts.ports) await withPorts(out, warnings, now, opts.portsHeld, sampled)
  const elsewhere = sessions.filter((s) => !claimed.has(s) && isLive(s, now)).sort(bySession)
  out.sort((a, b) => cmp(a.name, b.name))
  return {
    generatedAt: new Date(now).toISOString(),
    projects: out,
    elsewhere,
    warnings: [...new Set(warnings)].sort(),
  }
}

/** Each live lane's listening ports, on a copy of the lane; left absent where the look could not be made. */
async function withPorts(
  projects: Project[],
  warnings: string[],
  now: number,
  held: PortsHeld | undefined,
  sampled: Sampled | undefined,
): Promise<void> {
  const tasks = projects.flatMap((p) => p.tasks)
  const live = (lane: Lane) => (lane.alive && lane.pid !== null ? lane.pid : null)
  const pids = tasks.flatMap((t) => t.lanes.flatMap((lane) => live(lane) ?? []))
  const looked = await portsFor([...new Set(pids)], now, held, sampled ? { sampled } : {})
  warnings.push(...looked.warnings)
  const found = looked.ports
  if (!found) return
  for (const task of tasks) {
    task.lanes = task.lanes.map((lane) => {
      const ports = found.get(live(lane) ?? -1)
      return ports ? { ...lane, ports } : lane
    })
  }
}

/** A worktree that is a task, and the task file that said so. */
interface Candidate {
  wt: WorktreeEntry
  id: string
  tf: TaskFile | null
}

/**
 * Two ways to the task file, because a worktree is found by git and the file
 * is filed under the task's id. The branch says which task it is; where the
 * branch cannot — a worktree Tade opened detached, which has none yet — the
 * folder Tade made it in is named after the task and says the same thing.
 */
function taskGuesses(project: string, branch: string, path: string): string[] {
  const here = basename(path)
  return [
    branch ? `${project}/${branch.slice(TASK_BRANCH_PREFIX.length).replaceAll('/', '-')}` : '',
    here.startsWith(`${project}-`) ? `${project}/${here.slice(project.length + 1)}` : '',
    `${project}/${here}`,
  ]
}

/** Which task folder a worktree on this branch is found by, of those `has` says are there. */
export function taskFolderOf(
  project: string,
  branch: string,
  path: string,
  has: (folder: string) => boolean,
): { guess: string; folder: string } | undefined {
  return taskGuesses(project, branch, path)
    .filter((one) => one !== '')
    .map((one) => ({ guess: one, folder: taskFolder(one) }))
    .find((one) => has(one.folder))
}

/**
 * The task folder a worktree on a branch that does not say so belongs to: by
 * the branch its task file keeps, or, where that was renamed under it, by the
 * folder Tade made it in.
 */
function keptFor(
  named: ReadonlyMap<string, string>,
  project: string,
  wt: WorktreeEntry,
): string | undefined {
  const here = basename(wt.path)
  return (
    named.get(wt.branch ?? '') ??
    [...named.values()].find((folder) => here === `${project}-${folder}`)
  )
}

/**
 * Which task a worktree is, read off the task files already in hand.
 *
 * No I/O, and deliberately before any: working out which task a worktree is
 * has to happen in order, because two worktrees can guess at the same folder
 * and the first one has it — while looking at them wants to happen several at
 * a time. Separating the two is what makes the bounded pool safe.
 */
function candidateOf(
  ref: ProjectRef,
  wt: WorktreeEntry,
  warnings: string[],
  own: {
    files: Map<string, TaskFile | null>
    used: Set<string>
    named: ReadonlyMap<string, string>
  },
): Candidate | null {
  const branch = wt.branch ?? ''
  const guesses = taskGuesses(ref.name, branch, wt.path)
  const kept = branch.startsWith(TASK_BRANCH_PREFIX) ? undefined : keptFor(own.named, ref.name, wt)
  const found = kept
    ? { guess: `${ref.name}/${kept}`, folder: kept }
    : taskFolderOf(ref.name, branch, wt.path, (folder) => own.files.has(folder))
  // A folder whose file would not read is still a task: it is one somebody has
  // to fix, and dropping it would make it a task that never existed.
  const tf = found ? (own.files.get(found.folder) ?? null) : null
  if (found) own.used.add(found.folder)

  // Without a branch, only Tade's own record says this worktree is a task.
  if (!branch && !tf) return null

  // The id the task was made with, which never changes: a branch can be given
  // a name after the fact, and an agent's lanes and session are keyed by this.
  const id = tf?.id?.startsWith(`${ref.name}/`) ? tf.id : (found?.guess ?? guesses[0] ?? '')
  if (!TaskId.safeParse(id).success) {
    warnings.push(`${ref.name}: branch ${branch} does not make a valid task id`)
    return null
  }

  if (!found && !wt.prunable) return null // a tade/* branch without a task
  if (wt.prunable) warnings.push(`${id}: worktree directory is missing`)
  return { wt, id, tf }
}

/**
 * One worktree's git facts.
 *
 * Never throws, which the pool makes worth saying: a rejection here would
 * take the whole fan-out with it, and `collectStatus`'s last-resort catch
 * answers with an empty world — thirteen tasks reported as none because one
 * worktree misbehaved.
 */
async function probeOf(
  one: Candidate,
  base: BaseRef | null,
  opts: StatusOptions,
  touched: string,
  recorded: ReadonlyMap<string, string>,
): Promise<GitProbeResult> {
  try {
    return await probeGit(one.wt.path, {
      baseRef: base?.ref ?? null,
      baseOid: base?.oid ?? null,
      taskBase: one.tf?.base,
      task: one.id,
      recorded,
      pr: opts.pr,
      gate: opts.gate,
      now: opts.now,
      touched,
    })
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    const said = `git probe failed: ${why.split('\n')[0]}`
    // A probe that threw could not look; only a worktree git says has gone is missing.
    return {
      snapshot: null,
      warnings: [`${one.id}: ${said}`],
      ...(one.wt.prunable ? {} : { unread: said }),
    }
  }
}

async function buildTask(
  ref: ProjectRef,
  one: Candidate,
  g: GitProbeResult,
  opts: StatusOptions,
  liveness: LivenessProbe,
  sessions: Located[],
  claimed: Set<Located>,
  warnings: string[],
): Promise<Task> {
  const { wt, id, tf } = one
  const branch = wt.branch ?? ''
  warnings.push(...g.warnings)

  const mine = sessions.filter((s) => within(s.cwd, wt.path))
  for (const s of mine) claimed.add(s)
  const held = await liveness.lanes(id)
  // An agent Tade is running whose harness also writes a transcript is found
  // twice: once as the run, once as a session. It is one agent.
  const running = new Set(
    held.flatMap((signal) => (signal.conversation ? [signal.conversation] : [])),
  )
  const agents: AgentSignal[] = [
    ...held,
    ...mine.filter((s) => !running.has(s.sessionId)).map(stripCwd),
  ]

  const refused = await refusedOf(liveness, id, warnings)
  const stuck = await stuckOf(liveness, id, warnings)
  const derived = deriveState({
    now: opts.now,
    parked: tf?.parked ?? false,
    git: g.snapshot,
    ...(g.unread !== undefined ? { unread: g.unread } : {}),
    ...(refused ? { refused } : {}),
    ...(stuck ? { stuck } : {}),
    agents,
    // Only counts for the commit it ran against; anything older is unknown.
    tests: await verifiedAt(wt.path, g.snapshot?.head ?? null, {
      name: ref.name,
      root: wt.path,
      records: recordsDir(opts.tadeHome, ref.name, id),
      test: answersFor(opts.config, ref.name).test_command,
      chosen: checksFor(opts.config, ref.name).run_here,
    }),
  })

  return {
    id,
    project: ref.name,
    intent_spoken: tf?.intent_spoken ?? '',
    branch,
    ...(tf?.title ? { title: tf.title } : {}),
    ...(tf && tf.links.length > 0 ? { links: tf.links } : {}),
    ...(tf?.by ? { by: tf.by } : {}),
    ...(tf?.parked ? { parked: true } : {}),
    ...(tf?.done ? { done: tf.done } : {}),
    ...(tf?.produces ? { produces: tf.produces } : {}),
    ...(tf?.start ? { start: tf.start } : {}),
    ...(tf?.needs?.length ? { needs: tf.needs } : {}),
    ...(tf?.effort ? { effort: tf.effort } : {}),
    ...(tf?.port !== undefined ? { port: tf.port } : {}),
    ...sizeOf(tf),
    ...(tf?.persona ? { persona: tf.persona.name } : {}),
    ...(tf?.harness ? { harness: tf.harness } : {}),
    ...(await setupEndedIn(opts.tadeHome, id, tf, warnings)),
    worktree: wt.path,
    created: tf ? tf.created.toISOString() : '',
    ...derived,
    git: g.snapshot,
    agents: agents.sort((a, b) => cmp(a.sessionId, b.sessionId)),
    // This reported an empty list while Tade was tracking lanes the
    // whole time, so `tade status --json` never showed anything to attach to.
    lanes: (await liveness.records?.(id)) ?? [],
  }
}

/**
 * The tasks working in the project's own checkout, side by side: each is a
 * folder under its project in Tade's home. Their git facts are the checkout's,
 * shared, so their state is their agent's — never the files, which are
 * everyone's.
 */
async function sharedTasks(
  ref: ProjectRef,
  opts: StatusOptions,
  liveness: LivenessProbe,
  warnings: string[],
  own: { files: Map<string, TaskFile | null>; used: Set<string> },
): Promise<Task[]> {
  const folders = [...own.files]
    .filter(([folder, file]) => !own.used.has(folder) && file?.workspace === 'checkout')
    .map(([folder]) => folder)
  if (folders.length === 0) return []
  // Every agent in the checkout writes to the same tree, so a write by any of
  // them is a reason to look at it again.
  const wrote = await Promise.all(
    folders.map(async (folder) => {
      const tf = own.files.get(folder)
      const id = tf?.id?.startsWith(`${ref.name}/`) ? tf.id : `${ref.name}/${folder}`
      return (await liveness.wrote?.(id)) ?? []
    }),
  )
  const g = await probeGit(ref.root, {
    baseRef: null,
    pr: opts.pr,
    gate: opts.gate,
    now: opts.now,
    touched: touchedMark(wrote.flat()),
  })
  warnings.push(...g.warnings)
  const out: Task[] = []
  for (const folder of folders) {
    const tf = own.files.get(folder)
    if (!tf) continue
    own.used.add(folder)
    const id = tf.id?.startsWith(`${ref.name}/`) ? tf.id : `${ref.name}/${folder}`
    if (!TaskId.safeParse(id).success || taskFolder(id) !== folder) {
      warnings.push(`${ref.name}: tasks/${folder} does not name a task`)
      continue
    }
    const agents = await liveness.lanes(id)
    const refused = await refusedOf(liveness, id, warnings)
    const stuck = await stuckOf(liveness, id, warnings)
    const derived = deriveState({
      now: opts.now,
      parked: tf.parked,
      git: g.snapshot,
      ...(g.unread !== undefined ? { unread: g.unread } : {}),
      ...(refused ? { refused } : {}),
      ...(stuck ? { stuck } : {}),
      agents,
      tests: 'unknown',
      shared: true,
    })
    out.push({
      id,
      project: ref.name,
      intent_spoken: tf.intent_spoken,
      branch: g.snapshot?.branch ?? '',
      ...(tf.title ? { title: tf.title } : {}),
      ...(tf.links.length > 0 ? { links: tf.links } : {}),
      ...(tf.by ? { by: tf.by } : {}),
      ...(tf.parked ? { parked: true } : {}),
      ...(tf.done ? { done: tf.done } : {}),
      ...(tf.produces ? { produces: tf.produces } : {}),
      ...(tf.start ? { start: tf.start } : {}),
      ...(tf.needs?.length ? { needs: tf.needs } : {}),
      ...(tf.effort ? { effort: tf.effort } : {}),
      ...sizeOf(tf),
      ...(tf.persona ? { persona: tf.persona.name } : {}),
      ...(tf.harness ? { harness: tf.harness } : {}),
      // A boxed agent's task is in the checkout and readies its box with a setup (`Workbench.readyBox`).
      ...(await setupEndedIn(opts.tadeHome, id, tf, warnings)),
      workspace: 'checkout',
      worktree: ref.root,
      created: tf.created.toISOString(),
      ...derived,
      git: g.snapshot,
      agents: agents.sort((a, b) => cmp(a.sessionId, b.sessionId)),
      lanes: (await liveness.records?.(id)) ?? [],
    })
  }
  return out
}

/**
 * The finished tasks whose worktree the disk sweep took, their branch merged
 * and kept (`TaskFile.swept`): still tasks, merged, with nothing to look at in
 * git — never a worktree gone missing. One whose worktree is there again is
 * the worktree's, and was claimed by it already.
 */
async function sweptTasks(
  ref: ProjectRef,
  opts: StatusOptions,
  liveness: LivenessProbe,
  warnings: string[],
  own: { files: Map<string, TaskFile | null>; used: Set<string> },
): Promise<Task[]> {
  const out: Task[] = []
  for (const [folder, tf] of own.files) {
    if (own.used.has(folder) || !tf?.swept || tf.workspace === 'checkout') continue
    const id = tf.id?.startsWith(`${ref.name}/`) ? tf.id : `${ref.name}/${folder}`
    if (!TaskId.safeParse(id).success || taskFolder(id) !== folder) {
      warnings.push(`${ref.name}: tasks/${folder} does not name a task`)
      continue
    }
    own.used.add(folder)
    const agents = await liveness.lanes(id)
    const derived = deriveState({
      now: opts.now,
      parked: tf.parked,
      git: null,
      swept: true,
      agents,
      tests: 'unknown',
    })
    out.push({
      id,
      project: ref.name,
      intent_spoken: tf.intent_spoken,
      branch: tf.swept.branch,
      ...(tf.title ? { title: tf.title } : {}),
      ...(tf.links.length > 0 ? { links: tf.links } : {}),
      ...(tf.by ? { by: tf.by } : {}),
      ...(tf.parked ? { parked: true } : {}),
      ...(tf.done ? { done: tf.done } : {}),
      ...(tf.produces ? { produces: tf.produces } : {}),
      ...(tf.effort ? { effort: tf.effort } : {}),
      ...(tf.port !== undefined ? { port: tf.port } : {}),
      ...sizeOf(tf),
      ...(tf.persona ? { persona: tf.persona.name } : {}),
      ...(tf.harness ? { harness: tf.harness } : {}),
      workspace: 'worktree',
      worktree: tf.swept.worktree,
      created: tf.created.toISOString(),
      ...derived,
      git: null,
      agents: agents.sort((a, b) => cmp(a.sessionId, b.sessionId)),
      lanes: (await liveness.records?.(id)) ?? [],
    })
  }
  return out
}

// Read once for as long as it stays the same file, as a task file is: a stat a beat.
const endings = new KeptFile<SetupEnded | null>(setupEndedFrom)

/**
 * How a task's setup ended, as its worktree's lane wrote it beside its log, or
 * whatever readied its box did (`SETUP_ENDED`). Asked only of a task whose
 * file names a setup, so a beat stats nothing for the rest; one still running,
 * or never run, has no file.
 */
async function setupEndedIn(
  home: string,
  id: string,
  tf: TaskFile | null | undefined,
  warnings: string[],
): Promise<{ setup?: SetupEnded }> {
  if (!tf?.setup) return {}
  try {
    const ended = (await endings.read(join(taskDir(home, id), SETUP_ENDED)))?.value ?? null
    return ended ? { setup: ended } : {}
  } catch (err) {
    // Could not look, which is not "it finished": said, and the rest of the task stands.
    warnings.push(
      `${id}: how its setup ended could not be read: ${err instanceof Error ? err.message : String(err)}`,
    )
    return {}
  }
}

/**
 * Every task file a project has, by the folder it is in: one read of Tade's
 * own home rather than one read per worktree, and the one place a task file
 * can be.
 *
 * A folder that will not read is named rather than passed over — a task whose
 * file is broken is a task somebody has to fix, and silence would make it a
 * task that never existed.
 */
async function taskFilesOf(
  home: string,
  ref: ProjectRef,
  warnings: string[],
  whose?: { user: string; owner: boolean },
): Promise<Map<string, TaskFile | null>> {
  const root = join(projectDir(home, ref.name), 'tasks')
  let folders: string[]
  try {
    folders = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    // A project Tade has not made a task in yet: no folder, and nothing wrong.
    return new Map()
  }
  const out = new Map<string, TaskFile | null>()
  for (const folder of folders.sort()) {
    const read = await readTaskFileAt(join(root, folder, 'task.yaml'))
    if (read.kind === 'absent') continue
    // Being removed: asked for, past its refusals and going (`removing`), so it
    // is no longer a task to list — a look taken between git taking its
    // worktree and its folder going listed it once more, as broken.
    if (read.kind === 'ok' && read.value.removing) continue
    // A folder that will not read is kept as a folder with nothing in it: the
    // task is still there, and saying nothing would lose it.
    if (read.kind === 'invalid') {
      warnings.push(`${ref.name}: tasks/${folder}/task.yaml: ${read.error}`)
    }
    // Somebody else's task on a server with users is not this look's to say:
    // their own Tade reads it. One that will not read is said to the owner's.
    if (whose && !isWhose(read.kind === 'ok' ? read.value : null, whose)) continue
    out.set(folder, read.kind === 'ok' ? read.value : null)
  }
  return out
}

/**
 * Whether a task is this user's to look at: filed as theirs, or — for the
 * owner — filed as nobody's, which is every task a local Tade ever made. One
 * whose file will not read is the owner's to fix.
 */
export function isWhose(
  task: Pick<TaskFile, 'for'> | null,
  whose: { user: string; owner: boolean },
): boolean {
  const filed = task?.for
  return filed === undefined ? whose.owner : filed === whose.user
}

async function resolveProjects(opts: StatusOptions, warnings: string[]): Promise<ProjectRef[]> {
  const configured = Object.entries(opts.config.projects).map(([name, p]) => ({
    name,
    root: expandHome(p.root),
    brief: p.brief ?? null,
  }))
  if (configured.length > 0 || !opts.cwd) return configured

  // No projects configured: the repo we're standing in is the project.
  const r = await git(opts.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!r.ok) {
    warnings.push('no projects configured and not inside a git repository')
    return []
  }
  const root = dirname(r.stdout.trim())
  const name =
    basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+/, '') || 'repo'
  return [{ name, root, brief: null }]
}

function stripCwd({ cwd: _cwd, ...rest }: Located): AgentSignal {
  return rest
}

function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const bySession = (a: Located, b: Located) => cmp(a.sessionId, b.sessionId)

/**
 * Why a task's model calls are refused, where its liveness can say. Status
 * never throws, so a look that could not be had is a warning, never a task
 * whose calls are fine.
 */
async function refusedOf(
  liveness: LivenessProbe,
  id: TaskId,
  warnings: string[],
): Promise<string | null> {
  try {
    return (await liveness.refused?.(id)) ?? null
  } catch (err) {
    warnings.push(
      `${id}: whether its model calls are refused could not be read: ${err instanceof Error ? err.message : String(err)}`,
    )
    return null
  }
}

/**
 * Why a task's agent cannot get on — a cap Tade holds it to, a conversation that cannot be resumed —
 * where its liveness can say. A look that could not be had is a warning, never a task that is fine.
 */
async function stuckOf(
  liveness: LivenessProbe,
  id: TaskId,
  warnings: string[],
): Promise<string | null> {
  try {
    return (await liveness.stuck?.(id)) ?? null
  } catch (err) {
    warnings.push(
      `${id}: whether its agent is stuck could not be read: ${err instanceof Error ? err.message : String(err)}`,
    )
    return null
  }
}
