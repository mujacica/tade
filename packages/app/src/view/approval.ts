import { printable, printableLines } from '@tade/core/pure'
import type { Hit, Reads } from '../hits.ts'
import { BAR } from '../scrollbar.ts'
import type { Skin } from '../skin.ts'
import { Row } from '../ui.ts'
import { widthOf } from '../width.ts'

// What an approval card says it wants to run.
//
// A person saying yes to a command they cannot see all of is what an approval
// exists to prevent, and that yes may come from somebody glancing at a corner
// of the window. So a card draws the whole command: read `'whole'`
// (`printable`), so a character that is not text is a mark and never taken
// out with whatever it hid; its own line breaks kept, because a line break in
// a command is a second command; and wrapped under itself rather than cut at
// the card's edge. Where the room runs out the pane's card scrolls, as
// everything else in the window does, and offers Allow only once every
// character has been drawn in it (`cardOffer`, `readOn`); a toast cuts it, says
// how much is not shown, and offers Show, which opens that card.
//
// The pane's card and the toast both draw it from here, and the pane's card is
// as tall as what it holds: `cardRows` is how much of the agent's screen it
// takes, which `rowsRead` takes off the screen for the drawing and the look
// alike.

/** The widest a card over an agent's screen is drawn. */
const WIDEST = 64
/** Narrower than this, a card is not drawn over the agent's screen at all. */
const NARROWEST = 30
/** A card's rows besides what it says: its border's two, and the buttons. */
const CHROME = 3

export interface Approval {
  tool: string
  summary: string
  /**
   * Characters of the command the machine that holds it did not send (another
   * machine's card, `machines.ts`): counted with what the room here cut, so the
   * last row never says the command is whole when it is not.
   */
  notShown?: number
  /** Another machine did not send what it would run: `summary` is only the tool. */
  notSent?: boolean
}

/** Whether all of what it would run is held here, drawn or not. */
export function heldWhole(approval: Approval): boolean {
  return (
    approval.notSent !== true && (approval.notShown ?? 0) === 0 && approval.summary.trim() !== ''
  )
}

/**
 * Whether a toast offers Allow: only beside a command it draws all of, and
 * holds all of. A toast does not scroll; the card its Show opens does.
 */
export function offersAllow(approval: Approval, inner: number, most: number): boolean {
  return heldWhole(approval) && laidOut(approval, inner).lines.length <= most
}

/** Said in Allow's place on a card that does not offer it. */
export const AT_MACHINE = 'Allow at the machine'

/** How much of one command has been drawn, from its first character on without a gap. */
export interface CardRead {
  /** The request and its command (`readKey`): another one starts from nothing. */
  of: string
  upto: number
}

/** What a card holds: a command that moved under the same request is another to read. */
export function readKey(task: string, approval: Approval & { id?: string }): string {
  return JSON.stringify([task, approval.id ?? null, approval.tool, approval.summary])
}

/**
 * Where a card is scrolled to belongs to one request, and starts at its first
 * line for the next. Its id and not its command: where a face is looking goes
 * to its phone.
 */
export function scrollKey(task: string, approval: Approval & { id?: string }): string {
  return JSON.stringify([task, approval.id ?? approval.tool])
}

/** What has been read, once rows saying `seen` are drawn too. */
function reading(read: CardRead | null | undefined, of: string, seen: readonly Reads[]): CardRead {
  let upto = read?.of === of ? read.upto : 0
  for (const one of seen) if (one.from <= upto) upto = Math.max(upto, one.to)
  return { of, upto }
}

/**
 * What has been read of the card in front after a frame is drawn: only the rows
 * of it that reached the screen, and with nothing laid over any part of them.
 */
export function readOn(read: CardRead | null, hits: readonly Hit[], rows: number): CardRead | null {
  const seen: Reads[] = []
  for (const { row, from, to, reads } of hits) {
    if (reads && row < rows && to - from + 1 === reads.wide) seen.push(reads)
  }
  const of = seen[0]?.of
  return of === undefined ? read : reading(read, of, seen)
}

/** The part of a command a card draws, and what is said of the rest. */
export interface Card {
  /** Its rows, text only: its bar's column, where it has one, is not in them. */
  rows: { text: string; hits: Hit[] }[]
  /** Every row it has as plain text, what a selection over it copies. */
  lines: readonly string[]
  /** The first row in view, and how many are. */
  offset: number
  shown: number
  /** How wide its rows are. */
  width: number
  /** Whether there are more rows than are in view, so it scrolls and has a bar. */
  scrolls: boolean
  offer: Offer
}

