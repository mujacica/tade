import { CAPPED_KEY, GUEST_KEY, LEFTOVERS_KEY, PERSONA_KEY, type Waiting } from '@tade/core/pure'
import type {
  Glance,
  GlanceAsked,
  GlanceCheck,
  GlanceConflict,
  GlanceDocument,
  GlanceElsewhere,
  GlanceFigures,
  GlanceFoot,
  GlanceLimit,
  GlancePlace,
  GlanceQueued,
  GlanceQueueTree,
  GlanceSpend,
  GlanceTalk,
  GlanceTask,
  GlanceVitals,
  QueueStateNow,
} from '@tade/protocol/glance'
import {
  elsewhereOrder,
  GLANCE_CHECK_WORDS,
  GLANCE_CHECKS_MOST,
  GLANCE_CONFLICT_FILES_MOST,
  GLANCE_CONFLICTS_MOST,
  GLANCE_DOCUMENT_WORDS,
  GLANCE_DOCUMENTS_MOST,
  GLANCE_ELSEWHERE_MOST,
  GLANCE_FINISH_WORDS,
  GLANCE_FOOT_TONES,
  GLANCE_LIMITS_MOST,
  GLANCE_NAME_MOST,
  GLANCE_SAYS_WORDS,
  GLANCE_TALK_PROJECTS_MOST,
  GLANCE_TALKS_MOST,
  GLANCE_WAITING_MORE,
  GLANCE_WAITING_MOST,
  GLANCE_WAITING_WORDS,
  GLANCE_WAITS_MOST,
  GLANCE_WORDS,
  GlanceWaiting,
} from '@tade/protocol/glance'
import { ProjectName } from '@tade/protocol/standing'
import { placesGlanced } from '@tade/web/place-rows'
import type { PlanRow, QueueRow, Snapshot, TaskRow } from '@tade/web/protocol'
import { agentDoing, queueTreeOf } from '@tade/web/queue-figures'
import type { SpendOut } from '@tade/web/spend-out'
import type { TalkListed } from '@tade/web/talks'
import type { ActionsView, CheckView } from '../frame.ts'
import type { GlanceHeld } from '../servers.ts'
import { waitingAnswers } from '../view/decisions.ts'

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

/**
 * Where a row goes in the order a person answers: what asks them first, finished last —
 * listed still, as the TUI's side and the away view's Agents keep a done agent until it is
 * closed, and the first a glance cut to fit lets go.
 */
function rankOf(task: TaskRow): number {
  if (task.finished) return 5
  if (task.wantsYou || task.question || task.approval !== null) return 0
  if (task.mark === 'failed' || task.stalled) return 1
  if (task.parked) return 2
  if (task.mark === 'working' || task.mark === 'idle') return 3
  return 4
}

/** The kinds of Inbox item a task's own row waits on (`taskItem`): one at most per task. */
const TASK_KINDS = new Set(['approval', 'held', 'blocked', 'stuck', 'red'])

/**
 * What the Inbox says of each item waiting on the person (`Waiting.says`, cleaned
 * there), by its task's row and by its document: the very words Tade's pushes
 * carry (`liveItemsOf` reads the same fold), so a device words the summary as the
 * push does rather than again. What is with Tade, or left for later, says nothing.
 */
export function inboxSaysOf(snapshot: Snapshot): {
  task: (task: string) => string | undefined
  document: (task: string, name: string) => string | undefined
} {
  const tasks = new Map<string, string>()
  const documents = new Map<string, string>()
  for (const one of snapshot.inbox?.waiting ?? []) {
    if (one.owner !== 'person' || one.task === null || one.says === null) continue
    const said = cut(one.says.words, GLANCE_SAYS_WORDS)
    if (one.kind === 'document' && one.doc !== null) {
      const key = `${one.task}\n${one.doc}`
      if (!documents.has(key)) documents.set(key, said)
    } else if (TASK_KINDS.has(one.kind) && !tasks.has(one.task)) tasks.set(one.task, said)
  }
  return {
    task: (task) => tasks.get(task),
    document: (task, name) => documents.get(`${task}\n${name}`),
  }
}

