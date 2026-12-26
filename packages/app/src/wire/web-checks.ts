import { stat } from 'node:fs/promises'
import { besidePaths, type CheckRun, readRunsWithoutTails, recordsPath } from '@tade/checks-core'
import { recordsDir, type Workspace } from '@tade/core'
import { type CheckTreeIn, inTime } from '@tade/web'
import { checkTreeIn } from '../away-checks.ts'

// What ran in each tree, for the away view's checks: every project's checkout
// and every task's own worktree, as their run records (`checks.jsonl`) say.
//
// **A held value and a look behind it**, the shape `Live.actions` has: the
// beat takes the last read at once and never waits, and a read older than
// `RECORDS_MS` starts one more in the background. Only a beat somebody asked
// for builds the collections (`Away.collections`) — and what waits on the
// orchestrator (`undecided.ts`), which folds the same rows every beat, so this
// runs where nobody reads the away view too. A record is two hundred runs and
// two megabytes with their tails, none of which a strip of moments draws
// (`checkTreeIn`), so it is read less them (`readRunsWithoutTails`): a start
// where nothing moved reads the copy kept beside it, not the record. And each
// is read again only when its size or time changed (`stampOf`): a quiet
// project costs one `stat` a look.
//
// Nothing here decides anything about a check. How long one has been red, and
// how much of it crosses, is the projection's (`checkTreesOf`).

/** How old the last read may be before a beat starts another. */
export const RECORDS_MS = 15_000

/** The most one look may take before what it read so far is all it says. */
const LOOK_MS = 5_000

export interface RecordsDeps {
  /** A tree's runs, oldest first, less their tails: `readRunsWithoutTails`, or a counted one in a test. */
  read(dir: string): Promise<readonly CheckRun[]>
  /** What tells one version of a record from the next, or null where there is none. */
  stamp(dir: string): Promise<string | null>
  now(): number
  /** The most one look may take, `LOOK_MS` but in a test. */
  lookMs: number
}

/**
 * The size and time of the record, and of each file of runs kept beside it: a
 * write that changed any of them changed one of these.
 * Null where there is no record — nothing ran there — and a throw where there
 * is one that cannot be looked at, which is a different answer.
 */
export async function stampOf(dir: string): Promise<string | null> {
  const stamps = await Promise.all([recordsPath(dir), ...(await besidePaths(dir))].map(stampAt))
  return stamps.every((one) => one === null)
    ? null
    : stamps
        .map((one) => one ?? '')
        .join(' ')
        .trim()
}

async function stampAt(path: string): Promise<string | null> {
  try {
    const found = await stat(path)
    return `${found.size}:${found.mtimeMs}`
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw problem
  }
}

/** The trees a project's runs are recorded in: its checkout, then each task in a worktree of its own. */
export function treesOf(
  home: string,
  world: Workspace,
): { dir: string; project: string; task: string | null }[] {
  return world.projects.flatMap((project) => [
    { dir: recordsDir(home, project.name), project: project.name, task: null },
    ...project.tasks
      .filter((task) => task.workspace === 'worktree')
      .map((task) => ({
        dir: recordsDir(home, project.name, task.id),
        project: project.name,
        task: task.id,
      })),
  ])
}

export class CheckRecords {
  private held: readonly CheckTreeIn[] | null = null
  private lookedAt = Number.NEGATIVE_INFINITY
  private looking = false
  /** Each record as last read, under the stamp it had: read again only when that moved. */
  private readonly read = new Map<string, { stamp: string | null; tree: CheckTreeIn }>()
  private readonly deps: RecordsDeps

  constructor(deps: Partial<RecordsDeps> = {}) {
    this.deps = {
      read: deps.read ?? readRunsWithoutTails,
      stamp: deps.stamp ?? stampOf,
      now: deps.now ?? Date.now,
      lookMs: deps.lookMs ?? LOOK_MS,
    }
  }

  /** The last read — null before the first — and a look behind it when it has gone stale. */
  heldNow(home: string, world: Workspace): readonly CheckTreeIn[] | null {
    if (!this.looking && this.deps.now() - this.lookedAt >= RECORDS_MS) {
      void this.look(home, world)
    }
    return this.held
  }

  /**
   * One look at every tree, finished or given up on inside `lookMs`. Never
   * throws.
   *
   * **A look that could not read a record is not a look that found it
   * empty.** A tree whose record would not answer — a throw, or no answer in
   * time — keeps what the last read that could said, and one never read yet
   * is left out: a checkout left out is a project the projection calls *not
   * read*, never one where nothing ran.
   */
  async look(home: string, world: Workspace): Promise<void> {
    this.looking = true
    this.lookedAt = this.deps.now()
    try {
      const trees = treesOf(home, world)
      const made = new Map<string, CheckTreeIn>()
      const reading = (async () => {
        for (const one of trees) {
          const tree = await this.treeAt(one).catch(() => null)
          if (tree !== null) made.set(one.dir, tree)
        }
      })()
      await inTime(reading, this.deps.lookMs, undefined)
      const held: CheckTreeIn[] = []
      for (const one of trees) {
        const tree = made.get(one.dir) ?? this.read.get(one.dir)?.tree
        if (tree !== undefined) held.push(tree)
      }
      const dirs = new Set(trees.map((one) => one.dir))
      for (const dir of this.read.keys()) if (!dirs.has(dir)) this.read.delete(dir)
      this.held = held
    } finally {
      this.looking = false
    }
  }

  /** One tree, read again only when its stamp moved. Throws where its record would not answer. */
  private async treeAt(one: { dir: string; project: string; task: string | null }) {
    const stamp = await this.deps.stamp(one.dir)
    const was = this.read.get(one.dir)
    if (was !== undefined && was.stamp === stamp) return was.tree
    const runs = stamp === null ? [] : await this.deps.read(one.dir)
    const tree = checkTreeIn(one.project, one.task, runs)
    this.read.set(one.dir, { stamp, tree })
    return tree
  }
}
