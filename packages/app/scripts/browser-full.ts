import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drawingDoor } from '@tade/web'
import { drawingFor } from '@tade/web/drawing'
import {
  type Context,
  type Engine,
  type Page,
  type Playwright,
  pairIn,
  phoneAt,
} from '../../web/scripts/browser-duo.ts'
import type { Reach } from '../../web/src/reach.ts'
import { projector } from '../../web/src/reading.ts'
import { webServer } from '../../web/src/server.ts'
import { OFF } from '../../web/src/surface.ts'
import { Tickets } from '../../web/src/tickets.ts'
import type { WindowDoor, WindowIntent } from '../../web/src/windowed.ts'
import { FULL_SIZES, type FullSize } from '../../web/test/browser-full-plan.ts'
import { exitFor, type Finding, said, sayReport, worstOf } from '../../web/test/browser-plan.ts'
import { input, NOW, task } from '../../web/test/fixtures.ts'
import { ownOf } from '../src/faces.ts'
import { farFrame, farHeart, farWhole } from '../src/far.ts'
import { focusTask, initialState, withProjects, withTasks } from '../src/model.ts'
import { drawingPlan } from '../src/wire/drawing.ts'
import { frame, tasks } from '../test/screens/scenarios/fixtures.ts'

// The full view in a real browser, at the sizes it is held at (§10 T4 of the
// Duo plan): the Duo's six and two slab iPhones each way up
// (`FULL_SIZES`), in WebKit, because the phone is WebKit.
//
//   node packages/app/scripts/browser-full.ts                 # report to stdout
//   node packages/app/scripts/browser-full.ts --shots <dir>   # and a picture of each
//
// **Everything is the shipped page but the machine's window.** The real
// server, pairing through the real page, the drawing served at `/draw/` as a
// phone is sent it, the page's own `full.js`; the window behind the door is
// scripted — every look is answered with the golden scenarios' window whole
// (`scenarios/fixtures.ts`), every act is written down — so what is measured
// is the page: that it draws the window, at how many columns, inside the
// phone's insets, with presses a thumb can hit, the sidebar's edge on the fold
// where there is one, and that a tap, the wheel, a key and the keyboard rising
// each do what they say. And the sidebar: put away on a narrow screen behind
// the header's List and put away again once an agent is chosen in it, its
// edge dragged narrower by a finger and kept, and given back by two taps. And the switch: the overview turned sideways goes to
// the full view, the full view turned upright goes back, and a choice is kept.
//
// A swipe is a finger's touches made in the page (`swipe`): Playwright's
// touchscreen only taps, and mobile WebKit has no wheel. Exit 0 all pass, 1
// any fail, 2 unrun — no Playwright, or no WebKit.

const PLAYWRIGHT = 'playwright'

/** The parts of a page this asks for beyond the Duo harness's. */
interface FullPage extends Page {
  url: () => string
  reload: (opts?: object) => Promise<unknown>
  touchscreen: { tap: (x: number, y: number) => Promise<void> }
}

const shots = (() => {
  const at = process.argv.indexOf('--shots')
  return at === -1 ? null : (process.argv[at + 1] ?? null)
})()

/** Where a run's home is made: beside the dependencies, and never committed. */
const SCRATCH = fileURLToPath(new URL('../../../node_modules/.cache/', import.meta.url))

/** What the scripted window was asked. */
interface Asked {
  looks: { device: string; columns: number; rows: number }[]
  acts: WindowIntent[]
}

