import { HouseStyleSchema, TADE_STYLE } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type Box, judge, type Measured, type Words } from '../src/rules.ts'
import { clock, cuesIn, judgeCaptions, judgeLoudness } from '../src/video.ts'

// Each rule on the facts it is about: what trips it, and its near neighbour that must not.

const words = (over: Partial<Words> = {}): Words => ({
  at: 'p',
  words: 'Some words',
  size: 17,
  weight: 400,
  italic: false,
  family: 'Schibsted, sans-serif',
  upper: false,
  spacing: 0,
  heading: 0,
  colour: [20, 20, 20],
  behind: [255, 255, 255],
  cut: 0,
  code: false,
  svg: false,
  ...over,
})
const none = { width: 0, colour: [0, 0, 0, 1] as [number, number, number, number] }
const box = (over: Partial<Box> = {}): Box => ({
  at: 'div.card',
  words: 'A card',
  glass: false,
  clipText: false,
  shadows: [],
  textShadows: [],
  left: none,
  right: none,
  top: none,
  bottom: none,
  fill: [255, 255, 255, 1],
  radius: 8,
  width: 300,
  height: 100,
  code: false,
  ...over,
})
const page = (over: Partial<Measured> = {}): Measured => ({
  name: 'desk',
  scheme: 'light',
  width: 1280,
  pageWidth: 1280,
  paper: [255, 255, 255],
  texts: [],
  boxes: [],
  overlaps: [],
  headings: [],
  ...over,
})
const HOW = { designed: true, style: TADE_STYLE, own: false }
const rules = (over: Partial<Measured>, how = HOW) =>
  judge([page(over)], how).map((one) => one.rule)

const GREEN = { width: 4, colour: [22, 163, 74, 1] as [number, number, number, number] }
const shadow = (colour: [number, number, number, number], ...sizes: number[]) => ({
  colour,
  inset: false,
  sizes,
})
const label = (over = {}) => ({ words: 'ONE', size: 12, of: 30, upper: true, spacing: 1, ...over })

describe('what makes a page look generated', () => {
  it.each<[string, Partial<Measured>, Partial<Measured>]>([
    ['gradient-text', { boxes: [box({ clipText: true })] }, { boxes: [box()] }],
    ['glass', { boxes: [box({ glass: true })] }, { boxes: [box({ glass: true, code: true })] }],
    [
      'glow',
      { boxes: [box({ shadows: [shadow([124, 58, 237, 1], 0, 0, 30, 0)] })] },
      { boxes: [box({ shadows: [shadow([0, 0, 0, 0.2], 0, 0, 30, 0)] })] },
    ],
    [
      'hard-shadow',
      { boxes: [box({ shadows: [shadow([0, 0, 0, 1], 6, 6, 0, 0)] })] },
      { boxes: [box({ shadows: [shadow([0, 0, 0, 1], 2, 2, 12, 0)] })] },
    ],
    [
      'stripe',
      { boxes: [box({ left: GREEN })] },
      // A quote's grey rule is no stripe.
      { boxes: [box({ left: { width: 4, colour: [120, 120, 125, 1] } })] },
    ],
    [
      'labels',
      { headings: [1, 2].map((n) => ({ words: `${n}`, label: label() })) },
      {
        headings: [
          { words: '1', label: label() },
          { words: '2', label: null },
          { words: '3', label: null },
        ],
      },
    ],
    [
      'cream-serif',
      {
        paper: [250, 245, 233],
        texts: [words({ size: 60, italic: true, family: 'Georgia, serif' })],
      },
      {
        paper: [250, 250, 251],
        texts: [words({ size: 60, italic: true, family: 'Georgia, serif' })],
      },
    ],
    [
      'accents',
      {
        boxes: [box({ fill: [22, 163, 74, 1] }), box({ fill: [200, 30, 160, 1] })],
      },
      // One of its own beside the house's amber.
      { boxes: [box({ fill: [22, 163, 74, 1] }), box({ fill: [245, 165, 36, 1] })] },
    ],
    [
      'fonts',
      { texts: [words({ family: '"Comic Sans MS", sans-serif' })] },
      { texts: [words({ family: 'system-ui' })] },
    ],
  ])('finds %s, and not what is near it', (rule, bad, fine) => {
    expect(rules(bad)).toContain(rule)
    expect(rules(fine)).not.toContain(rule)
    // Nothing of the template's look is its writer's.
    expect(rules(bad, { ...HOW, designed: false })).not.toContain(rule)
  })

  it('holds a brand to its own colours and fonts, and allows them', () => {
    const style = HouseStyleSchema.parse({
      name: 'Acme',
      colours: { light: { paper: '#fff', ink: '#111', accent: '#15803d' } },
      type: { body: 'Comic Sans MS' },
    })
    const how = { designed: true, style, own: true }
    const texts = [words({ family: '"Comic Sans MS"', colour: [21, 128, 61] })]
    expect(rules({ texts }, how)).toEqual([])
    expect(rules({ texts, boxes: [box({ fill: [200, 30, 160, 1] })] }, how)).toEqual(['accents'])
  })
})

