import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import type { Tickets } from '../src/tickets.ts'
import {
  axeRefused,
  type Clipped,
  CUT_ALLOWED,
  cutFound,
  type Finding,
  INSTALL,
  insetsAsVars,
  said,
} from '../test/browser-plan.ts'
import { NOW } from '../test/fixtures.ts'
import { AXE, CUT, DUO_SHAPE } from './browser-snippets.ts'
import { until } from './browser-until.ts'

// What every look at the Desk in a real browser shares (`browser-desk.ts`,
// `browser-desk-talk.ts`): the sizes it is for, a browser with that size's own
// bands, and what is measured of a page at each.

export const SCRATCH = fileURLToPath(new URL('../../../node_modules/.cache/', import.meta.url))
export const shots = (() => {
  const at = process.argv.indexOf('--shots')
  return at === -1 ? null : (process.argv[at + 1] ?? null)
})()

export const SIZES = [
  { name: 'phone', width: 390, height: 844, touch: true, insets: [59, 0, 34, 0] },
  { name: 'duo-small', width: 466, height: 678, touch: true, insets: [84, 0, 34, 0] },
  { name: 'duo-small-side', width: 678, height: 466, touch: true, insets: [0, 0, 34, 84] },
  { name: 'duo-small-tab', width: 594, height: 368, touch: true, insets: [0, 0, 0, 0] },
  // Its strip along the top, the status pill at its right end: as Amir's own screenshots have both.
  { name: 'duo-large-up', width: 669, height: 951, touch: true, insets: [84, 0, 34, 0] },
  { name: 'duo-large', width: 951, height: 669, touch: true, insets: [0, 0, 21, 0] },
  { name: 'desk', width: 1440, height: 900, touch: false, insets: [0, 0, 0, 0] },
  { name: 'wide', width: 1920, height: 1080, touch: false, insets: [0, 0, 0, 0] },
  { name: 'phone-side', width: 844, height: 390, touch: true, insets: [0, 47, 21, 47] },
] as const
/** The Duo open: two screens of 475 with a 0-wide hinge, as its inner screen is (669 × 951 laid flat is 951 × 669). Not in SIZES: only a script that folds it (`browser-desk-shell.ts`, `browser-desk-threads.ts`) looks at it. */
export const DUO_OPEN = {
  name: 'duo-open',
  width: 951,
  height: 669,
  touch: true,
  insets: [0, 0, 21, 0],
} as const
export interface Size {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly touch: boolean
  readonly insets: readonly [number, number, number, number]
}
/** An iPad's two orientations, with the safe areas its browser reports. Kept out of SIZES so a script chooses to look at tablets explicitly. */
export const TABLETS = [
  { name: 'tablet-up', width: 820, height: 1180, touch: true, insets: [24, 0, 20, 0] },
  { name: 'tablet-side', width: 1180, height: 820, touch: true, insets: [24, 0, 20, 0] },
] as const satisfies readonly Size[]

export const findings: Finding[] = []
export const note = (check: string, where: string, ok: boolean, what: string) =>
  findings.push({ check, where, verdict: ok ? 'pass' : 'fail', said: what })

