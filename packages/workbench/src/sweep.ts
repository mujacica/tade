import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { lstat, readdir, readFile, rm, utimes } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { holderAt } from '@tade/checks-core'
import {
  afterGates,
  archivesToPrune,
  buildFolderKept,
  buildLockPath,
  CONVERSATIONS_KEPT_BY_DEFAULT,
  CONVERSATIONS_SETTLE_DAYS,
  type Config,
  conversationsKept,
  conversationsKeptOf,
  DOCUMENT_EVENTS,
  documentFoldersToPrune,
  documentsIn,
  doneWorktreeKept,
  type EventFilter,
  type EventInput,
  expandHome,
  finishedTasks,
  GATE_READS,
  isBelow,
  keptDetail,
  keptDir,
  pastKeeping,
  projectDir,
  pruneOf,
  readsAsText,
  SCRATCH_IDLE_MS,
  type SweptKind,
  type SweptTally,
  savedDir,
  sharedBuildFolders,
  slashed,
  type TadeEvent,
  type TaskId,
  taskDocumentsDir,
  transcriptsToSettle,
} from '@tade/core'
import { USED_STAMP } from '@tade/core/shared-builds'
import { ifMissing, type ScratchSession, type WorkerAdapter } from '@tade/harnesses-core'
import { git, probeGit, resolveBase } from '@tade/status'
import { VERSIONS_FOLDER, versionsOf } from './document-versions.ts'
import { baseHas, drop, keepWork, keptFor, keptWork, readKept } from './kept.ts'
import type { LaneRecord } from './registry.ts'
import { taskGone } from './run-files.ts'
import { mountsIn, remove, sizeOf } from './scratch.ts'
import { heldAmong } from './scratch-holders.ts'
import { saveUnfinished } from './scratch-save.ts'
import { markSwept, readTaskFile } from './tasks.ts'

// The disk sweep: what agents that are done leave on the disk, taken away by
// rule, on every open and every few hours while a window is open.
//
// Six kinds, each a rule in core's `sweep.ts` and each first a list of what it
// may never take:
//
// - **Temporary folders** a harness gave a session (`HarnessLeftovers`) that
//   no live agent owns and nothing has touched for a day. Removing a task
//   already settles its own (`scratch.ts`); this is everything that path never
//   reached — chats, subagents, test runs, and folders it kept because a
//   process was still running then. A folder is kept while any of these says
//   it is somebody's: a lane of Tade's that is alive or lost, the harness's own
//   record of its open sessions, the session named on any process's command
//   line or in its environment, or a file open inside it (`heldAmong`). A look
//   that could not be had takes nothing. What is unfinished in one is saved as
//   patches first, as at removal.
// - **Pictures and films in decided documents**, keeping the text and one
//   picture (`documentFoldersToPrune`, `pruneOf`).
// - **Conversations of tasks removed** `CONVERSATIONS_SETTLE_DAYS` ago, or of
//   a closed project: compressed where they are, or deleted where
//   `conversations.keep` says `delete`, and left where it says `keep`. Never
//   the orchestrator's, never a chat's.
// - **Archived conversations of removed tasks** (`forgetRecord`, unless
//   `conversations.keep` says `delete`): archived its days ago, or the oldest
//   while all of them are over its gigabytes (`archivesToPrune`). One
//   `conversation_pruned` line each. The two were five keys; one answer now.
// - **Batch trees** of closed projects, or nothing ran in for
//   `disk.keep_days`: a clone of the project, made again by the next batch.
// - **Saved patches** past `disk.keep_days`, or past the newest
//   `disk.keep_saved` in a folder.
// - **Copies of removed agents' work** (`kept.ts`), and only one whose project's
//   base branch has all of it by now: never by age, by count or by size.
// - **Worktrees of removed tasks** left in `<home>/worktrees`, untouched for
//   `disk.keep_days`: what main lacks kept first, the branch too. One of
//   a project that is closed is left alone: closing is not forgetting.
// - **Worktrees of finished tasks**, in a project that works in worktrees,
//   untouched for as long: only once the journal says the task is done and
//   it has not been started again, no agent of it is open, and git says it is
//   on a branch merged into the base with nothing uncommitted
//   (`doneWorktreeKept`) — so nothing is in it that is not in the base. The
//   branch and the task file stay, the file marked (`TaskFile.swept`), and
//   starting its agent again puts the worktree back (`worktreeBack`). One
//   kept is said, with why (`kept`), whenever what is kept changes.
// - **Shared build folders** (`projects.<name>.builds.shared`) of an open
//   project, each declared tool's folder under it: only one a build Tade
//   handed it stamped, nobody holds the lock on, and nothing in it changed for
//   a day (`buildFolderKept`). The next build makes it again.
//
// Every pass that took something, met something it could not look at, or
// kept a finished task's worktree for a different reason than the last pass
// said, writes one `disk_swept` line saying what and how much. Nothing here
// throws: what went wrong is in `trouble`, and that line.

