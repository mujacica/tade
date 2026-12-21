import { type CallKind, callWords, kindOf } from '@tade/core/call-words'
import { callKey } from './answered.ts'
import { commandOut, type Places } from './command.ts'
import { briefOut, inputText } from './conversation.ts'
import { type MachineRoots, pathRootsVersion } from './fields.ts'
import { PROTOCOL_VERSION } from './protocol.ts'
import { cleanText } from './screen.ts'

// One agent's own words and work, as a paired device reads them: events with
// numbers, a page of them before or after a number, and a stream that carries
// on from one (`work-follow.ts`).
//
// `GET /api/agent/:project/:task/work?before=N` (or `after=N`, or neither for
// the newest) is a page. `…/work/stream?record=R&after=N` is what comes after.
// `…/work/at/N?text=K&from=C` is a piece of one long text of one event.
//
// **A page and a stream fit together by one number.** A page says `next`; a
// stream from there says everything after it, once. A stream asked for nothing
// starts at the end and says where that is (`start`), so a page `before` that
// number plus one is all there was.
//
// **Cleaned here, and whole before any cut**: an agent prints keys. Every text
// goes through the rule of everything else sent out (`cleanText`), and only
// then is a long one shortened (`WORK_INLINE`), with how much more there is.
// The rest is asked for; nothing is cut that cannot be read.
//
// **None of this runs on the window's thread.** The thread that reads the
// record calls `workOut` and sends the window JSON it only passes on.
//
// Pure: no `node:` import, no clock, nothing awaited.

/** How much of one text an event carries, in characters. */
export const WORK_INLINE = 8 * 1024
/** How much one page or one frame carries, in characters. */
export const WORK_PAGE = 512 * 1024
/** How much of a long text is sent in one piece. */
export const WORK_PIECE = 256 * 1024
/** How many events a page may be asked for, and how many it is where nobody says. */
export const WORK_EVENTS = { most: 500, usual: 100 } as const

/** An event as its harness's adapter read it (`@tade/harnesses-core`'s `WorkEvent`), raw. */
export type WorkIn = { n: number; at: number } & (
  | { kind: 'sent'; text: string; images: readonly string[] }
  | {
      kind: 'reply' | 'thought'
      message: string | null
      text: string
      part: { from: number | null; end: boolean } | null
    }
  | { kind: 'call'; call: string; tool: string; input: unknown }
  | { kind: 'result'; call: string; ok: boolean | null; text: string }
  | { kind: 'progress'; call: string | null; text: string; done: number | null; of: number | null }
  | {
      kind: 'helper'
      thread: string | null
      call: string | null
      name: string | null
      about: string | null
      state: 'working' | 'done' | 'failed' | 'stopped'
      text: string | null
    }
  | {
      kind: 'todo'
      whole: boolean
      items: readonly { id: string; text: string | null; state: WorkTodoState }[]
    }
  | {
      kind: 'question'
      call: string
      asks: readonly {
        ask: string
        short: string | null
        many: boolean
        options: readonly { label: string; about: string | null }[]
      }[]
      plan: string | null
    }
  | {
      kind: 'answered'
      call: string
      ok: boolean | null
      answers: readonly { ask: string; answer: string }[]
      text: string
    }
  | { kind: 'turn'; state: 'started' | 'done' | 'failed' | 'stopped'; text: string | null }
  | { kind: 'note'; about: 'trouble' | 'shortened' | 'unread'; text: string }
)
type WorkTodoState = 'waiting' | 'doing' | 'done' | 'dropped' | null

/**
 * Words on the way out. `more` is how many characters of them are not here —
 * none for nearly all — and `text` what they are asked for by (`workPiece`).
 */
export interface WorkText {
  words: string
  more: number
  text: number
}

