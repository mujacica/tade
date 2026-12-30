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

  it('says its name once: the top bar’s, its own title kept only for a screen reader', () => {
    // By the one rule every head with a way back keeps (`is-top`), and only where the top bar is drawn.
    const title = ruled('next/pane.css', '.plain-screen > .mh.is-top > h2')
    expect(title).toContain('clip-path: inset(50%)')
    expect(title).toContain('position: absolute')
    expect(ruled('next/settings.css', '.plain-screen.is-usage .mh')).toContain('border-bottom: 0')
  })

  it('is the top bar on a phone, the range under it scrolling sideways rather than off the page', () => {
    expect(read('next/pane.css')).toMatch(
      /@media \(max-width: 720px\) \{\s*body:has\([^{]*> \.mh\.is-top\) > \.top \{\s*display: none;/,
    )
    expect(read('next/settings.css')).toMatch(
      /@media \(max-width: 720px\) \{[^}]*?\.plain-screen\.is-usage \.mh \.acts \{[^}]*overflow-x: auto;/,
    )
  })
})