async function serve(home: string, asked: Asked, port = 0) {
  const tickets = new Tickets()
  const plan = await drawingPlan()
  // The scenarios' window, with agents enough that the sidebar scrolls on every
  // screen here, the tallest upright included: a swipe needs something to move.
  const many = Array.from({ length: 40 }, (_, at) => ({
    task: `checkout/agent-${String(at + 1).padStart(2, '0')}`,
    state: 'working' as const,
    lane: `checkout/agent-${String(at + 1).padStart(2, '0')}/agent`,
  }))
  const state = focusTask(
    withTasks(withProjects(initialState(), ['checkout', 'search', 'infra']), [...tasks, ...many]),
    'checkout/stripe-v15',
  )
  const whole = farWhole(1, farHeart(state), farFrame(frame()), ownOf(state)).message
  const held = new Map<string, ReturnType<typeof projector>>()
  let server: ReturnType<typeof webServer> | null = null
  const window: WindowDoor = {
    unlocked: () => true,
    look: (device, look) => {
      asked.looks.push({ device, columns: look.columns, rows: look.rows })
      // The window whole for a phone that holds nothing it can build on.
      if (look.rev !== 1) {
        setTimeout(() => server?.streams.window(device, whole, Date.now()), 0)
      }
      return { rev: look.rev === 1 ? 1 : null }
    },
    act: (_device, intent) => {
      asked.acts.push(intent)
      return { did: true, rev: '1', said: `window ${intent.kind}` }
    },
    leave: () => {},
  }
  server = webServer({
    home,
    surface: { ...OFF, enabled: true, port, acting: true },
    readingFor: (reach: Reach) => {
      const mine = held.get(reach.device)
      if (mine !== undefined) return mine
      const made = projector(input({ reach, tasks: [task()] }), NOW)
      held.set(reach.device, made)
      return made
    },
    drawing: drawingDoor(() => drawingFor(plan)),
    window,
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1'))
  if (at === undefined) throw new Error(`nothing bound on loopback: ${bound.join(', ')}`)
  return { server, origin: `http://${at}`, tickets }
}

/** What the page drew, read off the glass. */
interface Drawn {
  rows: string[]
  grid: { left: number; top: number; right: number; bottom: number; cell: number; row: number }
  room: { top: number; bottom: number }
  handle: { left: number; width: number; height: number } | null
  wide: number
  view: { width: number; height: number }
  small: string[]
  field: number
}

const READ = `(() => {
  const grid = document.querySelector('.fv-grid')
  const rows = [...document.querySelectorAll('.fv-row')].map((row) => row.textContent ?? '')
  const box = grid?.getBoundingClientRect()
  const room = document.querySelector('.fv-room')?.getBoundingClientRect()
  const handle = document.querySelector('.fv-handle')?.getBoundingClientRect()
  const columns = Math.max(1, ...rows.map((row) => row.length))
  const small = [...document.querySelectorAll('.fv-key, .fv-tap:not([hidden]), .fv-panel .mode')]
    .filter((one) => { const b = one.getBoundingClientRect(); return b.width > 0 && (b.width < 43.5 || b.height < 43.5) })
    .map((one) => (one.textContent ?? '').trim())
  const field = document.querySelector('.fv-type')
  return {
    rows,
    grid: box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom,
      cell: box.width / columns, row: rows.length > 0 ? box.height / rows.length : 0 } : null,
    room: room ? { top: room.top, bottom: room.bottom } : { top: 0, bottom: innerHeight },
    handle: handle ? { left: handle.left, width: handle.width, height: handle.height } : null,
    wide: document.documentElement.scrollWidth,
    view: { width: innerWidth, height: innerHeight },
    small,
    field: field ? Number.parseFloat(getComputedStyle(field).fontSize) : 0,
  }
})()`

/**
 * A finger put down at `x`, `y`, moved up `rise` px — and left `left` px — in
 * steps and lifted: the touches a phone sends, made in the page, because
 * Playwright's touchscreen only taps and mobile WebKit has no wheel. WebKit
 * will not construct a `Touch` from script (as iOS will not), so each is an
 * event of the touch's type carrying the points the page's handler reads.
 * True once sent.
 */
function swipe(x: number, y: number, rise: number, left = 0): string {
  return `(() => {
    const target = document.elementFromPoint(${x}, ${y})
    if (target === null) return 'nothing under the finger'
    const send = (type, part, held) => {
      const point = { identifier: 1, target, clientX: ${x} - ${left} * part, clientY: ${y} - ${rise} * part }
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'touches', { value: held ? [point] : [] })
      Object.defineProperty(event, 'changedTouches', { value: [point] })
      target.dispatchEvent(event)
    }
    send('touchstart', 0, true)
    for (let step = 1; step <= 6; step++) send('touchmove', step / 6, true)
    send('touchend', 1, false)
    return true
  })()`
}

async function read(page: FullPage): Promise<Drawn> {
  return (await page.evaluate(READ)) as Drawn
}

/** The full view drawn, or the reason it was not. */
async function drawnOn(page: FullPage): Promise<Drawn> {
  await page.waitForSelector('.fv-row', { timeout: 30_000 })
  // The first whole lands after the stream opens: wait until rows have text —
  // the agent in front, which is drawn whether the list is put away or not.
  for (let tries = 0; tries < 100; tries++) {
    const drawn = await read(page)
    if (drawn.rows.length > 5 && drawn.rows.some((row) => row.includes('stripe'))) return drawn
    await page.waitForTimeout(100)
  }
  throw new Error('the full view drew no window in ten seconds')
}

/** The column the sidebar's edge is drawn at: the one most body rows draw `│` at, or -1. */
function edgeOf(rows: readonly string[]): number {
  const at = new Map<number, number>()
  for (const row of rows.slice(2, -4)) {
    const column = [...row].findIndex((char, i) => char === '│' && i > 8)
    if (column > 0) at.set(column, (at.get(column) ?? 0) + 1)
  }
  return [...at.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1
}

/**
 * A press in the commands panel: the panel pulled out by its handle, the
 * press made, and the panel put back, as a thumb would.
 */
async function inPanel(page: FullPage, selector: string): Promise<void> {
  if (await page.evaluate(`document.querySelector('.fv-panel').hidden`)) {
    await page.click('.fv-handle')
  }
  await page.click(selector)
  if (!(await page.evaluate(`document.querySelector('.fv-panel').hidden`))) {
    await page.click('.fv-handle')
  }
  await page.waitForTimeout(150)
}

/** Whether the panel's List says the projects list is shown. */
async function listShown(page: FullPage): Promise<boolean> {
  return (await page.evaluate(
    `document.querySelector('.fv-list')?.getAttribute('aria-pressed') === 'true'`,
  )) as boolean
}

/**
 * The agents' list is drawn: its heading is on the glass. Not an agent's name,
 * which the pane's heading says too once it is chosen.
 */
function listed(drawn: Drawn): boolean {
  return drawn.rows.some((row) => row.includes('AGENTS'))
}

async function lookAt(
  engine: Engine,
  origin: string,
  size: FullSize,
  state: object,
  asked: Asked,
  found: Finding[],
): Promise<void> {
  const where = size.name
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where, verdict: pass ? 'pass' : 'fail', said: words })
  const context: Context = await phoneAt(engine, { ...size, keyboard: 0 }, state)
  try {
    const page = (await context.newPage()) as FullPage
    const thrown: string[] = []
    page.on('pageerror', (problem) => thrown.push(said(problem)))
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    let drawn: Drawn
    try {
      drawn = await drawnOn(page)
    } catch (problem) {
      say(
        'drew',
        false,
        `${said(problem)}${thrown.length > 0 ? ` — the page threw: ${thrown[0]}` : ''}`,
      )
      return
    }
    const columns = Math.max(...drawn.rows.map((row) => row.length))
    const even = drawn.rows.every((row) => row.length === columns)
    say(
      'drew',
      even && thrown.length === 0,
      `${columns} × ${drawn.rows.length}${even ? '' : ', rows of unequal width'}${thrown.length > 0 ? `, threw: ${thrown[0]}` : ''}`,
    )
    if (size.columns !== undefined) {
      const ok = columns >= size.columns.least && columns <= size.columns.most
      say('columns', ok, `${columns}, asked ${size.columns.least}–${size.columns.most}`)
    }
    // Inside the phone's insets, clear of the handle, and nothing wider than the screen.
    const g = drawn.grid
    const h = drawn.handle
    const inside =
      g.left >= size.insets.left - 0.5 &&
      g.right <= drawn.view.width - size.insets.right + 0.5 &&
      (h === null || g.right <= h.left + 0.5 || g.left >= h.left + h.width - 0.5) &&
      g.bottom <= drawn.room.bottom + 0.5 &&
      g.top >= size.insets.top - 0.5 &&
      drawn.wide <= drawn.view.width
    say(
      'fits',
      inside,
      `grid ${Math.round(g.left)}–${Math.round(g.right)} × ${Math.round(g.top)}–${Math.round(g.bottom)}, the handle from ${h === null ? '—' : Math.round(h.left)}, page ${drawn.wide} wide of ${drawn.view.width}`,
    )
    // The whole of the glass: no bar above the window and no row of keys under
    // it, so the rows drawn fill the room to within one.
    const spare = drawn.room.bottom - drawn.room.top - drawn.rows.length * g.row
    say(
      'whole',
      g.top - drawn.room.top <= 1 && spare < g.row + 1,
      `the window from ${Math.round(g.top)} of a room from ${Math.round(drawn.room.top)}, ${Math.round(spare)}px under its last row`,
    )
    say(
      'handle',
      h !== null && h.width >= 23.5 && h.height >= 43.5,
      h === null ? 'no handle drawn' : `${Math.round(h.width)} × ${Math.round(h.height)}px`,
    )
    // Every press in the panel, pulled out, a thumb's size.
    await page.click('.fv-handle')
    await page.waitForTimeout(150)
    const opened = await read(page)
    await page.click('.fv-handle')
    say(
      'targets',
      opened.small.length === 0,
      opened.small.length === 0
        ? 'every press in the panel 44px or more'
        : `under 44px: ${opened.small.join(', ')}`,
    )
    say('no zoom', drawn.field >= 16, `the field the keyboard types into is ${drawn.field}px`)
    // A narrow window starts with the list put away behind the header's List;
    // a wide one with it shown. Either way a press on List says which it is.
    const narrow = columns < 90
    const shown = await listShown(page)
    say(
      'list',
      narrow ? !shown && !listed(drawn) : shown && listed(drawn),
      `${columns} columns, the list ${shown ? 'shown' : 'put away'}${listed(drawn) === shown ? '' : ', and List says otherwise'}`,
    )
    if (narrow) {
      await inPanel(page, '.fv-list')
      drawn = await read(page)
      if (!listed(drawn)) say('list', false, 'a press on List drew no list')
    }
    if (size.fold) {
      const edge = edgeOf(drawn.rows)
      const x = g.left + (edge + 0.5) * g.cell
      const off = Math.abs(x - drawn.view.width / 2)
      // The column under the centre of the glass, wherever the grid sits beside the handle.
      say(
        'fold',
        off <= g.cell,
        `edge at column ${edge} of ${columns}, ${off.toFixed(1)}px from the centre of the glass`,
      )
    }
    // A tap on another agent looks at it, on the phone, and asks the machine nothing.
    const acted = asked.acts.length
    const before = drawn.rows.join('\n')
    const rowAt = drawn.rows.findIndex((row) => row.includes('refunds'))
    const colAt = drawn.rows[rowAt]?.indexOf('refunds') ?? -1
    if (rowAt >= 0) {
      await page.touchscreen.tap(g.left + (colAt + 1.5) * g.cell, g.top + (rowAt + 0.5) * g.row)
      await page.waitForTimeout(200)
      const after = (await read(page)).rows.join('\n')
      say(
        'tap',
        after !== before && asked.acts.length === acted,
        after === before
          ? 'a tap on an agent changed nothing'
          : 'a tap on an agent looked at it, and asked the machine nothing',
      )
      if (narrow) {
        // A drawer: the agent chosen in it puts it away, and List brings it back.
        const away = !(await listShown(page)) && !listed(await read(page))
        say(
          'drawer',
          away,
          away ? 'choosing an agent put the list away' : 'the list stayed over the agent chosen',
        )
        await inPanel(page, '.fv-list')
      }
    } else say('tap', false, 'no agent row drawn to tap')
    // A swipe up over the sidebar scrolls it: a finger's touches, as the phone sends them.
    const scrolled = (await read(page)).rows.join('\n')
    const swiped = await page.evaluate(swipe(g.left + 4 * g.cell, g.top + 4 * g.row, g.row * 3))
    await page.waitForTimeout(400)
    const moved = (await read(page)).rows.join('\n')
    say(
      'swipe',
      swiped === true && moved !== scrolled,
      swiped !== true
        ? `no touch could be made here: ${String(swiped)}`
        : moved === scrolled
          ? 'a swipe over the sidebar moved nothing'
          : 'a swipe over the sidebar scrolled it',
    )
    // The sidebar's edge, dragged three cells narrower by a finger put down
    // beside it (no finger is one cell wide), kept on this device, and given
    // back by two taps on it.
    const edge = edgeOf((await read(page)).rows)
    const edgeX = g.left + (edge + 0.5) * g.cell + g.cell
    const edgeY = g.top + 6.5 * g.row
    await page.evaluate(swipe(edgeX, edgeY, 0, 3 * g.cell))
    await page.waitForTimeout(300)
    const dragged = edgeOf((await read(page)).rows)
    const kept = (await page.evaluate(`localStorage.getItem('tade.side')`)) as string | null
    say(
      'edge',
      edge > 0 && dragged === edge - 3 && kept?.includes(`:${dragged}`) === true,
      `edge at ${edge}, ${dragged} once dragged three cells in, kept as ${kept ?? 'nothing'}`,
    )
    for (let taps = 0; taps < 2; taps++) {
      await page.evaluate(swipe(g.left + (dragged + 0.5) * g.cell, edgeY, 0))
      await page.waitForTimeout(60)
    }
    await page.waitForTimeout(250)
    const back = edgeOf((await read(page)).rows)
    say('edge back', back === edge, `two taps on the edge put it at ${back}, from ${edge}`)
    // A key from the row that only the machine can carry out goes as one act:
    // the leader first, because the agent the tap looked at has the keyboard,
    // and every other key is that agent's — on the phone as at the machine.
    await page.click('.fv-handle')
    await page.click('.fv-key[aria-label="The leader, ctrl+]"]')
    await page.click('.fv-key[aria-label="The keys, F1"]')
    await page.click('.fv-handle')
    await page.waitForTimeout(300)
    const sent = asked.acts.slice(acted)
    say(
      'keys',
      sent.some((one) => one.kind === 'run'),
      sent.length === 0
        ? 'the leader and F1 from the key row sent nothing'
        : `the leader and F1 sent ${sent.map((one) => (one.kind === 'run' ? `run ${one.action}` : one.kind)).join(', ')}`,
    )
    // The keyboard rising: the window draws again in the room above it.
    const rowsBefore = (await read(page)).rows.length
    await page.evaluate('window.__duoKeyboard?.(Math.round(innerHeight * 0.4))')
    await page.waitForTimeout(300)
    const up = await read(page)
    say(
      'keyboard',
      up.rows.length < rowsBefore && up.grid.bottom <= up.room.bottom + 0.5,
      `${rowsBefore} rows, ${up.rows.length} with the keyboard up`,
    )
    await page.evaluate('window.__duoKeyboard?.(0)')
    if (shots !== null) {
      await page.waitForTimeout(200)
      await page.screenshot({ path: join(shots, `full-${size.name}.png`) })
      await page.click('.fv-handle')
      await page.waitForTimeout(150)
      await page.screenshot({ path: join(shots, `full-${size.name}-panel.png`) })
    }
  } finally {
    await context.close()
  }
}

/**
 * The full view in a laptop's browser: the window's own sidebar edge rather
 * than the fold (a desk is the Duo's shape and does not fold), what is under
 * the mouse lit as the machine's pointer lights it, keys reaching the window
 * without Type pressed, and the window made narrower than it is tall staying
 * the full view, because a desk resized is not a phone turned.
 */
async function desk(engine: Engine, origin: string, state: object, asked: Asked, found: Finding[]) {
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where: 'desk', verdict: pass ? 'pass' : 'fail', said: words })
  const context = await engine.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    storageState: state,
  })
  try {
    const page = (await context.newPage()) as FullPage & {
      mouse: { move: (x: number, y: number) => Promise<void> }
      keyboard: { press: (key: string) => Promise<void> }
      setViewportSize: (size: { width: number; height: number }) => Promise<void>
    }
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    const drawn = await drawnOn(page)
    const columns = Math.max(...drawn.rows.map((row) => row.length))
    const edge = edgeOf(drawn.rows)
    say(
      'no fold',
      edge > 0 && edge < Math.floor(columns / 2) - 4,
      `the sidebar's edge at column ${edge} of ${columns}`,
    )
    const g = drawn.grid
    const rowAt = drawn.rows.findIndex((row) => row.includes('refunds'))
    const colAt = drawn.rows[rowAt]?.indexOf('refunds') ?? -1
    // The row's grounds, which is what a hover lights: its text has a spinner that turns on its own.
    const paint = `[...(document.querySelectorAll('.fv-row')[${rowAt}]?.querySelectorAll('span') ?? [])].map((one) => one.style.backgroundColor).join()`
    const before = await page.evaluate(paint)
    await page.mouse.move(g.left + (colAt + 1.5) * g.cell, g.top + (rowAt + 0.5) * g.row)
    await page.waitForTimeout(200)
    const lit = (await page.evaluate(paint)) !== before
    // Over the pane's empty ground, where nothing lights.
    await page.mouse.move(g.left + (columns - 6) * g.cell, g.top + 10.5 * g.row)
    await page.waitForTimeout(200)
    const dark = (await page.evaluate(paint)) === before
    say(
      'hover',
      rowAt >= 0 && lit && dark,
      rowAt < 0
        ? 'no agent row drawn to hover'
        : `the agent's row ${lit ? 'lit' : 'did not light'} under the mouse and ${dark ? 'went back' : 'stayed lit'} when it left`,
    )
    const acted = asked.acts.length
    await page.keyboard.press('Control+BracketRight')
    await page.keyboard.press('F1')
    await page.waitForTimeout(300)
    const sent = asked.acts.slice(acted)
    say(
      'typed',
      sent.some((one) => one.kind === 'run'),
      `ctrl+] and F1 typed with nothing pressed first sent ${sent.length === 0 ? 'nothing' : sent.map((one) => one.kind).join(', ')}`,
    )
    await page.setViewportSize({ width: 700, height: 900 })
    await page.waitForTimeout(800)
    const after = await read(page)
    say(
      'resized',
      new URL(page.url()).pathname === '/draw/' &&
        after.rows.length > drawn.rows.length &&
        after.wide <= after.view.width,
      `made 700 × 900 it is at ${new URL(page.url()).pathname}, ${Math.max(...after.rows.map((row) => row.length))} × ${after.rows.length}`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'full-desk.png') })
  } catch (problem) {
    say('desk', false, said(problem))
  } finally {
    await context.close()
  }
}

