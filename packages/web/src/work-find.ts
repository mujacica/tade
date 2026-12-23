import { PROTOCOL_VERSION } from './protocol.ts'
import {
  type WebWork,
  type WorkCleaning,
  type WorkIn,
  type WorkOut,
  type WorkText,
  type WorkWanted,
  type WorkWhy,
  workOut,
  workText,
  workWanted,
} from './work.ts'

// Finding something in one agent's whole work.
//
// `GET /api/agent/:project/:task/work/find?q=…` answers with what was found,
// newest first, and the number to carry on before. One ask is one bounded piece
// of the record, so a page that stops asking has stopped the search.
//
// **What is sent out is what is searched.** An event is cleaned first and
// matched after: a search never tells anybody part of a key cleaning takes out.
//
// Pure: no `node:` import, no clock, nothing awaited.

/** How long the words looked for may be. */
const FIND_WORDS = 200
/** How many are found before an ask is over. */
export const WORK_FOUND = 20
/** About how much of what was said a result shows. */
const PASSAGE = 160

/** What is looked for, and from where. */
export interface WorkFindWanted extends Pick<WorkWanted, 'thread' | 'record' | 'before'> {
  /** Every one of these is in an event that is found. Lower case. */
  words: readonly string[]
}

/** One event that was found, by the passage that has the words. */
export interface WorkFound {
  n: number
  at: string | null
  kind: WorkOut['kind']
  /** Its tool, where it is a call. */
  tool: string | null
  said: string
}

export interface WorkFoundOut {
  v: number
  record: string
  /** The record is another one than the number was of: nothing was looked at. */
  reset: boolean
  found: WorkFound[]
  /** Where to carry on: before this number. Null once all of it was looked at. */
  next: number | null
  /** When the oldest that was looked at was, where it says. */
  to: string | null
  why: WorkWhy | null
}

/** Reading one agent's work, and finding something in it. */
export interface WebWorkFinding extends WebWork {
  /** A `WorkFoundOut`. */
  find(task: string, wanted: WorkFindWanted, signal: AbortSignal): Promise<string>
}

export const noFound = (why: WorkWhy | null): WorkFoundOut => ({
  v: PROTOCOL_VERSION,
  record: '',
  reset: false,
  found: [],
  next: null,
  to: null,
  why,
})

/** What a query looks for, or null for one that is not one. */
export function workFindWanted(query: URLSearchParams): WorkFindWanted | null {
  const wanted = workWanted(query)
  const said = query.get('q') ?? ''
  if (wanted === null || wanted.after !== null || said.length > FIND_WORDS) return null
  const words = [...new Set(said.toLowerCase().split(/\s+/))].filter((one) => one !== '')
  if (words.length === 0) return null
  const { thread, record, before } = wanted
  return { thread, record, before, words }
}

/** The event as it is found by these words, or null where it does not have them all. */
export function workFound(
  one: WorkIn,
  words: readonly string[],
  cleaning: WorkCleaning,
): WorkFound | null {
  const out = workOut(one, cleaning)
  // What was shortened to be sent is searched whole.
  const texts = textsOf(out, (text) =>
    text.more === 0 ? text.words : (workText(one, text.text, cleaning) ?? text.words),
  )
  const all = texts.join('\n').toLowerCase()
  if (!words.every((word) => all.includes(word))) return null
  const first = words[0] ?? ''
  // The text that has the first word in it: what is shown has what was looked for.
  const said = texts.find((text) => text.toLowerCase().includes(first)) ?? ''
  const tool = out.kind === 'call' ? out.tool : null
  return { n: out.n, at: out.at, kind: out.kind, tool, said: passage(said, first) }
}

/**
 * The kinds of event that are something said (`@tade/journal-index-core`'s `SAID_KINDS`): what an
 * index of what was said holds, and never a call or what it printed.
 */
const SAID: ReadonlySet<WorkIn['kind']> = new Set([
  'sent',
  'reply',
  'thought',
  'question',
  'answered',
])

/**
 * Everything an event says, cleaned as it is sent out and whole where it was shortened to be sent:
 * what an index of what was said holds of it. Null for a kind that is not something said.
 */
export function workSaid(one: WorkIn, cleaning: WorkCleaning): string | null {
  if (!SAID.has(one.kind)) return null
  const out = workOut(one, cleaning)
  return textsOf(out, (text) =>
    text.more === 0 ? text.words : (workText(one, text.text, cleaning) ?? text.words),
  ).join('\n')
}

/** Every word an event shows, in the order it shows them. */
function textsOf(one: WorkOut, whole: (text: WorkText) => string): string[] {
  const of = (...texts: (WorkText | string | null)[]) =>
    texts.flatMap((text) => {
      const words = text === null ? '' : typeof text === 'string' ? text : whole(text)
      return words === '' ? [] : [words]
    })
  switch (one.kind) {
    case 'sent':
      return of(one.text, ...one.images)
    case 'call':
      return of(one.tool, one.brief, one.input)
    case 'helper':
      return of(one.name, one.about, one.text)
    case 'todo':
      return of(...one.items.map((item) => item.text))
    case 'question':
      return of(
        one.plan,
        ...one.asks.flatMap((ask) => [
          ask.ask,
          ask.short,
          ...ask.options.flatMap((option) => [option.label, option.about]),
        ]),
      )
    case 'answered':
      return of(...one.answers.flatMap((answer) => [answer.ask, answer.answer]), one.text)
    default:
      return of(one.text)
  }
}

/** Whole words around the place one was said, on one line. */
function passage(said: string, word: string): string {
  // Only what is near it: a text may be megabytes of one line.
  const found = Math.max(0, said.toLowerCase().indexOf(word))
  const near = said.slice(Math.max(0, found - PASSAGE * 2), found + PASSAGE * 4)
  const line = near.replace(/\s+/g, ' ').trim()
  if (line.length <= PASSAGE) return line
  const at = Math.max(0, line.toLowerCase().indexOf(word))
  const start = at < PASSAGE / 2 ? 0 : line.indexOf(' ', Math.floor(at - PASSAGE / 2)) + 1
  const from = Math.min(start, at)
  const end = line.lastIndexOf(' ', from + PASSAGE)
  return line.slice(from, Math.max(end, Math.min(at + word.length, from + 2 * PASSAGE)))
}
