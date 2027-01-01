import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAN_TIGHT, PLAN_WARM } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PLAN_TIGHT as PAGE_TIGHT, PLAN_WARM as PAGE_WARM } from '../src/assets/next/folds.js'
import { MACHINE_TONE_COUNT } from '../src/assets/next/rail.js'
import { barsFor, ENDING_WARNS_MS, endingBar } from '../src/assets/shell.js'
import { emptyStore } from '../src/assets/store.js'
import { assetsDir } from '../src/assets.ts'
import { contrast, hexOf, hueApart, hueOf } from './colour.ts'

// Rules about everything the page is made of, asked of the files themselves.

const DIR = assetsDir()
const files = (readdirSync(DIR, { recursive: true }) as string[]).filter((name) =>
  /\.(js|css|html)$/.test(name),
)
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SCRIPTS = files.filter((name) => name.endsWith('.js'))
const SHEETS = files.filter((name) => name.endsWith('.css'))
const PAGES = files.filter((name) => name.endsWith('.html'))

describe('what no sentence on the page may say', () => {
  it('never promises a network is private, in any file', () => {
    for (const name of files) {
      const said = read(name).toLowerCase().replaceAll('not encrypted', '')
      for (const word of ['encrypted', 'is secure', 'is private', 'is safe'])
        expect(said, `${name} says ${word}`).not.toContain(word)
    }
  })

  it('never says a figure nobody recorded is nought', () => {
    // In a comment it is the rule itself.
    for (const name of SCRIPTS)
      for (const line of read(name).split('\n'))
        if (!/^\s*(\/\/|\*|\/\*)/.test(line)) expect(line, name).not.toContain('$0.00')
  })
})

