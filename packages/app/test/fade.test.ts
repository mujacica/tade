import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { SHOWN } from '../src/fade.ts'
import { COLOUR, following, PLAIN, type Rgb, type Skin, skinFor } from '../src/skin.ts'
import { overlay } from '../src/ui.ts'

// The window behind a modal panel: in truecolor, on a terminal that said its
// colours, each cell keeps its own colour taken most of the way to the ground
// (`fade.ts`); in the 256, and in the pictures, the one grey it always was.

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const SGR = new RegExp(`${ESC}\\[([0-9;:]*)m`, 'g')

type Theme = { ground: Rgb; text: Rgb }
const GHOSTTY: Theme = { ground: [0x28, 0x2c, 0x34], text: [0xff, 0xff, 0xff] }
const DESIGNED: Theme = { ground: [0x1c, 0x1c, 0x1c], text: [0xee, 0xee, 0xee] }
const WHITE: Theme = { ground: [0xff, 0xff, 0xff], text: [0x00, 0x00, 0x00] }

const channels = ([r, g, b]: Rgb) => ({ r, g, b })
const TRUECOLOR = { TERM: 'xterm-256color', COLORTERM: 'truecolor' }
const skinOn = (theme: Theme): Skin =>
  skinFor(TRUECOLOR, true, { ground: channels(theme.ground), text: channels(theme.text) })

/** Each visible run of a faded row, with the 24-bit ink and ground it was painted in. */
function runs(drawn: string): { text: string; ink?: Rgb; ground?: Rgb }[] {
  const out: { text: string; ink?: Rgb; ground?: Rgb }[] = []
  let ink: Rgb | undefined
  let ground: Rgb | undefined
  let at = 0
  for (const found of drawn.matchAll(SGR)) {
    const text = drawn.slice(at, found.index)
    if (text !== '') out.push({ text, ink, ground })
    at = (found.index ?? 0) + found[0].length
    const parts = (found[1] ?? '').split(';').map(Number)
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === 0) [ink, ground] = [undefined, undefined]
      if ((parts[i] === 38 || parts[i] === 48) && parts[i + 1] === 2) {
        const rgb = [parts[i + 2], parts[i + 3], parts[i + 4]] as unknown as Rgb
        if (parts[i] === 38) ink = rgb
        else ground = rgb
        i += 4
      }
    }
  }
  const tail = drawn.slice(at)
  if (tail !== '') out.push({ text: tail, ink, ground })
  return out
}

const hex = (rgb: Rgb | undefined) =>
  rgb === undefined ? 'none' : `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`

/** The hue of a colour, in degrees round the wheel. */
function hue([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b)
  const span = max - Math.min(r, g, b)
  if (span === 0) return 0
  const turn =
    max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4
  return turn * 60
}

/** How far apart two hues are, the short way round. */
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

