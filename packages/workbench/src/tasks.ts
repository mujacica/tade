import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import {
  answersFor,
  type Config,
  type DoneRule,
  expandHome,
  type KeptWork,
  needsOf,
  needsProblem,
  type PrepareConfig,
  producesPath,
  producesProblem,
  projectDir,
  recordedBranches,
  type Setup,
  type StartCondition,
  TASK_BRANCH_PREFIX,
  type TaskFile,
  TaskId,
  type TaskKind,
  type TaskPersona,
  type TaskSize,
  type TaskSource,
  taskDir,
  taskDocumentsDir,
  type WorktreePort,
} from '@tade/core'
import { readTaskFileAt } from '@tade/core/task-file-read'
import { git, parseStatusV2, resolveBase } from '@tade/status'
import { parse as parseYaml, stringify } from 'yaml'
import type { EventStore } from './events.ts'
import { keepWork, keptWork, letGoUnless, readKept } from './kept.ts'
import { oneAtATime } from './one-at-a-time.ts'
import { ensureWorktreePort, withWorktreePort } from './ports.ts'
import { type Prepared, prepareWorktree } from './prepare.ts'
import { inScope, type ScheduleScope } from './schedules.ts'
import { aloneOn, rewriteTaskFile, updateTaskFile } from './task-file-write.ts'

export { aloneOn, rewriteTaskFile } from './task-file-write.ts'

// Task lifecycle: where the work happens, and the sentence you said when you
// started. A task works either in the project's own checkout, beside other
// agents, or in a worktree and branch of its own. Creating a task is the only
// thing here that writes into a user's repository at all — a worktree and a
// branch, both git's own — so it refuses anything it cannot do safely.
//
// A task's own files are not in the repository and never were the project's:
// they live in Tade's home, one folder per task under its project
// (`taskDir`), whichever way the task works. That is why a worktree can be
// reset, merged onto or thrown away without Tade's record of the task going
// with it, and why nothing here has to be ignored, excluded or settled after
// a conflict.

/** Where a task's own file is: in Tade's home, under its project. */
export function taskFilePath(home: string, id: string): string {
  return join(taskDir(home, id), 'task.yaml')
}

/** Where a task's context is, whether or not it has one. */
export function taskContextPath(home: string, id: string): string {
  return join(taskDir(home, id), 'context.md')
}

export { TASK_BRANCH_PREFIX }

export interface CreateTaskOptions {
  /** Tade's home: where the task's own files go, outside the repository. */
  home: string
  /** Project name, used for the task id. */
  project: string
  /** Repository root the worktree is created from. */
  root: string
  /** Task name: the branch becomes `tade/<slug>`. */
  slug: string
  /** What you said, stored verbatim. Nothing else can reconstruct it. */
  intent: string
  /** Directory that holds task worktrees. */
  worktreeRoot: string
  /** Defaults to the repository's own base branch. */
  base?: string
  /**
   * Start without a branch: the worktree is on the base commit, detached, and
   * `nameTask` gives it a branch when there is work to name. An agent opened
   * to look around leaves no `tade/*` branch behind.
   */
  detached?: boolean
  /** Its branch may not say Tade made it (`noAttributionFor`): named without `tade/`, and kept in its file. */
  noAttribution?: boolean
  /** What the agent should know before it starts, written beside the task file. */
  context?: string
  /** Where the work came from, kept with the task. */
  links?: readonly { title: string; url: string }[]
  /**
   * `checkout`: the agent works in the project's own checkout, beside any
   * others, on the branch it is on. `worktree` (unless said): a worktree of
   * its own.
   */
  workspace?: 'checkout' | 'worktree'
  /** The change this is one repository's share of, by its slug. */
  effort?: string
  /**
   * The branch whose two machines' copies it brings together (`mergeProposal`):
   * its push is that branch, never a review, whatever the project's `push` says.
   */
  merges?: string
  /** The harness its agent runs in, when it is not the route's. */
  harness?: string
  /** Who asked for it: kept in the task file, as `TaskOrigin` says it. */
  by?: string
  /**
   * The user of a Tade Server it is for (`TaskFile.for`), where that is not
   * its owner: whose Tade runs it, whose notes its agent is told.
   */
  for?: string
  /** How it counts as finished, kept in the task file. */
  done?: DoneRule
  /**
   * The document it produces rather than a change to the code, as a name in the
   * task's documents folder. Refused where it would be a path out of that folder.
   */
  produces?: string
  /** What kind of work it is (`TASK_KINDS`, design §5.1): kept only when it is not `change`. */
  kind?: TaskKind
  /** The size chosen for it, whose route sits between the project's and its role's. */
  size?: TaskSize
  /** Where the ask was heard, where who made it does not say (`TaskFile.via`, `workers.sources`). */
  via?: TaskSource
  /** The persona its agent is told as, snapshotted once (`TaskFile.persona`, `personaByOrigin`). */
  persona?: TaskPersona
  /** When it starts, for queued work: kept in the task file until it does. */
  start?: StartCondition
  /** The labels a machine must carry to run it (`TaskFile.needs`); refused here unless each is one. */
  needs?: readonly string[]
  /**
   * Made parked: work this queue must never start by rule — what a schedule
   * or a template made, and once queued work on its way to another machine (a
   * plan's `machine`) — which stays here, parked and said, until somebody
   * starts it.
   */
  parked?: boolean
  /** The project's own answer about preparing a new worktree, over what it says (`prepare.ts`). */
  prepare?: PrepareConfig | undefined
  now?: Date
}

/** Names a project's shared branch goes by, never a task's even where the project has none. */
const SHARED_NAMES: ReadonlySet<string> = new Set(['main', 'master', 'trunk', 'head'])

/**
 * A branch name for a task that does not say Tade made it: what the work is
 * called, or the first number after it that nobody has. A plain name is one
 * anybody may have used, so it is looked for on every remote here and among
 * the names kept for other tasks too: a push to it must reach nobody's branch.
 */
export async function freeBranch(
  home: string,
  project: string,
  root: string,
  slug: string,
): Promise<string> {
  const refs = await git(root, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads/',
    'refs/remotes/',
  ])
  if (!refs.ok)
    throw new Error(`git could not list the branches of ${root}: ${firstLine(refs.stderr)}`)
  const taken = new Set((await recordedBranches(home, project)).keys())
  for (const ref of refs.stdout.split('\n')) {
    const name = ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, '')
    // A branch and a folder of branches cannot share a name.
    for (let at = name.length; at > 0; at = name.lastIndexOf('/', at - 1))
      taken.add(name.slice(0, at))
  }
  for (let n = 1; n <= 50; n++) {
    const name = n === 1 ? slug : `${slug}-${n}`
    if (!taken.has(name) && !SHARED_NAMES.has(name)) return name
  }
  throw new Error(`every branch like ${slug} is taken`)
}

