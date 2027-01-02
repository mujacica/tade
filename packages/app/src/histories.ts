import {
  AT_WORK_READS,
  CLOSE_READS,
  DOCUMENT_EVENTS,
  GATE_READS,
  INTAKE_EVENTS,
  OVERRIDE_TOOL,
  REMINDER_READS,
  type ReadableEventType,
  RUNTIME_EVENTS,
  SETTLED_READS,
  type TadeEvent,
  UsageFold,
} from '@tade/core'
import { ACTIVITY_EVENTS, ActivityFold } from '@tade/core/activity'
import type { Workbench } from '@tade/workbench'
import { aboutRoot } from './away-lifecycle.ts'
import { SCHEDULE_LINES, ScheduleFold } from './schedule-fold.ts'

// The whole-history lists the window keeps, read once when it opens — and
// never on the way to its first frame.
//
// They were read before anything was drawn: six queries over the whole
// journal, every one of them synchronous SQLite and a `JSON.parse` per row.
// Over a real journal of 136k lines that was 83,957 usage rows (86–208 ms),
// 33,045 the queue reads (112 ms) and four smaller ones, ~350 ms in all at
// load 5 on 14 cores — a third of a second of a blank terminal for answers the
// first frame does not draw: what a task cost, how long it ran, whether queued
// work has started. So they are read after the window is up, one query per
// turn of the event loop, so a key or a frame is answered between any two of
// them, and the first look at status waits on them rather than the first
// frame (`Live.start`).
//
// What every schedule did is folded as it is read, a page a turn, and never
// held as a list (`ScheduleFold` keeps the newest few looks of each). It was
// one query too: on 28 Nov the Mac's 278,648 schedule lines held 953 MB of the
// window's heap and blocked it for 22 s, and ipax's 7.87M looks ran Node out of
// heap at every start. Paged, the same read peaked at 43 MB, 184 ms a page.
//
// What was spent is folded the same way, into the `UsageFold` the window keeps
// anyway. Read whole, the Mac's 542,960 usage lines on 28 Nov were one query
// that blocked 5.5–13.4 s at load 26 and peaked at 556 MB of heap, for a list
// the fold then merged to 27,109 lines. Paged, the same read peaked at 96 MB,
// 187 ms a page at most.

/** How much of the journal to keep for working out what recently moved. */
export const JOURNAL = 500

/** What decides where queued work stands, read from the whole journal rather than its tail. */
export const QUEUE_READS = [
  // Who is at work in a checkout (`atWorkFrom`): a run, and everything that
  // ends one — a lane going and a window closing included, or a run runtime
  // closed a day ago is an agent in every hold since.
  ...AT_WORK_READS,
  // Which boxed agents are up to come back to (`BOX_READS`, `boxStep`), and
  // whether queued work has started, where a server's box is its start
  // (`AGENT_STARTS`): `box_started` and `box_reopened` are below.
  'box_stopped',
  'failed',
  'queue_started',
  'queue_held',
  'queue_changed',
  // What the orchestrator was told would collide, so it is told once.
  'conflict_forecast',
  // What was found stuck (`stalls.ts`), so each is told once per occurrence;
  // and a boxed agent starting, which is a queue moving as a run starting is.
  'stall_found',
  'box_started',
  'box_reopened',
  'schedule_fired',
  // What a watch has found, which is never forgotten: one finding, one piece of work.
  'watch_checked',
  'watch_found',
  // What rang a watch's doorbell, and what did not verify: whether its poll is slowed.
  'hook_rung',
  // What agents left unfixed, each made parked work: what later work is related on.
  'leftovers_reported',
  // And what was decided about each list, in one call (`leftoverListsIn`).
  'leftovers_decided',
  // Tool calls the harness or Tade failed, counted by kind on the one proposal each is (`faults.ts`).
  'harness_fault',
  // Which queued work came from outside, so its grant, plan and source are asked
  // again as it starts: without these the queue read every piece as yours.
  ...INTAKE_EVENTS,
  // Whether the person approved a document queued work waits on (`approvedFrom`),
  // which is a fold over every line about documents and not only the triage.
  ...DOCUMENT_EVENTS,
  // What waits on somebody and who answered it (`@tade/core`'s `waiting.ts`):
  // a proposal decided, a question put and answered, and what was looked at —
  // each a line nothing else will say again, so never read from a tail.
  'proposal_decided',
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'inbox_seen',
  'inbox_handed',
  'inbox_back',
  'inbox_later',
  'inbox_dismissed',
  // What followed an answer (`consequencesOf`): words handed to an agent.
  'message_sent',
  // A persona proposed and what was decided about it: none since 28 Dec 2026,
  // when proposals went, and an answer from before still reads.
  'persona_proposed',
  'persona_decided',
  // What the person left until a time, for the Inbox to say it came back (`remindersIn`).
  ...REMINDER_READS,
  // Where a task went and where one came from, as moving work wrote them:
  // why a task taken here was placed here (`placedFrom`) is read off its take.
  'task_moved',
  'task_taken',
] as const

