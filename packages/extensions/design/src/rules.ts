import { contrastOf, type HouseStyle, READABLE, type Rgb, rgbOf } from '@tade/core'

// What a machine can say of how a document looks, out of what was measured on
// it (`measure.js`): what makes a page look generated, and what makes it hard
// to read. Pure, so each rule is tested on the facts it is about. What only an
// eye can say — whether the title makes a point, whether the picture says
// anything — is not here.

type Colour = [number, number, number, number]

export interface Words {
  at: string
  words: string
  size: number
  weight: number
  italic: boolean
  family: string
  upper: boolean
  spacing: number
  heading: number
  colour: number[]
  behind: number[] | null
  /** Pixels of it cut away by what it is in. */
  cut: number
  code: boolean
  svg: boolean
}
interface Side {
  width: number
  colour: Colour
}
interface Shadow {
  colour: Colour
  inset: boolean
  sizes: number[]
}
export interface Box {
  at: string
  words: string
  glass: boolean
  clipText: boolean
  shadows: Shadow[]
  textShadows: Shadow[]
  left: Side
  right: Side
  top: Side
  bottom: Side
  fill: Colour
  radius: number
  width: number
  height: number
  code: boolean
}
export interface Measured {
  name: string
  scheme: 'light' | 'dark'
  width: number
  pageWidth: number
  paper: number[] | null
  texts: Words[]
  boxes: Box[]
  overlaps: { one: string; other: string }[]
  headings: {
    words: string
    label: { words: string; size: number; of: number; upper: boolean; spacing: number } | null
  }[]
}

/** Each rule by its name, which is what `ignore` is written with. */
export const RULES = {
  'gradient-text': 'words filled with a gradient',
  glass: 'a see-through panel that blurs what is behind it',
  glow: 'a coloured glow',
  'hard-shadow': 'a hard shadow set to one side',
  stripe: 'a coloured stripe down the side of a card',
  labels: 'a small label above every heading',
  'cream-serif': 'a cream page with an italic serif headline',
  small: 'words too small to read',
  contrast: 'words too faint to read',
  clipped: 'words cut off',
  overlap: 'words on top of other words',
  wide: 'a page wider than the screen',
  accents: 'more accent colours than the house style has',
  fonts: 'fonts outside the house style',
  'caption-place': 'captions off the screen',
  'caption-time': 'captions shown too briefly to read',
  loudness: 'sudden loudness',
} as const
export type Rule = keyof typeof RULES

export interface Finding {
  /** One of `RULES`, or `impeccable:<its own>`. */
  rule: string
  /** What is wrong, with the words it is on. */
  what: string
}

/** The smallest words may be drawn, in pixels, unless the setting says. */
export const SMALLEST = 12
/** How many of one kind are named before the rest are counted. */
const NAMED = 3

const quoted = (words: string) => `“${words.length > 50 ? `${words.slice(0, 49)}…` : words}”`

/** The first few of them, and how many more there are. */
function named(said: readonly string[]): string {
  const each = [...new Set(said)]
  const more = each.length - NAMED
  return `${each.slice(0, NAMED).join('; ')}${more > 0 ? `; and ${more} more` : ''}`
}

/** Hue in degrees and how much colour there is in it, 0 to 1. */
export function hueOf([r, g, b]: readonly number[]): { hue: number; chroma: number } {
  const [x, y, z] = [(r ?? 0) / 255, (g ?? 0) / 255, (b ?? 0) / 255]
  const most = Math.max(x, y, z)
  const chroma = most - Math.min(x, y, z)
  if (chroma === 0) return { hue: 0, chroma }
  const hue =
    most === x
      ? ((y - z) / chroma + 6) % 6
      : most === y
        ? (z - x) / chroma + 2
        : (x - y) / chroma + 4
  return { hue: hue * 60, chroma }
}
/** Enough colour to be one rather than a grey with a lean. */
const COLOURED = 0.28
const coloured = (colour: readonly number[]) =>
  (colour[3] ?? 1) > 0.2 && hueOf(colour).chroma >= COLOURED
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

const GENERIC =
  /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|math|ui-[a-z-]+|-apple-system|blinkmacsystemfont|inherit|initial)$/i
