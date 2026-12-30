import { describe, expect, it } from 'vitest'
import type { Still } from '../../web/scripts/still.ts'
import { escapeAttribute, shot } from '../scripts/ansi-svg.ts'
import { pageReel } from '../scripts/page-svg.ts'
import { EMPTY } from '../scripts/terminal.ts'

// A `"` left bare inside an attribute ends it early: the SVG is no longer XML,
// and an `<img>` of it — which is how the README and tade-web show these —
// draws nothing at all, with no error anywhere. There is no XML parser among
// the dependencies, so the opening tag is held to the one shape XML allows:
// every attribute a name, `="`, then no `"` and no `<` until the closing quote.
const OPENING_TAG = /^<svg(?: [\w:-]+="[^"<]*")*>/

const QUOTED = `the "away" page, as it's drawn`

const still: Still = {
  path: '/',
  width: 120,
  height: 80,
  pointer: 'fine',
  rootClass: '',
  theme: 'dark',
  bodyClass: '',
  body: '<p>hi</p>',
  title: '',
}

const labelOf = (svg: string) => svg.match(/aria-label="([^"]*)"/)?.[1]

describe('the pictures as XML', () => {
  it('escapes both quotes inside an attribute, and still the ampersand first', () => {
    expect(escapeAttribute(`a "b" & 'c' <d>`)).toBe('a &quot;b&quot; &amp; &apos;c&apos; &lt;d&gt;')
  })

  it("keeps a page reel's label whole when it holds quotes", () => {
    const svg = pageReel([{ stills: [still], hold: 1, caption: QUOTED, about: QUOTED }], {
      width: 120,
      height: 80,
      label: QUOTED,
    })
    expect(svg).toMatch(OPENING_TAG)
    expect(labelOf(svg)).toBe('the &quot;away&quot; page, as it&apos;s drawn')
    // Between tags a quote is only a quote, so a caption keeps its own.
    expect(svg).toContain(`>${QUOTED}</text>`)
  })

  it("keeps a terminal shot's label whole when its title holds a quote", () => {
    const svg = shot([[EMPTY, EMPTY]], { title: QUOTED })
    expect(svg).toMatch(OPENING_TAG)
    expect(labelOf(svg)).toBe('the &quot;away&quot; page, as it&apos;s drawn')
  })

  it('never lets what a frame is about close or break its comment', () => {
    const svg = pageReel(
      [{ stills: [still], hold: 1, caption: 'c', about: 'before --> after --- end-' }],
      { width: 120, height: 80, label: 'l' },
    )
    // The sprite carries the page's own comments (`next/index.html`) ahead of the frame's.
    const comments = [...svg.matchAll(/<!--([\s\S]*?)-->/g)].map((one) => one[1] ?? '')
    expect(comments.find((one) => one.includes('before'))).toContain('after')
    for (const comment of comments) expect(comment).not.toContain('--')
  })
})