describe('the window behind a panel, in truecolor', () => {
  it('fades to the colours the mockup was drawn with on Ghostty', () => {
    // `03-ghostty-extras.html`: the amber at #7a5e20 and the window's own
    // text at #7a7c81, on #282c34. The ink on the amber is the palette's 233,
    // a shade off the mockup's, which drew it by hand.
    const skin = skinOn(GHOSTTY)
    const row = `plain ${ESC}[38;5;214mamber${ESC}[0m ${ESC}[48;5;214m${ESC}[38;5;233mink${ESC}[0m`
    const got = runs(skin.fade(row))
    expect(got.map((run) => [run.text, hex(run.ink), hex(run.ground)])).toEqual([
      ['plain ', '#7a7c81', 'none'],
      ['amber', '#7a5e20', 'none'],
      [' ', '#7a7c81', 'none'],
      ['ink', '#202227', '#7a5e20'],
    ])
    expect(SHOWN).toBe(0.38)
  })

  it('keeps every hue, on a dark ground and on a light one', () => {
    // The amber, the violet that waits on you, the green, the cyan, the red,
    // and a 24-bit blue a lane drew itself. On a neutral ground the mix is a
    // scaling about a grey, so the hue is the hue to within the rounding.
    const tones = [214, 176, 114, 80, 203]
    for (const theme of [DESIGNED, WHITE]) {
      const skin = skinOn(theme)
      for (const tone of tones) {
        const [faded] = runs(skin.fade(`${ESC}[38;5;${tone}mx${ESC}[0m`))
        expect(faded?.ink, `${tone} on ${hex(theme.ground)}`).toBeDefined()
        expect(
          apart(hue(faded?.ink as Rgb), hue(of256(tone))),
          `${tone} on ${hex(theme.ground)}: ${hex(faded?.ink)}`,
        ).toBeLessThan(2)
      }
      const [blue] = runs(skin.fade(`${ESC}[38;2;40;90;220mx`))
      expect(apart(hue(blue?.ink as Rgb), hue([40, 90, 220]))).toBeLessThan(2)
    }
  })

  it('takes every colour toward the ground, never past it', () => {
    for (const theme of [DESIGNED, GHOSTTY, WHITE]) {
      const [amber] = runs(skinOn(theme).fade(`${ESC}[38;5;214mx`))
      for (const i of [0, 1, 2] as const) {
        const ground = theme.ground[i]
        const was = of256(214)[i]
        const now = amber?.ink?.[i] as number
        expect(Math.abs(now - ground), hex(theme.ground)).toBeLessThanOrEqual(
          Math.abs(was - ground),
        )
        expect(Math.round(ground + (was - ground) * SHOWN)).toBe(now)
      }
    }
  })

  it("keeps the row's columns and words, and leaves nothing in it to press", () => {
    const skin = skinOn(GHOSTTY)
    const link = `${ESC}]8;;https://example.com${BEL}the link${ESC}]8;;${BEL}`
    const marker = `${ESC}_pi:c${BEL}`
    const row = `${ESC}[1;4;38;5;80m日本${ESC}[22m ${link} ${marker}${ESC}[3mslanted${ESC}[0m end`
    const faded = skin.fade(row)
    expect(visibleWidth(faded)).toBe(visibleWidth(row))
    expect(stripTerminalSequences(faded)).toBe(stripTerminalSequences(row))
    expect(faded).not.toContain(`${ESC}]`)
    expect(faded).not.toContain(`${ESC}_`)
    // Nothing but colour: no weight, no slant, no underline left to read as live.
    const bodies = [...faded.matchAll(SGR)].map(([, body]) => body ?? '')
    expect(bodies.at(-1)).toBe('0')
    for (const body of bodies.slice(0, -1)) {
      const parts = body.split(';')
      expect(parts.slice(0, 3), body).toEqual(['0', '38', '2'])
      expect([6, 10], body).toContain(parts.length)
    }
    expect(faded.endsWith(`${ESC}[0m`)).toBe(true)
  })

  it('reads the sixteen, the 256, 24-bit and the colon spelling alike', () => {
    const skin = skinOn(DESIGNED)
    const red = (row: string) => runs(skin.fade(row))[0]?.ink
    const want = runs(skin.fade(`${ESC}[38;2;205;0;0mx`))[0]?.ink
    expect(red(`${ESC}[31mx`)).toEqual(want)
    expect(red(`${ESC}[38;5;1mx`)).toEqual(want)
    expect(red(`${ESC}[38:2::205:0:0mx`)).toEqual(want)
    expect(red(`${ESC}[38:2:205:0:0mx`)).toEqual(want)
    expect(red(`${ESC}[38:5:1mx`)).toEqual(want)
    const ground = runs(skin.fade(`${ESC}[41mx`))[0]?.ground
    expect(ground).toEqual(runs(skin.fade(`${ESC}[48;2;205;0;0mx`))[0]?.ground)
    // A broken colour is no colour, and the text is the terminal's.
    const text = runs(skin.fade('x'))[0]?.ink
    expect(red(`${ESC}[38;2;999;0;0mx`)).toEqual(text)
    expect(red(`${ESC}[38;7mx`)).toEqual(text)
    // `39` and `49` put the terminal's own back.
    const back = runs(skin.fade(`${ESC}[31;41ma${ESC}[39;49mb`))
    expect(back[1]).toEqual({ text: 'b', ink: text, ground: undefined })
  })

  it('draws an inverse cell the way it showed, with no inverse left', () => {
    // The cursor block a lane draws: the text's colour as a ground, the
    // ground's as the ink, both faded.
    const skin = skinOn(GHOSTTY)
    const [cursor] = runs(skin.fade(`${ESC}[7mX${ESC}[27m`))
    expect(hex(cursor?.ground)).toBe('#7a7c81')
    expect(hex(cursor?.ink)).toBe(hex(GHOSTTY.ground))
    const [hidden] = runs(skin.fade(`${ESC}[8;48;2;0;0;0msecret`))
    expect(hidden?.ink).toEqual(hidden?.ground)
  })

  it('is the window behind a modal panel, and nothing behind a menu', () => {
    const skin = skinOn(GHOSTTY)
    const base = { rows: [`${ESC}[38;5;214mbehind${ESC}[0m`, 'second'], hits: [] }
    const panel = { rows: ['pan'], hits: [] }
    const modal = overlay(base, panel, { row: 1, col: 0 }, 6, skin, true)
    expect(modal.rows[0]).toBe(skin.fade(base.rows[0] as string))
    expect(stripTerminalSequences(modal.rows[1] as string)).toBe('panond')
    const menu = overlay(base, panel, { row: 1, col: 0 }, 6, skin, false)
    expect(menu.rows[0]).toBe(base.rows[0])
  })

  it('is followed by a skin handed out before the colours came', () => {
    let now: Skin = COLOUR
    const skin = following(() => now)
    const row = `${ESC}[38;5;214mx`
    expect(skin.fade(row)).toBe(COLOUR.fade(row))
    now = skinOn(GHOSTTY)
    expect(skin.fade(row)).toBe(now.fade(row))
  })
})