/** What a card puts beside Deny. */
export type Offer =
  | { kind: 'allow' }
  /** It cannot be allowed here: another machine's, or a phone's that does not fit. */
  | { kind: 'machine' }
  /** Not read to its end: how many characters are left, and whether they are above. */
  | { kind: 'unread'; left: number; above: boolean }

/**
 * A card `inner` wide with `most` rows for the command, from its row `offset`.
 *
 * Allow is offered only once all of the command has been drawn in it: what was
 * read before this frame (`read`), and what this frame draws. On a phone
 * (`wholeOnly`) only where all of it fits at once.
 */
export function cardOf(
  task: string,
  approval: Approval & { id?: string },
  opts: {
    inner: number
    most: number
    /** Which row is first, once how many there are is known. */
    offset: (total: number, shown: number) => number
    read: CardRead | null | undefined
    wholeOnly: boolean
    skin: Skin
  },
): Card {
  const { inner, most } = opts
  const whole = laidOut(approval, inner)
  const scrolls = whole.lines.length > most
  const width = scrolls ? inner - BAR : inner
  const laid = scrolls ? laidOut(approval, width) : whole
  const shown = Math.min(most, laid.lines.length)
  const offset = scrolls ? opts.offset(laid.lines.length, shown) : 0
  const lines = laid.lines.slice(offset, offset + shown)
  const of = readKey(task, approval)
  const seen = lines.map((line): Reads => ({ of, from: line.from, to: line.to, wide: width }))
  const rows = lines.map((line, i) => {
    const row = drawnLine(line, width, opts.skin)
    const reads = seen[i]
    const target = scrolls ? ({ kind: 'scroll', area: 'card' } as const) : INERT
    return {
      text: row.text,
      hits: [{ row: 0, from: 0, to: width - 1, target, ...(reads && { reads }) }],
    }
  })
  const { upto } = reading(opts.read, of, seen)
  const offer: Offer =
    !heldWhole(approval) || (opts.wholeOnly && scrolls)
      ? { kind: 'machine' }
      : upto >= laid.characters
        ? { kind: 'allow' }
        : {
            kind: 'unread',
            left: laid.characters - upto,
            above: (lines[0]?.from ?? 0) > upto,
          }
  return { rows, lines: laid.plain, offset, shown, width, scrolls, offer }
}

const INERT = { kind: 'inert' } as const

/** How wide a card over an agent's screen `width` wide is, or null where none fits. */
export function cardWidth(width: number): number | null {
  const card = Math.min(width - 4, WIDEST)
  return card < NARROWEST ? null : card
}

/**
 * How many rows of an agent's screen `width` wide and `body` tall a card
 * takes: its own and the one under it.
 *
 * A screen too narrow to draw one over still gives up the rows a card of one
 * line would take, as it always has.
 */
export function cardRows(approval: Approval, width: number, body: number): number {
  const card = cardWidth(width)
  const said =
    card === null ? 1 : Math.min(mostOver(body), laidOut(approval, card - 2).lines.length)
  return CHROME + said + 1
}

/**
 * The most rows of what it wants to run a card over a screen `body` tall
 * draws at once: whatever leaves a row of the screen showing above it.
 */
export function mostOver(body: number): number {
  return Math.max(1, body - CHROME - 2)
}

/**
 * The tool and the whole command, as the rows of a card `inner` wide that does
 * not scroll — no more than `most` of them, the last saying how much is not
 * shown where it did not all fit.
 */
export function approvalRows(
  approval: Approval,
  inner: number,
  most: number,
  skin: Skin,
): { text: string; hits: Hit[] }[] {
  const { lines, characters } = laidOut(approval, inner)
  if (lines.length <= most) return lines.map((line) => drawnLine(line, inner, skin))
  const kept = lines.slice(0, Math.max(0, most - 1))
  const notShown = characters - (kept.at(-1)?.to ?? 0) + (approval.notShown ?? 0)
  const first = lines[kept.length]
  const last: Line = { lead: 1, tool: '', text: '', from: 0, to: 0, ...first, notShown }
  return [...kept, last].map((line) => drawnLine(line, inner, skin))
}

