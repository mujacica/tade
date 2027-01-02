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
  { name: 'tablet-up', width: 820, height: 1180 },
  { name: 'tablet-side', width: 1180, height: 820 },
] as const

const HAS = new Set([
  '.ptab',
  '.grp-fold',
  '.row',
  '.find-press',
  '.fb-money',
  '.fb-step',
  '.card-step',
  '.side-head-act',
  '.side-row-more',
  '.drawer-terminals',
  '.terminals-drawer',
  '.terminals-tablet',
  '.nav-tade',
  '.keyboard-up',
  '.tade',
  '.top',
  '.pushed',
  '.on-talk',
  '.grip',
  '.grip-orch',
  '.term-name',
  '.term-beside',
  '.term-screen',
  '.term-keys',
  '.talk-field',
  '.todo-list',
  '.todo-more',
  '.wtop',
  '.is-line',
  '.about-body',
  '.decide',
  '.pane',
  '.only-how',
  '.is-tight',
  '.talk-row',
  '.run-pick',
  '.screen-pane',
  '.terminals-screen',
  '.term',
  '.tabs',
  '.tab',
  '.on-inbox',
  '.list',
  '.side',
  '.on-agents',
  '.composer',
  '.footbar',
  '.has-aside',
  '.rail-right',
  '.latest',
  '.work',
])

/** What a desk's sheet is read for besides: the machine rail's own parts. */
const HAS_DESK = new Set([
  ...HAS,
  '.rail',
  '.rail-inbox',
  '.rail-threads',
  '.rail-todos',
  '.rail-rule',
  '.rail-brand',
  '.has-rail',
])

