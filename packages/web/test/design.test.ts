import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mediaAt } from '../scripts/still-css.ts'
import { assetsDir } from '../src/assets.ts'
import { scripts, sheets } from './asset-files.ts'
import { contrast, hexOf } from './colour.ts'

// The design, checked by arithmetic rather than by looking.
//
// **What this file can prove and a browser cannot**: that every colour is the
// window's own tone, that every contrast ratio in the comments is the ratio the
// hex actually has, that no token is used without being defined, that no text is
// below 13px, that the gutter is set the one way that cannot be zeroed by a
// later shorthand, and that the page claims no key and no affordance it does
// not have.
//
// **What it cannot prove, and names rather than ticks**: that the page is
// beautiful, that it is usable at 360px in a real browser with a real font, and
// that axe finds nothing. Those need a browser; `scripts/browser.ts` is the
// harness for them and it reports **unrun** rather than passing when there is
// none on the machine. `browser.test.ts` holds that reporting.

const DIR = assetsDir()
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const TOKENS = read('tokens.css')
// The frame, the screen's pieces, the conversation, the sign-in, pairing and
// the motion, which are several files for length and one stylesheet for every
// rule here: a selector is in whichever of them it belongs to, and nothing in
// this file cares which — except the breakpoints, which are in order within
// each file.
const SHEETS = [
  'ui.css',
  'charts.css',
  'frame.css',
  'away.css',
  'talk.css',
  'sign-in.css',
  'pair.css',
  'motion.css',
  // **Each page's own sheet, last**, so a page's rule wins over every shared
  // one — and what a page may say there is `pages.test.ts`'s.
  ...sheets(DIR).filter((name) => name.startsWith('pages/')),
]
const AWAY = SHEETS.map(read).join('\n')
/** Every page's own modules, which say as much to a person as the shared ones. */
function pageScripts(): string[] {
  return scripts(DIR).filter((name) => name.startsWith('pages/'))
}
const CSS = `${TOKENS}\n${AWAY}`
const HTML = read('index.html')
const SCRIPTS = ['boot.js', 'shell.js', 'controls.js', 'rows.js', 'dom.js', ...pageScripts()].map(
  read,
)

/**
 * The ground every ratio in `tokens.css` is quoted against: the terminal's
 * grey, xterm 234, which the window's pictures, tade-web and the icons stand on.
 */
const GROUND = '#1c1c1c'

/**
 * The two rules that may set `--quiet` without declaring a size.
 *
 * Both colour a **glyph** whose meaning is carried by the word beside it —
 * `◻ parked`, `⏸ closed` — so neither is the only statement of anything, which
 * is the clause the ≥16px rule exists to protect. A third one is a line
 * somebody adds here, next to that argument.
 */
const GLYPHS_IN_QUIET = ['.t-quiet', '.fresh .dot.is-closed']

