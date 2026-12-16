import { describe, expect, it } from 'vitest'
import {
  COLOUR,
  contrast,
  DESIGNED_GROUND,
  following,
  inkOn,
  type Look,
  PLAIN,
  READABLE,
  type Rgb,
  type Skin,
  skinFor,
  type TerminalColours,
} from '../src/skin.ts'

// The greys drawn as steps from the terminal's own ground (`skinFor` with the
// colours `wire/colours.ts` asked for). The rules written beside `GREY` in
// `skin.ts` — darkest first, each a ground a step off the window's, the quiet
// grey still 4.5:1 where it is said — are held here as arithmetic at three
// grounds: the one the palette was designed on, Ghostty's default and white.

const ESC = String.fromCharCode(27)
const SGR = new RegExp(`${ESC}\\[([0-9;]*)m`, 'g')
const ANY = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')

/** The six levels of the xterm cube, and the grey ramp: what a 256 number is. */
const CUBE = [0, 95, 135, 175, 215, 255]
function of256(n: number): Rgb {
  if (n >= 232) return [8 + 10 * (n - 232), 8 + 10 * (n - 232), 8 + 10 * (n - 232)]
  const at = n - 16
  return [CUBE[Math.floor(at / 36)] ?? 0, CUBE[Math.floor(at / 6) % 6] ?? 0, CUBE[at % 6] ?? 0]
}

/** The ground and the ink a painted run came out with, either spelling. */
function paintOf(drawn: string): { ground?: Rgb; ink?: Rgb } {
  const found: { ground?: Rgb; ink?: Rgb } = {}
  for (const [, body] of drawn.matchAll(SGR)) {
    const parts = (body ?? '').split(';').map(Number)
    for (let i = 0; i < parts.length; i++) {
      const which = parts[i] === 38 ? 'ink' : parts[i] === 48 ? 'ground' : null
      if (which === null) continue
      if (parts[i + 1] === 5) found[which] ??= of256(parts[i + 2] ?? 0)
      if (parts[i + 1] === 2) found[which] ??= [parts[i + 2], parts[i + 3], parts[i + 4]] as Rgb
    }
  }
  return found
}

const ink = (drawn: string): Rgb => {
  const { ink } = paintOf(drawn)
  expect(ink, drawn).toBeDefined()
  return ink as Rgb
}
const ground = (drawn: string): Rgb => {
  const { ground } = paintOf(drawn)
  expect(ground, drawn).toBeDefined()
  return ground as Rgb
}

const channels = ([r, g, b]: Rgb) => ({ r, g, b })
const TRUECOLOUR = { TERM: 'xterm-256color', COLORTERM: 'truecolor' }

/** A terminal's ground and text, as it would say them. */
interface Theme {
  readonly ground: Rgb
  readonly text: Rgb
}

const THEMES: Readonly<Record<string, Theme>> = {
  // The README's pictures and the away view, with the text the window's own
  // brightest grey (255) is.
  designed: { ground: DESIGNED_GROUND, text: [0xee, 0xee, 0xee] },
  // `ghostty +show-config --default`: the ground that read as a lighter blue.
  Ghostty: { ground: [0x28, 0x2c, 0x34], text: [0xff, 0xff, 0xff] },
  // A light theme: Terminal's Basic, and anything like it.
  white: { ground: [0xff, 0xff, 0xff], text: [0x00, 0x00, 0x00] },
}

function skinOn(theme: Theme): Skin {
  const colours: TerminalColours = { ground: channels(theme.ground), text: channels(theme.text) }
  return skinFor(TRUECOLOUR, true, colours)
}

/**
 * Each grey as the skin paints it, darkest first on the designed ground —
 * the order `GREY` is written in — and what that grey was designed as.
 */
function greys(skin: Skin): { role: string; shade: Rgb; designed: number }[] {
  return [
    { role: 'surface', shade: ground(skin.surface('x')), designed: 235 },
    { role: 'raised', shade: ground(skin.hovered('x')), designed: 236 },
    { role: 'chosen', shade: ground(skin.selected('x')), designed: 237 },
    { role: 'control', shade: ground(skin.button('x', 'rest')), designed: 238 },
    { role: 'faded', shade: ink(skin.faded('x')), designed: 239 },
    { role: 'chrome', shade: ink(skin.chrome('x')), designed: 240 },
    { role: 'hovered', shade: ground(skin.button('x', 'hover')), designed: 241 },
    { role: 'edge', shade: ink(skin.edge('x')), designed: 245 },
    { role: 'quiet', shade: ink(skin.hint('x')), designed: 246 },
    { role: 'tab', shade: ink(skin.tab('x')), designed: 246 },
    { role: 'heading', shade: ink(skin.label('x')), designed: 248 },
    { role: 'pressed', shade: ground(skin.button('x', 'pressed')), designed: 250 },
    { role: 'bright', shade: ink(skin.you('x')), designed: 255 },
  ]
}