describe('what is asked for is there', () => {
  it('is every colour and size a sheet or a script uses', () => {
    const declared = new Set(
      [...SHEETS, ...SCRIPTS].flatMap((name) =>
        [...read(name).matchAll(/(--[\w-]+)['"]?\s*[:,]/g)].map((one) => one[1]),
      ),
    )
    for (const name of SHEETS)
      for (const [, used = '', fallback] of read(name).matchAll(/var\((--[\w-]+)\s*(,)?/g))
        if (fallback === undefined) expect([...declared], `${name} uses ${used}`).toContain(used)
  })

  it('is every icon a script names', () => {
    const drawn = new Set(
      [...read('next/index.html').matchAll(/id="i-([\w-]+)"/g)].map((m) => m[1]),
    )
    expect(drawn.size).toBeGreaterThan(5)
    for (const name of SCRIPTS)
      for (const [, icon = ''] of read(name).matchAll(/\bicon\('([\w-]+)'/g))
        expect([...drawn], `${name} asks for ${icon}`).toContain(icon)
  })
})

describe('what a person can do to the page', () => {
  it('is to zoom it', () => {
    for (const name of PAGES) {
      expect(read(name), name).toContain('width=device-width')
      expect(read(name), name).not.toMatch(/maximum-scale|user-scalable/)
    }
  })

  it('is to have it keep still', () => {
    const sheets = SHEETS.map(read).join('\n')
    expect(sheets).toContain('prefers-reduced-motion')
  })
})

describe('how a pane and a list are laid out', () => {
  /** Each rule's body for exactly this selector, wherever in the sheet it is. */
  const ruled = (name: string, selector: string) =>
    [
      ...read(name)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g),
    ]
      .filter((one) => (one[1] ?? '').trim() === selector)
      .map((one) => one[2] ?? '')
      .join('\n')

  it('puts what is asked under a short conversation, not at the foot of an empty pane', () => {
    // Grows by nothing, from what its lines need; and short of room it gives way
    // long before the question, which shrinking by their sizes squeezed under its
    // own answers on a phone (`browser-desk-agent.ts`, 'answers' and 'covered').
    const shrinks = /flex: 0 (\d+) auto/.exec(
      ruled('next/agent.css', '.pane:has(> .decide:not([hidden])) > .work'),
    )
    expect(Number(shrinks?.[1])).toBeGreaterThanOrEqual(100)
    expect(ruled('next/agent.css', '.pane > .decide:not([hidden])')).toContain(
      'margin-bottom: auto',
    )
  })

  it('lays out a screen’s own column the same once an agent was opened', () => {
    // `agent.css` comes with the first agent and stays. A screen's column is `.col.work`
    // (`screens.js`), so a rule there for every `.work` drew Settings' open page over its
    // list. Drawn in a browser by `browser-desk-plain.ts`, 'halves'.
    expect(read('next/screens.js')).toContain("class: 'col work'")
    expect(ruled('next/agent.css', '.work')).toBe('')
    expect(ruled('next/agent.css', '.work:where(:not(.col))')).toContain('display: flex')
  })

  it('splits Settings by the room it has, never by the window’s width', () => {
    const sheet = read('next/settings.css')
    // Named, so the column and the head's Back answer the same width: at 884px one half
    // was drawn with no Back to the other while each read a different container.
    expect(ruled('next/settings.css', '.plain-screen')).toContain('container: plain / inline-size')
    expect(sheet).toMatch(/@container plain \(min-width: 820px\) \{\s*\.col\.is-settings \{/)
    expect(sheet).toMatch(/@container plain \(width < 820px\) \{/)
    // Even if the first page was read before the pane narrowed, the home keeps
    // only its list; a group or a search still opens in the main half.
    expect(ruled('next/settings.css', '.col.is-home > .set-main')).toContain('display: none')
    expect(sheet).not.toMatch(/@media \((min|max)-width: (899|900)px\)/)
  })

  it('keeps a Settings section’s title clear of the line above it, and a row’s name whole', () => {
    // Scrolled, a title touched the head's line; and beside a control a Duo broke "Appearanc/e".
    const title = ruled(
      'next/settings.css',
      '.set-listing .is-list > header,\n.settings-home .set-sec-title',
    )
    expect(title).toContain('position: sticky')
    expect(title).toContain('padding: var(--s3)')
    expect(ruled('next/settings.css', '.set-words b')).toContain('overflow-wrap: break-word')
    expect(read('next/settings.css')).not.toContain('.set-seg')
    // Presses all hidden are no presses: a head kept an empty line for them.
    expect(read('next/pane.css')).toContain('.acts:not(:has(> :not([hidden])))')
  })

  it('makes Settings’ filters a thumb’s size where the pointer is coarse, and only there', () => {
    expect(ruled('next/settings.css', '.set-chip')).toContain('min-height: 32px')
    expect(read('next/settings.css')).toMatch(
      /@media \(pointer: coarse\) \{\s*\.set-chip \{[^}]*min-height: var\(--tap\);/,
    )
  })

  it('sets an agent’s words in the face Tade’s are in, its cards and table columns as tall and wide as their words', () => {
    // Only code, commands and paths are mono (`desk.css`'s `code, pre`); the whole
    // screen was, and the person asked for Tade's face. A grid of cards let WebKit
    // keep a card one line tall with its words on two, and an 80px floor on every
    // column left a phone's table a loose "0 bytes" column.
    for (const name of SHEETS.filter((one) => one.startsWith('next')))
      for (const [, selector = '', body = ''] of read(name)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g))
        if (/\.work-scroll\b/.test(selector)) expect(body, name).not.toContain('--mono')
    expect(ruled('next/talk.css', '.refs')).not.toContain('grid')
    expect(ruled('next/pane.css', '.ui-md th,\n.ui-md td')).not.toContain('min-width')
  })

  it('draws a row’s press in a column of one width, and its rule under the press too', () => {
    expect(ruled('next/inbox.css', '.grp-rows:has(> li.has-press) > li')).toMatch(
      /grid-template-columns: minmax\(0, 1fr\) \d+px/,
    )
    expect(ruled('next/inbox.css', '.row-press')).toMatch(/(^|\s)width: \d+px/)
    expect(ruled('next/work.css', '.in-work .row')).not.toContain('border-bottom')
    expect(ruled('next/work.css', '.in-work .grp-rows > li')).toContain('border-bottom')
  })

  it('keeps the rail boxes compact and centred, with air between tiles', () => {
    const tile = ruled('next/frame.css', '.rail-tile')
    expect(tile).toContain('width: 32px')
    expect(tile).toContain('height: 32px')
    expect(tile).toContain('place-items: center')
    expect(ruled('next/frame.css', '.rail-tiles')).toContain('gap: var(--s2)')
    // Of Tade's one radius, and no letter square is a circle or a pill.
    expect(ruled('next/frame.css', '.rail > .rail-tile,\n.machine')).toContain(
      'border-radius: var(--r2)',
    )
  })

  it('keeps a machine row’s tile square whatever its words, and its line one row', () => {
    expect(ruled('next/rail.css', '.m-row')).toContain('align-items: center')
    const line = ruled('next/rail.css', '.m-words .sub')
    for (const rule of ['flex-wrap: wrap', 'height: 1.5em', 'line-height: 1.5', 'overflow: clip'])
      expect(line).toContain(rule)
    const tile = ruled('next/rail.css', '.m-row .rail-tile')
    expect(tile).toContain('width: 44px')
    expect(tile).toContain('height: 44px')
    const edge = ruled('next/rail.css', '.m-row .rail-tile::before')
    expect(edge).toContain('top: 0')
    expect(edge).toContain('bottom: 0')
    expect(edge).toContain('height: auto')
    expect(ruled('next/rail.css', '.m-row:hover')).toContain('background: var(--hover)')
    const drawn = ruled('next/phone.css', '.phone-drawer .rail-tile')
    expect(drawn).toContain('width: 40px')
    expect(drawn).toContain('height: 40px')
  })

  it('draws where you are on the whole machine, never as a ring around its tile, and moves nothing', () => {
    const frame = read('next/frame.css')
    const on = ruled('next/frame.css', '.rail > .rail-tile.on,\n.machine.on')
    expect(on).toContain('border-color: var(--line2)')
    expect(on).not.toMatch(/(^|\s)(margin|padding|top|right|bottom|left|width|height|border)\s*:/)
    // The edge is there unchosen, without a colour, so a box is as big either way.
    expect(ruled('next/frame.css', '.rail > .rail-tile,\n.machine')).toContain(
      'border: 1px solid transparent',
    )
    expect(frame).not.toMatch(/(^|\n)\.rail-tile\.on \{/)
    expect(ruled('next/phone.css', '.phone-drawer .drawer-machine.on')).toContain(
      'background: none',
    )
    // The one open among its orchestrators has a box of its own, inside the machine's.
    expect(ruled('next/frame.css', '.rail .rail-tade.on')).toContain('inset 0 0 0 1px var(--line2)')
    expect(ruled('next/phone.css', '.phone-drawer .drawer-tade.on')).toContain(
      'border-color: var(--line2)',
    )
  })

  it('gives every press in the drawer’s machines a thumb’s size', () => {
    const talk = ruled('next/phone.css', '.phone-drawer .machine-talk')
    expect(talk).toContain('width: var(--tap)')
    expect(talk).toContain('height: var(--tap)')
    expect(ruled('next/phone.css', '.phone-drawer .drawer-tade')).toContain(
      'min-height: var(--tap)',
    )
  })

  it('gives chrome pills the standard button radius, and keeps deliberate circles', () => {
    const pills = [
      ['next/frame.css', '.ptab'],
      ['next/team.css', '.team-talk-more'],
      ['next/desk.css', '.pill'],
      ['next/agent.css', '.persona-mark'],
      ['next/agent-head.css', '.work > .latest'],
      ['next/frame.css', '.tab .n'],
      ['next/frame.css', '.rail-badge'],
      ['next/rail.css', '.machine-pill'],
      ['next/rail.css', '.machine-pill .else'],
      ['next/phone.css', '.phone-drawer .tab .n'],
      ['next/phone.css', '.lh-n'],
      ['next/phone.css', '.tade > .latest'],
      ['next/phone.css', ':root:not(.rail-right) body > .tabs'],
      ['next/phone.css', ':root:not(.rail-right) body > .tabs .tab'],
      ['next/settings.css', '.set-chip'],
      ['next/threads.css', '.th-n'],
      ['next/threads.css', '.th-newer'],
      ['next/picture-view.css', '.picture-zoom'],
      ['next/picture-view.css', '.picture-zoom-press'],
      ['next/talk.css', '.talk-bg-n'],
      ['next/over.css', '.fb-bg-n'],
    ] as const
    for (const [name, selector] of pills)
      expect(ruled(name, selector), `${name} ${selector}`).toContain('border-radius: var(--r)')
    expect(ruled('next/rail.css', '.machine-pill .mono-tile')).toContain('border-radius: 16px')
    expect(ruled('next/frame.css', '.rail-badge.is-dot')).toContain('border-radius: 50%')
    expect(ruled('next/picture-view.css', '.picture-close,\n.picture-step')).toContain(
      'border-radius: 50%',
    )
    expect(ruled('next/settings.css', '.set-switch::before')).toContain('border-radius: 13px')
    expect(ruled('next/settings.css', '.set-switch::before')).toContain('border-radius: 16px')
  })

  it('shares the machine tile’s rounded square across orchestrator letters, and keeps dots circular', () => {
    const shared = read('next/desk.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(shared).toMatch(
      /\.rail-tile\.rail-tade,\s*\.team-tile,\s*\.th-own\s*\{[^}]*border-radius:\s*var\(--r\)/,
    )
    for (const [name, selector] of [
      ['next/frame.css', '.rail-tades .rail-tade'],
      ['next/phone.css', '.phone-drawer .rail-tade'],
      ['next/team.css', '.team-tile'],
      ['next/threads.css', '.th-own'],
    ] as const)
      expect(ruled(name, selector), `${name} ${selector}`).not.toContain('border-radius: 50%')
    expect(ruled('next/frame.css', '.rail-tile')).toContain('border-radius: var(--r2)')
    expect(ruled('next/threads.css', '.th-av')).toContain('border-radius: var(--r2)')
    expect(ruled('next/threads.css', '.th-av.is-small')).toContain('border-radius: var(--r)')
    expect(ruled('next/frame.css', '.rail-badge.is-dot')).toContain('border-radius: 50%')
    expect(ruled('next/threads.css', '.th-dot')).toContain('border-radius: 50%')
  })

  it('gives the narrow orchestrator disclosure a thumb’s box', () => {
    const rule = ruled('next/team.css', '.team-talk-more')
    expect(rule).toContain('width: 44px')
    expect(rule).toContain('height: 44px')
  })

  it('spaces by the scale it defines, --s1 to --s6', () => {
    // Below the scale's first step a length is a hairline (1–3px: a divider's gap, a
    // border taken out of a padding); a negative one undoes something else's size; one
    // taken from a percentage is a width. What is left are lengths that are not spacing:
    const NOT_SPACING: Record<string, number[]> = {
      // A mark is moved down onto the first line of its text, by the font's measure.
      '.row .mk margin-top': [6],
      '.todo-list li > .mk margin-top': [5],
      '.wrong .mk margin-top': [6],
      '.ref .mk margin-top': [6],
      '.checks-short .mk margin-top': [6],
      '.ck > .mk margin-top': [7],
      // Starts where a row's words do: past its mark's column (`.row`, 22px).
      '.grp-rest margin': [22],
      // A line of text centred on a 44px press beside it ((44 − 22) / 2): the picture viewer's
      // count on its close, the open Duo's foot presses grown to a 44px target.
      '.picture-count padding-top': [11],
      'body > .footbar > .fb-plan > :is(.fb-step, .fb-acct) padding-block': [11],
    }
    const off: string[] = []
    for (const name of SHEETS.filter((one) => one.startsWith('next')))
      for (const [, selector = '', body = ''] of read(name)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g))
        for (const [, prop = '', value = ''] of body.matchAll(
          /(?:^|;)\s*((?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?)\s*:([^;]*)/g,
        ))
          for (const one of value.matchAll(/(var\(--[\w-]+,\s*|%\s*-\s*|-)?\b(\d+(?:\.\d+)?)px/g)) {
            const px = Number(one[2])
            const where = `${selector.trim()} ${prop}`
            if (one[1] === undefined && px >= 4 && !NOT_SPACING[where]?.includes(px))
              off.push(`${name} ${where}: ${px}px`)
          }
    expect(off).toEqual([])
  })

  it('sizes its words by the scale it defines, --fs1 to --fs5', () => {
    // Eleven sizes, a pixel or two apart, read as noise rather than as order. The
    // one more is a box somebody types into, which a phone zooms into below 16px;
    // code is drawn a little under the words it sits in, whichever size they are.
    // A document is read and not glanced at, so it has four of its own, larger, and
    // only in its own sheet: its title, a part, a part of that, and its words.
    const off: string[] = []
    for (const name of SHEETS.filter((one) => one.startsWith('next')))
      for (const [, size = ''] of read(name)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/font(?:-size)?:\s*(?:\d{3}\s+)?([^\s;/,]+)/g))
        if (!/^var\(--(fs[1-5]|field)\)$|^(inherit|var\(--(ui|mono)\)|0\.88em)$/.test(size))
          if (name !== 'next/doc-page.css' || !/^var\(--doc-(title|part|sub|words)\)$/.test(size))
            off.push(`${name}: ${size}`)
    expect(off).toEqual([])
    const scale = [1, 2, 3, 4, 5].map((step) =>
      Number(read('next/desk.css').match(new RegExp(`--fs${step}: (\\d+)px`))?.[1]),
    )
    expect(scale).toEqual([...scale].sort((a, b) => a - b))
    expect(new Set(scale).size).toBe(5)
  })

  it('says a heading’s count beside its word, one way everywhere', () => {
    for (const name of SHEETS)
      for (const selector of ['.grp-n', '.sec .cn', '.in-work .grp-n'])
        expect(ruled(name, selector), `${name} ${selector}`).not.toContain('margin-left: auto')
  })
})

describe('the bars about the page itself', () => {
  it('are none on the first ask, when nothing was read and so nothing is behind', () => {
    expect(barsFor('connecting', {}, emptyStore(), 0, 0)).toEqual([])
    expect(barsFor('reconnecting', {}, emptyStore(), 0, 0)).toHaveLength(1)
  })

  it('say a session is ending three days ahead, and nothing once it has or cannot be read', () => {
    const now = Date.parse('2026-12-03T12:00:00.000Z')
    const at = (ms: number) => new Date(now + ms).toISOString()
    expect(endingBar(at(ENDING_WARNS_MS + 60_000), now)).toBeNull()
    expect(endingBar(at(ENDING_WARNS_MS - 60_000), now)).not.toBeNull()
    expect(endingBar(at(-1), now)).toBeNull()
    expect(endingBar('soon', now)).toBeNull()
  })
})

describe('the state colours', () => {
  // The window's tone for each state, by its name in `skin.ts` `TONE`/`GREY`, read
  // out of the file rather than copied: the arrow between the packages points the
  // other way (`colour.ts`), and a copy of a number is how two palettes drift.
  const skin = readFileSync(join(DIR, '../../../app/src/skin.ts'), 'utf8')
  const tone = (name: string) => {
    const found = skin.match(new RegExp(`^\\s+${name}: (\\d+),`, 'm'))?.[1]
    if (found === undefined) throw new Error(`skin.ts names no ${name}`)
    return Number(found)
  }
  // Which of the window's tones each state is drawn in (`MARK_TONES`, `view/actions.ts`).
  const ROLES = {
    '--st-work': 'amber',
    '--st-need': 'violetText',
    '--st-fail': 'red',
    '--st-done': 'green',
    '--st-idle': 'quiet',
    '--st-here': 'cyan',
  }
  const sheet = read('next/desk.css')
  const root = sheet.slice(sheet.indexOf(':root {'), sheet.indexOf('}', sheet.indexOf(':root {')))
  /**
   * A token's two shades, light then dark: `light-dark(a, b)`, or one hex for
   * both. Followed through `var()`, so `--main: var(--amber)` is the amber's.
   */
  const shades = (name: string): [string, string] => {
    const said = root.match(new RegExp(`\\n\\s*${name}: ([^;]+);`))?.[1]?.trim()
    if (said === undefined) throw new Error(`desk.css names no ${name}`)
    const via = said.match(/^var\((--[\w-]+)\)$/)?.[1]
    if (via !== undefined) return shades(via)
    const two = said.match(/^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/)
    if (two !== null) return [two[1] ?? '', two[2] ?? '']
    if (/^#[0-9a-f]{6}$/.test(said)) return [said, said]
    throw new Error(`${name} is ${said}, not a shade or two`)
  }
  const THEMES = [
    ['light', 0],
    ['dark', 1],
  ] as const
  /** Every ground a row, a card or a bar is drawn on. */
  const GROUNDS = ['--bg', '--side', '--card', '--raised', '--sel', '--hover', '--rail']
  // How far round the wheel a shade may sit from the window's xterm tone and still
  // be that tone. Graphite is the scheme chosen for a browser (19 Dec): the cube's
  // nearest steps were chosen for a terminal and read as autumn on a page, so the
  // page has shades of its own and only the meaning is the window's.
  //
  // Each is the hue the window's tone is, but violet: the window's `violetText`
  // (176, #d787d7) is a pink-violet at 300°, the cube's nearest; on a browser's
  // neutral grounds it read as mauve, so the page's is a true violet at ~266°,
  // 35° away. That is the widest a state moves, and it stays the one violet on
  // the page — nearer to it than to any other state's tone.
  const NEAR = 40

  it('mean what the window’s tone for each means, and read as that tone', () => {
    for (const [name, role] of Object.entries(ROLES)) {
      const window = hueOf(hexOf(tone(role)))
      for (const [theme, at] of THEMES) {
        const page = hueOf(shades(name)[at])
        // A grey for a grey, a colour for a colour: idle is quiet, never a tone.
        expect(page.chroma > 0.15, `${name} ${theme} is as coloured as ${role}`).toBe(
          window.chroma > 0.15,
        )
        if (window.chroma <= 0.15) continue
        expect(hueApart(page.hue, window.hue), `${name} ${theme} is ${role}`).toBeLessThan(NEAR)
        // And nearer to its own tone than to any other state's.
        for (const [other, its] of Object.entries(ROLES))
          if (other !== name && hueOf(hexOf(tone(its))).chroma > 0.15)
            expect(
              hueApart(page.hue, window.hue),
              `${name} ${theme} is nearer ${role} than ${its}`,
            ).toBeLessThan(hueApart(page.hue, hueOf(hexOf(tone(its))).hue))
      }
    }
  })

  it('follow the system, light or dark, and a device’s own choice over it', () => {
    expect(root).toContain('color-scheme: light dark')
    expect(sheet).toMatch(/:root\[data-theme="light"\] \{\s*color-scheme: light;/)
    expect(sheet).toMatch(/:root\[data-theme="dark"\] \{\s*color-scheme: dark;/)
    // One palette: every shade is in `:root`, never a second sheet's own.
    for (const name of [...SHEETS, ...PAGES])
      if (name !== 'next/desk.css') expect(read(name), name).not.toMatch(/--[\w-]+:\s*light-dark/)
    // Every colour a sheet draws is a token, so it changes with the theme. The
    // one exception is Tade's mark in the window's own wordmark shades
    // (`WORDMARK_SHADES`), which is the brand on either ground, never a theme's.
    const mark = /linear-gradient\(#[0-9a-f]{6} 0 0\)/gi
    for (const name of SHEETS.filter((one) => one.startsWith('next') && one !== 'next/desk.css'))
      expect(
        read(name)
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(mark, ''),
        name,
      ).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })

  it('read at 4.5:1 on every ground a row is drawn on, in both themes', () => {
    for (const [theme, at] of THEMES)
      for (const ground of GROUNDS)
        for (const name of [...Object.keys(ROLES), '--ink', '--dim', '--faint', '--focus'])
          expect(
            contrast(shades(name)[at], shades(ground)[at]),
            `${name} on ${ground}, ${theme}`,
          ).toBeGreaterThanOrEqual(4.5)
  })

  it('read the agent banner’s name at 4.5:1 on every ground, in both themes', () => {
    const rule = read('next/agent-head.css').match(/\.banner-head b\s*\{([^}]*)\}/)?.[1] ?? ''
    const name = rule.match(/(?:^|;)\s*color:\s*var\((--[\w-]+)\)/)?.[1]
    if (name === undefined) throw new Error('the agent banner’s name has no colour token')
    for (const [theme, at] of THEMES)
      for (const ground of GROUNDS)
        expect(
          contrast(shades(name)[at], shades(ground)[at]),
          `${name} on ${ground}, ${theme}`,
        ).toBeGreaterThanOrEqual(4.5)
  })

  it('draw every edge of a button or a box at 3:1, in both themes', () => {
    // WCAG's for a control's boundary. Today's dark was 1.67:1, and boxes vanished.
    for (const [theme, at] of THEMES)
      for (const ground of GROUNDS)
        expect(
          contrast(shades('--line2')[at], shades(ground)[at]),
          `--line2 on ${ground}, ${theme}`,
        ).toBeGreaterThanOrEqual(3)
  })

  it('keeps Threads’ bare actions from growing a faint boundary', () => {
    const rule = read('next/threads.css').match(/\.th-acts \.btn\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).not.toContain('border-color')
  })

  it('read a found word and a change at 4.5:1 on what they are drawn on', () => {
    for (const [theme, at] of THEMES) {
      for (const name of ['--ink', '--dim', '--faint'])
        expect(
          contrast(shades(name)[at], shades('--mark')[at]),
          `${name} on --mark, ${theme}`,
        ).toBeGreaterThanOrEqual(4.5)
      for (const name of ['--ink', '--add', '--del'])
        expect(
          contrast(shades(name)[at], shades('--code')[at]),
          `${name} on --code, ${theme}`,
        ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('paint each machine in the window’s tone for it, in its order', () => {
    // `MACHINE_TONES` read out of `skin.ts`, so a tone added there is one the page lacks.
    const tones = (skin.match(/MACHINE_TONES: readonly number\[\] = \[([^\]]+)\]/)?.[1] ?? '')
      .split(',')
      .map((one) => Number(one.trim()))
    expect(tones.length).toBeGreaterThan(3)
    expect(tones.length).toBe(MACHINE_TONE_COUNT)
    for (const [theme, at] of THEMES) {
      const hues = tones.map((_, n) => hueOf(shades(`--m-${n}`)[at]).hue)
      for (const [n, one] of tones.entries()) {
        const window = hueOf(hexOf(one)).hue
        // Machine 4 is the one that moved past `NEAR`: the window's 139 is a
        // greyed mauve (#af87af, 300°) a browser draws as dust, beside the
        // Inbox's violet. The page's is an indigo (~245°) — still the window's
        // only blue-violet machine, and still not the Inbox's or a state's.
        const room = n === 4 ? 60 : NEAR
        expect(hueApart(hues[n] ?? 0, window), `--m-${n} ${theme}`).toBeLessThan(room)
      }
      // Each is its own: no two machines drawn in one hue.
      for (const [n, hue] of hues.entries())
        for (const [m, other] of hues.entries())
          if (n < m)
            expect(hueApart(hue, other), `--m-${n} and --m-${m}, ${theme}`).toBeGreaterThan(8)
    }
  })

  it('give the Inbox’s tile the window’s mood tones, none of them a machine’s', () => {
    const tile = readFileSync(join(DIR, '../../../app/src/view/inbox-tile.ts'), 'utf8')
    for (const mood of ['clear', 'tade', 'new', 'seen']) {
      const found = Number(tile.match(new RegExp(`\\b${mood}: (\\d+),`))?.[1])
      expect(Number.isNaN(found), mood).toBe(false)
      for (const [theme, at] of THEMES) {
        const shade = shades(`--inbox-${mood}`)[at]
        // Amber where the window's is amber, violet where it is violet.
        const role =
          hueApart(hueOf(hexOf(found)).hue, hueOf(hexOf(tone('amber'))).hue) < 10
            ? '--st-work'
            : '--st-need'
        expect(
          hueApart(hueOf(shade).hue, hueOf(shades(role)[at]).hue),
          `--inbox-${mood} ${theme} is ${role}`,
        ).toBeLessThan(10)
        for (let n = 0; n < MACHINE_TONE_COUNT; n++)
          expect(shade, `--inbox-${mood} is --m-${n}`).not.toBe(shades(`--m-${n}`)[at])
      }
    }
  })

  it('give a tile’s letter and a count 4.5:1 on its ground, in both themes', () => {
    for (const [theme, at] of THEMES) {
      const ink = shades('--main-ink')[at]
      for (let n = 0; n < MACHINE_TONE_COUNT; n++)
        expect(contrast(ink, shades(`--m-${n}`)[at]), `--m-${n}, ${theme}`).toBeGreaterThanOrEqual(
          4.5,
        )
      for (const name of ['--inbox-clear', '--inbox-new', '--inbox-seen', '--need-fill', '--main'])
        expect(contrast(ink, shades(name)[at]), `${name}, ${theme}`).toBeGreaterThanOrEqual(4.5)
      expect(
        contrast(shades('--dim')[at], shades('--m-off')[at]),
        `--m-off, ${theme}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('turn warm and tight where the window’s do', () => {
    expect([PAGE_WARM, PAGE_TIGHT]).toEqual([PLAN_WARM, PLAN_TIGHT])
  })
})