describe('the palette is the window’s own', () => {
  // A token line in `tokens.css` is `--amber`, a hex, and a comment opening
  // with the xterm tone it is: the three things this block reads off it.
  const declared = [
    ...TOKENS.matchAll(/^\s{2}(--[\w-]+):\s*(#[0-9a-f]{3,8});\s*\/\*\s*(\d{1,3})\b/gm),
  ].map((found) => ({ token: found[1] ?? '', hex: found[2] ?? '', tone: Number(found[3]) }))

  it('names a tone for every colour, and there are enough of them to be the palette', () => {
    expect(declared.length).toBeGreaterThanOrEqual(20)
  })

  it('is two colours — amber and the dark — and three that only inform', () => {
    // **Every colour that is not a grey is named here.** Amber is Tade, the
    // primary press and where you are; violet, green and red only ever say
    // something — waiting on you, finished, wrong. A sixth hue is a page that
    // has started decorating, and has to argue for itself on this line.
    const hued = declared
      .filter((one) => {
        const [r, g, b] = [1, 3, 5].map((at) => one.hex.slice(at, at + 2))
        return !(r === g && g === b)
      })
      .map((one) => one.token)
      .sort()
    expect(hued).toEqual([
      '--amber',
      '--amber-dark',
      '--amber-light',
      '--green',
      '--red',
      '--violet',
    ])
    // And no hex of a hue anywhere else: a tint is `color-mix` of a token.
    for (const found of AWAY.matchAll(/#([0-9a-f]{6})\b/gi)) {
      const hex = found[1] ?? ''
      expect(
        hex.slice(0, 2) === hex.slice(2, 4) && hex.slice(2, 4) === hex.slice(4, 6),
        found[0],
      ).toBe(true)
    }
  })

  it('writes the hex the tone actually is, for every one', () => {
    // The away view is the same control room rendered in type. A hex that
    // drifted from `skin.ts`'s tone would be a second palette nobody decided
    // on, and nothing else would notice.
    for (const one of declared) {
      expect(one.hex, `${one.token} says tone ${one.tone}`).toBe(hexOf(one.tone))
    }
  })

  it('quotes the ratio each colour actually has against the page’s ground', () => {
    // Every ratio in the comments is recomputed here, so a number in a comment
    // cannot be a number somebody once believed.
    const quoted = [
      ...TOKENS.matchAll(
        /^\s{2}(--[\w-]+):\s*(#[0-9a-f]{6});\s*\/\*\s*\d{1,3}\s*·\s*([\d.]+)\s*·/gm,
      ),
    ]
    expect(quoted.length).toBeGreaterThanOrEqual(10)
    for (const found of quoted) {
      const [, token, hex, said] = found
      expect(contrast(hex ?? '', GROUND).toFixed(2), `${token} says ${said}`).toBe(said)
    }
  })

  it('is dark, and says that is a decision rather than leaving it to a browser', () => {
    // A second palette is a second design that stops being maintained, and the
    // window has no light skin. `color-scheme: dark` is what makes the
    // browser's own chrome match instead of flashing white around the page.
    expect(TOKENS).toContain('color-scheme: dark')
    expect(CSS).not.toContain('prefers-color-scheme: light')
    expect(HTML).toContain('content="dark"')
    expect(AWAY).toContain('background: var(--ground)')
  })

  it('stands on the terminal’s ground, the one the window is pictured on', () => {
    // The colour anybody sees most of is the same wherever Tade is: the
    // terminal every picture of the window is taken in, tade-web, the icons
    // (`icons.test.ts` holds those to `--ground`) and the browser's own bar.
    // Read as text, because `@tade/web` may not import the window's package.
    const terminal = readFileSync(
      join(import.meta.dirname, '..', '..', 'app', 'scripts', 'terminal.ts'),
      'utf8',
    )
    const pictured = /THEME: Theme = \{\s*background: '(#[0-9a-f]{6})'/.exec(terminal)?.[1]
    const ground = /--ground:\s*(#[0-9a-f]{6})/.exec(TOKENS)?.[1]
    expect(pictured).toBe(hexOf(234))
    expect(ground).toBe(pictured)
    expect(HTML).toContain(`<meta name="theme-color" content="${ground}" />`)
    // And the shell's own regions are on it rather than a grey of their own.
    for (const selector of ['.top']) {
      const rule = new RegExp(`\\n\\${selector} \\{([^}]*)\\}`).exec(AWAY)?.[1] ?? ''
      expect(rule, selector).toContain('background: var(--ground)')
    }
  })
})

describe('what can be read, with the arithmetic', () => {
  const hex = (token: string) =>
    new RegExp(`${token}:\\s*(#[0-9a-f]{6})`).exec(TOKENS)?.[1] ?? '#000000'

  it('puts body text and headings clear of AAA', () => {
    expect(contrast(hex('--bright'), GROUND)).toBeGreaterThanOrEqual(7)
    expect(contrast(hex('--heading'), GROUND)).toBeGreaterThanOrEqual(7)
  })

  it('keeps every state colour above AA as text', () => {
    for (const token of ['--amber', '--violet', '--green', '--red']) {
      expect(contrast(hex(token), GROUND), token).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('can read the quiet presses, the pairing card’s and the quick panel’s, at rest and under the pointer', () => {
    // It wore a class no sheet has, so it was drawn on the primary's amber with
    // grey words of its own. It is a quiet press, in its colours.
    const pair = read('pair.js')
    expect(pair).toContain("class: 'press quietly pair-other'")
    // And the card's `Tell`, beside quiet presses and the one that counts.
    expect(read('quick.js')).toContain("el('a', { class: 'press small quietly'")
    expect(scripts(DIR).map(read).join('\n')).not.toMatch(/class: '[^']*\bghost\b/)
    const own = /\n\.press\.pair-other \{([^}]*)\}/.exec(AWAY)?.[1] ?? 'color: none'
    expect(own, 'it sets no colour over them').not.toMatch(/color|background/)
    const rule = (selector: string) =>
      new RegExp(`\\n\\.press\\.quietly${selector} \\{([^}]*)\\}`).exec(AWAY)?.[1] ?? ''
    const set = (from: string, name: string) =>
      new RegExp(`(?:^|\\s)${name}:\\s*var\\((--[\\w-]+)\\)`).exec(from)?.[1] ?? 'none'
    const words = set(rule(''), 'color')
    for (const ground of [
      set(rule(''), 'background'),
      set(rule(':hover:not\\(:disabled\\)'), 'background'),
    ]) {
      expect(contrast(hex(words), hex(ground)), `${words} on ${ground}`).toBeGreaterThanOrEqual(7)
    }
  })

  it('holds the one colour that only passes AA to a size where it does', () => {
    // `--quiet` is 5.62:1: AA for normal text and **not** AAA. So it is used at
    // 16px and above, only for figures and hints, and never as the only
    // statement of a fact — anything that is takes `--heading` at 7.17:1.
    const quiet = contrast(hex('--quiet'), GROUND)
    expect(quiet).toBeGreaterThanOrEqual(4.5)
    expect(quiet).toBeLessThan(7)
    // **Every rule that sets it declares its own size, in the same block.**
    // That is what makes the rule mechanical rather than a note: a rule that
    // inherits a size from somewhere else is one nobody can check here.
    for (const found of AWAY.matchAll(/([^{}]*)\{([^{}]*color:\s*var\(--quiet\)[^{}]*)\}/g)) {
      const selector = (found[1] ?? '').trim().split('\n').at(-1)?.trim() ?? ''
      if (GLYPHS_IN_QUIET.includes(selector)) continue
      const size = /font-size:\s*var\((--s4|--step-[0-3])\)/.exec(found[2] ?? '')
      expect(size?.[1], `${selector} sets --quiet`).toBeDefined()
    }
  })

  it('never uses the one colour the palette calls a ground as text', () => {
    // `inkOn`'s rule, in type: `--amber-dark` is 2.98:1 and is a **ground and a
    // border**. Text on it would be unreadable on the page's own background,
    // so `color:` may never name it — `border-color:` may, and does.
    expect(AWAY).not.toMatch(/(?:^|[;{])\s*color:\s*var\(--amber-dark\)/m)
    expect(AWAY).toMatch(/border-color:\s*var\(--amber-dark\)/)
  })

  it('lays the right ink on each coloured ground', () => {
    // A coloured ground takes the dark ink, a grey ground the light one. The
    // window computes this rather than writing it beside each button, because
    // a choice made once per control is one that gets made wrong.
    expect(contrast(hex('--ink'), hex('--amber'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(hex('--ink-light'), hex('--control'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(hex('--ink'), hex('--amber-light'))).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps the focus ring readable against every ground it lands on', () => {
    for (const ground of ['--ground', '--surface', '--raised', '--chosen', '--control']) {
      expect(contrast(hex('--amber'), hex(ground)), ground).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('type', () => {
  it('has no text below 13px anywhere', () => {
    expect(TOKENS).toContain('--step--1: 0.8125rem')
    // Nothing sets a size in px or a rem below the floor: a hard-coded size is
    // how 11px arrives on a page whose scale says it does not have one.
    for (const found of CSS.matchAll(/font-size:\s*([\d.]+)(px|rem)/g)) {
      const [, size, unit] = found
      const px = unit === 'rem' ? Number(size) * 16 : Number(size)
      expect(px, found[0]).toBeGreaterThanOrEqual(13)
    }
  })

  it('sizes every field at 17px, so iOS does not zoom the page on focus', () => {
    for (const one of ['input', 'select']) {
      const field = new RegExp(`\\b${one}\\s*\\{[^}]*\\}`).exec(AWAY)?.[0] ?? ''
      expect(field, one).toContain('font-size: var(--step-1)')
    }
    expect(TOKENS).toContain('--step-1: 1.0625rem')
  })

  it('loads no webfont, which the policy would refuse anyway', () => {
    expect(CSS).not.toContain('@font-face')
    expect(CSS).not.toContain('@import')
    expect(TOKENS).toContain('ui-sans-serif')
    expect(TOKENS).toContain('ui-monospace')
  })

  it('uppercases only the section headings, and gives them a word to read', () => {
    const uppercase = [...AWAY.matchAll(/text-transform:\s*uppercase/g)]
    expect(uppercase.length).toBeLessThanOrEqual(2)
    // A screen reader spells an uppercase heading; the `aria-label` is the
    // sentence-case one it reads instead.
    expect(read('rows.js')).toContain("'aria-label': sentence(title)")
  })
})

describe('the layout', () => {
  it('sets the gutter once, the one way a later shorthand cannot zero', () => {
    const body = /\bbody\s*\{[^}]*\}/.exec(TOKENS)?.[0] ?? ''
    expect(body).toContain('padding-inline: var(--s4)')
    // A `padding:` shorthand added later for vertical room is exactly how a
    // page loses its side margins at 360px without anybody touching the gutter.
    expect(body).not.toMatch(/\bpadding:\s/)
    expect(body).toContain('padding-block:')
  })

  it('reflows the cards with no breakpoint at all', () => {
    expect(TOKENS).toContain('repeat(auto-fit, minmax(')
  })

  it('has the breakpoints, content-driven and in order', () => {
    // In order **within each file**, because each file's later rules are
    // meant to win over its earlier ones; across files the link order in
    // `index.html` is the cascade, and each file is about one part.
    const all: number[] = []
    for (const name of SHEETS) {
      const widths = [...read(name).matchAll(/@media \(min-width:\s*(\d+)px\)/g)].map((one) =>
        Number(one[1]),
      )
      expect(widths, name).toEqual([...widths].sort((a, b) => a - b))
      all.push(...widths)
    }
    expect(all).toContain(768)
    // And they are linked in that order, so a desk's rules come after a tablet's.
    const linked = [...HTML.matchAll(/href="\/assets\/([\w/-]+\.css)"/g)].map((one) => one[1])
    expect(linked).toEqual(['tokens.css', ...SHEETS])
  })

  it('lets only the tables and the tab strip be wider than the page', () => {
    // Everything else must reflow. A stray `overflow-x` is a page that scrolls
    // sideways on a phone for a reason nobody can find.
    const owners = [...AWAY.matchAll(/([^{}]+)\{[^{}]*overflow-x:\s*auto[^{}]*\}/g)].map((one) =>
      (one[1] ?? '').trim().split('\n').at(-1)?.trim(),
    )
    for (const owner of owners) expect(['.scrolls', '.tabstrip'], String(owner)).toContain(owner)
  })

  it('keeps room for the phone’s own safe area', () => {
    expect(AWAY).toContain('env(safe-area-inset-bottom)')
    expect(HTML).toContain('viewport-fit=cover')
  })

  it('gives a phone held sideways a phone’s frame, however wide it is', () => {
    // An iPhone sideways is 844 to 932 wide and under 430 tall: past the
    // tablet's width, it got the tablet's gutters and a header two lines tall
    // over half a screen. The tablet's query is one, however often it is written.
    const tablets = [...read('frame.css').matchAll(/@media (\(min-width: 768px\)[^{]*)\{/g)]
    const query = tablets[0]?.[1]?.trim() ?? ''
    expect(tablets.length).toBeGreaterThan(0)
    for (const one of tablets) expect(one[1]?.trim()).toBe(query)
    const sideways =
      /@media ([^{]*\(orientation: landscape\)[^{]*)\{/.exec(read('frame.css'))?.[1] ?? ''
    const at = (width: number, height: number, pointer: 'fine' | 'coarse') => ({
      tablet: mediaAt(query, { width, height, pointer, scope: 'x' }),
      sideways: mediaAt(sideways, { width, height, pointer, scope: 'x' }),
    })
    expect(at(932, 430, 'coarse')).toEqual({ tablet: false, sideways: true })
    expect(at(852, 393, 'coarse')).toEqual({ tablet: false, sideways: true })
    expect(at(678, 466, 'coarse')).toEqual({ tablet: false, sideways: true })
    // The Duo's inner screen sideways and a tablet either way up keep the tablet's.
    expect(at(951, 669, 'coarse')).toEqual({ tablet: true, sideways: false })
    expect(at(1024, 768, 'coarse')).toEqual({ tablet: true, sideways: false })
    // A desk's short window has a pointer, and keeps the tablet's frame.
    expect(at(1280, 500, 'fine')).toEqual({ tablet: true, sideways: false })
  })

  it('pins the frame to the screen, and scrolls only the regions inside it', () => {
    // The document scrolling is what carried the header away, and let the
    // page run on past the end of the work. Where each part actually lands is
    // the browser harnesses' to say; this is the half that can be read
    // without laying anything out.
    const rule = (selector: string) =>
      new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`).exec(AWAY)?.[1] ?? ''
    expect(rule('html')).toMatch(/overflow:\s*hidden/)
    expect(rule('html')).toMatch(/overscroll-behavior:\s*none/)
    expect(rule('body')).toMatch(/height:\s*100dvh/)
    expect(rule('body')).toMatch(/overflow:\s*clip/)
    expect(rule('main')).toMatch(/overflow-y:\s*auto/)
    // Nothing sized as the screen less a header somebody measured: that is a
    // part held in view by sticking to a document that scrolls.
    expect(CSS).not.toMatch(/100dvh\s*-/)
  })
})

describe('reach and motion', () => {
  it('has a 44px floor and uses it on every control', () => {
    expect(TOKENS).toContain('--tap: 44px')
    for (const selector of ['.press', '.more', 'input', 'select']) {
      // The exact selector at the start of a rule, so `.tab` is not answered by
      // `.tabs` — which is the bar itself and has no height of its own.
      const block =
        new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(AWAY)?.[1] ?? ''
      expect(block, selector).toMatch(/min-height:\s*var\(--tap\)/)
    }
  })

  it('never removes a focus ring but from the one place it is not a control', () => {
    expect(TOKENS).toContain(':focus-visible')
    expect(TOKENS).toContain('outline: 2px solid var(--amber)')
    // **One exception, named.** A navigation moves focus to the `main`
    // landmark so a screen reader starts at the screen somebody asked for; that
    // is a reading position, not a keyboard landing on a control, and a box
    // drawn round the whole page says nothing. A second `outline: none` fails
    // here until somebody writes its argument beside this one.
    const removed = [...CSS.matchAll(/([^{}]*)\{[^{}]*outline:\s*(?:none|0)\b[^{}]*\}/g)].map(
      (one) => (one[1] ?? '').trim().split('\n').at(-1)?.trim(),
    )
    expect(removed).toEqual(['main[tabindex="-1"]:focus'])
  })

  it('turns every animation and transition off for reduced motion', () => {
    expect(TOKENS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(TOKENS).toMatch(/animation-duration:\s*1ms !important/)
    expect(TOKENS).toMatch(/transition-duration:\s*1ms !important/)
    // **Motion is named, and only the live signals repeat.** Every
    // `@keyframes` is one of these, in `motion.css` and nowhere else; and an
    // animation that runs for ever is one of the four that stand for a
    // process rather than a fact — an agent working, a figure not read yet, a
    // machine being asked again, and Tade thinking (`spin`, the window's own
    // spinner, drawn only while a turn or a call is in flight). A fifth that
    // loops is a page that never settles, and has to argue for itself here.
    const named = [...AWAY.matchAll(/@keyframes\s+([\w-]+)/g)].map((one) => one[1])
    expect(named.sort()).toEqual(['bump', 'glow', 'pulse', 'rise', 'shimmer', 'spin', 'sweep'])
    expect(read('motion.css')).toContain('@keyframes')
    for (const name of SHEETS.filter((one) => one !== 'motion.css')) {
      expect(read(name), name).not.toContain('@keyframes')
    }
    for (const found of AWAY.matchAll(/animation:\s*([\w-]+)[^;]*infinite/g)) {
      expect(['pulse', 'shimmer', 'spin', 'sweep'], found[0]).toContain(found[1])
    }
  })

  it('uses `!important` only where it is named, with its argument', () => {
    // **Two reasons, both written down**, which is the same treatment the one
    // `outline: none` in this stylesheet gets. A third one has to earn a line
    // here and a comment beside the rule, which is the conversation this test
    // is for.
    //
    // - reduced motion: the whole point is to beat whatever any rule said.
    // - `[hidden]`: the page turns a region off with `el.hidden`, which is
    //   `display: none` in the **user agent's** stylesheet — and any author
    //   rule beats a UA one, so the moment a region gained `display: flex`
    //   here, `hidden` stopped hiding it. `!important` is the only form that
    //   holds, because what it has to beat is a class on the same element.
    const named = /animation|transition|scroll-behavior|display:\s*none/
    for (const found of CSS.matchAll(/[^;{}]*!important/g)) {
      expect(found[0], found[0]).toMatch(named)
    }
    // And `display: none !important` is the `[hidden]` rule and nothing else,
    // because the alternation above cannot say which selector it was under.
    // The comment above a rule is part of what precedes its brace, so what is
    // compared is the last line of it: the selector.
    const rules = [...TOKENS.matchAll(/([^{}]*)\{[^{}]*display:\s*none !important[^{}]*\}/g)]
    expect(rules.map((one) => (one[1] ?? '').trim().split('\n').at(-1)?.trim())).toEqual([
      '[hidden]',
    ])
    expect(AWAY).not.toMatch(/display:\s*none !important/)
  })
})

describe('the shell’s own semantics', () => {
  it('has a title, a viewport, and no way to forbid zoom', () => {
    expect(HTML).toContain('<title>')
    expect(HTML).toContain('width=device-width')
    // The layout has to hold at 200% zoom; a page that forbids it is a page
    // that decided for somebody with worse eyes than the author's.
    expect(HTML).not.toContain('maximum-scale')
    expect(HTML).not.toContain('user-scalable')
  })

  it('builds the landmarks, the skip link and one live region', () => {
    const frame = read('shell.js')
    expect(frame).toContain("el('header'")
    expect(frame).toContain("attrs: { id: 'main' }")
    expect(frame).toContain('skip to what wants you')
    // **One** live region, announcing only what crossed into wanting you.
    // Announcing the snapshot would read the whole page aloud every two
    // seconds, which is worse than announcing nothing.
    expect([...frame.matchAll(/'aria-live'/g)]).toHaveLength(1)
    expect(frame).toContain("'aria-live': 'polite'")
  })

  it('labels every region, so the page is navigable by heading', () => {
    expect(read('rows.js')).toContain("'aria-labelledby': id")
  })

  it('leans on no tooltip, which a phone has no way to show', () => {
    for (const text of SCRIPTS) expect(text).not.toMatch(/\btitle:\s*(?!el)/)
  })

  it('claims no key it does not answer', () => {
    // A key that looks like it works and does not is worse than one that was
    // never offered. The overview has no keys of its own — no menu to go
    // through, no command bar — so neither the entry nor the frame listens for
    // one, and nothing offers a sheet of them. The full view's keys are the
    // window's own (`full-keys.js`).
    for (const name of ['boot.js', 'shell.js']) {
      expect(read(name), name).not.toContain("'keydown'")
      expect(read(name), name).not.toContain('aria-keyshortcuts')
    }
  })
})

describe('what no sentence on this page may say', () => {
  it('never promises a network is private, in any file', () => {
    // The same rule `test/separation.test.ts` holds the domain's four sentences
    // to, extended to the browser's files — because a comfortable sentence on
    // the page would undo a careful one in the window.
    for (const [at, text] of [
      ['away.css', AWAY],
      ['index.html', HTML],
    ] as const) {
      for (const word of ['encrypted', 'is secure', 'is private', 'is safe']) {
        expect(text.toLowerCase(), `${at} says ${word}`).not.toContain(word)
      }
    }
    for (const text of SCRIPTS) {
      for (const word of ['encrypted', 'is secure', 'is private', 'is safe']) {
        expect(text.toLowerCase(), `a module says ${word}`).not.toContain(word)
      }
    }
  })

  it('never says a figure nobody recorded is nought', () => {
    for (const text of SCRIPTS) expect(text).not.toContain('$0.00')
  })
})

describe('every token is defined before it is used', () => {
  it('uses none the tokens file does not declare', () => {
    const defined = new Set(
      [...TOKENS.matchAll(/^\s{2}(--[\w-]+):/gm)].map((found) => found[1] ?? ''),
    )
    const used = new Set([...CSS.matchAll(/var\((--[\w-]+)/g)].map((found) => found[1] ?? ''))
    for (const token of used) expect([...defined], `${token} is used`).toContain(token)
  })

  it('declares none it does not use, so the palette is not a wish list', () => {
    const defined = [...TOKENS.matchAll(/^\s{2}(--[\w-]+):/gm)].map((found) => found[1] ?? '')
    const used = new Set([...CSS.matchAll(/var\((--[\w-]+)/g)].map((found) => found[1] ?? ''))
    for (const token of defined) expect([...used], `${token} is declared`).toContain(token)
  })
})