/**
 * What runtime is derived from: when an agent started and stopped, when its
 * lane went, and when the window that was watching it did — a run nobody wrote
 * an exit for ended when Tade closed, not at breakfast the next morning. The
 * list is `runtimeFrom`'s own, so the panel can never read less than it reads.
 */
export const RUNTIME_READS = RUNTIME_EVENTS

/** Finishing, read whole: whether a task is done cannot depend on how busy the journal has been since. */
export const TOLD_READS = [
  'task_done',
  'run_started',
  'turn_done',
  ...CLOSE_READS,
  ...SETTLED_READS,
  // Whether a gate holds a finished task (`gatesFrom`): what counts as finished hangs on it.
  ...GATE_READS,
] as const

/**
 * What the inbox folds (`inboxFrom`, `titlesOf`, the replies it says): what
 * was handed over, and what became of the work it made. Read whole, because a
 * request handed over this morning is still somebody's after a busy afternoon,
 * and out of the two lists above, which hold every one of them — so it costs
 * no query and no copy, and the type says so.
 */
export const INBOX_READS = [
  ...INTAKE_EVENTS,
  // An agent started (`AGENT_STARTS`): a run here, or a box on a server's node.
  'run_started',
  'box_started',
  'task_done',
  'queue_held',
  'queue_changed',
  'watch_found',
] as const satisfies readonly ((typeof QUEUE_READS)[number] | (typeof TOLD_READS)[number])[]

const INBOX: ReadonlySet<string> = new Set(INBOX_READS)
const QUEUED: ReadonlySet<string> = new Set(QUEUE_READS)

/** The queue's lines that are a schedule's, folded as they are read rather than kept. */
const SCHEDULED = QUEUE_READS.filter((type) => SCHEDULE_LINES.includes(type))
/** The rest of the queue's lines, kept whole. */
const UNSCHEDULED = QUEUE_READS.filter((type) => !SCHEDULE_LINES.includes(type))

/** How many lines one turn of the event loop reads of a history folded as it is read. */
export const PAGE = 500

/** The inbox's lines out of the queue's and finishing's, in the journal's order: `run_started` is in both. */
function inboxOf(queue: readonly TadeEvent[], told: readonly TadeEvent[]): TadeEvent[] {
  const lines = [...queue, ...told.filter((event) => !QUEUED.has(event.type))]
  return lines.filter((event) => INBOX.has(event.type)).sort((a, b) => a.seq - b.seq)
}

/** Whether a line is one the inbox folds. */
export const inboxReads = (event: Pick<TadeEvent, 'type'>): boolean => INBOX.has(event.type)

/**
 * Whether a line overrules the checks (`overridesFrom`): the `tool_call` that
 * recorded a `checks_override`. Kept whole, because a check overruled this
 * morning is still overruled after a busy afternoon — and only these, because
 * every other tool call is thousands of lines nothing here folds.
 */
export const overrideLine = (event: Pick<TadeEvent, 'type' | 'detail'>): boolean =>
  event.type === 'tool_call' && event.detail.tool === OVERRIDE_TOOL

/** Every list, as of one moment of the journal (`upTo`). */
export interface Histories {
  /** The last `JOURNAL` events. */
  recent: TadeEvent[]
  /**
   * Every `usage` event, folded as it was read (`UsageFold`): the Spend page's
   * longest range is the journal itself.
   */
  usage: UsageFold
  /** What the agents did (`ACTIVITY_EVENTS`), folded as it was read: turns, commits, questions. */
  activity: ActivityFold
  told: TadeEvent[]
  runs: TadeEvent[]
  /** Every line the queue reads (`QUEUE_READS`) but a schedule's, which `schedules` folded. */
  queue: TadeEvent[]
  /** What every schedule did (`SCHEDULE_LINES`), folded as it was read and never held as a list. */
  schedules: ScheduleFold
  /** Every line that wrote where a project lives: a project closed last month can still be opened again. */
  roots: TadeEvent[]
  /** Every line the inbox folds (`INBOX_READS`), the same events as `queue` and `told` hold. */
  inbox: TadeEvent[]
  /** Every line that overruled the checks (`overrideLine`), out of every tool call. */
  overrides: TadeEvent[]
  /**
   * The newest event any of these may hold. Read first, with the tail, and
   * every list after it is cut to it: an event appended while the lists were
   * being read is one the subscription hears, and is never counted twice.
   */
  upTo: number
  /** Each list that could not be read, said in words: an empty list stands in for it. */
  failed: string[]
}

/** A turn of the event loop, so whatever is waiting is answered before the next query. */
export const aTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Read every list, a query a turn. A query that fails is an empty list and a
 * sentence in `failed`: the window opening is never what a journal that could
 * not be read stops, and never what it stops in silence either. `opened` is
 * the moment the window opened, which the usage fold splits "this window" on.
 */
