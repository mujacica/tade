// What the window draws, as a picture anybody can look at.
//
// The window's own rows are ANSI; a README, a pull request and a web page take
// images. This turns the one into the other without a screenshot being taken
// by hand: every picture in the README is drawn from the same scenarios the
// golden tests protect, so a change to how Tade looks changes the pictures too
// and `pnpm screens --assets` is all it takes.
//
// SVG rather than PNG or GIF, for three reasons: text stays text, so it can be
// searched and read by a screen reader; a screen is a few tens of kilobytes
// instead of a few hundred; and an animation is a stylesheet rather than a
// video codec, which is what lets a short demo live in a repository.

import { fontFaces, MONO, SYMBOLS, Usage } from './fonts.ts'
import { type Cell, EMPTY, type Grid, paintOf, THEME, type Theme } from './terminal.ts'

export type { Cell, Grid } from './terminal.ts'

export interface Box {
  top?: number
  left?: number
  width?: number
  height?: number
}

/** A rectangle of the screen: what a feature's picture usually wants. */
export function cropGrid(grid: Grid, box: Box): Grid {
  const top = box.top ?? 0
  const left = box.left ?? 0
  const height = box.height ?? grid.length - top
  const width = box.width ?? (grid[0]?.length ?? 0) - left
  const out: Grid = []
  for (let y = top; y < top + height; y++) {
    const row = grid[y] ?? []
    const cells: Cell[] = []
    for (let x = left; x < left + width; x++) cells.push(row[x] ?? { ...EMPTY })
    out.push(cells)
  }
  return out
}

// Geometry. The cell is 8.4 × 17 at a 14px font: JetBrains Mono's advance is
// 0.6 of its size, and the font goes in the picture (`fonts.ts`), so a column
// is where it was drawn in every browser. Every run is still drawn with
// `textLength`, for what neither of its faces has — an emoji, a CJK glyph —
// which the viewer's own font draws at a width of its own.
const CW = 8.4
const CH = 17
const FONT = 14
// Where Ghostty puts the baseline: the font's ascent and descent (1.02 and
// 0.3 of its size) centred in the cell, so a row's letters sit in its middle.
const BASELINE = 13.54
const PAD = 12
const BAR = 28
/**
 * The terminal's face: the one each picture carries, then its symbols, then
 * the viewer's own for anything neither has.
 */
export const FONT_STACK = `'${MONO}','${SYMBOLS}',monospace`
/**
 * The window's bar is the system's, as Ghostty's is on a Mac: a caption is one
 * line centred on it, so the viewer's own sans serif cannot put it out of line.
 */
export const CAPTION_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Ubuntu,Cantarell,'Helvetica Neue',sans-serif"

