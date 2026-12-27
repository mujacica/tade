import type { WorkAsk, WorkEvent, WorkFind, WorkPage, WorkThread } from '@tade/harnesses-core'
import type { SaidIndex } from '@tade/journal-index-core'
import {
  noFound,
  noPiece,
  PROTOCOL_VERSION,
  type SentPictureWanted,
  shortLine,
  usePathRoots,
  WORK_FOUND,
  type WorkBatch,
  type WorkCleaning,
  type WorkCursor,
  type WorkFindWanted,
  type WorkFound,
  type WorkFoundOut,
  type WorkKept,
  type WorkOut,
  type WorkPageOut,
  type WorkPieceOut,
  type WorkTextWanted,
  type WorkThreadOut,
  type WorkWanted,
  workFitting,
  workFound,
  workOut,
  workPiece,
  workText,
} from '@tade/web'
import type { SaidAnswer, SaidFound, WorkPageSource, WorkSource } from '@tade/workbench'
import { saidIndexed } from './work-said.ts'
import { agentWords } from './work-words.ts'

// Reading agents' own words and work, for pages on paired devices.
//
// **This runs on a thread of its own** (`work-door.ts`): a record is hundreds
// of megabytes and one line of it can be many, so nothing here is ever read,
// parsed, cleaned or made into JSON on the thread that draws the window.
//
// Nothing is kept between two asks but the last long text somebody is reading
// in pieces and the long events as they were made (`WorkKept`), and each ask reads a bounded part of a record by position
// (`work-read.ts`).

/** The part of an adapter that is asked. */
export interface WorkAdapter {
  work(task: string, cwd: string, ask: WorkAsk): Promise<WorkPage>
  workThreads(task: string, cwd: string): Promise<WorkThread[]>
  /** What was said and done with these words (`WorkerAdapter.findWork`); absent, it cannot say. */
  findWork?(task: string, cwd: string, ask: WorkFind): Promise<WorkEvent[]>
}

interface OnPage {
  source: WorkPageSource
  cleaning: WorkCleaning
}
interface OnWork extends OnPage {
  source: WorkSource
}
/**
 * `read`: the page already read where the record is — a boxed agent's, on its
 * node (`BoxedAgents.work`) — handed here only to be cleaned and fitted, by
 * the same rule as one read here. Absent, the record here is read.
 */
type PageJob =
  | (OnWork & { kind: 'page'; wanted: WorkWanted; read?: undefined })
  | (OnPage & { kind: 'page'; wanted: WorkWanted; read: WorkPage })
type PieceJob = OnWork & { kind: 'piece'; wanted: WorkTextWanted }
type FindJob = OnWork & { kind: 'find'; wanted: WorkFindWanted }
type FollowJob = OnWork & {
  kind: 'follow'
  thread: string | null
  cursor: WorkCursor | null
  waitMs: number
}

/** Where one picture of one message is, as the record says it: for the window alone, which asks more of it. */
type PictureJob = { kind: 'picture'; source: WorkSource; wanted: SentPictureWanted }

/**
 * What several agents said and did with some words, across their records (`said.ts`): never what a
 * command printed. Each source is cleaned by its own places.
 */
type SaidJob = {
  kind: 'said'
  sources: readonly OnWork[]
  words: readonly string[]
  limit: number
  /**
   * The index of what was said to read the records into and search (`work-said.ts`), by its
   * file; null, or a thread that cannot open one, and each record is searched whole instead.
   */
  index: string | null
}

/** One event of an agent's record with what came either side of it, cleaned: a search's line read in place. */
type AroundJob = OnWork & { kind: 'around'; n: number; limit: number }

/** An agent's newest replies, for its thread (`work-words.ts`): one bounded page, cleaned. */
type WordsJob = OnWork & { kind: 'words' }

/** One thing asked of the thread. */
export type WorkJob =
  PageJob | PieceJob | FindJob | FollowJob | PictureJob | SaidJob | AroundJob | WordsJob
