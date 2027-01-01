import {
  CUT_SHORT_MARK,
  conflictsOn,
  devServerPorts,
  type Finished,
  gateSaid,
  type KnownTask,
  printable,
  type Workspace,
} from '@tade/core'
import { attachedFrom } from '@tade/workbench/attached'
import { chatsFrom } from '@tade/workbench/chats'
import type { LaneRecord } from '@tade/workbench/registry'
import { terminalsFrom } from '@tade/workbench/terminals'
import type { PendingApproval } from '@tade/workbench/workers'
import type { Change, CommitView } from './frame.ts'
import type { QueuedView, TaskSnapshot, TerminalTab } from './model.ts'

// What git and the journal said, read into the shapes the window draws.
//
// Pure: text in, values out. No clock, no filesystem, no `Live` — which is why
// these are here rather than in `live.ts`, whose subject is the polling and the
// holding. Reading `git log --name-only` has nothing to do with how often
// anybody asks for it, and a parser is worth testing on the bytes a real git
// printed rather than through a window.
//
// Every one of them answers `null`, or leaves a record out, rather than
// guessing: a commit with no `Tade-Task` trailer belongs to nobody, which is
// always an allowed answer.

/**
 * One commit per record, its `Tade-Task` trailer and the files it changed,
 * out of one `git log`. The markers are control characters because a commit
 * subject can hold anything a person can type, and a separator somebody can
 * write by accident is a parser that lies.
 */
export const CHANGED_FORMAT =
  '\u0001%H\u0002%(trailers:key=Tade-Task,valueonly,separator=%x03)\u0002'

/**
 * What `git log --name-only` in `CHANGED_FORMAT` said: which task each commit
 * belongs to, and what it changed. A commit with no trailer belongs to
 * nobody, which is always an allowed answer — it is left out rather than
 * guessed at.
 */
export function changedFrom(
  stdout: string,
  /** Whose the commits with no trailer are, where Tade kept it (`readAttribution`). */
  recorded?: ReadonlyMap<string, string>,
): { commit: string; task: string; paths: string[] }[] {
  const out: { commit: string; task: string; paths: string[] }[] = []
  for (const record of stdout.split('\u0001')) {
    if (record === '') continue
    const [commit = '', trailer = '', rest = ''] = record.split('\u0002')
    const task = trailer.split('\u0003')[0]?.trim() || recorded?.get(commit)
    if (!task) continue
    const paths = rest
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    out.push({ commit, task, paths })
  }
  return out
}

/**
 * Fold what status, the lane registry and the approval queue each know into
 * the one shape the window draws. Pure, because this mapping is the part that
 * decides what you see.
 */
export function snapshotsFrom(
  workspace: Workspace,
  pending: readonly PendingApproval[],
  lanes: readonly LaneRecord[],
  finished: ReadonlyMap<string, Finished> = new Map(),
  queued: ReadonlyMap<string, QueuedView> = new Map(),
  /** Agents working that cannot reach Tade, in their rows' words (`Workbench.unheard`). */
  unheard: ReadonlyMap<string, string> = new Map(),
  /** What a gate holds and where it is with it, in its row's words (`gateRow`). */
  gated: ReadonlyMap<string, readonly string[]> = new Map(),
): TaskSnapshot[] {
  const snapshots: TaskSnapshot[] = []
  for (const project of workspace.projects) {
    for (const task of project.tasks) {
      const lane =
        lanes.find(
          (record) => record.task === task.id && record.kind === 'agent' && record.alive,
        ) ?? lanes.find((record) => record.task === task.id && record.alive)
      const done = finished.get(task.id)
      // What its lanes listen on that is likely a page, where a look said: a link to its dev server.
      // Its own PORT leads, so the page Tade assigned is the first one named.
      const servers = devServerPorts(
        task.lanes.flatMap((one) => one.ports ?? []),
        task.port,
      )
      // What it would collide with, as the look forecast it: a mark on both sides.
      const conflicts = conflictsOn(task.id, project.conflicts)
      snapshots.push({
        task: task.id,
        state: task.state,
        ...(task.bump?.state === 'applied'
          ? { sizeChange: `${task.bump.from} → ${task.bump.to}` }
          : task.bump?.state === 'undone'
            ? { sizeChange: `${task.bump.from} · bump undone` }
            : task.bump_hold || task.bump
              ? { sizeChange: `${task.size ?? 'size'} · bump held` }
              : {}),
        // Over status's own: a lane at work with nobody listening reads as an
        // agent at work, and that is the four hours nobody was told about.
        // A setup stopped at its deadline is marked for as long as the task is
        // drawn: what it began on is not something any later look can see.
        reason:
          unheard.get(task.id) ??
          (task.setup?.how === 'deadline' ? `${task.reason} · ${CUT_SHORT_MARK}` : task.reason),
        // Only where the gate is what its reason says: `withGates` leaves an agent at work alone.
        ...(gateSaid(task.reason) && !unheard.has(task.id) && gated.has(task.id)
          ? { gate: gated.get(task.id) }
          : {}),
        ...(done ? { finished: { by: done.by, summary: done.summary } } : {}),
        ...(task.done ? { done: task.done } : {}),
        ...(task.by ? { by: task.by } : {}),
        ...(task.effort ? { effort: task.effort } : {}),
        ...(task.persona ? { persona: task.persona } : {}),
        ...(queued.has(task.id) ? { queued: queued.get(task.id) } : {}),
        // Kept after it starts: the plan it was part of is still drawn with it,
        // and what it changes is what a later plan is checked against.
        ...(task.start && task.start.after.length > 0 ? { waitsOn: task.start.after } : {}),
        ...(task.start && task.start.touches.length > 0 ? { touches: task.start.touches } : {}),
        ...(servers.length > 0 ? { servers } : {}),
        ...(conflicts.length > 0 ? { conflicts } : {}),
        // Quiet for a while: its mark holds still, as the away view's does.
        ...(task.stalled ? { stalled: true } : {}),
        title: task.title ?? null,
        // Verbatim, as its task file has it: nothing can recover what somebody
        // asked for once it has been reworded, which is why search matches it
        // rather than a summary of it.
        ...(task.intent_spoken ? { intent: task.intent_spoken } : {}),
        branch: task.branch,
        lane: lane?.id ?? null,
        waiting: pending.some((approval) => approval.task === task.id),
        approval: approvalOf(pending, task.id),
        lanes: lanes
          .filter((record) => record.task === task.id && record.alive)
          .sort((a, b) =>
            a.kind === 'agent' ? -1 : b.kind === 'agent' ? 1 : a.id.localeCompare(b.id),
          )
          .map((record) => ({
            id: record.id,
            kind: record.kind,
            // What a shell was named, when it was: an agent is always its task.
            ...(record.kind !== 'agent' && record.title && !/ shell$/.test(record.title)
              ? { title: record.title }
              : {}),
          })),
      })
    }
  }
  return snapshots.sort((a, b) => a.task.localeCompare(b.task))
}

