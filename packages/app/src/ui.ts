import {
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
} from '@earendil-works/pi-tui/dist/utils.js'
import { compositeTuiLine } from '@tade/input'
import { type Hit, rowHit, sameTarget, shift, type Target } from './hits.ts'
import type { Regions } from './selection.ts'
import { type IconState, type Look, markLabel, type Skin, type SwitchState } from './skin.ts'
import { widthOf } from './width.ts'

// The controls, and the two things every region is made of: rows that know
// what is clickable in them, and boxes that float over other rows.
//
// A `Row` is built left to right, with an optional group pinned to its right
// edge. Every control is measured by the text it draws before colour is
// applied, so a row's hits are right with any skin, and a row that would not
// fit loses its right group first and its tail second — never its width.

/** Where the pointer is, which is all a control needs to know to look pressed. */
export interface Pointer {
  hover: Target | null
  pressed: Target | null
  /**
   * The control whose action has not answered yet, which stays held down after
   * the press lets go: a click that changes nothing reads as one that missed.
   */
  busy?: Target | null
}

export const NO_POINTER: Pointer = { hover: null, pressed: null }

/** The clear column `keys` puts before a cap, and either side of the `+`. */
const KEY_GAP = ' '

/**
 * Columns `Row.keys` will take, without drawing it: a leading gap and a cap
 * of its label + 4 for each name, and a gap and a `+` before all but the
 * first. A layout that has to know how wide the keys are before it places
 * them asks here rather than working it out again — two answers to the same
 * question drift the moment the spacing changes, and this one has.
 */
export function keysWidth(names: readonly string[]): number {
  return names.reduce(
    (sum, name, i) => sum + widthOf(name) + 4 + KEY_GAP.length + (i > 0 ? KEY_GAP.length + 1 : 0),
    0,
  )
}

/** A drawn region: its rows, and what each part of them is. */
export interface Drawn {
  rows: string[]
  hits: Hit[]
  /**
   * The scrolling regions in it, and the lines each is a window onto — so a
   * selection can be anchored in a region's own text rather than in the rows
   * that happen to be on screen. Declared by whoever drew the region, for the
   * same reason the hits are: where something ended up is the drawing's to say.
   */
  regions?: Regions
}

/** Regions moved down `rows` and across `cols`, as their drawing was. */
export function shiftRegions(regions: Regions | undefined, rows: number): Regions {
  const moved: Regions = {}
  for (const [area, region] of Object.entries(regions ?? {})) {
    if (region) moved[area as keyof Regions] = { ...region, row: region.row + rows }
  }
  return moved
}

export class Row {
  readonly width: number
  readonly skin: Skin
  readonly pointer: Pointer
  private parts: string[] = []
  private col = 0
  private hits: Hit[] = []
  private pinned: Row | null = null

  constructor(width: number, skin: Skin, pointer: Pointer = NO_POINTER) {
    this.width = Math.max(0, width)
    this.skin = skin
    this.pointer = pointer
  }

  /** Columns used so far, not counting the right group. */
  get used(): number {
    return this.col
  }

  text(text: string, paint: (text: string) => string = (t) => t, target?: Target): this {
    return this.put(paint(text), widthOf(text), target)
  }

  /** The wordmark as a block: the spelt-out label + 4 columns, like a button but not one. */
  mark(label: string): this {
    return this.put(this.skin.mark(label), widthOf(markLabel(label)) + 4)
  }

  space(n = 1): this {
    return n > 0 ? this.put(' '.repeat(n), n) : this
  }

  button(label: string, target: Target, look: Look = 'rest'): this {
    return this.put(
      this.skin.button(label, this.lookOf(target, look), this.litBy(target, look)),
      widthOf(label) + 4,
      target,
    )
  }

  /**
   * A button of the same block, two columns narrower: for a small control that
   * belongs to the set a button is in — a heading's `H` beside its `+` — and
   * must not read as wide as the button it sits beside.
   */
  chip(label: string, target: Target, look: Look = 'rest'): this {
    return this.put(
      this.skin.chip(label, this.lookOf(target, look), this.litBy(target, look)),
      widthOf(label) + 2,
      target,
    )
  }

