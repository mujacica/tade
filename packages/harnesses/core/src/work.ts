// An agent's own words and work, as its harness wrote them down: what it was
// told, what it said and thought, what it reached for and what came back, the
// helpers it started, its list of what there is to do, how far it has got and
// what it asked.
//
// Beside `history.ts`, which is a page of a conversation for a reader that
// draws it whole: this is **events with numbers**, so a page can ask for what
// came before or after one, and a stream can be picked up by number with
// nothing lost and nothing said twice.
//
// **Nothing here is Tade's record.** A number is a place in the harness's own
// record (`work-read.ts`), so it is the same after a restart, on another start
// of Tade and for every reader, and nothing has to be kept or counted to make
// one. Nothing of it goes in the journal.
//
// **The words are raw**: an agent prints keys. Whatever sends them anywhere
// cleans them first (`packages/web/src/work.ts`).

/**
 * The kinds of thing a harness's record can hold, each declared on its own
 * (`WorkerCapabilities.work`), with a sentence where it cannot.
 */
export const WORK_CAN = [
  /** What it was told and what it said. */
  'messages',
  /** What it reached for, and what that answered. */
  'calls',
  /** What it thought, in words. */
  'thinking',
  /** The helpers it started: that it did, how each came out, and their own work (`workThreads`). */
  'helpers',
  /** Its own list of what there is to do. */
  'todo',
  /** What a call that is still running has said so far. */
  'progress',
  /** What it asked a person, with the answers it offered. */
  'questions',
  /** A message is handed over piece by piece while it is being said. */
  'parts',
] as const
export type WorkCan = (typeof WORK_CAN)[number]

export type WorkSupport = Readonly<Record<WorkCan, boolean>> & {
  /**
   * How often its record may be looked at while somebody follows it, in
   * milliseconds: a look at a file costs nothing, one that runs a program does.
   */
  everyMs: number
}

/**
 * Where a piece of a message belongs.
 *
 * **Null on an event is a whole message, and replaces whatever was shown of
 * it.** Otherwise the event is words that follow what came before of the same
 * `message`: `from` is how many characters of it came first, or null for
 * "straight after the last", and `end` whether the message is finished. No
 * harness gives one today (`parts`): it is here so that words typed live, which
 * are in no record yet and so have no number, change nothing about who reads them.
 */
export interface WorkPart {
  from: number | null
  end: boolean
}

/** One thing that happened, without its number. `at` is a moment, or 0 where the record does not say. */
export type WorkItem = { at: number } & (
  | { kind: 'sent'; text: string; images: string[] }
  /** Words from the agent. `message` names the message they are part of, where the record does. */
  | { kind: 'reply' | 'thought'; message: string | null; text: string; part: WorkPart | null }
  | { kind: 'call'; call: string; tool: string; input: unknown }
  /** `ok` is null where the record does not say whether it worked: never read as yes. */
  | { kind: 'result'; call: string; ok: boolean | null; text: string }
  /** What a running call has said so far. */
  | { kind: 'progress'; call: string | null; text: string; done: number | null; of: number | null }
  /**
   * A helper it started. `thread` is what its own work is asked for by, null
   * where there is none to read; `call` is the call that started it.
   */
  | {
      kind: 'helper'
      thread: string | null
      call: string | null
      name: string | null
      about: string | null
      state: 'working' | 'done' | 'failed' | 'stopped'
      text: string | null
    }
  /** Its list of what there is to do: all of it (`whole`), or only what changed, by id. */
  | { kind: 'todo'; whole: boolean; items: TodoItem[] }
  /** Asked of a person: questions, or a plan to agree to. `call` is what the answer names. */
  | { kind: 'question'; call: string; asks: WorkAsked[]; plan: string | null }
  | {
      kind: 'answered'
      call: string
      ok: boolean | null
      answers: { ask: string; answer: string }[]
      text: string
    }
  | { kind: 'turn'; state: 'started' | 'done' | 'failed' | 'stopped'; text: string | null }
  /** Something about the conversation rather than in it. */
  | { kind: 'note'; about: 'trouble' | 'shortened' | 'unread'; text: string }
)

export interface TodoItem {
  id: string
  /** Null on a change that did not touch the words. */
  text: string | null
  /** Null on a change that did not touch the state. */
  state: 'waiting' | 'doing' | 'done' | 'dropped' | null
}