function drawnLine(line: Line, width: number, skin: Skin): { text: string; hits: Hit[] } {
  const row = new Row(width, skin).space(line.lead)
  if (line.tool) row.text(line.tool, skin.you).space(2)
  if (line.notShown > 0) row.text(saidNotShown(line.notShown), skin.hint)
  else row.text(line.text)
  return row.build()
}

function saidNotShown(count: number): string {
  return `… ${count} character${count === 1 ? '' : 's'} not shown`
}

/** One row of what a card says: where it starts, and the tool on the first. */
interface Line {
  lead: number
  tool: string
  text: string
  /** The characters of the command on it, its own line breaks left out of the count. */
  from: number
  to: number
  /** Characters of the command that are not on any row, on the row that says so. */
  notShown: number
}

/** A command in rows of one width: every row, however many are in view. */
interface Laid {
  lines: readonly Line[]
  /** The same as plain text. */
  plain: readonly string[]
  /** How many characters there are altogether, as `Line` counts them. */
  characters: number
}

/**
 * The last few laid out, newest first. A card is drawn every frame and asked
 * how tall it is every look, and wrapping a command of a hundred thousand
 * characters each time is most of a frame: it is a toast's and a card's at two
 * widths that are asked for over and over.
 */
const LAID: { tool: string; summary: string; notShown: number; inner: number; laid: Laid }[] = []
const LAID_KEPT = 4

/**
 * What it wants to run, in rows `inner` wide.
 *
 * The command beside the tool and wrapped under itself; where the tool's name
 * would leave it less than half the card, the tool on a row of its own and the
 * command under it.
 */
function laidOut(approval: Approval, inner: number): Laid {
  const notShown = approval.notShown ?? 0
  const at = LAID.findIndex(
    (one) =>
      one.inner === inner &&
      one.notShown === notShown &&
      one.tool === approval.tool &&
      one.summary === approval.summary,
  )
  const found = LAID[at]
  if (found) return found.laid
  const laid = layOut(approval, inner, notShown)
  LAID.unshift({ tool: approval.tool, summary: approval.summary, notShown, inner, laid })
  LAID.length = Math.min(LAID.length, LAID_KEPT)
  return laid
}

function layOut(approval: Approval, inner: number, notShown: number): Laid {
  const tool = printable(approval.tool)
  const beside = 1 + widthOf(tool) + 2
  const alone = beside > inner / 2
  const lead = alone ? 3 : beside
  const rows = wrapped(printableLines(approval.summary, 'whole'), inner - lead)
  let to = 0
  const lines = rows.map((text, i): Line => {
    const from = to
    to += [...text].length
    const first = i === 0 && !alone
    return { lead: first ? 1 : lead, tool: first ? tool : '', text, from, to, notShown: 0 }
  })
  const characters = to
  if (notShown > 0) {
    const first = lines.length === 0 && !alone
    const on = { lead: first ? 1 : lead, tool: first ? tool : '', text: '' }
    lines.push({ ...on, from: to, to, notShown })
  }
  if (alone) lines.unshift({ lead: 1, tool, text: '', from: 0, to: 0, notShown: 0 })
  const plain = lines.map((line) => {
    const said = line.notShown > 0 ? saidNotShown(line.notShown) : line.text
    return `${' '.repeat(line.lead)}${line.tool ? `${line.tool}  ` : ''}${said}`
  })
  return { lines, plain, characters }
}

/**
 * Text in rows of a width, every character kept — a space is part of a
 * command — broken after a space past half way where there is one, and at
 * each of its own line breaks.
 */
function wrapped(text: string, width: number): string[] {
  const points = [...text]
  const rows: string[] = []
  let at = 0
  while (at < points.length) {
    const start = at
    let used = 0
    let space = -1
    while (at < points.length && points[at] !== '\n') {
      const one = points[at] ?? ''
      const columns = widthOf(one)
      if (used + columns > width && at > start) break
      used += columns
      at += 1
      if (one === ' ') space = at
    }
    const cut = at < points.length && points[at] !== '\n'
    if (cut && space > start + (at - start) / 2) at = space
    rows.push(points.slice(start, at).join(''))
    if (points[at] === '\n') at += 1
  }
  return rows
}
