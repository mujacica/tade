import type { Glance, GlanceQueued, GlanceTask, QueueStateNow } from '@tade/protocol/glance'
import { GLANCE_WORDS } from '@tade/protocol/glance'
import type { QueueRow, Snapshot, TaskRow } from '@tade/web/protocol'

// What waits on the person and how each project's queue stands, as a Tade
// Server's own Tade says it over `tade/1` (`glance`, `@tade/protocol`'s
// `glance.ts`): read off the away view's own projection of this Tade
// (`Away.own`) — the rows the web Desk draws, already cleaned (a command as
// `commandOut` made it) and already answered (`deriveState`'s reason, `markOf`'s
// mark, the queue's state, each task's `taskRev`) — never a second fold.

/** Why nothing is said while the window has not looked at the world yet. */
export const NOT_LOOKED_YET = 'your Tade on the server has not looked at its projects yet'

const cut = (text: string, most: number): string =>
  text.length > most ? text.slice(0, most) : text

/** Where a row goes in the order a person answers: what asks them first, finished never. */
function rankOf(task: TaskRow): number {
  if (task.wantsYou || task.question || task.approval !== null || task.inLane) return 0
  if (task.mark === 'failed' || task.stalled) return 1
  if (task.parked) return 2
  if (task.mark === 'working' || task.mark === 'idle') return 3
  return 4
}

function taskOf(task: TaskRow): GlanceTask {
  const command = task.approval?.command ?? null
  const text = command === null ? null : cut(command.text, GLANCE_WORDS)
  return {
    task: cut(task.id, 300),
    project: task.project,
    title: task.title === null ? null : cut(task.title.words, 300),
    mark: task.mark,
    reason: cut(task.reason, 600),
    wantsYou: task.wantsYou,
    question: task.question,
    stalled: task.stalled,
    parked: task.parked,
    checks: task.checks.state,
    approval:
      task.approval === null
        ? null
        : {
            id: cut(task.approval.id, 200),
            tool: cut(task.approval.tool, 120),
            since: task.approval.since,
            command: text,
            notShown:
              command === null ? 0 : command.notShown + command.text.length - (text?.length ?? 0),
          },
    asked: task.inLane
      ? {
          kind: task.inLane.kind,
          says: cut(task.inLane.says, GLANCE_WORDS),
          questions: task.inLane.questions.length,
        }
      : null,
    movedAt: task.movedAt,
    rev: cut(task.rev, 64),
  }
}

/** The queue's state, its lists bounded to what the schema carries. */
function stateOf(state: QueueRow['state']): QueueStateNow {
  switch (state.kind) {
    case 'waiting':
      return {
        kind: 'waiting',
        on: state.on.slice(0, 16).map((one) => cut(one, 300)),
        ...(state.approval
          ? { approval: state.approval.slice(0, 16).map((one) => cut(one, 300)) }
          : {}),
        ...(state.there
          ? {
              there: state.there.slice(0, 16).map((one) => ({
                on: cut(one.on, 300),
                machine: cut(one.machine, 120),
                task: cut(one.task, 300),
                heardAt: one.heardAt,
                silentDays: one.silentDays,
                why: one.why === null ? null : cut(one.why, 300),
              })),
            }
          : {}),
      }
    case 'held':
      return {
        kind: 'held',
        on: state.on === null ? null : cut(state.on, 300),
        because: cut(state.because, 600),
        changed: state.changed,
        by: state.by.slice(0, 16).map((one) => cut(one, 300)),
      }
    case 'there':
      return { ...state, machine: cut(state.machine, 120), why: cut(state.why, 300) }
    default:
      return state
  }
}

function queuedOf(row: QueueRow): GlanceQueued {
  return {
    task: cut(row.task, 300),
    project: row.project,
    state: stateOf(row.state),
    order: row.order,
    place: row.place ?? null,
    waitsOn: row.waitsOn.slice(0, 16).map((one) => ({
      task: cut(one.task, 300),
      why: one.why === null ? null : cut(one.why.words, 300),
    })),
  }
}

/** The glance a snapshot of the away view's own projection says; why not, where there is none. */
export function glanceOf(snapshot: Snapshot | null): Glance | string {
  if (snapshot === null) return NOT_LOOKED_YET
  const tasks = snapshot.tasks
    .filter((one) => !one.finished)
    .map((one, at) => ({ one, at, rank: rankOf(one) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ one }) => taskOf(one))
  const queue = snapshot.queue
    // Another machine's queued work is that machine's to say.
    .filter((one) => one.state.kind !== 'there')
    .map(queuedOf)
    .sort(
      (a, b) =>
        (a.project < b.project ? -1 : a.project > b.project ? 1 : 0) ||
        (a.place ?? Number.MAX_SAFE_INTEGER) - (b.place ?? Number.MAX_SAFE_INTEGER),
    )
  return {
    projects: snapshot.projects.map((one) => ({
      name: one.name,
      open: one.open,
      tasks: one.counts.tasks,
      wantsYou: one.counts.wantsYou,
      working: one.counts.working,
      queued: one.counts.queued,
      limit: one.desk?.limit ?? null,
      paused:
        one.desk?.queue.paused == null
          ? null
          : {
              by: cut(one.desk.queue.paused.by, 120),
              at: one.desk.queue.paused.at,
              everywhere: one.desk.queue.paused.everywhere,
            },
    })),
    projectsMore: 0,
    tasks,
    tasksMore: 0,
    queue,
    queueMore: 0,
  }
}