/** The switch, and turning the phone: the Duo's small screen, both ways up. */
async function switched(engine: Engine, origin: string, state: object, found: Finding[]) {
  const upright = FULL_SIZES.find((one) => one.name === 'duo-outer-upright')
  const sideways = FULL_SIZES.find((one) => one.name === 'duo-outer-sideways')
  if (upright === undefined || sideways === undefined) return
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where: 'duo-outer', verdict: pass ? 'pass' : 'fail', said: words })
  const context = await phoneAt(engine, { ...upright, keyboard: 0 }, state)
  try {
    const page = (await context.newPage()) as FullPage
    await page.goto(`${origin}/`, { waitUntil: 'load' })
    await page.waitForSelector('main .page-overview', { timeout: 15_000 })
    await page.waitForSelector('.top .mode-switch:not([hidden])', { timeout: 10_000 })
    say(
      'upright',
      new URL(page.url()).pathname === '/',
      `upright opens ${new URL(page.url()).pathname}`,
    )
    await page.setViewportSize({ width: sideways.width, height: sideways.height })
    await page.waitForURL(`${origin}/draw/`, { timeout: 10_000 }).catch(() => {})
    say(
      'turned',
      new URL(page.url()).pathname === '/draw/',
      `turned sideways, it is at ${new URL(page.url()).pathname}`,
    )
    await drawnOn(page)
    await page.setViewportSize({ width: upright.width, height: upright.height })
    await page.waitForURL(`${origin}/`, { timeout: 10_000 }).catch(() => {})
    say(
      'turned back',
      new URL(page.url()).pathname === '/',
      `turned upright again, it is at ${new URL(page.url()).pathname}`,
    )
    // Sideways, the overview chosen: kept, and the page stays the overview.
    await page.setViewportSize({ width: sideways.width, height: sideways.height })
    await page.waitForURL(`${origin}/draw/`, { timeout: 10_000 }).catch(() => {})
    await drawnOn(page)
    await page.click('.fv-handle')
    await page.click('.fv-panel .mode:not([aria-current])')
    await page.waitForURL(`${origin}/`, { timeout: 10_000 }).catch(() => {})
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('main .page-overview', { timeout: 15_000 })
    await page.waitForTimeout(800)
    say(
      'kept',
      new URL(page.url()).pathname === '/',
      `the overview chosen sideways, a reload stays at ${new URL(page.url()).pathname}`,
    )
    await page.click('.top .mode:not([aria-current])')
    await page.waitForURL(`${origin}/draw/`, { timeout: 10_000 }).catch(() => {})
    say(
      'switch',
      new URL(page.url()).pathname === '/draw/',
      `the header's Full view goes to ${new URL(page.url()).pathname}`,
    )
  } catch (problem) {
    say('switch', false, said(problem))
  } finally {
    await context.close()
  }
}

