import { z } from 'zod'

// How a project's documents look, and slides and video after them: its colours,
// its type, its logo and how it talks. One file a project may have, in Tade's
// home (`house-style-file.ts`), and Tade's own style where it has none.
//
// What is written is checked before it is ever drawn: a colour is a hex one and
// a font a plain name, since both end up in a page's styles, and words that
// could not be read on the paper they are given are refused here rather than
// found on a phone.

const Colour = z
  .string()
  .regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, 'a colour is written as a hex one, like #1a2b3c')
const Font = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, 'a font is its name alone, like Inter or IBM Plex Sans')

const Colours = z.strictObject({
  /** What it is written on, and what it is written in. */
  paper: Colour,
  ink: Colour,
  /** The one colour of the brand's own. */
  accent: Colour,
  /** A link's; the accent unless said, which has to be readable then. */
  link: Colour.optional(),
  /** What matters less, and the lines between things: made from the ink unless said. */
  dim: Colour.optional(),
  line: Colour.optional(),
})
export type HouseColours = z.infer<typeof Colours>

/** The most a logo may weigh, in bytes of its file: it travels with a document's first words. */
export const LOGO_MOST = 16 * 1024
/** The same, written as the data URL the style file holds. */
const LOGO_WRITTEN = Math.ceil((LOGO_MOST * 4) / 3) + 64

export const HouseStyleSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    colours: z.strictObject({
      light: Colours,
      /** In the dark; a style with none is drawn light everywhere. */
      dark: Colours.optional(),
    }),
    /** Names, never files: one a reader's device does not have falls back to Tade's own. */
    type: z
      .strictObject({
        body: Font.optional(),
        headings: Font.optional(),
        mono: Font.optional(),
      })
      .default({}),
    /** A picture in the file itself, so the style is one file. */
    logo: z
      .string()
      .max(LOGO_WRITTEN)
      .regex(
        /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/,
        'a logo is a PNG, JPEG, WebP or SVG as a base64 data URL',
      )
      .optional(),
    /** How it talks, in words an agent is given. */
    tone: z.string().trim().max(2_000).optional(),
    /** What it was drafted from. */
    from: z.string().trim().max(300).optional(),
  })
  .superRefine((style, ctx) => {
    for (const shade of ['light', 'dark'] as const) {
      const said = style.colours[shade]
      if (said === undefined) continue
      for (const [name, colour] of readOn(said)) {
        const ratio = contrast(colour, said.paper)
        if (ratio >= READABLE) continue
        ctx.addIssue({
          code: 'custom',
          path: ['colours', shade, name],
          message: `${colour} on ${said.paper} is ${ratio.toFixed(1)}:1, and words need ${READABLE}:1${name === 'link' && said.link === undefined ? ': the accent is no link colour here, so give a darker or lighter `link`' : ''}`,
        })
      }
    }
  })
export type HouseStyle = z.infer<typeof HouseStyleSchema>

/** The least contrast words may have with what is behind them (WCAG AA). */
export const READABLE = 4.5

/** Tade's own: the Desk's tokens (`desk.css`), which its test holds these to. */
export const TADE_STYLE: HouseStyle = {
  name: 'Tade',
  colours: {
    light: {
      paper: '#fafafb',
      ink: '#17181c',
      accent: '#f5a524',
      link: '#086a7e',
      dim: '#4f525b',
      line: '#e0e2e6',
    },
    dark: {
      paper: '#16171a',
      ink: '#ececef',
      accent: '#f5a524',
      link: '#5ccfe6',
      dim: '#a9abb3',
      line: '#2a2c31',
    },
  },
  type: { body: 'Schibsted', headings: 'Schibsted', mono: 'Plex' },
  tone: 'Plain and short. Say what is true and what to do; no selling, no filler.',
}

export type Rgb = readonly [number, number, number]

export function rgbOf(hex: string): Rgb {
  const long = hex.length === 4 ? [...hex.slice(1)].map((one) => one + one).join('') : hex.slice(1)
  const at = (from: number) => Number.parseInt(long.slice(from, from + 2), 16)
  return [at(0), at(2), at(4)]
}

/** How light a colour is to an eye, 0 to 1 (WCAG's relative luminance). */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((one) => {
    const part = one / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastOf(a: Rgb, b: Rgb): number {
  const [one, other] = [luminance(a), luminance(b)]
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05)
}

const contrast = (a: string, b: string) => contrastOf(rgbOf(a), rgbOf(b))

/** `part` of one colour laid over another. */
function mixed(over: string, under: string, part: number): string {
  const [a, b] = [rgbOf(over), rgbOf(under)]
  return `#${a
    .map((one, at) =>
      Math.round(one * part + (b[at] ?? 0) * (1 - part))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** What words are written in, each to be read on the paper. */
const readOn = (said: HouseColours): [string, string][] => [
  ['ink', said.ink],
  ['link', said.link ?? said.accent],
  ...(said.dim === undefined ? [] : ([['dim', said.dim]] as [string, string][])),
]

/** Every colour a page is drawn in, with what the style left out made from what it said. */
export interface HouseShade {
  paper: string
  ink: string
  link: string
  dim: string
  line: string
  /** A stronger line, and what code stands on. */
  strong: string
  code: string
}

/** A style as a page draws it: no tone, and nothing of where it came from. */
export interface HouseLook {
  name: string
  light: HouseShade
  dark: HouseShade | null
  body: string | null
  headings: string | null
  mono: string | null
  logo: string | null
}

/** The faintest the dimmer words may be made: from the ink until they read. */
function dimOf(said: HouseColours): string {
  for (const part of [0.72, 0.8, 0.88]) {
    const made = mixed(said.ink, said.paper, part)
    if (contrast(made, said.paper) >= READABLE) return made
  }
  return said.ink
}

const shadeOf = (said: HouseColours): HouseShade => ({
  paper: said.paper,
  ink: said.ink,
  link: said.link ?? said.accent,
  dim: said.dim ?? dimOf(said),
  line: said.line ?? mixed(said.ink, said.paper, 0.14),
  strong: mixed(said.ink, said.paper, 0.5),
  code: mixed(said.ink, said.paper, 0.05),
})

export function houseLook(style: HouseStyle): HouseLook {
  const { light, dark } = style.colours
  return {
    name: style.name,
    light: shadeOf(light),
    dark: dark === undefined ? null : shadeOf(dark),
    body: style.type.body ?? null,
    headings: style.type.headings ?? style.type.body ?? null,
    mono: style.type.mono ?? null,
    logo: style.logo ?? null,
  }
}