/** JSON for a page, a piece or a picture's path; a batch for what came after a number. */
export type WorkAnswer = string | WorkBatch

/** What the thread reads with. */
export interface WorkReading {
  adapter(source: WorkSource): WorkAdapter
  wait(ms: number): Promise<void>
  now(): number
  /** The last text read in pieces, so that each piece is not the whole cleaned again. */
  text: { key: string; whole: string | null } | null
  kept: WorkKept
  /** The index of what was said at a file, kept open; absent, or why it cannot be had. */
  said?(path: string): SaidIndex | Error
}

/** How many events one look while following asks for. */
const FOLLOWED = 200

export async function runWorkJob(
  job: WorkJob,
  reading: WorkReading,
  stopped: () => boolean,
): Promise<WorkAnswer> {
  if (job.kind === 'said') return JSON.stringify(await saidIn(job, reading, stopped))
  if (job.kind !== 'picture' && job.cleaning.roots !== undefined) {
    usePathRoots(job.cleaning.roots)
  }
  if (job.kind === 'page') {
    // A page already read on a node needs no adapter here: the master's disk holds no such record.
    if (job.read !== undefined) return pageOf(job, null, reading)
    return pageOf(job, reading.adapter(job.source), reading)
  }
  const adapter = reading.adapter(job.source)
  if (job.kind === 'piece') return JSON.stringify(await pieceOf(job, adapter, reading))
  if (job.kind === 'picture') return JSON.stringify(await pictureOf(job, adapter))
  if (job.kind === 'find') return JSON.stringify(await foundIn(job, adapter, reading, stopped))
  if (job.kind === 'around') return JSON.stringify(await aroundOf(job, adapter))
  if (job.kind === 'words')
    return JSON.stringify(await agentWords(job.source, job.cleaning, adapter))
  return followed(job, adapter, reading, stopped)
}

/** A `WorkPageOut`, with the JSON of its events put in as they were made. */
async function pageOf(
  job: PageJob,
  adapter: WorkAdapter | null,
  reading: WorkReading,
): Promise<string> {
  const { source, wanted, cleaning } = job
  const page =
    job.read !== undefined ? job.read : await adapter!.work(job.source.task, job.source.cwd, wanted)
  const from = wanted.after === null ? 'newest' : 'oldest'
  const { json, kept } = workFitting(
    page.events,
    cleaning,
    from,
    reading.kept,
    ofRecord(job, wanted.thread, page.record),
  )
  const cut = kept.length < page.events.length
  const newest = wanted.after === null && wanted.before === null && wanted.thread === null
  const out: WorkPageOut = {
    v: PROTOCOL_VERSION,
    harness: source.harness,
    can: source.can,
    record: page.record,
    reset: page.reset,
    events: [],
    earlier: cut && from === 'newest' ? (kept[0]?.n ?? page.earlier) : page.earlier,
    next: cut && from === 'oldest' ? (kept.at(-1)?.n ?? page.next) : page.next,
    more: page.more || (cut && from === 'oldest'),
    // A node's page carries no helper list; the master's adapter must not be asked for one.
    threads:
      newest && job.read === undefined
        ? threadsOut(await adapter!.workThreads(job.source.task, job.source.cwd), cleaning)
        : null,
    why: null,
  }
  const { events: _none, ...rest } = out
  return `{"events":[${json.join(',')}],${JSON.stringify(rest).slice(1)}`
}

/** Which record events are of, and what they are cleaned of: another key is another event. */
function ofRecord({ source, cleaning }: OnPage, thread: string | null, record: string): string {
  return JSON.stringify([source.task, source.harness, thread, record, cleaning])
}

function threadsOut(threads: readonly WorkThread[], { known }: WorkCleaning): WorkThreadOut[] {
  return threads.map((one) => ({
    id: one.id,
    call: one.call,
    name: shortLine(one.name, known),
    about: shortLine(one.about, known),
    done: one.done,
    at: one.at > 0 ? new Date(one.at).toISOString() : null,
  }))
}