/** Keep a task's branch in its file where its name does not say whose it is, and only then. */
export async function keepBranch(home: string, task: string, branch: string): Promise<void> {
  // Never the branch everybody's work lands on, which a worktree may be put on by hand:
  // what is kept here is what is pushed as the task's.
  if (SHARED_NAMES.has(branch)) return
  const plain = !branch.startsWith(TASK_BRANCH_PREFIX)
  if (!plain && !(await readTaskFile(home, task))?.branch) return
  await updateTaskFile(taskFilePath(home, task), (file) => {
    if (plain) file.branch = branch
    else delete file.branch
  })
}

/** A created task's git facts. The task *model* lives in @tade/core. */
export interface TaskWorktree {
  id: string
  project: string
  branch: string
  /** Where the agent works: the checkout itself, or the task's worktree. */
  worktree: string
  /** Commit the task branched from, so a later fast-forward merge is detectable. */
  base: string
  baseRef: string
  workspace: 'checkout' | 'worktree'
  prepared?: Prepared
}

export interface RemoveTaskOptions {
  /** Tade's home: where the task's own folder is. */
  home: string
  root: string
  worktree: string
  branch: string
  /** The task's id: whose folder to take away, and what says it shares the checkout. */
  task?: string
  /** Remove even with uncommitted or unmerged work. */
  force?: boolean
  /** The copy a removal begun before had made already, or empty where it had nothing to keep. */
  kept?: string
}

export type RemoveResult =
  | {
      removed: true
      branchDeleted: boolean
      /** The commits of its own local main lacks, in a sentence (`Workbench.offMainSaid`). */
      offMain?: string
      /** What was kept of it because main did not have it (`kept.ts`); absent where there was nothing. */
      kept?: KeptWork
    }
  | { removed: false; reason: string }

const SLUG = /^[a-z0-9][a-z0-9._-]*$/

export async function createTask(opts: CreateTaskOptions): Promise<TaskWorktree> {
  if (!SLUG.test(opts.slug)) {
    throw new Error(`invalid task name "${opts.slug}": use lowercase letters, digits, - . _`)
  }
  const id = `${opts.project}/${opts.slug}`
  if (!TaskId.safeParse(id).success) throw new Error(`invalid task id: ${id}`)
  // Refused here rather than at any one caller: this is the only write path
  // into a repository, so the window, the orchestrator and a plan all get the
  // same answer about a document that would not survive its task.
  const bad = opts.produces === undefined ? null : producesProblem(opts.produces)
  if (bad) throw new Error(`${id} cannot produce that: ${bad}`)
  // Here too, for the same reason: a need no machine could ever say it has
  // would hold the work for ever, and one with a colon ends a server's link.
  const unfit = opts.needs === undefined ? null : needsProblem(opts.needs)
  if (unfit) throw new Error(`${id} cannot need that: ${unfit}`)
  if (opts.workspace === 'checkout') return createSharedTask(opts, id)

  const plain = opts.noAttribution === true
  const branch = opts.detached
    ? ''
    : plain
      ? await freeBranch(opts.home, opts.project, opts.root, opts.slug)
      : `${TASK_BRANCH_PREFIX}${opts.slug}`
  if (branch && !plain) {
    const exists = await git(opts.root, [
      'rev-parse',
      '--verify',
      '--quiet',
      `refs/heads/${branch}`,
    ])
    if (exists.ok) throw new Error(`branch already exists: ${branch}`)
  }

  const baseRef = opts.base ?? (await resolveBase(opts.root))?.ref
  if (!baseRef) throw new Error(`no base branch found in ${opts.root}`)
  const baseSha = await git(opts.root, ['rev-parse', `${baseRef}^{commit}`])
  if (!baseSha.ok) throw new Error(`cannot resolve ${baseRef} in ${opts.root}`)
  const base = baseSha.stdout.trim()
  // The lock starts before the tree exists and ends after its file names the
  // port, so the next creator never looks between those two and misses it.
  return withWorktreePort(opts.home, id, async (port) => {
    const worktree = join(opts.worktreeRoot, `${opts.project}-${opts.slug}`)
    await mkdir(opts.worktreeRoot, { recursive: true })
    const added = await git(
      opts.root,
      branch
        ? ['worktree', 'add', '-b', branch, worktree, baseRef]
        : ['worktree', 'add', '--detach', worktree, baseRef],
      30_000,
    )
    if (!added.ok) throw new Error(`git worktree add failed: ${firstLine(added.stderr)}`)
    const prepared = {
      ...(await prepareWorktree({ root: opts.root, worktree, configured: opts.prepare })),
      port,
    }

    const task: TaskWorktree = {
      id,
      project: opts.project,
      branch,
      worktree,
      base,
      baseRef,
      workspace: 'worktree',
      prepared,
    }
    await writeOwnFiles(opts, task, prepared.setup)
    return task
  })
}

/**
 * A task's own files in Tade's home: its task file, what its agent reads first,
 * and the folder its document goes in — the same for a worktree and a checkout.
 */
async function writeOwnFiles(
  opts: CreateTaskOptions,
  task: TaskWorktree,
  setup?: Setup | null,
): Promise<void> {
  const dir = taskDir(opts.home, task.id)
  await writeTaskFile(
    join(dir, 'task.yaml'),
    task,
    opts.intent,
    opts.now ?? new Date(),
    opts.links ?? [],
    {
      by: opts.by,
      done: opts.done,
      produces: opts.produces?.trim(),
      kind: opts.kind,
      size: opts.size,
      via: opts.via,
      persona: opts.persona,
      start: opts.start,
      needs: opts.needs,
      parked: opts.parked,
      effort: opts.effort,
      merges: opts.merges,
      harness: opts.harness,
      for: opts.for,
      setup,
      port: task.prepared?.port,
    },
  )
  const context = contextDocument(opts.context ?? '', opts.links ?? [])
  if (context) await writeFile(join(dir, 'context.md'), context)
  await documentsFolderFor(opts)
}

/**
 * Make the folder a task's document goes in when the task says it produces
 * one, so its agent is never told to write into a folder that is not there.
 */
async function documentsFolderFor(opts: CreateTaskOptions): Promise<void> {
  if (opts.produces?.trim()) {
    await mkdir(taskDocumentsDir(opts.home, `${opts.project}/${opts.slug}`), { recursive: true })
  }
}

