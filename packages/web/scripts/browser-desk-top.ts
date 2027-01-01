import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { projectionKey, type Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
import {
  type Context,
  contextOf,
  type Engine,
  engine,
  findings,
  measured,
  note,
  type Page,
  paired,
  SCRATCH,
  SIZES,
  type Size,
  shots,
  toTalk,
  uncut,
} from './desk-harness.ts'

// Where the page starts on a phone and on an iPhone Duo, idle, with a bar over
// it and with the keys up, and where the screens stand when a Duo is folded and
// opened. By hand, as every browser script here:
//   node scripts/browser-desk-top.ts --shots DIR
//
// The Duo's numbers are its own: the strip along the top is Amir's screenshots'
// (30 Dec), and the small screen's page beside the strip is iOS 27.2's in the
// simulator, which says no segments and no insets there.

/** The most ground left between what the phone draws and the first thing under it: a head's, and a bar's own air. */
const GAP = { head: 4, bar: 10 } as const
/** How far down each keeps for itself: a phone's inset, whose taps are iOS's. A Duo's pill is `PILL`'s. */
const DRAWN = { phone: 59, 'duo-small': 0, 'duo-large-up': 0, 'duo-large': 0 } as const
type Name = keyof typeof DRAWN
/** A Duo's pill, from the right edge of its screen: 52px of the 84px strip. */
const PILL = { 'duo-small': 186, 'duo-large-up': 131 } as const
const AGENT = '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter'
const LOOKS = [
  { name: 'you', path: '/', waits: '.list a.row' },
  { name: 'machine-agent', path: AGENT, waits: '.pane .dock textarea' },
  { name: 'settings', path: '/?v=settings', waits: '.screen .mh.is-top' },
] as const

let owed = false
const asking: WebAsking = {
  unlocked: () => true,
  ask: async () => ({ did: true, rev: 'r', said: 'asked' }),
  stop: async () => ({ did: true, rev: 'r', said: 'stopped' }),
  keep: async () => 'a1b2c3d4e5f6a1b2c3d4e5f6',
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    asking,
    readingFor: (reach: Reach) => {
      const key = `${owed}:${projectionKey(reach)}`
      const input = deskInput({ reach, talk: deskTalk(), reloadOwed: owed })
      const one = held.get(key) ?? projector(input, NOW, { agent: () => deskAgent() })
      held.set(key, one)
      return one
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

/** The first thing drawn from the top, and all that reaches into the top right corner. */
const TOP = (right: number) => `(() => {
  const all = [...document.querySelectorAll('button, a, h1, h2, .brand, b, .top-inbox span')]
    .filter((one) => one.checkVisibility() && !one.closest('.sr-only, dialog:not([open]), .work-scroll, .talk-scroll, .rows'))
    .map((one) => ({ one, r: one.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 1 && r.height > 1)
  const under = all.filter(({ r }) => ${right} > 0 && r.top < 76 && r.right > innerWidth - ${right})
  const wide = [...document.querySelectorAll('.work, .list, .screen-pane')].filter((one) => one.checkVisibility())
  return {
    first: Math.min(...all.map(({ r }) => r.top)),
    under: under.map(({ one }) => one.getAttribute('aria-label') ?? one.textContent.slice(0, 30)),
    left: Math.min(...wide.map((one) => one.getBoundingClientRect().left)),
    right: Math.max(...wide.map((one) => one.getBoundingClientRect().right)),
    wide: innerWidth,
  }
})()`
interface Top {
  first: number
  under: string[]
  left: number
  right: number
  wide: number
}

/** Tade's mark in an agent's head: how far off its middle, its press, and what else is drawn there. */
const MARK = `(() => {
  const middle = (r) => (r.top + r.bottom) / 2
  const at = (one) => document.querySelector(one).getBoundingClientRect()
  const press = at('.agent-machine')
  const mark = at('.agent-machine .brand')
  const over = [...document.querySelectorAll('.agent-bar :is(h2, .back, .agent-vital, .ctx-meter, .mtools > .btn, .acts > .btn)')]
    .filter((one) => one.checkVisibility())
    .filter((one) => { const r = one.getBoundingClientRect(); return r.left < mark.right && r.right > mark.left && r.top < mark.bottom && r.bottom > mark.top })
  return { off: middle(mark) - middle(at('.agent-bar > .mh')), wide: press.width, high: press.height,
    over: over.map((one) => one.textContent || one.className).join('; ') }
})()`
interface Mark {
  off: number
  wide: number
  high: number
  over: string
}

async function shot(page: Page, name: string): Promise<void> {
  if (shots === null) return
  await mkdir(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

async function topped(made: Engine, origin: string, state: object): Promise<void> {
  for (const name of Object.keys(DRAWN) as Name[]) {
    const size = SIZES.find((one) => one.name === name) as Size
    const pill = name in PILL ? PILL[name as keyof typeof PILL] : 0
    for (const dark of [true, false])
      for (const look of LOOKS)
        for (const bar of [false, true]) {
          if (bar && !dark) continue
          owed = bar
          const context = await contextOf(made, size, dark, state)
          const page = await context.newPage()
          const where = `${look.name}${bar ? ' + bar' : ''} @ ${name} ${dark ? 'dark' : 'light'}`
          const called = `${look.name}${bar ? '-bar' : ''}-${name}-${dark ? 'dark' : 'light'}`
          try {
            await page.goto(origin + look.path)
            await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
            if (bar) await page.waitForSelector('.bars .note')
            await page.waitForTimeout(400)
            const at = (await page.evaluate(TOP(pill))) as Top
            // A Duo's head stands beside its pill, whose middle is 48px down.
            const from = pill > 0 ? 26 : DRAWN[name]
            note(
              'top',
              where,
              at.first <= from + (bar ? GAP.bar : GAP.head) && at.first >= from - 4,
              `the first thing starts at ${Math.round(at.first)}, the phone draws to ${from}`,
            )
            note('pill', where, at.under.length === 0, at.under.join('; ') || 'clear of the pill')
            if (look.name === 'machine-agent' && size.width <= 720)
              note(
                'width',
                where,
                at.left === 0 && at.right === at.wide,
                `the work is ${at.left}–${at.right} of ${at.wide}`,
              )
            // Open and flat, a Duo has its sidebar beside the agent, and no mark in this head.
            if (look.name === 'machine-agent' && name !== 'duo-large') {
              const mark = (await page.evaluate(MARK)) as Mark
              note(
                'mark in the middle of the head',
                where,
                Math.abs(mark.off) <= 1 && mark.wide >= 44 && mark.high >= 44 && mark.over === '',
                `${mark.off}px off, pressed at ${mark.wide} by ${mark.high}, over ${mark.over || 'nothing'}`,
              )
            }
            await measured(page, size, where)
            await uncut(page, where)
            await shot(page, called)
          } catch (problem) {
            note('drawn', where, false, said(problem))
          }
          await context.close()
        }
  }
  owed = false
}

/** Typing starts at the same top as idle: the keys take the foot of the page and nothing else. */
async function typed(made: Engine, origin: string, state: object): Promise<void> {
  for (const name of ['phone', 'duo-small', 'duo-large-up'] as const) {
    const size = SIZES.find((one) => one.name === name) as Size
    const context = await contextOf(made, size, true, state)
    await context.addInitScript({
      content: `(() => {
        class View extends EventTarget { height = innerHeight; width = innerWidth; scale = 1; offsetTop = 0 }
        const view = new View()
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
        window.__keys = (up) => { view.height = up ? Math.round(innerHeight * 0.58) : innerHeight; view.dispatchEvent(new Event('resize')) }
      })()`,
    })
    const page = await context.newPage()
    const where = `machine-agent @ ${name}`
    try {
      await page.goto(origin + AGENT)
      await page.waitForSelector('.pane .dock textarea', { timeout: 8_000 })
      await page.waitForTimeout(400)
      const idle = (await page.evaluate(TOP(0))) as Top
      await page.click('.pane .dock textarea')
      await page.evaluate(`window.__keys(true)`)
      await until(page, `document.documentElement.classList.contains('keyboard-up')`)
      await page.keyboard.type('typing with the keys up')
      await page.waitForTimeout(200)
      const typing = (await page.evaluate(TOP(0))) as Top
      await shot(page, `machine-agent-typing-${name}`)
      note(
        'typing',
        where,
        Math.abs(idle.first - typing.first) <= 0.5,
        `idle starts at ${idle.first}, typing at ${typing.first}`,
      )
    } catch (problem) {
      note('typing', where, false, said(problem))
    }
    await context.close()
  }
}

/** A Duo's screen as iOS says it: `screen` may still be the other display's after a fold. */
interface Posture {
  name: string
  width: number
  height: number
  screen: [number, number]
  insets: readonly [number, number, number, number]
  halves?: boolean
}
const OPEN: Posture = {
  name: 'open',
  width: 951,
  height: 669,
  screen: [669, 951],
  insets: [0, 0, 21, 0],
}
const OPEN_UP: Posture = {
  name: 'open upright',
  width: 669,
  height: 951,
  screen: [669, 951],
  insets: [84, 0, 34, 0],
}
const FOLDS: Posture[] = [
  { ...OPEN, name: 'open in halves', halves: true },
  { name: 'folded', width: 466, height: 678, screen: [466, 678], insets: [84, 0, 34, 0] },
  OPEN,
  // The strip outside the page, nothing said of it, and the big screen's size still said.
  { name: 'folded beside', width: 382, height: 678, screen: [669, 951], insets: [0, 0, 0, 0] },
  OPEN_UP,
  { name: 'folded again', width: 466, height: 678, screen: [669, 951], insets: [84, 0, 34, 0] },
]

async function folded(made: Engine, origin: string, state: object): Promise<void> {
  const context: Context = await contextOf(made, SIZES[5], true, state)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const to = async (at: Posture) => {
    const sides = ['top', 'right', 'bottom', 'left']
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: at.width,
      height: at.height,
      screenWidth: at.screen[0],
      screenHeight: at.screen[1],
      deviceScaleFactor: 2,
      mobile: true,
      ...(at.halves
        ? { displayFeature: { orientation: 'vertical', offset: 475, maskLength: 0 } }
        : {}),
      devicePosture: { type: at.halves ? 'folded' : 'continuous' },
    })
    await page.evaluate(
      sides
        .map(
          (side, n) =>
            `document.documentElement.style.setProperty('--duo-inset-${side}', '${at.insets[n]}px')`,
        )
        .join(';'),
    )
    await until(page, `innerWidth === ${at.width}`)
    await page.waitForTimeout(400)
  }
  // Asked of the emulated screen itself: a page's own screenshot goes back to the context's size.
  const seen = async (name: string) => {
    if (shots === null) return
    const answer = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await mkdir(shots, { recursive: true })
    await writeFile(
      join(shots, `${name}.png`),
      Buffer.from((answer as { data: string }).data, 'base64'),
    )
  }
  for (const look of ['/?v=tade', '/']) {
    await toTalk(page, origin, look)
    await page.waitForSelector(look === '/' ? '.list a.row' : '.tade .ti', { timeout: 8_000 })
    await to(OPEN)
    for (const at of FOLDS) {
      await to(at)
      const where = `${look === '/' ? 'you' : 'tade'} ${at.name}`
      const nav = (await page.evaluate(`(() => {
        const one = document.querySelector('body > .tabs')
        const r = one.getBoundingClientRect()
        return { shown: one.checkVisibility(), left: r.left, right: r.right, way: getComputedStyle(one).flexDirection,
          wide: innerWidth, keys: document.documentElement.classList.contains('keyboard-up') }
      })()`)) as {
        shown: boolean
        left: number
        right: number
        way: string
        wide: number
        keys: boolean
      }
      const rail =
        nav.shown &&
        nav.way === 'column' &&
        Math.abs(nav.right - nav.wide) <= 1 &&
        nav.left > nav.wide / 2
      note('rail on the right, no bar', where, rail && !nav.keys, JSON.stringify(nav))
      await seen(`fold-${where.replaceAll(' ', '-')}`)
    }
  }
  await context.close()
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-top-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    await folded(made, origin, state)
    await typed(made, origin, state)
    await topped(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('top', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