/** The task facts a queued page reads beside the wire projection. */
export interface GlanceQueuedFacts {
  createdAt: number
  persona?: string
}

/**
 * What a glance reads beside the projection: facts its wire rows do not carry,
 * and each task's last look at its checks.
 */
export interface GlanceBeside {
  /** The ACTIONS tab's last look at a task (`Live.seenActions`); null where nobody looked yet. */
  checks?: (task: string) => ActionsView | null
  /**
   * The window's own task rows, for a queued page's made-at moment and persona:
   * the wire projection carries the moment as ISO and leaves the persona out.
   */
  queuedTasks?: () => readonly (GlanceQueuedFacts & { id: string })[]
  /** Each linked server's newest glance, by the place id its tile has on the rail. */
  elsewhere?: () => readonly { place: string; said: GlanceHeld }[]
  /**
   * What the strip reads that the projection does not carry whole: the away
   * chip (`Web.facts`'s `remote`) and the orchestrator's model and thinking,
   * off the config the strip reads them from. Absent, the foot says none of them.
   */
  strip?: () => GlanceStrip
}

/** The strip's own figures beside the projection (`GlanceBeside.strip`). */
export interface GlanceStrip {
  away: { on: boolean; devices: number } | null
  /** `provider/id` or the id alone, as the config has it; shortened here as the strip draws it. */
  model: string | null
  thinking: string | null
}

const CHECK_STATES: ReadonlySet<GlanceCheck['state']> = new Set([
  'passed',
  'failed',
  'timed out',
  'running',
  'queued',
  'skipped',
  'cancelled',
  'not run',
])

/**
 * A task's checks as the ACTIONS tab draws them, row for row (`CheckView`):
 * what each is, where it comes from, how it went and when — a run in flight
 * when it started, a finished one when it ended. Nothing is said of a check's
 * command or what it printed: those are a project's own words, read there.
 */
export function checkRowsOf(view: ActionsView): GlanceCheck[] {
  const words = (text: string | null) =>
    text === null || text === '' ? null : cut(text, GLANCE_CHECK_WORDS)
  const iso = (at: number | null) =>
    at === null || !Number.isFinite(at) ? null : new Date(at).toISOString()
  return view.checks.slice(0, GLANCE_CHECKS_MOST).map((check: CheckView) => {
    const state = CHECK_STATES.has(check.state as GlanceCheck['state'])
      ? (check.state as GlanceCheck['state'])
      : 'not run'
    const running = state === 'running' || state === 'queued'
    return {
      id: cut(check.id, 120),
      kind: check.kind ?? 'ci',
      title: words(check.title),
      state,
      required: check.required,
      skip: words(check.skip),
      at: running ? iso(check.startedAt) : iso(check.at),
      seconds:
        running || check.seconds === null || !Number.isFinite(check.seconds)
          ? null
          : Math.max(0, check.seconds),
      carried: check.carried,
    }
  })
}

function taskOf(
  task: TaskRow,
  beside: GlanceBeside = {},
  says: string | undefined = undefined,
  queued: QueueRow | null = null,
): GlanceTask {
  const looked = beside.checks?.(task.id) ?? null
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
    figures: figuresOf(task, queued),
    ...(task.conflicts && task.conflicts.length > 0
      ? { conflicts: conflictsOf(task.conflicts) }
      : {}),
    // Cleaned by the page's own projection, as its card says it.
    ...(task.finishSaid ? { finishSaid: cut(task.finishSaid.words, GLANCE_FINISH_WORDS) } : {}),
    // An agent's is its task's id, cut as `task` above is, so the two still match.
    origin: { kind: task.origin.kind, name: cut(task.origin.name, 300) },
    // When it was made, as the page's team panel orders the agents of one tier by it.
    ...(Number.isFinite(Date.parse(task.createdAt)) ? { createdAt: task.createdAt } : {}),
    ...(task.waitsOn && task.waitsOn.length > 0 ? { waitsOn: waitsOf(task.waitsOn) } : {}),
    ...(task.gate && task.gate.length > 0 ? { gate: task.gate } : {}),
    // The machine answering: what its own tile on the rail is called, and what an act here carries.
    machine: 'here',
    ...(looked === null ? {} : { checkRows: checkRowsOf(looked) }),
    ...(says === undefined ? {} : { says }),
  }
}