/**
 * A task in the project's own checkout: nothing in the repository changes at
 * all, only a folder of Tade's own saying what was asked. The branch is
 * whatever the checkout is on, and stays so.
 */
async function createSharedTask(opts: CreateTaskOptions, id: string): Promise<TaskWorktree> {
  const dir = taskDir(opts.home, id)
  if (existsSync(join(dir, 'task.yaml'))) throw new Error(`task already exists: ${id}`)
  const head = await git(opts.root, ['rev-parse', 'HEAD^{commit}'])
  if (!head.ok) throw new Error(`${opts.root} has no commit to work from yet`)
  const on = await git(opts.root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const branch = on.ok ? on.stdout.trim() : ''
  const task: TaskWorktree = {
    id,
    project: opts.project,
    branch,
    worktree: opts.root,
    base: head.stdout.trim(),
    baseRef: branch || head.stdout.trim(),
    workspace: 'checkout',
  }
  await mkdir(dir, { recursive: true })
  await writeOwnFiles(opts, task)
  return task
}

/**
 * What an agent reads before it starts: what it was told, then where the work
 * came from. Empty when there is nothing to say, so no file is written.
 */
export function contextDocument(
  context: string,
  links: readonly { title: string; url: string }[],
): string {
  const parts = [context.trim()]
  if (links.length > 0) {
    parts.push(
      ['## Links', '', ...links.map((link) => `- [${link.title}](${link.url})`)].join('\n'),
    )
  }
  const text = parts.filter((part) => part !== '').join('\n\n')
  return text ? `${text}\n` : ''
}

async function writeTaskFile(
  path: string,
  task: TaskWorktree,
  intent: string,
  now: Date,
  links: readonly { title: string; url: string }[],
  kept: Pick<
    CreateTaskOptions,
    | 'by'
    | 'done'
    | 'produces'
    | 'kind'
    | 'size'
    | 'via'
    | 'persona'
    | 'start'
    | 'needs'
    | 'effort'
    | 'merges'
    | 'harness'
    | 'parked'
    | 'for'
  > & {
    setup?: Setup | null | undefined
    port?: WorktreePort | undefined
  },
): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(
    path,
    stringify({
      id: task.id,
      project: task.project,
      // Verbatim: never paraphrased, never normalised.
      intent_spoken: intent,
      created: now.toISOString(),
      base: task.base,
      parked: kept.parked === true,
      ...(task.workspace === 'checkout' ? { workspace: 'checkout' } : {}),
      ...(task.workspace === 'worktree' &&
      task.branch !== '' &&
      !task.branch.startsWith(TASK_BRANCH_PREFIX)
        ? { branch: task.branch }
        : {}),
      ...(kept.port !== undefined ? { port: kept.port } : {}),
      ...(kept.effort ? { effort: kept.effort } : {}),
      ...(kept.merges ? { merges: kept.merges } : {}),
      ...(kept.harness ? { harness: kept.harness } : {}),
      ...(links.length > 0 ? { links: links.map(({ title, url }) => ({ title, url })) } : {}),
      ...(kept.by ? { by: kept.by } : {}),
      ...(kept.for ? { for: kept.for } : {}),
      ...(kept.done ? { done: kept.done } : {}),
      ...(kept.produces ? { produces: kept.produces } : {}),
      ...(kept.kind && kept.kind !== 'change' ? { kind: kept.kind } : {}),
      ...(kept.size ? { size: kept.size } : {}),
      ...(kept.via ? { via: kept.via } : {}),
      ...(kept.persona ? { persona: kept.persona } : {}),
      ...(kept.start ? { start: kept.start } : {}),
      ...(kept.needs?.length ? { needs: needsOf(kept.needs) } : {}),
      ...(kept.setup ? { setup: kept.setup } : {}),
    }),
  )
}

/**
 * Remove a task's worktree. Refuses when that would destroy work: uncommitted
 * changes, or commits that are not in the base branch yet.
 */
export async function removeTask(opts: RemoveTaskOptions): Promise<RemoveResult> {
  // A task sharing the checkout is only its folder: the work in the checkout is
  // everyone's, and the checkout itself is never removed.
  const own = opts.task ? taskDir(opts.home, opts.task) : ''
  if (own && resolve(opts.worktree) === resolve(opts.root)) {
    await rm(own, { recursive: true, force: true })
    return { removed: true, branchDeleted: false }
  }
  if (resolve(opts.worktree) === resolve(opts.root)) {
    return { removed: false, reason: `${opts.root} is the project's own checkout` }
  }
  if (!opts.force) {
    const status = await git(opts.worktree, [
      'status',
      '--porcelain=v2',
      '-z',
      '--branch',
      '--untracked-files=all',
    ])
    if (status.ok) {
      const dirty = parseStatusV2(status.stdout).paths
      if (dirty.length > 0) {
        return { removed: false, reason: `${dirty.length} uncommitted file(s) in ${opts.worktree}` }
      }
    }
    const baseRef = (await resolveBase(opts.root))?.ref
    // No branch means nothing was ever committed to one: only the worktree to check.
    if (baseRef && opts.branch) {
      const merged = await git(opts.root, ['merge-base', '--is-ancestor', opts.branch, baseRef])
      if (!merged.ok) {
        return { removed: false, reason: `${opts.branch} has commits not merged into ${baseRef}` }
      }
    }
  }

  // Past every refusal, and before git touches anything: what is left to do is
  // written down, so a Tade that stops half way finishes it when it next opens
  // (`finishRemovals`) — and status lists it no more from here (`removing`).
  if (!opts.task) return takeAway(opts)
  const task = opts.task
  await markRemoving(opts.home, task, opts)
  try {
    const result = await takeAway(opts)
    if (!result.removed) await unmarkRemoving(opts.home, task)
    return result
  } catch (err) {
    // Not removed after all: listed again, with why, rather than hidden for good.
    // One whose mark could not be taken off either says both.
    await unmarkRemoving(opts.home, task).catch((also: unknown) => {
      throw new Error(
        `${err instanceof Error ? err.message : String(err)}; and it could not be listed again: ${also instanceof Error ? also.message : String(also)}`,
      )
    })
    throw err
  }
}

/**
 * Each repository's worktree and branch removals, one at a time: git takes a
 * lock on its admin files and refs, and two removals at once in one repository
 * fail each other. Different repositories go side by side.
 */
const gitRemovals = {}

/**
 * The part of a removal that takes something away, its refusals passed: the
 * worktree, the task's folder, and the branch. A worktree already gone — a
 * removal finished on the next open after git had taken it — is let go of
 * rather than refused.
 *
 * What main lacks of it is kept before anything else (`kept.ts`): where that
 * cannot be done nothing is taken, and the answer says why.
 */