export interface ShotOptions {
  /** The caption in the title bar. Left out, the frame has no title bar. */
  title?: string
  /**
   * The terminal these are pictures of: its ink, its ground, its sixteen
   * named colours and the window around it. One theme for the whole picture,
   * because a cell that paints nothing is painted from it.
   */
  theme?: Theme
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Text going inside an attribute's quotes. A `"` left bare there ends the
 * attribute early, the SVG stops being XML, and an `<img>` of it shows
 * nothing at all. Text between tags needs only `escapeXml`, which keeps its
 * quotes as they are.
 */
export const escapeAttribute = (text: string) =>
  escapeXml(text).replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** A comment may not hold `--`, so a run of hyphens is spaced out. */
const commented = (text: string) => escapeXml(text).replace(/-(?=-)/g, '- ')

/**
 * A coordinate, short enough to repeat ten thousand times.
 *
 * Rounded rather than trimmed: `12 + 72 * 8.4` is `621.0000000000001`, which
 * is not an integer, and trimming the zeros off `"621.00"` leaves `"621."` —
 * a number no renderer accepts, so the line it was on is silently not drawn.
 * That is how the right-hand border of a card went missing from a picture
 * while every test passed.
 */
const round = (n: number) => `${Math.round(n * 100) / 100}`

/** The middle of the nearest pixel, for a line a pixel wide. */
const crisp = (n: number) => Math.round(n - 0.5) + 0.5

/**
 * A cell with its colours worked out: ink that is never nothing, and a ground
 * that is nothing only where the terminal's own shows through.
 *
 * Worked out once, here, rather than at each of the four places that draw:
 * dim and reverse change both ends of a cell, so a run merged on what the
 * codes said and painted with what they mean would come apart.
 */
interface Painted {
  cell: Cell
  ink: string
  ground: string | null
}

type Paper = Painted[][]

const paper = (grid: Grid, theme: Theme): Paper =>
  grid.map((row) => row.map((cell) => ({ cell, ...paintOf(cell, theme) })))

function sameStyle(a: Painted, b: Painted): boolean {
  return (
    a.ink === b.ink &&
    a.cell.bold === b.cell.bold &&
    a.cell.italic === b.cell.italic &&
    a.cell.underline === b.cell.underline
  )
}

/**
 * The block elements, as the fraction of a cell each one fills.
 *
 * They are drawn as rectangles rather than letters because a block glyph fills
 * its font's em box, and a terminal's line is taller than that: left to the
 * font, every divider, scrollbar and selection band in the window comes out as
 * a dotted line with the gap between rows showing through. As rectangles they
 * are what they are in a terminal — and a column of them is one rectangle,
 * which is smaller than a hundred letters.
 */
const BLOCKS: Record<string, [x0: number, y0: number, x1: number, y1: number, alpha?: number]> = {
  '\u2588': [0, 0, 1, 1], // █ full
  '\u2580': [0, 0, 1, 0.5], // ▀ upper half
  '\u2584': [0, 0.5, 1, 1], // ▄ lower half
  '\u258c': [0, 0, 0.5, 1], // ▌ left half
  '\u2590': [0.5, 0, 1, 1], // ▐ right half
  '\u258f': [0, 0, 0.125, 1], // ▏ left eighth
  '\u258e': [0, 0, 0.25, 1],
  '\u258d': [0, 0, 0.375, 1],
  '\u258b': [0, 0, 0.625, 1],
  '\u258a': [0, 0, 0.75, 1],
  '\u2589': [0, 0, 0.875, 1],
  '\u2595': [0.875, 0, 1, 1], // ▕ right eighth
  '\u2581': [0, 0.875, 1, 1], // ▁ lower eighth, up to ▇
  '\u2582': [0, 0.75, 1, 1],
  '\u2583': [0, 0.625, 1, 1],
  '\u2585': [0, 0.375, 1, 1],
  '\u2586': [0, 0.25, 1, 1],
  '\u2587': [0, 0.125, 1, 1],
  '\u2596': [0, 0.5, 0.5, 1], // ▖ quadrants: lower left, lower right, upper left, upper right
  '\u2597': [0.5, 0.5, 1, 1],
  '\u2598': [0, 0, 0.5, 0.5],
  '\u259d': [0.5, 0, 1, 0.5],
  '\u2591': [0, 0, 1, 1, 0.25], // ░ ▒ ▓ shades
  '\u2592': [0, 0, 1, 1, 0.5],
  '\u2593': [0, 0, 1, 1, 0.75],
}

/**
 * The box-drawing characters, as which arms they have and how heavy each is.
 *
 * They are drawn as lines rather than letters for the same reason the blocks
 * are drawn as rectangles, and one more: a renderer whose monospace font puts
 * a box character in a wider cell than the rest pushes the whole rule sideways,
 * and a frame drawn a third of a cell out of place is the one thing that makes
 * a picture of a terminal look fake. As lines they meet exactly.
 */
const RULES: Record<string, { u?: number; r?: number; d?: number; l?: number; round?: true }> = {
  '\u2500': { l: 1, r: 1 }, // ─
  '\u2501': { l: 2, r: 2 }, // ━
  '\u2502': { u: 1, d: 1 }, // │
  '\u2503': { u: 2, d: 2 }, // ┃
  '\u256d': { r: 1, d: 1, round: true }, // ╭
  '\u256e': { l: 1, d: 1, round: true }, // ╮
  '\u2570': { u: 1, r: 1, round: true }, // ╰
  '\u256f': { u: 1, l: 1, round: true }, // ╯
  '\u250f': { r: 2, d: 2 }, // ┏
  '\u2513': { l: 2, d: 2 }, // ┓
  '\u2517': { u: 2, r: 2 }, // ┗
  '\u251b': { u: 2, l: 2 }, // ┛
  '\u252c': { l: 1, r: 1, d: 1 }, // ┬
  '\u2534': { l: 1, r: 1, u: 1 }, // ┴
  '\u251c': { u: 1, d: 1, r: 1 }, // ├
  '\u2524': { u: 1, d: 1, l: 1 }, // ┤
  '\u253c': { u: 1, d: 1, l: 1, r: 1 }, // ┼
}

const WEIGHT = [0, 1.1, 2]

/** Every rule in the grid: runs merged along their own direction, corners drawn where they turn. */
function rules(paper: Paper, originX: number, originY: number): string[] {
  const out: string[] = []
  const done = new Set<string>()
  const at = (x: number, y: number) => {
    const here = paper[y]?.[x]
    const rule = here ? RULES[here.cell.ch] : undefined
    return here && rule ? { here, rule } : null
  }
  const line = (x1: number, y1: number, x2: number, y2: number, width: number, fill: string) =>
    out.push(
      `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="${fill}" stroke-width="${width}"/>`,
    )
  for (let y = 0; y < paper.length; y++) {
    const row = paper[y] ?? []
    for (let x = 0; x < row.length; x++) {
      const found = at(x, y)
      if (!found || done.has(`${x},${y}`)) continue
      const { here, rule } = found
      const fill = here.ink
      const left = originX + x * CW
      const top = originY + y * CH
      // A rule runs down the middle of its cells, and a cell is 8.4 wide, so
      // that middle lands wherever it lands — half over one pixel and half
      // over the next, which a renderer draws as two grey ones. Pulled to the
      // middle of a pixel it is one clean line instead, and moving it by less
      // than half a pixel cannot put it in the wrong column. The corners are
      // pulled with it, or they would meet the line a hair off.
      const cx = crisp(left + CW / 2)
      const cy = crisp(top + CH / 2)
      // A straight run — the rules the window is mostly made of — is one line
      // however long it is.
      const straight = (along: 'x' | 'y') => {
        let end = along === 'x' ? x : y
        for (;;) {
          const next = along === 'x' ? at(end + 1, y) : at(x, end + 1)
          if (!next || next.here.cell.ch !== here.cell.ch || next.here.ink !== here.ink) break
          end++
          done.add(along === 'x' ? `${end},${y}` : `${x},${end}`)
        }
        return end
      }
      if (rule.l && rule.r && !rule.u && !rule.d) {
        const end = straight('x')
        line(left, cy, originX + (end + 1) * CW, cy, WEIGHT[rule.r] ?? 1, fill)
        continue
      }
      if (rule.u && rule.d && !rule.l && !rule.r) {
        const end = straight('y')
        line(cx, top, cx, originY + (end + 1) * CH, WEIGHT[rule.d] ?? 1, fill)
        continue
      }
      const width = WEIGHT[Math.max(rule.u ?? 0, rule.d ?? 0, rule.l ?? 0, rule.r ?? 0)] ?? 1
      if (rule.round) {
        // A corner that turns: its two arm ends, joined by one curve through
        // the middle of the cell.
        const ends: [number, number][] = []
        if (rule.u) ends.push([cx, top])
        if (rule.d) ends.push([cx, top + CH])
        if (rule.l) ends.push([left, cy])
        if (rule.r) ends.push([originX + (x + 1) * CW, cy])
        const [from, to] = ends
        if (from && to) {
          out.push(
            `<path d="M${round(from[0])} ${round(from[1])}Q${round(cx)} ${round(cy)} ${round(to[0])} ${round(to[1])}" fill="none" stroke="${fill}" stroke-width="${width}"/>`,
          )
          continue
        }
      }
      if (rule.l) line(left, cy, cx, cy, WEIGHT[rule.l] ?? 1, fill)
      if (rule.r) line(cx, cy, originX + (x + 1) * CW, cy, WEIGHT[rule.r] ?? 1, fill)
      if (rule.u) line(cx, top, cx, cy, WEIGHT[rule.u] ?? 1, fill)
      if (rule.d) line(cx, cy, cx, top + CH, WEIGHT[rule.d] ?? 1, fill)
    }
  }
  return out
}

/**
 * Every block element in the grid, joined into as few rectangles as it takes.
 *
 * A block is joined to its neighbour only along the side it fills: a full block
 * to the one beside it and the one under it, a half-height one only sideways, a
 * one-eighth-wide divider only downwards. Left as one rectangle per cell they
 * are all correct and all wrong — the seam between two rectangles that touch
 * shows as a hairline, which turns a meter into a picket fence.
 */
function blocks(paper: Paper, originX: number, originY: number): string[] {
  const out: string[] = []
  const cols = paper[0]?.length ?? 0
  const done = new Set<string>()
  const same = (x: number, y: number, ch: string, ink: string) => {
    const here = paper[y]?.[x]
    return !!here && here.cell.ch === ch && here.ink === ink && !done.has(`${x},${y}`)
  }
  for (let y = 0; y < paper.length; y++) {
    for (let x = 0; x < cols; x++) {
      const here = paper[y]?.[x]
      const box = here ? BLOCKS[here.cell.ch] : undefined
      if (!here || !box || done.has(`${x},${y}`)) continue
      const [x0, y0, x1, y1, alpha] = box
      let lastX = x
      if (x1 - x0 === 1) while (same(lastX + 1, y, here.cell.ch, here.ink)) lastX++
      let lastY = y
      if (y1 - y0 === 1) {
        for (;;) {
          let whole = true
          for (let at = x; at <= lastX; at++) whole &&= same(at, lastY + 1, here.cell.ch, here.ink)
          if (!whole) break
          lastY++
        }
      }
      for (let atY = y; atY <= lastY; atY++)
        for (let atX = x; atX <= lastX; atX++) done.add(`${atX},${atY}`)
      const left = originX + (x + x0) * CW
      const top = originY + (y + y0) * CH
      out.push(
        `<rect x="${round(left)}" y="${round(top)}" width="${round((lastX - x + (x1 - x0)) * CW)}" height="${round((lastY - y + (y1 - y0)) * CH)}" fill="${here.ink}"${alpha ? ` opacity="${alpha}"` : ''}/>`,
      )
    }
  }
  return out
}

/** Whether a character is one of the braille patterns, which the spinners are made of. */
const braille = (ch: string) => ch >= '\u2800' && ch <= '\u28ff'

/**
 * Every braille pattern in the grid, as its dots.
 *
 * Ghostty draws these itself rather than asking a font, and they are what a
 * working agent's spinner is made of: left to the viewer's font they come out
 * at its size and its spacing, or as a box where it has none. Here they are a
 * two-by-four grid of dots in the cell, the bits of the code point saying which.
 */
function dots(paper: Paper, originX: number, originY: number): string[] {
  const out: string[] = []
  // Bit by bit: the left column top to bottom for the first three, then the
  // right; the fourth row is the last two bits.
  const places: [number, number][] = [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 1],
    [1, 2],
    [0, 3],
    [1, 3],
  ]
  const size = Math.round(CW * 0.25 * 100) / 100
  for (let y = 0; y < paper.length; y++) {
    const row = paper[y] ?? []
    for (let x = 0; x < row.length; x++) {
      const here = row[x]
      if (!here || !braille(here.cell.ch)) continue
      const bits = (here.cell.ch.codePointAt(0) ?? 0x2800) - 0x2800
      places.forEach(([column, line], bit) => {
        if (!(bits & (1 << bit))) return
        const cx = originX + x * CW + CW * (column === 0 ? 0.3 : 0.7)
        const cy = originY + y * CH + CH * (0.2 + line * 0.2)
        out.push(
          `<rect x="${round(cx - size / 2)}" y="${round(cy - size / 2)}" width="${size}" height="${size}" fill="${here.ink}"/>`,
        )
      })
    }
  }
  return out
}