const firstFamily = (family: string) =>
  (family.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '')
const isSerif = (family: string) =>
  /(?:^|,)\s*["']?(?:serif|georgia|times|[^,"']*\bserif\b(?<!sans[- ]serif)|[^,"']*(?:garamond|playfair|fraunces|lora|baskerville|caslon|didot|bodoni))/i.test(
    family,
  )

const isCream = (paper: readonly number[]) => {
  const [r = 0, g = 0, b = 0] = paper
  return Math.min(r, g) > 225 && r >= g && g > b && r - b >= 8 && r - b < 60
}

/** What is hard to read, at one size: true of every document, whoever chose how it looks. */
function reading(page: Measured, smallest: number): Finding[] {
  const out: Finding[] = []
  const on = (rule: Rule, lead: string, said: string[]) => {
    if (said.length > 0) out.push({ rule, what: `${lead}: ${named(said)}` })
  }
  on(
    'small',
    `smaller than ${smallest} px`,
    page.texts
      .filter((one) => one.size < smallest - 0.05)
      .map((one) => `${quoted(one.words)} at ${one.size.toFixed(1)} px`),
  )
  on(
    'contrast',
    `too faint${page.scheme === 'dark' ? ' in the dark' : ''}`,
    page.texts.flatMap((one) => {
      if (one.behind === null) return []
      const ratio = contrastOf(one.colour as unknown as Rgb, one.behind as unknown as Rgb)
      const large = one.size >= 24 || (one.size >= 18.66 && one.weight >= 700)
      const needs = large ? 3 : READABLE
      return ratio < needs - 0.05
        ? [`${quoted(one.words)} is ${ratio.toFixed(1)}:1 and needs ${needs}:1`]
        : []
    }),
  )
  on(
    'clipped',
    'cut off by what it is in',
    page.texts.filter((one) => one.cut > 3).map((one) => quoted(one.words)),
  )
  on(
    'overlap',
    'on top of each other',
    page.overlaps.map((one) => `${quoted(one.one)} and ${quoted(one.other)}`),
  )
  if (page.pageWidth > page.width + 1)
    out.push({
      rule: 'wide',
      what: `the page is ${page.pageWidth} px wide on a screen of ${page.width}, so it scrolls sideways`,
    })
  return out
}

