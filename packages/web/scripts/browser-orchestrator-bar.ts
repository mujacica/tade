import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { backgroundOut } from '../src/foot.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import type { ShellRow, WebShellActing, WebShells } from '../src/shells.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk, said as line } from '../test/desk-talk-world.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  type Engine,
  engine,
  findings,
  note,
  type Page,
  paired,
  SCRATCH,
  type Size,
  shots,
} from './desk-harness.ts'

// The orchestrator's folded head after the agent pane's lazily linked sheet has
// loaded: its count and presses stay on one line at the right, while the newest
// line and tabs give way. A real terminal list stands beside it where a desk has
// room. A phone and a closed Duo use their own Tade destination instead, as
// `nav-orchestrator.css` says; the check holds that compact choice too.
//
// Run from packages/web in CI or by hand: `node scripts/browser-orchestrator-bar.ts`,
// with `--size=` for one shape and `--shots DIR` for pictures. `TADE_BROWSER_ENGINE=webkit`
// runs the same looks in WebKit.

const ENGINE = process.env.TADE_BROWSER_ENGINE ?? 'chromium'
const given = (flag: string) => {
  const all = process.argv
    .filter((one) => one.startsWith(flag))
    .map((one) => one.slice(flag.length))
  return (name: string) => all.length === 0 || all.includes(name)
}
const wanted = given('--size=')
const SCREENS: Size[] = [
  { name: 'desk', width: 1440, height: 900, touch: false, insets: [0, 0, 0, 0] },
  { name: 'narrow', width: 1101, height: 800, touch: false, insets: [0, 0, 0, 0] },
  { name: 'wide', width: 1920, height: 1080, touch: false, insets: [0, 0, 0, 0] },
  { name: 'phone', width: 390, height: 844, touch: true, insets: [59, 0, 34, 0] },
  { name: 'duo-closed', width: 466, height: 678, touch: true, insets: [0, 84, 34, 0] },
]
const LONG =
  'LONG-NEWEST-LINE — the newest answer keeps going with enough words to need the room before any of the count or presses can give way. '.repeat(
    5,
  )
const JOB = { id: 'j-one', what: 'Watch CI', kind: 'command' as const, at: NOW - 60_000 }
const TERMINALS: ShellRow[] = [
  {
    id: 'parcel-api/terminals/1',
    since: 1,
    project: 'parcel-api',
    task: '',
    name: 'parcel logs with a deliberately long terminal tab name that must scroll',
    agent: false,
  },
  {
    id: 'parcel-api/terminals/2',
    since: 2,
    project: 'parcel-api',
    task: '',
    name: 'watch the simulator with another long name beside the orchestrator',
    agent: false,
  },
]
let withTerminals = false
let longNewest = false
const held = new Map<string, ReturnType<typeof projector>>()
const freshWorld = () => held.clear()

const shells: WebShells = {
  list: () => (withTerminals ? TERMINALS : []),
  follow: async () => ({ why: 'gone' }),
  older: async () => ({ why: 'gone', from: 0, lines: [] }),
}
const shellActs: WebShellActing = {
  unlocked: () => true,
  opens: () => true,
  act: async () => ({ did: true, rev: '', said: 'ok' }),
}

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    shells,
    shellActs,
    readingFor: (reach: Reach) => {
      const talk = deskTalk({
        busy: !longNewest,
        since: longNewest ? null : NOW - 1_000,
        ...(longNewest ? { lines: [line('reply', 1, LONG)] } : {}),
      })
      const input = deskInput({ reach, talk, background: backgroundOut([JOB], []) })
      const one = held.get(reach.device) ?? projector(input, NOW)
      held.set(reach.device, one)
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

interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}
interface Part extends Box {
  className: string
  text: string
  flexGrow: string
  flexShrink: string
  minWidth: string
  scrollWidth: number
  clientWidth: number
  textOverflow: string
}
interface Seen {
  display: string
  wrap: string
  paddingRight: number
  head: Box
  foot: Box | null
  controls: Part[]
  plus: Part | null
  newest: Part | null
  tabs: Part | null
  terminals: number
}