/** The painted grounds of one row, merged into as few rectangles as it takes. */
function grounds(row: readonly Painted[], y: number, originX: number, originY: number): string[] {
  const out: string[] = []
  let x = 0
  while (x < row.length) {
    const ground = row[x]?.ground ?? null
    if (ground === null) {
      x++
      continue
    }
    let end = x
    while (end + 1 < row.length && row[end + 1]?.ground === ground) end++
    const left = originX + x * CW
    const top = originY + y * CH
    out.push(
      `<rect x="${round(left)}" y="${round(top)}" width="${round((end - x + 1) * CW)}" height="${CH}" fill="${ground}"/>`,
    )
    x = end + 1
  }
  return out
}

/** The letters of one row, merged into as few runs as it takes. */
function letters(
  row: readonly Painted[],
  y: number,
  originX: number,
  originY: number,
  usage: Usage,
): string[] {
  const out: string[] = []
  const baseline = originY + y * CH + BASELINE
  let x = 0
  while (x < row.length) {
    const here = row[x]
    if (!here || here.cell.ch === ' ' || here.cell.ch === '') {
      x++
      continue
    }
    if (BLOCKS[here.cell.ch] || RULES[here.cell.ch] || braille(here.cell.ch)) {
      x++
      continue
    }
    let end = x
    let columns = here.cell.width
    while (end + 1 < row.length) {
      const next = row[end + 1]
      if (!next) break
      const ch = next.cell.ch
      // The second column of a wide glyph carries nothing and belongs to the
      // run the glyph started, so the columns keep counting and the letters
      // do not.
      if (next.cell.width === 0) {
        end++
        continue
      }
      if (ch === ' ' || ch === '' || BLOCKS[ch] || RULES[ch] || braille(ch)) break
      if (!sameStyle(here, next)) break
      end++
      columns += next.cell.width
    }
    const text = row
      .slice(x, end + 1)
      .map((one) => one.cell.ch)
      .join('')
    // Bold and italic together are the italic face made bold, as Ghostty
    // makes them (`font-synthetic-style`): the picture carries no fourth face.
    usage.add(text, here.cell.italic ? 'italic' : here.cell.bold ? 'bold' : 'regular')
    const attrs = [
      `x="${round(originX + x * CW)}"`,
      `y="${round(baseline)}"`,
      `textLength="${round(columns * CW)}"`,
      // Glyphs as well as gaps, so a box-drawing character that a renderer's
      // fallback font makes wider than a cell is squeezed back into its column
      // instead of pushing the rest of the line sideways.
      'lengthAdjust="spacingAndGlyphs"',
      // Always, and never inherited: text that paints no colour of its own is
      // the terminal's default ink, and a picture with no default paints it
      // black — which is how a whole agent transcript went invisible on the
      // window's own ground.
      `fill="${here.ink}"`,
    ]
    if (here.cell.bold) attrs.push('font-weight="700"')
    if (here.cell.italic) attrs.push('font-style="italic"')
    if (here.cell.underline) attrs.push('text-decoration="underline"')
    out.push(`<text ${attrs.join(' ')}>${escapeXml(text)}</text>`)
    x = end + 1
  }
  return out
}