async function takeAway(opts: RemoveTaskOptions): Promise<RemoveResult> {
  const own = opts.task ? taskDir(opts.home, opts.task) : ''
  let copy: Awaited<ReturnType<typeof keepWork>>
  try {
    copy =
      opts.kept === undefined
        ? await keepWork(opts)
        : opts.kept === ''
          ? null
          : await readKept(opts.home, opts.task ?? null, opts.kept)
    // Written down, so a removal finished on the next open never takes a worktree
    // git had half deleted for what the agent left.
    if (opts.task && opts.kept === undefined) await markKept(opts.home, opts.task, copy?.id ?? '')
  } catch (err) {
    return {
      removed: false,
      reason: `its work could not be kept, so nothing was removed: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
  const deleted = await oneAtATime(gitRemovals, resolve(opts.root), async () => {
    // `--force` unconditionally: the refusals were Tade's, and passed.
    const removed = await git(opts.root, ['worktree', 'remove', '--force', opts.worktree], 30_000)
    if (!removed.ok) {
      if (existsSync(opts.worktree)) {
        const stays = copy !== null && (await letGoUnless(copy, opts.worktree))
        throw new Error(
          `git worktree remove failed: ${firstLine(removed.stderr)}${stays ? ` — its work is kept in ${copy?.path}` : ''}`,
        )
      }
      await git(opts.root, ['worktree', 'prune'])
    }
    if (!opts.branch) return false
    // -d refuses to delete unmerged work; -D is only reached when forced.
    return (await git(opts.root, ['branch', opts.force ? '-D' : '-d', opts.branch])).ok
  })
  if (own) await rm(own, { recursive: true, force: true })
  return { removed: true, branchDeleted: deleted, ...(copy ? { kept: keptWork(copy) } : {}) }
}

/** Write down which copy its removal made (`RemoveTaskOptions.kept`). */
async function markKept(home: string, task: string, id: string): Promise<void> {
  const path = taskFilePath(home, task)
  if (!existsSync(path)) return
  await updateTaskFile(path, (file) => {
    if (file.removing) file.removing = { ...file.removing, kept: id }
  })
}

/** Write down, in the task's file, that its removal has begun and what it takes away. */
async function markRemoving(home: string, task: string, opts: RemoveTaskOptions): Promise<void> {
  const path = taskFilePath(home, task)
  if (!existsSync(path)) return
  await updateTaskFile(path, (file) => {
    file.removing = {
      at: new Date().toISOString(),
      root: opts.root,
      worktree: opts.worktree,
      branch: opts.branch,
      force: opts.force === true,
    }
  })
}

async function unmarkRemoving(home: string, task: string): Promise<void> {
  const path = taskFilePath(home, task)
  if (!existsSync(path)) return
  await updateTaskFile(path, (file) => {
    delete file.removing
  })
}

/** A removal a Tade that stopped half way had begun, and the next one finished. */
export interface RemovalFinished {
  task: string
  root: string
  worktree: string
  branch: string
  forced: boolean
  kept?: KeptWork
}

/**
 * Finish every removal that was begun and not finished — Tade closed or was
 * killed between writing it down and taking the folder away — so no task is
 * left half removed: its worktree gone and its folder not, or the other way
 * round. Its refusals were passed when it began, so none is asked again. One
 * that cannot be finished is said and left for the next open.
 */
export async function finishRemovals(opts: {
  home: string
  config: Config
  log: Pick<EventStore, 'append'>
}): Promise<RemovalFinished[]> {
  const finished: RemovalFinished[] = []
  for (const project of Object.keys(opts.config.projects)) {
    const folders = await readdir(join(projectDir(opts.home, project), 'tasks')).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return []
        throw err
      },
    )
    for (const folder of folders.sort()) {
      const file = await readTaskFile(opts.home, `${project}/${folder}`)
      const removing = file?.removing
      if (!file || !removing) continue
      const task = file.id?.startsWith(`${project}/`) ? file.id : `${project}/${folder}`
      try {
        const req = {
          home: opts.home,
          task,
          root: removing.root,
          worktree: removing.worktree,
          branch: removing.branch,
          force: removing.force,
          ...(removing.kept === undefined ? {} : { kept: removing.kept }),
        }
        let kept: KeptWork | undefined
        if (resolve(req.worktree) === resolve(req.root)) await rm(taskDir(opts.home, task), FOLDER)
        else {
          const went = await takeAway(req)
          if (!went.removed) throw new Error(went.reason)
          kept = went.kept
        }
        const { root, worktree, branch, force: forced } = removing
        finished.push({ task, root, worktree, branch, forced, ...(kept ? { kept } : {}) })
      } catch (err) {
        await opts.log.append({
          type: 'warning',
          task,
          detail: {
            message: `${task}'s removal, begun before Tade last closed, could not be finished: ${err instanceof Error ? err.message : String(err)}`,
          },
        })
      }
    }
  }
  return finished
}

const FOLDER = { recursive: true, force: true } as const

/**
 * A branch name from what the work is called: `Fix the double charge on
 * retries!` becomes `fix-the-double-charge-on`. Short, because it is typed and
 * read far more often than it is written.
 */
export function branchSlug(title: string): string {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  let slug = ''
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word
    if (next.length > 40) break
    slug = next
  }
  return slug || 'work'
}

export interface NameTaskOptions {
  /** Tade's home: where the task's own file is. */
  home: string
  /** The task being named, so its file can be found. */
  task: string
  root: string
  worktree: string
  /** What the work is called. Falls back to the task's own name. */
  title: string
  /** Its branch may not say Tade made it (`noAttributionFor`). */
  noAttribution?: boolean
}

/**
 * Give an agent that started without a branch one, named for its work, where
 * it stands — uncommitted changes and any commits come along. The first free
 * name wins: a branch someone already has is never touched.
 */
