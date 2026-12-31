import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'

const HAS = new Set([
  '.agent-bar',
  '.is-compact',
  '.agent-machine',
  '.wtop',
  '.mh',
  '.mtabs',
  '.mruns',
  '.acts',
  '.mtools',
  '.back',
  '.head-state',
  '.sub',
  '.persona-mark',
  '.head-primary',
  '.is-stop',
  '.btn-words',
  '.about-toggle',
  '.is-open',
  '.tree-tab',
  '.run-pick',
  '.ctx',
  '.ctx-meter',
  '.macct',
  '.about',
  '.about-body',
  '.head-came',
  '.is-line',
  '.on-agent',
  '.top',
  '.keyboard-up',
  '.on-screen',
  '.tade',
  '.talk-scroll',
  '.work-scroll',
  '.latest',
  '.talk-dock',
  '.talk-row',
  '.talk-field',
  '.talk-clip',
  '.send',
  '.sheet-grip',
  '.is-swiping',
  '.sheet-close',
  '.over',
  '.find',
  '.signin',
  '.amenu-top',
  '.composer',
  '.dock',
  '.scroll',
  '.decide',
  '.pane',
  '.work',
  '.tab',
  '.tabs',
  '.ic',
  '.th-one',
  '.screen-pane',
  '.phone-drawer',
  '.term-picker-body',
  '.terminals-screen',
  '.term-name',
])

const layout = (width: number, pointer: 'coarse' | 'fine' = 'coarse') =>
  sheetFor({ width, height: 844, pointer, scope: 'f' }, HAS)

const read = (name: string) =>
  readFileSync(new URL(`../src/assets/next/${name}`, import.meta.url), 'utf8')

