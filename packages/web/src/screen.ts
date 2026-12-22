import { isText } from '@tade/core'
import {
  ELIDED,
  homeShortened,
  type MachineRoots,
  pathIn,
  pathRoots,
  shownUnder,
} from './fields.ts'

// One agent's screen, as it may leave the machine.
//
// **A fourth kind of value, and the least trustworthy one here.** Metadata is
// Tade's own words, authored text is the owner's and outside text is a
// stranger's — and all three are *somebody's sentences*. A lane's screen is
// none of those: it is whatever an agent printed, and an agent prints the file
// it just read, the command it just ran with its arguments, and on a bad day
// the environment it was started with. `fields.ts` calls a lane's bytes the
// field "that can carry anything an agent printed by accident", and that
// sentence stands; what is here is the bounded, scrubbed copy a paired device
// may read while somebody is looking.
//
// What is taken out, and the claim is exactly this and nothing stronger:
//
// 1. **Every machine path**, by `withoutPaths`' own rule (`pathIn`), so the
//    away view's claim — *it adds no path of its own* — stays true of the one
//    string on the page that is mostly paths.
// 2. **Every key Tade knows of** — what the window hands over as `known`: the
//    keys in the config, the variables they are read from, and every variable
//    of the window's own environment named like a credential, which is the
//    environment every agent inherits. Exact values, so this half is a
//    guarantee rather than a guess, and it is the half that matters most:
//    an agent that runs `env` prints exactly these.
// 3. **Anything shaped like a credential** (`CREDENTIALS`): an issuer's own
//    prefix, a JWT, a value after a name that says what it is, a password in a
//    URL, a private key's whole block. A net and not a promise, which is why
//    it is said out loud where it matters.
//
// What is **not** taken out is everything else an agent printed, and nothing
// here pretends otherwise.
//
// **A terminal wraps, and a scrubber that reads row by row is beaten by it.**
// A 100-character key printed on an 80-column screen is two rows, and neither
// row contains the key. So rows that fill the screen's width are joined to the
// row under them before anything is looked for (`segmentsOf`), the marks are
// made over the joined text, and the rows are cut apart again afterwards — a
// key, a credential or a path split by the wrap is taken out on both rows.
//
// **Bounded twice.** The last `lines` rows and never the scrollback above them
// (the window asks the driver for no more than this, and this cuts again), and
// each row cut at `width` code points. What was left out is counted, so a page
// says *there was more* rather than drawing a screen that looks whole.
//
// Pure: no `node:` import, no clock, nothing awaited.

/** How much of a lane's screen one answer carries. */
export interface ScreenBudget {
  /** The newest rows, and no more: a screen, never its scrollback. */
  lines: number
  /** Code points of one row. A terminal is rarely wider; a minified file is. */
  width: number
}

/**
 * Forty rows of two hundred and forty: a laptop terminal's height and twice
 * its width, so a page shows what somebody at the machine would see and a
 * minified bundle somebody `cat`ted cannot put a megabyte on the wire.
 */
export const SCREEN: ScreenBudget = { lines: 40, width: 240 }

/**
 * The shortest key worth looking for, in characters.
 *
 * Below this a value is a word: a variable called `GITHUB_TOKEN` holding `yes`
 * would take every `yes` off the screen and tell the reader nothing.
 */
export const KNOWN_FLOOR = 8

/** One screen, as it may be read from away. */
export interface Cleaned {
  lines: string[]
  /** Rows that were on the screen above these and are not here. */
  above: number
  /** Rows here that were cut at the budget's width. */
  cut: number
  /** How many things were taken out. A count, never what or where. */
  taken: number
}

/**
 * One row with every character that is not text taken out, by core's one rule
 * (`isText`, `printable.ts`): controls, and the marks that reorder or hide what
 * is drawn around them. A tab is a space here: the driver has already rendered
 * the screen, so a tab that is left is a byte in a row and not a column.
 */
function textOnly(row: string): string {
  let out = ''
  for (const one of row) if (isText(one.codePointAt(0) ?? 0)) out += one
  return out
}