  /**
   * A glyph as a button, lit under the pointer and held down: `×`, `≡`. A
   * destructive one is only red while the pointer is on it — at rest it is
   * as quiet as the rest.
   */
  icon(label: string, target: Target, tone: 'plain' | 'danger' | 'signal' = 'plain'): this {
    const rest: IconState = tone === 'signal' ? 'signal' : 'rest'
    const state: IconState = this.held(target)
      ? 'pressed'
      : sameTarget(this.pointer.hover, target)
        ? tone === 'danger'
          ? 'danger'
          : 'hover'
        : rest
    return this.put(this.skin.icon(label, state), widthOf(label) + 2, target)
  }

  /**
   * A tab. `within` is for a tab with buttons of its own beside it: the
   * pointer on one of those is still the pointer on the tab, so it stays lit
   * as you reach for its close rather than going out under your hand. What
   * counts as its own is the caller's to say — `pointingIn` is how it says it.
   */
  tab(label: string, target: Target, on: boolean, within = false): this {
    const hover = within || sameTarget(this.pointer.hover, target)
    return this.put(this.skin.tabbed(label, on, hover), widthOf(label) + 4, target)
  }

  /**
   * Key caps joined by `+`: the shape of something you press. Given a target
   * the whole group is one control — what a key is set to is the thing you
   * click to set it again, and it lights as one.
   *
   * A cap is a painted block, so it needs ground around it to read as a key:
   * with the `+` against the block on both sides a combination runs together
   * into one long bar of colour rather than into two keys you press. So every
   * cap gets a clear column before it, and the `+` one either side. The gaps
   * belong to the target too — a control with holes punched through it is one
   * you have to aim at.
   */
  keys(names: readonly string[], target?: Target): this {
    const lit = target !== undefined && sameTarget(this.pointer.hover, target)
    names.forEach((name, i) => {
      if (i > 0) this.put(KEY_GAP, KEY_GAP.length, target).text('+', this.skin.hint, target)
      this.put(KEY_GAP, KEY_GAP.length, target)
      this.put(this.skin.keycap(` ${name} `, lit), widthOf(name) + 4, target)
    })
    return this
  }

  /**
   * The bar that marks the row you are on, or the column it takes left blank
   * so that nothing moves as a row is marked. Exactly one column.
   */
  marker(on: boolean, target?: Target): this {
    return this.put(on ? this.skin.marker() : ' ', 1, target)
  }

  /** Whose something is: its letter on its colour, three columns, or on grey (`tone` null). */
  ownerMark(letter: string, tone: number | null, target?: Target): this {
    return this.put(this.skin.machine(letter, tone), 3, target)
  }

  /** The mark under a message: its glyph and word on a chip that cannot be pressed, + 2 columns. */
  reaction(
    text: string,
    tone: 'busy' | 'hint' | 'waiting' | 'bad' | 'done',
    target?: Target,
  ): this {
    return this.put(this.skin.reaction(text, tone), widthOf(text) + 2, target)
  }

  badge(value: string | number, target?: Target): this {
    const text = ` ${value} `
    return this.put(this.skin.badge(text), text.length, target)
  }