/** An event as it crosses. Every field named here, and none inherited. */
export type WorkOut = {
  n: number
  at: string | null
  /** How many things cleaning took out of it. */
  taken: number
} & (
  | {
      kind: 'sent'
      text: WorkText
      images: string[]
      /** Which of them may be a picture to draw, asked for by its place (`sent-picture.ts`). */
      pictures: number[]
    }
  | {
      kind: 'reply' | 'thought'
      /** Which message the words are part of, where the record says. */
      message: string | null
      text: WorkText
      /** Null: a whole message. Otherwise words that follow what came before of it. */
      part: { from: number | null; end: boolean } | null
    }
  | {
      kind: 'call'
      call: string | null
      tool: string
      brief: string | null
      input: WorkText
      /**
       * What the call was for, in the words an agent's lane says it
       * (`callWords`, `@tade/core`'s `call-words.ts`): `Read main.ts`, `Searched
       * for "x" in src`, while it runs and once it ran, its kind as a fold counts
       * it, its name as `● Name(arg)` says it and the file it is about where there
       * is one — each a line, cleaned as the brief is. Absent from an older Tade:
       * the page says the tool's name.
       */
      words?: { name: string; did: string; doing: string; kind: CallKind; arg: string }
    }
  /** `ok` null is "not said": never drawn as having worked. */
  | { kind: 'result'; call: string | null; ok: boolean | null; text: WorkText }
  | {
      kind: 'progress'
      call: string | null
      text: WorkText
      done: number | null
      of: number | null
    }
  | {
      kind: 'helper'
      thread: string | null
      call: string | null
      name: string | null
      about: WorkText | null
      state: 'working' | 'done' | 'failed' | 'stopped'
      text: WorkText | null
    }
  | {
      kind: 'todo'
      whole: boolean
      items: { id: string | null; text: WorkText | null; state: WorkTodoState }[]
    }
  | {
      kind: 'question'
      call: string | null
      asks: {
        ask: WorkText
        short: string | null
        many: boolean
        options: { label: WorkText; about: WorkText | null }[]
      }[]
      plan: WorkText | null
    }
  | {
      kind: 'answered'
      call: string | null
      ok: boolean | null
      answers: { ask: WorkText; answer: WorkText }[]
      text: WorkText
    }
  | { kind: 'turn'; state: 'started' | 'done' | 'failed' | 'stopped'; text: WorkText | null }
  | { kind: 'note'; about: 'trouble' | 'shortened' | 'unread'; text: WorkText }
)

/** What cleaning an agent's work is done with. */
export interface WorkCleaning {
  known: readonly string[]
  places: Places
  /** The machine-root read to clean with on a worker thread. */
  roots?: MachineRoots
}

/** A helper whose own work can be read, as it crosses. */
export interface WorkThreadOut {
  id: string
  call: string | null
  name: string | null
  about: string | null
  done: boolean | null
  at: string | null
}

/** Why there is nothing to read, where there is not. */
export const WORK_WHYS = {
  /** No agent ran in this task. */
  none: 'no agent has run here',
  /** This Tade was not given a way to read records. */
  off: 'this Tade does not read agents’ own records',
  busy: 'too much is being read at once, so ask again in a moment',
  unread: 'the agent’s record could not be read just now',
} as const
export type WorkWhy = keyof typeof WORK_WHYS

/** A page of one agent's work. */
export interface WorkPageOut {
  v: number
  harness: string | null
  /** What its harness can give: null where it can, and where it cannot, why not. */
  can: Record<string, string | null>
  record: string
  reset: boolean
  events: WorkOut[]
  earlier: number | null
  next: number
  more: boolean
  /** The helpers whose own work can be read; null on every page but the agent's newest. */
  threads: WorkThreadOut[] | null
  why: WorkWhy | null
}

/** A page that says why it holds nothing. */
export function noWork(why: WorkWhy): WorkPageOut {
  return {
    v: PROTOCOL_VERSION,
    harness: null,
    can: {},
    record: '',
    reset: false,
    events: [],
    earlier: null,
    next: -1,
    more: false,
    threads: null,
    why,
  }
}

/** One event, cleaned, with each of its texts as long as an event carries. */
export function workOut(one: WorkIn, cleaning: WorkCleaning): WorkOut {
  return made(one, cleaning).out
}

/** The same, and how much there was of it to clean, in characters. */
function made(one: WorkIn, cleaning: WorkCleaning): { out: WorkOut; read: number } {
  const clean = new Cleaner(cleaning, WORK_INLINE)
  const kind = kindOut(one, clean, cleaning)
  const at = one.at > 0 ? new Date(one.at).toISOString() : null
  return { out: { n: one.n, at, taken: clean.taken, ...kind }, read: clean.read }
}

type Kind = WorkOut extends infer One
  ? One extends WorkOut
    ? Omit<One, 'n' | 'at' | 'taken'>
    : never
  : never