/**
 * The methods `FarFace` gained after 28 Nov 2026 08:10, when the window whose
 * full view was a TypeError on 30 Nov started: taken off the face this page is
 * served, so the page meets the face that window had (`full-face.js`).
 */
const NEWER_THAN_28_NOV = [
  'hideSidebar',
  'sidebarDrawn',
  'grab',
  'drag',
  'letGo',
  'shapeAt',
  'hover',
  'targetAt',
]

/** The restart bar as drawn: what it says, where it ends, and its press. */
const BAR = `(() => {
  const bar = document.querySelector('.fv-bar')
  if (!bar || bar.hidden) return null
  const box = bar.getBoundingClientRect()
  const press = bar.querySelector('button')?.getBoundingClientRect()
  return { key: bar.dataset.bar, said: bar.textContent ?? '', bottom: box.bottom,
    right: box.right, press: press ? { width: press.width, height: press.height } : null,
    panel: document.querySelector('.fv-said')?.textContent ?? '',
    toast: document.querySelector('.fv-toast')?.getBoundingClientRect().top ?? 0 }
})()`

interface Bar {
  key: string
  said: string
  bottom: number
  right: number
  press: { width: number; height: number } | null
  /** What the panel says, where the whole of what an older face costs is. */
  panel: string
  /** Where the toast starts, which is under the bar. */
  toast: number
}