async function pieceOf(
  job: PieceJob,
  adapter: WorkAdapter,
  reading: WorkReading,
): Promise<WorkPieceOut> {
  const { source, wanted, cleaning } = job
  const { from, ...which } = wanted
  const key = JSON.stringify([source, cleaning, which])
  if (reading.text?.key !== key) {
    const page = await adapter.work(source.task, source.cwd, {
      thread: wanted.thread,
      record: wanted.record,
      // From just before it, whichever of its line's events it is.
      after: wanted.n - 1,
      limit: 1,
    })
    const one = page.reset ? undefined : page.events.find((event) => event.n === wanted.n)
    const whole = one === undefined ? null : workText(one, wanted.text, cleaning)
    reading.text = { key, whole }
  }
  const whole = reading.text.whole
  return whole === null ? noPiece('gone') : workPiece(whole, from)
}

/** The path the record names one picture of one message by, or null where it has no such one. */
async function pictureOf({ source, wanted }: PictureJob, adapter: WorkAdapter) {
  const page = await adapter.work(source.task, source.cwd, {
    thread: null,
    record: wanted.record,
    after: wanted.n - 1,
    limit: 1,
  })
  const one = page.reset ? undefined : page.events.find((event) => event.n === wanted.n)
  return one?.kind === 'sent' ? (one.images[wanted.at] ?? null) : null
}

/** How many events a search reads at once, and how long one ask may look. */
const SEARCHED = 200
const SEARCH_MS = 1_500

/** What has the words, back from a number, until there is enough or it took long enough. */
async function foundIn(
  job: FindJob,
  adapter: WorkAdapter,
  reading: WorkReading,
  stopped: () => boolean,
): Promise<WorkFoundOut> {
  const { source, cleaning, wanted } = job
  const { thread, words } = wanted
  const found: WorkFound[] = []
  let { record, before } = wanted
  let to: string | null = null
  const until = reading.now() + SEARCH_MS
  const out = (over: Partial<WorkFoundOut>): WorkFoundOut => ({
    ...noFound(null),
    record: record ?? '',
    found,
    to,
    ...over,
  })
  for (;;) {
    const ask = { thread, record, before, after: null, limit: SEARCHED }
    const page = await adapter.work(source.task, source.cwd, ask)
    if (page.reset) return out({ record: page.record, reset: true, found: [], to: null })
    record = page.record
    for (const one of page.events.toReversed()) {
      before = one.n
      if (one.at > 0) to = new Date(one.at).toISOString()
      const hit = workFound(one, words, cleaning)
      if (hit !== null) found.push(hit)
      if (stopped() || found.length >= WORK_FOUND || reading.now() >= until) {
        return out({ next: page.earlier === null && one === page.events[0] ? null : before })
      }
    }
    if (page.earlier === null) return out({ next: null })
    before = page.earlier
    if (stopped() || reading.now() >= until) return out({ next: before })
    // The other asks have their turn.
    await reading.wait(0)
  }
}

