import type { HistoryAsk, HistoryPage } from '@tade/harnesses-core'
import {
  BUDGET,
  briefOf,
  briefOut,
  type ChatIn,
  type ChatPlace,
  chatRows,
  type FoundPage,
  type FoundRow,
  type MachineRoots,
  NO_PLACE,
  NOT_FOUND,
  type Places,
  PROTOCOL_VERSION,
  usePathRoots,
  withCalls,
} from '@tade/web'
import { chatLines } from '../away.ts'
import { type AskedLine, emptyTranscript, withEarlier } from '../transcript.ts'

// Searching the orchestrator's record, and reading one stretch of it.
//
// The record can be hundreds of megabytes. It is read from its newest end, one
// page at a time, and each page is let go before the next is read.
//
// **This runs on a thread of its own** (`record-door.ts`). One line of a record
// can be many megabytes, and reading such a line on the window's thread would
// freeze the window.
//
// **A line is cleaned before it is matched**, so only words a page would be
// sent can be found.

/** How much of the record is one page: the same as the window's own reading back. */
const PAGE = 60
/** How many results end one ask. */
const FOUND = 20
/** How long one ask reads before it answers with what it has. */
const LOOK_MS = 1_500
/** How much of a line a result shows. */
const PASSAGE = 160
/** The place that is the newest end of the record. */
export const NEWEST = 'end'
/** The place that is the lines the window holds. */
export const HELD = 'held'

/** Reads the record, as `AppOptions.history` does. */
export type ReadRecord = (ask: HistoryAsk) => Promise<HistoryPage>

/** What every job needs to make lines out of a record and clean them. */
interface Cleaning {
  known: readonly string[]
  places: Places
  roots?: MachineRoots
}

/** What every job on the record itself needs. */
interface OnRecord extends Cleaning {
  /** Lines from this moment on are the window's, which holds them. Null for none. */
  first: number | null
  /** What the person is known to have said (`Earlier`). */
  theirs: readonly string[]
  /** What was said in threads it may hear of (`Earlier.asked`). */
  asked?: readonly AskedLine[]
}

export type RecordJob =
  | ({ kind: 'held'; lines: readonly ChatIn[]; words: readonly string[] } & Cleaning)
  /** `id` is which orchestrator's record (`orchestratorFolders`), here and below: Tade's unless said. */
  | ({ kind: 'find'; words: readonly string[]; from: string; id?: string } & OnRecord)
  | ({ kind: 'place'; page: string; around: string | null; id?: string } & OnRecord)
  | ({ kind: 'before'; before: string; from: string; id?: string } & OnRecord)
  | { kind: 'history'; ask: HistoryAsk; id?: string }

/** What a job is answered with: `find` and `held`, `place` and `before`, and `history`. */
export type RecordAnswer = FoundPage | ChatPlace | HistoryPage

/** Run one job. `stopped` says nobody is waiting for it any more. */
export async function runRecordJob(
  job: RecordJob,
  read: ReadRecord,
  stopped: () => boolean,
): Promise<RecordAnswer> {
  if (job.kind !== 'history' && job.roots !== undefined) usePathRoots(job.roots)
  if (job.kind === 'history') return read(job.ask)
  if (job.kind === 'held') return foundHeld(job)
  if (job.kind === 'find') return foundIn(job, read, stopped)
  if (job.kind === 'before') return beforeIn(job, read, stopped)
  return placeIn(job, read)
}

/** A place, taken apart: the page, and the line in it to read before or after. */
interface Spot {
  page: string
  side: '~' | '^' | null
  id: string
}
export function spotOf(place: string): Spot {
  const found = /^([^~^]*)([~^])(.*)$/.exec(place)
  if (found === null) return { page: place, side: null, id: '' }
  return { page: found[1] ?? '', side: found[2] as '~' | '^', id: found[3] ?? '' }
}

/** What was found in lines the window holds, newest first. */
function foundHeld(job: Extract<RecordJob, { kind: 'held' }>): FoundPage {
  const found: FoundRow[] = []
  for (const line of [...job.lines].reverse()) {
    const row = match(line, job.words, job, null)
    if (row === null) continue
    if (found.length === FOUND) {
      return { ...NOT_FOUND(null), found, next: `${HELD}~${found.at(-1)?.id}` }
    }
    found.push(row)
  }
  return { ...NOT_FOUND(null), found }
}

async function foundIn(
  job: Extract<RecordJob, { kind: 'find' }>,
  read: ReadRecord,
  stopped: () => boolean,
): Promise<FoundPage> {
  const found: FoundRow[] = []
  const pages: string[] = []
  const until = Date.now() + LOOK_MS
  let at: Spot | null = spotOf(job.from)
  let to: string | null = null
  while (at !== null) {
    const { page, side, id } = at
    const got = await pageOf(page, job, read)
    // A page taken up again in its middle is already on the way that was read.
    if (side === null) pages.push(page)
    for (const line of got.lines.toReversed()) {
      if (side === '~' && line.id >= id) continue
      if (found.length >= FOUND) {
        return { ...answer(found, pages, to), next: `${page}~${found.at(-1)?.id}` }
      }
      const row = match(line, job.words, job, page)
      if (row !== null) found.push(row)
      to = new Date(line.at).toISOString()
    }
    at = got.earlier === null ? null : { page: got.earlier, side: null, id: '' }
    if (found.length >= FOUND || Date.now() > until || stopped()) break
  }
  return { ...answer(found, pages, to), next: at === null ? null : at.page }
}

const answer = (found: FoundRow[], pages: string[], to: string | null): FoundPage => ({
  v: PROTOCOL_VERSION,
  found,
  pages,
  next: null,
  to,
  why: null,
})

