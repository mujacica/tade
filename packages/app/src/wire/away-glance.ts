import type {
  Glance,
  GlanceAsked,
  GlanceDocument,
  GlanceLimit,
  GlancePlace,
  GlanceQueued,
  GlanceSpend,
  GlanceTask,
  GlanceVitals,
  QueueStateNow,
} from '@tade/protocol/glance'
import {
  GLANCE_DOCUMENT_WORDS,
  GLANCE_DOCUMENTS_MOST,
  GLANCE_LIMITS_MOST,
  GLANCE_NAME_MOST,
  GLANCE_WORDS,
} from '@tade/protocol/glance'
import { placesGlanced } from '@tade/web/place-rows'
import type { PlanRow, QueueRow, Snapshot, TaskRow } from '@tade/web/protocol'
import type { SpendOut } from '@tade/web/spend-out'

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
  if (task.wantsYou || task.question || task.approval !== null) return 0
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
    asked: null,
    movedAt: task.movedAt,
    rev: cut(task.rev, 64),
    ...(task.vitals === undefined ? {} : { vitals: vitalsOf(task.vitals) }),
  }
}

/**
 * What an agent runs on and has used, off its row's own vitals (`TaskRow.vitals`,
 * which the window says over and under its lane): nothing worked out again here.
 */
function vitalsOf(vitals: NonNullable<TaskRow['vitals']>): GlanceVitals {
  const name = (text: string | null) => (text === null ? null : cut(text, GLANCE_NAME_MOST))
  const percent = vitals.context.percent
  return {
    model: name(vitals.model),
    thinking: name(vitals.thinking),
    context: {
      tokens: vitals.context.tokens,
      percent:
        percent === null || !Number.isFinite(percent) ? null : Math.min(100, Math.max(0, percent)),
    },
    tokens: vitals.tokens,
  }
}

/**
 * The documents waiting on the person, out of what each project's Desk lists
 * (`desk.documents`, `waitingDocuments`, cleaned there), newest first, with
 * how many a project's list did not carry.
 */
function documentsOf(snapshot: Snapshot): { documents: GlanceDocument[]; more: number } {
  const out: GlanceDocument[] = []
  let more = 0
  for (const project of snapshot.projects) {
    const listed = project.desk?.documents
    if (listed == null) continue
    more += listed.more
    for (const one of listed.waiting) {
      out.push({
        task: cut(one.task, 300),
        project: project.name,
        name: one.name,
        title: one.title == null ? null : cut(one.title.words, 300),
        asked: one.asked === null ? null : cut(one.asked.words, GLANCE_DOCUMENT_WORDS),
        bytes: one.bytes,
        at: one.at,
        rev: cut(one.rev, 64),
      })
    }
  }
  out.sort((a, b) => b.at.localeCompare(a.at) || a.task.localeCompare(b.task))
  const kept = out.filter((one) => one.name.length <= 300).slice(0, GLANCE_DOCUMENTS_MOST)
  return { documents: kept, more: more + out.length - kept.length }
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
      }
    case 'held':
      return {
        kind: 'held',
        on: state.on === null ? null : cut(state.on, 300),
        because: cut(state.because, 600),
        changed: state.changed,
        by: state.by.slice(0, 16).map((one) => cut(one, 300)),
      }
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

/** A question's id as the protocol carries one: anything else is not offered. */
const ASKED_ID = /^[A-Za-z0-9_.:-]{1,80}$/

/**
 * The questions put with `tade_ask` that wait on the person, out of the fold
 * the snapshot carries (`inbox`, `waitingItems`, cleaned there): each item
 * the person owns with an open question on it, oldest first. A question with
 * Tade, or left for later, is not waiting on them now.
 */
function askedOf(snapshot: Snapshot): GlanceAsked[] {
  const out: GlanceAsked[] = []
  for (const one of snapshot.inbox?.waiting ?? []) {
    if (one.asked === null || one.owner !== 'person' || !ASKED_ID.test(one.asked)) continue
    out.push({
      id: one.asked,
      question: cut(one.says?.words ?? '', GLANCE_WORDS),
      options: one.options.slice(0, 20).map((option) => cut(option, 300)),
      recommended:
        one.recommended !== null && one.recommended < Math.min(one.options.length, 20)
          ? one.recommended
          : null,
      project: cut(one.project, 200),
      task: one.task === null ? null : cut(one.task, 300),
      since: one.since === null ? null : new Date(one.since).toISOString(),
    })
  }
  return out.sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''))
}