/**
 * A Tade older than its page: the full view over a face without what it was
 * given since (`NEWER_THAN_28_NOV`), and then a window whose stream says Tade
 * must restart (`restart`). Either way the window is drawn, under the restart
 * bar and never under a TypeError, and the bar's press is a thumb's.
 *
 * Last, because the restart it tells the streams stays told for every page
 * that opens after (`Streams.restartAll`).
 */
async function older(
  engine: Engine,
  origin: string,
  state: object,
  server: { streams: { restartAll: () => void } },
  found: Finding[],
) {
  const size = FULL_SIZES.find((one) => one.name === 'duo-outer-sideways')
  if (size === undefined) return
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where: size.name, verdict: pass ? 'pass' : 'fail', said: words })
  const barOf = async (page: FullPage): Promise<Bar | null> => {
    for (let tries = 0; tries < 50; tries++) {
      const bar = (await page.evaluate(BAR)) as Bar | null
      if (bar !== null) return bar
      await page.waitForTimeout(100)
    }
    return null
  }
  const older = await phoneAt(engine, { ...size, keyboard: 0 }, state)
  try {
    await older.route('**/far-face.ts', async (route) => {
      const answer = await route.fetch()
      const {
        'content-encoding': _packed,
        'content-length': _length,
        ...headers
      } = answer.headers()
      const off = `\nfor (const name of ${JSON.stringify(NEWER_THAN_28_NOV)}) delete FarFace.prototype[name]\n`
      await route.fulfill({ status: 200, headers, body: (await answer.text()) + off })
    })
    const page = (await older.newPage()) as FullPage
    const errors: string[] = []
    page.on('pageerror', (problem) => errors.push(said(problem)))
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    const drawn = await drawnOn(page)
    const bar = await barOf(page)
    say(
      'older face',
      errors.length === 0 && drawn.rows.length > 5,
      errors.length === 0
        ? `the window drawn in ${drawn.rows.length} rows over a 28 Nov face`
        : `threw: ${errors.join('; ')}`,
    )
    say(
      'older bar',
      bar?.said.includes('newer than the window') === true &&
        bar.panel.includes('the projects list cannot be put away') &&
        bar.bottom <= drawn.grid.top + 1 &&
        bar.toast >= bar.bottom,
      bar === null
        ? 'no restart bar over a face older than the page'
        : `“${bar.said}” ending at ${bar.bottom.toFixed(0)} px, the window from ${drawn.grid.top.toFixed(0)} px, the toast from ${bar.toast.toFixed(0)} px; the panel: “${bar.panel}”`,
    )
    // Tapping List, which calls the face's missing `hideSidebar`, throws nothing.
    await inPanel(page, '.fv-list')
    say(
      'older list',
      errors.length === 0,
      errors.length === 0 ? 'List pressed, nothing thrown' : `threw: ${errors.join('; ')}`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'full-older.png') })
  } catch (problem) {
    say('older face', false, said(problem))
  } finally {
    await older.close()
  }
  const told = await phoneAt(engine, { ...size, keyboard: 0 }, state)
  try {
    const page = (await told.newPage()) as FullPage
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    const before = await drawnOn(page)
    const unasked = (await page.evaluate(BAR)) as Bar | null
    server.streams.restartAll()
    const bar = await barOf(page)
    await page.waitForTimeout(300)
    const after = await read(page)
    say(
      'restart told',
      unasked === null && bar?.key === 'restart' && after.rows.length > 5,
      bar === null
        ? 'the stream said restart and no bar came'
        : `“${bar.said}” over ${after.rows.length} rows (${before.rows.length} before)`,
    )
    const press = bar?.press ?? null
    say(
      'restart press',
      press !== null && press.width >= 43.5 && press.height >= 43.5,
      press === null
        ? 'the bar has no press'
        : `${press.width.toFixed(0)} × ${press.height.toFixed(0)} px`,
    )
    say(
      'restart room',
      bar !== null && bar.bottom <= after.grid.top + 1 && bar.right <= after.view.width,
      bar === null
        ? 'no bar'
        : `bar ends at ${bar.bottom.toFixed(0)} px, the window starts at ${after.grid.top.toFixed(0)} px`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'full-restart.png') })
  } catch (problem) {
    say('restart told', false, said(problem))
  } finally {
    await told.close()
  }
}