// The browser's own shapes, as far as this uses them.
export interface Page {
  goto(url: string, opts?: object): Promise<unknown>
  reload(opts?: object): Promise<unknown>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  waitForURL(url: string | ((url: URL) => boolean), opts?: object): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
  evaluate(body: string): Promise<unknown>
  frames(): { url(): string; evaluate(body: string): Promise<unknown> }[]
  fill(selector: string, value: string): Promise<void>
  selectOption(selector: string, value: string): Promise<unknown>
  click(selector: string): Promise<void>
  dragAndDrop(from: string, to: string, opts?: object): Promise<void>
  screenshot(opts: object): Promise<unknown>
  on(
    event: string,
    hear: (what: {
      message?: string
      type?: () => string
      text?: () => string
      accept?: () => Promise<void>
    }) => void,
  ): void
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> }
  mouse: {
    move(x: number, y: number, opts?: object): Promise<void>
    down(opts?: object): Promise<void>
    up(opts?: object): Promise<void>
    wheel(x: number, y: number): Promise<void>
    click(x: number, y: number): Promise<void>
  }
  touchscreen: { tap(x: number, y: number): Promise<void> }
  setViewportSize(size: { width: number; height: number }): Promise<void>
  setInputFiles(selector: string, files: object[]): Promise<void>
  url(): string
  goBack(): Promise<unknown>
  emulateMedia(media: object): Promise<void>
}
export interface Context {
  newPage(): Promise<Page>
  addInitScript(script: { content: string }): Promise<void>
  route(url: string, does: (route: Route) => Promise<void>): Promise<void>
  unroute(url: string): Promise<void>
  storageState(): Promise<object>
  setOffline(off: boolean): Promise<void>
  newCDPSession(page: Page): Promise<{ send(method: string, params: object): Promise<unknown> }>
  close(): Promise<void>
}
export interface Route {
  request(): { postData(): string | null }
  fetch(): Promise<{ text(): Promise<string>; status(): number }>
  fulfill(opts: object): Promise<void>
  fallback(): Promise<void>
  abort(): Promise<void>
}
export interface Engine {
  newContext(opts: object): Promise<Context>
  close(): Promise<void>
}

/** A browser, or null with the reason written down where there is none here. `TADE_BROWSER_ENGINE=webkit` asks for WebKit. */
export async function engine(args: readonly string[] = []): Promise<Engine | null> {
  try {
    const kind = process.env.TADE_BROWSER_ENGINE ?? process.env.TADE_ENGINE ?? 'chromium'
    if (kind !== 'chromium' && kind !== 'webkit') throw new Error(`no browser called ${kind}`)
    const loaded = (await import(
      process.env.TADE_PLAYWRIGHT ?? import.meta.resolve('playwright')
    )) as Record<'chromium' | 'webkit', { launch(opts: object): Promise<Engine> }>
    const path = process.env.TADE_BROWSER
    return await loaded[kind].launch({
      headless: true,
      ...(kind === 'chromium' ? { withoutOwnTools: true, chromiumSandbox: false } : {}),
      ...(args.length === 0 ? {} : { args }),
      ...(path === undefined ? {} : { executablePath: path }),
    })
  } catch (problem) {
    const why = `${said(problem)}\nFrom packages/web, run: ${INSTALL}`
    findings.push({ check: 'desk', where: '—', verdict: 'unrun', said: why })
    return null
  }
}

/** WebKit, as a phone and a tablet draw with: for a look Chrome's imitation of one gets wrong. */
export async function webkit(): Promise<Engine> {
  const loaded = (await import(
    process.env.TADE_PLAYWRIGHT ?? import.meta.resolve('playwright')
  )) as { webkit: { launch(opts: object): Promise<Engine> } }
  return await loaded.webkit.launch({ headless: true })
}

/** A picture of `wide` by `high`, as a file of its own. */
export function pictureOf(wide: number, high: number): Buffer {
  const part = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(wide, 0)
  head.writeUInt32BE(high, 4)
  head.set([8, 2], 8)
  const rows = Buffer.alloc((wide * 3 + 1) * high)
  for (let y = 0; y < high; y += 1)
    for (let x = 0; x < wide; x += 1)
      rows.set([60 + (x * 140) / wide, 110, 90 + (y * 130) / high], y * (wide * 3 + 1) + 1 + x * 3)
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const data = part('IDAT', deflateSync(rows))
  return Buffer.concat([start, part('IHDR', head), data, part('IEND', Buffer.alloc(0))])
}

/** Pair this browser with the machine, once, for every page after. */
export async function paired(made: Engine, origin: string, tickets: Tickets): Promise<object> {
  const first = await made.newContext({})
  const pairing = await first.newPage()
  await pairing.goto(`${origin}/pair#t=${tickets.mint(`${origin}/pair`, Date.now()).value}`)
  await pairing.waitForSelector('#label')
  await pairing.fill('#label', 'the harness')
  await pairing.click('button.pair-press')
  await pairing.waitForURL(`${origin}/`)
  const state = await first.storageState()
  await first.close()
  return state
}

