import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assetsDir } from '../src/assets.ts'

// Usage and money on the away page: one header and the page's width. The person
// asked for this after the board was drawn under three headers (the top bar's
// name, the screen's own title, and the range switch on a row of its own on a
// phone) in Settings' 54rem column, which left half a desk empty.

const read = (name: string) => readFileSync(join(assetsDir(), name), 'utf8')
const ruled = (name: string, selector: string) =>
  [
    ...read(name)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ]
    .filter((one) => (one[1] ?? '').trim() === selector)
    .map((one) => one[2] ?? '')
    .join('\n')

describe('Usage and money', () => {
  it('marks its screen, so its head and column can differ from Settings’', () => {
    expect(read('next/usage-board.js')).toMatch(
      /closest\?\.\('\.plain-screen'\)\?\.classList\.toggle\('is-usage', !node\.hidden\)/,
    )
  })

  it('takes the pane’s width rather than Settings’ reading column', () => {
    const col = ruled('next/settings.css', '.plain-screen.is-usage .col')
    expect(col).toMatch(/--col: 100%/)
    expect(col).toMatch(/max-width: 112rem/)
  })

  // Since c08e02a3a every screen with a way back keeps one rule for its head
  // (`pane.css`'s `is-top`): on a phone it is the top bar, ‹ beside the name, and
  // wider the top bar names the page, so the head's own title is a screen reader's.
  it('says its name once: the top bar’s, its own title kept only for a screen reader', () => {
    expect(read('next/screens.js')).toMatch(/plain: later\('plain-screen', ''/)
    expect(read('next/pane.css')).toMatch(
      /@media \(min-width: 721px\) \{\s*\.plain-screen > \.mh\.is-top > h2 \{[^}]*position: absolute;[^}]*clip-path: inset\(50%\);/,
    )
    expect(ruled('next/settings.css', '.plain-screen.is-usage .mh')).toContain('border-bottom: 0')
  })

  it('keeps its name beside the way back on a phone, with the range on a line under it', () => {
    expect(read('next/settings.css')).toMatch(
      /@media \(max-width: 720px\) \{\s*\.plain-screen\.is-usage \.mh \.acts \{[^}]*margin-left: 0;[^}]*overflow-x: auto;/,
    )
  })
})
