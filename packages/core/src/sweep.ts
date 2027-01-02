import { bytesSaid } from './backup.ts'
import { CHATS, HERE } from './chat.ts'
import type { TadeEvent } from './events.ts'
import { CONVERSATION_NAME } from './fresh.ts'
import { type Document, documentsIn, documentsToCompact } from './produces.ts'

// What the disk sweep may take, as rules: the journal and a listing in, what
// goes and why out. The file work is `@tade/workbench`'s `sweep.ts`.
//
// Agents filled a Mac twice. On 13 December 2026 the person cleared 136 GB by
// hand: 13 GB in 1,158 of Claude Code's session folders nothing owned any
// more, 10 GB of screenshots and films in one project's documents, gigabytes
// of conversations of tasks long removed, a batch tree per project and patches
// nobody would apply. Each had a rule that kept it — a folder kept for good
// when a process was still running at removal, a document folder whose only
// cleanup took the markdown and left the films beside it — and nothing that
// ever let go. So each kind here is a rule that does, and each rule's first
// clause is what it may never take:
//
// - a live agent's anything (the workbench checks its lanes, the harness's own
//   records and every process's command line and open files);
// - a document nobody decided about, or one whose follow-up is still running
//   (`documentsToCompact`'s own rule, never a weaker one);
// - the orchestrator's conversation, a chat's or a thread agent's
//   (`CONVERSATION_NAME`, `CHATS`, `HERE`);
// - anything outside Tade's home or a harness's own folders: a person's
//   repository is never a path any of these rules can name.
//
// Pure, and takes `now`: the clock is the caller's.

/** How long a session's temporary folder has to have been still before the sweep may take it. */
export const SCRATCH_IDLE_MS = 86_400_000

/** A saved-patches folder younger than this is kept whatever the count says. */
export const SAVED_YOUNGEST_MS = 86_400_000

/** A file smaller than this is never pruned out of a document's folder: it costs nothing. */
export const PRUNE_FROM_BYTES = 64 * 1024

const DAY = 86_400_000

/** One thing a rule would take, and the sentence it is taken with. */
export interface SweepTaken {
  task: string
  because: string
}

/** A journal timestamp as a moment; an unreadable one counts as now, so it is never old. */
function when(ts: string | undefined, now: number): number {
  const at = ts === undefined ? Number.NaN : Date.parse(ts)
  return Number.isNaN(at) ? now : at
}

function days(ms: number): string {
  const n = Math.floor(ms / DAY)
  return `${n} day${n === 1 ? '' : 's'}`
}

/**
 * The tasks whose documents folder may lose its big binaries — screenshots,
 * films, archives — keeping its text and one picture.
 *
 * **Only where every document the task produced is settled**: each one either
 * one the documents cleanup may take (`documentsToCompact`: decided about at
 * least `keep` ago, everything queued off it finished, its agent not started
 * again), or already deleted — by a person or that cleanup — at least `keep`
 * ago with its follow-up finished. A task with one document nobody decided
 * about keeps every file in its folder, however old. A task whose agent was
 * started again since it last finished keeps everything too: it may be
 * writing there now.
 */