/**
 * The oldest approval a task is waiting on, which is the one to answer first,
 * with which request it is: an answer from the window is matched to exactly it.
 */
function approvalOf(pending: readonly PendingApproval[], task: string): TaskSnapshot['approval'] {
  const first = pending.filter((approval) => approval.task === task).sort((a, b) => a.at - b.at)[0]
  return first ? { tool: first.tool, summary: first.summary, id: approvalId(first) } : null
}

/** Which request an approval is, the same wherever it is read: its run and its id there. */
export function approvalId(approval: Pick<PendingApproval, 'run' | 'requestId'>): string {
  return `${approval.run}:${approval.requestId}`
}

/**
 * The tabs along the bottom, as the lane registry has them: the chats first,
 * then the terminals, so the two conversations in the lower pane — the
 * orchestrator's tab and the chats — sit together and the terminals stay next
 * to the `+` that makes another. Read by every look, and by the window the
 * moment it opens one, so a new tab is where the next look will put it.
 */
export function tabsFrom(lanes: readonly LaneRecord[]): TerminalTab[] {
  return [
    ...[...chatsFrom(lanes), ...terminalsFrom(lanes)].map(({ id, project, name }) => ({
      id,
      project,
      name,
    })),
    // An agent on another machine, typed into here: its lane, as an agent's
    // here is, drawn in the pane when it is pressed and never a tab below
    // (`terminalsOf`) — and so is another of its lanes, its shell, titled by
    // its id there — called by its machine and its name there, which that
    // machine wrote, wherever a terminal's name is said. A shell in one of
    // that machine's projects is titled by the project, no task's, and is a
    // terminal below like any other.
    ...attachedFrom(lanes).map((one) => ({
      id: one.id,
      project: '',
      name: `${one.machine} · ${printable(one.task.slice(one.task.indexOf('/') + 1))}`,
      ...(one.task.includes('/') ? { agentThere: true as const } : {}),
    })),
  ]
}

/**
 * What a task has changed since it branched: committed or not, plus files
 * nobody has added yet. From `git diff --name-status -z <base>`,
 * `git diff --numstat -z <base>` and `git status --porcelain=v2 -z`. Pure, so
 * the parsing is tested against real git output rather than trusted.
 */
export function changesFrom(nameStatus: string, numstat: string, status = ''): Change[] {
  const untracked = status
    .split('\0')
    .filter((field) => field.startsWith('? '))
    .map((field) => field.slice(2))
  return withUntracked(diffFrom(nameStatus, numstat), untracked)
}

/**
 * The diff half of `changesFrom`: everything git tracks that changed since
 * the base, without a word from `git status`. Where status has just looked at
 * the tree anyway, the files it does not track come from what it said
 * (`withUntracked`), and the window asks git for the diff alone.
 */