describe('what is hard to read', () => {
  it('finds small, faint, cut, overlapping and too wide, each with its words', () => {
    const found = judge(
      [
        page({
          name: 'phone',
          width: 390,
          pageWidth: 900,
          texts: [
            words({ words: 'Tiny', size: 9 }),
            words({ words: 'Faint', colour: [190, 190, 190] }),
            words({ words: 'Cut', cut: 20 }),
          ],
          overlaps: [{ one: 'Under', other: 'Over' }],
        }),
        page(),
      ],
      HOW,
    )
    expect(found.map((one) => one.rule)).toEqual([
      'small',
      'contrast',
      'clipped',
      'overlap',
      'wide',
    ])
    expect(found[0]?.what).toBe('smaller than 12 px: “Tiny” at 9.0 px (phone)')
  })

  it('leaves large words that are fainter, and words on a picture', () => {
    const grey = [130, 130, 130]
    expect(rules({ texts: [words({ colour: grey, size: 30 }), words({ behind: null })] })).toEqual(
      [],
    )
    expect(rules({ texts: [words({ colour: grey })] })).toEqual(['contrast'])
  })

  it('counts past the first few, and says of the dark only what the light did not', () => {
    const faint = (n: number) => words({ words: `Faint ${n}`, colour: [190, 190, 190] })
    const texts = [1, 2, 3, 4, 5].map(faint)
    const dark = { name: 'desk', scheme: 'dark' as const }
    const found = judge([page({ texts }), page({ ...dark, texts })], HOW)
    expect(found).toHaveLength(1)
    expect(found[0]?.what).toMatch(/Faint 3.*; and 2 more$/)
    expect(judge([page(), page({ ...dark, texts })], HOW)[0]?.what).toMatch(
      /^too faint in the dark/,
    )
  })
})

describe('a video', () => {
  const VTT = `WEBVTT

NOTE nothing

1
00:00:01.000 --> 00:00:01.400 line:120%
<b>Far too many words to read in less than half a second</b>

00:01:05.000 --> 00:01:09.000 line:80%
Plain enough
`
  it('has captions up long enough, on the screen', () => {
    const cues = cuesIn(VTT)
    expect(cues.map((one) => one.from)).toEqual([1, 65])
    expect(judgeCaptions(cues).map((one) => one.rule)).toEqual(['caption-time', 'caption-place'])
    expect(judgeCaptions(cues.slice(1))).toEqual([])
    expect(cuesIn('1\r\n00:00:02,500 --> 00:00:04,000\r\nAs SubRip writes it')[0]?.from).toBe(2.5)
    expect(clock(65)).toBe('1:05')
  })

  const heard = (...loud: number[]) =>
    loud.map((one, at) => `[ebur128] t: ${at}   TARGET:-23 LUFS    M:${one} S:-20`).join('\n')
  it('is not suddenly loud, and a silent one is not judged', () => {
    expect(judgeLoudness(heard(-120.7, -23, -24, -22, -8, -7, -23))).toEqual([
      { rule: 'loudness', what: 'suddenly louder than the rest: by 15 LU at 0:04' },
    ])
    expect(judgeLoudness(heard(-23, -24, -19))).toEqual([])
    expect(judgeLoudness(heard(-120.7, -120.7))).toBeNull()
  })
})