export function documentFoldersToPrune(
  events: readonly TadeEvent[],
  now: number,
  keep: number,
  /** What `documentsIn` says of the same events, where the caller has it. */
  produced: readonly Document[] = documentsIn(events),
): SweepTaken[] {
  const compactable = new Set(
    documentsToCompact(events, now, keep).map(
      ({ document }) => `${document.task}\0${document.path}`,
    ),
  )
  const last = new Map<string, string>()
  for (const event of events) {
    if (!event.task) continue
    if (
      event.type === 'run_started' ||
      event.type === 'task_done' ||
      event.type === 'task_removed'
    ) {
      last.set(event.task, event.type)
    }
  }
  const finished = (task: string) => last.get(task) !== 'run_started' && last.has(task)
  const byTask = new Map<string, Document[]>()
  for (const one of produced) {
    byTask.set(one.task, [...(byTask.get(one.task) ?? []), one])
  }
  const out: SweepTaken[] = []
  for (const [task, all] of byTask) {
    if (last.get(task) === 'run_started') continue
    // Named and never written: nothing in the folder is a document's.
    const written = all.filter((one) => one.state !== 'missing')
    if (written.length === 0) continue
    const settled = written.every((one) => {
      if (compactable.has(`${one.task}\0${one.path}`)) return true
      if (one.state !== 'deleted' && one.state !== 'gone') return false
      if (!one.followed.every(finished)) return false
      const decided = one.triaged?.at ?? one.deleted?.at ?? one.removedAt ?? undefined
      return now - when(decided, now) >= keep
    })
    if (!settled) continue
    out.push({
      task,
      because: `every document it produced was decided about over ${days(keep)} ago, and nothing queued off one is still running`,
    })
  }
  return out
}

/**
 * The tasks whose harness conversation may be archived or deleted: removed
 * at least `keep` ago, or of a project that is not open any more and quiet
 * for as long.
 *
 * **Never the orchestrator's conversation** — it is named like a task of the
 * `tade` project (`CONVERSATION_NAME`) — **and never a chat's**, which can be
 * brought back. A task made again after its removal under the same name is
 * not removed. Oldest first.
 */
export function transcriptsToSettle(
  events: readonly TadeEvent[],
  now: number,
  keep: number,
  open: readonly string[],
): SweepTaken[] {
  const removed = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const event of events) {
    const task = event.task
    if (!task?.includes('/')) continue
    const at = when(event.ts, now)
    seen.set(task, Math.max(seen.get(task) ?? 0, at))
    if (event.type === 'task_removed') removed.set(task, at)
    else if (event.type === 'task_created') removed.delete(task)
  }
  const projects = new Set(open)
  const out: (SweepTaken & { at: number })[] = []
  for (const [task, at] of seen) {
    if (CONVERSATION_NAME.test(task)) continue
    const project = task.split('/')[0] ?? ''
    if (project === CHATS || project === HERE) continue
    const gone = removed.get(task)
    if (gone !== undefined && now - gone >= keep) {
      out.push({ task, at: gone, because: `it was removed ${days(now - gone)} ago` })
    } else if (!projects.has(project) && now - at >= keep) {
      out.push({
        task,
        at,
        because: `its project ${project} is closed, and nothing has happened in it for ${days(now - at)}`,
      })
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ task, because }) => ({ task, because }))
}

/** A removed task's conversation, kept compressed, as the rule below reads one. */
export interface ArchivedOne {
  path: string
  bytes: number
  /** When it was archived, in ms. */
  at: number
}

/**
 * The archived conversations to let go of, oldest first, each with why: every
 * one archived at least `keepDays` ago, then the oldest of the rest until what
 * is left fits in `keepBytes`. Nought is no limit, for either.
 */
export function archivesToPrune<T extends ArchivedOne>(
  archived: readonly T[],
  now: number,
  keepDays: number,
  keepBytes: number,
): (T & { because: string })[] {
  const oldest = [...archived].sort((a, b) => a.at - b.at)
  const out: (T & { because: string })[] = []
  let total = oldest.reduce((sum, one) => sum + one.bytes, 0)
  for (const one of oldest) {
    if (keepDays > 0 && now - one.at >= keepDays * DAY) {
      out.push({ ...one, because: `it was archived ${days(now - one.at)} ago` })
    } else if (keepBytes > 0 && total > keepBytes) {
      out.push({
        ...one,
        because: `archived conversations came to ${bytesSaid(total)}, past ${bytesSaid(keepBytes)}, and it was the oldest`,
      })
    } else continue
    total -= one.bytes
  }
  return out
}