export async function nameTask(opts: NameTaskOptions): Promise<string> {
  const current = await git(opts.worktree, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (current.ok && current.stdout.trim()) {
    const own = current.stdout.trim()
    if (opts.noAttribution) await keepBranch(opts.home, opts.task, own)
    return own
  }
  const slug = branchSlug(opts.title)
  for (let n = 1; n <= 50; n++) {
    const branch = opts.noAttribution
      ? await freeBranch(opts.home, opts.task.split('/')[0] ?? '', opts.root, slug)
      : `${TASK_BRANCH_PREFIX}${n === 1 ? slug : `${slug}-${n}`}`
    const taken = await git(opts.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    if (taken.ok) continue
    const made = await git(opts.worktree, ['switch', '-c', branch])
    if (!made.ok) throw new Error(`git switch -c ${branch} failed: ${firstLine(made.stderr)}`)
    await updateTaskFile(taskFilePath(opts.home, opts.task), (file) => {
      if (opts.noAttribution) file.branch = branch
      if (typeof file.title !== 'string' || file.title === '') file.title = opts.title
    })
    return branch
  }
  throw new Error(`every branch like ${TASK_BRANCH_PREFIX}${slug} is taken`)
}

/**
 * Say what an agent's work is called. A name you gave it replaces whatever was
 * there; a title taken from the first thing you asked only fills a blank.
 */
export async function setTitle(
  home: string,
  id: string,
  title: string,
  named: boolean,
): Promise<void> {
  const text = title.replace(/\s+/g, ' ').trim()
  if (!text) return
  await updateTaskFile(taskFilePath(home, id), (file) => {
    // A name a person chose is kept; any other is better replaced by a better one.
    if (named) {
      file.title = text
      file.title_named = true
    } else if (file.title_named !== true) {
      file.title = text
    }
  })
}

/**
 * What a task said it produces, as the detail of the line that says it
 * finished: nothing at all where it produces nothing, and otherwise the path
 * to read it at plus whether the file was actually there.
 *
 * The path is the resolved one (`producesPath`) and not the name off the task
 * file, because whoever is handed this has to be able to open it without
 * knowing which home or which task it came from — and because the folder it is
 * in is the only copy there is.
 *
 * On `task_done` rather than looked up afterwards, because the journal is the
 * only thing that remembers: a window that was shut when an agent finished
 * still has to be able to say, the next time it opens, that there is a
 * document waiting to be read.
 *
 * Looked for in the task's documents folder, and then in its own folder: an
 * agent started before documents outlived their tasks was told to write there,
 * and is told only once. What is found there is moved on the next open
 * (`settleDocuments`) or before the task's folder goes (`removedDocument`).
 *
 * `missing` is the same caution every probe here takes — a task that named a
 * document and did not write one is a thing to go and ask about, and claiming
 * a file exists without looking is how a briefing sends somebody to a path
 * that is not there.
 *
 * `bytes` costs the same syscall `existsSync` did and answers what it could
 * not: an empty file is not a written document, and a surface that says how
 * big one is lets whoever reads it next decide before it is opened. Absent
 * rather than nought where nothing could look.
 *
 * **A path that leaves the folder it is in is reported as leaving it and never
 * followed.** `producesProblem` refuses a name that climbs out, but a symlink
 * written *inside* the folder is a name that passes and a path that does not,
 * and the receipt is handed to whoever reads next as a thing to go and open.
 * So the resolved path is checked against the folder it has to be in, and one
 * that points elsewhere is `missing` with `outside` on it: nobody is sent to
 * it, and the fact that something tried is in the journal.
 */
export async function producedDetail(
  home: string,
  task: string | null,
): Promise<{ produces?: string; missing?: true; outside?: true; bytes?: number }> {
  if (!task) return {}
  const named = (await readTaskFile(home, task))?.produces?.trim()
  // Checked again on the way into the journal: the file is somebody's to
  // hand-edit, and a name Tade would not write is not joined onto a path.
  if (!named || producesProblem(named)) return {}
  const produces = producesPath(home, task, named)
  const before = join(taskDir(home, task), named.trim())
  const here = await lookAt(produces, taskDocumentsDir(home, task))
  if (!here.missing || here.outside) return here
  const there = await lookAt(before, taskDir(home, task))
  return there.missing && !there.outside ? here : there
}

/** One place a document may be: its size, or why it is not a document there. */
async function lookAt(
  produces: string,
  folder: string,
): Promise<{ produces: string; missing?: true; outside?: true; bytes?: number }> {
  try {
    const found = await stat(produces)
    // A directory or a socket is not a document: `stat` follows the link, so
    // this is also what a symlink to a folder comes back as.
    if (!found.isFile()) return { produces, missing: true }
    const real = await realpath(produces)
    const dir = await realpath(folder).catch(() => folder)
    const out = relative(dir, real)
    // `..` leaves the folder, and an absolute answer means no relative path
    // exists at all — another volume, which is as far outside as it gets.
    if (out.startsWith('..') || isAbsolute(out)) return { produces, missing: true, outside: true }
    return { produces, bytes: found.size }
  } catch {
    return { produces, missing: true }
  }
}

/** A task's file, read and checked; null when there is none or it will not read. */
export async function readTaskFile(home: string, id: string): Promise<TaskFile | null> {
  // Kept against the file and parsed again only when it changed (`readTaskFileAt`).
  const read = await readTaskFileAt(taskFilePath(home, id))
  return read.kind === 'ok' ? read.value : null
}

export interface WorktreeAgainOptions {
  home: string
  /** The task whose file keeps its stable port. */
  task: string
  root: string
  /** The branch its work is on. */
  branch: string
  /** Where it worked, and is made again. */
  worktree: string
  prepare?: PrepareConfig | undefined
}

/** What making a task's worktree again came to, where there was one to make. */
export type WorktreeAgain =
  { made: true; worktree: string; from: string; prepared: Prepared } | { made: false; why: string }

/**
 * Make a task's worktree again from its pushed branch: what a restore leaves,
 * since a backup keeps the task's file and never its worktree, and the
 * checkout it is cloned into again has the branch on its remote alone.
 *
 * Null where there is nothing to make: its folder is there, or nothing was
 * pushed to make it from — and where the branch is still in the checkout,
 * since then the worktree was taken away here, by somebody who meant to.
 */
export async function worktreeAgain(opts: WorktreeAgainOptions): Promise<WorktreeAgain | null> {
  if (!opts.branch || existsSync(opts.worktree)) return null
  const local = await git(opts.root, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${opts.branch}`,
  ])
  if (local.ok) return null
  const refs = await git(opts.root, ['for-each-ref', '--format=%(refname)', 'refs/remotes/'])
  if (!refs.ok) return { made: false, why: firstLine(refs.stderr) }
  const pushed = refs.stdout.split('\n').filter((ref) => {
    if (!ref.endsWith(`/${opts.branch}`)) return false
    const remote = ref.slice('refs/remotes/'.length, -(opts.branch.length + 1))
    return remote !== '' && !remote.includes('/')
  })
  if (pushed.length === 0) return null
  const [from] = pushed
  if (!from || pushed.length > 1) {
    return { made: false, why: `${opts.branch} is on more than one remote: ${pushed.join(', ')}` }
  }
  await mkdir(join(opts.worktree, '..'), { recursive: true })
  const added = await git(
    opts.root,
    ['worktree', 'add', '--track', '-b', opts.branch, opts.worktree, from],
    30_000,
  )
  if (!added.ok) return { made: false, why: `git worktree add failed: ${firstLine(added.stderr)}` }
  const prepared = await prepareWorktree({
    root: opts.root,
    worktree: opts.worktree,
    configured: opts.prepare,
  })
  const port = await ensureWorktreePort(opts.home, opts.task)
  return {
    made: true,
    worktree: opts.worktree,
    from,
    prepared: { ...prepared, ...(port !== null ? { port } : {}) },
  }
}

/**
 * Every task whose file is here without its worktree, made again from its
 * pushed branch (`worktreeAgain`) where it was: so Tade opens a restored home
 * on what was kept (`BRANCHES_ARE_THE_WORK`), rather than on a warning per
 * task that it has no worktree any more. Its branch is the one it was named
 * (`task_named`), or `tade/<slug>`. What could not be made is a warning.
 * On a server with users, only this user's Tade's own tasks (`scope`).
 */
export async function worktreesAgain(tade: {
  home: string
  config: Config
  log: Pick<EventStore, 'read' | 'append'>
  scope?: ScheduleScope | null
}): Promise<string[]> {
  const named = new Map<string, string>()
  for (const line of await tade.log.read({ types: ['task_named'] })) {
    if (line.task && typeof line.detail.branch === 'string')
      named.set(line.task, line.detail.branch)
  }
  const made: string[] = []
  for (const [project, configured] of Object.entries(tade.config.projects)) {
    const root = expandHome(configured.root)
    if (!existsSync(root)) continue
    // No folder is no tasks; any other failure to look is not.
    const folders = await readdir(join(projectDir(tade.home, project), 'tasks')).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return []
        throw err
      },
    )
    for (const folder of folders.sort()) {
      const file = await readTaskFile(tade.home, `${project}/${folder}`)
      // One the disk sweep took once it was done and merged is not to make again.
      if (!file || file.workspace === 'checkout' || file.swept || file.removing) continue
      if (!inScope(file, tade.scope ?? null)) continue
      const id = file.id ?? `${project}/${folder}`
      // A restored home is outside input: only a name Tade could have made a
      // worktree for, and only a branch of Tade's own, is made again.
      const slug = id.slice(project.length + 1)
      if (!id.startsWith(`${project}/`) || !SLUG.test(slug) || !TaskId.safeParse(id).success) {
        continue
      }
      const branch = file.branch ?? named.get(id) ?? `${TASK_BRANCH_PREFIX}${slug}`
      const own = branch.startsWith(TASK_BRANCH_PREFIX) || branch === file.branch
      if (!own || branch.includes('..')) continue
      const again = await worktreeAgain({
        home: tade.home,
        task: id,
        root,
        branch,
        worktree: join(tade.home, 'worktrees', `${project}-${slug}`),
        prepare: answersFor(tade.config, project).prepare,
      })
      if (again?.made) made.push(id)
      else if (again) {
        await tade.log.append({
          type: 'warning',
          task: id,
          detail: { message: `${id}'s worktree was not made again from its branch: ${again.why}` },
        })
      }
    }
  }
  return made
}