/**
 * Every stream this page opens, kept where a check can reach it, and a
 * `notice` never heard — which is how a Tade that crashed, or was killed at
 * the machine, goes: its streams end with nothing said.
 */
const STREAMS_HELD = `(() => {
  const Real = globalThis.EventSource
  globalThis.__streams = []
  globalThis.EventSource = class extends Real {
    constructor(...args) { super(...args); globalThis.__streams.push(this) }
    addEventListener(name, ...rest) { if (name !== 'notice') super.addEventListener(name, ...rest) }
  }
  const loads = Number(sessionStorage.getItem('loads') ?? '0') + 1
  sessionStorage.setItem('loads', String(loads))
})()`

/**
 * Which start of Tade the page is drawn from (`epochAgain`): a connection that
 * blinks loses nothing, the page's own files changing draws it again, and a
 * Tade that went with nothing said and came back draws it again — once — from
 * the new one. `restart` ends the listener and starts another on its port.
 */
async function epochs(
  engine: Engine,
  origin: string,
  state: object,
  restart: () => Promise<{ streams: { reloadAll: () => void } }>,
  found: Finding[],
) {
  const size = FULL_SIZES.find((one) => one.name === 'duo-outer-sideways')
  if (size === undefined) return
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where: size.name, verdict: pass ? 'pass' : 'fail', said: words })
  const context = await phoneAt(engine, { ...size, keyboard: 0 }, state)
  await context.addInitScript({ content: STREAMS_HELD })
  /** Whether the page is the one marked, and how many times it has loaded. */
  const standing = async (page: FullPage) =>
    (await page.evaluate(
      `({ kept: globalThis.__kept === true, loads: Number(sessionStorage.getItem('loads')), streams: globalThis.__streams.length })`,
    )) as { kept: boolean; loads: number; streams: number }
  const settled = async (page: FullPage, streams: number) => {
    for (let tries = 0; tries < 100; tries++) {
      const now = await standing(page)
      if (now.streams >= streams) return now
      await page.waitForTimeout(100)
    }
    return standing(page)
  }
  try {
    const page = (await context.newPage()) as FullPage
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    await drawnOn(page)
    await page.evaluate('globalThis.__kept = true')

    // A blink: the stream drops with nothing said, and the page asks again.
    await page.evaluate(
      `(() => { const one = globalThis.__streams.at(-1); one.close(); one.dispatchEvent(new Event('error')) })()`,
    )
    const blinked = await settled(page, 2)
    await page.waitForTimeout(500)
    const after = await standing(page)
    say(
      'blink',
      blinked.streams >= 2 && after.kept && after.loads === 1,
      `${after.streams} streams, ${after.loads} load${after.loads === 1 ? '' : 's'}, the page ${after.kept ? 'kept' : 'lost'}`,
    )

    // Tade went with nothing said — killed, or crashed — and another started.
    const live = await restart()
    const gone = await (async () => {
      for (let tries = 0; tries < 100; tries++) {
        const now = await standing(page).catch(() => null)
        if (now !== null && !now.kept && now.loads >= 2) return now
        await page.waitForTimeout(100)
      }
      return standing(page)
    })()
    await drawnOn(page)
    await page.waitForTimeout(2_500)
    const once = await standing(page)
    say(
      'gone and back',
      !gone.kept && once.loads === 2,
      `after a Tade that went with nothing said: ${once.loads} loads, the page ${gone.kept ? 'kept its old drawing' : 'drawn again'}`,
    )
    // The page's own files changed (`reloading.ts`): drawn again from them.
    await page.evaluate('globalThis.__kept = true')
    live.streams.reloadAll()
    for (let tries = 0; tries < 100; tries++) {
      const now = await standing(page).catch(() => null)
      if (now !== null && !now.kept) break
      await page.waitForTimeout(100)
    }
    await drawnOn(page)
    const reloaded = await standing(page)
    say(
      'reload',
      !reloaded.kept && reloaded.loads === 3,
      `the page's files changed: ${reloaded.loads} loads, the page ${reloaded.kept ? 'kept' : 'drawn again'}`,
    )
  } catch (problem) {
    say('epoch', false, said(problem))
  } finally {
    await context.close()
  }
}