/** Every stylesheet, which `contextOf` rewrites for the foldable's insets. */
export const STYLESHEETS = '**/assets/**/*.css'

/**
 * The conversation with the whole page. A phone has it at its address; on a desk that address is
 * the agents with the panel open beside them, and ⤢ is the one thing that makes it whole.
 */
export async function toTalk(page: Page, origin: string, path = '/?v=tade'): Promise<void> {
  await page.goto(origin + path)
  if (path.includes('v=tade')) await wholeTalk(page)
}

/** ⤢, where the address left the conversation in its panel. */
export async function wholeTalk(page: Page): Promise<void> {
  const settled = `document.body.classList.contains('on-talk') || (!location.search.includes('v=tade') && document.querySelector('.tade .talk-full') !== null)`
  await until(page, settled)
  await page.evaluate(
    `document.body.classList.contains('on-talk') || document.querySelector('.tade .talk-full').click()`,
  )
  await until(page, `document.body.classList.contains('on-talk')`)
}

export async function contextOf(
  made: Engine,
  size: Size,
  dark: boolean,
  state: object,
  /** More of the browser's own options: a proxy, a certificate it is to take. */
  more: object = {},
) {
  const context = await made.newContext({
    ...more,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    hasTouch: size.touch,
    isMobile: size.touch,
    colorScheme: dark ? 'dark' : 'light',
    reducedMotion: 'reduce',
    storageState: state,
    serviceWorkers: 'block',
  })
  // The world's own clock, so an age on the page is the age the world gives it.
  await context.addInitScript({
    content: `{ const was = Date.now; const off = ${NOW} - was(); Date.now = () => was() + off }`,
  })
  const sides = ['top', 'right', 'bottom', 'left']
  const vars = sides.map(
    (side, at) => `s.setProperty('--duo-inset-${side}', '${size.insets[at]}px')`,
  )
  await context.addInitScript({
    content: `addEventListener('DOMContentLoaded', () => { const s = document.documentElement.style; ${vars.join(';')} })`,
  })
  // A route handler that throws is rethrown by Playwright where nothing awaits it,
  // so one `route.fetch: read ECONNRESET` ended the whole run before any verdict
  // was printed. A reset is asked again once; a second is a finding, and the run
  // goes on.
  await context.route(STYLESHEETS, async (route) => {
    try {
      const answer = await route.fetch().catch(() => route.fetch())
      await route.fulfill({ contentType: 'text/css', body: insetsAsVars(await answer.text()) })
    } catch (problem) {
      note('css', size.name, false, `a stylesheet could not be read: ${said(problem)}`)
      await route.abort().catch(() => {})
    }
  })
  return context
}

/** Nothing cut to fit on what is drawn now (`CUT`), and nothing axe calls serious or critical. */
export async function uncut(page: Page, where: string): Promise<void> {
  const { verdict, said } = cutFound((await page.evaluate(CUT(CUT_ALLOWED))) as Clipped)
  note('cut', where, verdict === 'pass', said)
  await axeOn(page, where)
}

/**
 * `axe-core`'s own source, to run inside the page, or why there is none. It
 * resolves from @tade/web's pinned dev dependencies; `TADE_AXE` overrides that
 * resolution, and any other version is refused with the install line (`INSTALL`).
 */
const axe = (async (): Promise<{ source: string } | { why: string }> => {
  const own = process.env.TADE_AXE
  let at: string
  try {
    at = own === undefined ? import.meta.resolve('axe-core') : pathToFileURL(`${own}/axe.js`).href
    const { version } = JSON.parse(await readFile(new URL('package.json', at), 'utf8')) as {
      version?: string
    }
    const refused = axeRefused(version ?? 'of no stated version')
    return refused === null ? { source: await readFile(new URL(at), 'utf8') } : { why: refused }
  } catch (problem) {
    return { why: `axe-core is not installed on this machine: ${said(problem)}` }
  }
})()
let saidNoAxe = false

/**
 * **Evaluated, not injected as a `<script>`**: the page's own content policy has
 * no `unsafe-inline`, and the debugger's own evaluation is not subject to it.
 */