/**
 * The tasks the journal says are finished now: whose latest word is a
 * `task_done` — not started again since, not sent back by its gate (an agent
 * still running is told rather than started), not made again, not removed (a
 * removed task's worktree is the other rule's).
 */
export function finishedTasks(events: readonly TadeEvent[]): Set<string> {
  const last = new Map<string, TadeEvent>()
  for (const event of events) {
    if (!event.task) continue
    if (
      event.type === 'task_done' ||
      // Brought back by Tade itself after a restart, nobody started it on anything.
      (event.type === 'run_started' && event.detail.back !== true) ||
      event.type === 'task_created' ||
      event.type === 'task_removed' ||
      (event.type === 'gate_settled' && event.detail.how === 'sent back')
    ) {
      last.set(event.task, event)
    }
  }
  return new Set([...last].flatMap(([task, event]) => (event.type === 'task_done' ? [task] : [])))
}

/** What git said of a finished task's worktree, as far as taking it goes. */
export interface DoneWorktreeLook {
  /** The branch it is on; null where HEAD is not on one. */
  branch: string | null
  /** Paths changed and not committed, untracked ones included. */
  dirty: number
  /** Everything on its branch is in the base: nothing ahead of it, or squashed in (`mergedIntoBase`). */
  merged: boolean
  /** The base it was compared with. */
  base: string
}

/**
 * Why a finished task's worktree is kept, or null where it may go. **Only a
 * worktree with nothing in it that is not already in the base**: on a branch,
 * which is kept; nothing uncommitted, untracked included; and every commit's
 * work in the base, so nothing is unpushed that the base does not hold. A
 * look git could not make (`null`) keeps it. Whether the task is finished, in
 * a worktree of its own, with no agent open and quiet for the keep, is asked
 * before git is.
 */
export function doneWorktreeKept(look: DoneWorktreeLook | null, unread?: string): string | null {
  if (look === null) return `git could not look at it${unread ? `: ${unread}` : ''}`
  if (look.dirty > 0) {
    return `it has ${look.dirty} change${look.dirty === 1 ? '' : 's'} not committed`
  }
  if (look.branch === null) return 'it is not on a branch'
  if (!look.merged) return `${look.branch} is not merged into ${look.base}`
  return null
}

/** One entry of a folder that keeps a bounded number of things: its path, and when it last changed. */
export interface KeptEntry {
  path: string
  touched: number
}

/**
 * Which of one folder's entries go: every one older than `keep`, and past the
 * newest `most` every one older than a day (`SAVED_YOUNGEST_MS`) — so a burst
 * of removals never takes the patch saved a minute ago.
 */
export function pastKeeping(
  entries: readonly KeptEntry[],
  now: number,
  keep: number,
  most: number,
): KeptEntry[] {
  const newest = [...entries].sort((a, b) => b.touched - a.touched)
  return newest.filter(
    (one, rank) =>
      now - one.touched >= keep || (rank >= most && now - one.touched >= SAVED_YOUNGEST_MS),
  )
}

/** Files read as text: kept in a pruned documents folder whatever their size. */
const TEXT =
  /\.(md|markdown|txt|text|json|jsonl|ya?ml|toml|csv|tsv|html?|css|xml|svg|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|sh|sql|diff|patch|log|ini|conf)$/i

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|tiff?|heic)$/i

/** A file in a documents folder: where it is under the folder, and its size. */
export interface DocumentFile {
  path: string
  bytes: number
}

/** Whether a file name reads as text, and so is kept. */
export function readsAsText(path: string): boolean {
  return TEXT.test(path)
}

/**
 * What pruning one documents folder takes: every file that is not text, is at
 * least `PRUNE_FROM_BYTES`, and is not the one picture kept. The picture is
 * the first one any of its text names (`texts`, the text files' contents),
 * and otherwise the first by name — so what the document shows still has
 * one picture of it, and which one is always the same answer.
 */