const luminance = (shade: Rgb) => {
  // Black is 1:1 against itself and the rest climbs from there, so the ratio
  // to black orders colours as their luminance does.
  return contrast(shade, [0, 0, 0])
}

const LOOKS: readonly Look[] = [
  'rest',
  'hover',
  'pressed',
  'primary',
  'attention',
  'go',
  'danger',
  'off',
  'add',
  'harm',
]

/** Everything said as words on the terminal's own ground. */
const SAID = [
  'brand',
  'signal',
  'tab',
  'label',
  'waiting',
  'busy',
  'bad',
  'done',
  'you',
  'hint',
  'link',
  'flash',
] as const

describe('which palette a terminal gets', () => {
  const colours: TerminalColours = {
    ground: channels([0x28, 0x2c, 0x34]),
    text: channels([255, 255, 255]),
  }

  it('is the designed one until the terminal has said its colours', () => {
    expect(skinFor(TRUECOLOUR, true)).toBe(COLOUR)
    expect(skinFor(TRUECOLOUR, true, null)).toBe(COLOUR)
  })

  it('is the designed one where the terminal does not say it takes true colour', () => {
    // Terminal.app answers the colour queries and shows only the 256.
    expect(skinFor({ TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' }, true, colours)).toBe(
      COLOUR,
    )
    expect(skinFor({ TERM: 'xterm-256color', COLORTERM: 'yes' }, true, colours)).toBe(COLOUR)
  })

  it('is derived where it said both', () => {
    for (const COLORTERM of ['truecolor', '24bit']) {
      const skin = skinFor({ TERM: 'xterm-256color', COLORTERM }, true, colours)
      expect(skin).not.toBe(COLOUR)
      expect(skin.colour).toBe(true)
      expect(skin.surface('x')).toContain(`${ESC}[48;2;`)
    }
  })

  it('is never colour where there was to be none', () => {
    expect(skinFor(TRUECOLOUR, false, colours)).toBe(PLAIN)
    expect(skinFor({ ...TRUECOLOUR, NO_COLOR: '1' }, true, colours)).toBe(PLAIN)
    expect(skinFor({ TERM: 'dumb', COLORTERM: 'truecolor' }, true, colours)).toBe(PLAIN)
  })

  it('leaves the pictures on the designed palette: the 256 numbers and nothing else', () => {
    // The README's pictures and the golden screens are drawn with `COLOUR`,
    // which is the design; a true colour in it would be a derivation leaking in.
    const drawn = [
      ...SAID.map((look) => COLOUR[look]('x')),
      ...LOOKS.map((look) => COLOUR.button('x', look)),
      COLOUR.surface('x'),
      COLOUR.selected('x'),
      COLOUR.item('x', 'selected'),
      COLOUR.toggle(true, 'rest'),
    ].join('')
    expect(drawn).not.toContain(';2;')
  })
})

describe.each(Object.entries(THEMES))('the greys on %s', (_name, theme) => {
  const skin = skinOn(theme)
  const drawn = greys(skin)
  const dark = luminance(theme.ground) < luminance(theme.text)

  it('keeps the contrast each grey was designed with, as far as the ground allows', () => {
    // Pure white on Ghostty's ground is 14.0:1, under the 14.7 the brightest
    // grey has on near-black: there it is as far off as anything can be.
    const most = contrast(dark ? [255, 255, 255] : [0, 0, 0], theme.ground)
    for (const { role, shade, designed } of drawn) {
      const meant = Math.min(contrast(designed, DESIGNED_GROUND), most)
      const got = contrast(shade, theme.ground)
      expect(got, role).toBeGreaterThanOrEqual(meant)
      // A step finer than a channel's worth over: the same step, not a louder one.
      expect(got / meant, role).toBeLessThan(1.04)
    }
  })

  it('steps every grey off the ground toward the text, never under it', () => {
    // On Ghostty the 256 numbers put a panel's surface darker than the ground
    // and a field at 1.06:1: a sunken panel and an invisible field.
    for (const { role, shade } of drawn) {
      expect(contrast(shade, theme.ground), role).toBeGreaterThanOrEqual(1.12)
      if (dark) expect(luminance(shade), role).toBeGreaterThan(luminance(theme.ground))
      else expect(luminance(shade), role).toBeLessThan(luminance(theme.ground))
    }
  })

  it('keeps them in the order they were designed in, darkest first', () => {
    const off = drawn.map(({ shade }) => contrast(shade, theme.ground))
    for (let i = 1; i < off.length; i++) {
      expect(off[i], drawn[i]?.role).toBeGreaterThanOrEqual(off[i - 1] ?? 0)
    }
  })

  it.each(SAID)('says %s readably on the ground', (look) => {
    expect(contrast(ink(skin[look]('x')), theme.ground)).toBeGreaterThanOrEqual(READABLE)
  })

  it.each(LOOKS)('reads a %s button on its own ground', (look) => {
    for (const lit of [false, true]) {
      const drawnButton = skin.button('Label', look, lit)
      const ratio = contrast(ground(drawnButton), ink(drawnButton))
      // `off` is the one look meant to be hard to read: it cannot be pressed.
      if (look === 'off') expect(ratio).toBeLessThan(READABLE)
      else expect(ratio, `${look}${lit ? ' lit' : ''}`).toBeGreaterThanOrEqual(READABLE)
    }
  })

  it('keeps the accents as grounds: a button that says what it does says it in its colour', () => {
    for (const look of ['primary', 'attention', 'go', 'danger'] as const) {
      expect(ground(skin.button('x', look))).toEqual(ground(COLOUR.button('x', look)))
      expect(ink(skin.button('x', look))).toEqual(of256(inkOn(ground(skin.button('x', look)))))
    }
  })

  it('draws every control in the same columns as the designed skin and the plain one', () => {
    for (const look of LOOKS) {
      const bare = skin.button('Label', look).replaceAll(ANY, '')
      expect(bare, look).toBe(COLOUR.button('Label', look).replaceAll(ANY, ''))
      expect(bare.length, look).toBe(PLAIN.button('Label', look).length)
    }
    expect(skin.toggle(true, 'rest').replaceAll(ANY, '')).toBe(
      COLOUR.toggle(true, 'rest').replaceAll(ANY, ''),
    )
    expect(skin.item('row', 'selected').replaceAll(ANY, '')).toBe(
      COLOUR.item('row', 'selected').replaceAll(ANY, ''),
    )
  })
})

describe('what the derivation gives back', () => {
  it('is the design on the ground it was designed on', () => {
    for (const { role, shade, designed } of greys(skinOn(THEMES.designed as Theme))) {
      const [r, g, b] = of256(designed)
      expect(Math.abs(shade[0] - r) + Math.abs(shade[1] - g) + Math.abs(shade[2] - b), role).toBe(0)
    }
  })

  it('says the accents in the very 256 numbers on a dark ground, where they already read', () => {
    const skin = skinOn(THEMES.Ghostty as Theme)
    for (const look of ['brand', 'waiting', 'busy', 'bad', 'done', 'link'] as const) {
      expect(skin[look]('x'), look).toBe(COLOUR[look]('x'))
    }
  })

  it('darkens an accent on a light ground and keeps its hue', () => {
    const skin = skinOn(THEMES.white as Theme)
    const hue = ([r, g, b]: Rgb) => {
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      if (max === min) return 0
      const turn =
        max === r
          ? (g - b) / (max - min)
          : max === g
            ? 2 + (b - r) / (max - min)
            : 4 + (r - g) / (max - min)
      return (turn * 60 + 360) % 360
    }
    for (const look of ['busy', 'waiting', 'done', 'bad'] as const) {
      const was = ink(COLOUR[look]('x'))
      const now = ink(skin[look]('x'))
      expect(luminance(now), look).toBeLessThan(luminance(was))
      expect(Math.abs(hue(now) - hue(was)), look).toBeLessThan(4)
    }
  })

  it("finds a step past the terminal's text when its text is too close to its ground", () => {
    // A low-contrast theme: grey text at 3:1. Words still reach 4.5:1, by
    // going on past the text toward white.
    const low: Theme = { ground: [0x28, 0x2c, 0x34], text: [0x80, 0x84, 0x8c] }
    expect(contrast(low.text, low.ground)).toBeLessThan(READABLE)
    const skin = skinOn(low)
    for (const look of ['hint', 'tab', 'label', 'you'] as const) {
      expect(contrast(ink(skin[look]('x')), low.ground), look).toBeGreaterThanOrEqual(READABLE)
    }
  })
})

describe('a skin handed out once, while the colours are still to come', () => {
  it("paints with whichever skin is the window's now, every member of it", () => {
    let now: Skin = COLOUR
    const skin = following(() => now)
    expect(skin.colour).toBe(true)
    expect(skin.selected('x')).toBe(COLOUR.selected('x'))
    expect(skin.button('x', 'add', true)).toBe(COLOUR.button('x', 'add', true))
    now = skinOn(THEMES.white as Theme)
    expect(skin.selected('x')).toBe(now.selected('x'))
    expect(skin.selected('x')).not.toBe(COLOUR.selected('x'))
    now = PLAIN
    expect(skin.colour).toBe(false)
    for (const key of Object.keys(PLAIN) as (keyof Skin)[]) {
      if (key === 'colour') continue
      expect(typeof skin[key], key).toBe('function')
    }
    expect(skin.toggle(true, 'rest')).toBe(PLAIN.toggle(true, 'rest'))
  })
})
