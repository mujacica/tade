import type { LaneRecord } from './registry.ts'

// Terminals that are a linked Tade Server's lanes: a lane here running the
// command `tade/1` hands over for one of its agents (`tade server attach`,
// `@tade/app`'s `wire/server-terminals.ts`) — what pressing enter on an agent
// there opens.
//
// A lane like any terminal: the driver runs it, the registry keeps it, the
// lower pane draws it, and under tmux it outlives the window. What makes one
// an attachment is its id, `remotes/<server>/<n>` in a task `remotes/<server>`
// — a prefix older registries carry, so it stays. `remotes` is a name no
// project may have (checked where one is opened, as `chats` is), so none can
// ever be a repository's — and `terminalsFrom` lists none of them: the
// orchestrator's terminal tools type into shells here, and nothing gets into a
// server's agent but a person at this one or that server's own door.
//
// Its title is the task there, which is how the one already open for an agent
// is put in front again rather than a second opened beside it.

/** The first segment of every attachment's lane id, and a project name nothing may use. */
export const ATTACHED = 'remotes'

/** An attachment, as the lower pane's tab and the window's search for one see it. */
export interface AttachedInfo {
  /** Its lane: `remotes/vps/1`. */
  id: string
  /** The server it is a terminal to, as this one names it. */
  machine: string
  /** The task there whose agent it shows, as its title has it. */
  task: string
  /** When its tab was opened, which a terminal run again in its lane keeps (`LaneRecord.openedAt`). */
  openedAt: number
}

/** Whether this is an attachment's lane — `remotes/<machine>/<n>`. */
export function isAttachedLane(id: string): boolean {
  return /^remotes\/[a-z0-9][a-z0-9-]*\/\d+$/.test(id)
}

/** The live attachments among a registry's lanes, in the order their tabs were opened. */
export function attachedFrom(lanes: readonly LaneRecord[]): AttachedInfo[] {
  return lanes
    .filter((lane) => lane.alive && lane.kind === 'terminal' && isAttachedLane(lane.id))
    .map((lane) => ({
      id: lane.id,
      machine: lane.id.split('/')[1] ?? '',
      task: lane.title,
      openedAt: lane.openedAt ?? lane.startedAt,
    }))
    .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id))
}

/** The attachment already open to this agent there, or null. */
export function attachedTo(
  lanes: readonly LaneRecord[],
  machine: string,
  task: string,
): AttachedInfo | null {
  return attachedFrom(lanes).find((one) => one.machine === machine && one.task === task) ?? null
}

/** The lane id the next attachment to a machine gets: the lowest number no live lane has. */
export function nextAttached(machine: string, lanes: readonly LaneRecord[]): string {
  const taken = new Set(lanes.filter((lane) => lane.alive).map((lane) => lane.id))
  for (let n = 1; ; n++) {
    const id = `${ATTACHED}/${machine}/${n}`
    if (!taken.has(id)) return id
  }
}