/**
 * One picture of a screen: the grounds, then the letters, in a window frame —
 * and every character it set in each face, for the fonts the picture carries.
 */
function body(grid: Grid, originX: number, originY: number, theme: Theme, usage: Usage): string {
  const sheet = paper(grid, theme)
  const parts: string[] = []
  for (let y = 0; y < sheet.length; y++) parts.push(...grounds(sheet[y] ?? [], y, originX, originY))
  parts.push(
    ...blocks(sheet, originX, originY),
    ...rules(sheet, originX, originY),
    ...dots(sheet, originX, originY),
  )
  for (let y = 0; y < sheet.length; y++)
    parts.push(...letters(sheet[y] ?? [], y, originX, originY, usage))
  return parts.join('')
}

interface Chrome {
  width: number
  height: number
  originX: number
  originY: number
  head: string
}

function chrome(grid: Grid, opts: ShotOptions): Chrome {
  const theme = opts.theme ?? THEME
  const cols = grid[0]?.length ?? 0
  const rows = grid.length
  const bar = opts.title === undefined ? 0 : BAR
  const width = cols * CW + PAD * 2
  const height = rows * CH + PAD * 2 + bar
  const caption =
    opts.title === undefined
      ? ''
      : `${lights(theme)}<text x="${round(width / 2)}" y="${BAR / 2 + 4}" fill="${theme.caption}" font-family="${CAPTION_STACK}" font-size="12" font-weight="600" text-anchor="middle">${escapeXml(opts.title)}</text>`
  // A rim half a pixel in, so its line is a whole pixel inside the picture.
  const rim =
    theme.rim === undefined
      ? ''
      : `<rect x="0.5" y="0.5" width="${round(width - 1)}" height="${round(height - 1)}" rx="9.5" fill="none" stroke="${theme.rim}"/>`
  const head =
    `<rect width="${round(width)}" height="${round(height)}" rx="10" fill="${theme.frame}"/>` +
    `<rect x="${PAD / 2}" y="${round(bar)}" width="${round(width - PAD)}" height="${round(height - bar - PAD / 2)}" rx="5" fill="${theme.background}"/>` +
    rim +
    caption
  return { width, height, originX: PAD, originY: bar + PAD / 2, head }
}