describe('the window behind a panel, where colour cannot be kept', () => {
  const row = `${ESC}[1;38;5;214mamber${ESC}[0m ${ESC}]8;;https://x${BEL}link${ESC}]8;;${BEL}`

  it('is the one grey it always was in the 256: the pictures and Terminal.app', () => {
    expect(COLOUR.fade(row)).toBe(COLOUR.faded('amber link'))
    expect(COLOUR.fade(row)).toBe(`${ESC}[38;5;239mamber link${ESC}[0m`)
    // Colours said, but no truecolor declared: the 256 still.
    const said = skinFor({ TERM: 'xterm-256color' }, true, {
      ground: channels(GHOSTTY.ground),
      text: channels(GHOSTTY.text),
    })
    expect(said.fade(row)).toBe(COLOUR.fade(row))
  })

  it("is the row's words with no colour at all", () => {
    expect(PLAIN.fade(row)).toBe('amber link')
    expect(PLAIN.fade('')).toBe('')
    expect(COLOUR.fade('')).toBe('')
    expect(skinOn(GHOSTTY).fade('')).toBe('')
  })
})

describe('what the fade costs', () => {
  it('fades a screen without going away to do it', () => {
    // Drawn every frame a modal panel is open, over every row behind it. Held
    // the way `screens.test.ts` holds drawing: the best of several rounds, to a
    // number no machine seen comes near, which catches the fade changing in
    // kind — a second pass per cell, a colour mixed afresh every cell — and
    // not a few per cent.
    // A 200 by 60 screen of rows painted the way the window and a lane paint
    // them: a run in each of many colours, a ground under some, resets between.
    const skin = skinOn(GHOSTTY)
    const rows = Array.from({ length: 60 }, (_, i) =>
      Array.from(
        { length: 10 },
        (_, j) =>
          `${ESC}[38;5;${16 + ((i * 10 + j) % 216)}m${j % 3 === 0 ? `${ESC}[48;5;236m` : ''}${'word '.repeat(4)}${ESC}[0m`,
      ).join(''),
    )
    expect(visibleWidth(rows[0] as string)).toBe(200)
    const screens = 20
    let best = Number.POSITIVE_INFINITY
    for (let round = 0; round < 3; round++) {
      const at = performance.now()
      for (let n = 0; n < screens; n++) for (const line of rows) skin.fade(line)
      best = Math.min(best, performance.now() - at)
    }
    const each = best / screens
    expect(each, `${each.toFixed(3)}ms a screen`).toBeLessThan(A_SCREEN_MS)
  })
})

/**
 * Milliseconds fading a screen may cost: half what drawing one may
 * (`screens.test.ts`). About a millisecond on a quiet laptop and five at a
 * load of eighty, so this holds only against a change in kind.
 */
const A_SCREEN_MS = 20

/** One of the 256 as red, green and blue. */
function of256(n: number): Rgb {
  const cube = [0, 95, 135, 175, 215, 255]
  if (n >= 232) return [8 + 10 * (n - 232), 8 + 10 * (n - 232), 8 + 10 * (n - 232)]
  const at = n - 16
  return [cube[Math.floor(at / 36)] ?? 0, cube[Math.floor(at / 6) % 6] ?? 0, cube[at % 6] ?? 0]
}