/** Write down that the disk sweep took a finished task's worktree (`TaskFile.swept`). */
export async function markSwept(
  home: string,
  id: string,
  swept: { branch: string; worktree: string; at: Date },
): Promise<void> {
  await updateTaskFile(taskFilePath(home, id), (file) => {
    file.swept = { at: swept.at.toISOString(), branch: swept.branch, worktree: swept.worktree }
  })
}

/**
 * Put back the worktree the disk sweep took from a finished task, from the
 * branch it kept, when its agent is started again in it: so a task that is
 * done can always be opened again. False where there was nothing to put back.
 */
export async function worktreeBack(
  home: string,
  config: Config,
  id: string,
  cwd: string,
): Promise<boolean> {
  const file = await readTaskFile(home, id)
  if (!file?.swept || resolve(file.swept.worktree) !== resolve(cwd) || existsSync(cwd)) {
    return false
  }
  // Only where Tade made it and from a branch of Tade's own, as `worktreesAgain`: a task file is a file.
  const { branch } = file.swept
  const inside = relative(join(home, 'worktrees'), resolve(cwd))
  if (
    !(branch.startsWith(TASK_BRANCH_PREFIX) || branch === file.branch) ||
    branch.includes('..') ||
    inside === '' ||
    inside.startsWith('..') ||
    isAbsolute(inside)
  ) {
    throw new Error(`${id}'s worktree is not put back: ${branch} at ${cwd} is not one Tade made`)
  }
  const configured = config.projects[file.project]
  if (!configured)
    throw new Error(`${id}'s worktree cannot be put back: ${file.project} is not open`)
  const root = expandHome(configured.root)
  await mkdir(join(cwd, '..'), { recursive: true })
  const added = await git(root, ['worktree', 'add', cwd, branch], 30_000)
  if (!added.ok) {
    throw new Error(
      `${id}'s worktree could not be put back from ${branch}: ${firstLine(added.stderr)}`,
    )
  }
  await prepareWorktree({
    root,
    worktree: cwd,
    configured: answersFor(config, file.project).prepare,
  })
  await ensureWorktreePort(home, id)
  await updateTaskFile(taskFilePath(home, id), (task) => {
    delete task.swept
  })
  return true
}

/**
 * Begin queued work in its worktree from where it should: on top of what it
 * waited on, merged together when that was more than one. Only while it has
 * nothing of its own — a queued task has not started, so moving it loses
 * nothing, and one that somehow has work is left exactly where it is.
 */