  /**
   * A field, exactly `width` columns. Typed text keeps its end in view, since
   * the end is where you are typing.
   */
  field(
    value: string,
    width: number,
    opts: {
      caret?: boolean
      arrow?: boolean
      hint?: boolean
      target?: Target
      ghost?: string
    } = {},
  ): this {
    const inner = Math.max(1, width - 2)
    const lit = opts.target !== undefined && sameTarget(this.pointer.hover, opts.target)
    const tail = opts.arrow ? ' ▾' : ''
    let body = value + (opts.caret ? '▏' : '')
    const room = inner - tail.length
    if (widthOf(body) > room)
      body =
        // Typed text keeps its end; what a field says for itself — a
        // placeholder, a default — keeps its beginning, which is the part
        // that says what it is.
        opts.hint === true
          ? `${truncateToWidth(body, Math.max(1, room - 1), '')}…`
          : `…${[...body].slice(-(room - 1)).join('')}`
    // What tab would complete to, said quietly after the caret, where it fits.
    const ghost = [...(opts.ghost ?? '')].slice(0, Math.max(0, room - widthOf(body))).join('')
    const pad = ' '.repeat(Math.max(0, room - widthOf(body) - widthOf(ghost))) + tail
    // A field that drops a list down is a control; any other is somewhere to type.
    const typed = opts.arrow !== true
    if (!this.skin.colour) return this.put(`[${body}${ghost}${pad}]`, inner + 2, opts.target, typed)
    const drawn = ghost
      ? `${this.skin.field(` ${body}`, opts.hint === true, lit)}${this.skin.field(ghost, true, lit)}${this.skin.field(`${pad} `, false, lit)}`
      : this.skin.field(` ${body}${pad} `, opts.hint === true, lit)
    return this.put(drawn, inner + 2, opts.target, typed)
  }

  /**
   * A switch, thrown or not: exactly 12 columns whatever the skin, so a column
   * of them lines up and a switch never changes width as it is thrown.
   */
  toggle(on: boolean, target: Target): this {
    const state: SwitchState = this.held(target)
      ? 'pressed'
      : sameTarget(this.pointer.hover, target)
        ? 'hover'
        : 'rest'
    return this.put(this.skin.toggle(on, state), 12, target)
  }

  check(on: boolean, label: string, target: Target): this {
    const lit = sameTarget(this.pointer.hover, target)
    const mark = on ? this.skin.busy('■') : lit ? this.skin.signal('□') : this.skin.hint('□')
    const said = lit ? this.skin.link(label) : label
    return this.put(`${mark} ${said}`, 2 + widthOf(label), target)
  }

  /**
   * One of a set: the mark and its label on their own block, filled in when it
   * is the one chosen. Exactly the mark, a space, the label and the block's
   * four columns, so a row of them is a row of the same control.
   *
   * It was `◉ label` — two columns of circle and the letters beside it, on one
   * row, painted nothing. A circle is a thing you aim at, and the letters
   * beside it did not look like part of the control even though they were, so
   * what somebody could press was narrower than what they read. On a block it
   * is the whole of what it says, and it lights and fills like every other
   * control in the window.
   */
  option(on: boolean, label: string, target: Target): this {
    const said = `${on ? '◉' : '○'} ${label}`
    const look: Look = on ? 'primary' : 'rest'
    return this.put(
      this.skin.button(said, this.lookOf(target, look), this.litBy(target, look)),
      widthOf(said) + 4,
      target,
    )
  }

  /**
   * A share of something, in whole cells. Given a target it belongs to the
   * control around it — a meter you can point at but not click is a hole in
   * the middle of the thing it is part of.
   */
  meter(
    share: number,
    cells: number,
    tone: (text: string) => string = this.skin.busy,
    target?: Target,
  ): this {
    const filled = Math.max(0, Math.min(cells, Math.round(share * cells)))
    return this.put(
      `${tone('█'.repeat(filled))}${this.skin.chrome('░'.repeat(cells - filled))}`,
      cells,
      target,
    )
  }

  /** Build the group that sits against the right edge. */
  right(build: (row: Row) => void): this {
    const group = new Row(this.width, this.skin, this.pointer)
    build(group)
    this.pinned = group
    return this
  }

  build(): { text: string; hits: Hit[] } {
    let text = this.parts.join('')
    let hits = this.hits
    let used = this.col

    const pinned = this.pinned
    if (pinned && pinned.col > 0 && used + 1 + pinned.col <= this.width) {
      const at = this.width - pinned.col
      text += ' '.repeat(at - used) + pinned.parts.join('')
      hits = [...hits, ...shift(pinned.hits, 0, at)]
      used = this.width
    }
    if (used > this.width) {
      text = cut(text, this.width)
      hits = hits
        .filter((hit) => hit.from < this.width)
        .map((hit) => ({ ...hit, to: Math.min(hit.to, this.width - 1) }))
      used = widthOf(text)
    }
    return { text: text + ' '.repeat(Math.max(0, this.width - used)), hits }
  }