/** What comes after a cursor, looked for until there is something or long enough has passed. */
async function followed(
  job: FollowJob,
  adapter: WorkAdapter,
  reading: WorkReading,
  stopped: () => boolean,
): Promise<WorkBatch> {
  const { source, thread, cleaning } = job
  const look = (ask: Partial<WorkAsk>) =>
    adapter.work(source.task, source.cwd, { thread, limit: FOLLOWED, ...ask })
  if (job.cursor === null) {
    const { record, next } = await look({ limit: 1 })
    return { json: null, reset: false, record, next, why: null }
  }
  let { record, after } = job.cursor
  const until = reading.now() + job.waitMs
  for (;;) {
    const page = await look({ record, after })
    if (page.reset) {
      return { json: null, reset: true, record: page.record, next: page.next, why: null }
    }
    if (page.events.length > 0) {
      const { json, kept } = workFitting(
        page.events,
        cleaning,
        'oldest',
        reading.kept,
        ofRecord(job, thread, page.record),
      )
      const cut = kept.length < page.events.length
      const next = cut ? (kept.at(-1)?.n ?? page.next) : page.next
      const data = `{"v":${PROTOCOL_VERSION},"record":${JSON.stringify(page.record)},"next":${next},"events":[${json.join(',')}]}`
      return { json: data, reset: false, record: page.record, next, why: null }
    }
    record = page.record
    after = page.next
    if (stopped() || reading.now() >= until) {
      return { json: null, reset: false, record, next: after, why: null }
    }
    // Nothing yet, or more of what is nothing: the other asks have their turn either way.
    await reading.wait(page.more ? 0 : source.everyMs)
  }
}

/**
 * What a search across agents found, newest first, the agents whose record could not be read, and
 * those whose record is not all in the index of what was said yet.
 */
export type SaidOut = Pick<SaidAnswer, 'found' | 'unread' | 'behind'> & {
  /** Why the index of what was said could not be had, and each record was searched whole. */
  trouble?: string
}

/**
 * Each agent's record searched for the words (`findWork`), each event cleaned and held to the
 * words again after cleaning (`workFound`), so nothing a cleaning takes out is what was found.
 */
async function saidIn(
  job: SaidJob,
  reading: WorkReading,
  stopped: () => boolean,
): Promise<SaidOut> {
  const index = job.index === null ? null : (reading.said?.(job.index) ?? null)
  if (index !== null && !(index instanceof Error))
    return await saidIndexed(index, job, reading, stopped)
  const whole = await saidWhole(job, reading, stopped)
  return index instanceof Error ? { ...whole, trouble: index.message } : whole
}

/** Each record searched whole for the words, as before there was an index. */
async function saidWhole(
  job: SaidJob,
  reading: WorkReading,
  stopped: () => boolean,
): Promise<SaidOut> {
  const found: SaidFound[] = []
  const unread: SaidOut['unread'] = []
  for (const { source, cleaning } of job.sources) {
    if (stopped()) break
    if (cleaning.roots !== undefined) usePathRoots(cleaning.roots)
    const adapter = reading.adapter(source)
    if (!adapter.findWork) {
      unread.push({ task: source.task, why: `${source.harness} cannot be searched` })
      continue
    }
    try {
      const events = await adapter.findWork(source.task, source.cwd, {
        words: job.words,
        limit: job.limit,
      })
      for (const one of events) {
        const hit = workFound(one, job.words, cleaning)
        if (hit !== null) found.push({ ...hit, task: source.task })
      }
    } catch (err) {
      unread.push({ task: source.task, why: err instanceof Error ? err.message : String(err) })
    }
    // The other asks have their turn between two records.
    await reading.wait(0)
  }
  found.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || b.n - a.n)
  return { found: found.slice(0, job.limit), unread }
}

/** One event and what came either side of it, cleaned, oldest first; `at` is where it is among them. */
export interface AroundOut {
  events: WorkOut[]
  at: number | null
}

/**
 * The events before one number, then from just after them on — so the event itself is the first of
 * the second page whatever kind of place its number is — each cleaned as a page's are.
 */
async function aroundOf(job: AroundJob, adapter: WorkAdapter): Promise<AroundOut> {
  const { source, cleaning, n, limit } = job
  const earlier = await adapter.work(source.task, source.cwd, { before: n, limit })
  const from = earlier.events.at(-1)?.n ?? -1
  const later = await adapter.work(source.task, source.cwd, {
    record: earlier.record,
    after: from,
    limit: limit + 1,
  })
  const events = [...earlier.events, ...later.events].map((one) => workOut(one, cleaning))
  const at = events.findIndex((one) => one.n === n)
  return { events, at: at < 0 ? null : at }
}