/**
 * Each linked server's unfinished tasks, as its own glance last said them
 * (`ServerHeld.glance`): every field its Tade said, so none is `partial`, with
 * the place it is on — the id its tile has on this machine's rail. What asks
 * the person first, bounded, and counted.
 */
export function elsewhereOf(beside: GlanceBeside): { rows: GlanceElsewhere[]; more: number } {
  const rows: GlanceElsewhere[] = []
  for (const { place, said } of beside.elsewhere?.() ?? []) {
    for (const one of said.tasks) {
      rows.push({
        task: cut(one.task, 300),
        project: one.project,
        title: one.title === null ? null : cut(one.title, 300),
        mark: one.mark,
        reason: cut(one.reason, 600),
        wantsYou: one.wantsYou,
        question: one.question,
        stalled: one.stalled,
        parked: one.parked,
        checks: one.checks,
        approval:
          one.approval === null
            ? null
            : {
                id: cut(one.approval.id, 200),
                tool: cut(one.approval.tool, 120),
                since: one.approval.since,
                command:
                  one.approval.command === null ? null : cut(one.approval.command, GLANCE_WORDS),
                notShown: one.approval.notShown,
              },
        movedAt: one.movedAt,
        rev: one.rev === '' ? null : cut(one.rev, 64),
        machine: cut(place, 64),
      })
    }
  }
  const ordered = elsewhereOrder(rows)
  const kept = ordered.slice(0, GLANCE_ELSEWHERE_MOST)
  return { rows: kept, more: ordered.length - kept.length }
}

/** What a task waits or waited on, and why, bounded as the schema bounds it. */
function waitsOf(waits: NonNullable<TaskRow['waitsOn']>): GlanceQueued['waitsOn'] {
  return waits.slice(0, GLANCE_WAITS_MOST).map((one) => ({
    task: cut(one.task, 300),
    why: one.why === null ? null : cut(one.why.words, 300),
  }))
}

/** What a task's work would collide with (`GlanceConflict`), bounded as the schema bounds it. */
export function conflictsOf(conflicts: NonNullable<TaskRow['conflicts']>): GlanceConflict[] {
  return conflicts.slice(0, GLANCE_CONFLICTS_MOST).map((one) => ({
    kind: one.kind,
    with: cut(one.with, 300),
    files: one.files.slice(0, GLANCE_CONFLICT_FILES_MOST).map((file) => cut(file, 300)),
  }))
}

/**
 * What the window's agent row says beyond its mark (`GlanceFigures`), off the row the page
 * draws: its whole life's tokens and money (`vitals.row.spend`), its worked time, its doing in
 * the very words the page's row says (`agentDoing`) and its size. Each null is not said.
 */
export function figuresOf(task: TaskRow, queued: QueueRow | null = null): GlanceFigures {
  const spend = task.vitals?.row?.spend ?? null
  const worked = task.vitals?.worked ?? null
  const kinds =
    spend === null
      ? 0
      : [spend.usdExact, spend.usdEstimated, spend.usdListed].filter((n) => n > 0).length
  const mark =
    spend === null ? '' : kinds > 1 || spend.usdEstimated > 0 ? '~' : spend.usdListed > 0 ? '≈' : ''
  // A gate's own words are `GlanceTask.gate`'s, for a device that says it reads them.
  const { gate: _gate, ...ungated } = task
  const doing = agentDoing(ungated, queued)
  return {
    tokens: spend === null || spend.tokens <= 0 ? null : spend.tokens,
    usd: spend === null || spend.usd <= 0 ? null : { n: spend.usd, mark },
    worked: worked === null ? null : { ms: worked.ms, since: worked.since, floor: worked.unknown },
    doing: cut(doing, GLANCE_SAYS_WORDS),
    ...(task.sizeChange ? { size: cut(task.sizeChange, 80) } : {}),
  }
}

