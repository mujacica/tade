import type { TadeEvent } from './events.ts'
import { mergeSlugStem } from './sync.ts'

// Which merges of a branch parted from origin's have been proposed here, and
// what became of each: read out of the journal, so a merge that waits is a
// merge nobody proposes twice (`app/src/wire/project-sync.ts`).
//
// **One parting is one fork.** What the two copies of a branch have in common
// is the commit they parted at (`git merge-base`), and it stays that commit
// however much either side commits after it. It moves exactly when one side
// takes in the other's work. So a proposal is remembered by the branch and the
// fork, never by either side's head: a head is another one after every commit.
//
// **What brings a declined merge back**, and nothing else does:
//   1. the two come together in any way — merged, or one fast-forwarded — and
//      part again, which is another fork;
//   2. the person asks for it: `tade_project_sync` on a line of theirs naming
//      the project (`ProjectSync.now`).
// A commit on either side is not a reason, and a reopened window is not one:
// the journal is what remembers. Pure: lines in, answers out, no clock.

/** The kinds of line a proposed merge is read out of. */
export const MERGE_READS = [
  'task_created',
  'task_done',
  'task_moved',
  'task_removed',
  'project_sync_held',
] as const

/** One merge this Tade proposed. */
export interface MergeKnown {
  task: string
  /** The commit the two sides parted at, where its line says (older Tades wrote none). */
  fork: string | null
  /** What it was to bring in, where its line says: origin's head then. */
  target: string | null
  /** Waiting, parked or working; finished; or removed without finishing. */
  state: 'open' | 'finished' | 'removed'
}

/** Which merges are asked about: one branch of one project. */
export interface MergesOf {
  project: string
  branch: string
  /** The names a merge of it has been made under here. */
  stems: readonly string[]
}

/** Every merge proposed of one branch here, oldest first. */
export function mergesKnown(lines: readonly TadeEvent[], of: MergesOf): MergeKnown[] {
  const found = new Map<string, MergeKnown>()
  const prefixes = of.stems.map((stem) => `${of.project}/${stem}-`)
  for (const line of lines) {
    if (line.type === 'project_sync_held') {
      const detail = line.detail as Record<string, unknown>
      const { proposal } = detail
      // Only the line written as one was made says what it was made for.
      if (typeof proposal !== 'string' || typeof detail.target !== 'string') continue
      if (detail.branch !== of.branch || detail.project !== of.project) continue
      // A merge another machine's branch was proposed for is not this parting.
      if (typeof detail.source === 'string' && detail.source !== 'origin') continue
      found.set(proposal, {
        task: proposal,
        fork: text(detail.fork),
        target: detail.target,
        state: found.get(proposal)?.state ?? 'open',
      })
    } else if (line.type === 'task_created' && line.task !== null) {
      // Made and not written down as proposed yet, or by a Tade that wrote no more than this.
      const task = line.task
      if (found.has(task) || !prefixes.some((prefix) => task.startsWith(prefix))) continue
      found.set(task, { task, fork: null, target: null, state: 'open' })
    } else if (line.task !== null && found.has(line.task)) {
      const one = found.get(line.task) as MergeKnown
      if (line.type === 'task_done') one.state = 'finished'
      // Moved to another machine, before machine links went: nothing here follows it now.
      else if ((line.type === 'task_removed' || line.type === 'task_moved') && one.state === 'open')
        one.state = 'removed'
    }
  }
  return [...found.values()]
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** The newest merge of the branch still waiting, parked or working, or null. */
export function openMerge(known: readonly MergeKnown[]): MergeKnown | null {
  return known.filter((one) => one.state === 'open').at(-1) ?? null
}

/**
 * The merge already proposed for this very parting, whatever became of it, or
 * null: by the fork, or — for one an older Tade wrote — by origin's head it
 * was proposed for.
 */
export function mergeHad(
  known: readonly MergeKnown[],
  parting: { fork: string | null; target: string },
): MergeKnown | null {
  return (
    known
      .filter(
        (one) =>
          (one.fork !== null && one.fork === parting.fork) ||
          (one.fork === null && one.target === parting.target),
      )
      .at(-1) ?? null
  )
}

/** The names a merge of a branch may have been made under. */
export function mergeStems(branch: string, former: string): readonly string[] {
  return [mergeSlugStem(branch), former]
}