/** The most paths a `disk_swept` line names of one kind; the counts are always whole. */
const MOST_NAMED = 40
/** The most sentences of trouble a line carries. */
const MOST_TROUBLE = 20
/** A text file read for the picture it names, at most. */
const MOST_READ = 1024 * 1024
/** How long a git step of looking at or removing a worktree may take. */
const GIT_MS = 60_000

/** What else the thread has to do, done first. */
const aTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

const DAY = 86_400_000

export interface SweepDeps {
  home: string
  /** The config as it is now: a setting changed applies at the next pass. */
  config(): Config
  log: {
    read(filter: EventFilter): Promise<TadeEvent[]>
    append(input: EventInput): Promise<unknown>
  }
  lanes(): readonly LaneRecord[]
  adapters(): readonly WorkerAdapter[]
  now?(): Date
}

/** What a pass took of one kind, or would take. */
export interface SweptOf extends SweptTally {
  paths: string[]
}

export interface Swept {
  /** Whether it took them, or only looked. */
  done: boolean
  tallies: Record<SweptKind, SweptOf>
  /** What it could not look at, or left, in words. */
  trouble: string[]
  /** Where unfinished work it found was saved as patches. */
  patches: string[]
  /** The finished tasks whose worktree it kept, and why. */
  kept: { task: string; because: string }[]
}

/** One pass at a time, stopped when the workbench closes. */
export class DiskSweeper {
  private readonly deps: SweepDeps
  private readonly over = new AbortController()
  private going: Promise<Swept> | null = null

  constructor(deps: SweepDeps) {
    this.deps = deps
  }

  /** One pass, or the one already under way where one is: two never walk the disk at once. */
  sweep(apply: boolean): Promise<Swept> {
    if (this.going) return this.going
    const going = sweepDisk(this.deps, { apply, signal: this.over.signal })
    this.going = going
    void going.finally(() => {
      if (this.going === going) this.going = null
    })
    return going
  }

  async close(): Promise<void> {
    this.over.abort()
    await this.going
  }
}

/** One whole pass. Never throws. */
export async function sweepDisk(
  deps: SweepDeps,
  ask: { apply: boolean; signal: AbortSignal },
): Promise<Swept> {
  const pass = new Pass(deps, ask)
  const events = await deps.log
    .read({ types: [...new Set([...DOCUMENT_EVENTS, ...GATE_READS])] })
    .catch((err: unknown) => pass.troubled('the journal could not be read', err))
  for (const [kind, step] of [
    ['scratch', () => pass.scratch(events ?? [])],
    ['documents', () => (events ? pass.documents(events) : undefined)],
    ['transcripts', () => (events ? pass.transcripts(events) : undefined)],
    ['archived conversations', () => pass.archives()],
    ['batch', () => pass.batches()],
    ['saved', () => pass.savedPatches()],
    ['kept work', () => pass.keptWork()],
    ['worktrees', () => pass.worktrees(events)],
    ['builds', () => pass.builds()],
  ] as const) {
    if (ask.signal.aborted) {
      pass.trouble.push('Tade closed before the sweep was done')
      break
    }
    // Each in a turn of its own, as is each whole read of the journal's lines in one: a sweep runs
    // in the window, and its steps end to end held the keys for a quarter of a second.
    await aTurn()
      .then(step)
      .catch((err: unknown) => pass.troubled(`the ${kind} sweep stopped`, err))
  }
  return pass.finish()
}

