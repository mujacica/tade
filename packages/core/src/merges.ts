import type { TadeEvent } from './events.ts'
import type { FleetMachine } from './fleet-waits.ts'
import { foldOf } from './lines-index.ts'
import { type BringTrouble, mergeSlugStem } from './sync.ts'

// Which merges of a parted branch have been proposed, on any of the person's
// machines, and what became of each: read out of this machine's journal and
// the copies of the others' kept here (`feeds.ts`), so a merge that waits on
// one machine is a merge no other proposes (`app/src/wire/project-sync.ts`).
//
// **One parting is one fork.** What two copies of a branch have in common is
// the commit they parted at (`git merge-base`), and it stays that commit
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
// the journal is what remembers.
//
// **What a machine's journal does not say is never taken for "nothing is
// open".** A merge that moved to a machine whose journal here does not show
// it taken yet is still open. Pure: lines in, answers out, no clock.
//
// **Each journal is gone through once**, and after that only what it grew by
// (`read`): a hub keeps 90,000 lines of a busy laptop, and going through them
// again for every look at a parted branch held the window's thread for 0.1 s.

/** The kinds of line a proposed merge is read out of. */
export const MERGE_READS = [
  'task_created',
  'task_done',
  'task_moved',
  'task_taken',
  'task_removed',
  'project_sync_held',
] as const

const TRIED: readonly BringTrouble['kind'][] = ['conflict', 'red', 'unchecked']

/** One merge somebody's Tade proposed. */
export interface MergeKnown {
  /** The machine it was proposed on, by its name here; null for this one. */
  machine: string | null
  /** Its task there. */
  task: string
  /** The commit the two sides parted at, where its line says (older Tades wrote none). */
  fork: string | null
  /** What it was to bring in: a source and its head, where its line says. */
  source: string | null
  target: string | null
  /** Why Tade had not brought the two together itself, where it had tried; null where it had not. */
  tried: BringTrouble['kind'] | null
  /** The files that conflict, or that the red tests named, where it was proposed for those. */
  files: readonly string[]
  /** Its own branch, where its journal says: what a finished one is brought in from. */
  ref: string | null
  /** Waiting, parked or working somewhere; finished; or removed without finishing. */
  state: 'open' | 'finished' | 'removed'
}

/** Which merges are asked about: one branch of one repository. */
export interface MergesOf {
  /** The project here. */
  project: string
  /** Its repository (`repositoryNamed`), the same on every machine; null where it has no name. */
  repository: string | null
  branch: string
  /** The names a merge of it has been made under here. */
  stems: readonly string[]
}

/** Where each task of one journal ended, left or arrived, in the journal's order. */
type Went = Map<string, TadeEvent[]>

/** The lines of one journal a merge is read out of, in its order. */
interface Read {
  /** Where one may have been proposed or made. */
  proposing: TadeEvent[]
  went: Went
}

const read = foldOf<Read>(
  () => ({ proposing: [], went: new Map() }),
  (state, line) => {
    if (line.type === 'project_sync_held' || line.type === 'task_created') {
      state.proposing.push(line)
    } else if (
      line.type === 'task_done' ||
      line.type === 'task_removed' ||
      line.type === 'task_moved' ||
      line.type === 'task_taken'
    ) {
      if (line.task === null) return
      const lines = state.went.get(line.task)
      if (lines) lines.push(line)
      else state.went.set(line.task, [line])
    }
  },
)

/** Every merge proposed of one branch, on this machine and the others, oldest first on each. */
export function mergesKnown(
  own: readonly TadeEvent[],
  machines: readonly FleetMachine[],
  of: MergesOf,
): MergeKnown[] {
  const journals = [
    { machine: null as string | null, lines: own },
    ...machines.map((one) => ({ machine: one.called ?? one.name, lines: one.lines })),
  ]
  const reads = journals.map(({ machine, lines }) => ({ machine, read: read(lines) }))
  const all = reads.map((one) => one.read.went)
  return reads.flatMap((one) => proposedIn(one.machine, one.read, of, all))
}

