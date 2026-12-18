// The window behind a panel, faded toward the terminal's ground with each
// colour kept.
//
// Behind a modal panel the window is there but not asking for anything. In the
// 256 colours the only way to say that is to strip every row and paint it in
// one grey (`skin.faded`), which on Ghostty's ground turns the window into a
// flat smear. Where the terminal has said its ground and text and takes 24-bit
// colour (`skinFor`'s derived palette), each cell keeps its own colour instead,
// taken most of the way to the ground: the amber is still the amber and a red
// is still a red, the window stays recognisable, and the panel still owns the
// eye. The 256 keep `skin.faded`; this is only ever reached from a derived skin.
//
// Pure, like the rest of the drawing: no clock, no I/O, nothing async.

import { stripTerminalSequences } from '@earendil-works/pi-tui/dist/utils.js'

/** A colour as red, green and blue. */
type Rgb = readonly [number, number, number]

/**
 * How much of each colour shows through: 38%, the share the spike's mockup
 * (`03-ghostty-extras.html`) was drawn with — the amber at `#7a5e20` on
 * `#282c34`. Low enough that nothing behind reads as live, high enough that
 * every hue is still told apart.
 */
export const SHOWN = 0.38

/**
 * The sixteen a terminal's theme names for itself, as xterm draws them. They
 * are the theme's own and nothing here can ask what it chose, so a lane's
 * `31` red is faded as xterm's red — the hue is what has to survive, and it
 * does whichever red the theme picked.
 */
const SIXTEEN: readonly Rgb[] = [
  [0, 0, 0],
  [205, 0, 0],
  [0, 205, 0],
  [205, 205, 0],
  [0, 0, 238],
  [205, 0, 205],
  [0, 205, 205],
  [229, 229, 229],
  [127, 127, 127],
  [255, 0, 0],
  [0, 255, 0],
  [255, 255, 0],
  [92, 92, 255],
  [255, 0, 255],
  [0, 255, 255],
  [255, 255, 255],
]

/** What a cell is painted with: colours as given (null for the terminal's own), and the two that move them. */
interface Pen {
  fg: Rgb | null
  bg: Rgb | null
  inverse: boolean
  hidden: boolean
}

const fresh = (): Pen => ({ fg: null, bg: null, inverse: false, hidden: false })

const ESC = '\x1b'
const RESET = `${ESC}[0m`

/** One channel, read off a parameter: a whole number in range, or nothing. */
function channel(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null
}

/**
 * The colour an extended `38`/`48`/`58` names, and how many parameters after
 * the introducer it took: `5;n` for one of the 256, `2;r;g;b` for 24-bit.
 * Anything else is no colour, and takes the one parameter that said which.
 */
function extended(
  rest: readonly string[],
  of256: (n: number) => Rgb,
): { colour: Rgb | null; took: number } {
  const kind = rest[0]
  if (kind === '5') {
    const n = channel(rest[1])
    return { colour: n === null ? null : n < 16 ? (SIXTEEN[n] ?? null) : of256(n), took: 2 }
  }
  if (kind === '2') {
    const [r, g, b] = [channel(rest[1]), channel(rest[2]), channel(rest[3])]
    return { colour: r === null || g === null || b === null ? null : [r, g, b], took: 4 }
  }
  return { colour: null, took: 1 }
}

/**
 * Change the pen by one SGR's parameters. Only what moves a cell's colour is
 * read — the colours themselves, inverse and hidden; weight, slant, underline
 * and the rest are dropped, because a bold word behind a panel would be the
 * one thing there still asking to be read, and an underlined link the one
 * thing still looking like it could be pressed.
 */