/**
 * Shapes a credential has, and which part of a match is the secret.
 *
 * Where `group` is set only that group goes, so `ANTHROPIC_API_KEY=…` keeps
 * the name — which is what a person reading the screen needs to know what the
 * agent was doing — and loses the value. Each issuer's prefix is the shape its
 * own documentation gives; the last three are about the *place* a value is in
 * rather than what it looks like, because a key somebody minted for an
 * internal service has no prefix anybody here could list.
 *
 * **Each takes a run of characters once.** A tool's whole answer is looked
 * through, often as one line, and a shape that starts again from every place in
 * a run and walks to the run's end each time costs the square of the text: 8,000
 * characters of `token.` took nine seconds. Every start in one run ends at the
 * same place, so the first is as good as all of them, and where what comes after
 * the run is not there the whole run is passed over: a match with no group in
 * it, and nothing marked (`markShapes`).
 */
const CREDENTIALS: readonly { shape: RegExp; group?: number }[] = [
  { shape: /\bsk-[A-Za-z0-9_-]{16,}/g },
  { shape: /\bgh[pousr]_[A-Za-z0-9]{16,}/g },
  { shape: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { shape: /\bglpat-[A-Za-z0-9_-]{16,}/g },
  { shape: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { shape: /\bsntry[su]_[A-Za-z0-9_=+/-]{8,}/g },
  { shape: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { shape: /\bAIza[0-9A-Za-z_-]{35}/g },
  // A JWT: three base64url parts, the first of which is always `ey`.
  {
    shape: /(\bey[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{8,})|\bey[A-Za-z0-9_-]{8,}/dg,
    group: 1,
  },
  // A short prefix and a long random tail, which is what nearly every issuer's
  // key looks like — `telemetry/shape.ts` takes the same shape off a report.
  { shape: /\b[A-Za-z][A-Za-z0-9]{1,11}_[A-Za-z0-9]{24,}\b/g },
  // A value after a name that says what it is: `X_API_KEY=…`, `"token": "…"`,
  // `password: …`. Eight characters or more, so `tokens: 1234` in a usage line
  // is left alone. From the word itself: whatever the name starts with is kept.
  {
    shape:
      /(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization|auth[_-]?key)[\w.-]*(?:["']?\s*[:=]\s*["']?([^\s"',;]{8,}))?/dgi,
    group: 1,
  },
  { shape: /\b(?:bearer|basic)\s+([A-Za-z0-9._~+/=-]{8,})/dgi, group: 1 },
  // A password in a URL: `https://user:secret@host`. From its `://`, with a
  // scheme before it: looked for from the scheme, every word was tried as one.
  {
    shape: /:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+:[^\s/@]+)@/dgi,
    group: 1,
  },
]

/** A private key's block: every row from its first line to its last goes. */
const KEY_BEGINS = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/
const KEY_ENDS = /-----END [A-Z0-9 ]*PRIVATE KEY-----/

/**
 * One screen, cleaned and bounded.
 *
 * `known` is every value the window knows to be a key. It is handed in rather
 * than looked up, because this file reads nothing — and because the window is
 * the one process that holds the config and the environment agents inherit.
 */
export function cleanScreen(
  text: string,
  known: readonly string[],
  budget: ScreenBudget = SCREEN,
  roots: MachineRoots = pathRoots(),
): Cleaned {
  const all = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((row) => textOnly(row.replace(/\t/g, ' ')).trimEnd())
  while (all.length > 0 && all[all.length - 1] === '') all.pop()
  const most = Math.max(1, budget.lines)
  // **One row more than is kept**, so a key the terminal wrapped from the row
  // above the cut into the first row kept is still joined up and found.
  const from = Math.max(0, all.length - most - 1)
  const rows = all.slice(from)
  let taken = 0
  const marks = markDrawn(rows, known)
  const starts = startsOf(rows)
  const blocked = keyBlocks(rows)
  for (const at of blocked) rows[at] = ELIDED
  taken += countRuns(blocked)
  for (const segment of segmentsOf(rows, blocked)) {
    const flat = segment.map((at) => rows[at] ?? '').join('')
    const mask = new Uint8Array(flat.length)
    let to = 0
    for (const at of segment) {
      const from = starts[at] ?? 0
      const size = (rows[at] ?? '').length
      mask.set(marks.subarray(from, from + size), to)
      to += size
    }
    markPaths(flat, mask, roots)
    taken += runs(mask)
    let offset = 0
    for (const at of segment) {
      const row = rows[at] ?? ''
      rows[at] = masked(row, mask, offset)
      offset += row.length
    }
  }
  const home = shownUnder(roots)
  const kept = rows.slice(Math.max(0, rows.length - most))
  let cut = 0
  const lines = kept.map((one) => {
    const row = home === null ? one : homeShortened(one, home)
    const points = [...row]
    if (points.length <= budget.width) return row
    cut += 1
    return points.slice(0, budget.width).join('')
  })
  return { lines, above: all.length - lines.length, cut, taken }
}

/**
 * Something an agent wrote that is not a screen — the command an approval asks
 * about (`command.ts`) — with what a screen loses taken out the same way: a
 * private key's block, every key Tade knows of and anything shaped like a
 * credential, each one `…`. Its paths are left where they are, for whoever
 * shortens them, and nothing is cut to a budget.
 *
 * Its colours and its lines are kept: what is looked through is what is read,
 * so a colour inside a key hides none of it, and a known key is looked for over
 * the end of a row that fills the screen (`markWrapped`). **A shape is not**: a
 * known key is found whole or not at all, and a shape that ran on over a full
 * line would take the next line's words — out of a command somebody is asked
 * to approve. Rows a terminal drew are `screenWithoutCredentials`'.
 */
export function withoutCredentials(text: string, known: readonly string[]): string {
  const { flat, at } = seen(text)
  const keys = keysOf(known)
  const mask = new Uint8Array(flat.length)
  const rows = flat.split('\n')
  markBlocks(rows, mask)
  markKnown(flat, keys, mask)
  markWrapped(rows, keys, mask)
  markShapes(flat, mask)
  if (!mask.includes(1)) return text
  return at === null ? masked(flat, mask, 0) : maskedUnder(text, at, mask)
}

/** What is known of rows a terminal drew, beyond the rows. */
export interface Drawn {
  /** How wide the terminal is, and has been while these rows were on it. */
  widths?: readonly number[]
  /** The row being written: where a key is hidden from its first characters. */
  open?: number
  /** Keys found in this terminal before. What is found now is added to it. */
  found?: Set<string>
}

/**
 * Rows a terminal drew, with their colours and as many of them as there were:
 * what the Desk's terminals are sent. Everything
 * `withoutCredentials` takes out, and what only a screen does to a key
 * (`markDrawn`).
 */
export function screenWithoutCredentials(
  text: string,
  known: readonly string[],
  drawn: Drawn = {},
): string {
  const { flat, at } = seen(text)
  const mask = markDrawn(flat.split('\n'), known, drawn)
  if (!mask.includes(1)) return text
  return at === null ? masked(flat, mask, 0) : maskedUnder(text, at, mask)
}

/**
 * Words an agent or a tool wrote that are not a screen — a turn of its
 * conversation, a call's arguments and its answer — cleaned by the screen's
 * own rule and kept whole: every character that is not text, a private key's
 * block, every key Tade knows of, anything shaped like a credential and every
 * machine path, each one `…`, and how many things that was. Its lines stay
 * lines, a tab is two spaces, and nothing is cut to a budget: that is the
 * caller's (`textOf`), after this, so a key is never cut in half and half let
 * through.
 */
export function cleanText(
  text: string,
  known: readonly string[],
  roots: MachineRoots = pathRoots(),
): { text: string; taken: number } {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((row) => textOnly(row.replace(/\t/g, '  ')))
  const blocked = keyBlocks(rows)
  for (const at of blocked) rows[at] = ELIDED
  const flat = rows.join('\n')
  const mask = new Uint8Array(flat.length)
  markKnown(flat, keysOf(known), mask)
  markShapes(flat, mask)
  markPaths(flat, mask, roots)
  const home = shownUnder(roots)
  const out = masked(flat, mask, 0)
  return {
    text: home === null ? out : homeShortened(out, home),
    taken: countRuns(blocked) + runs(mask),
  }
}

/**
 * One piece of a file, cleaned by the same rule, its paths left for whoever
 * shortens them: `before` and `after` are what stands on either side of it, so
 * a key or a credential that runs over the piece's edge is found, and only the
 * piece comes back. Each of the three starts and ends at the end of a line.
 */
export function cleanPiece(
  { before, piece, after }: { before: string; piece: string; after: string },
  known: readonly string[],
): { text: string; taken: number } {
  const [first, middle, last] = [before, piece, after].map(linesOnly) as [string, string, string]
  const flat = `${first}${middle}${last}`
  const mask = new Uint8Array(flat.length)
  markBlocks(flat.split('\n'), mask)
  markKnown(flat, keysOf(known), mask)
  markShapes(flat, mask)
  const mine = mask.subarray(first.length, first.length + middle.length)
  return { text: masked(middle, mask, first.length), taken: runs(mine) }
}

/** Text with every character that is not one taken out and its lines kept. */
function linesOnly(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((row) => textOnly(row.replace(/\t/g, '  ')))
    .join('\n')
}

/** The keys worth looking for, longest first so a key inside a key goes whole. */
function keysOf(known: readonly string[]): string[] {
  const kept = new Set<string>()
  for (const one of known) {
    const value = one.trim()
    if (value.length >= KNOWN_FLOOR) kept.add(value)
    // A private key's own lines, for the middle of it on a screen that shows
    // neither of its ends.
    if (value.includes('\n')) {
      for (const line of value.split('\n')) if (isBody(line)) kept.add(line.trim())
    }
  }
  return [...kept].sort((a, b) => b.length - a.length)
}

/**
 * The rows inside a private key's block, its first and last included — and
 * where the first is not here, having scrolled off, the rows above the last
 * that are a key's body, as far up as they go.
 */
function keyBlocks(rows: readonly string[]): Set<number> {
  const inside = new Set<number>()
  let open = false
  for (const [at, row] of rows.entries()) {
    if (!row.includes('PRIVATE KEY') && !open) continue
    if (!open && KEY_BEGINS.test(row)) open = true
    if (!open && KEY_ENDS.test(row)) {
      inside.add(at)
      for (let up = at - 1; up >= 0 && inBody(rows, up); up -= 1) inside.add(up)
    }
    if (open) inside.add(at)
    if (open && KEY_ENDS.test(row)) open = false
  }
  return inside
}

/** What base64 is written in, and the backslash of a `\\n` where a key was printed on one line. */
const BASE64 = /[A-Za-z0-9+/=\\]/
/** The longest row looked at for a run of it: a terminal's is far shorter. */
const RUN_MOST = 512
/** What an encrypted key has between its first line and its body. */
const KEY_HEADER = /^\W*(?:Proc-Type|DEK-Info):/

/**
 * A row's one run of base64, or nothing where it holds any other word: what is
 * round it is a number down the side, a box's edge or a quote. Walked back from
 * its end, so a row is read once.
 */
function runOf(row: string | undefined): string {
  if (row === undefined || row.length > RUN_MOST) return ''
  let to = row.length
  while (to > 0 && !BASE64.test(row[to - 1] ?? '')) to -= 1
  let from = to
  while (from > 0 && BASE64.test(row[from - 1] ?? '')) from -= 1
  return /[A-Za-z]/.test(row.slice(0, from)) ? '' : row.slice(from, to)
}

/** A whole row of a key's body. A long word is not one: it has no digit and no `+` in it. */
function isBody(row: string | undefined): boolean {
  const run = runOf(row)
  return run.length >= 16 && /[0-9+/=]/.test(run)
}

/** Whether a row with a key's last line somewhere under it is that key's own. */
function inBody(rows: readonly string[], at: number): boolean {
  const row = rows[at] ?? ''
  if (isBody(row) || KEY_HEADER.test(row)) return true
  const above = rows[at - 1]
  if (row.trim() === '') return above !== undefined && KEY_HEADER.test(above)
  // The short end of it: the body's last row, or what a narrow screen wrapped.
  const run = runOf(row)
  if (run === '') return false
  return above === undefined ? /[0-9+/=]/.test(run) : isBody(above)
}

/** Every row inside a private key's block, marked whole. */
function markBlocks(rows: readonly string[], mask: Uint8Array): void {
  const blocked = keyBlocks(rows)
  if (blocked.size === 0) return
  let from = 0
  for (const [at, row] of rows.entries()) {
    if (blocked.has(at)) mask.fill(1, from, from + row.length)
    from += row.length + 1
  }
}

/** How many separate blocks a set of row numbers is. */
function countRuns(rows: ReadonlySet<number>): number {
  let n = 0
  for (const at of rows) if (!rows.has(at - 1)) n += 1
  return n
}

/**
 * Rows a terminal wrapped, joined back into the line they were.
 *
 * A row is a wrap when it fills the widest row on the screen: what a terminal
 * does to a line longer than its width is cut it at exactly that width. The
 * guess can join two rows that were never one line — a box drawn to the edge —
 * and the cost of that is a word marked that did not need to be, which is the
 * direction this file is allowed to be wrong in.
 */
function segmentsOf(rows: readonly string[], skip: ReadonlySet<number>): number[][] {
  const widest = rows.reduce((most, row) => Math.max(most, row.length), 0)
  const segments: number[][] = []
  let open: number[] = []
  for (const [at, row] of rows.entries()) {
    if (skip.has(at)) {
      if (open.length > 0) segments.push(open)
      open = []
      continue
    }
    open.push(at)
    const wrapped = widest >= 20 && row.length === widest
    if (!wrapped) {
      segments.push(open)
      open = []
    }
  }
  if (open.length > 0) segments.push(open)
  return segments
}

function markKnown(
  flat: string,
  keys: readonly string[],
  mask: Uint8Array,
  found?: Set<string>,
): void {
  for (const key of keys) {
    let at = flat.indexOf(key)
    while (at >= 0) {
      found?.add(key)
      mask.fill(1, at, at + key.length)
      at = flat.indexOf(key, at + key.length)
    }
  }
}

/**
 * Every known key that runs over the end of a row the terminal wrapped, marked
 * on each row it is on.
 *
 * A wrapped row fills the screen, and the widest row here is the screen's where
 * any row is wrapped at all. A row ended short of that is a line of its own, so
 * nothing is joined to it: two lines of a list that spell a key between them
 * are still two lines.
 */
function markWrapped(rows: readonly string[], keys: readonly string[], mask: Uint8Array): void {
  if (keys.length === 0 || rows.length < 2) return
  const widths = rows.map(columnsOf)
  const widest = widths.reduce((most, width) => Math.max(most, width), 0)
  if (widest < WRAP_FLOOR) return
  // Each run of rows that is one line: the full ones, and the one they end on.
  let first = 0
  let from = 0
  for (let at = 0; at < rows.length; at += 1) {
    if (widths[at] === widest && at < rows.length - 1) continue
    const line = rows.slice(first, at + 1)
    if (line.length > 1) markLine(line, from, keys, mask)
    for (const row of line) from += row.length + 1
    first = at + 1
  }
}

/** The narrowest a screen is taken to be: below it a column of words is not one. */
const WRAP_FLOOR = 20

// What a screen does to a key, beyond printing it.
//
// A key is found in the rows **as they were drawn**, never in rows something was
// already taken out of: a row with its key out is short, and no longer reads as
// one the terminal wrapped, so the key's tail stood alone on the next.
//
// And a key found is hidden **wherever else it, or a piece of it, is drawn**. A
// shell that draws its prompt after somebody typed draws the line a second time,
// and where it has lost count of its column it draws the key over the name that
// said it was one. What is left is the bare key on a row of its own, which
// looks like nothing: only the other drawing of it says what it is.

/** Every key on rows a terminal drew, marked over those rows joined by line ends. */
function markDrawn(
  rows: readonly string[],
  known: readonly string[],
  { widths = [], open, found = new Set() }: Drawn = {},
): Uint8Array {
  const flat = rows.join('\n')
  const mask = new Uint8Array(flat.length)
  const keys = keysOf(known)
  markBlocks(rows, mask)
  markKnown(flat, keys, mask, found)
  markShapes(flat, mask, found)
  const lines = linesOf(rows, widths)
  const starts = startsOf(rows)
  const wrapped = lines.length < rows.length
  const blocked = wrapped ? keyBlocks(lines.map((line) => line.text)) : new Set<number>()
  for (const [n, line] of lines.entries()) {
    // Cut off by the end of what was read is not all there either.
    const typed = line.goesOn || (open !== undefined && open >= line.first && open <= line.last)
    if (!typed && line.first === line.last && !blocked.has(n)) continue
    const mark = new Uint8Array(line.text.length)
    if (blocked.has(n)) mark.fill(1)
    markKnown(line.text, keys, mark, found)
    markShapes(line.text, mark, found)
    if (typed) {
      markShapes(line.text, mark, found, UNFINISHED)
      markBegun(line.text, keys, mark)
    }
    if (!mark.includes(1)) continue
    for (let at = line.first; at <= line.last; at += 1) {
      const from = line.from[at - line.first] ?? 0
      const to = starts[at] ?? 0
      const size = (rows[at] ?? '').length
      for (let k = 0; k < size; k += 1) if (mark[from + k] === 1) mask[to + k] = 1
    }
  }
  markPieces(rows, keys, found, mask)
  return mask
}

/** Where each row starts in the rows joined by line ends. */
function startsOf(rows: readonly string[]): number[] {
  let from = 0
  return rows.map((row) => {
    const start = from
    from += row.length + 1
    return start
  })
}

/** A line as it was printed, from the rows it was drawn as. */
interface DrawnLine {
  first: number
  last: number
  text: string
  /** Where in its text each of its rows begins. */
  from: number[]
  /** Its last row is full, and the one under it was not read. */
  goesOn: boolean
}

/**
 * The lines the rows were drawn from: a row that fills the terminal and the one
 * under it are one. A row a column short of full ended in a space, which is cut
 * off a drawn row, so it is joined with one. The widest row counts as full
 * whatever the terminal says of itself: another program attached to it may have
 * made it narrower, and a row taken for full that was not hides a word too many.
 */
function linesOf(rows: readonly string[], widths: readonly number[]): DrawnLine[] {
  const columns = rows.map(columnsOf)
  const widest = columns.reduce((most, one) => Math.max(most, one), 0)
  const full = new Set([widest, ...widths].filter((one) => one >= WRAP_FLOOR))
  const lines: DrawnLine[] = []
  let open: DrawnLine | null = null
  for (const [n, row] of rows.entries()) {
    open ??= { first: n, last: n, text: '', from: [], goesOn: false }
    open.last = n
    open.from.push(open.text.length)
    open.text += row
    const wide = columns[n] ?? 0
    if (full.has(wide)) continue
    if (full.has(wide + 1)) {
      open.text += ' '
      continue
    }
    lines.push(open)
    open = null
  }
  // With no width told the widest row is full by that alone, and says nothing.
  if (open !== null) lines.push({ ...open, goesOn: widths.length > 0 })
  return lines
}

/**
 * The same shapes before they are whole, on the one row being written: a page
 * is sent a key as it is typed, and each of `CREDENTIALS` needs some of it to
 * be there. Only there, where hiding a word too many lasts until the next line.
 */
const UNFINISHED: typeof CREDENTIALS = [
  {
    shape:
      /\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sntry[su]_|AKIA|ASIA|AIza)[A-Za-z0-9_=+/-]+/g,
  },
  { shape: /\bey[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)*/g },
  // A prefix nobody listed: with a digit in it, or every name with a `_` goes.
  { shape: /\b[A-Za-z][A-Za-z0-9]{1,11}_(?=[A-Za-z]{0,40}[0-9])[A-Za-z0-9]{6,}/g },
  {
    shape:
      /(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization|auth[_-]?key)[\w.-]*(?:["']?\s*[:=]\s*["']?([^\s"',;]+))?/dgi,
    group: 1,
  },
  { shape: /\b(?:bearer|basic)\s+([A-Za-z0-9._~+/=-]+)/dgi, group: 1 },
  // Before its `@` a password looks like a port, which is digits and no more.
  {
    shape: /:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+:(?!\d{1,5}(?:[\s/]|$))[^\s/@]+)/dgi,
    group: 1,
  },
]

