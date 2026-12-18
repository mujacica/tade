import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'
import { SIZES } from '../src/assets/next/sizes.js'

// What the stylesheets give a touch screen at the sizes `scripts/browser-desk.ts`
// walks in a real browser. That walk is by hand, never in CI, and the redesign
// went in without it: the project tabs, the Inbox's folds, Find and the foot
// bar's presses were 22 to 35 pixels tall under a thumb, and a phone on its
// side kept the top bar and the whole strip over an agent, which left what it
// asks under its own box. This holds the rules that fixed it, read the way the
// pictures read them, so the next change that loses one is told in seconds.

const TOUCH = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'duo-small-tab', width: 594, height: 368 },
  { name: 'duo-large', width: 951, height: 669 },
  { name: 'phone-side', width: 844, height: 390 },
] as const

const HAS = new Set([
  '.ptab',
  '.grp-fold',
  '.find-press',
  '.fb-b',
  '.fb-money',
  '.card-step',
  '.tade',
  '.top',
  '.pushed',
  '.on-talk',
  '.grip',
  '.grip-orch',
])

/** The last value a property is given for one selector, in the order the sheet has it. */
function lastOf(sheet: string, selector: string, property: string): string | null {
  let found: string | null = null
  for (const rule of sheet.split('}')) {
    const at = rule.indexOf('{')
    if (at === -1) continue
    const selectors = rule.slice(0, at).split(',')
    if (!selectors.some((one) => one.trim() === `.f ${selector}`)) continue
    for (const declaration of rule.slice(at + 1).split(';')) {
      const [name, ...value] = declaration.split(':')
      if (name?.trim() === property) found = value.join(':').trim()
    }
  }
  return found
}

const px = (value: string | null) => (value === null ? 0 : Number.parseFloat(value))

describe('a touch screen', () => {
  for (const size of TOUCH) {
    const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
    it(`gives every press a thumb's size: ${size.name}`, () => {
      const tall = (selector: string) =>
        Math.max(px(lastOf(sheet, selector, 'height')), px(lastOf(sheet, selector, 'min-height')))
      expect(tall('.ptab')).toBeGreaterThanOrEqual(44)
      expect(tall('.grp-fold')).toBeGreaterThanOrEqual(44)
      expect(tall('.find-press')).toBeGreaterThanOrEqual(44)
      expect(tall('.fb-b')).toBeGreaterThanOrEqual(44)
      expect(tall('.fb-money')).toBeGreaterThanOrEqual(44)
      expect(px(lastOf(sheet, '.card-step', 'min-width'))).toBeGreaterThanOrEqual(44)
    })
  }

  it('on its side, inside an agent, gives it the top bar and the strip', () => {
    const sheet = sheetFor({ width: 844, height: 390, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body.pushed', '--h-top')).toBe('0px')
    expect(lastOf(sheet, '.still-body.pushed .top', 'display')).toBe('none')
    expect(lastOf(sheet, '.still-body.pushed:not(.on-talk) .tade', 'display')).toBe('none')
  })

  it('takes the band under it into the foot bar, never under it', () => {
    const sheet = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body', '--h-foot')).toContain('var(--sab)')
  })
})

describe('the strip', () => {
  it('starts at the height the frame draws it at, three lines of the conversation over its box', () => {
    const frame = readFileSync(new URL('../src/assets/next/frame.css', import.meta.url), 'utf8')
    const drawn = /--h-orch:\s*(\d+)px/.exec(frame)?.[1]
    expect(Number(drawn)).toBe(SIZES.orch.start)
    // Its head is 40px and its box 74 at a desk's size: 72 left is three lines.
    expect(SIZES.orch.start - 40 - 74).toBeGreaterThanOrEqual(72)
  })
})