/** What makes a page look generated, where its writer chose how it looks. */
function looks(page: Measured, style: HouseStyle, own: boolean): Finding[] {
  const out: Finding[] = []
  const boxes = page.boxes.filter((one) => !one.code)
  const on = (rule: Rule, said: string[]) => {
    if (said.length > 0) out.push({ rule, what: `${RULES[rule]}: ${named(said)}` })
  }
  const spot = (one: Box) => (one.words === '' ? one.at : `${one.at}, ${quoted(one.words)}`)
  on('gradient-text', boxes.filter((one) => one.clipText).map(spot))
  on('glass', boxes.filter((one) => one.glass).map(spot))
  const glows = ({ colour, sizes: [x = 0, y = 0, blur = 0], inset }: Shadow) =>
    !inset && blur >= 10 && Math.abs(x) < 3 && Math.abs(y) < 3 && coloured(colour)
  on('glow', boxes.filter((one) => [...one.shadows, ...one.textShadows].some(glows)).map(spot))
  const hard = ({ colour, sizes: [x = 0, y = 0, blur = 0, spread = 0], inset }: Shadow) =>
    !inset && colour[3] > 0.2 && blur <= 1 && spread <= 1 && Math.abs(x) >= 2 && Math.abs(y) >= 2
  on('hard-shadow', boxes.filter((one) => one.shadows.some(hard)).map(spot))
  on(
    'stripe',
    boxes
      .filter((one) => {
        const thin = Math.max(one.top.width, one.bottom.width) <= 1
        const sides = [
          [one.left, one.right],
          [one.right, one.left],
        ] as const
        // A stripe on a card, never a thick mark of its own.
        const card = (one.fill[3] > 0.03 || one.radius > 0 || one.top.width > 0) && one.width > 60
        const striped = sides.some(
          ([side, other]) => side.width >= 3 && other.width <= 1 && coloured(side.colour),
        )
        return thin && card && striped && one.words !== ''
      })
      .map(spot),
  )
  const labelled = page.headings.filter(
    ({ label }) =>
      label !== null &&
      label.size <= 16 &&
      label.size < label.of * 0.75 &&
      (label.upper || label.spacing >= 0.5 || /^[A-Z0-9 ·/&-]{3,}$/.test(label.words)),
  )
  if (labelled.length >= 2 && labelled.length * 2 > page.headings.length)
    on(
      'labels',
      labelled.map((one) => quoted(one.label?.words ?? '')),
    )
  const headline = page.texts
    .filter((one) => !one.svg)
    .reduce<Words | null>((most, one) => (most === null || one.size > most.size ? one : most), null)
  if (page.paper !== null && isCream(page.paper) && headline?.italic && isSerif(headline.family))
    on('cream-serif', [quoted(headline.words)])

  // The style's own hues are its accents; code's colours and a picture's are not.
  const { light, dark } = style.colours
  const ours = [light, dark]
    .flatMap((one) =>
      one === undefined ? [] : [one.accent, one.link ?? one.accent, one.ink, one.paper],
    )
    .map((one) => rgbOf(one))
    .filter(coloured)
    .map((one) => hueOf(one).hue)
  const used: { hue: number; on: string }[] = []
  const add = (colour: readonly number[], where: string) => {
    if (!coloured(colour)) return
    const { hue } = hueOf(colour)
    if ([...ours, ...used.map((one) => one.hue)].some((one) => apart(one, hue) < 28)) return
    used.push({ hue, on: `rgb(${colour.slice(0, 3).join(', ')}) on ${where}` })
  }
  for (const one of page.texts) if (!one.code && !one.svg) add(one.colour, quoted(one.words))
  for (const one of boxes) {
    add(one.fill, spot(one))
    for (const side of [one.left, one.right, one.top, one.bottom])
      if (side.width > 0) add(side.colour, spot(one))
  }
  // A page in Tade's style may have one accent of its own; a brand has the brand's.
  if (used.length > (own ? 0 : 1))
    on(
      'accents',
      used.map((one) => one.on),
    )

  const allowed = new Set(
    [style.type.body, style.type.headings, style.type.mono].map((one) => one?.toLowerCase()),
  )
  const fonts = new Map<string, string>()
  for (const one of page.texts) {
    const family = firstFamily(one.family)
    if (family === '' || GENERIC.test(family) || allowed.has(family.toLowerCase())) continue
    if (!fonts.has(family)) fonts.set(family, `${family} on ${quoted(one.words)}`)
  }
  on('fonts', [...fonts.values()])
  return out
}

export interface Judging {
  /** Whether its writer chose how it looks: an `.html` page, and never Markdown in the template. */
  designed: boolean
  style: HouseStyle
  /** The style is the project's own. */
  own: boolean
  smallest?: number
}

/** Every rule over every size, each finding once, with the sizes it was seen at. */
export function judge(pages: readonly Measured[], how: Judging): Finding[] {
  const seen = new Map<string, Finding & { at: string[] }>()
  for (const page of pages) {
    const light = page.scheme === 'light'
    const found = [
      ...reading(page, how.smallest ?? SMALLEST),
      ...(how.designed && light ? looks(page, how.style, how.own) : []),
    ]
    for (const one of found) {
      // Markdown's sizes and colours are the template's: nothing its writer could put right.
      if (!how.designed && (one.rule === 'small' || one.rule === 'contrast')) continue
      // The dark look is for colour alone: nothing else of it is another page.
      if (!light && one.rule !== 'contrast') continue
      // And what is as faint in the light was said of it there.
      if (!light && seen.has(`contrast|${one.what.replace(' in the dark', '')}`)) continue
      const key = `${one.rule}|${one.what}`
      const kept = seen.get(key)
      if (kept) kept.at.push(page.name)
      else seen.set(key, { ...one, at: [page.name] })
    }
  }
  const lit = pages.filter((one) => one.scheme === 'light').length
  return [...seen.values()].map(({ rule, what, at }) => ({
    rule,
    what: at.length < lit ? `${what} (${at.join(', ')})` : what,
  }))
}