export async function readHistories(
  client: Pick<Workbench, 'events' | 'eventPages'>,
  opened: number,
): Promise<Histories> {
  const failed: string[] = []
  const read = async (what: string, filter: Parameters<Workbench['events']>[0]) => {
    await aTurn()
    return client.events(filter).catch((err: unknown) => {
      const why = err instanceof Error ? err.message : String(err)
      failed.push(`could not read ${what} from the journal, so the window goes without it: ${why}`)
      return null
    })
  }
  // The tail first: its last line is the moment everything else is cut to. A
  // tail that could not be read has no moment to cut to, so nothing is cut and
  // the newest line read stands in for it — which can count a line appended
  // while the rest were read twice, and only on a journal already failing.
  const tail = await read('what happened lately', { limit: JOURNAL })
  const upTo = tail ? (tail.at(-1)?.seq ?? 0) : Number.POSITIVE_INFINITY
  const cut = (events: TadeEvent[] | null) => (events ?? []).filter((event) => event.seq <= upTo)
  const spent = await foldUsage(client, upTo, opened, failed)
  const did = await foldActivity(client, upTo, failed)
  const told = cut(await read('which tasks finished', { types: [...TOLD_READS] }))
  const runs = cut(await read('how long agents ran', { types: [...RUNTIME_READS] }))
  const queue = cut(await read('what the queue decided', { types: UNSCHEDULED }))
  const { schedules, found, folded } = await foldSchedules(client, upTo, failed)
  const roots = cut(await read('where projects live', { types: ['config_changed'] })).filter(
    aboutRoot,
  )
  const overrides = cut(await read('which checks were overruled', { types: ['tool_call'] })).filter(
    overrideLine,
  )
  const recent = tail ?? []
  const newest = Math.max(
    0,
    ...[told, runs, queue, roots, overrides].map((one) => one.at(-1)?.seq ?? 0),
    folded,
    spent.folded,
    did.folded,
  )
  return {
    recent,
    usage: spent.usage,
    activity: did.activity,
    told,
    runs,
    queue,
    schedules,
    roots,
    inbox: inboxOf([...queue, ...found], told),
    overrides,
    upTo: Number.isFinite(upTo) ? upTo : newest,
    failed,
  }
}

/**
 * Hand every line of `types` up to `upTo` to `each`, a page a turn, and say
 * the newest it handed over. A read that fails throws, part way or not.
 */
async function foldPages(
  client: Pick<Workbench, 'eventPages'>,
  types: readonly ReadableEventType[],
  upTo: number,
  each: (event: TadeEvent) => void,
): Promise<number> {
  let folded = 0
  await aTurn()
  pages: for await (const page of client.eventPages({ types: [...types] }, PAGE)) {
    for (const event of page) {
      if (event.seq > upTo) break pages
      each(event)
      folded = event.seq
    }
    await aTurn()
  }
  return folded
}

/** Why a history folded as it was read could not be, said as a list that could not be read is. */
const couldNotFold = (what: string, err: unknown): string => {
  const why = err instanceof Error ? err.message : String(err)
  return `could not read ${what} from the journal, so the window goes without it: ${why}`
}

/**
 * Fold every usage line up to `upTo`, a page a turn. A read that fails part
 * way is an empty fold and a sentence: half of what was spent, drawn as all of
 * it, is a total that is wrong without a word.
 */
async function foldUsage(
  client: Pick<Workbench, 'eventPages'>,
  upTo: number,
  opened: number,
  failed: string[],
): Promise<{ usage: UsageFold; folded: number }> {
  const usage = new UsageFold(opened)
  try {
    const folded = await foldPages(client, ['usage'], upTo, (event) => usage.add(event))
    return { usage, folded }
  } catch (err) {
    failed.push(couldNotFold('what was spent', err))
    return { usage: new UsageFold(opened), folded: 0 }
  }
}

/**
 * Fold what the agents did up to `upTo`, a page a turn, as what was spent is
 * folded: a read that fails part way is an empty fold and a sentence, since
 * half the turns drawn as all of them is a count that is wrong without a word.
 */
async function foldActivity(
  client: Pick<Workbench, 'eventPages'>,
  upTo: number,
  failed: string[],
): Promise<{ activity: ActivityFold; folded: number }> {
  const activity = new ActivityFold()
  try {
    const folded = await foldPages(client, ACTIVITY_EVENTS, upTo, (event) => activity.add(event))
    return { activity, folded }
  } catch (err) {
    failed.push(couldNotFold('what the agents did', err))
    return { activity: new ActivityFold(), folded: 0 }
  }
}

/**
 * Fold every schedule line up to `upTo`, a page a turn, keeping the findings
 * apart for the inbox. A read that fails part way is an empty fold and a
 * sentence, as a list that could not be read is: half a fold could hold a
 * watch's cursor from a week ago as where its next look starts.
 */
async function foldSchedules(
  client: Pick<Workbench, 'eventPages'>,
  upTo: number,
  failed: string[],
): Promise<{ schedules: ScheduleFold; found: TadeEvent[]; folded: number }> {
  const schedules = new ScheduleFold()
  const found: TadeEvent[] = []
  try {
    const folded = await foldPages(client, SCHEDULED, upTo, (event) => {
      schedules.add(event)
      if (event.type === 'watch_found') found.push(event)
    })
    return { schedules, found, folded }
  } catch (err) {
    failed.push(couldNotFold('what the schedules did', err))
    return { schedules: new ScheduleFold(), found: [], folded: 0 }
  }
}
