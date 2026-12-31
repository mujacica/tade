import { clippedPreview, failurePreview, resultLine } from '@tade/core/pure'
import { callKey } from './answered.ts'
import { commandOut, type Places } from './command.ts'
import { pathRootsVersion } from './fields.ts'
import type { Call, Said, TurnRow } from './protocol.ts'
import { cleanText } from './screen.ts'

// A conversation's words, as a paired device reads them: the orchestrator's tool calls (`chatRows`) and an agent's turns out of
// its harness's record (`agentOf`).
//
// **Nobody's words, cleaned at this boundary.** What a model said and what a
// tool was handed or answered can be anything — a command with a key in it, a
// file's contents, a page an agent fetched with a `<script>` in it — so every
// string here goes through the screen's own rule (`cleanText`), nothing of it
// is cut, and the page builds no markup out of any of it.
//
// Pure: no `node:` import, no clock, nothing awaited.

/**
 * How many of an agent's turns one read of its record asks for: at least
 * this many, back to the start of an exchange (`historyIn`). Every turn read
 * crosses, each whole.
 */
export const TURNS = { turns: 40 } as const

/**
 * Words cleaned and **never cut**: what was said, every word of it, with the
 * count of what cleaning took out.
 */
export function cleanWhole(
  text: string,
  known: readonly string[],
): { said: Said | null; taken: number } {
  if (text === '') return { said: null, taken: 0 }
  const clean = cleanText(text, known)
  return { said: clean.text === '' ? null : { words: clean.text, more: false }, taken: clean.taken }
}

/**
 * The arguments that tell you which call it was, on one line: up to three
 * values — `"git status" · checks 2`. The window's own reading of a call
 * (`toolDetail`), so a row on a phone names the same arguments the window does,
 * except that **none is cut**: the window's strip has a terminal's width, and a
 * page wraps the line and folds a long one behind a mark (`conversation.js`).
 */