/** The fewest first characters of a known key that are hidden as it is typed. */
const BEGUN = 4

/** A known key that is not all there yet, on the row it is being typed on. */
function markBegun(line: string, keys: readonly string[], mask: Uint8Array): void {
  for (const key of keys) {
    if (isPlace(key)) continue
    const begins = key.slice(0, BEGUN)
    for (let at = line.indexOf(begins); at >= 0; at = line.indexOf(begins, at + 1)) {
      let n = BEGUN
      while (n < key.length && line[at + n] === key[n]) n += 1
      mask.fill(1, at, at + n)
    }
  }
}

/** A path or an address, whose pieces are everybody's: only the whole of one is a key. */
const isPlace = (key: string) => /^[~.]?\//.test(key) || key.includes('://')

/** How much of a key found in this terminal is a piece of it, where it looks like no word. */
const PIECE = 5
/** How much of any other is: long enough that two texts do not share it by chance. */
const LONG_PIECE = 12
/** What a key made at random has, and code has not. */
const RANDOM = /^(?=.*[0-9])(?=.*[A-Za-z])[^()[\]{}<>]+$/
/** A call or a list in code under a name like a key's, whose words are everywhere round it. */
const CODE = /^[^0-9]*[()[\]{}<>][^0-9]*$/
/** A letter by a digit, or a small letter before a capital: not in the middle of a word. */
const MIXED = /[A-Za-z][0-9]|[0-9][A-Za-z]|[a-z][A-Z]/