/** The window's three buttons, close first, on its bar. */
export function lights(theme: Theme = THEME): string {
  return theme.lights
    .map((fill, i) => `<circle cx="${18 + i * 20}" cy="${BAR / 2}" r="6" fill="${fill}"/>`)
    .join('')
}

const open = (width: number, height: number, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" width="${round(width)}" height="${round(height)}" font-family="${FONT_STACK}" font-size="${FONT}" role="img" aria-label="${escapeAttribute(label)}">`

/** A still of one screen. */
export function shot(grid: Grid, opts: ShotOptions = {}): string {
  const { width, height, originX, originY, head } = chrome(grid, opts)
  const theme = opts.theme ?? THEME
  const usage = new Usage()
  const drawn = body(grid, originX, originY, theme, usage)
  return `${open(width, height, opts.title ?? 'Tade')}${faces(usage)}${head}${drawn}</svg>\n`
}

/** The fonts a picture carries, as its first stylesheet: nothing where it sets no letter. */
function faces(usage: Usage): string {
  const rules = fontFaces(usage)
  return rules === '' ? '' : `<style>${rules}</style>`
}

/**
 * One screen with no window around it: its ground and what is drawn on it, a
 * margin of half a pad all round, for a picture that frames it itself — the
 * README's hero, where a terminal screen is one frame among pages
 * (`page-svg.ts`). The font is said on the group, since the picture it goes
 * in may say none.
 */
export function screen(
  grid: Grid,
  theme: Theme = THEME,
): { svg: string; width: number; height: number; usage: Usage } {
  const width = (grid[0]?.length ?? 0) * CW + PAD
  const height = grid.length * CH + PAD
  const usage = new Usage()
  const svg =
    `<g font-family="${FONT_STACK}" font-size="${FONT}">` +
    `<rect width="${round(width)}" height="${round(height)}" rx="5" fill="${theme.background}"/>` +
    `${body(grid, PAD / 2, PAD / 2, theme, usage)}</g>`
  return { svg, width, height, usage }
}

export interface Shot {
  grid: Grid
  /** How long it stays, in seconds. */
  hold: number
  /** What it is, for anyone reading the source. */
  about?: string
}

/**
 * A short demo: several screens, one after another, forever.
 *
 * A stylesheet rather than a video — which is what an `<img>` in a README can
 * play without a plugin, at a tenth of a GIF's weight, and what a reader with
 * animation turned off is spared.
 */
export function reel(shots: readonly Shot[], opts: ShotOptions = {}): string {
  const first = shots[0]
  if (!first) throw new Error('a reel needs at least one frame')
  const { width, height, originX, originY, head } = chrome(first.grid, opts)
  const theme = opts.theme ?? THEME
  const usage = new Usage()
  const frames = shots.map((one, i) =>
    framed(i, body(one.grid, originX, originY, theme, usage), one.about),
  )
  return `${open(width, height, opts.title ?? 'Tade')}<style>${fontFaces(usage)}${cuts(shots.map((one) => one.hold)).join('')}</style>${head}${frames.join('')}</svg>\n`
}

/**
 * The stylesheet that shows a reel's frames one at a time, `#f0` onwards, each
 * for its hold in seconds, forever.
 *
 * Frames are stacked and shown one at a time by opacity: a cut rather than a
 * fade, so the stops either side of one are a hundredth of a percent apart.
 * Everything is spelt out, 0% to 100%, because a keyframe list that starts
 * part-way through is filled in from the element's own value, and what that
 * interpolates to is a renderer's business rather than ours. Shared with the
 * away view's reel (`page-svg.ts`), which is frames of another kind cut the
 * same way.
 */
export function cuts(holds: readonly number[], inner?: string): string[] {
  const total = holds.reduce((sum, one) => sum + one, 0)
  // `inner`, where a frame holds something a renderer may paint whatever its
  // group's opacity says: WebKit draws a `<foreignObject>`'s HTML through a
  // hidden `<g>`, so that HTML is cut by its own opacity, on the same keyframes.
  const also = (i: number) => (inner === undefined ? '' : `,#f${i} ${inner}`)
  const rules: string[] = [
    inner === undefined ? '.f{opacity:0}' : `.f,.f ${inner}{opacity:0}#f0 ${inner}{opacity:1}`,
  ]
  const step = 0.01
  let at = 0
  holds.forEach((hold, i) => {
    const from = (at / total) * 100
    at += hold
    // The last frame holds to the end, so no rounding can leave a blank flash
    // between one loop and the next.
    const to = i === holds.length - 1 ? 100 : (at / total) * 100
    const stops: string[] = []
    if (from > 0) stops.push('0%{opacity:0}', `${round(from - step)}%{opacity:0}`)
    stops.push(`${round(from)}%{opacity:1}`)
    if (to < 100) stops.push(`${round(to - step)}%{opacity:1}`, `${round(to)}%{opacity:0}`)
    stops.push(`100%{opacity:${to < 100 ? 0 : 1}}`)
    rules.push(
      `#f${i}${also(i)}{animation:f${i} ${round(total)}s infinite}`,
      `@keyframes f${i}{${stops.join('')}}`,
    )
  })
  // Somebody who has asked for less movement gets the first frame and no
  // demo. Last, and naming the same ids, so it wins on order rather than on
  // `!important` — which reverses the cascade and is never needed here.
  rules.push(
    `@media (prefers-reduced-motion:reduce){${holds.map((_, i) => `#f${i}${also(i)}`).join(',')}{animation:none}}`,
  )
  return rules
}

/**
 * One frame of a reel, as the group `cuts` shows and hides.
 *
 * The attribute as well as the class, so a reader that has no stylesheets at
 * all — a thumbnailer, a PDF — shows the first frame rather than every frame at
 * once. An animation overrides both.
 */
export function framed(i: number, drawn: string, about?: string): string {
  const comment = about ? `<!-- ${commented(about)} -->` : ''
  return `${comment}<g id="f${i}" class="f"${i === 0 ? ' style="opacity:1"' : ' opacity="0"'}>${drawn}</g>`
}