const BAR = `(() => {
  const head = document.querySelector('.tade > .mh')
  if (!head) return null
  const rect = (one) => {
    const r = one.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  }
  const visible = (one) => {
    const r = one.getBoundingClientRect()
    const style = getComputedStyle(one)
    return !one.hidden && style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0
  }
  const part = (one) => ({
    ...rect(one), className: String(one.className), text: one.textContent.trim(),
    flexGrow: getComputedStyle(one).flexGrow, flexShrink: getComputedStyle(one).flexShrink,
    minWidth: getComputedStyle(one).minWidth, scrollWidth: one.scrollWidth, clientWidth: one.clientWidth,
    textOverflow: getComputedStyle(one).textOverflow,
  })
  const style = getComputedStyle(head)
  const foot = [...document.querySelectorAll('.footbar')].find(visible)
  const controls = [...head.querySelectorAll(':scope > .talk-bg-n, :scope > .talk-hstop, :scope > .talk-fold, :scope > .talk-full, :scope > .dock-press')].filter(visible).map(part)
  const plus = [...head.querySelectorAll('.talk-terms .term-add')].find(visible)
  return {
    display: style.display, wrap: style.flexWrap, paddingRight: parseFloat(style.paddingRight),
    head: rect(head), foot: foot ? rect(foot) : null, controls,
    plus: plus ? part(plus) : null,
    newest: head.querySelector('.talk-newest') ? part(head.querySelector('.talk-newest')) : null,
    tabs: head.querySelector('.talk-tabs-at') ? part(head.querySelector('.talk-tabs-at')) : null,
    terminals: [...head.querySelectorAll('.talk-term')].filter(visible).length,
  }
})()`

