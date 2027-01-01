import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { HERE, type Place } from '../src/places.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { PLAIN } from '../test/desk-plain-world.ts'
import { deskLines, deskTalk, manyLines } from '../test/desk-talk-world.ts'
import { PROJECT, TASK, treesInput, treesWorld } from '../test/desk-trees-world.ts'
import { NOW } from '../test/fixtures.ts'
import { usagePlans } from '../test/usage-world.ts'
import { until } from './browser-until.ts'
import {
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

// The orchestrator's panel along the bottom, at the right and at the left, in a
// real browser: each beside every kind of screen, moved by dragging and by the
// menu, sized, and given up where the window has no room for it at a side.
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-dock.ts --shots DIR`.

const DESK = SIZES[6] as Size
const LOW = { ...DESK, name: 'least', width: 1101, height: 700 } as unknown as Size
const PATHS = [
  { name: 'inbox', path: '/' },
  { name: 'inbox-quiet', path: '/?p=atlas-docs' },
  { name: 'agent', path: '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter' },
  { name: 'agents', path: '/?v=agents&j=parcel-api' },
  { name: 'settings', path: '/?v=settings' },
  { name: 'changes', path: `/?v=changes&j=${PROJECT}&w=${TASK}` },
  { name: 'usage', path: '/?v=usage' },
  { name: 'project', path: '/?v=project&j=parcel-api' },
  { name: 'talk', path: '/?v=tade' },
] as const

let lines = deskLines()
/** Whether there is a second machine on the rail. */
let two = false

const place = (id: string, name: string, kind: Place['kind']): Place => ({
  id,
  name,
  kind,
  state: 'live',
  asOf: kind === 'this' ? null : NOW - 12_000,
  said: null,
  inbox: kind === 'this' ? null : 0,
  rev: kind === 'this' ? null : 14,
  verbs: [],
  projects: [],
})
const PLACES = [place(HERE, 'laptop', 'this'), place('tade', 'tade', 'server')]
const MODELS = {
  rows: [
    { model: 'a-large-model', tokens: 4_000_000 },
    { model: 'a-small-model-with-a-long-name-2026', tokens: 1_200_000 },
  ],
  others: { models: 2, tokens: 90_000 },
}

const trees = treesWorld()

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    asking: {
      unlocked: () => true,
      ask: () => Promise.resolve({ did: true, rev: '1', said: 'asked' }),
      stop: () => Promise.resolve({ did: true, rev: '1', said: 'Stopped.' }),
      keep: () => Promise.resolve('a1b2c3d4e5f6a1b2c3d4e5f6'),
    },
    readingFor: (reach: Reach) =>
      projector(
        treesInput(true, {
          reach,
          talk: deskTalk({ lines }),
          plans: usagePlans(),
          models: MODELS,
          ...(two ? { places: PLACES } : {}),
        }),
        NOW,
      ),
    plain: { read: async (page, wanted) => PLAIN[page](wanted) },
    trees: { read: (kind, wanted) => trees.read(kind, wanted) },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  return {
    server,
    origin: `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`,
    tickets,
  }
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
const box = async (page: Page, selector: string) =>
  (await page.evaluate(`(() => {
    const one = document.querySelector(${JSON.stringify(selector)})
    if (!one?.checkVisibility()) return null
    const { left, top, right, bottom } = one.getBoundingClientRect()
    return { left, top, right, bottom }
  })()`)) as Box | null
const at = (page: Page) =>
  page.evaluate(
    `document.body.classList.contains('tade-left') ? 'left' : document.body.classList.contains('tade-side') ? 'right' : 'bottom'`,
  )
const kept = async (page: Page) =>
  JSON.parse(String(await page.evaluate(`localStorage.getItem('tade.next.sizes') ?? '{}'`)))
const shot = async (page: Page, name: string) => {
  if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
}
const settled = (page: Page) => page.waitForTimeout(250)

async function opened(
  made: Engine,
  origin: string,
  state: object,
  path: string,
  sizes: object = {},
  size = DESK,
  dark = true,
) {
  const context = await contextOf(made, size, dark, state)
  await context.addInitScript({
    content: `if (localStorage.getItem('tade.next.sizes') === null) localStorage.setItem('tade.next.sizes', '${JSON.stringify(sizes)}')`,
  })
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  await toTalk(page, origin, path)
  await page.waitForSelector('.tade .ti', { state: 'attached', timeout: 8_000 })
  // Tade's own page is the panel whole: there is nowhere to move it, and nothing to move it by.
  if (path !== '/?v=tade') await until(page, `document.querySelector('.dock-press') !== null`)
  await page.waitForTimeout(400)
  return { context, page, noise }
}

/** Every place beside every kind of screen: nothing cut, nothing over anything else. */
async function looked(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [DESK, LOW]) {
    two = size === DESK
    for (const dock of ['bottom', 'right', 'left'])
      for (const dark of size === DESK ? [true, false] : [true])
        for (const { name, path } of PATHS) {
          const where = `${name} ${dock} @ ${size.name} ${dark ? 'dark' : 'light'}`
          const { context, page, noise } = await opened(
            made,
            origin,
            state,
            path,
            { dock },
            size,
            dark,
          )
          note('stands', where, (await at(page)) === (name === 'talk' ? 'bottom' : dock), dock)
          const over = await page.evaluate(`(() => {
            const seen = [...document.querySelectorAll('body > :is(.rail, .top, .side, .list, .pane, .tade, .screen-pane, .footbar)')]
              .filter((one) => one.checkVisibility()).map((one) => [one.className, one.getBoundingClientRect()])
              .filter(([, r]) => r.width > 0 && r.height > 0)
            return seen.flatMap(([a, r], n) => seen.slice(n + 1)
              .filter(([, s]) => r.left < s.right - 1 && s.left < r.right - 1 && r.top < s.bottom - 1 && s.top < r.bottom - 1)
              .map(([b]) => a + ' over ' + b)).join('; ')
          })()`)
          note('apart', where, over === '', String(over) || 'no region is over another')
          await measured(page, size, where)
          await uncut(page, where)
          note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
          await shot(page, `${name}-${dock}-${size.name}-${dark ? 'dark' : 'light'}`)
          await context.close()
        }
  }
}

const LINE = `(() => { const box = document.querySelector('.talk-scroll').getBoundingClientRect(); const one = [...document.querySelectorAll('.tade .ti')].find((x) => x.getBoundingClientRect().bottom > box.top + 1); return one?.textContent.slice(0, 40) ?? 'none' })()`
const DRAFT = `document.querySelector('.talk-dock textarea').value`

/** Dragged by its head from place to place, and by its edges, then the page opened again. */
async function dragged(made: Engine, origin: string, state: object): Promise<void> {
  lines = manyLines(200)
  // Sizes kept before there was a place to keep.
  const { context, page, noise } = await opened(
    made,
    origin,
    state,
    '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter',
    { orch: 300, side: 300 },
  )
  const is = async (check: string, body: string | Promise<unknown>, want: unknown) => {
    const got = typeof body === 'string' ? await page.evaluate(body) : await body
    note(
      check,
      'dragged',
      JSON.stringify(got) === JSON.stringify(want),
      `${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`,
    )
  }
  const tall = async () => {
    const one = await box(page, '.tade')
    return one === null ? null : Math.round(one.bottom - one.top)
  }
  const across = async (selector: string) => {
    const one = await box(page, selector)
    return one === null ? null : Math.round(one.right - one.left)
  }
  await is('a height kept before', tall(), 300)
  await page.fill('.talk-dock textarea', 'half a thought')
  const middle = async () => {
    const one = (await box(page, '.talk-scroll')) as Box
    await page.mouse.move(one.left + 100, one.top + 40)
  }
  await middle()
  await page.mouse.wheel(0, -2_500)
  await page.waitForTimeout(500)
  const reading = await page.evaluate(LINE)

  const grab = async () => {
    // Its head is one line of tabs, the newest line said and presses: taken by the room between.
    const one = (await box(page, '.tade > .mh .talk-newest')) as Box
    await page.mouse.move((one.left + one.right) / 2, (one.top + one.bottom) / 2)
    await page.mouse.down()
  }
  await grab()
  await page.mouse.move(1_300, 400, { steps: 8 })
  const ghost = await box(page, '.dock-ghost')
  await shot(page, 'dragging-to-the-right')
  await page.keyboard.press('Escape')
  await is('escape puts the mark away', `document.querySelector('.dock-ghost') === null`, true)
  await page.mouse.up()
  await settled(page)
  await is('escape moves nothing', at(page), 'bottom')
  await is('and leaves the page where it is', Promise.resolve(page.url().includes('t=')), true)

  await grab()
  await page.mouse.move(1_300, 400, { steps: 8 })
  await page.mouse.up()
  await settled(page)
  await is('dropped at the right', at(page), 'right')
  await is('where it was shown', box(page, '.tade'), ghost)
  await is('the draft', DRAFT, 'half a thought')
  await is('the line being read', LINE, reading)

  const edge = async (selector: string, by: number) => {
    const one = (await box(page, selector)) as Box
    await page.mouse.move((one.left + one.right) / 2, 400)
    await page.mouse.down()
    await page.mouse.move((one.left + one.right) / 2 + by, 400, { steps: 5 })
    await page.mouse.up()
    await settled(page)
  }
  await edge('.grip-orchw', -100)
  await is('wider by its edge', across('.tade'), 500)
  await is('the line being read, wider', LINE, reading)
  await edge('.grip-side', 40)
  await is('the agents beside it', across('.side'), 340)

  await grab()
  await page.mouse.move(100, 400, { steps: 8 })
  await shot(page, 'dragging-to-the-left')
  await page.mouse.up()
  await settled(page)
  await is('dropped at the left', at(page), 'left')
  await is('its one width', across('.tade'), 500)
  await edge('.grip-orchw', -60)
  await is('narrower by its edge', across('.tade'), 440)
  await is('what is kept', kept(page), {
    side: 340,
    orch: 300,
    dock: 'left',
    orchw: 440,
  })

  await page.goto(`${origin}/`)
  await page.waitForSelector('.tade .ti', { state: 'attached' })
  await until(page, `document.querySelector('.dock-press') !== null`)
  // The press is there a paint before the panel moves: that paint is waited for, not a time.
  await page.evaluate(
    `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`,
  )
  await is('there when it is opened again', at(page), 'left')
  await is('as wide', across('.tade'), 440)
  await is('the draft, opened again', DRAFT, 'half a thought')

  // No room, then room again.
  for (const [width, height] of [
    [1_000, 800],
    [390, 844],
    [1_300, 480],
  ] as const) {
    await page.setViewportSize({ width, height })
    await settled(page)
    await is(`at ${width} by ${height}`, at(page), 'bottom')
    await is(
      `no press at ${width}`,
      `document.querySelector('.dock-press').checkVisibility()`,
      false,
    )
  }
  await page.setViewportSize({ width: 1_440, height: 900 })
  await settled(page)
  await is('back with the room', at(page), 'left')

  await grab()
  await page.mouse.move(720, 700, { steps: 8 })
  await page.mouse.up()
  await settled(page)
  await is('dropped along the bottom', at(page), 'bottom')
  await is('as tall as it was', tall(), 300)
  await grab()
  await page.mouse.move(1_420, 700, { steps: 8 })
  await page.mouse.up()
  await settled(page)
  await is('along the strip to its end', at(page), 'right')
  note('quiet', 'dragged', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** The menu by keys alone. */
async function keyed(made: Engine, origin: string, state: object): Promise<void> {
  const { context, page, noise } = await opened(made, origin, state, '/', { orch: 260 })
  const press = `document.querySelector('.dock-press')`
  const menu = async (...keys: string[]) => {
    await page.evaluate(`${press}.focus()`)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.agent-actions[open] .action-row')
    for (const key of keys) await page.keyboard.press(key)
  }
  await menu()
  await shot(page, 'menu')
  await uncut(page, 'the menu')
  const rows = await page.evaluate(
    `[...document.querySelectorAll('.action-row')].map((one) => one.textContent + '|' + one.getAttribute('aria-checked')).join()`,
  )
  note(
    'the choices',
    'menu',
    rows ===
      'Along the bottomnow|true,On the right|false,On the left|false,Reset position and size|null',
    String(rows),
  )
  await page.keyboard.press('Escape')
  await menu('ArrowDown', 'Enter')
  await settled(page)
  note('to the right', 'menu', (await at(page)) === 'right', String(await at(page)))
  const on = await page.evaluate(`document.activeElement === ${press}`)
  note('the keys stay on it', 'menu', on === true, String(on))
  const told = await page.evaluate(
    `document.querySelector('body > .sr-only[aria-live]').textContent`,
  )
  note('and it is said', 'menu', told === 'The orchestrator is on the right.', String(told))
  await page.evaluate(`document.querySelector('.grip-orchw').focus()`)
  await page.keyboard.press('ArrowLeft')
  const wide = await page.evaluate(
    `document.querySelector('.grip-orchw').getAttribute('aria-valuenow')`,
  )
  note('left is wider at the right', 'menu', wide === '416', String(wide))
  await shot(page, 'menu-right')
  await menu('End', 'Enter')
  await settled(page)
  const after = JSON.stringify(await kept(page))
  note(
    'the way back',
    'menu',
    (await at(page)) === 'bottom' && after === '{"dock":"bottom"}',
    after,
  )
  note('quiet', 'menu', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  if (shots !== null) await mkdir(shots, { recursive: true })
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-dock-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (!process.argv.includes('--used')) await looked(made, origin, state)
    await keyed(made, origin, state)
    await dragged(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('dock', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