function apply(pen: Pen, body: string, of256: (n: number) => Rgb): void {
  const params = body.split(';')
  for (let i = 0; i < params.length; i++) {
    const param = params[i] ?? ''
    // The colon spelling, `38:2::r:g:b` or `38:5:n`, carries a colour in one
    // parameter; the optional colour-space slot is the one extra.
    if (param.includes(':')) {
      const [head, ...sub] = param.split(':')
      if (head !== '38' && head !== '48') continue
      const spaced = sub[0] === '2' && sub.length >= 5 ? ['2', ...sub.slice(2)] : sub
      const { colour } = extended(spaced, of256)
      if (head === '38') pen.fg = colour
      else pen.bg = colour
      continue
    }
    const n = param === '' ? 0 : Number(param)
    if (n === 0) Object.assign(pen, fresh())
    else if (n === 7) pen.inverse = true
    else if (n === 27) pen.inverse = false
    else if (n === 8) pen.hidden = true
    else if (n === 28) pen.hidden = false
    else if (n >= 30 && n <= 37) pen.fg = SIXTEEN[n - 30] ?? null
    else if (n >= 90 && n <= 97) pen.fg = SIXTEEN[n - 82] ?? null
    else if (n === 39) pen.fg = null
    else if (n >= 40 && n <= 47) pen.bg = SIXTEEN[n - 40] ?? null
    else if (n >= 100 && n <= 107) pen.bg = SIXTEEN[n - 92] ?? null
    else if (n === 49) pen.bg = null
    else if (n === 38 || n === 48 || n === 58) {
      const { colour, took } = extended(params.slice(i + 1), of256)
      if (n === 38) pen.fg = colour
      else if (n === 48) pen.bg = colour
      i += took
    }
  }
}

/** Where an escape sequence that starts at `at` ends: the index just past it. */
function pastSequence(row: string, at: number): number {
  const kind = row[at + 1]
  if (kind === '[') {
    let i = at + 2
    while (i < row.length) {
      const code = row.charCodeAt(i)
      if (code >= 0x40 && code <= 0x7e) return i + 1
      i++
    }
    return row.length
  }
  // OSC, DCS, APC, PM and SOS run to a bell or a string terminator: a link, a
  // pointer shape, pi-tui's cursor marker.
  if (kind === ']' || kind === 'P' || kind === '_' || kind === '^' || kind === 'X') {
    let i = at + 2
    while (i < row.length) {
      if (row[i] === '\x07') return i + 1
      if (row[i] === ESC && row[i + 1] === '\\') return i + 2
      i++
    }
    return row.length
  }
  return Math.min(row.length, at + 2)
}

/**
 * A fader for one terminal: each row of the window behind a panel, every cell
 * in its own colour taken `SHOWN` of the way from the terminal's ground, every
 * other escape sequence gone — links, a pointer shape, a cursor marker —
 * because nothing behind a modal panel can be pressed or typed into. Text the
 * row did not colour is the terminal's text, faded the same way; a ground the
 * row did not lay stays the terminal's own. Its columns are the row's exactly.
 *
 * `of256` says what one of the 256 is (16 and up); the first sixteen are
 * xterm's (`SIXTEEN`).
 */
export function fading(ground: Rgb, text: Rgb, of256: (n: number) => Rgb): (row: string) => string {
  const mixed = new Map<number, string>()
  /** A colour taken toward the ground, as SGR's `2;r;g;b`, worked out once a colour. */
  const toward = (colour: Rgb): string => {
    const key = (colour[0] << 16) | (colour[1] << 8) | colour[2]
    let said = mixed.get(key)
    if (said === undefined) {
      const at = (i: 0 | 1 | 2) => Math.round(ground[i] + (colour[i] - ground[i]) * SHOWN)
      said = `2;${at(0)};${at(1)};${at(2)}`
      mixed.set(key, said)
    }
    return said
  }
  /** The one SGR a pen comes to once faded: never inverse, never hidden, nothing but colour. */
  const sgrOf = (pen: Pen): string => {
    let fg: Rgb = pen.fg ?? text
    let bg: Rgb | null = pen.bg
    if (pen.inverse) [fg, bg] = [bg ?? ground, fg]
    if (pen.hidden) fg = bg ?? ground
    return `${ESC}[0;38;${toward(fg)}${bg === null ? '' : `;48;${toward(bg)}`}m`
  }

  return (row) => {
    if (row === '') return ''
    const pen = fresh()
    let out = ''
    let said = ''
    let start = 0
    const flush = (end: number) => {
      if (end <= start) return
      const now = sgrOf(pen)
      if (now !== said) {
        out += now
        said = now
      }
      out += row.slice(start, end)
    }
    let i = row.indexOf(ESC)
    while (i !== -1) {
      flush(i)
      const end = pastSequence(row, i)
      if (row[i + 1] === '[' && row[end - 1] === 'm') apply(pen, row.slice(i + 2, end - 1), of256)
      start = end
      i = row.indexOf(ESC, end)
    }
    flush(row.length)
    return said === '' ? out : `${out}${RESET}`
  }
}

/** The fade where nothing can be kept: every colour stripped and the row painted in one. */
export function flattened(paint: (text: string) => string): (row: string) => string {
  return (row) => paint(stripTerminalSequences(row))
}
