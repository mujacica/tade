import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAN_TIGHT, PLAN_WARM } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PLAN_TIGHT as PAGE_TIGHT, PLAN_WARM as PAGE_WARM } from '../src/assets/next/folds.js'
import { barsFor, ENDING_WARNS_MS, endingBar } from '../src/assets/shell.js'
import { emptyStore } from '../src/assets/store.js'
import { assetsDir } from '../src/assets.ts'
import { contrast, hexOf } from './colour.ts'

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
    expect(ruled('next/agent.css', '.pane:has(> .decide:not([hidden])) > .work')).toContain(
      'flex: 0 1 auto',
    )
    expect(ruled('next/agent.css', '.pane > .decide:not([hidden])')).toContain(
      'margin-bottom: auto',
    )
  })

  it('draws a row’s press in a column of one width, and its rule under the press too', () => {
    expect(ruled('next/frame.css', '.grp-rows:has(> li.has-press) > li')).toMatch(
      /grid-template-columns: minmax\(0, 1fr\) \d+px/,
    )
    expect(ruled('next/frame.css', '.row-press')).toMatch(/(^|\s)width: \d+px/)
    expect(ruled('next/work.css', '.in-work .row')).not.toContain('border-bottom')
    expect(ruled('next/work.css', '.in-work .grp-rows > li')).toContain('border-bottom')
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
  const block = (open: string) =>
    sheet.slice(sheet.indexOf(open), sheet.indexOf('}', sheet.indexOf(open)))
  const value = (text: string, name: string) =>
    text.match(new RegExp(`${name}: (#[0-9a-f]{3,6});`))?.[1] ?? `no ${name}`
  const light = block(':root {')
  const dark = block('[data-theme="dark"] {')

  it('are the window’s own tones in the dark, exactly', () => {
    for (const [name, role] of Object.entries(ROLES))
      expect(value(dark, name), `${name} is ${role}`).toBe(hexOf(tone(role)))
  })

  it('read at 4.5:1 on every ground a row is drawn on, in both themes', () => {
    for (const [theme, text] of [
      ['light', light],
      ['dark', dark],
    ] as const)
      for (const ground of ['--bg', '--side', '--sel'])
        for (const name of Object.keys(ROLES))
          expect(
            contrast(value(text, name), value(text, ground)),
            `${theme} ${name} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5)
  })

  it('turn warm and tight where the window’s do', () => {
    expect([PAGE_WARM, PAGE_TIGHT]).toEqual([PLAN_WARM, PLAN_TIGHT])
  })
})