export function briefOf(input: unknown): string {
  if (typeof input === 'string') return oneLine(input)
  if (!isRecord(input)) return ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(input)) {
    if (parts.length >= 3) break
    if (typeof value === 'string' && value.trim() !== '') {
      const flat = oneLine(value)
      parts.push(/\s/.test(flat) || key === 'command' ? `"${flat}"` : flat)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key} ${value}`)
    }
  }
  return parts.join(' · ')
}

/** No place known: every absolute path in a brief is its last name behind `…/`. */
export const NOWHERE: Places = { work: null, tade: null, home: null }

/**
 * The line that names a call, as a device reads it: `briefOf` over arguments
 * let out **by an approval's own rule** (`commandOut`) — credentials out, and
 * paths shortened rather than taken out, so a call that read a file says which
 * (`~/.tade/projects/tade/NAMES.md`) where the screen's rule would leave `…`.
 * Nothing else is taken out of it, and none of it is cut.
 */
export function briefOut(input: unknown, places: Places, known: readonly string[]): string {
  const out = (value: string) => commandOut(value, places, known)
  if (typeof input === 'string') return briefOf(out(input))
  if (!isRecord(input)) return ''
  const shown: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    shown[key] = typeof value === 'string' ? out(value) : value
  }
  return briefOf(shown)
}

/** What `tade/1`'s tool line says of a call (`@tade/protocol`'s `TOOL_TYPE`). */
export interface ToolLine {
  tool: string
  named?: string
  brief: string | null
  outcome: 'ok' | 'failed' | 'unknown'
  /** What it answered, in the one line the away page draws under it (`previewOf`); null for none. */
  preview: string | null
  /**
   * What its whole answer is read by (`callKey`, `tade/1`'s `answer` read): the call's own id in
   * its record, or that id spelt. Absent where no record holds its answer by an id.
   */
  call?: string
  /** How long it ran, in ms, where the machine saw it answer (#109); absent where it did not. */
  took?: number
}

/**
 * A settled call of the orchestrator's, as `tade/1`'s tool line says it: its
 * name and what whoever lent it calls it, cleaned by the screen's rule; the
 * arguments that say which call it was (`briefOut`: credentials out, paths
 * shortened) cut to `most` code points, ending `…`; how it went; and what it
 * answered **only as the one line the away page draws under it** (`previewOf`:
 * cleaned, one line, a failure's sentence cut to `PREVIEW_MAX` like the rest),
 * never the answer itself. Each argument is read only as far as `LINE_MOST`, to
 * the word before, so a call handed a file costs a row's cleaning and a key is
 * never cut in half before it is looked for. Null while it runs.
 */
export function toolLineOf(
  call: {
    tool: string
    named?: string
    input?: unknown
    state: string
    result?: string
    id?: string
    yours?: boolean
    /** When it was called and when it answered, in ms, where both were seen (`Entry.at`, `done`). */
    at?: number
    done?: number
  },
  known: readonly string[],
  places: Places,
  most: number,
): ToolLine | null {
  if (call.state === 'running') return null
  const word = (text: string) => oneLine(cleanText(text.slice(0, LINE_MOST), known).text)
  const tool = word(call.tool).slice(0, 120)
  if (tool === '') return null
  const named = call.named === undefined ? '' : word(call.named).slice(0, 120)
  const read = (value: unknown) =>
    typeof value === 'string' && value.length > LINE_MOST
      ? value.slice(0, LINE_MOST).replace(/\S*$/, '…')
      : value
  const input = isRecord(call.input)
    ? Object.fromEntries(Object.entries(call.input).map(([key, value]) => [key, read(value)]))
    : read(call.input)
  const whole = briefOut(input, places, known)
  const points = [...whole]
  const brief = points.length > most ? `${points.slice(0, most - 1).join('')}…` : whole
  const outcome = call.state === 'ok' ? 'ok' : call.state === 'failed' ? 'failed' : 'unknown'
  const said = previewOf(call.tool, outcome, call.result ?? null, known)
  // One you ran yourself is in no record: its answer is the window's alone, never read by a key.
  const key = call.yours === true ? null : callKey(call.id ?? null)
  return {
    tool,
    ...(named === '' ? {} : { named }),
    brief: brief === '' ? null : brief,
    outcome,
    preview: said === null ? null : clippedPreview(said),
    ...(key === null ? {} : { call: key }),
    ...(call.at !== undefined && call.done !== undefined && call.done >= call.at
      ? { took: Math.round(call.done - call.at) }
      : {}),
  }
}

/**
 * Everything a call was handed, a line per argument: `command: git status`.
 *
 * A string as itself, so a file's contents or a prompt reads as it was
 * written; anything else as JSON. Never `JSON.stringify` of the whole call,
 * which makes a multi-line argument one line of `\n`.
 */
export function inputText(input: unknown): string {
  if (input === null || input === undefined) return ''
  if (typeof input === 'string') return input
  if (!isRecord(input)) return jsonOf(input)
  return Object.entries(input)
    .map(([key, value]) => {
      const said = typeof value === 'string' ? value : jsonOf(value)
      return said.includes('\n') ? `${key}:\n${said}` : `${key}: ${said}`
    })
    .join('\n')
}

/**
 * One call, cleaned, and how many things were taken out of it: everything it
 * was handed, whole, and whether it answered — words, nothing, or none kept —
 * with the key its whole answer is asked for by (`callKey`, `answered.ts`).
 *
 * **Never what it answered, where it has a key.** That is read whole when
 * somebody opens the call, so a conversation of a hundred test runs is not cut
 * to fit a row, nor held for a row nobody opens. A call with no key — no id,
 * or an answer only the window holds — carries its answer whole instead,
 * cleaned by the same rule, because opening it has nowhere else to read it.
 */
export function callOf(
  input: unknown,
  result: string | null,
  known: readonly string[],
  places: Places = NOWHERE,
  call: string | null = null,
): { call: Call; taken: number } {
  const brief = briefOut(input, places, known)
  const asked = cleanWhole(inputText(input), known)
  const id = callKey(call)
  const answer = id === null && result !== null ? cleanWhole(result, known) : null
  return {
    call: {
      brief: brief === '' ? null : brief,
      input: asked.said,
      answered: answeredOf(result),
      id,
      answer: answer?.said ?? null,
    },
    taken: asked.taken + (answer?.taken ?? 0),
  }
}

function answeredOf(result: string | null): Call['answered'] {
  return result === null ? 'none' : result === '' ? 'nothing' : 'words'
}

/** The most of a line read before it is cleaned: past what any line under a call shows. */
const LINE_MOST = 2_000

/**
 * What a call of the conversation with Tade answered, in the one line the
 * window's strip draws under it (`CallSchema.preview`): the sentence a failure
 * says, or the answer's own summary (`resultPreview`) — read whole, then
 * cleaned by the screen's rule, then cut to the window's length, so a cut never
 * leaves half of something cleaning would have taken out. Null while it runs
 * and where it answered nothing.
 */
export function previewOf(
  tool: string,
  outcome: string,
  result: string | null,
  known: readonly string[],
): string | null {
  if (result === null || result.trim() === '' || outcome === 'running') return null
  const failed = outcome === 'failed'
  const line = failed ? failurePreview(result) : resultLine(result, tool)
  // Only as much as a line can show is cleaned here, on the window's thread, and
  // never the word the cut lands in: half a key is a key cleaning cannot see.
  const read = line.length > LINE_MOST ? line.slice(0, LINE_MOST).replace(/\S*$/, '…') : line
  const said = oneLine(cleanText(read, known).text)
  if (said === '') return null
  return failed ? said : clippedPreview(said)
}

/** Each line's preview, and what it was made from: made again only when one of those moves. */
const previews = new Map<
  string,
  {
    result: string | null
    outcome: string
    known: readonly string[]
    rootsVersion: number
    said: string | null
  }
>()

/** `previewOf` for one line of the conversation, kept as `callFor` keeps its call. */
export function previewFor(
  id: string,
  tool: string,
  outcome: string,
  result: string | null,
  known: readonly string[],
): string | null {
  const was = previews.get(id)
  if (
    was !== undefined &&
    was.result === result &&
    was.outcome === outcome &&
    was.rootsVersion === pathRootsVersion() &&
    sameKeys(was.known, known)
  ) {
    previews.delete(id)
    previews.set(id, was)
    return was.said
  }
  const said = previewOf(tool, outcome, result, known)
  previews.delete(id)
  previews.set(id, { result, outcome, known, rootsVersion: pathRootsVersion(), said })
  if (previews.size > KEPT_CALLS) {
    const oldest = previews.keys().next().value
    if (oldest !== undefined) previews.delete(oldest)
  }
  return said
}

/** How long an answer is, in characters, before it is cleaned off this thread: about 4ms here. */
export const OFF_THREAD_FROM = 64 * 1024

/**
 * One line's call: what it is cleaned from, and the call that made, or null
 * while it is being cleaned on a thread of its own (`callsAway`).
 *
 * **Held by whoever is cleaning it**, so what comes back is written into this
 * one: where the keys changed meanwhile the line has another by then, and a
 * call made without the new key is written where nothing reads it.
 */
export interface CallWaiting {
  input: unknown
  result: string | null
  /** The call's own id in its record, which its answer is asked for by. */
  call: string | null
  known: readonly string[]
  places: Places
  /** The machine-root read this cleaning belongs to. */
  rootsVersion: number
  made: Call | null
}

/** How many cleaned calls are kept: more than a conversation's lines (`TRANSCRIPT_MAX`). */
const KEPT_CALLS = 512

const kept = new Map<string, CallWaiting>()

/**
 * `callOf` for one line of the conversation, cleaned once rather than once a
 * beat for every device.
 *
 * The projection is built for each device on every beat, and the lines it
 * carries are the same lines: a call cleaned again each time is the window's
 * thread doing the same regular expressions over the same two kilobytes a
 * hundred times a minute. Kept by line, and used only where what it was made
 * from is **the same** — the same arguments, the same answer, the same keys —
 * so a call that answered since, or a key added in Settings, is cleaned again.
 * What it answered is not part of a call whose answer is asked for by its id
 * (`callOf`), so that one stays, and only says that it answered.
 *
 * **A large one is not cleaned here where there is a thread to send it to**:
 * it is handed to `later`, once, and null — a row without its call — until it
 * is made (`callMade`).
 */
export function callFor(
  id: string,
  input: unknown,
  result: string | null,
  known: readonly string[],
  places: Places = NOWHERE,
  call: string | null = null,
  later?: (one: CallWaiting) => void,
): Call | null {
  const was = kept.get(id)
  if (
    was !== undefined &&
    was.input === input &&
    (was.result === result || callKey(call) !== null) &&
    was.call === call &&
    was.rootsVersion === pathRootsVersion() &&
    sameKeys(was.known, known) &&
    samePlaces(was.places, places)
  ) {
    if (was.result !== result) {
      was.result = result
      if (was.made !== null) was.made = { ...was.made, answered: answeredOf(result) }
    }
    if (was.made !== null || later !== undefined) {
      // The lines on screen are asked for every beat, so never the ones let go.
      kept.delete(id)
      kept.set(id, was)
      return was.made
    }
  }
  const one: CallWaiting = {
    input,
    result,
    call,
    known,
    places,
    rootsVersion: pathRootsVersion(),
    made: null,
  }
  kept.delete(id)
  kept.set(id, one)
  if (kept.size > KEPT_CALLS) {
    const oldest = kept.keys().next().value
    if (oldest !== undefined) kept.delete(oldest)
  }
  if (later !== undefined && callSize(one) >= OFF_THREAD_FROM) later(one)
  else one.made = callOf(input, result, known, places, call).call
  return one.made
}

/**
 * How much of a call there is to clean, in characters: everything it was
 * handed, and its answer where that goes with the row.
 */
export function callSize(one: CallWaiting): number {
  const carried = callKey(one.call) === null ? (one.result?.length ?? 0) : 0
  return inputText(one.input).length + carried
}

/** A call made elsewhere, kept as if made here, and as answered as it is by now. */
export function callMade(one: CallWaiting, made: Call): void {
  const answered = callKey(one.call) === null ? made.answered : answeredOf(one.result)
  one.made = { ...made, answered }
}

/**
 * One turn of an agent's conversation as its harness recorded it, in the
 * shape the window hands over (`HistoryItem`'s, read structurally).
 */
export type TurnIn =
  | { kind: 'sent' | 'reply'; text: string; at: number }
  | {
      kind: 'tool'
      /** The call's own id in the record. */
      id: string
      tool: string
      input: unknown
      ok: boolean | null
      /**
       * The start of what it answered (`headOf`), which only says whether it
       * did — `''` where it answered nothing, null where no answer was
       * recorded. What a person reads is the whole, asked for by `id`.
       */
      result: string | null
      /**
       * Present where `result` is the start of the answer and not the whole
       * (`HistoryItem.cut`): asked for by `id`, the whole is read then.
       */
      cut?: true
      at: number
    }

/**
 * An agent's turns as they cross: every one of a page of its record, each
 * cleaned and none cut, with
 * an id that does not move as the conversation grows — a call's own id, and
 * otherwise the moment it was written and how many before it in the same
 * millisecond — because the page keys its rows by it, and an id that moved
 * would redraw every turn every time one was added.
 */
export function turnsOf(
  turns: readonly TurnIn[],
  known: readonly string[],
  places: Places = NOWHERE,
): { turns: TurnRow[]; taken: number } {
  const same = new Map<number, number>()
  let taken = 0
  const rows = turns.map((one): TurnRow => {
    const n = same.get(one.at) ?? 0
    same.set(one.at, n + 1)
    // Never the record's own text as a key the page writes into an attribute
    // unexamined: a call's id is a harness's, so it goes through the same rule.
    const id =
      one.kind === 'tool' && /^[\w.:-]{1,80}$/.test(one.id)
        ? `c:${one.id}`
        : `${one.kind}:${one.at}#${n}`
    const made = turnFor(one, known, places)
    taken += made.taken
    return { id, ...made.row }
  })
  return { turns: rows, taken }
}