  private put(drawn: string, width: number, target?: Target, typed = false): this {
    if (target && width > 0) {
      const hit: Hit = { row: 0, from: this.col, to: this.col + width - 1, target }
      this.hits.push(typed ? { ...hit, typed: true } : hit)
    }
    this.parts.push(drawn)
    this.col += width
    return this
  }

  /** Held down: pressed now, or pressed and still being answered. */
  private held(target: Target): boolean {
    return sameTarget(this.pointer.pressed, target) || sameTarget(this.pointer.busy ?? null, target)
  }

  private lookOf(target: Target, look: Look): Look {
    if (look === 'off') return look
    if (this.held(target)) return 'pressed'
    if ((look === 'rest' || look === 'add') && sameTarget(this.pointer.hover, target))
      return 'hover'
    return look
  }

  /**
   * Whether a button whose colour is its meaning is under the pointer: it
   * keeps that colour and the skin lights it, rather than turning grey and
   * losing what it was saying.
   */
  private litBy(target: Target, look: Look): boolean {
    if (look === 'off' || look === 'rest' || look === 'add') return false
    if (this.held(target)) return false
    return sameTarget(this.pointer.hover, target)
  }
}

/** Stack built rows into a region. */
export function stack(rows: readonly { text: string; hits: Hit[] }[]): Drawn {
  const drawn: Drawn = { rows: [], hits: [] }
  rows.forEach((row, i) => {
    drawn.rows.push(row.text)
    drawn.hits.push(...shift(row.hits, i))
  })
  return drawn
}

/** A blank row of a width. */
export function blank(width: number): { text: string; hits: Hit[] } {
  return { text: ' '.repeat(Math.max(0, width)), hits: [] }
}

/**
 * A window onto rows laid out wider than the room there is: everything shifted
 * `across` columns to the left and cut to `width`, with what can be clicked
 * moved with it and what has slid off the edge dropped.
 *
 * This is what a pane scrolling sideways is. The rows were drawn in the room
 * they needed — a chain of ten is ten boxes wide — and the pane shows the part
 * of them you have scrolled to, rather than the layout being folded up to fit
 * and saying something it does not mean.
 */
export function slid(
  rows: readonly { text: string; hits: Hit[] }[],
  across: number,
  width: number,
): { text: string; hits: Hit[] }[] {
  const from = Math.max(0, Math.round(across))
  if (from === 0)
    return rows.map((row) => ({ text: fit(row.text, width), hits: clipped(row.hits, width) }))
  return rows.map((row) => ({
    text: fit(sliceByColumn(row.text, from, width), width),
    hits: clipped(
      row.hits.map((hit) => ({ ...hit, from: hit.from - from, to: hit.to - from })),
      width,
    ),
  }))
}

/** What of a row's hits still lands on the pane, cut to its edges. */
function clipped(hits: readonly Hit[], width: number): Hit[] {
  const out: Hit[] = []
  for (const hit of hits) {
    if (hit.to < 0 || hit.from > width - 1) continue
    out.push({ ...hit, from: Math.max(0, hit.from), to: Math.min(width - 1, hit.to) })
  }
  return out
}

export interface BoxOptions {
  /** Said in the top border, right-aligned: `esc`, a count. */
  corner?: string
  /** A border in the colour of what the box is about, rather than the usual edge. */
  tone?: (text: string) => string
  /** The title's own colour, when it says more than the border does. */
  title?: (text: string) => string
  /** Lay the box on the panel surface. Off for a card drawn into a pane. */
  surface?: boolean
}

/**
 * A panel: a border, a title, and rows on the panel's own surface.
 *
 * Everything inside it swallows clicks it does not use, so a click inside a
 * panel can never land on the window underneath.
 */