/**
 * Every other drawing of a key, whole or in pieces, and over the end of any row
 * — where the terminal wrapped it is not asked, since what both rows say is the
 * key's own. A piece shorter than these, alone, is not told from a word.
 */
function markPieces(
  rows: readonly string[],
  keys: readonly string[],
  found: ReadonlySet<string>,
  mask: Uint8Array,
): void {
  const near = new Set<string>()
  const far = new Set<string>()
  for (const key of [...keys, ...found]) {
    if (isPlace(key) || CODE.test(key)) continue
    addPieces(key, LONG_PIECE, far)
    // What runs on into a prompt drawn over its end is cut there.
    if (!found.has(key) || !RANDOM.test(key)) continue
    for (const part of key.split(/[:@,;]/)) {
      if (part.length >= KNOWN_FLOOR) addPieces(part, PIECE, near)
    }
  }
  if (far.size === 0 && near.size === 0) return
  const text = rows.join('')
  const mark = new Uint8Array(text.length)
  cover(text, far, LONG_PIECE, () => true, mark)
  cover(text, near, PIECE, (piece) => piece.length >= LONG_PIECE || MIXED.test(piece), mark)
  // What a long piece runs on into is the key's as well: what was typed of it since it was found.
  let start = 0
  for (const row of rows) {
    for (const word of row.matchAll(/[A-Za-z0-9+/_-]+/g)) {
      if (word[0].length < LONG_PIECE) continue
      const here = mark.subarray(start + word.index, start + word.index + word[0].length)
      if (here.includes(1) && here.reduce((sum, one) => sum + one, 0) >= LONG_PIECE) here.fill(1)
    }
    start += row.length
  }
  let at = 0
  for (const [n, row] of rows.entries()) {
    for (let k = 0; k < row.length; k += 1, at += 1) if (mark[at] === 1) mask[at + n] = 1
  }
}