/**
 * Each queued piece's place in the SMART QUEUE's tree (`GlanceQueueTree`), as the page's side
 * draws it (`queue-tree.js`, the window's `queueTree`): what it hangs from, how deep, how many
 * it waits behind, who asked and the first line of what its agent will be told — one project's
 * tree at a time, since a wait never crosses one.
 */
export function treesOf(snapshot: Snapshot): Map<string, GlanceQueueTree> {
  const tasks = new Map(snapshot.tasks.map((one) => [one.id, one]))
  const out = new Map<string, GlanceQueueTree>()
  const projects = new Set(snapshot.queue.map((one) => one.project))
  for (const project of projects) {
    const rows = snapshot.queue
      .filter((one) => one.project === project)
      .map((one) => ({ id: one.task, queued: one, task: tasks.get(one.task) ?? null }))
    for (const [at, one] of queueTreeOf(rows).entries()) {
      const task = one.row.task
      const by = task?.origin ?? { kind: 'you' as const, name: 'you' }
      const told = (task?.intent?.words ?? '').trim().split('\n')[0]?.trim() ?? ''
      const state = one.row.queued.state
      out.set(one.row.id, {
        parent: one.parent,
        depth: Math.min(one.depth, 64),
        ahead: state.kind === 'waiting' ? state.on.length : 0,
        by: { kind: by.kind, name: cut(by.name, 120) },
        told: told === '' ? null : cut(told, 300),
        at,
      })
    }
  }
  return out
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
function documentsOf(
  snapshot: Snapshot,
  says: ReturnType<typeof inboxSaysOf>,
): { documents: GlanceDocument[]; more: number } {
  const out: GlanceDocument[] = []
  let more = 0
  for (const project of snapshot.projects) {
    const listed = project.desk?.documents
    if (listed == null) continue
    more += listed.more
    for (const one of listed.waiting) {
      const said = says.document(one.task, one.name)
      out.push({
        task: cut(one.task, 300),
        project: project.name,
        name: one.name,
        title: one.title == null ? null : cut(one.title.words, 300),
        asked: one.asked === null ? null : cut(one.asked.words, GLANCE_DOCUMENT_WORDS),
        bytes: one.bytes,
        at: one.at,
        rev: cut(one.rev, 64),
        ...(said === undefined ? {} : { says: said }),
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

/** One queued piece as a glance says it, its page's own facts with it. */
export function queuedOf(
  row: QueueRow,
  tree: GlanceQueueTree | undefined = undefined,
  facts: GlanceQueuedFacts | undefined = undefined,
): GlanceQueued {
  // One finished and not yet approved still holds it, so it is not said to be over.
  const open = row.state.kind === 'waiting' ? row.state.on : []
  const madeAt = facts?.createdAt
  const persona = facts?.persona
  return {
    ...(tree === undefined ? {} : { tree }),
    task: cut(row.task, 300),
    project: row.project,
    state: stateOf(row.state),
    order: row.order,
    place: row.place ?? null,
    waitsOn: waitsOf(row.waitsOn),
    page: {
      ...(madeAt === undefined || !Number.isFinite(madeAt) || madeAt < 0
        ? {}
        : { madeAt: Math.round(madeAt) }),
      ...(persona ? { persona: cut(persona, 64) } : {}),
      finished: row.waitsOn
        .slice(0, 16)
        .flatMap((one) =>
          one.finishedAt && !open.includes(one.task)
            ? [{ task: cut(one.task, 300), at: one.finishedAt }]
            : [],
        ),
      needs: (row.needs ?? []).slice(0, 20).map((label) => cut(label, 100)),
      notBefore: row.notBefore ?? null,
      ...(row.runs === undefined
        ? {}
        : {
            runs: {
              size: row.runs.size === null ? null : cut(row.runs.size, 40),
              model: cut(row.runs.model, 200),
            },
          }),
      ...(row.rev === undefined ? {} : { rev: cut(row.rev, 200) }),
    },
  }
}

/** A question's id as the protocol carries one: anything else is not offered. */
const ASKED_ID = /^[A-Za-z0-9_.:-]{1,80}$/

/** What an item is past its kind, by the key the fold gave it (`GlanceWaiting.sort`). */
function sortOf(key: string): GlanceWaiting['sort'] {
  if (key.startsWith(LEFTOVERS_KEY)) return 'leftovers'
  if (key.startsWith(CAPPED_KEY)) return 'capped'
  if (key.startsWith(GUEST_KEY)) return 'guest'
  if (key.startsWith('proposal:')) return 'proposal'
  if (key.startsWith(PERSONA_KEY)) return 'persona'
  return 'item'
}

const iso = (ms: number): string => new Date(ms).toISOString()

/**
 * The whole Inbox as a glance carries it (`Glance.waiting`): **the fold the page's Inbox draws**
 * (`snapshot.inbox.waiting`, the window's `waitingItems` cleaned there) row for row, in the order
 * the window answers it, each with the presses the window's card offers (`waitingAnswers`, the
 * TUI's own words) — so a device draws every group and every answer and derives none of it. A
 * capped watch carries the revision `clock` resumes it at, off the project's own schedule row.
 * Absent where the snapshot carries no Inbox, which is not "nothing waits".
 */
export function waitingOf(
  snapshot: Snapshot,
): { waiting: GlanceWaiting[]; waitingMore: number } | null {
  const inbox = snapshot.inbox
  if (inbox === undefined) return null
  const clocks = new Map(
    snapshot.projects.flatMap((project) =>
      (project.desk?.clocks ?? []).map((one) => [`${project.name}\n${one.id}`, one.rev] as const),
    ),
  )
  const rows = inbox.waiting.flatMap((one): GlanceWaiting[] => {
    const sort = sortOf(one.key)
    // The card's presses, as the window draws them: the fields `waitingAnswers` reads, as the fold has them.
    const answers = waitingAnswers({
      ...one,
      says: one.says?.words ?? '',
      ...(one.always ? { always: { tool: one.always.tool } } : {}),
    } as unknown as Waiting)
    const id = sort === 'capped' ? one.key.slice(CAPPED_KEY.length) : null
    const clock = id === null ? undefined : clocks.get(`${one.project}\n${id}`)
    const row = {
      key: one.key,
      rev: one.rev,
      kind: one.kind,
      sort,
      group: one.group,
      owner: one.owner,
      project: cut(one.project, 200),
      task: one.task === null ? null : cut(one.task, 300),
      ...(one.from === undefined ? {} : { from: cut(one.from, 120) }),
      doc: one.doc === null ? null : cut(one.doc, 300),
      // A name cut short would open nothing: one too long is left out.
      ...(one.about === undefined || one.about.name.length > 300
        ? {}
        : { about: { task: one.about.task, name: one.about.name } }),
      since: one.since === null ? null : iso(one.since),
      says: cut(one.says?.words ?? '', GLANCE_WAITING_WORDS),
      // Its words divided, and its document's title, for a place that says `waitingParts`.
      ...(one.asks ? { asks: cut(one.asks.words, GLANCE_WAITING_WORDS) } : {}),
      ...(one.more ? { more: cut(one.more.words, GLANCE_WAITING_MORE) } : {}),
      ...(one.pageTitle ? { title: cut(one.pageTitle.words, 300) } : {}),
      options: one.options.slice(0, 20).map((option) => cut(option, 300)),
      recommended:
        one.recommended !== null && one.recommended < Math.min(one.options.length, 20)
          ? one.recommended
          : null,
      asked: one.asked !== null && ASKED_ID.test(one.asked) ? one.asked : null,
      answers: answers.slice(0, 20).map((answer) => cut(answer, 300)),
      brief: one.brief ? cut(one.brief.words, GLANCE_WAITING_WORDS) : null,
      seen: one.seen,
      handed: one.handed
        ? { at: iso(one.handed.at), said: cut(one.handed.said?.words ?? '', GLANCE_WAITING_WORDS) }
        : null,
      back: one.back === true,
      later: one.later
        ? { at: iso(one.later.at), until: one.later.until === null ? null : iso(one.later.until) }
        : null,
      returned: one.returned === true,
      ...(id !== null && clock !== undefined ? { clock: { id, was: clock } } : {}),
    }
    // One the protocol would refuse costs itself, never the Inbox.
    const held = GlanceWaiting.safeParse(row)
    return held.success ? [held.data] : []
  })
  return {
    waiting: rows.slice(0, GLANCE_WAITING_MOST),
    waitingMore: inbox.waiting.length - Math.min(rows.length, GLANCE_WAITING_MOST),
  }
}

/**
 * The questions put with `tade_ask` that wait on the person, out of the fold
 * the snapshot carries (`inbox`, `waitingItems`, cleaned there): each item
 * the person owns with an open question on it, oldest first. A question with
 * Tade, or left for later, is not waiting on them now.
 */
export function askedOf(snapshot: Snapshot): GlanceAsked[] {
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
      // What each option changes, as the Inbox card words it (`setsOut`, cleaned there).
      ...(one.sets === undefined ? {} : { sets: one.sets.slice(0, 20) }),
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

/**
 * What the orchestrator left in the background, as a glance carries it, off the
 * very rows the page's foot and sheet draw (cleaned there): what runs, each with
 * its last line, and what ended lately, newest first, with how (`Glance.jobsEnded`).
 */
export function jobsOf(snapshot: Snapshot): Pick<Glance, 'jobs' | 'jobsEnded'> {
  return {
    ...(snapshot.background === undefined
      ? {}
      : {
          jobs: snapshot.background.map((one) => ({
            id: one.id,
            what: one.what,
            kind: one.kind,
            at: one.at,
            ...(one.last === undefined ? {} : { last: one.last }),
            // Its limit, in seconds, as the page's foot says `6m of 30m` (`foot.ts`).
            ...(typeof one.limit === 'number' && one.limit > 0 && one.limit <= 7 * 24 * 3_600
              ? { limit: Math.round(one.limit) }
              : {}),
          })),
        }),
    ...(snapshot.backgroundEnded === undefined
      ? {}
      : {
          jobsEnded: snapshot.backgroundEnded.map((one) => ({
            id: one.id,
            what: one.what,
            kind: one.kind,
            at: one.at,
            endedAt: one.endedAt,
            how: one.how,
            said: one.said,
          })),
        }),
  }
}

/**
 * Jev's line in the strip, `jev 3 read · 1 flagged $0.12`: today's reviews read
 * and findings flagged, each with its word. An older Jev's bare `jev 3/1` reads too.
 */
const JEV_LINE = /^jev (\d+)(?: read · |\/)(\d+)(?: flagged)?(?:\s|$)/

/** A sign-in as the foot names it (`planName`, the Desk's `signInLabel`): `@name`, or `default`. */
function signInOf(plan: PlanRow, plans: readonly PlanRow[]): string {
  if (plan.account !== null) return cut(`@${plan.account.words}`, GLANCE_NAME_MOST)
  const unnamed = plans.filter((one) => one.harness === plan.harness && one.account === null)
  const at = unnamed.findIndex((one) => one.id === plan.id)
  return unnamed.length < 2 || at <= 0 ? 'default' : `default #${at + 1}`
}

/**
 * What the strip says along the bottom (`Glance.foot`), off the very fields the
 * Desk's foot bar draws (`Snapshot.host`, `foot`, `spendToday`, `plans`) and
 * the chip and config the window's strip reads (`beside.strip`), so a phone, a
 * page and the window never disagree. Each figure nobody could make is null.
 */
export function footOf(snapshot: Snapshot, strip: GlanceStrip | null): GlanceFoot {
  const host = snapshot.host
  const spend = snapshot.spendToday ?? null
  const atList = spend?.usdAtList ?? 0
  // The tightest window of every plan that could say, as the foot bar's `meteredOf` picks it.
  const plans = snapshot.plans.filter((one) => one.pays === 'plan')
  const tightest = plans
    .flatMap((plan) => plan.windows.map((window) => ({ plan, window })))
    .sort((a, b) => b.window.used - a.window.used)[0]
  const jev = (snapshot.foot ?? []).find((one) => one.extension === 'jev') ?? null
  const counts = jev === null ? null : JEV_LINE.exec(jev.text)
  const model = strip?.model ?? snapshot.you.talk?.model ?? null
  return {
    cpu: host?.cpu ?? null,
    memory: host?.memory ?? null,
    disk: host?.disk == null ? null : { free: host.disk.free, total: host.disk.total },
    away: strip?.away ?? null,
    // The strip draws the id alone (`shortModel`): the provider is the Settings page's.
    model: model === null ? null : cut(model.split('/').at(-1) ?? model, GLANCE_NAME_MOST),
    thinking: strip?.thinking == null ? null : cut(strip.thinking, GLANCE_NAME_MOST),
    atList:
      spend === null || atList <= 0
        ? null
        : { usd: atList, floor: (spend.tokensAtListUnrated ?? 0) > 0 },
    plan:
      tightest === undefined
        ? null
        : {
            name: signInOf(tightest.plan, plans),
            label: cut(tightest.window.label, 40),
            used: Math.max(0, tightest.window.used),
            resetsAt: tightest.window.resetsAt,
            remembered: tightest.plan.remembered,
          },
    jev:
      jev === null
        ? null
        : {
            reviews: counts === null ? null : Number(counts[1]),
            findings: counts === null ? null : Number(counts[2]),
            said: cut(jev.text, 120),
            tone: GLANCE_FOOT_TONES.includes(jev.tone) ? jev.tone : 'quiet',
          },
  }
}

/** The glance a snapshot of the away view's own projection says; why not, where there is none. */
export function glanceOf(snapshot: Snapshot | null, beside: GlanceBeside = {}): Glance | string {
  if (snapshot === null) return NOT_LOOKED_YET
  const says = inboxSaysOf(snapshot)
  const inQueue = new Map(snapshot.queue.map((one) => [one.task, one]))
  // Every task the page lists, the finished too (`agents.js`'s `done`), the newest finished first.
  const tasks = snapshot.tasks
    .map((one, at) => ({ one, at, rank: rankOf(one) }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.rank === 5 ? (b.one.movedAt ?? '').localeCompare(a.one.movedAt ?? '') : 0) ||
        a.at - b.at,
    )
    .map(({ one }) => taskOf(one, beside, says.task(one.id), inQueue.get(one.id) ?? null))
  const elsewhere = beside.elsewhere === undefined ? null : elsewhereOf(beside)
  const trees = treesOf(snapshot)
  const queuedTasks = new Map((beside.queuedTasks?.() ?? []).map((one) => [one.id, one]))
  const queue = snapshot.queue
    .map((one) => queuedOf(one, trees.get(one.task), queuedTasks.get(one.task)))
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
      const { documents, more } = documentsOf(snapshot, says)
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
    ...(elsewhere === null ? {} : { elsewhere: elsewhere.rows, elsewhereMore: elsewhere.more }),
    // What the orchestrator left running, as the page's foot counts it (cleaned there).
    // Each with its last line, and those that ended lately with how: `glanceFor` sends
    // both only to a device whose hello says `jobsDetail`.
    ...jobsOf(snapshot),
    // What the strip says along the bottom, off the same fields the page's foot bar draws.
    foot: footOf(snapshot, beside.strip?.() ?? null),
    // The orchestrators to choose between, as the page's side menu lists them (`you.talks`).
    ...(snapshot.you.talks === undefined ? {} : { talks: talksOf(snapshot.you.talks) }),
    // Tokens by model today, as the page's Usage draws them (cleaned there, `modelTokensOut`).
    ...(snapshot.models === undefined ? {} : { models: snapshot.models }),
    // The whole Inbox, every group and owner, with the presses each card offers (`inbox`).
    ...(waitingOf(snapshot) ?? {}),
  }
}

/** The orchestrators a page lists (`TalkListed`), as a glance carries them: bounded, each project counted. */
export function talksOf(talks: readonly TalkListed[]): GlanceTalk[] {
  return talks.slice(0, GLANCE_TALKS_MOST).map((one) => {
    const projects = one.projects.filter((name) => ProjectName.safeParse(name).success)
    return {
      id: one.id,
      name: cut(one.name, GLANCE_NAME_MOST),
      busy: one.busy,
      fresh: one.fresh,
      projects: projects.slice(0, GLANCE_TALK_PROJECTS_MOST),
      projectsMore: Math.max(0, one.projects.length - GLANCE_TALK_PROJECTS_MOST),
    }
  })
}
