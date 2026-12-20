import { QUIET_PACE } from '@tade/core/tade-mark'
import { WORDMARK, WORDMARK_SHADES } from '../src/skin.ts'
import { colour256 } from './terminal.ts'

// The logo at the top of the README: the Tade mark, turning, beside the
// wordmark, as one SVG that animates itself.
//
// Both halves are drawn from what the program draws, never by hand. The mark is
// `@tade/core/tade-mark`'s: two squares on a diagonal, upper right and lower
// left, turning half a turn about its centre — after which it is the mark again
// — and resting between turns, slow at both ends. The wordmark is the setup
// screen's block letters (`WORDMARK`) in the five shades it is painted in
// (`WORDMARK_SHADES`), each half block a square pixel. Change either in the
// program and `pnpm screens --assets` changes the logo.
//
// A stylesheet rather than script: GitHub draws a README's SVG as an `<img>`,
// which runs no script and plays CSS. Somebody who asked for less movement gets
// the logo at rest. Two of it, because a README is read on a dark page and on
// a white one, and an amber pale enough to glow on the one is gone on the
// other: the README picks with `<picture>` and `prefers-color-scheme`.

/** How a logo is painted: the wordmark's five shades, crown first, and the mark's. */
export interface LogoInk {
  shades: readonly number[]
  mark: number
}

/** On a dark page: the setup screen's own shades, and the corner mark's amber. */
export const DARK_LOGO: LogoInk = { shades: WORDMARK_SHADES, mark: WORDMARK_SHADES[2] ?? 214 }

/**
 * On a white page the crown's pale amber is invisible, so the same ramp is
 * walked the other way down the colour cube: amber at the crown, darkening to
 * a brown that reads on white, and the mark in the deeper amber.
 */
export const LIGHT_LOGO: LogoInk = { shades: [214, 208, 202, 166, 130], mark: 208 }

/**
 * How the mark moves here: the empty pane's turn, with a shorter rest — a page
 * is looked at for seconds, and a mark that waits five of them before moving
 * reads as a still.
 */
export const LOGO_PACE = { restMs: 2_400, turnMs: QUIET_PACE.turnMs }

/** One half block, in pixels: a terminal cell is one wide and two of these tall. */
const U = 6
const MARGIN = 6
const GAP = 22

const round = (n: number) => `${Math.round(n * 100) / 100}`

/** The wordmark's lit half-cells as rectangles, one run per row of half-cells. */
function letters(ink: LogoInk, left: number, top: number): string[] {
  const out: string[] = []
  WORDMARK.forEach((line, row) => {
    const fill = colour256(ink.shades[row] ?? ink.mark)
    const cells = [...line]
    for (const half of [0, 1] as const) {
      const lit = (ch: string | undefined) =>
        ch === '\u2588' || (half === 0 ? ch === '\u2580' : ch === '\u2584')
      let x = 0
      while (x < cells.length) {
        if (!lit(cells[x])) {
          x++
          continue
        }
        let end = x
        while (lit(cells[end + 1])) end++
        out.push(
          `<rect x="${round(left + x * U)}" y="${round(top + (row * 2 + half) * U)}" width="${round((end - x + 1) * U)}" height="${U}" fill="${fill}"/>`,
        )
        x = end + 1
      }
    }
  })
  return out
}

/** Which letter of TADE a wordmark column is in, by the gaps between them. */
const letterAt = (column: number) => Math.floor(column / 10)

/** The logo, painted with `ink`: an SVG file's whole text. */
export function logo(ink: LogoInk, label = 'Tade'): string {
  const rows = WORDMARK.length * 2
  const cols = Math.max(...WORDMARK.map((line) => [...line].length))
  // The mark is as tall as the wordmark at rest, and turns in a square whose
  // side is its diagonal.
  const side = (rows * U) / 2
  // Even, so the centre — and every square and letter measured from it — is
  // on a whole pixel: a rectangle on a half one is drawn with a seam beside it.
  const room = 2 * Math.ceil(side * Math.SQRT2)
  const height = room + MARGIN * 2
  const width = MARGIN + room + GAP + cols * U + MARGIN
  const cx = MARGIN + room / 2
  const cy = height / 2
  const top = cy - side
  const left = MARGIN + room + GAP
  const fill = colour256(ink.mark)
  const cycle = LOGO_PACE.restMs + LOGO_PACE.turnMs
  const rest = (LOGO_PACE.restMs / cycle) * 100
  const rects = letters(ink, left, top)
  // The letters come in once, one after another, and the mark starts its
  // first turn soon after: a still logo that moves only on arrival and then
  // now and then.
  const byLetter = new Map<number, string[]>()
  for (const rect of rects) {
    const x = Number(rect.match(/x="([\d.]+)"/)?.[1] ?? 0)
    const at = letterAt(Math.floor((x - left) / U))
    byLetter.set(at, [...(byLetter.get(at) ?? []), rect])
  }
  const style = [
    `.m{transform-origin:${round(cx)}px ${round(cy)}px;animation:t ${cycle}ms infinite ${-LOGO_PACE.restMs + 900}ms}`,
    `@keyframes t{0%{transform:rotate(0)}${round(rest)}%{transform:rotate(0);animation-timing-function:cubic-bezier(.45,0,.55,1)}100%{transform:rotate(180deg)}}`,
    '.l{animation:i 600ms cubic-bezier(.2,.7,.3,1) both}',
    ...[...byLetter.keys()].map((i) => `.l${i}{animation-delay:${120 * i}ms}`),
    `@keyframes i{0%{opacity:0;transform:translateY(${U * 2}px)}100%{opacity:1;transform:none}}`,
    '@media (prefers-reduced-motion:reduce){.m,.l{animation:none}}',
  ].join('')
  const mark =
    `<rect x="${round(cx)}" y="${round(cy - side)}" width="${round(side)}" height="${round(side)}" fill="${fill}"/>` +
    `<rect x="${round(cx - side)}" y="${round(cy)}" width="${round(side)}" height="${round(side)}" fill="${fill}"/>`
  const word = [...byLetter.entries()]
    .map(([i, parts]) => `<g class="l l${i}">${parts.join('')}</g>`)
    .join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${round(height)}" width="${width}" height="${round(height)}" role="img" aria-label="${label}">` +
    `<style>${style}</style>` +
    `<g class="m">${mark}</g><g shape-rendering="crispEdges">${word}</g></svg>\n`
  )
}