function kindOut(one: WorkIn, clean: Cleaner, cleaning: WorkCleaning): Kind {
  const { known, places } = cleaning
  switch (one.kind) {
    case 'sent':
      return {
        kind: 'sent',
        text: clean.text(one.text),
        images: one.images.map((name) => commandOut(name, places, known)),
        pictures: one.images.flatMap((name, at) => (PICTURE.test(name) ? [at] : [])),
      }
    case 'reply':
    case 'thought':
      return {
        kind: one.kind,
        message: callKey(one.message),
        text: clean.text(one.text),
        part: one.part === null ? null : { from: one.part.from, end: one.part.end },
      }
    case 'call': {
      const tool = clean.line(one.tool) ?? 'a tool'
      return {
        kind: 'call',
        call: callKey(one.call),
        tool,
        brief: shortened(briefOut(one.input, places, known)),
        input: clean.text(inputText(one.input)),
        words: wordsOut(one.tool, one.input, (said) => clean.line(commandOut(said, places, known))),
      }
    }
    case 'result':
      return { kind: 'result', call: callKey(one.call), ok: one.ok, text: clean.text(one.text) }
    case 'progress':
      return {
        kind: 'progress',
        call: callKey(one.call),
        text: clean.text(one.text),
        done: one.done,
        of: one.of,
      }
    case 'helper':
      return {
        kind: 'helper',
        thread: one.thread,
        call: callKey(one.call),
        name: clean.line(one.name),
        about: clean.orNone(one.about),
        state: one.state,
        text: clean.orNone(one.text),
      }
    case 'todo':
      return {
        kind: 'todo',
        whole: one.whole,
        items: one.items.map((item) => ({
          id: callKey(item.id),
          text: clean.orNone(item.text),
          state: item.state,
        })),
      }
    case 'question':
      return {
        kind: 'question',
        call: callKey(one.call),
        asks: one.asks.map((ask) => ({
          ask: clean.text(ask.ask),
          short: clean.line(ask.short),
          many: ask.many,
          options: ask.options.map((option) => ({
            label: clean.text(option.label),
            about: clean.orNone(option.about),
          })),
        })),
        plan: clean.orNone(one.plan),
      }
    case 'answered':
      return {
        kind: 'answered',
        call: callKey(one.call),
        ok: one.ok,
        answers: one.answers.map((answer) => ({
          ask: clean.text(answer.ask),
          answer: clean.text(answer.answer),
        })),
        text: clean.text(one.text),
      }
    case 'turn':
      return { kind: 'turn', state: one.state, text: clean.orNone(one.text) }
    case 'note':
      return { kind: 'note', about: one.about, text: clean.text(one.text) }
  }
}

/** A file a page could draw. Whether it may is asked when it is (`sent-picture.ts`). */
const PICTURE = /^\/.*\.(png|jpe?g|gif|webp)$/i

/** A name or a line that is never opened: long past any real one. */
const LINE_MOST = 400

function shortened(line: string): string | null {
  if (line === '') return null
  return line.length <= LINE_MOST ? line : `${line.slice(0, cutAt(line, LINE_MOST))}…`
}

/** A name or a line, cleaned, on one line and never opened. */
export function shortLine(raw: string | null, known: readonly string[]): string | null {
  return raw === null ? null : shortened(cleanText(raw, known).text.replace(/\s+/g, ' ').trim())
}

/** Cleans the texts of one event, and numbers them as they come. */
class Cleaner {
  taken = 0
  /** How many characters it was handed. */
  read = 0
  private count = 0
  private readonly known: readonly string[]
  private readonly inline: number
  private readonly wanted: number | null
  /** The whole of the text asked for, once it has been cleaned. */
  found: string | null = null

  constructor(cleaning: WorkCleaning, inline: number, wanted: number | null = null) {
    this.known = cleaning.known
    this.inline = inline
    this.wanted = wanted
  }

  text(raw: string): WorkText {
    const text = this.count
    this.count += 1
    // Looking for one: the others are only counted.
    if (this.wanted !== null && this.wanted !== text) return { words: '', more: 0, text }
    const clean = cleanText(raw, this.known)
    this.read += raw.length
    if (this.wanted !== null) this.found = clean.text
    this.taken += clean.taken
    if (clean.text.length <= this.inline) return { words: clean.text, more: 0, text }
    const cut = cutAt(clean.text, this.inline)
    return { words: clean.text.slice(0, cut), more: clean.text.length - cut, text }
  }

  orNone(raw: string | null): WorkText | null {
    return raw === null ? null : this.text(raw)
  }