function proposedIn(
  machine: string | null,
  { proposing, went }: Read,
  of: MergesOf,
  all: readonly Went[],
): MergeKnown[] {
  const found = new Map<string, MergeKnown>()
  const prefixes = of.stems.map((stem) => `${of.project}/${stem}-`)
  for (const line of proposing) {
    if (line.type === 'project_sync_held') {
      const detail = line.detail as Record<string, unknown>
      const { proposal } = detail
      // Only the line written as one was made says what it was made for.
      if (typeof proposal !== 'string' || typeof detail.target !== 'string') continue
      if (detail.branch !== of.branch || !sameProject(detail, of)) continue
      found.set(proposal, {
        machine,
        task: proposal,
        fork: text(detail.fork),
        source: text(detail.source),
        target: detail.target,
        tried: TRIED.find((one) => one === detail.tried) ?? null,
        ref: found.get(proposal)?.ref ?? null,
        files: Array.isArray(detail.files)
          ? detail.files.filter((one): one is string => typeof one === 'string')
          : [],
        state: 'open',
      })
    } else if (line.type === 'task_created' && line.task !== null) {
      // Made and not written down as proposed yet, or by a Tade that wrote no more than this.
      const task = line.task
      if (found.has(task) || !prefixes.some((prefix) => task.startsWith(prefix))) continue
      found.set(task, {
        machine,
        task,
        fork: null,
        source: null,
        target: null,
        tried: null,
        files: [],
        ref: text(line.detail.branch),
        state: 'open',
      })
    }
  }
  for (const one of found.values()) one.state = stateOf(one.task, went, all, 0)
  return [...found.values()]
}

/** Whether a line is about this repository: by its name where the line gives one, else by the project's. */
function sameProject(detail: Record<string, unknown>, of: MergesOf): boolean {
  if (typeof detail.repository === 'string' && of.repository !== null) {
    return detail.repository === of.repository
  }
  return detail.project === of.project
}

/** How many moves are followed before it is left as open: longer than any real chain. */
const HOPS_MOST = 16

/** What became of a task, its moves followed into whichever journal shows it taken. */
function stateOf(
  task: string,
  went: Went,
  all: readonly Went[],
  hops: number,
): MergeKnown['state'] {
  let state: MergeKnown['state'] = 'open'
  let as: string | null = null
  for (const line of went.get(task) ?? []) {
    if (line.type === 'task_done') state = 'finished'
    else if (line.type === 'task_removed' && state === 'open') state = 'removed'
    else if (line.type === 'task_moved') as = text(line.detail.as)
  }
  if (state === 'finished' || as === null || hops >= HOPS_MOST) return state
  const took = as
  for (const there of all) {
    const taken = there
      .get(took)
      ?.some((line) => line.type === 'task_taken' && line.detail.was === task)
    if (taken) return stateOf(took, there, all, hops + 1)
  }
  // Moved, and no journal here shows where it got to: open as far as anybody here knows.
  return 'open'
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** The newest merge of the branch still waiting, parked or working anywhere, or null. */
export function openMerge(known: readonly MergeKnown[]): MergeKnown | null {
  return known.filter((one) => one.state === 'open').at(-1) ?? null
}

/**
 * The merge already proposed for this very parting, whatever became of it, or
 * null: by the fork, or — for one an older Tade wrote — by this machine having
 * proposed that source's head.
 */
export function mergeHad(
  known: readonly MergeKnown[],
  parting: { fork: string | null; from: string; target: string },
): MergeKnown | null {
  return (
    known
      .filter(
        (one) =>
          (one.fork !== null && one.fork === parting.fork) ||
          (one.fork === null &&
            one.machine === null &&
            one.source === parting.from &&
            one.target === parting.target),
      )
      .at(-1) ?? null
  )
}

/** A merge as a sentence here names it: `app/merge-main-abc1234`, or `… on ipax`. */
export function mergeNamed(one: Pick<MergeKnown, 'machine' | 'task'>): string {
  return one.machine === null ? one.task : `${one.task} on ${one.machine}`
}

/** The names a merge of a branch from one source may have been made under. */
export function mergeStems(branch: string, former: string): readonly string[] {
  return [mergeSlugStem(branch), former]
}