function addPieces(key: string, size: number, to: Set<string>): void {
  for (let at = 0; at + size <= key.length; at += 1) to.add(key.slice(at, at + size))
}

const PAIRS = 1 << 14
const pairAt = (text: string, at: number) =>
  ((text.charCodeAt(at) << 7) ^ text.charCodeAt(at + 1)) & (PAIRS - 1)

/** Every stretch of the text that is made of these pieces, marked where it is one. */
function cover(
  text: string,
  pieces: ReadonlySet<string>,
  size: number,
  is: (stretch: string) => boolean,
  mark: Uint8Array,
): void {
  if (pieces.size === 0) return
  // Which pairs of characters a piece starts with: what starts with none is passed over.
  const starts = new Uint8Array(PAIRS)
  for (const piece of pieces) starts[pairAt(piece, 0)] = 1
  let from = -1
  let to = -1
  const end = () => {
    if (from >= 0 && is(text.slice(from, to))) mark.fill(1, from, to)
    from = -1
  }
  for (let at = 0; at + size <= text.length; at += 1) {
    if (starts[pairAt(text, at)] === 0 || !pieces.has(text.slice(at, at + size))) continue
    if (from >= 0 && at > to) end()
    if (from < 0) from = at
    to = at + size
  }
  end()
}

/** The known keys in one line a terminal drew as several rows, which start at `from`. */
function markLine(
  line: readonly string[],
  from: number,
  keys: readonly string[],
  mask: Uint8Array,
): void {
  const whole = line.join('')
  const mark = new Uint8Array(whole.length)
  markKnown(whole, keys, mark)
  if (!mark.includes(1)) return
  let at = 0
  let to = from
  for (const row of line) {
    for (let n = 0; n < row.length; n += 1) if (mark[at + n] === 1) mask[to + n] = 1
    at += row.length
    to += row.length + 1
  }
}

