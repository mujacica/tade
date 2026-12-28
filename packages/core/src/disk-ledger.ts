import { bytesSaid } from './backup.ts'
import type { TadeEvent } from './events.ts'

// The disk ledger: how much each agent's folders grew, and where the disk went.
//
// On 26–27 Dec `disk_low` fired four times, free space fell to 14.1 GB, and
// "where did my disk go" took four messages and a `du` the orchestrator ran
// inline. So while a window is open it measures, once an hour, the folders
// running agents write in — where each works, its harness's scratch folder,
// and the build folders made from it (Xcode's DerivedData and any shared build
// folders a project declares) — and writes what it found as one
// `disk_measured` line. Everything here is a fold over those lines; nothing
// keeps a tally.
//
// **Growth, not bytes written.** A folder's size is what `du` can say; a file
// written and deleted between two looks is not in it. That is the figure a full
// disk is about, and it is called growth wherever it is said.
//
// **A shared folder is nobody's.** A project's own checkout, where several
// agents work at once (`workspace: checkout`), is counted by folder and never
// put down to one agent — the guide's "uncommitted work in a shared checkout is
// nobody's". Its declared shared build folders are shared too, even while one
// agent is running. A folder only one agent works in is that agent's.
//
// Pure: no I/O, no clock reads (take `now`), no async.

/** What a folder is to the agents that write in it. */
export type DiskFolderKind = 'work' | 'scratch' | 'build'

/** One folder as one look measured it. */
export interface DiskMeasure {
  path: string
  /** Its size in bytes, or null where the look could not say (gone, unreadable, too slow). */
  bytes: number | null
  kind: DiskFolderKind
  /** The tasks whose agents write in it. */
  tasks: string[]
  /**
   * Whether it is shared: a project's own checkout or declared build folder, or
   * more than one task's.
   */
  shared: boolean
}

/** One folder's growth over a span, and whose it is. */
export interface FolderGrowth {
  path: string
  kind: DiskFolderKind
  tasks: string[]
  shared: boolean
  /** Its size at the newest look that could say. */
  bytes: number
  /** How much it grew since the span began, or since it was first measured where that is later. */
  grew: number
  /** When the figure it grew from was taken (ms). */
  from: number
}

/** One agent's growth over a span, from the folders that are its alone. */
export interface AgentGrowth {
  task: string
  grew: number
  /** Its folders' size now. */
  bytes: number
  /** Shared folders it writes in too, whose growth is not counted as its. */
  sharing: string[]
}

export interface DiskLedger {
  /** Biggest growth first. */
  folders: FolderGrowth[]
  agents: AgentGrowth[]
  /** When the newest look was, or null for none. */
  at: number | null
  /** How many looks are in the span. */
  looks: number
}

/** A day: what "since yesterday" means. */
export const DAY_MS = 24 * 3_600_000

const timeOf = (event: TadeEvent): number => {
  const at = Date.parse(event.ts)
  return Number.isNaN(at) ? 0 : at
}

/** The folders a `disk_measured` line says, skipping any it cannot read. */
export function measuresOf(event: TadeEvent): DiskMeasure[] {
  if (event.type !== 'disk_measured' || !Array.isArray(event.detail.folders)) return []
  return (event.detail.folders as unknown[]).flatMap((raw) => {
    const one = raw as Partial<DiskMeasure> | null
    if (!one || typeof one.path !== 'string') return []
    const kind: DiskFolderKind = one.kind === 'scratch' || one.kind === 'build' ? one.kind : 'work'
    return [
      {
        path: one.path,
        bytes: typeof one.bytes === 'number' && Number.isFinite(one.bytes) ? one.bytes : null,
        kind,
        tasks: Array.isArray(one.tasks)
          ? one.tasks.filter((task): task is string => typeof task === 'string')
          : [],
        shared: one.shared === true,
      },
    ]
  })
}

/**
 * The ledger since `since`: each folder's growth from the last look at or
 * before then (or its first look after, where it was not measured yet), to its
 * newest look; each agent's from the folders that were its alone. A folder no
 * look could size is left out rather than counted as nought.
 */
export function diskLedgerFrom(events: readonly TadeEvent[], since: number): DiskLedger {
  const before = new Map<string, { bytes: number; at: number }>()
  const first = new Map<string, { bytes: number; at: number }>()
  const newest = new Map<string, DiskMeasure & { bytes: number }>()
  let at: number | null = null
  let looks = 0
  for (const event of events) {
    if (event.type !== 'disk_measured') continue
    const when = timeOf(event)
    if (when > since) {
      looks++
      at = Math.max(at ?? 0, when)
    }
    for (const one of measuresOf(event)) {
      if (one.bytes === null) continue
      const seen = { bytes: one.bytes, at: when }
      if (when <= since) {
        before.set(one.path, seen)
        continue
      }
      if (!first.has(one.path)) first.set(one.path, seen)
      newest.set(one.path, { ...one, bytes: one.bytes })
    }
  }
  const folders: FolderGrowth[] = []
  for (const [path, now] of newest) {
    const start = before.get(path) ?? first.get(path)
    if (!start) continue
    folders.push({
      path,
      kind: now.kind,
      tasks: now.tasks,
      shared: now.shared,
      bytes: now.bytes,
      grew: now.bytes - start.bytes,
      from: start.at,
    })
  }
  folders.sort((a, b) => b.grew - a.grew || a.path.localeCompare(b.path))
  const agents = new Map<string, AgentGrowth>()
  for (const folder of folders) {
    for (const task of folder.tasks) {
      const one = agents.get(task) ?? { task, grew: 0, bytes: 0, sharing: [] }
      if (folder.shared) one.sharing.push(folder.path)
      else {
        one.grew += folder.grew
        one.bytes += folder.bytes
      }
      agents.set(task, one)
    }
  }
  return {
    folders,
    agents: [...agents.values()].sort((a, b) => b.grew - a.grew || a.task.localeCompare(b.task)),
    at,
    looks,
  }
}

/** The question id an agent past its soft cap is asked under: once per task. */
export const diskCapQuestion = (task: string): string => `disk-cap:${task}`

/** Whether a question is one the ledger asked. */
export const isDiskCapQuestion = (id: string): boolean => id.startsWith('disk-cap:')

/**
 * The agents whose own folders grew past `cap` bytes since they were first
 * measured, and that were not asked about yet (`asked`, the question ids
 * already in the journal). Shared folders never count toward one.
 */
export function pastSoftCap(
  events: readonly TadeEvent[],
  cap: number,
  asked: ReadonlySet<string>,
): AgentGrowth[] {
  if (!(cap > 0)) return []
  return diskLedgerFrom(events, Number.NEGATIVE_INFINITY).agents.filter(
    (one) => one.grew > cap && !asked.has(diskCapQuestion(one.task)),
  )
}

/** The Inbox question for an agent past its soft cap, in Tade's words. */
export function diskCapSays(one: AgentGrowth, cap: number): string {
  return `${one.task}'s folders grew ${bytesSaid(one.grew)} since its agent began, past the ${bytesSaid(cap)} soft cap (disk.agent_soft_gb). Nothing was stopped — what should happen?`
}

/** The answers it offers: the orchestrator does what was picked. */
export const DISK_CAP_ANSWERS = ['Let it carry on', 'Stop its agent'] as const

/** A growth as it is said: signed, so a folder that shrank says so. */
export function grewSaid(bytes: number): string {
  return bytes < 0 ? `−${bytesSaid(-bytes)}` : `+${bytesSaid(bytes)}`
}