/** One stretch of a page of the record, no longer than a page of the conversation. */
async function placeIn(
  job: Extract<RecordJob, { kind: 'place' }>,
  read: ReadRecord,
): Promise<ChatPlace> {
  const { side, id, page: asked } = spotOf(job.page)
  let page = asked
  let { lines, earlier } = await pageOf(page, job, read)
  // The newest end moves as more is said, so its page may have moved off the line.
  for (let more = 0; more < 3 && job.around !== null; more += 1) {
    if (lines.some((line) => line.id === job.around) || earlier === null) break
    page = earlier
    ;({ lines, earlier } = await pageOf(page, job, read))
  }
  const most = BUDGET.chat
  let start = Math.max(0, lines.length - most)
  let end = lines.length
  if (job.around !== null) {
    const at = lines.findIndex((line) => line.id === job.around)
    if (at < 0) return NO_PLACE(null)
    start = Math.max(0, at - most / 2)
    end = Math.min(lines.length, start + most)
  } else if (side === '~') {
    const before = lines.findIndex((line) => line.id >= id)
    end = before < 0 ? lines.length : before
    start = Math.max(0, end - most)
  } else if (side === '^') {
    const after = lines.findIndex((line) => line.id > id)
    start = after < 0 ? lines.length : after
    end = Math.min(lines.length, start + most)
  }
  const shown = lines.slice(start, end)
  const rows = chatRows(shown, job.known)
  return {
    v: PROTOCOL_VERSION,
    rows: withCalls(rows, {
      lines: shown,
      rev: '',
      busy: false,
      whose: '',
      mine: false,
      known: job.known,
      places: job.places,
    }),
    older: start > 0 ? `${page}~${shown[0]?.id ?? lines[start]?.id ?? ''}` : earlier,
    newer: end < lines.length ? `${page}^${shown.at(-1)?.id ?? ''}` : null,
    why: null,
  }
}

/**
 * The lines before one, looked for from a place back. Where it took too long to
 * get there, `older` is how far it got: none of it is the line's yet.
 */
async function beforeIn(
  { before, from, ...job }: Extract<RecordJob, { kind: 'before' }>,
  read: ReadRecord,
  stopped: () => boolean,
): Promise<ChatPlace> {
  const until = Date.now() + LOOK_MS
  for (let { page } = spotOf(from); ; ) {
    const { lines, earlier } = await pageOf(page, job, read)
    if (lines.some((line) => line.id < before))
      return placeIn({ ...job, kind: 'place', page: `${page}~${before}`, around: null }, read)
    if (earlier === null) return NO_PLACE(null)
    page = earlier
    if (Date.now() > until || stopped()) return { ...NO_PLACE(null), older: page }
  }
}

/** One page of the record as the conversation's lines, oldest first. */
async function pageOf(
  page: string,
  job: OnRecord,
  read: ReadRecord,
): Promise<{ lines: ChatIn[]; earlier: string | null }> {
  const got = await read({ limit: PAGE, before: page === NEWEST ? null : page })
  const first = job.first ?? Number.POSITIVE_INFINITY
  const theirs = new Set(job.theirs)
  const drawn = withEarlier(
    emptyTranscript(),
    got.items.filter((item) => item.at < first),
    null,
    (text) => theirs.has(text),
    job.asked,
  )
  const lines = chatLines(drawn).map((line) =>
    // A picture is read from the lines the window holds, which this one is not: named, not drawn.
    line.files === undefined
      ? line
      : { ...line, files: line.files.map((file) => ({ ...file, picture: false })) },
  )
  return { lines, earlier: got.earlier }
}

/** The line as a result, if every word is in what a page would be sent of it. */
function match(
  line: ChatIn,
  words: readonly string[],
  by: Cleaning,
  page: string | null,
): FoundRow | null {
  const raw = `${line.tool} ${line.call === null ? line.text : briefOf(line.call.input)}`
  // Cleaning only takes words out, so a line without them now has none after.
  // Letters and numbers alone are looked for: cleaning may move what is between.
  const low = raw.toLowerCase()
  const parts = words.flatMap((word) => word.match(/[\p{L}\p{N}]+/gu) ?? [])
  if (!parts.every((part) => low.includes(part) || toolName(line.tool).includes(part))) return null
  const said =
    line.kind === 'tool'
      ? briefOut(line.call?.input ?? null, by.places, by.known)
      : (chatRows([line], by.known)[0]?.text?.words ?? '')
  const all = `${toolName(line.tool)} ${said}`.toLowerCase()
  if (!words.every((word) => all.includes(word))) return null
  return {
    id: line.id,
    at: new Date(line.at).toISOString(),
    kind: line.kind,
    said: passageOf(said, words),
    tool: line.tool === '' ? null : line.tool,
    outcome: line.outcome === '' ? null : line.outcome,
    page,
  }
}

/** A tool's name as a page writes it (`toolNamed`), in lower case. */
const toolName = (tool: string) =>
  tool
    .replace(/^tade_/, '')
    .replaceAll('_', ' ')
    .toLowerCase()

/** Whole words around the first one that was found, on one line. */
export function passageOf(said: string, words: readonly string[]): string {
  const line = said.replace(/\s+/g, ' ').trim()
  if (line.length <= PASSAGE) return line
  const low = line.toLowerCase()
  const word = words.find((one) => low.includes(one)) ?? ''
  const at = Math.max(0, low.indexOf(word))
  const start = at < PASSAGE / 2 ? 0 : line.indexOf(' ', Math.floor(at - PASSAGE / 2)) + 1
  const from = Math.min(start, at)
  const end = line.lastIndexOf(' ', from + PASSAGE)
  return line.slice(from, Math.max(end, Math.min(at + word.length, from + 2 * PASSAGE)))
}