const ASCII = /^[ -~]*$/
/** What a terminal draws over two columns, near enough to tell a full row from a short one. */
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u
/** What it draws over none. */
const NONE = /\p{M}|[\u200b-\u200f]/u

/** How many columns of a screen a row takes. */
function columnsOf(row: string): number {
  if (ASCII.test(row)) return row.length
  let columns = 0
  for (const one of row) {
    const code = one.codePointAt(0) ?? 0
    // Everything below the first wide one, and the boxes a window is drawn in.
    if (code < 0x300 || (code >= 0x2500 && code < 0x25a0)) columns += 1
    else if (WIDE.test(one)) columns += 2
    else if (!NONE.test(one)) columns += 1
  }
  return columns
}

/** A control sequence: a colour, a weight. Never a link, whose address is looked through. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: what is looked for is one
const SEQUENCES = /\x1b\[[0-?]*[ -/]*[@-~]/g

/** Text as it is read, with no colour in it, and where each character of that was; null where it had none. */
function seen(text: string): { flat: string; at: Int32Array | null } {
  if (!text.includes('\x1b[')) return { flat: text, at: null }
  const at = new Int32Array(text.length)
  let flat = ''
  let from = 0
  const keep = (to: number): void => {
    for (let n = from; n < to; n += 1) at[flat.length + n - from] = n
    flat += text.slice(from, to)
  }
  for (const found of text.matchAll(SEQUENCES)) {
    keep(found.index)
    from = found.index + found[0].length
  }
  keep(text.length)
  return { flat, at }
}