/**
 * The first load as a Tade from before the epoch drew it: no `tade-epoch` in
 * its document (stripped from the first `/draw/` answer) and none on its
 * first stream. That is a window started before 30 Nov 2026, as Amir's was,
 * and restarting it onto this code must draw the page again, once.
 */
const FROM_BEFORE = `(() => {
  const Real = globalThis.EventSource
  const loads = Number(sessionStorage.getItem('loads') ?? '0') + 1
  sessionStorage.setItem('loads', String(loads))
  let made = 0
  globalThis.EventSource = class extends Real {
    constructor(...args) { super(...args); made += 1; this.first = loads === 1 && made === 1 }
    addEventListener(name, ...rest) {
      if (name === 'epoch' && this.first) return
      super.addEventListener(name, ...rest)
    }
  }
})()`

async function fromBefore(
  engine: Engine,
  origin: string,
  state: object,
  restart: () => Promise<unknown>,
  found: Finding[],
) {
  const size = FULL_SIZES.find((one) => one.name === 'duo-outer-sideways')
  if (size === undefined) return
  const say = (check: string, pass: boolean, words: string) =>
    found.push({ check, where: size.name, verdict: pass ? 'pass' : 'fail', said: words })
  const context = await phoneAt(engine, { ...size, keyboard: 0 }, state)
  await context.addInitScript({ content: FROM_BEFORE })
  let documents = 0
  await context.route('**/draw/', async (route) => {
    const answer = await route.fetch()
    documents += 1
    const { 'content-encoding': _packed, 'content-length': _length, ...headers } = answer.headers()
    const body = await answer.text()
    await route.fulfill({
      status: 200,
      headers,
      body: documents === 1 ? body.replace(/<meta name="tade-epoch"[^>]*>\n?/, '') : body,
    })
  })
  const loads = async (page: FullPage) =>
    Number(await page.evaluate(`sessionStorage.getItem('loads')`).catch(() => 0))
  try {
    const page = (await context.newPage()) as FullPage
    await page.goto(`${origin}/draw/`, { waitUntil: 'load' })
    await drawnOn(page)
    await page.waitForTimeout(500)
    const before = await loads(page)
    await restart()
    for (let tries = 0; tries < 100 && (await loads(page)) < 2; tries++) {
      await page.waitForTimeout(100)
    }
    await drawnOn(page)
    await page.waitForTimeout(2_500)
    const after = await loads(page)
    say(
      'from before',
      before === 1 && after === 2,
      `drawn by a Tade with no epoch and restarted onto one: ${before} load${before === 1 ? '' : 's'} before, ${after} after`,
    )
  } catch (problem) {
    say('from before', false, said(problem))
  } finally {
    await context.close()
  }
}