/** One turn cleaned, all but the id its place among the others gives it. */
export interface TurnMade {
  row: Omit<TurnRow, 'id'>
  taken: number
}

/**
 * One turn, cleaned and never cut: what `turnsOf` makes of it. Its own
 * function because a long one is made on a thread of its own (`turnsAway`).
 */
export function turnOf(one: TurnIn, known: readonly string[], places: Places): TurnMade {
  const at = one.at > 0 ? new Date(one.at).toISOString() : null
  if (one.kind !== 'tool') {
    const words = cleanWhole(one.text, known)
    const row = { at, kind: one.kind, text: words.said, tool: null, outcome: null, call: null }
    return { row, taken: words.taken }
  }
  // A call with nothing to ask by carries what the page of its record held,
  // and where that was only the start, says so the way the window does.
  const carried =
    one.cut === true && one.result !== null && callKey(one.id) === null
      ? `${one.result}\n…`
      : one.result
  const made = callOf(one.input, carried, known, places, one.id)
  return {
    row: {
      at,
      kind: 'tool',
      text: null,
      tool: oneLine(cleanText(one.tool, known).text) || 'a tool',
      outcome:
        one.result === null ? 'none' : one.ok === null ? 'unknown' : one.ok ? 'ok' : 'failed',
      call: made.call,
    },
    taken: made.taken,
  }
}