export async function beginFrom(
  home: string,
  worktree: string,
  id: string,
  refs: readonly string[],
  /** The merges are the person's own, by their name, and say nothing of Tade (`noAttributionFor`). */
  noAttribution = false,
): Promise<void> {
  const [first, ...rest] = refs
  if (!first) return
  const file = await readTaskFile(home, id)
  const dirty = await git(worktree, ['status', '--porcelain=v2', '-z', '--untracked-files=no'])
  const ahead = file?.base
    ? await git(worktree, ['rev-list', '--count', `${file.base}..HEAD`])
    : { ok: true, stdout: '0' }
  if (!dirty.ok || dirty.stdout !== '' || !ahead.ok || ahead.stdout.trim() !== '0') {
    throw new Error(`${id} already has work of its own in ${worktree}, so it was not moved`)
  }
  const was = await git(worktree, ['rev-parse', 'HEAD'])
  // Nothing of Tade's is in the tree, so a reset and a merge here are only
  // ever about the work: the task's own file and context are in Tade's home
  // and cannot be reset past, committed over or conflicted with.
  const reset = await git(worktree, ['reset', '--hard', first])
  if (!reset.ok) {
    throw new Error(`${id} could not begin from ${first}: ${firstLine(reset.stderr)}`)
  }
  // Git's own message names the branches, and one of them may be an older `tade/` one.
  const said = noAttribution ? ['-m', BUILDS_ON] : ['--no-edit']
  for (const ref of rest) {
    const merged = await git(
      worktree,
      [...(await asWhom(worktree, noAttribution)), 'merge', ...said, ref],
      30_000,
    )
    if (merged.ok) continue
    await git(worktree, ['merge', '--abort'])
    // Back where it was planned, so trying again later begins from the same place.
    if (was.ok) await git(worktree, ['reset', '--hard', was.stdout.trim()])
    const conflict = /CONFLICT/.test(`${merged.stdout}${merged.stderr}`)
    throw new Error(
      conflict
        ? `${id} cannot begin from both ${first} and ${ref}: they conflict`
        : `${id} could not put ${first} and ${ref} together: ${firstLine(merged.stderr || merged.stdout)}`,
    )
  }
  const head = await git(worktree, ['rev-parse', 'HEAD'])
  // Its own work is what comes after here, not after where it was planned.
  if (head.ok) {
    await updateTaskFile(taskFilePath(home, id), (task) => {
      task.base = head.stdout.trim()
    })
  }
}

/**
 * `beginFrom` where a server holds the agents: a boxed agent's checkout is
 * cloned from the project's repository on its own branch, made at the
 * checkout's HEAD where the repository has none (`repoForBox`, `checkOut`).
 * So queued work that waited on other work is given its branch here first,
 * at what it waited on — the waited-on tasks' own branches, merged together
 * when more than one — and its box checks that out. Without it, work queued
 * after a task that had finished but was not merged began on a base that did
 * not have that work at all, and concluded it had not been built.
 *
 * Only a branch it does not have yet: one it has holds work of its own, which
 * nothing here moves. A waited-on branch already in the base adds nothing and
 * is left out, so with nothing left it begins from the base as before. Each
 * ref is a branch name in `repo`; one not there is passed over.
 */
export async function beginBoxedFrom(
  home: string,
  repo: string,
  id: string,
  branch: string,
  refs: readonly string[],
  noAttribution = false,
): Promise<void> {
  if (refs.length === 0) return
  if ((await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).ok) return
  const ancestor = async (older: string, newer: string) =>
    (await git(repo, ['merge-base', '--is-ancestor', older, newer])).ok
  let tip: string | null = null
  for (const ref of refs) {
    const at = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${ref}^{commit}`])
    if (!at.ok) continue
    const sha = at.stdout.trim()
    if (await ancestor(sha, 'HEAD')) continue
    if (tip === null || (await ancestor(tip, sha))) {
      tip = sha
      continue
    }
    if (await ancestor(sha, tip)) continue
    // Put together without a worktree: nothing here is checked out, and the
    // project's own checkout is never touched under anybody.
    const merged = await git(
      repo,
      ['merge-tree', '--write-tree', '--no-messages', tip, sha],
      30_000,
    )
    if (!merged.ok) {
      throw new Error(
        merged.exitCode === 1
          ? `${id} cannot begin from both ${tip.slice(0, 7)} and ${ref}: they conflict`
          : `${id} could not put ${tip.slice(0, 7)} and ${ref} together: ${firstLine(merged.stderr || merged.stdout)}`,
      )
    }
    const tree = merged.stdout.split('\n')[0]?.trim() ?? ''
    const made = await git(repo, [
      ...(await asWhom(repo, noAttribution)),
      'commit-tree',
      tree,
      '-p',
      tip,
      '-p',
      sha,
      '-m',
      noAttribution ? BUILDS_ON : `Begin ${id} from what it waited on`,
    ])
    if (!made.ok) throw new Error(`${id} could not put ${ref} in: ${firstLine(made.stderr)}`)
    tip = made.stdout.trim()
  }
  if (tip === null) return
  await beginBranchAt(home, repo, id, branch, tip, refs.join(', '))
}

/**
 * `beginBoxedFrom` for work that says where it begins (`StartCondition.from`,
 * a review's branch as this repository fetched it): its branch is made there
 * and nowhere else, whatever it waited on — anything merged in under it, or a
 * branch cut at the checkout's HEAD, would be pushed to the review with the
 * fix. Even where the checkout's HEAD already has it, since that HEAD is not
 * the review's. Only a branch it does not have yet, as there; one it said and
 * this repository cannot find is said, never begun from somewhere else.
 */
export async function beginBoxedAt(
  home: string,
  repo: string,
  id: string,
  branch: string,
  from: string,
): Promise<void> {
  if ((await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).ok) return
  const at = await git(repo, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`])
  if (!at.ok) throw new Error(`${id} begins from ${from}, which ${repo} does not have`)
  await beginBranchAt(home, repo, id, branch, at.stdout.trim(), from)
}

/** A boxed task's branch made at `begun`, and its own work counted from there. */
async function beginBranchAt(
  home: string,
  repo: string,
  id: string,
  branch: string,
  begun: string,
  said: string,
): Promise<void> {
  // Made only where nothing is there yet: the empty old value refuses one
  // that appeared since it was looked for.
  const set = await git(repo, ['update-ref', `refs/heads/${branch}`, begun, ''])
  if (!set.ok) throw new Error(`${id} could not begin from ${said}: ${firstLine(set.stderr)}`)
  // Its own work is what comes after here, not after where it was planned.
  await updateTaskFile(taskFilePath(home, id), (task) => {
    task.base = begun
  })
}

/** Tade's own commits, never the person's: they only put starting points together. */
const AS_TADE = ['-c', 'user.name=Tade', '-c', 'user.email=tade@localhost']
const BUILDS_ON = 'Merge the work this builds on'

/** Who a commit of Tade's own is by: Tade, or with no attribution whoever the repository says commits here. */
async function asWhom(root: string, noAttribution: boolean): Promise<readonly string[]> {
  if (!noAttribution) return AS_TADE
  const known = await git(root, ['var', 'GIT_COMMITTER_IDENT'])
  return known.ok ? [] : ['-c', `user.name=${NOBODY.name}`, '-c', `user.email=${NOBODY.email}`]
}

/** Who a commit is by where git knows nobody and Tade may not say it was itself. */
export const NOBODY = { name: 'nobody', email: 'nobody@localhost' } as const

/** Keep the size on the task before its first launch. A chosen size replaces a queued model/thinking snapshot. */
export async function setTaskStartSize(home: string, task: string, size: TaskSize): Promise<void> {
  await updateTaskFile(taskFilePath(home, task), (file) => {
    file.size = size
    if (file.start && typeof file.start === 'object') {
      const start = file.start as Record<string, unknown>
      delete start.model
      delete start.thinking
    }
  })
}