export function pruneOf(
  files: readonly DocumentFile[],
  texts: readonly string[],
): { kept: string | null; take: DocumentFile[] } {
  const images = files
    .filter((one) => IMAGE.test(one.path))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
  const named = images.find((one) => {
    const name = one.path.split('/').at(-1) ?? one.path
    return texts.some((text) => text.includes(name))
  })
  const kept = (named ?? images[0])?.path ?? null
  return {
    kept,
    take: files.filter(
      (one) => one.path !== kept && !readsAsText(one.path) && one.bytes >= PRUNE_FROM_BYTES,
    ),
  }
}

/** How many of a kind a sweep took, and their size. */
export interface SweptTally {
  count: number
  bytes: number
}

/** What one pass of the sweep took, by kind, as a `disk_swept` line carries it. */
export const SWEPT_KINDS = {
  scratch: 'agents’ temporary folders',
  documents: 'pictures and films out of decided documents',
  transcripts: 'conversations of removed tasks',
  batch: 'batch trees',
  saved: 'saved patches',
  kept: 'copies of removed agents’ work that main has now',
  worktrees: 'worktrees of removed or finished tasks',
  builds: 'shared build folders nobody built in for a day',
} as const

export type SweptKind = keyof typeof SWEPT_KINDS

/** What a sweep took, or would take, in one sentence; null where nothing. */
export function sweptSays(
  tallies: Partial<Record<SweptKind, SweptTally>>,
  done: boolean,
): string | null {
  const parts = (Object.keys(SWEPT_KINDS) as SweptKind[]).flatMap((kind) => {
    const one = tallies[kind]
    return one && one.count > 0
      ? [`${one.count} ${SWEPT_KINDS[kind]} (${bytesSaid(one.bytes)})`]
      : []
  })
  if (parts.length === 0) return null
  const total = Object.values(tallies).reduce((sum, one) => sum + (one?.bytes ?? 0), 0)
  return `${done ? 'Tade cleaned up' : 'Tade could clean up'} ${bytesSaid(total)}: ${parts.join(', ')}.`
}

/** One folder taking room on a disk, by what it is. */
export interface DiskConsumer {
  path: string
  bytes: number
  /** Tade's own to clean (the sweep's kinds), or a person's to decide about. */
  whose: 'tade' | 'person'
}

/**
 * The warning a low disk is, for the orchestrator: what is free, the biggest
 * folders, and what Tade could clean itself against what needs a person.
 */
export function diskLowSays(low: {
  path: string
  free: number
  size: number
  top: readonly DiskConsumer[]
  could: string | null
  /** Folders of projects whoever is told may not hear of: counted, and never named. */
  kept?: readonly DiskConsumer[]
}): string {
  const share = low.size > 0 ? Math.round((low.free / low.size) * 1000) / 10 : 0
  const mine = low.top.filter((one) => one.whose === 'tade')
  const theirs = low.top.filter((one) => one.whose === 'person')
  const kept = low.kept ?? []
  const listed = (all: readonly DiskConsumer[]) =>
    all.map((one) => `  ${one.path} — ${bytesSaid(one.bytes)}`).join('\n')
  return [
    `The disk under ${low.path} is running out: ${bytesSaid(low.free)} free of ${bytesSaid(low.size)} (${share}%).`,
    low.could ?? 'Nothing is left that Tade may clean up by itself.',
    ...(mine.length > 0 ? ['What Tade keeps there, biggest first:', listed(mine)] : []),
    ...(theirs.length > 0
      ? [
          'What needs a person — kept because somebody may still want it (undecided documents, conversations, work in progress):',
          listed(theirs),
        ]
      : []),
    ...(kept.length > 0
      ? [
          `Not named here: ${kept.length} more, ${bytesSaid(kept.reduce((sum, one) => sum + one.bytes, 0))} in all, of projects you do not hear of.`,
        ]
      : []),
    'Tell the person, and say which of these they could look at; delete nothing of theirs yourself.',
  ].join('\n')
}