/** The last value a property is given for one selector, in the order the sheet has it. */
function lastOf(sheet: string, selector: string, property: string, root = ''): string | null {
  // `root` is what the rule asks of `:root` too (`:not(.rail-right)`), as the sheet scopes it.
  const wanted = root === '' ? `.f ${selector}` : `.still-html.f${root} ${selector}`
  let found: string | null = null
  for (const rule of sheet.split('}')) {
    const at = rule.indexOf('{')
    if (at === -1) continue
    const selectors = rule.slice(0, at).split(',')
    if (!selectors.some((one) => one.trim() === wanted)) continue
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
      expect(tall('.row')).toBeGreaterThanOrEqual(44)
      expect(tall('.find-press')).toBeGreaterThanOrEqual(44)
      expect(tall('.fb-money')).toBeGreaterThanOrEqual(44)
      expect(px(lastOf(sheet, '.card-step', 'min-width'))).toBeGreaterThanOrEqual(44)
      // The foot's ‹ › are a thumb wide and the foot's own height: no taller line for them.
      expect(px(lastOf(sheet, '.fb-step', 'width'))).toBeGreaterThanOrEqual(44)
      expect(px(lastOf(sheet, '.side-head-act', 'min-width'))).toBeGreaterThanOrEqual(44)
      expect(px(lastOf(sheet, '.side-row-more', 'min-width'))).toBeGreaterThanOrEqual(44)
      expect(tall('.tab')).toBeGreaterThanOrEqual(48)
    })
  }

  it('gives native selects an explicit thumb height, and leaves the desk alone', () => {
    // WebKit can ignore min-height on a native select; the height is the part it honours.
    const touch = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(touch, 'select', 'height')).toBe('var(--tap)')
    const desk = sheetFor({ width: 1440, height: 900, pointer: 'fine', scope: 'f' }, HAS)
    expect(lastOf(desk, 'select', 'height')).toBeNull()
  })

  it('gives a tablet the desk’s orchestrator row and keeps its terminal tabs visible', () => {
    for (const [width, height] of [
      [820, 1180],
      [1180, 820],
    ] as const) {
      const sheet = sheetFor({ width, height, pointer: 'coarse', scope: 'f' }, HAS)
      expect(
        lastOf(sheet, '.still-body:not(.on-talk)', 'grid-template-rows', '.terminals-tablet'),
      ).toBe('var(--h-top) auto minmax(0, 1fr) var(--h-orch) var(--h-foot)')
      expect(
        lastOf(sheet, '.still-body:not(.on-talk)', '--h-line', '.terminals-tablet.nav-tade'),
      ).toBe('45px')
      expect(
        lastOf(sheet, '.still-body:not(.on-talk) > .tade', 'display', '.terminals-tablet.nav-tade'),
      ).toBe('flex')
      // The foot owns the home indicator; a wide landscape tablet must not add
      // it to the terminal keys a second time and overflow into the foot.
      expect(lastOf(sheet, '.term-keys', 'padding-bottom')).toBe('var(--s2)')
      expect(lastOf(sheet, '.term-beside > .term', 'overflow-y', '.terminals-tablet')).toBe('auto')
      expect(lastOf(sheet, '.term-screen', 'min-height')).toBe('72px')
    }
  })

  // The inset is kept inside what is at the bottom, never as a band of the body
  // under it (phone.css), and only while the keyboard is down.
  it('keeps the home indicator clear without the bottom tabs, unless the keyboard is up', () => {
    const sheet = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body', 'padding-bottom')).toBeNull()
    expect(sheet).toContain('.still-html.f:not(.keyboard-up) .list{padding-bottom: var(--sab)}')
    // What scrolls ends above the band, so a row mid-scroll is never under it
    // (browser-desk.ts measured the side's Work and Projects' rows there).
    expect(sheet).toContain(
      '.still-html.f:not(.keyboard-up) :is(.side, .screen:not(:has(> .dock)) > .scroll){margin-bottom: var(--sab)}',
    )
    expect(sheet).toContain(
      '.still-html.f:not(.keyboard-up) :is(.tade .talk-dock, .pane > .dock, .screen > .dock){padding-bottom: max(var(--s2), var(--sab))}',
    )
  })

  // The Threads place's columns end above the band, so its box and every row scrolled
  // in the sidebar or a channel's page are clear of it, not the box alone.
  it('keeps the Threads place above the home indicator, its composer with it', () => {
    const sheet = sheetFor(
      { width: 390, height: 844, pointer: 'coarse', scope: 'f' },
      new Set([...HAS, '.th-grid', '.th-box']),
    )
    expect(lastOf(sheet, '.th-grid', 'margin-bottom')).toBe('var(--sab)')
  })

  // Too short for a dock, the screen scrolls rather than its `.scroll` (work.css),
  // so the screen is what ends above the band: browser-desk-plain.ts measured
  // Notes' and Usage's rows under the home indicator at duo-small-side, and a
  // project's screen, whose dock scrolls with it there, its queue and rows too.
  it('ends a short screen above the home indicator, not the column inside it', () => {
    const has = new Set([...HAS, '.screen', '.scroll', '.dock'])
    const sheet = sheetFor({ width: 678, height: 466, pointer: 'coarse', scope: 'f' }, has)
    expect(sheet).toContain(
      '.still-html.f:not(.keyboard-up) .screen-pane > .screen{margin-bottom: var(--sab)}',
    )
    expect(sheet).toContain(
      '.still-html.f:not(.keyboard-up) .screen:not(:has(> .dock)) > .scroll{margin-bottom: 0}',
    )
    expect(sheet).toContain(
      '.still-html.f:not(.keyboard-up) .screen-pane > .screen > .dock{padding-bottom: var(--s2)}',
    )
    const tall = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, has)
    expect(tall).not.toContain('.screen-pane > .screen{margin-bottom')
  })

  // browser-desk-docs.ts measured Decide and Delete it in the band at every narrow size, and
  // the head of a document under the status bar once Decide was opened on a small Duo.
  it('ends an open document and its presses above the home indicator', () => {
    const has = new Set([...HAS, '.doc-pane', '.doc-decide', '.scroll', '.in', '.asked-of'])
    const at = (width: number, height: number) =>
      sheetFor({ width, height, pointer: 'coarse', scope: 'f' }, has)
    const band = '.still-html.f:not(.keyboard-up) .doc-pane{margin-bottom: var(--sab)}'
    for (const sheet of [at(390, 844), at(466, 678), at(678, 466), at(669, 951)]) {
      expect(sheet).toContain(band)
      // What is placed in the document's words scrolls with them, and a long question in itself.
      expect(lastOf(sheet, '.doc-pane > .scroll', 'position')).toBe('relative')
      expect(lastOf(sheet, '.doc-decide .in > .asked-of', 'flex')).toBe('0 1 auto')
    }
    // Wider, the foot bar under it keeps the band.
    expect(at(951, 669)).not.toContain(band)
  })

  it('scrolls a document too short for its open presses, never lays them on the foot', () => {
    const has = new Set([...HAS, '.doc-pane', '.doc-decide', '.is-open', '.scroll'])
    const sheet = sheetFor({ width: 844, height: 390, pointer: 'coarse', scope: 'f' }, has)
    expect(lastOf(sheet, '.doc-pane:has(> .is-open)', 'overflow-y')).toBe('auto')
    expect(lastOf(sheet, '.doc-pane > .doc-decide.is-open', 'flex-shrink')).toBe('0')
    expect(lastOf(sheet, '.doc-pane > .doc-decide.is-open', 'max-height')).toBe('none')
  })

  it('keeps the document fixed and the real top inset inside its row', () => {
    const sheet = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body', 'position')).toBe('fixed')
    expect(lastOf(sheet, '.still-body', 'overscroll-behavior')).toBe('none')
    expect(lastOf(sheet, '.still-body', '--h-top')).toBe('calc(52px + var(--sat))')
    expect(sheet).toContain('.still-html.f{overflow: hidden}')
    expect(lastOf(sheet, '.keyboard-up .still-body', 'top')).toBe('0')
    // At 951×669 WebKit scrolled the old document to 84px and kept that offset
    // after blur; the fixed body above makes the same programmatic scroll a no-op.
  })

  // Newest floats over the last lines on a phone, Tade's and an agent's, and is
  // pressed like anything else: browser-desk-agent.ts measured it 66.5×24.
  it('gives Newest a thumb on a phone', () => {
    const sheet = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    for (const selector of ['.tade > .latest', '.work > .latest']) {
      expect(lastOf(sheet, selector, 'height')).toBe('var(--tap)')
      expect(lastOf(sheet, selector, 'min-width')).toBe('var(--tap)')
    }
  })

  it('charges the real top inset once above an agent', () => {
    const open = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(open, '.wtop.is-line', 'padding')).toBe('0 var(--s4) 0 0')
    const short = sheetFor({ width: 844, height: 390, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(short, '.still-body.pushed .wtop.is-line', 'padding-top')).toBe('var(--sat)')
  })

  it('on its side, inside an agent, gives it the top bar and the strip', () => {
    const sheet = sheetFor({ width: 844, height: 390, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body.pushed', '--h-top')).toBe('0px')
    expect(lastOf(sheet, '.still-body.pushed .top', 'display')).toBe('none')
    expect(lastOf(sheet, '.still-body.pushed:not(.on-talk) .tade', 'display')).toBe('none')
  })

  it('scrolls a shell to its second row of keys, never under the strip, on the Duo', () => {
    const sheet = sheetFor({ width: 466, height: 678, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.screen-pane > .terminals-screen', 'overflow-y')).toBe('auto')
    expect(lastOf(sheet, '.terminals-screen > .term', 'flex')).toBe('1 0 auto')
  })

  it('keeps Back on Terminals on a Duo, a tablet and a narrow window', () => {
    const css = readFileSync(new URL('../src/assets/next/pane.css', import.meta.url), 'utf8')
    const rule =
      css.match(/@media \(min-width: 721px\) and \(max-width: 1100px\) \{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(rule).toContain('> .terminals-screen:not([hidden])')
    expect(rule).toContain('.top-back')
    expect(rule).toContain('display: inline-flex')
    expect(rule).toContain('min-width: 44px')
    expect(rule).toContain('min-height: 44px')
  })

  it('gives the box a shell is renamed in a thumb', () => {
    const sheet = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(px(lastOf(sheet, '.term-name input', 'min-height'))).toBeGreaterThanOrEqual(44)
  })

  // Under 72px of an agent's or Tade's conversation is the harness's `room`: these
  // are what keep it, read the way browser-desk-agent.ts and -talk.ts measured them.
  it('keeps three lines of the conversation over two lines typed and two files, low', () => {
    const sheet = sheetFor({ width: 594, height: 368, pointer: 'coarse', scope: 'f' }, HAS)
    expect(px(lastOf(sheet, '.talk-field textarea', 'max-height'))).toBeLessThanOrEqual(64)
  })

  it('gives an open list on the line over an agent a fifth of the screen', () => {
    const sheet = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    // 20dvh of 669px, as the pictures read a height.
    expect(px(lastOf(sheet, '.is-line > .todo-list', 'max-height'))).toBeLessThanOrEqual(134)
    expect(px(lastOf(sheet, '.is-line > .about-body', 'max-height'))).toBeLessThanOrEqual(134)
    // What it asks is drawn small as low as the line goes (`LOW`, pane.js).
    expect(lastOf(sheet, '.pane > .decide.is-tight', 'max-height')).toBe('66%')
  })

  // A question left 0 to 67px of the conversation there (`browser-desk-docs.ts`, 'room').
  it('scrolls what an agent asks in itself on a small Duo on its side, its box one row', () => {
    for (const size of [
      { width: 678, height: 466 },
      { width: 594, height: 368 },
    ]) {
      const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
      expect(lastOf(sheet, '.pane > .decide.is-tight', 'overflow-y')).toBe('auto')
      expect(
        lastOf(
          sheet,
          '.pane:has(> .decide:not([hidden])) .talk-row:has(> .run-pick:not([hidden]))',
          'flex-wrap',
        ),
      ).toBe('nowrap')
      // The pane itself never scrolls its conversation, or its head, away.
      expect(
        lastOf(sheet, '.pane:not(:has(> .is-line)):has(> .decide:not([hidden]))', 'overflow-y'),
      ).toBeFalsy()
    }
  })

  it('opens an agent’s to-do list to a fifth of a phone, and a quarter of a desk', () => {
    const phone = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(px(lastOf(phone, '.todo-list', 'max-height'))).toBeLessThanOrEqual(0.22 * 844)
    const desk = sheetFor({ width: 1440, height: 900, pointer: 'fine', scope: 'f' }, HAS)
    expect(px(lastOf(desk, '.todo-list', 'max-height'))).toBeLessThanOrEqual(0.26 * 900)
  })

  // The open list left 35px of the conversation in a small Duo's tab; its side keeps its room.
  it('limits an open to-do list in a small Duo tab without changing its side', () => {
    const tab = sheetFor({ width: 594, height: 368, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(tab, '.todo-list', 'overflow')).toBe('auto')
    expect(px(lastOf(tab, '.todo-list', 'max-height'))).toBeLessThanOrEqual(0.22 * 368)
    expect(lastOf(tab, '.todo-more', 'display')).toBe('none')
    expect(lastOf(tab, '.todo-more:not([hidden])', 'display')).toBe('block')
    const side = sheetFor({ width: 678, height: 466, pointer: 'coarse', scope: 'f' }, HAS)
    expect(px(lastOf(side, '.todo-list', 'max-height'))).toBe(0.4 * 466)
    expect(lastOf(side, '.todo-more:not([hidden])', 'display')).toBeNull()
  })

  it('takes only the indicator clearance into a wide foot, not a second band', () => {
    const root = ':not(.rail-right)'
    for (const size of [
      { width: 820, height: 1180 },
      { width: 1180, height: 820 },
    ]) {
      const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
      expect(lastOf(sheet, '.still-body', '--foot-clearance', root)).toBe(
        'min(var(--sab), var(--home-indicator))',
      )
      // 1px border + 44px row + min(21px inset, 13px indicator) = 58px.
      expect(lastOf(sheet, '.still-body', '--h-foot', root)).toBe(
        'calc(45px + var(--foot-clearance))',
      )
      expect(lastOf(sheet, '.footbar', 'padding-bottom', root)).toBe('var(--foot-clearance)')
      expect(lastOf(sheet, '.still-body > .tabs', 'padding-bottom', root)).toBe(
        'max(var(--s2), var(--foot-clearance))',
      )
    }
    // A phone, a landscape phone and a closed Duo keep their existing rule.
    for (const size of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 951, height: 669 },
    ]) {
      const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
      expect(lastOf(sheet, '.still-body', '--foot-clearance')).toBe('var(--sab)')
      expect(lastOf(sheet, '.still-body', '--h-foot')).toBe('calc(45px + var(--sab))')
      expect(lastOf(sheet, '.footbar', 'padding-bottom')).toBe('var(--sab)')
    }
    // A fine-pointer desk has no band and keeps its original 34px foot.
    const desk = sheetFor({ width: 1440, height: 900, pointer: 'fine', scope: 'f' }, HAS)
    expect(lastOf(desk, '.still-body', '--h-foot')).toBe('calc(34px + var(--sab))')
    expect(lastOf(desk, '.footbar', 'padding')).toBe('0 var(--s3) var(--sab)')
  })

  it('removes the wide foot clearance while the keyboard is up', () => {
    const root = ':not(.rail-right).keyboard-up'
    for (const size of [
      { width: 820, height: 1180 },
      { width: 1180, height: 820 },
    ]) {
      const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
      expect(lastOf(sheet, '.still-body', '--foot-clearance', root)).toBe('0px')
      expect(lastOf(sheet, '.still-body', '--h-foot', root)).toBe('45px')
      expect(lastOf(sheet, '.footbar', 'padding-bottom', root)).toBe('0')
      expect(lastOf(sheet, '.still-body > .tabs', 'padding-bottom', root)).toBe('0')
    }
    // The closed-Duo phone rule also matches an open strip; the open foot's
    // more specific rule must keep its rail on the keyboard edge.
    const strip = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    expect(
      lastOf(strip, '.still-body > .tabs', 'padding-bottom', '.has-aside.rail-right.keyboard-up'),
    ).toBe('0')
  })
})

// The redesign: one model at every size. The screens down the right on a wide
// screen and a floating bar along the bottom on a narrow one (Amir, 29 Dec: "Bottom
// tab bar on narrow screens, side rail on wide"); the orchestrator and the Inbox
// whole pages on a touch screen; the agents split beside the one open. Each read
// the way the pictures read them, so a size is drawn the same whether the page
// opened in it or turned into it: there is nothing here but the size.
describe('one navigation model', () => {
  const ALL = [
    ...TOUCH,
    { name: 'tablet-up', width: 820, height: 1180 },
    { name: 'tablet-side', width: 1180, height: 820 },
  ] as const

  for (const size of ALL) {
    const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
    if (size.width > 720)
      it(`stands the screens down the right on a wide screen: ${size.name}`, () => {
        expect(lastOf(sheet, '.still-body > .tabs', 'position')).toBe('absolute')
        expect(lastOf(sheet, '.still-body > .tabs', 'flex-direction')).toBe('column')
        expect(lastOf(sheet, '.still-body > .tabs', 'top')).toBe('0')
        expect(lastOf(sheet, '.still-body > .tabs', 'bottom')).toBe('0')
        expect(lastOf(sheet, '.still-body', 'padding-right')).toContain('var(--w-nav)')
        expect(sheet).not.toContain('grid-area: tabs')
      })
    else
      it(`floats the screens in a bar along the bottom on a narrow phone, nothing down the right: ${size.name}`, () => {
        const phone = ':not(.rail-right)'
        expect(lastOf(sheet, '.still-body', '--w-nav')).toBe('0px')
        // The body's foot, not the viewport's: a home-screen app's may end above the glass (`room.js`).
        expect(lastOf(sheet, '.still-body > .tabs', 'position')).toBe('absolute')
        expect(lastOf(sheet, '.still-body > .tabs', 'flex-direction', phone)).toBe('row')
        // On the home indicator's band, never in it, and each press a thumb's size.
        expect(lastOf(sheet, '.still-body > .tabs', 'inset', phone)).toBe(
          'auto var(--sar) max(var(--s2), var(--sab)) var(--sal)',
        )
        expect(lastOf(sheet, '.still-body > .tabs .tab', 'min-height', phone)).toBe('44px')
        expect(lastOf(sheet, '.still-body > .tabs .tab', 'min-width', phone)).toBe('44px')
        // Gone inside an agent and while the keys are up.
        expect(lastOf(sheet, '.still-body.pushed > .tabs', 'display', phone)).toBe('none')
      })

    it(`gives Tade and the Inbox the whole page on a touch screen: ${size.name}`, () => {
      if (size.width > 720) {
        // Tade is its one 28px line under the work (`talk.css`'s `is-line`), never a strip.
        expect(lastOf(sheet, '.still-body', 'grid-template-rows')).toContain('var(--h-line)')
        expect(lastOf(sheet, '.still-body.on-inbox:not(.pushed) > .list', 'grid-column')).toBe(
          '2 / -1',
        )
      } else {
        expect(lastOf(sheet, '.list', 'grid-area')).toBe('main')
      }
    })
  }

  it('keeps the orchestrator’s strip under the agents on a wide desk, as the window has it', () => {
    const desk = sheetFor({ width: 1440, height: 900, pointer: 'fine', scope: 'f' }, HAS)
    expect(lastOf(desk, '.still-body:not(.on-talk) > .tade', 'display')).toBeNull()
  })

  // The one navigation model (a82b3f645) stood Inbox, Agents and Tade down the
  // right at every size, which was meant for a Duo's strip and a phone's thumb:
  // on a laptop it moved the Inbox off the machine rail into a column of its own.
  it('keeps a desk’s screens where they were: the Inbox on the machine rail, nothing down the right', () => {
    for (const width of [1280, 1440, 1920]) {
      const desk = sheetFor({ width, height: 900, pointer: 'fine', scope: 'f' }, HAS_DESK)
      expect(lastOf(desk, '.still-body > .tabs', 'display')).toBe('none')
      expect(lastOf(desk, '.still-body', '--w-nav')).toBe('0px')
      expect(lastOf(desk, '.rail-inbox', 'display')).toBe('grid')
      // Threads too: with the screens down the right hidden, the rail is its way in.
      expect(lastOf(desk, '.rail-threads', 'display')).toBe('grid')
      expect(lastOf(desk, '.rail-todos', 'display')).toBe('grid')
      expect(lastOf(desk, '.rail-rule', 'display')).toBe('block')
      // With one machine as well as several: the Inbox's tile is the way to it.
      expect(lastOf(desk, '.still-body:not(.has-rail) .rail', 'display')).toBe('flex')
      // And its column as wide as a rail: `body:not(.has-rail)`'s nought is the
      // more specific rule, so the desk's must name it too (28 Dec: one
      // machine's desk drew the rail, and Threads on it, a pixel wide).
      expect(lastOf(desk, '.still-body:not(.has-rail)', '--w-rail')).toBe('64px !important')
    }
  })

  it('keeps the screens where a thumb is: a phone, a Duo, a touch screen and a narrow window', () => {
    for (const size of [
      { width: 390, height: 844, pointer: 'coarse' },
      { width: 466, height: 678, pointer: 'coarse' },
      { width: 669, height: 951, pointer: 'coarse' },
      { width: 951, height: 669, pointer: 'coarse' },
      { width: 1440, height: 900, pointer: 'coarse' },
      { width: 1000, height: 800, pointer: 'fine' },
    ] as const) {
      const sheet = sheetFor({ ...size, scope: 'f' }, HAS_DESK)
      expect(lastOf(sheet, '.still-body > .tabs', 'display')).toBe('flex')
      expect(lastOf(sheet, '.rail-inbox', 'display')).toBe('none')
      expect(lastOf(sheet, '.rail-threads', 'display')).toBe('none')
      expect(lastOf(sheet, '.rail-todos', 'display')).toBe('none')
    }
  })

  // The done-gate's phone shot (2026-12-28): the Inbox's "10" stood half off the rail, a digit a line.
  it('keeps the Inbox’s count on one line, over its icon, in the bar on a phone', () => {
    const sheet = sheetFor(
      { width: 390, height: 844, pointer: 'coarse', scope: 'f' },
      new Set([...HAS, '.n']),
    )
    const phone = ':not(.rail-right)'
    expect(lastOf(sheet, '.still-body > .tabs .tab .n', 'white-space', phone)).toBe('nowrap')
    expect(lastOf(sheet, '.still-body > .tabs .tab .n', 'left', phone)).toBe('calc(50% + 4px)')
  })

  // The same shot: the way back stood centred in its 44px, a long way from Tade's mark.
  it('keeps an agent head’s way back against Tade’s mark on a phone', () => {
    const sheet = sheetFor(
      { width: 390, height: 844, pointer: 'coarse', scope: 'f' },
      new Set([...HAS, '.agent-bar', '.is-compact', '.mh', '.back', '.agent-machine']),
    )
    const back = '.agent-bar.is-compact > .mh > .back'
    expect(lastOf(sheet, back, 'padding-left')).toBe('var(--s1)')
    expect(lastOf(sheet, '.agent-bar.is-compact > .mh > .agent-machine', 'justify-content')).toBe(
      'flex-start',
    )
  })

  // Amir's closed Duo (2026-12-31): the mark stood level with the name, above the middle of a
  // head of two lines.
  it.each([
    [390, 844],
    [466, 678],
    [669, 951],
  ])('centres Tade’s mark on both lines of an agent’s head at %i×%i', (width, height) => {
    const sheet = sheetFor(
      { width, height, pointer: 'coarse', scope: 'f' },
      new Set([
        ...HAS,
        ...['.agent-bar', '.is-compact', '.mh', '.agent-machine', '.agent-name', '.agent-vitals'],
        ...['.has-brow', '.bars', '.note'],
      ]),
    ).replace(/\s+/g, ' ')
    const mark =
      '.agent-bar.is-compact > .mh:has(> .agent-name > .agent-vitals:not([hidden]):not(:empty)) > .agent-machine'
    expect(lastOf(sheet, mark, 'grid-row')).toBe('1 / -1')
    expect(lastOf(sheet, mark, 'align-self')).toBe('center')
    // And nothing of the second line is under it.
    expect(sheet).not.toMatch(/\.agent-vitals\s*\{[^}]*grid-column: 1/)
  })

  // The done-gate's phone shot (2026-12-30): the head's tokens and time were cut off under
  // its presses, the context bar squeezed beside the name; the words sat 18px in from the
  // cards and the composer, and a code block ran off the right edge.
  it('lays an agent head out in two lines and keeps one gutter on a phone', () => {
    const sheet = sheetFor(
      { width: 390, height: 844, pointer: 'coarse', scope: 'f' },
      new Set([
        ...HAS,
        '.agent-bar',
        '.is-compact',
        '.mh',
        '.agent-name',
        '.agent-vitals',
        '.mruns',
        '.ti-reply',
        '.say-it',
        '.said',
        '.ui-md',
        '.dock',
        '.acts',
        '.head-primary',
      ]),
    )
    const head = '.agent-bar.is-compact > .mh'
    expect(lastOf(sheet, head, 'display')).toBe('grid')
    expect(lastOf(sheet, '.agent-bar .agent-vitals', 'grid-row')).toBe('2')
    // One line that gives up whole pieces (`agent-head.js`, 73f147558): never a figure cut in two.
    expect(lastOf(sheet, '.agent-bar .agent-vitals', 'white-space')).toBe('nowrap')
    expect(lastOf(sheet, '.agent-bar.is-compact .mruns:not([hidden])', 'grid-row')).toBe('2')
    expect(lastOf(sheet, '.agent-bar.is-compact .mh h2', 'grid-row')).toBe('1')
    expect(lastOf(sheet, '.ti-reply .say-it', 'padding-left')).toBe('0')
    expect(lastOf(sheet, '.pane > .dock', 'padding')).toBe('var(--s1) var(--s4)')
    expect(lastOf(sheet, '.ui-md pre', 'white-space')).toBe('pre-wrap')
    // Start now's box ends on the 16px edge: the bar's 8px and 8px more.
    expect(lastOf(sheet, `${head} > .acts > .head-primary:not(.is-stop)`, 'margin-right')).toBe(
      'var(--s2)',
    )
  })

  // Amir (29 Dec): "move the menu on duo to the right and keep it down on normal
  // phones". 20c0d4523 floated the bar at every width under 720px, the Duo's too.
  // The Duo is told by `rail-right` (`railRight`: its strip or its upright fold),
  // never the width, so every bar rule must ask for a phone and none a Duo.
  for (const size of [
    { name: 'Duo closed', width: 466, height: 678 },
    { name: 'Duo upright', width: 669, height: 951 },
  ] as const)
    it(`keeps the screens down the right on a ${size.name}, the bar a phone's alone`, () => {
      const sheet = sheetFor({ ...size, pointer: 'coarse', scope: 'f' }, HAS)
      for (const rule of sheet.split('}')) {
        const at = rule.indexOf('{')
        if (at === -1 || !/position: fixed|flex-direction: row/.test(rule)) continue
        for (const one of rule.slice(0, at).split(','))
          if (/\.still-body > \.tabs$/.test(one.trim()))
            expect(one.trim()).toBe('.still-html.f:not(.rail-right) .still-body > .tabs')
      }
      // As wide: down the right, at its foot, and its room in the body's right padding.
      expect(lastOf(sheet, '.still-body > .tabs', 'position')).toBe('absolute')
      expect(lastOf(sheet, '.still-body > .tabs', 'flex-direction')).toBe('column')
      expect(lastOf(sheet, '.still-body', '--w-nav', '.rail-right:not(.has-aside)')).toBe('64px')
      expect(lastOf(sheet, '.still-body', 'padding-right')).toContain('var(--w-nav)')
      // Its page ends at its own foot: the bar's room is kept only where there is a bar.
      expect(sheet).toContain(
        '.still-html.f:not(.keyboard-up, .rail-right) .still-body:not(.pushed):has(> .top){padding-bottom: calc(var(--h-nav)',
      )
    })

  it('stands the screens in a Duo’s strip at its foot, taking no width from the page', () => {
    const sheet = sheetFor({ width: 951, height: 669, pointer: 'coarse', scope: 'f' }, HAS)
    expect(sheet).toContain('.still-html.f.has-aside .still-body{--w-nav: 0px}')
    // At its foot, as the screens stand at every size, and nothing in the strip moves them.
    expect(lastOf(sheet, '.still-body > .tabs', 'justify-content')).toBe('flex-end')
    expect(sheet).not.toMatch(/\.has-aside \.still-body > \.tabs\{[^}]*justify-content/)
  })

  it('centres every box’s one line against its presses, in one rule for all of them', () => {
    for (const [width, pointer, row] of [
      [390, 'coarse', '44px'],
      [820, 'coarse', '44px'],
      [1440, 'fine', '36px'],
    ] as const) {
      const sheet = sheetFor({ width, height: 900, pointer, scope: 'f' }, HAS)
      expect(lastOf(sheet, '.composer', '--box-row')).toBe(row)
      expect(lastOf(sheet, '.composer textarea', 'min-height')).toBe('var(--box-row)')
      expect(lastOf(sheet, '.composer textarea', 'padding')).toBe(
        'calc((var(--box-row) - 1.45em) / 2) var(--s3)',
      )
    }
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