/** `masked`, on the text the marks were made under: every colour stays, inside a run too. */
function maskedUnder(text: string, at: Int32Array, mask: Uint8Array): string {
  let out = ''
  let open = false
  let n = 0
  for (let from = 0; from < text.length; from += 1) {
    const char = text[from]
    const read = n < mask.length && at[n] === from
    if (!read || mask[n] !== 1 || char === '\n') {
      out += char
      if (read) open = false
    } else if (!open) {
      out += ELIDED
      open = true
    }
    if (read) n += 1
  }
  return out
}

function markShapes(
  flat: string,
  mask: Uint8Array,
  into?: Set<string>,
  shapes: typeof CREDENTIALS = CREDENTIALS,
): void {
  for (const one of shapes) {
    one.shape.lastIndex = 0
    for (const found of flat.matchAll(one.shape)) {
      const span =
        one.group === undefined
          ? [found.index, found.index + found[0].length]
          : found.indices?.[one.group]
      if (span === undefined) continue
      mask.fill(1, span[0], span[1])
      into?.add(flat.slice(span[0], span[1]))
    }
  }
}

function markPaths(flat: string, mask: Uint8Array, roots: MachineRoots): void {
  // Shown to the person's own devices (`shownUnder`): nothing to mark.
  if (shownUnder(roots) !== null) return
  for (const word of flat.matchAll(/\S+/g)) {
    const at = pathIn(word[0], roots)
    if (at !== null) mask.fill(1, word.index + at.from, word.index + at.to)
  }
}

/** How many separate things a mask took out. */
function runs(mask: Uint8Array): number {
  let n = 0
  for (let at = 0; at < mask.length; at += 1) {
    if (mask[at] === 1 && (at === 0 || mask[at - 1] !== 1)) n += 1
  }
  return n
}

/**
 * One row with every marked run in it replaced by one `…`. A line end in one
 * stays, with a `…` either side of it, so as many lines come out as went in.
 */
function masked(row: string, mask: Uint8Array, offset: number): string {
  let out = ''
  for (let at = 0; at < row.length; at += 1) {
    if (mask[offset + at] !== 1 || row[at] === '\n') {
      out += row[at]
      continue
    }
    if (at === 0 || mask[offset + at - 1] !== 1 || row[at - 1] === '\n') out += ELIDED
  }
  return out
}