const drawn = async (page: Page) => {
  await page.evaluate(
    `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
  )
}
const box = async (page: Page, selector: string) =>
  (await page.evaluate(`(() => {
    const one = [...document.querySelectorAll(${JSON.stringify(selector)})].find((each) => {
      const r = each.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(each).visibility !== 'hidden'
    })
    if (!one) return null
    const r = one.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)) as { x: number; y: number } | null

async function press(page: Page, selector: string, touch: boolean) {
  const at = await box(page, selector)
  if (at === null) throw new Error(`no visible ${selector}`)
  if (touch) await page.touchscreen.tap(at.x, at.y)
  else await page.mouse.click(at.x, at.y)
  await drawn(page)
}

async function folded(page: Page, touch: boolean, on: boolean) {
  if (touch) return
  const now = (await page.evaluate(`document.body.classList.contains('tade-folded')`)) as boolean
  if (now !== on) await press(page, '.tade > .mh > .talk-fold', false)
}

async function dock(page: Page, at: 'bottom' | 'right', fold: boolean) {
  await page.evaluate(`(() => {
    const key = 'tade.next.sizes'
    const kept = JSON.parse(localStorage.getItem(key) || '{}')
    kept.dock = ${JSON.stringify(at)}
    if (${fold}) kept.folded = true
    else delete kept.folded
    localStorage.setItem(key, JSON.stringify(kept))
  })()`)
}

async function reload(page: Page) {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForSelector('.tade > .mh', { state: 'attached', timeout: 60_000 })
  await page.waitForSelector('.tade .talk-bg-n', { state: 'attached', timeout: 60_000 })
  await drawn(page)
}

/** Open the real agent pane, wait for its sheet, then return without a document reload. */
async function visitAgent(page: Page, origin: string, touch: boolean) {
  await page.goto(`${origin}/?v=agents&j=parcel-api&t=parcel-api/refill-limiter`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  await page.waitForSelector('link.agent-pane-sheet', { state: 'attached', timeout: 60_000 })
  // The pane's own load awaits sheetRead, so its drawn name proves the sheet loaded too.
  await page.waitForSelector('.pane .agent-name', { state: 'attached', timeout: 60_000 })
  await drawn(page)
  const back = (await page.evaluate(`(() => {
    const inbox = [...document.querySelectorAll('a')].find((one) => one instanceof HTMLAnchorElement && one.textContent.trim().startsWith('Inbox') && one.getClientRects().length > 0)
    if (inbox) { inbox.setAttribute('data-bar-back', ''); return 'inbox' }
    const pane = [...document.querySelectorAll('button.pane-back')].find((one) => one.getClientRects().length > 0)
    if (pane) { pane.setAttribute('data-bar-back', ''); return 'pane' }
    return ''
  })()`)) as string
  if (back === '') throw new Error('no way back from the agent pane')
  await press(page, '[data-bar-back]', touch)
  await page.waitForURL((url) => !url.searchParams.has('t'), { timeout: 60_000 })
  await page.waitForSelector('.tade .talk-bg-n', { state: 'attached', timeout: 60_000 })
  await drawn(page)
}

interface Expect {
  stop: boolean
  fold: boolean
  terminals: number
  long?: boolean
}

async function look(page: Page, size: Size, name: string, expect: Expect) {
  const where = `${ENGINE} ${size.name} ${name}`
  const seen = (await page.evaluate(BAR)) as Seen | null
  if (seen === null) {
    note('orchestrator head', where, false, 'no .tade > .mh')
    return
  }
  const middle = (seen.head.top + seen.head.bottom) / 2
  const inside = (one: Box) =>
    one.left >= seen.head.left - 1 &&
    one.right <= seen.head.right + 1 &&
    one.top >= seen.head.top - 1 &&
    one.bottom <= seen.head.bottom + 1 &&
    Math.abs((one.top + one.bottom) / 2 - middle) <= 1.5
  const line =
    seen.display === 'flex' &&
    seen.wrap === 'nowrap' &&
    seen.head.width > 0 &&
    seen.head.height > 0 &&
    seen.controls.length > 0 &&
    seen.controls.every(inside) &&
    (seen.plus === null || inside(seen.plus))
  note(
    'count and presses stay on one line',
    where,
    line,
    `${seen.display}/${seen.wrap} head ${seen.head.width}×${seen.head.height}; ${JSON.stringify(seen.controls.map((one) => ({ class: one.className, top: one.top, bottom: one.bottom, left: one.left, right: one.right })))}`,
  )
  const required = [
    'talk-bg-n',
    'talk-full',
    ...(expect.stop ? ['talk-hstop'] : []),
    ...(expect.fold ? ['talk-fold'] : []),
  ]
  const classes = seen.controls.map((one) => one.className)
  note(
    'the count and applicable presses are drawn',
    where,
    required.every((name) => classes.some((one) => one.includes(name))),
    `${required.join(', ')}; drew ${classes.join(', ')}`,
  )
  const ordered = seen.controls.every(
    (one, at) => at === 0 || (seen.controls[at - 1]?.left ?? 0) <= one.left + 1,
  )
  const last = seen.controls.at(-1)
  const right =
    last !== undefined && Math.abs(last.right - (seen.head.right - seen.paddingRight)) <= 2
  const foot =
    seen.foot === null ||
    (seen.head.bottom <= seen.foot.top + 1 &&
      seen.controls.every((one) => one.bottom <= (seen.foot?.top ?? 0) + 1))
  note(
    'the presses keep the right end and clear the foot',
    where,
    ordered && right && foot,
    `ordered ${ordered}, right ${right}, foot ${foot}`,
  )
  const yields =
    seen.newest !== null &&
    seen.tabs !== null &&
    seen.newest.minWidth === '0px' &&
    seen.tabs.minWidth === '0px' &&
    seen.newest.flexGrow !== '0' &&
    seen.tabs.flexShrink !== '0' &&
    seen.controls.every((one) => one.flexShrink === '0')
  note(
    'the newest line and tabs yield before the presses',
    where,
    yields,
    `${JSON.stringify({ newest: seen.newest, tabs: seen.tabs })}`,
  )
  note(
    'the terminal tabs are the ones asked for',
    where,
    seen.terminals === expect.terminals,
    `${seen.terminals} drawn, ${expect.terminals} asked`,
  )
  if (expect.long === true)
    note(
      'a long newest line is cut before the presses',
      where,
      seen.newest?.text.includes('LONG-NEWEST-LINE') === true &&
        (seen.newest?.scrollWidth ?? 0) > (seen.newest?.clientWidth ?? 0) &&
        seen.newest?.textOverflow === 'ellipsis',
      JSON.stringify(seen.newest),
    )
  if (shots !== null)
    await page.screenshot({ path: join(shots, `${ENGINE}-${size.name}-${name}.png`) })
}

/** A phone, a narrow window and a Duo deliberately use their own Tade destination, not this head. */
async function compactLook(page: Page, size: Size, name: string) {
  const where = `${ENGINE} ${size.name} ${name}`
  const seen = (await page.evaluate(`(() => {
    const head = document.querySelector('.tade > .mh')
    const tab = [...document.querySelectorAll('nav.tabs a[aria-label^="Tade"]')].find((one) => {
      const r = one.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(one).visibility !== 'hidden'
    })
    if (!head || !tab) return null
    const r = tab.getBoundingClientRect()
    return {
      nav: document.documentElement.classList.contains('nav-tade'),
      display: getComputedStyle(head.parentElement).display,
      headWidth: head.getBoundingClientRect().width,
      line: getComputedStyle(document.body).getPropertyValue('--h-line').trim(),
      tab: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
    }
  })()`)) as { nav: boolean; display: string; headWidth: number; line: string; tab: Box } | null
  note(
    'compact navigation replaces the orchestrator head',
    where,
    seen?.nav === true &&
      seen.display === 'none' &&
      seen.headWidth === 0 &&
      seen.line === '0px' &&
      seen.tab.width > 0,
    JSON.stringify(seen),
  )
  if (shots !== null)
    await page.screenshot({ path: join(shots, `${ENGINE}-${size.name}-${name}.png`) })
}

async function dragSidebarWide(page: Page, size: Size) {
  const marked = (await page.evaluate(`(() => {
    const one = [...document.querySelectorAll('.grip-side, .grip-list')].find((each) => each.getBoundingClientRect().width > 0)
    if (!one) return null
    one.setAttribute('data-bar-grip', '')
    return one.getAttribute('aria-valuenow')
  })()`)) as string | null
  const where = `${ENGINE} ${size.name} side-wide-sidebar`
  const at = await box(page, '[data-bar-grip]')
  if (marked === null || at === null) {
    note('sidebar dragged wide', where, false, 'no visible sidebar grip')
    return
  }
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 240, at.y, { steps: 8 })
  await page.mouse.up()
  await drawn(page)
  const now = (await page.evaluate(
    `document.querySelector('[data-bar-grip]')?.getAttribute('aria-valuenow')`,
  )) as string
  note('sidebar dragged wide', where, Number(now) > Number(marked) + 100, `${marked} → ${now}`)
}

async function runSize(made: Engine, state: object, origin: string, size: Size) {
  const context = await contextOf(made, size, true, state)
  const page = await context.newPage()
  page.on('pageerror', (one) =>
    note('no page trouble', `${ENGINE} ${size.name}`, false, one.message ?? ''),
  )
  try {
    withTerminals = false
    longNewest = false
    freshWorld()
    await page.goto(`${origin}/?v=you`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForSelector('.tade .talk-bg-n', { state: 'attached', timeout: 60_000 })
    await drawn(page)

    if (size.touch) {
      await compactLook(page, size, 'first-count')
      await visitAgent(page, origin, true)
      await compactLook(page, size, 'after-agent')
      await reload(page)
      await compactLook(page, size, 'folded-reload')
      longNewest = true
      freshWorld()
      await reload(page)
      await compactLook(page, size, 'long-newest')
      return
    }

    await look(page, size, 'first-count', { stop: false, fold: true, terminals: 0 })
    await visitAgent(page, origin, false)
    await look(page, size, 'after-agent', { stop: false, fold: true, terminals: 0 })
    await folded(page, false, true)
    await look(page, size, 'folded-after-agent', { stop: true, fold: true, terminals: 0 })
    await reload(page)
    await look(page, size, 'folded-reload', { stop: true, fold: true, terminals: 0 })
    await folded(page, false, false)
    await look(page, size, 'open-after-agent', { stop: false, fold: true, terminals: 0 })

    withTerminals = true
    freshWorld()
    await folded(page, false, true)
    await reload(page)
    await page.waitForSelector('.tade .talk-term', { state: 'visible', timeout: 60_000 })
    await drawn(page)
    await look(page, size, 'folded-terminals', { stop: true, fold: true, terminals: 2 })
    await folded(page, false, false)
    await look(page, size, 'open-terminals', { stop: false, fold: true, terminals: 2 })

    if (size.width >= 1101 && size.height >= 521) {
      await dock(page, 'right', false)
      await reload(page)
      await page.waitForSelector('body.tade-side .tade .talk-term', {
        state: 'visible',
        timeout: 60_000,
      })
      await drawn(page)
      await look(page, size, 'side-open-terminals', { stop: false, fold: true, terminals: 2 })
      if (size.width > 1101) {
        await dragSidebarWide(page, size)
        await look(page, size, 'side-wide-sidebar', { stop: false, fold: true, terminals: 2 })
      }
      await folded(page, false, true)
      await look(page, size, 'side-folded-terminals', { stop: true, fold: true, terminals: 2 })
    }

    withTerminals = false
    freshWorld()
    await dock(page, 'bottom', true)
    await reload(page)
    await drawn(page)
    await look(page, size, 'folded-no-terminals', { stop: true, fold: true, terminals: 0 })

    withTerminals = true
    longNewest = true
    freshWorld()
    await dock(page, 'bottom', true)
    await reload(page)
    await page.waitForSelector('.tade .talk-term', { state: 'visible', timeout: 60_000 })
    await drawn(page)
    await look(page, size, 'long-newest', {
      stop: false,
      fold: true,
      terminals: 2,
      long: true,
    })
  } finally {
    await context.close()
  }
}

let active = 'pairing'
async function run() {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-orchestrator-bar-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    for (const size of SCREENS.filter((one) => wanted(one.name))) {
      active = size.name
      await runSize(made, state, origin, size)
    }
  } catch (problem) {
    note('browser check ran', `${ENGINE} ${active}`, false, said(problem))
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run()
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
