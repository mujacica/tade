import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAN_TIGHT, PLAN_WARM } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PLAN_TIGHT as PAGE_TIGHT, PLAN_WARM as PAGE_WARM } from '../src/assets/next/folds.js'
import { MACHINE_TONE_COUNT } from '../src/assets/next/rail.js'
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

  it('draws a row’s press in a column of one width, and its rule under the press too', () => {
    expect(ruled('next/side.css', '.grp-rows:has(> li.has-press) > li')).toMatch(
      /grid-template-columns: minmax\(0, 1fr\) \d+px/,
    )
    expect(ruled('next/side.css', '.row-press')).toMatch(/(^|\s)width: \d+px/)
    expect(ruled('next/work.css', '.in-work .row')).not.toContain('border-bottom')
    expect(ruled('next/work.css', '.in-work .grp-rows > li')).toContain('border-bottom')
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
    const off: string[] = []
    for (const name of SHEETS.filter((one) => one.startsWith('next')))
      for (const [, size = ''] of read(name)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/font(?:-size)?:\s*(?:\d{3}\s+)?([^\s;/,]+)/g))
        if (!/^var\(--(fs[1-5]|field)\)$|^(inherit|var\(--(ui|mono)\)|0\.88em)$/.test(size))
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
  const value = (name: string) =>
    root.match(new RegExp(`${name}: (#[0-9a-f]{3,6});`))?.[1] ?? `no ${name}`

  it('are the window’s own tones, exactly', () => {
    for (const [name, role] of Object.entries(ROLES))
      expect(value(name), `${name} is ${role}`).toBe(hexOf(tone(role)))
  })

  it('are drawn dark, as the window is, and in nothing else', () => {
    expect(root).toContain('color-scheme: dark')
    for (const name of [...SHEETS, ...PAGES]) {
      expect(read(name), name).not.toContain('[data-theme="light"]')
      expect(read(name), name).not.toMatch(/prefers-color-scheme:\s*light/)
    }
  })

  it('read at 4.5:1 on every ground a row is drawn on', () => {
    for (const ground of ['--bg', '--side', '--sel', '--card'])
      for (const name of Object.keys(ROLES))
        expect(contrast(value(name), value(ground)), `${name} on ${ground}`).toBeGreaterThanOrEqual(
          4.5,
        )
  })

  it('paint each machine in the window’s tone for it, in its order', () => {
    // `MACHINE_TONES` read out of `skin.ts`, so a tone added there is one the page lacks.
    const tones = (skin.match(/MACHINE_TONES: readonly number\[\] = \[([^\]]+)\]/)?.[1] ?? '')
      .split(',')
      .map((one) => Number(one.trim()))
    expect(tones.length).toBeGreaterThan(3)
    expect(tones.length).toBe(MACHINE_TONE_COUNT)
    for (const [at, one] of tones.entries())
      expect(value(`--m-${at}`), `--m-${at}`).toBe(hexOf(one))
  })

  it('give the Inbox’s tile the window’s mood tones, none of them a machine’s', () => {
    const tile = readFileSync(join(DIR, '../../../app/src/view/inbox-tile.ts'), 'utf8')
    for (const mood of ['clear', 'tade', 'new', 'seen']) {
      const found = Number(tile.match(new RegExp(`\\b${mood}: (\\d+),`))?.[1])
      expect(Number.isNaN(found), mood).toBe(false)
      expect(value(`--inbox-${mood}`), mood).toBe(hexOf(found))
      for (let at = 0; at < MACHINE_TONE_COUNT; at++)
        expect(value(`--inbox-${mood}`)).not.toBe(value(`--m-${at}`))
    }
  })

  it('give a tile’s letter 4.5:1 on its machine’s tone and the Inbox’s', () => {
    const ink = value('--main-ink')
    for (let at = 0; at < MACHINE_TONE_COUNT; at++)
      expect(contrast(ink, value(`--m-${at}`)), `--m-${at}`).toBeGreaterThanOrEqual(4.5)
    for (const mood of ['clear', 'new', 'seen'])
      expect(contrast(ink, value(`--inbox-${mood}`)), mood).toBeGreaterThanOrEqual(4.5)
  })

  it('turn warm and tight where the window’s do', () => {
    expect([PAGE_WARM, PAGE_TIGHT]).toEqual([PLAN_WARM, PLAN_TIGHT])
  })
})