export function box(
  title: string,
  inner: readonly { text: string; hits: Hit[] }[],
  width: number,
  skin: Skin,
  opts: BoxOptions = {},
): Drawn {
  const edge = opts.tone ?? skin.edge
  const room = width - 2
  const head = ` ${title} `
  const corner = opts.corner ? ` ${opts.corner} ` : ''
  const run = Math.max(0, room - 1 - widthOf(head) - widthOf(corner) - 1)
  const titled = opts.title ?? skin.you
  const lay = opts.surface === false ? (row: string) => row : skin.surface
  const top = `${edge('╭─')}${titled(head)}${edge('─'.repeat(run))}${skin.hint(corner)}${edge('─╮')}`

  const rows = [lay(top)]
  const hits: Hit[] = []
  for (const row of inner) {
    rows.push(lay(`${edge('│')}${fit(row.text, room)}${edge('│')}`))
    hits.push(...shift(row.hits, rows.length - 1, 1))
  }
  rows.push(lay(edge(`╰${'─'.repeat(room)}╯`)))
  const cover = rows.map((_, i) => rowHit(i, width, { kind: 'inert' }))
  return { rows, hits: [...cover, ...hits] }
}

/**
 * Lay one region over another.
 *
 * `modal` fades what is underneath (`skin.fade`: each colour kept where the
 * terminal's ground is known, one grey where it is not) and turns all of it
 * into "close the panel", which is what a click outside a dialog means
 * everywhere else.
 */
export function overlay(
  base: Drawn,
  top: Drawn,
  at: { row: number; col: number },
  width: number,
  skin: Skin,
  modal: boolean,
): Drawn {
  const rows = modal ? base.rows.map((row) => skin.fade(row)) : [...base.rows]
  const topWidth = Math.max(0, ...top.rows.map((row) => widthOf(row)))
  top.rows.forEach((row, i) => {
    const r = at.row + i
    if (r < 0 || r >= rows.length) return
    rows[r] = compositeTuiLine(rows[r] ?? '', row, at.col, topWidth, width)
  })
  const under = modal
    ? base.rows.map((_, i) => rowHit(i, width, { kind: 'dismiss' }))
    : uncovered(base.hits, { row: at.row, col: at.col, rows: top.rows.length, cols: topWidth })
  // The regions are the base's: what floats over it — a toast, a panel, a menu
  // — is a box and never a region somebody scrolls, and a region under a panel
  // is one nothing can reach, because the panel took its hits.
  return { rows, regions: base.regions, hits: [...under, ...shift(top.hits, at.row, at.col)] }
}

/**
 * What is still clickable once a region is laid over it: a control hidden
 * under a popup cannot be pressed, and one half-covered keeps the half you can
 * see.
 */
function uncovered(
  hits: readonly Hit[],
  cover: { row: number; col: number; rows: number; cols: number },
): Hit[] {
  const out: Hit[] = []
  const last = cover.col + cover.cols - 1
  for (const hit of hits) {
    if (
      hit.row < cover.row ||
      hit.row >= cover.row + cover.rows ||
      hit.to < cover.col ||
      hit.from > last
    ) {
      out.push(hit)
      continue
    }
    if (hit.from < cover.col) out.push({ ...hit, to: cover.col - 1 })
    if (hit.to > last) out.push({ ...hit, from: last + 1 })
  }
  return out
}

/**
 * Exactly `width` visible columns: cut if longer, padded if shorter.
 *
 * Measured once where the row already fits, which is nearly every row of
 * nearly every frame — a row that was not cut is still as wide as it was, and
 * asking again was asking the dearest question in the frame twice. Only a row
 * that lost its tail is measured a second time, because only then is the
 * answer a different string's.
 */
export function fit(text: string, width: number): string {
  const was = widthOf(text)
  if (was === width) return text
  if (was < width) return text + ' '.repeat(width - was)
  const short = cut(text, width)
  return short + ' '.repeat(Math.max(0, width - widthOf(short)))
}

/**
 * Cut to a width. Truncation closes any colour it cut through with a reset,
 * which is right for a painted row and a stray escape code in a plain one — so
 * a row that had no colour going in has none coming out.
 */
function cut(text: string, width: number): string {
  const short = truncateToWidth(text, width, '')
  return text.includes('\x1b') ? short : stripTerminalSequences(short)
}