describe('a phone on its side', () => {
  const css = sheetFor({ width: 844, height: 390, pointer: 'coarse', scope: 'f' }, HAS)

  it('keeps the drawer clear of the whole camera column, unlike what is in the middle', () => {
    expect(css).toMatch(/\.over:not\(\.phone-drawer\)\s*\{[^}]*--sal: max/)
    expect(css).not.toMatch(/\.over\s*\{[^}]*--sal: max/)
  })

  it('starts New terminal’s body in from the band its heading is', () => {
    const body = [...css.matchAll(/\.term-picker-body\s*\{([^}]*)\}/g)].map((one) => one[1]).join()
    expect(body).toContain('var(--sal)')
    expect(body).toContain('var(--sar)')
  })

  it('gives the name being typed its own line, never the heading’s width', () => {
    expect(css).toMatch(/\.mh:has\(\.term-name:not\(\[hidden\]\)\)[^{]*\{\s*flex-wrap: wrap/)
    expect(css).toMatch(/\.term-name:not\(\[hidden\]\)\s*\{[^}]*min-width: 100%/)
  })
})

describe('a terminal renamed with the keyboard up', () => {
  // A phone, a phone on its side, and a closed Duo both ways up.
  it.each([
    [390, 844],
    [844, 390],
    [466, 678],
    [678, 466],
  ])('keeps the name’s box and puts only the presses away at %i×%i', (width, height) => {
    const has = new Set([...HAS, '.btn'])
    const css = sheetFor({ width, height, pointer: 'coarse', scope: 'f' }, has)
    const away = [...css.matchAll(/([^{}]*)\{\s*display: none;?\s*\}/g)]
      .flatMap((one) => (one[1] ?? '').split(/,\s*(?=\.)/))
      .filter((one) => one.includes('.keyboard-up') && one.includes('.acts'))
      .map((one) => one.trim().replace(/^.*\.acts/, '.acts'))
    expect(new Set(away)).toEqual(
      new Set(['.acts:not(:has(> .term-name:not([hidden])))', '.acts > .btn']),
    )
  })
})

describe('phone space at iPhone and Android widths', () => {
  it.each([390, 412])('keeps the agent controls in one sideways strip at %ipx', (width) => {
    const sheet = layout(width)
    expect(sheet).toContain('.f .agent-bar.is-compact')
    expect(sheet).toContain('.f .agent-bar.is-compact .agent-machine')
    expect(sheet).toContain('overflow-x: auto')
    expect(sheet).toContain('.f .agent-bar.is-compact .head-primary.is-stop .ic')
    // One row: its tabs are in its menu, and of its vitals only the context bar stays.
    expect(sheet).toContain('.f .agent-bar.is-compact .mtabs,')
    expect(sheet).toContain('.f .agent-bar.is-compact .mruns > :not(.ctx)')
    expect(sheet).toContain('.f [data-sheet-gesture]::before')
    expect(sheet).toContain('.tade > .latest')
    expect(sheet).toContain('max-height: min(')
    expect(sheet).toContain('-webkit-overflow-scrolling: touch')
    expect(sheet).not.toContain('agent-top-hidden')
  })

  it('leaves the desktop head as the original display: contents wrapper', () => {
    const sheet = layout(1280, 'fine')
    expect(sheet).toContain('.f .agent-bar')
    expect(sheet).toContain('display: contents')
    expect(sheet).not.toContain('.f .agent-bar.is-compact {')
    expect(sheet).not.toContain('.f [data-sheet-gesture]::before {')
  })

  it('keeps Newest’s row stable when it hides', () => {
    const sheet = read('talk.css')
    expect(sheet).toMatch(/\.tade > \.latest\[hidden\][\s\S]*?display: flex !important/)
    expect(sheet).toMatch(/\.tade > \.latest\[hidden\][\s\S]*?visibility: hidden/)
  })

  it('uses the shared light and dark tokens, not a phone-only palette', () => {
    const tokens = read('desk.css')
    expect(tokens).toContain('--bg: light-dark(')
    expect(tokens).toContain(':root[data-theme="light"]')
    expect(tokens).toContain(':root[data-theme="dark"]')
    const compact = read('agent-head.css').split('/* The agent-only phone strip')[1] ?? ''
    expect(compact).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

// Amir (29 Dec): the project tabs gone from Agents on a phone. 8ea129105 hid the
// top on a phone while the Threads home is shown, by `.th-one` alone; leaving
// Threads hides the screen pane and leaves the screen's own `.th-one` as it was,
// so after one visit the top, project tabs and all, stayed gone on Agents and
// every project until a reload. Only a shown pane may take the top away. Since
// c08e02a3a Threads keeps the rule every screen with a way back does (`pane.css`'s
// `is-top`) rather than one of its own, so that rule is the one held here.
describe('the top on a phone after Threads', () => {
  it('is hidden by the Threads home only while its pane is shown', () => {
    expect(read('screens.js')).toMatch(/threads: later\('threads-screen', 'Threads'/)
    const rules = sheetFor(
      { width: 390, height: 844, pointer: 'coarse', scope: 'f' },
      new Set([...HAS, '.screen', '.is-top']),
    )
      .split('}')
      .filter((rule) => /> \.top\s*$/.test(rule.split('{')[0] ?? ''))
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      expect(rule).toContain('.screen-pane:not([hidden]) > .screen:not([hidden]) > .mh.is-top')
      expect(rule).toContain('display: none')
    }
  })
})

// A landscape tablet with the agents beside it (26 Dec): its pane was as narrow
// as a phone's, and the head drew the agent's name a letter a line with Stop
// over it and no conversation under it. In a browser, `browser-desk-agent.ts`'s
// `head` look measures it at every size; here, the rules that make it so.
describe('an agent head as narrow as a tablet with the agents beside it', () => {
  const HEAD = new Set([
    '.wtop',
    '.mh',
    '.is-line',
    '.is-long',
    '.about',
    '.about-name',
    '.todo',
    '.todo-now',
    '.pane',
    '.mruns',
    '.acts',
    '.mtools',
    '.macct',
  ])
  /** Every declaration of `property` on exactly `selector`, in the cascade's order. */
  const all = (sheet: string, selector: string, property: string) =>
    sheet
      .split('}')
      .filter((rule) =>
        rule
          .slice(0, rule.indexOf('{'))
          .split(',')
          .some((one) => one.trim() === `.f ${selector}`),
      )
      .flatMap((rule) => rule.slice(rule.indexOf('{') + 1).split(';'))
      .map((one) => one.split(':'))
      .filter(([name]) => name?.trim() === property)
      .map(([, ...value]) => value.join(':').trim())
  const last = (sheet: string, selector: string, property: string) =>
    all(sheet, selector, property).at(-1) ?? null

  it.each([
    [1000, 703],
    [1000, 667],
    [768, 1024],
    [932, 430],
  ])('keeps its name to one cut line at %ix%i', (width, height) => {
    const sheet = sheetFor({ width, height, pointer: 'coarse', scope: 'f' }, HEAD)
    for (const title of ['.wtop .mh h2', '.is-line .about-name h2']) {
      expect(last(sheet, title, 'white-space'), title).toBe('nowrap')
      expect(last(sheet, title, 'text-overflow'), title).toBe('ellipsis')
      expect(last(sheet, title, 'overflow-wrap'), title).toBe('normal')
      expect(all(sheet, title, 'word-break'), title).toEqual([])
    }
    // Never squeezed to nothing: room for a few words, and the rest wraps under it.
    expect(last(sheet, '.wtop .mh h2', 'min-width')).not.toBe('0')
    expect(last(sheet, '.wtop .mh', 'flex-wrap')).toBe('wrap')
    expect(last(sheet, '.is-line > .about', 'min-width')).not.toBe('0')
    expect(last(sheet, '.is-line .about-name', 'overflow-wrap')).toBe(null)
    // The to-do line over the work says how far it is, and its list the rest.
    expect(last(sheet, '.is-line .todo-now', 'display')).toBe('none')
  })
})