export async function full(playwright: Playwright | null, why = ''): Promise<Finding[]> {
  if (playwright === null) return [{ check: 'full', where: '—', verdict: 'unrun', said: why }]
  let engine: Engine
  try {
    engine = await playwright.webkit.launch({ headless: true })
  } catch (problem) {
    return [
      {
        check: 'full',
        where: '—',
        verdict: 'unrun',
        said: `WebKit could not start: ${said(problem)}`,
      },
    ]
  }
  const found: Finding[] = []
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-full-'))
  const asked: Asked = { looks: [], acts: [] }
  try {
    const served = await serve(home, asked)
    const { origin, tickets } = served
    let server = served.server
    try {
      const first = FULL_SIZES[0]
      if (first === undefined) return found
      const pairing = await phoneAt(engine, { ...first, keyboard: 0 })
      await pairIn(
        await pairing.newPage(),
        origin,
        tickets.mint(`${origin}/pair`, Date.now()).value,
      )
      const state = await pairing.storageState()
      await pairing.close()
      for (const size of FULL_SIZES) {
        try {
          await lookAt(engine, origin, size, state, asked, found)
        } catch (problem) {
          found.push({ check: 'full', where: size.name, verdict: 'fail', said: said(problem) })
        }
      }
      await switched(engine, origin, state, found)
      await desk(engine, origin, state, asked, found)
      await older(engine, origin, state, server, found)
      // Last: it ends the listener and starts another on the same port.
      const port = Number(new URL(origin).port)
      const restart = async () => {
        await server.close()
        server = (await serve(home, asked, port)).server
        return server
      }
      await epochs(engine, origin, state, restart, found)
      await fromBefore(engine, origin, state, restart, found)
    } finally {
      await server.close()
    }
  } finally {
    try {
      await engine.close()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
  return found
}

async function main(): Promise<void> {
  let playwright: Playwright | null = null
  let why = ''
  try {
    playwright = (await import(PLAYWRIGHT)) as Playwright
  } catch {
    why = 'playwright is not installed on this machine'
  }
  const found = await full(playwright, why)
  process.stdout.write(sayReport(found))
  process.exitCode = exitFor(worstOf(found))
}

if (process.argv[1] === import.meta.filename) await main()