  line(raw: string | null): string | null {
    if (raw === null) return null
    const clean = cleanText(raw, this.known)
    this.taken += clean.taken
    return shortened(clean.text.replace(/\s+/g, ' ').trim())
  }
}

/**
 * A call in the words its lane says it in, made of its raw input here — where
 * the paths are said from where the agent works, as the lane says them — and
 * each line let out as a command is (`commandOut`, then `line`).
 */
function wordsOut(
  tool: string,
  input: unknown,
  out: (said: string) => string | null,
): { name: string; did: string; doing: string; kind: CallKind; arg: string } {
  const kind = kindOf(tool)
  const raw = isRecord(input) ? input : {}
  const inner = isRecord(raw.input) ? raw.input : raw
  const path = [raw.path, inner.path, inner.file_path].find((one) => typeof one === 'string')
  // Said from where it works, as the lane says it: `src/a.ts`, never `./src/a.ts`.
  const at = typeof path === 'string' ? (out(path) ?? '').replace(/^\.\//, '') : ''
  const words = callWords(tool, input, kind, at)
  return {
    name: out(words.name) ?? '',
    did: out(words.did) ?? '',
    doing: out(words.doing) ?? '',
    kind: words.kind ?? kind,
    arg: out(words.arg) ?? '',
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Where to cut words so that no character is cut in two. */
function cutAt(words: string, at: number): number {
  const last = words.charCodeAt(at - 1)
  return last >= 0xd800 && last <= 0xdbff ? at - 1 : at
}

/** The whole of one text of an event, cleaned; null where it has no such text. */
export function workText(one: WorkIn, text: number, cleaning: WorkCleaning): string | null {
  const clean = new Cleaner(cleaning, 0, text)
  kindOut(one, clean, cleaning)
  return clean.found
}

/** A piece of one long text. `from` and `more` are in characters of it. */
export interface WorkPieceOut {
  v: number
  words: string
  from: number
  more: number
  why: WorkWhy | 'gone' | null
}

export function workPiece(whole: string, from: number): WorkPieceOut {
  const start = Math.min(from, whole.length)
  const end = Math.min(start + WORK_PIECE, whole.length)
  const cut = end === whole.length ? end : cutAt(whole, end)
  return {
    v: PROTOCOL_VERSION,
    words: whole.slice(start, cut),
    from: start,
    more: whole.length - cut,
    why: null,
  }
}

export const noPiece = (why: WorkPieceOut['why']): WorkPieceOut => ({
  v: PROTOCOL_VERSION,
  words: '',
  from: 0,
  more: 0,
  why,
})

/** An event too long to send even with every text in it shortened: a list of thousands. */
function tooLong(one: WorkOut): WorkOut {
  const words = `there is more in this ${one.kind} than can be shown`
  const text = { words, more: 0, text: 0 }
  return { n: one.n, at: one.at, taken: one.taken, kind: 'note', about: 'unread', text }
}

/** From how many characters an event is kept as it was made, and how many are. */
const KEEP_FROM = 64 * 1024
const KEEP_MOST = 256

/**
 * Long events as they were made. What is made of one is a few thousand
 * characters and what it is made from may be megabytes, which every page that
 * follows its agent would otherwise clean again.
 */
export class WorkKept {
  private readonly kept = new Map<string, string>()

  get(key: string): string | undefined {
    return this.kept.get(key)
  }

  set(key: string, json: string): void {
    this.kept.set(key, json)
    const oldest = this.kept.keys().next().value
    if (this.kept.size > KEEP_MOST && oldest !== undefined) this.kept.delete(oldest)
  }
}

/**
 * Events cleaned, as many as fit in one page, from its newest end or its
 * oldest: the JSON of each, and how many of them there are. `of` is the record
 * they are in and what it is cleaned of, for what is kept of them.
 */
export function workFitting(
  events: readonly WorkIn[],
  cleaning: WorkCleaning,
  from: 'newest' | 'oldest',
  held: WorkKept = new WorkKept(),
  of = '',
): { json: string[]; kept: readonly WorkIn[] } {
  const json: string[] = []
  let size = 0
  const order = from === 'newest' ? events.toReversed() : events
  for (const one of order) {
    const key = `${of} ${one.n} ${pathRootsVersion()}`
    let text = held.get(key)
    if (text === undefined) {
      const { out, read } = made(one, cleaning)
      text = JSON.stringify(out)
      if (text.length > WORK_PAGE) text = JSON.stringify(tooLong(out))
      if (read > KEEP_FROM) held.set(key, text)
    }
    if (json.length > 0 && size + text.length > WORK_PAGE) break
    json.push(text)
    size += text.length
  }
  if (from === 'oldest') return { json, kept: events.slice(0, json.length) }
  return { json: json.reverse(), kept: events.slice(events.length - json.length) }
}

// --- what is asked for ------------------------------------------------------------

/** A page, as it was asked for. */
export interface WorkWanted {
  thread: string | null
  record: string | null
  before: number | null
  after: number | null
  limit: number
}

/** A place in a record a stream carries on from. */
export interface WorkCursor {
  record: string
  after: number
}

const THREAD = /^[A-Za-z0-9_-]{1,80}$/
const RECORD = /^[\w-]{0,64}$/
const NUMBER = /^-?\d{1,16}$/

/** A number out of a query: null where none was given, undefined where it is not one. */
function numberIn(said: string | null): number | null | undefined {
  if (said === null) return null
  const n = Number(said)
  return NUMBER.test(said) && Number.isSafeInteger(n) && n >= -1 ? n : undefined
}

/** What a query asks for, or null for one that is not one. */
export function workWanted(query: URLSearchParams): WorkWanted | null {
  const thread = query.get('thread')
  const record = query.get('record')
  const before = numberIn(query.get('before'))
  const after = numberIn(query.get('after'))
  const limit = numberIn(query.get('limit'))
  if (thread !== null && !THREAD.test(thread)) return null
  if (record !== null && !RECORD.test(record)) return null
  if (before === undefined || after === undefined || limit === undefined) return null
  if (before !== null && after !== null) return null
  if (limit !== null && limit < 1) return null
  return {
    thread,
    record,
    before,
    after,
    limit: Math.min(limit ?? WORK_EVENTS.usual, WORK_EVENTS.most),
  }
}

/** One text of one event, as it was asked for. */
export interface WorkTextWanted {
  thread: string | null
  record: string
  n: number
  /** Which of its texts (`WorkText.text`). */
  text: number
  from: number
}

export function workTextWanted(n: string, query: URLSearchParams): WorkTextWanted | null {
  const thread = query.get('thread')
  const record = query.get('record') ?? ''
  const number = numberIn(n)
  const text = numberIn(query.get('text') ?? '0')
  const from = numberIn(query.get('from') ?? '0')
  if (thread !== null && !THREAD.test(thread)) return null
  if (record === '' || !RECORD.test(record)) return null
  if (number === undefined || number === null || number < 0) return null
  if (text === undefined || text === null || text < 0) return null
  if (from === undefined || from === null || from < 0) return null
  return { thread, record, n: number, text, from }
}

/** A frame's id, which is where a stream carries on from. */
export const workId = (cursor: WorkCursor): string => `${cursor.record}:${cursor.after}`

/** A cursor out of what a page sent back (`Last-Event-ID`): null for anything that is not one. */
export function workCursor(id: string | null | undefined): WorkCursor | null {
  if (typeof id !== 'string') return null
  const at = id.lastIndexOf(':')
  if (at < 0) return null
  const after = numberIn(id.slice(at + 1))
  const record = id.slice(0, at)
  if (after === null || after === undefined || !RECORD.test(record)) return null
  return { record, after }
}

// --- the window's half --------------------------------------------------------------

/** What came after a cursor, as a thread made it. */
export interface WorkBatch {
  /** A `work` frame's data; null where nothing came, or where it starts again. */
  json: string | null
  /** The number carried on from was not this record's: start again from here. */
  reset: boolean
  record: string
  next: number
  why: WorkWhy | null
}

/**
 * Reading one agent's work. Every answer is JSON a thread made, so the window
 * only passes it on. `signal` is nobody waiting any more.
 */
export interface WebWork {
  /** A `WorkPageOut`. */
  page(task: string, wanted: WorkWanted, signal: AbortSignal): Promise<string>
  /** A `WorkPieceOut`. */
  piece(task: string, wanted: WorkTextWanted, signal: AbortSignal): Promise<string>
  /**
   * What comes after a cursor, as soon as there is any, or nothing after a
   * while; with no cursor, where the end is now.
   */
  follow(
    task: string,
    thread: string | null,
    cursor: WorkCursor | null,
    signal: AbortSignal,
  ): Promise<WorkBatch>
}