export function diffFrom(nameStatus: string, numstat: string): Change[] {
  const counts = new Map<string, { added: number | null; removed: number | null }>()
  const stats = numstat.split('\0')
  const count = (value: string | undefined) =>
    value === undefined || value === '-' ? null : Number(value)
  for (let i = 0; i < stats.length; i++) {
    const entry = stats[i]
    if (!entry) continue
    const [added, removed, path] = entry.split('\t')
    if (path === '') {
      // A rename: the old and new paths follow as fields of their own.
      const to = stats[i + 2]
      if (to) counts.set(to, { added: count(added), removed: count(removed) })
      i += 2
    } else if (path !== undefined) {
      counts.set(path, { added: count(added), removed: count(removed) })
    }
  }

  const seen = new Map<string, string>()
  const names = nameStatus.split('\0')
  for (let i = 0; i < names.length; i++) {
    const code = names[i]
    if (!code) continue
    const letter = code[0] ?? 'M'
    if (letter === 'R' || letter === 'C') {
      const to = names[i + 2]
      if (to) seen.set(to, letter === 'R' ? 'R' : 'A')
      i += 2
    } else {
      const path = names[i + 1]
      if (path) seen.set(path, letter === 'T' ? 'M' : letter)
      i += 1
    }
  }

  const out: Change[] = []
  for (const [path, mark] of seen) {
    const counted = counts.get(path)
    out.push({ path, mark, added: counted?.added ?? null, removed: counted?.removed ?? null })
  }
  return out.sort(byPath)
}

/**
 * A diff with the files git does not track added in, each marked `?`: one the
 * diff also names keeps its counts and takes the `?`, as `changesFrom` always
 * gave it.
 */
export function withUntracked(diff: readonly Change[], untracked: readonly string[]): Change[] {
  if (untracked.length === 0) return [...diff]
  const all = new Map(diff.map((change) => [change.path, change]))
  for (const path of untracked) {
    const counted = all.get(path)
    all.set(path, {
      path,
      mark: '?',
      added: counted?.added ?? null,
      removed: counted?.removed ?? null,
    })
  }
  return [...all.values()].sort(byPath)
}

const byPath = (a: Change, b: Change) => a.path.localeCompare(b.path)

/**
 * The commits of a branch, as `git log` with the trailer format and
 * `--shortstat` hands them back: a `\x01` before each, then
 * `<sha>\0<when>\0<subject>\0<Tade-Task trailers>\0`, then what it touched.
 *
 * The record separator is what makes the stat line safe to read: a subject
 * can hold anything, a stat line begins with a space, and without a mark
 * saying where a commit starts the two run into each other.
 *
 * The trailer is git's own mechanism, which is why attribution survives a
 * squash merge and a machine with no Tade on it. A commit that names no task
 * is unattributed, and that is a first-class answer rather than a guess.
 */
export function commitsFrom(
  stdout: string,
  /** Whose the commits with no trailer are, where Tade kept it (`readAttribution`). */
  recorded?: ReadonlyMap<string, string>,
): CommitView[] {
  return stdout.split('\u0001').flatMap((entry) => {
    if (entry.trim() === '') return []
    const [head, ...rest] = entry.split('\u0000\n')
    const [sha, at, subject, trailer] = (head ?? '').split('\u0000')
    if (!sha) return []
    // ` 3 files changed, 48 insertions(+), 12 deletions(-)` — absent for a
    // merge and for a commit that changed nothing, which reads as unknown
    // rather than as zero.
    const stat =
      /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(
        rest.join('\u0000\n'),
      )
    return [
      {
        sha,
        at: Number(at ?? 0) * 1000,
        subject: subject ?? '',
        // Several trailers on one commit is somebody copying a message: the
        // first is the one it was written for.
        task: (trailer ?? '').split(',')[0]?.trim() || recorded?.get(sha) || null,
        files: stat?.[1] ? Number(stat[1]) : null,
        added: stat?.[2] ? Number(stat[2]) : null,
        removed: stat?.[3] ? Number(stat[3]) : null,
      },
    ]
  })
}

/**
 * A line of somebody else's output as a row of the page: no colour, no tabs
 * and no control bytes (`printable`, the one rule). A tab in a row is a row
 * whose width the window and the terminal disagree about, which is the one
 * thing `draw` may never do, so it is two columns before it is anything else.
 */
export function plainly(line: string): string {
  return printable(line.replace(/\t/g, '  '))
}

/** The same tasks, as the resolver wants them. */
export function knownTasks(snapshots: readonly TaskSnapshot[]): KnownTask[] {
  return snapshots.map((snapshot) => ({
    id: snapshot.task,
    project: snapshot.task.split('/')[0] ?? snapshot.task,
    state: snapshot.state,
  }))
}