async function axeOn(page: Page, where: string): Promise<void> {
  const held = await axe
  if ('why' in held) {
    if (!saidNoAxe) findings.push({ check: 'axe', where: '—', verdict: 'unrun', said: held.why })
    saidNoAxe = true
    return
  }
  await page.evaluate(held.source)
  const bad = (await page.evaluate(AXE)) as {
    id: string
    impact: string
    nodes: number
    at: string
  }[]
  const names = bad.map((one) => `${one.id} ${one.impact} ×${one.nodes} — ${one.at}`).join('; ')
  note('axe', where, bad.length === 0, names || 'nothing serious or critical')
}

/**
 * One top heading for a screen reader on what is drawn now, and nothing spoken
 * that is not what is shown: two of axe's rules (`page-has-heading-one`,
 * `label-content-name-mismatch`) that `AXE` does not ask.
 */
export async function spoken(page: Page, where: string): Promise<void> {
  const { tops, other } = (await page.evaluate(SPOKEN)) as { tops: string[]; other: string[] }
  note('headings', where, tops.length === 1, `${tops.length} top headings: ${tops.join(', ')}`)
  note(
    'labels',
    where,
    other.length === 0,
    other.slice(0, 4).join('; ') || 'what is spoken holds what is shown',
  )
}

const SPOKEN = `(() => {
  const seen = (one) => one.checkVisibility({ checkVisibilityCSS: true })
  const tops = [...document.querySelectorAll('h1, [aria-level="1"]')].filter(seen)
  const plain = (said) => said.toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, ' ').trim()
  const shown = (node) => [...node.childNodes].map((one) => {
    if (one.nodeType === 3) return one.textContent
    if (one.nodeType !== 1 || !seen(one)) return ''
    return one.matches('.sr-only, [aria-hidden="true"]') ? '' : ' ' + shown(one) + ' '
  }).join('')
  const other = [...document.querySelectorAll('a[aria-label], button[aria-label], summary[aria-label]')]
    .filter(seen)
    .map((one) => ({ shows: plain(shown(one)), says: plain(one.getAttribute('aria-label')) }))
    .filter((one) => one.shows !== '' && !one.says.startsWith(one.shows))
    .map((one) => one.shows + ' is spoken as ' + one.says)
  return { tops: tops.map((one) => one.textContent), other }
})()`

/**
 * Where an open dialog's heading starts and where what is under it does, or null
 * where there is none of either. The controls count by their box and everything
 * else by its words; a tick is drawn inside a larger press, so it is not asked.
 */
const EDGES = `(() => {
  const head = document.querySelector('dialog[open] .over-head')
  const body = head?.nextElementSibling
  const title = head?.querySelector('h2')
  if (!title || !body) return null
  const wordsOf = (node) => {
    const all = []
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const { currentNode: one } = walk
      if (one.data.trim() === '' || !one.parentElement.checkVisibility()) continue
      if (one.parentElement.closest('button, .btn, textarea') !== null) continue
      const range = document.createRange()
      range.selectNodeContents(one)
      all.push(range)
    }
    return all
  }
  const boxes = [...body.querySelectorAll('button, .btn, textarea')].filter((one) => one.checkVisibility())
  const left = (list) => Math.min(...list.flatMap((one) => [...one.getClientRects()])
    .filter((r) => r.width > 1 && r.height > 1).map((r) => r.left))
  const edges = { head: left(wordsOf(title)), body: left([...wordsOf(body), ...boxes]) }
  return Number.isFinite(edges.head) && Number.isFinite(edges.body) ? edges : null
})()`

/** The heading's own padding is 16 px on a small screen and its body's is 18. */
const EDGES_APART = 2.5

/**
 * Three lines of a conversation in view, whatever asks or is opened beside it.
 * In view is what a tap down its middle reaches, so a box scrolled out of a
 * pane that scrolls, or under a line that stays, counts for nothing. A dialog
 * is opened over it rather than beside it, so it is not asked then.
 */