export interface WorkAsked {
  ask: string
  short: string | null
  /** Whether more than one answer may be chosen. */
  many: boolean
  options: { label: string; about: string | null }[]
}

/** One thing that happened, with its number in its record: higher is later. */
export type WorkEvent = WorkItem & { n: number }

export interface WorkAsk {
  /** A helper's own work (`WorkThread.id`); absent or null is the agent's. */
  thread?: string | null
  /** The record the number below came from: a number means nothing in another. */
  record?: string | null
  /** Events before this number, newest of them first to be kept. Absent with `after`: the newest. */
  before?: number | null
  /** Events after this number, oldest first; -1 is from the beginning. */
  after?: number | null
  /** How many events are wanted. A page may hold a few more, and may hold fewer (`earlier`, `more`). */
  limit: number
}

export interface WorkPage {
  /** Which record this is, as the numbers in it are good for; '' where there is none yet. */
  record: string
  /**
   * The number asked about is not one of this record's — another conversation,
   * one that was written again — so there is nothing to carry on from: the page
   * holds no events, and `next` is the newest number there is.
   */
  reset: boolean
  /** Oldest first. */
  events: WorkEvent[]
  /** What to pass as `before` for the events before these; null at the beginning. */
  earlier: number | null
  /**
   * What to pass as `after` to carry on from here: past every event here, and
   * past whatever was read on the way that was no event.
   */
  next: number
  /** Whether there is more to read after `next` right now. */
  more: boolean
}

/**
 * What a search through one agent's words and work asks (`WorkerAdapter.findWork`): events with
 * every word in what was said or done, newest first.
 */
export interface WorkFind {
  /** Every one of these, any case, is in an event that is found. */
  words: readonly string[]
  /** How many events at most. */
  limit: number
  /** Only events before this number; absent or null is from the newest. */
  before?: number | null
}

/**
 * The kinds a search through what an agent said and did looks in: what it was told, what it
 * said and thought, what it reached for, and what it asked and was answered. **Never `result`**:
 * what a command printed is long, and it is where secrets turn up.
 */
export const FOUND_KINDS: ReadonlySet<WorkEvent['kind']> = new Set([
  'sent',
  'reply',
  'thought',
  'call',
  'question',
  'answered',
])

/** The words of one event a search looks through, or null for a kind it never looks in. */
export function foundText(event: WorkItem): string | null {
  if (!FOUND_KINDS.has(event.kind)) return null
  switch (event.kind) {
    case 'sent':
    case 'reply':
    case 'thought':
      return event.text
    case 'call':
      return [event.tool, ...shortStrings(event.input)].join(' ')
    case 'question':
      return [
        event.plan ?? '',
        ...event.asks.flatMap((ask) => [ask.ask, ...ask.options.map((one) => one.label)]),
      ].join('\n')
    case 'answered':
      return [...event.answers.flatMap((one) => [one.ask, one.answer]), event.text].join('\n')
    default:
      return null
  }
}

/**
 * How long a value of a call's input may be and still be searched: a command, a path, a pattern,
 * a question. A file's whole contents (`write`) or an edit's text is what the agent wrote into its
 * work, which is the work's to find, and too long to say in a line.
 */
const SHORT = 400

/** The short strings in a call's input, at its top level: what the call was. */
function shortStrings(input: unknown): string[] {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return []
  return Object.values(input).filter(
    (value): value is string => typeof value === 'string' && value.length <= SHORT,
  )
}

/** Whether an event has every word, any case, in what a search looks through. */
export function foundBy(event: WorkItem, words: readonly string[]): boolean {
  const text = foundText(event)?.toLowerCase()
  if (!text) return false
  return words.every((word) => text.includes(word.toLowerCase()))
}

export const NO_WORK: WorkPage = {
  record: '',
  reset: false,
  events: [],
  earlier: null,
  next: -1,
  more: false,
}

/** A helper whose own work can be read. */
export interface WorkThread {
  id: string
  /** The call that started it, where that is recorded. */
  call: string | null
  name: string | null
  about: string | null
  /** Null where the record does not say. */
  done: boolean | null
  /** When it last wrote anything. */
  at: number
}

/** How many helpers are listed at most, newest first. */
export const THREADS_LISTED = 200

/** A helper's id as it may be asked for: never anything that could be a path. */
export function isThread(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id)
}