/** Say which harness a task's agent runs in; empty goes back to the route's. */
export async function setTaskHarness(home: string, id: string, harness: string): Promise<void> {
  await updateTaskFile(taskFilePath(home, id), (file) => {
    if (harness) file.harness = harness
    else delete file.harness
  })
}

/** What a task's agent may spend in its whole life, in dollars (`TaskFile.budget`). */
export async function setTaskBudget(home: string, id: string, usd: number): Promise<void> {
  await updateTaskFile(taskFilePath(home, id), (file) => {
    file.budget = usd
  })
}

/** How many model calls a task's agent may make in its whole life (`TaskFile.calls`). */
export async function setTaskCalls(home: string, id: string, calls: number): Promise<void> {
  await updateTaskFile(taskFilePath(home, id), (file) => {
    file.calls = calls
  })
}

/**
 * Name the setup a box ran in its task's file, where it names none
 * (`Workbench.readyBox`): a box's task in the project's checkout was made with
 * no setup, and status asks how a setup ended only of a task whose file names
 * one. A task with no file is left so — there is nothing to name it in.
 */
export async function nameTaskSetup(home: string, id: string, setup: Setup): Promise<void> {
  const path = taskFilePath(home, id)
  if (!existsSync(path)) return
  await updateTaskFile(path, (file) => {
    file.setup ??= setup
  })
}

/** Run a task's agent as an account from its next start on; `null` for its harness's usual one. */
export async function setTaskAccount(
  home: string,
  id: string,
  account: string | null,
): Promise<void> {
  await updateTaskFile(taskFilePath(home, id), (file) => {
    if (account) file.account = account
    else delete file.account
  })
}

/**
 * That the park moved under whoever asked.
 *
 * **A class and not a sentence, because the caller needs the value.** A screen
 * from two minutes ago asking for something the file no longer says is not a
 * failure and not a thing to retry — it is *somebody else got there first* —
 * and what the caller does about it is draw the truth. Matching on the words
 * of a message to find out what the truth was is the version of this that
 * breaks the day somebody rewords it, so what is true now is a field.
 */
export class ParkMovedOn extends Error {
  /** What the file actually says, so the answer carries it. */
  readonly parked: boolean

  constructor(id: string, parked: boolean) {
    super(`${id} is ${parked ? 'parked' : 'not parked'} now, which is not what you saw`)
    this.name = 'ParkMovedOn'
    this.parked = parked
  }
}

/** That there is no task file to read, or none that parses. Also a class. */
export class NoTaskFile extends Error {
  constructor(id: string, why: 'missing' | 'unreadable') {
    super(why === 'missing' ? `no task file for ${id}` : `unreadable task file for ${id}`)
    this.name = 'NoTaskFile'
  }
}

export interface ParkResult {
  task: string
  parked: boolean
  /** What the file said before this write. What a caller's `was` is checked against. */
  was: boolean
}

/**
 * Set a task aside, or pick it back up. Deliberate human choice, so it lives
 * in task.yaml rather than being derived: nothing else can tell "parked" from
 * "idle". Every other field is round-tripped untouched, `intent_spoken` above
 * all.
 *
 * **`was` is a compare-and-set, and it is what a request from off the machine
 * is expressed against.** A phone showing a screen from two minutes ago must
 * not be able to undo a park somebody made at the keyboard since: with `was`
 * given, the file is read, the flag is compared, and a mismatch throws
 * `movedOn` rather than writing. The read and the write are one `await` apart
 * in a process that is single-threaded and holds the home lock, which is as
 * atomic as a file in a folder gets — and the honest limit is said in
 * `parked.ts` rather than implied away.
 */
export async function setParked(
  home: string,
  id: string,
  parked: boolean,
  was?: boolean,
): Promise<ParkResult> {
  const path = taskFilePath(home, id)
  // **One at a time, per file** (`aloneOn`). Without it the compare and the
  // write have an event loop between them, so two parks asked for at once both
  // read the old world and both write — and the one that was working from a
  // world that no longer exists wins silently instead of being refused. That
  // is the local race, and it is the whole reason `was` exists.
  return aloneOn(path, async () => {
    let file: Record<string, unknown>
    try {
      file = (parseYaml(await readFile(path, 'utf8')) ?? {}) as Record<string, unknown>
    } catch {
      throw new NoTaskFile(id, 'missing')
    }
    if (typeof file !== 'object') throw new NoTaskFile(id, 'unreadable')
    const before = file.parked === true
    if (was !== undefined && was !== before) throw new ParkMovedOn(id, before)
    file.parked = parked
    await rewriteTaskFile(path, file)
    return { task: String(file.id ?? ''), parked, was: before }
  })
}

function firstLine(text: string): string {
  return text.split('\n')[0] ?? ''
}

/**
 * Refuse a name any task has had. A harness keeps a conversation by the task's
 * name, so a new agent under a removed one's name would carry on its
 * conversation — and two names that make the same conversation in any harness,
 * `a.b` and `a-b` in pi, share one. The journal is what remembers a name after
 * its task is gone.
 *
 * Here rather than on the workbench because it is a rule about names and a
 * question put to the journal, and the file it was in is at the size a file is
 * allowed to be.
 */
export async function guardName(
  deps: {
    /** Each harness's own answer for what conversation a task name makes. */
    keyOf: readonly ((id: string) => string)[]
    created: () => Promise<readonly { task: string | null }[]>
  },
  id: string,
): Promise<void> {
  const created = await deps.created().catch(() => [])
  const clash = sameConversation(
    deps.keyOf,
    created.map((event) => event.task),
    id,
  )
  if (clash) throw new NameUsed(id, clash)
}

/** A name this machine made already: whoever picks names by rule picks the next one (`proposeMerge`). */
export class NameUsed extends Error {
  constructor(id: string, clash: string) {
    super(
      clash === id
        ? `${id} was used before, and a task's name is never used twice: pick another`
        : `${id} would carry on ${clash}'s conversation, which was used before: pick another name`,
    )
    this.name = 'NameUsed'
  }
}

/** The first of these names that is `id`, or makes the same conversation in some harness. */
export function sameConversation(
  keyOf: readonly ((id: string) => string)[],
  names: readonly (string | null)[],
  id: string,
): string | undefined {
  const keys = keyOf.map((key) => key(id))
  return (
    names.find((name) => name && (name === id || keyOf.some((key, n) => key(name) === keys[n]))) ??
    undefined
  )
}