const ROOM = 72
const ROOMS = `(() => {
  const seen = (what) => [...document.querySelectorAll(what)].filter((one) => one.checkVisibility())
  return seen('.work:has(.work-scroll), .talk-scroll').map((one) => {
    const r = one.getBoundingClientRect()
    const x = r.left + r.width / 2
    let rows = 0
    for (let y = Math.max(0, Math.ceil(r.top)); y < Math.min(innerHeight, r.bottom); y++)
      if (one.contains(document.elementFromPoint(x, y))) rows++
    return rows
  })
})()`

/**
 * How far in from each side of an open dialog what is in it starts, and how much
 * of that side one of the phone's bands covers. A child's own padding counts only
 * where it draws no box: inside a border or a background, what is drawn starts
 * at the box (the confirm's `.confirm-what`).
 */
const KEPT = (insets: { top: number; right: number; left: number }) => `(() => {
  const dialog = document.querySelector('dialog[open]')
  if (dialog === null) return []
  const box = dialog.getBoundingClientRect()
  const all = [...dialog.children].filter((one) => one.checkVisibility()).map((one) => {
    const [r, style] = [one.getBoundingClientRect(), getComputedStyle(one)]
    const framed = parseFloat(style.borderLeftWidth) > 0 || style.backgroundColor !== 'rgba(0, 0, 0, 0)'
    const pad = (side) => (framed ? 0 : parseFloat(style['padding' + side]))
    return {
      top: r.top - box.top + pad('Top'),
      left: r.left - box.left + pad('Left'),
      right: box.right - r.right + pad('Right'),
    }
  })
  const most = (side) => Math.max(0, ...all.map((one) => one[side]))
  return [
    { side: 'top', kept: all[0]?.top ?? 0, covered: Math.max(0, ${insets.top} - box.top) },
    { side: 'left', kept: most('left'), covered: Math.max(0, ${insets.left} - box.left) },
    { side: 'right', kept: most('right'), covered: Math.max(0, box.right - innerWidth + ${insets.right}) },
  ]
})()`
/** What a dialog may keep clear of its own accord. */
const OWN = 28

/** The page's shape at one size: what runs off, what is too small to press. */
export async function measured(
  page: Page,
  size: Size,
  where: string,
  /** Less than `ROOM`, for what is open for a moment over the conversation. */
  room = ROOM,
): Promise<void> {
  const [top, right, bottom, left] = size.insets
  const shape = (await page.evaluate(DUO_SHAPE({ top, right, bottom, left }, null))) as {
    sideways: number
    off: string[]
    under: string[]
    small: string[]
    covered: string[]
    squeezed: string[]
  }
  const dialog = (await page.evaluate(`document.querySelector('dialog[open]') !== null`)) === true
  const off =
    shape.sideways > 1 ? [`${shape.sideways}px wider than the screen`, ...shape.off] : shape.off
  const edges = (await page.evaluate(EDGES)) as { head: number; body: number } | null
  if (edges !== null) {
    const { head, body } = edges
    const apart = Math.abs(head - body)
    const at = `its heading starts at ${Math.round(head)}px and what is under it at ${Math.round(body)}px`
    note('edges', where, apart <= EDGES_APART, at)
  }
  for (const high of dialog ? [] : ((await page.evaluate(ROOMS)) as number[]))
    note('room', where, high >= room, `${high}px of the conversation is in view`)
  const kept = (await page.evaluate(KEPT({ top, right, left }))) as {
    side: string
    kept: number
    covered: number
  }[]
  for (const one of kept) {
    const said = `${Math.round(one.kept)}px clear at its ${one.side}, where a band covers ${Math.round(one.covered)}px`
    note('bands', where, one.kept <= one.covered + OWN, said)
  }
  const say = (check: string, bad: string[], good: string) =>
    note(check, where, bad.length === 0, bad.length === 0 ? good : bad.slice(0, 4).join('; '))
  say('sideways', off, 'nothing runs off an edge')
  say('insets', shape.under, 'nothing under the phone’s own bands')
  say('squeezed', shape.squeezed, 'no words squeezed a letter to a line')
  if (size.touch) say('targets', shape.small, 'every press is at least 44 by 44')
  // Under an open dialog everything is meant to be out of reach.
  if (size.touch && !dialog) say('covered', shape.covered, 'every press is what a tap reaches')
}