/**
 * The machine rail as a glance says it (`Glance.places`): the tiles the Desk
 * draws (`Snapshot.places`), each with what waits there — the tile's own
 * Inbox count — and how many of its agents work, this machine's off its own
 * rows. Absent where the snapshot carries no rail, which is not "this machine alone".
 */
export function placesOf(snapshot: Snapshot): GlancePlace[] | undefined {
  if (snapshot.places === undefined) return undefined
  const working = snapshot.tasks.filter((one) => !one.finished && one.mark === 'working').length
  return placesGlanced(snapshot.places, { working })
}

/**
 * How each sign-in's plan stands (`Glance.limits`), off the very rows the
 * window's foot and the Desk's Usage draw (`Snapshot.plans`): a plan nobody
 * could read keeps its sentence and no share, never 0%.
 */
export function limitsOf(plans: readonly PlanRow[]): GlanceLimit[] {
  return plans.slice(0, GLANCE_LIMITS_MOST).map((plan) => ({
    id: cut(plan.id, 80),
    harness: cut(plan.harness, 80),
    account: plan.account === null ? null : cut(plan.account.words, 120),
    pays: plan.pays,
    windows: plan.windows.slice(0, 8).map((one) => ({
      label: cut(one.label, 40),
      used: Math.max(0, one.used),
      resetsAt: one.resetsAt,
    })),
    at: plan.at,
    cannotTell: plan.cannotTell === null ? null : cut(plan.cannotTell, 300),
    remembered: plan.remembered,
    reset: plan.reset
      .slice(0, 8)
      .map((one) => ({ label: cut(one.label, 40), resetAt: one.resetAt })),
    ...(plan.identity === undefined ? {} : { identity: plan.identity }),
  }))
}

/**
 * Today's API money (`Glance.spend`), as the Desk's foot says it (`todaySaid`):
 * what keys and routers billed, marked as it was come by, a floor where some
 * of their tokens had no rate, and **none of a plan's turns at list**. Unknown
 * is null — nothing worked, or what worked could not be priced — never `$0.00`;
 * a day that ran only on a plan says the nought it recorded. Null where the
 * machine has folded nothing today.
 */
export function spendOf(
  spend: SpendOut | null | undefined,
  since: string | null,
): GlanceSpend | null {
  if (spend === null || spend === undefined) return null
  const onPlan = spend.tokensOnPlan ?? 0
  // Tokens no dollar covers, past the ones a plan paid for: per-token turns with no rate.
  const unpriced = spend.tokensUnpriced > onPlan
  const known = spend.hasCost || (spend.tokens > 0 && !unpriced)
  const kinds = [spend.usdExact > 0, spend.usdEstimated > 0, spend.usdListed > 0].filter(Boolean)
  return {
    since,
    usd: known ? Math.max(0, spend.usd) : null,
    mark: kinds.length > 1 || spend.usdEstimated > 0 ? '~' : spend.usdListed > 0 ? '≈' : '',
    floor: known && unpriced,
    tokens: spend.tokens,
    tokensOnPlan: Math.min(onPlan, spend.tokens),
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
      // What the desk's Close echoes; one the protocol would refuse is none.
      ...(one.rev !== '' && one.rev.length <= 64 ? { rev: one.rev } : {}),
    })),
    projectsMore: 0,
    tasks,
    tasksMore: 0,
    queue,
    queueMore: 0,
    asked: askedOf(snapshot),
    askedMore: 0,
    ...(() => {
      const { documents, more } = documentsOf(snapshot)
      return { documents, documentsMore: more }
    })(),
    ...(() => {
      const places = placesOf(snapshot)
      return places === undefined
        ? {}
        : { places, placesMore: Math.max(0, (snapshot.places?.length ?? 0) - places.length) }
    })(),
    limits: limitsOf(snapshot.plans),
    limitsMore: Math.max(0, snapshot.plans.length - GLANCE_LIMITS_MOST),
    ...(snapshot.spendToday === undefined
      ? {}
      : { spend: spendOf(snapshot.spendToday, snapshot.fresh.spendSince) }),
  }
}