/**
 * How much of a turn there is to clean, in characters: what was said, or
 * everything a call was handed and what it carries of its answer.
 */
export function turnSize(one: TurnIn): number {
  if (one.kind !== 'tool') return one.text.length
  return one.tool.length + inputText(one.input).length + (one.result?.length ?? 0)
}

/**
 * Each turn as it was made, and what it was made with, for as long as the
 * window holds the turn itself.
 *
 * **Every turn crosses whole, and the window answers on the thread that draws
 * it**, so a call handed a two-megabyte file was a quarter of a second of
 * frozen window on every ask once the conversation had moved. Kept by the turn
 * the window holds, and used only where the keys and places are **the same**,
 * so a key added in Settings is cleaned again; a long turn is put here off this
 * thread before it is held (`turnsAway`), and so is never made here at all.
 */
const madeOf = new WeakMap<
  TurnIn,
  { known: readonly string[]; places: Places; rootsVersion: number; made: TurnMade }
>()

function turnFor(one: TurnIn, known: readonly string[], places: Places): TurnMade {
  const was = madeOf.get(one)
  if (
    was !== undefined &&
    was.rootsVersion === pathRootsVersion() &&
    sameKeys(was.known, known) &&
    samePlaces(was.places, places)
  ) {
    return was.made
  }
  const made = turnOf(one, known, places)
  madeOf.set(one, { known, places, rootsVersion: pathRootsVersion(), made })
  return made
}

/** Turns made elsewhere — on a thread of their own — kept as if made here. */
export function madeAhead(
  turns: readonly TurnIn[],
  made: readonly TurnMade[],
  known: readonly string[],
  places: Places,
  rootsVersion = pathRootsVersion(),
): void {
  turns.forEach((one, at) => {
    const it = made[at]
    if (it !== undefined) madeOf.set(one, { known, places, rootsVersion, made: it })
  })
}

/** The same keys, compared by value: the window works them out again every beat. */
function samePlaces(a: Places, b: Places): boolean {
  return a.work === b.work && a.tade === b.tade && a.home === b.home
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a === b || (a.length === b.length && a.every((one, at) => one === b[at]))
}

/** A value on the line: its white space one space each, every word of it kept. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function jsonOf(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? ''
  } catch (err) {
    // A value JSON cannot say — a cycle, a bigint — is said to whoever opens
    // the call, with why, rather than drawn as an argument that was empty.
    return `(not shown: ${err instanceof Error ? err.message : String(err)})`
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