class Pass {
  readonly trouble: string[] = []
  private readonly tallies: Record<SweptKind, SweptOf> = {
    scratch: none(),
    documents: none(),
    transcripts: none(),
    batch: none(),
    saved: none(),
    kept: none(),
    worktrees: none(),
    builds: none(),
  }
  private readonly patches: string[] = []
  private readonly kept: { task: string; because: string }[] = []
  private readonly deps: SweepDeps
  private readonly ask: { apply: boolean; signal: AbortSignal }
  private readonly now: number

  constructor(deps: SweepDeps, ask: { apply: boolean; signal: AbortSignal }) {
    this.deps = deps
    this.ask = ask
    this.now = (deps.now?.() ?? new Date()).getTime()
  }

  troubled(what: string, err: unknown): undefined {
    this.trouble.push(`${what}: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }

  private took(kind: SweptKind, path: string, bytes: number): void {
    const one = this.tallies[kind]
    one.count += 1
    one.bytes += bytes
    if (one.paths.length < MOST_NAMED) one.paths.push(path)
  }

  /** The tasks with a lane that is alive, or lost and to be reopened. */
  private liveTasks(): Set<string> {
    return new Set(
      this.deps
        .lanes()
        .filter((lane) => lane.alive || lane.lost)
        .map((lane) => lane.task),
    )
  }

  // --- temporary folders

  async scratch(events: readonly TadeEvent[]): Promise<void> {
    const adapters = this.deps.adapters().filter((one) => one.capabilities.scratch)
    const sessions = new Map<string, ScratchSession>()
    for (const adapter of adapters) {
      if (!adapter.leftovers) continue
      // One harness that could not say which of its sessions are open is
      // every folder unknown: the same folders are listed by each account.
      const listed = await adapter.leftovers.scratches().catch((err: unknown) => {
        this.troubled(`${adapter.id}’s temporary folders could not be listed`, err)
        return null
      })
      if (listed === null) return
      for (const one of listed) {
        const was = sessions.get(one.folder)
        sessions.set(one.folder, was ? { ...one, live: was.live || one.live } : one)
      }
    }
    const keys = new Map<string, string>()
    for (const task of new Set(events.flatMap((event) => (event.task ? [event.task] : [])))) {
      for (const adapter of adapters) keys.set(adapter.conversationKey(task as TaskId), task)
    }
    const live = new Set<string>()
    for (const task of this.liveTasks()) {
      for (const adapter of this.deps.adapters()) live.add(adapter.conversationKey(task as TaskId))
    }
    const idle = [...sessions.values()].filter(
      (one) => !one.live && !live.has(one.session) && this.now - one.touched >= SCRATCH_IDLE_MS,
    )
    if (idle.length === 0) return
    const looked = await heldAmong(
      idle.map((one) => one.folder),
      this.ask.signal,
    )
    if ('unknown' in looked) {
      this.trouble.push(
        `no temporary folder was taken: whether anything uses them could not be told (${looked.unknown})`,
      )
      return
    }
    const mounts = await mountsIn(this.ask.signal)
    let kept = 0
    for (const one of idle) {
      if (this.ask.signal.aborted) return
      if (looked.held.has(one.folder)) continue
      if (mounts.some((at) => isBelow(at, one.folder))) continue
      const task = keys.get(one.session) ?? null
      const left = await this.settleFolder(one.folder, task).catch((err: unknown) => {
        kept += 1
        if (kept <= 3) this.troubled(`${one.folder} was kept`, err)
        return null
      })
      if (left !== null) this.took('scratch', one.folder, left)
    }
    if (kept > 3)
      this.trouble.push(`${kept - 3} more temporary folders were kept for reasons like these`)
  }

  /** Save what is unfinished in a folder, then take it away; its size. */
  private async settleFolder(folder: string, task: string | null): Promise<number> {
    const bytes = await sizeOf(folder, this.ask.signal)
    if (!this.ask.apply) return bytes
    const project = task?.split('/')[0]
    const root = project ? (this.deps.config().projects[project]?.root ?? null) : null
    const work = await saveUnfinished({
      folder,
      to: task
        ? savedDir(this.deps.home, task)
        : join(this.deps.home, 'saved', folder.split('/').at(-1) ?? 'session'),
      root,
      signal: this.ask.signal,
    })
    if (work.at) this.patches.push(work.at)
    await remove(folder, this.ask.signal)
    return bytes
  }

  // --- documents

  async documents(events: readonly TadeEvent[]): Promise<void> {
    const keep = this.deps.config().documents.keep_days * DAY
    const produced = documentsIn(events)
    await aTurn()
    for (const { task } of documentFoldersToPrune(events, this.now, keep, produced)) {
      if (this.ask.signal.aborted) return
      const folder = taskDocumentsDir(this.deps.home, task)
      // Its versions are no picture beside it: they stay while it does, and go once it is gone.
      const files = (await filesIn(folder)).filter((one) => !isBelow(one.path, VERSIONS_FOLDER))
      for (const one of produced) {
        if (one.task !== task || (one.state !== 'gone' && one.state !== 'deleted')) continue
        for (const copy of await versionsOf(this.deps.home, task, one.path)) {
          if (this.ask.apply) await rm(copy.path, { force: true })
          this.took('documents', copy.path, copy.bytes)
        }
      }
      // What a task named as its document is never a picture to prune, whatever it is.
      const theirs = new Set(
        produced
          .filter((one) => one.task === task)
          .map((one) => slashed(relative(folder, one.path))),
      )
      const texts: string[] = []
      for (const one of files) {
        if (!readsAsText(one.path) || one.bytes > MOST_READ) continue
        texts.push(await readFile(join(folder, one.path), 'utf8'))
      }
      const { take } = pruneOf(
        files.filter((one) => !theirs.has(one.path)),
        texts,
      )
      for (const one of take) {
        const path = join(folder, one.path)
        if (this.ask.apply) await rm(path, { force: true })
        this.took('documents', path, one.bytes)
      }
    }
  }

  // --- conversations

  async transcripts(events: readonly TadeEvent[]): Promise<void> {
    const config = this.deps.config()
    const how = conversationsKeptOf(config).how
    if (how === 'keep') return
    const settle = transcriptsToSettle(
      events,
      this.now,
      CONVERSATIONS_SETTLE_DAYS * DAY,
      Object.keys(config.projects),
    )
    const live = this.liveTasks()
    const keepers = this.deps.adapters().filter((one) => one.leftovers)
    for (const { task } of settle) {
      if (this.ask.signal.aborted || live.has(task)) continue
      for (const adapter of keepers) {
        const roots = (adapter.records?.() ?? []).map((one) => resolve(one))
        for (const path of (await adapter.leftovers?.conversationFiles(task as TaskId)) ?? []) {
          // Only ever inside the harness's own folders: a path anywhere else is not one to touch.
          if (!roots.some((root) => within(root, path))) {
            this.trouble.push(`${path} is not in ${adapter.id}’s own folders, so it was left`)
            continue
          }
          const freed = how === 'delete' ? await this.deleted(path) : await this.archived(path)
          if (freed > 0) this.took('transcripts', path, freed)
        }
      }
    }
  }

  /** Archived conversations past their age or the archive's size, oldest first. */
  async archives(): Promise<void> {
    const said = conversationsKeptOf(this.deps.config())
    if (said.how === 'keep') return
    // Under `delete` nothing new is archived, and what was archived before goes by the default.
    const kept = said.how === 'archive' ? said : conversationsKept(CONVERSATIONS_KEPT_BY_DEFAULT)
    if (kept?.how !== 'archive') return
    const { days: keep_days, gb: keep_gb } = kept
    if (keep_days === 0 && keep_gb === 0) return
    for (const adapter of this.deps.adapters()) {
      if (!adapter.archived) continue
      const roots = (adapter.records?.() ?? []).map((one) => resolve(one))
      const archived = await adapter.archived().catch((err: unknown) => {
        this.troubled(`${adapter.id}’s archived conversations could not be listed`, err)
        return []
      })
      const prune = archivesToPrune(archived, this.now, keep_days, Math.round(keep_gb * 1024 ** 3))
      for (const one of prune) {
        if (this.ask.signal.aborted) return
        if (!roots.some((root) => within(root, one.path))) {
          this.trouble.push(`${one.path} is not in ${adapter.id}’s own folders, so it was left`)
          continue
        }
        if (this.ask.apply) {
          const gone = await rm(one.path, { force: true }).then(
            () => true,
            (err: unknown) => this.troubled(`${one.path} could not be deleted`, err) ?? false,
          )
          if (!gone) continue
          await this.deps.log
            .append({
              type: 'conversation_pruned',
              detail: {
                harness: adapter.id,
                path: one.path,
                bytes: one.bytes,
                archived: new Date(one.at).toISOString(),
                because: one.because,
              },
            })
            .catch((err: unknown) => this.troubled('the journal could not be written', err))
        }
        this.took('transcripts', one.path, one.bytes)
      }
    }
  }

  private async deleted(path: string): Promise<number> {
    const bytes = await sizeOf(path, this.ask.signal)
    if (this.ask.apply) await rm(path, { recursive: true, force: true })
    return bytes
  }

  /** Every file at or under `path` compressed where it is; what that saved. */
  private async archived(path: string): Promise<number> {
    let freed = 0
    const there = await lstat(path).catch(ifMissing(null))
    if (there === null) return 0
    const files = there.isDirectory()
      ? (await filesIn(path)).map((one) => ({ ...one, path: join(path, one.path) }))
      : there.isFile()
        ? [{ path, bytes: there.size }]
        : []
    for (const one of files) {
      if (one.path.endsWith('.gz')) continue
      if (!this.ask.apply) {
        // What compressing a conversation saves, about: it is text, and repeats itself.
        freed += Math.round(one.bytes * 0.85)
        continue
      }
      freed += await gzipped(one.path).then(
        (now) => one.bytes - now,
        (err: unknown) => {
          this.troubled(`${one.path} could not be compressed`, err)
          return 0
        },
      )
    }
    return freed
  }

  // --- batch trees

  async batches(): Promise<void> {
    const config = this.deps.config()
    const keep = config.disk.keep_days * DAY
    for (const project of await readdir(join(this.deps.home, 'projects')).catch(ifMissing([]))) {
      if (this.ask.signal.aborted) return
      const dir = join(projectDir(this.deps.home, project), 'batch')
      const touched = await newestOf([
        dir,
        join(dir, '.git', 'index'),
        join(dir, '.git', 'HEAD'),
        join(dir, '.git', 'FETCH_HEAD'),
      ])
      if (touched === null) continue
      const open = project in config.projects
      if (open && this.now - touched < keep) continue
      const bytes = await sizeOf(dir, this.ask.signal)
      if (this.ask.apply) await remove(dir, this.ask.signal)
      this.took('batch', dir, bytes)
    }
  }

  // --- saved patches

  async savedPatches(): Promise<void> {
    const config = this.deps.config()
    const parents = [join(this.deps.home, 'saved')]
    for (const project of await readdir(join(this.deps.home, 'projects')).catch(ifMissing([]))) {
      parents.push(join(projectDir(this.deps.home, project), 'saved'))
    }
    for (const parent of parents) {
      const entries: { path: string; touched: number }[] = []
      for (const name of await readdir(parent).catch(ifMissing([]))) {
        const path = join(parent, name)
        const stat = await lstat(path).catch(ifMissing(null))
        if (stat?.isDirectory()) entries.push({ path, touched: stat.mtimeMs })
      }
      for (const one of pastKeeping(
        entries,
        this.now,
        config.disk.keep_days * DAY,
        config.disk.keep_saved,
      )) {
        if (this.ask.signal.aborted) return
        const bytes = await sizeOf(one.path, this.ask.signal)
        if (this.ask.apply) await rm(one.path, { recursive: true, force: true })
        this.took('saved', one.path, bytes)
      }
    }
  }

  // --- what removals kept

  async keptWork(): Promise<void> {
    const projects = await readdir(join(this.deps.home, 'projects')).catch(ifMissing([]))
    for (const project of [null, ...projects]) {
      const parent = keptDir(this.deps.home, project)
      for (const id of await readdir(parent).catch(ifMissing([]))) {
        if (this.ask.signal.aborted) return
        try {
          const copy = await readKept(this.deps.home, project && `${project}/`, id)
          if (copy === null || !(await baseHas(copy))) continue
          const bytes = await sizeOf(copy.path, this.ask.signal)
          if (this.ask.apply) {
            await drop(copy)
            // An older copy of it may still be one to bring back.
            if (copy.task && (await keptFor(this.deps.home, copy.task)) === null)
              await this.deps.log.append({
                type: 'kept_work',
                task: copy.task,
                detail: { state: 'landed' },
              })
          }
          this.took('kept', copy.path, bytes)
        } catch (err) {
          this.troubled(`the work kept in ${join(parent, id)} stays`, err)
        }
      }
    }
  }

  // --- worktrees

  async worktrees(events: readonly TadeEvent[] | undefined): Promise<void> {
    const config = this.deps.config()
    const keep = config.disk.keep_days * DAY
    const root = join(this.deps.home, 'worktrees')
    const lanes = this.deps.lanes().filter((lane) => lane.alive || lane.lost)
    // A journal that could not be read finishes nothing.
    const finished = events
      ? finishedTasks(afterGates(events, Date.now()).events)
      : new Set<string>()
    // The longest name first: `tade-web` before `tade` for `tade-web-fix`.
    const projects = Object.keys(config.projects).sort((a, b) => b.length - a.length)
    for (const name of await readdir(root).catch(ifMissing([]))) {
      if (this.ask.signal.aborted) return
      const project = projects.find((one) => name.startsWith(`${one}-`))
      // A closed project's worktrees, or one Tade cannot name a task for: never taken unasked.
      if (!project) continue
      const task = `${project}/${name.slice(project.length + 1)}`
      const path = join(root, name)
      const gone = await taskGone(this.deps.home, task).catch((err: unknown) =>
        this.troubled(`whether ${task} is still there could not be told`, err),
      )
      if (gone === undefined) continue
      if (!gone && !finished.has(task)) continue
      const open = lanes.some(
        (lane) => lane.task === task || within(path, lane.spec.cwd) || path === lane.spec.cwd,
      )
      const checkout = config.projects[project] ? expandHome(config.projects[project].root) : null
      if (!gone) {
        await this.doneWorktree({ project, task, path, checkout, open, keep })
        continue
      }
      if (open) continue
      const touched = await newestOf([path, join(path, '.git'), await gitIndexOf(path)])
      if (touched === null || this.now - touched < keep) continue
      const bytes = await sizeOf(path, this.ask.signal)
      if (this.ask.apply) {
        await this.keepBefore(path, task, checkout)
        await this.removeWorktree(path, checkout)
      }
      this.took('worktrees', path, bytes)
    }
  }

  /** Keep what main lacks of a removed task's worktree, as its removal would have. A throw keeps the worktree. */
  private async keepBefore(path: string, task: string, checkout: string | null): Promise<void> {
    if (checkout === null || !existsSync(join(path, '.git'))) {
      const work = await saveUnfinished({
        folder: path,
        to: savedDir(this.deps.home, task),
        root: checkout,
        signal: this.ask.signal,
      })
      if (work.at) this.patches.push(work.at)
      return
    }
    const copy = await keepWork(
      { home: this.deps.home, root: checkout, worktree: path, branch: '', task },
      this.ask.signal,
    )
    if (copy === null) return
    this.patches.push(copy.path)
    await this.deps.log.append({
      type: 'kept_work',
      task,
      detail: { state: 'kept', ...keptDetail(keptWork(copy)) },
    })
  }

  /**
   * A finished task's worktree: taken only where there is nothing in it that
   * is not in the base, its branch and task file kept; otherwise kept, and why.
   */
  private async doneWorktree(at: {
    project: string
    task: string
    path: string
    checkout: string | null
    open: boolean
    keep: number
  }): Promise<void> {
    const { project, task, path, checkout } = at
    const file = await readTaskFile(this.deps.home, task)
    if (!file || file.swept || checkout === null) return
    // Only where the task works in a worktree of its own, as `worktreesAgain`
    // reads it: a file that says nothing is one made in a worktree.
    if (file.workspace === 'checkout') return
    if (at.open) {
      this.kept.push({ task, because: 'its agent is open' })
      return
    }
    // Quiet for the keep first: one finished a minute ago may well be opened again.
    const touched = await newestOf([path, join(path, '.git'), await gitIndexOf(path)])
    if (touched === null || this.now - touched < at.keep) return
    // Its own git budget, not a poll's: what this look says decides whether a
    // worktree is removed, so a loaded machine must make it slower and never
    // turn it into "git could not look", which keeps the worktree.
    const base = await resolveBase(checkout, GIT_MS)
    if (base === null) {
      this.kept.push({ task, because: `${project} has no base branch to compare it with` })
      return
    }
    const looked = await probeGit(path, {
      baseRef: base.ref,
      taskBase: file.base,
      task,
      pr: false,
      gitMs: GIT_MS,
    })
    const snapshot = looked.snapshot
    const because = doneWorktreeKept(
      snapshot
        ? {
            branch: snapshot.branch,
            dirty: snapshot.dirty.length,
            // Nothing ahead of the base is contained in it; squashed in is merged too.
            merged: snapshot.ahead === 0 || snapshot.mergedIntoBase,
            base: base.ref,
          }
        : null,
      looked.unread,
    )
    const branch = snapshot?.branch
    if (because !== null || !branch) {
      this.kept.push({ task, because: because ?? 'it is not on a branch' })
      return
    }
    const bytes = await sizeOf(path, this.ask.signal)
    if (this.ask.apply) {
      // Never forced: anything git would call a change since the look keeps it.
      const removed = await git(checkout, ['worktree', 'remove', path], GIT_MS)
      if (!removed.ok) {
        this.kept.push({
          task,
          because: `git would not remove it: ${removed.stderr.trim().split('\n')[0] ?? ''}`,
        })
        return
      }
      await markSwept(this.deps.home, task, { branch, worktree: path, at: new Date(this.now) })
    }
    this.took('worktrees', path, bytes)
  }

  // --- shared build folders

  async builds(): Promise<void> {
    const config = this.deps.config()
    for (const project of Object.values(config.projects)) {
      const shared = project.builds?.shared
      if (!shared) continue
      for (const { folder } of sharedBuildFolders(expandHome(shared))) {
        if (this.ask.signal.aborted) return
        const there = await lstat(folder).catch(ifMissing(null))
        // Never through a link: a folder somebody pointed elsewhere is not Tade's to follow.
        if (!there?.isDirectory()) continue
        const stamp = await lstat(join(folder, USED_STAMP)).catch(ifMissing(null))
        const held = await holderAt(buildLockPath(this.deps.home, folder))
        const inside = (await readdir(folder).catch(ifMissing([]))).map((name) =>
          join(folder, name),
        )
        const touched = (await newestOf([folder, ...inside])) ?? there.mtimeMs
        const because = buildFolderKept(
          {
            stamped: stamp?.isFile() === true,
            held: held ? held.what || `process ${held.pid}` : null,
            touched,
          },
          this.now,
        )
        if (because !== null) continue
        const bytes = await sizeOf(folder, this.ask.signal)
        if (this.ask.apply) await remove(folder, this.ask.signal)
        this.took('builds', folder, bytes)
      }
    }
  }

  /** Away through git where it is one of the checkout's, so git forgets it too; the branch stays. */
  private async removeWorktree(path: string, checkout: string | null): Promise<void> {
    if (checkout) {
      const gone = await git(checkout, ['worktree', 'remove', '--force', path], GIT_MS)
      if (gone.ok) return
    }
    await remove(path, this.ask.signal)
    if (checkout) await git(checkout, ['worktree', 'prune'], GIT_MS)
  }

  /**
   * Whether what is kept differs from what the last line said was: a finished
   * task kept for the same reason is said once, not every few hours.
   */
  private async keptAnew(kept: readonly { task: string; because: string }[]): Promise<boolean> {
    // Not read is said again, with why: one line too many, never one too few.
    const lines = await this.deps.log
      .read({ types: ['disk_swept'] })
      .catch((err: unknown) => this.troubled('what the last sweep kept could not be read', err))
    if (lines === undefined) return true
    const said = lines.at(-1)?.detail.kept
    return JSON.stringify(Array.isArray(said) ? said : []) !== JSON.stringify(kept)
  }

  async finish(): Promise<Swept> {
    const kept = this.kept.slice(0, MOST_NAMED)
    // Asked first, so trouble reading the journal is in the line it writes.
    const keptAnew = this.ask.apply && (await this.keptAnew(kept))
    const swept: Swept = {
      done: this.ask.apply,
      tallies: this.tallies,
      trouble: this.trouble.slice(0, MOST_TROUBLE),
      patches: this.patches,
      kept,
    }
    const anything = Object.values(this.tallies).some((one) => one.count > 0)
    if (this.ask.apply && (anything || this.trouble.length > 0 || keptAnew)) {
      const detail: Record<string, unknown> = {
        trouble: swept.trouble,
        patches: swept.patches,
        ...(kept.length > 0 ? { kept } : {}),
      }
      for (const [kind, one] of Object.entries(this.tallies)) {
        if (one.count > 0) detail[kind] = one
      }
      await this.deps.log
        .append({ type: 'disk_swept', detail })
        .catch((err: unknown) =>
          this.troubled('what the sweep took could not be written down', err),
        )
    }
    return swept
  }
}

function none(): SweptOf {
  return { count: 0, bytes: 0, paths: [] }
}

/** Whether `path` is inside `dir`, by the names alone. */
function within(dir: string, path: string): boolean {
  const inside = relative(resolve(dir), resolve(path))
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
}

/** Every plain file under a folder, never through a link: where under it, and its size. */
async function filesIn(folder: string): Promise<{ path: string; bytes: number }[]> {
  const out: { path: string; bytes: number }[] = []
  const walk = async (dir: string) => {
    for (const one of await readdir(dir, { withFileTypes: true }).catch(ifMissing([]))) {
      const path = join(dir, one.name)
      if (one.isDirectory()) await walk(path)
      else if (one.isFile()) {
        const stat = await lstat(path).catch(ifMissing(null))
        if (stat) out.push({ path: slashed(relative(folder, path)), bytes: stat.size })
      }
    }
  }
  await walk(folder)
  return out
}

/** The newest change among paths that are there; null where none is. */
async function newestOf(paths: readonly (string | null)[]): Promise<number | null> {
  let newest: number | null = null
  for (const path of paths) {
    if (path === null) continue
    const stat = await lstat(path).catch(ifMissing(null))
    if (stat) newest = Math.max(newest ?? 0, stat.mtimeMs)
  }
  return newest
}

/** A linked worktree's index, in its checkout's `.git`, which is what work in it changes. */
async function gitIndexOf(worktree: string): Promise<string | null> {
  const text = await readFile(join(worktree, '.git'), 'utf8').catch(
    (err: NodeJS.ErrnoException) => {
      // A folder (a clone of its own) or nothing at all: the folder's own times say it.
      if (err.code === 'EISDIR' || err.code === 'ENOENT') return ''
      throw err
    },
  )
  const dir = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim()
  return dir ? join(resolve(worktree, dir), 'index') : null
}

/** Compress a file where it is, keeping its time; the size it is now. */
async function gzipped(path: string): Promise<number> {
  const before = await lstat(path)
  const to = `${path}.gz`
  await pipeline(
    createReadStream(path),
    createGzip(),
    createWriteStream(to, { flags: 'wx' }),
  ).catch(async (err: NodeJS.ErrnoException) => {
    // Half a copy is no copy; one somebody else made is theirs.
    if (err.code !== 'EEXIST') {
      await rm(to, { force: true }).catch((cause: unknown) => {
        throw new Error(
          `${err.message}; and the half-written ${to} could not be taken away: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      })
    }
    throw err
  })
  await utimes(to, before.atime, before.mtime)
  await rm(path)
  return (await lstat(to)).size
}
