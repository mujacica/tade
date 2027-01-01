import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { HERE, type Place } from '../src/places.ts'
import { projectionKey, type Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { TalkListed } from '../src/talks.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, sayReport, said as words, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  DUO_OPEN,
  type Engine,
  engine,
  findings,
  note,
  type Page,
  paired,
  SCRATCH,
  SIZES,
  type Size,
  shots,
  uncut,
} from './desk-harness.ts'

// Each machine and what belongs to it, as one thing: the desk's rail and the
// drawer, over every case the design is for. A machine's orchestrators are
// listed only where it has more than one; being chosen is drawn on the whole
// machine; and another machine's only orchestrator is one press from there.
//
// Run by hand: `node scripts/browser-machines.ts --shots DIR [--before]
// [--case=pair,several] [--size=desk,phone]`. `--before` looks at a page from
// before the rule and measures nothing; `--css=FILE` lays a sheet over the page,
// to compare one drawing with another.

const arg = (name: string) =>
  process.argv.find((one) => one.startsWith(`--${name}=`))?.slice(name.length + 3)
const before = process.argv.includes('--before')
const only = (name: string, one: string) => arg(name)?.split(',').includes(one) ?? true
const over = arg('css')

const LOOKS: { name: string; size: Size; fold?: true }[] = [
  { name: 'desk', size: SIZES[6] },
  { name: 'phone', size: SIZES[0] },
  { name: 'duo-closed', size: SIZES[1] },
  { name: 'duo-open', size: DUO_OPEN, fold: true },
]

const agents = (mark: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    task: `shop/${mark}-${i}`,
    title: null,
    mark,
    reason: '',
    movedAt: null,
    rev: `${i}`,
    queued: false,
    parked: false,
    can: [],
    cannot: [],
  }))
const place = (id: string, name: string, more: object = {}): Place =>
  ({
    id,
    name,
    kind: 'server',
    state: 'live',
    asOf: NOW - 12_000,
    said: null,
    inbox: 0,
    rev: 14,
    verbs: [],
    projects: [],
    ...more,
  }) as Place
const shop = (...list: object[]) => [
  { name: 'shop', title: 'Shop', rev: 'p', can: [], cannot: [], agents: list },
]
const laptop = (name = 'laptop') =>
  place(HERE, name, { kind: 'this', asOf: null, inbox: null, rev: null })
const talks = (...names: string[]): TalkListed[] =>
  ['Tade', ...names].map((name, at) => ({
    id: at === 0 ? null : name.toLowerCase().split(' ')[0]!,
    name,
    busy: false,
    last: 10,
    fresh: at === 2,
    projects: at === 1 ? ['parcel-api', 'harbor-web'] : at === 2 ? ['tally-billing'] : [],
  }))

interface Case {
  places: Place[]
  talks?: TalkListed[]
  /** The orchestrator opened by its name before the look. */
  open?: string
  path?: string
  quiet?: true
}
const CASES: Record<string, Case> = {
  // One machine, one orchestrator.
  one: { places: [laptop()] },
  // Amir's picture: a server called `tade` beside the laptop, one orchestrator each.
  pair: { places: [laptop(), place('tade', 'tade')] },
  // The same with the server chosen.
  server: { places: [laptop(), place('tade', 'tade')], path: '/?m=tade&v=agents' },
  several: {
    places: [laptop(), place('tade', 'tade')],
    talks: talks('Northwind', 'Bluefin'),
    open: 'Northwind',
  },
  away: {
    places: [
      laptop(),
      place('tade', 'tade', {
        state: 'stale',
        asOf: NOW - 12 * 60_000,
        projects: shop(...agents('working', 3)),
      }),
      place('attic', 'attic', { state: 'down', asOf: null, said: 'not answering', inbox: null }),
    ],
  },
  long: {
    places: [
      laptop('amirs-macbook-pro-16-inch'),
      place('box', 'build-box-in-the-cellar-behind-the-old-printer', {
        projects: shop(...agents('working', 147)),
      }),
    ],
    talks: talks('Northwind Trading and Logistics International', 'Bluefin'),
    open: 'Northwind Trading and Logistics International',
  },
  waiting: {
    places: [
      laptop(),
      place('tade', 'tade', {
        inbox: 4,
        projects: shop(...agents('needs-you', 4), ...agents('working', 2)),
      }),
    ],
    talks: talks('Northwind', 'Bluefin'),
  },
  idle: { places: [laptop(), place('tade', 'tade')], quiet: true },
}

let now: Case = CASES.pair!

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    asking: {
      unlocked: () => true,
      ask: () => Promise.resolve({ did: true, rev: 'b0', said: 'asked' }),
      stop: () => Promise.resolve({ did: true, rev: 'b0', said: 'Stopped.' }),
      keep: () => Promise.resolve('a1b2c3d4e5f6a1b2c3d4e5f6'),
    },
    talks: () => now.talks ?? [],
    readingFor: (reach: Reach) => {
      const key = `${Object.values(CASES).indexOf(now)}:${projectionKey(reach)}`
      const one =
        held.get(key) ??
        projector(
          deskInput({
            reach,
            places: now.places,
            ...(now.talks === undefined ? {} : { talks: now.talks }),
            ...(now.quiet ? { tasks: [], queue: [], checks: [], intake: [] } : {}),
          }),
          NOW,
        )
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

/** Every machine drawn: what is listed under it, what is lit, and whether it is one box. */
const SEEN = (root: string) => `[...document.querySelectorAll('${root} .machine')].map((one) => {
  const box = one.getBoundingClientRect()
  const inside = [...one.querySelectorAll('a')].filter((a) => a.checkVisibility()).map((a) => a.getBoundingClientRect())
  return {
    name: one.querySelector('[data-place]').dataset.place,
    tades: [...one.querySelectorAll('.rail-tade')].map((a) => a.closest('a').textContent.trim()),
    lit: [...one.querySelectorAll('.rail-tade')].map((a) => a.closest('a')).filter((a) => a.classList.contains('on')).map((a) => a.textContent.trim()),
    on: one.classList.contains('on'),
    edge: getComputedStyle(one).borderTopColor,
    ring: getComputedStyle(one.querySelector('.rail-tile')).boxShadow,
    held: inside.every((r) => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1),
    small: inside.filter((r) => r.height < 44 || r.width < 44).length,
    talk: one.querySelector('.machine-talk')?.hidden === false,
  }
})`
interface Seen {
  name: string
  tades: string[]
  lit: string[]
  on: boolean
  edge: string
  ring: string
  held: boolean
  small: number
  talk: boolean
}

/** What the page drew, held to the rule and to one box a machine. */
function measured(where: string, it: Case, seen: Seen[], touch: boolean): void {
  const want = it.talks?.length ?? 1
  for (const one of seen) {
    const list = one.name === HERE && want > 1 ? want : 0
    note(
      'listed',
      `${where} ${one.name}`,
      one.tades.length === list,
      one.tades.join(', ') || 'none',
    )
    note('one box', `${where} ${one.name}`, one.held && one.ring === 'none', JSON.stringify(one))
    if (touch) note('targets', `${where} ${one.name}`, one.small === 0, `${one.small} under 44`)
  }
  const on = seen.filter((one) => one.on)
  note('chosen', where, on.length === 1, on.map((one) => one.name).join(', '))
  if (it.open !== undefined) {
    const lit = seen.flatMap((one) => one.lit)
    note('open', where, lit.join() === it.open, lit.join())
  }
}

/** Another machine's only orchestrator from the open drawer: one press, and it has the page. */
async function reached(page: Page, where: string): Promise<void> {
  await page.click('.phone-drawer .machine:has([data-place="tade"]) > .machine-talk')
  await until(page, `(${AT}).view === 'tade' && (${AT}).machine === 'tade' && (${AT}).talk`)
  note('one press', where, true, 'the server’s conversation')
}

/** Where the page is, what of the panel is drawn, and where the cursor is. */
const AT = `(() => {
  const query = new URLSearchParams(location.search)
  const seen = (one) => document.querySelector(one)?.checkVisibility() === true
  const classes = document.body.classList
  return {
    path: location.pathname + location.search,
    view: query.get('v') ?? 'you',
    machine: query.get('m') ?? 'here',
    agents: seen('body > .side'),
    talk: seen('.tade .talk-scroll'),
    panel: classes.contains('on-talk') ? 'full' : classes.contains('tade-folded') ? 'folded' : classes.contains('tade-side') ? 'side' : 'docked',
    cursor: document.activeElement?.closest?.('.tade textarea, .tade .composer') != null,
    tab: [...document.querySelectorAll('.tade .talk-tab-h.on')].map((one) => one.textContent.trim()).join(),
    lit: [...document.querySelectorAll('.rail .rail-tade.on')].map((one) => one.closest('a').textContent.trim()).join(),
  }
})()`
interface At {
  path: string
  view: string
  machine: string
  agents: boolean
  talk: boolean
  panel: string
  cursor: boolean
  tab: string
  lit: string
}

/** Where the page keeps how its panel stands (`sizes.js`). */
const SIZES_KEY = 'tade.next.sizes'

/** Every page a press in this area is made from, and how the panel stands then. */
const FROM = [
  { name: 'agents', path: '/?v=agents' },
  { name: 'inbox', path: '/' },
  { name: 'threads', path: '/?v=threads' },
  { name: 'settings', path: '/?v=settings' },
  { name: 'agent', path: null },
]
const STANDS = ['docked', 'side', 'folded', 'full']

/** What a press on a machine and on an orchestrator does, from every page and however the panel is. */
async function pressed(made: Engine, origin: string, state: object): Promise<void> {
  if (!only('case', 'presses')) return
  now = CASES.several!
  const at = (page: Page) => page.evaluate(AT) as Promise<At>
  const ready = async (page: Page, path: string) => {
    await page.goto(origin + path)
    await page.waitForSelector('.top', { state: 'attached' })
    await page.waitForTimeout(600)
  }
  for (const { name: size } of LOOKS.filter((one) => only('size', one.name))) {
    const look = LOOKS.find((one) => one.name === size)!
    const desk = size === 'desk'
    const context = await contextOf(made, look.size, true, state)
    const page = await context.newPage()
    const picture = async (name: string) => {
      if (shots !== null) await page.screenshot({ path: join(shots, `press-${name}-${size}.png`) })
    }
    await ready(page, '/?v=agents')
    const agent = (await page.evaluate(
      `[...document.querySelectorAll('.side a[href], .list a[href]')].map((one) => new URL(one.href)).find((one) => one.searchParams.get('t'))?.search`,
    )) as string | undefined
    if (!desk) {
      for (const from of FROM)
        for (const id of [HERE, 'tade']) {
          const where = `${size} from ${from.name}, ${id}`
          try {
            await ready(page, '/?v=agents')
            await page.evaluate(
              `history.pushState({ opened: true, from: '/?v=agents' }, '', ${JSON.stringify(from.path ?? `/${agent}`)}); dispatchEvent(new PopStateEvent('popstate'))`,
            )
            await page.waitForTimeout(500)
            if (from.path === null) await until(page, `document.body.classList.contains('pushed')`)
            await page.waitForTimeout(300)
            // What has the whole page on a phone has no mark to open the drawer by: back out of it.
            for (let step = 0; step < 3; step++)
              if (
                (await page.evaluate(`(() => {
                  const seen = (one) => one.checkVisibility()
                  if ([...document.querySelectorAll('.phone-brand')].some(seen)) return false
                  history.back()
                  return true
                })()`)) === true
              )
                await page.waitForTimeout(600)
            await page.click('.phone-brand:visible')
            await page.click(`.phone-drawer .drawer-machine[data-place="${id}"]`)
            await page.waitForTimeout(500)
            const got = await at(page)
            note(
              'a machine opens its agents',
              where,
              got.view === 'agents' && got.machine === id && got.agents,
              got.path,
            )
            if (from.name === 'settings') await picture(`machine-${id}`)
          } catch (problem) {
            await picture(`failed-${from.name}-${id}`)
            note(
              'a machine opens its agents',
              where,
              false,
              `${words(problem)} ${JSON.stringify(await at(page))}`,
            )
          }
        }
      // An orchestrator there is Tade's own tab, on the one pressed: there is no panel to open it in.
      for (const [name, press] of [
        [HERE, '.phone-drawer .drawer-tade:has-text("Bluefin")'],
        ['tade', '.phone-drawer .machine:has([data-place="tade"]) > .machine-talk'],
      ] as const) {
        const where = `${size}, ${name}`
        try {
          await ready(page, '/?v=agents')
          await page.click('.phone-brand:visible')
          await page.click(press)
          await page.waitForTimeout(500)
          const got = await at(page)
          note(
            'an orchestrator is Tade’s own tab',
            where,
            got.view === 'tade' && got.machine === name,
            JSON.stringify(got),
          )
          await picture(`orchestrator-${name}`)
        } catch (problem) {
          note('an orchestrator is Tade’s own tab', where, false, words(problem))
        }
      }
      await context.close()
      continue
    }
    /** The page at `from` with the panel standing as `stand`. */
    const stood = async (from: (typeof FROM)[number], stand: string) => {
      await page.evaluate(`(() => {
        for (const key of Object.keys(localStorage)) if (key.startsWith('tade.next.')) localStorage.removeItem(key)
      })()`)
      await ready(page, from.path ?? `/${agent}`)
      if (stand === 'folded') await page.click('.tade .talk-fold')
      if (stand === 'full') await page.click('.tade .talk-full')
      if (stand === 'side') {
        await page.evaluate(
          `{ const key = ${JSON.stringify(SIZES_KEY)}; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), dock: 'right' })) }`,
        )
        await ready(page, from.path ?? `/${agent}`)
      }
      await page.waitForTimeout(350)
      const got = await at(page)
      if (got.panel !== stand) throw new Error(`the panel is ${got.panel}, not ${stand}`)
      return got
    }
    for (const from of FROM)
      for (const stand of STANDS) {
        const where = `from ${from.name}, ${stand}`
        try {
          for (const id of [HERE, 'tade']) {
            await stood(from, stand)
            await page.click(`.rail [data-place="${id}"]`)
            await page.waitForTimeout(450)
            const got = await at(page)
            note(
              'a machine opens its agents',
              `${where}, ${id}`,
              got.view === 'agents' && got.machine === id && got.agents,
              JSON.stringify(got),
            )
            if (from.name === 'settings') await picture(`machine-${id}-${stand}`)
          }
          const was = await stood(from, stand)
          const open = stand === 'folded' ? 'docked' : stand
          await page.evaluate(
            `[...document.querySelectorAll('.rail a:has(.rail-letter)')].find((one) => one.closest('.rail-tades') && one.textContent.includes('Bluefin')).click()`,
          )
          await page.waitForTimeout(450)
          const got = await at(page)
          note(
            'an orchestrator is its tab in the panel',
            where,
            got.path === was.path &&
              got.panel === open &&
              got.talk &&
              got.cursor &&
              got.tab.includes('Bluefin') &&
              got.lit.includes('Bluefin'),
            JSON.stringify(got),
          )
          if (from.name === 'agents' || from.name === 'settings')
            await picture(`orchestrator-${from.name}-${stand}`)
          if (stand === 'full') {
            await page.click('.tade .talk-full')
            await page.waitForTimeout(450)
            const back = await at(page)
            note(
              'the whole page has its way back',
              where,
              back.panel === 'docked' && back.path === (from.path ?? `/${agent}`),
              JSON.stringify(back),
            )
          }
        } catch (problem) {
          note('presses', where, false, words(problem))
        }
      }
    // The server's only orchestrator: its press where the panel is not open on it already.
    now = CASES.pair!
    for (const stand of ['folded', 'full'])
      for (const from of FROM) {
        const where = `from ${from.name}, ${stand}`
        try {
          await stood(from, stand)
          await page.click('.rail .machine:has([data-place="tade"]) > .machine-talk')
          await page.waitForTimeout(700)
          const got = await at(page)
          // The stand has nobody on that machine to answer, so its box is not drawn to type in.
          note(
            'a server’s orchestrator is its tab',
            where,
            got.machine === 'tade' &&
              got.talk &&
              got.panel === (stand === 'full' ? 'full' : 'docked') &&
              (stand === 'full' || got.agents),
            JSON.stringify(got),
          )
          if (from.name === 'agents') await picture(`server-${stand}`)
          if (stand === 'full') {
            await page.click('.tade .talk-full')
            await page.waitForTimeout(450)
            const back = await at(page)
            note(
              'the whole page has its way back',
              `${where}, a server`,
              back.agents && back.machine === 'tade' && back.panel === 'docked',
              JSON.stringify(back),
            )
          }
        } catch (problem) {
          note('a server’s orchestrator is its tab', where, false, words(problem))
        }
      }
    // A terminal in front of the conversation is in its place, so the press is there then too.
    await ready(page, '/?v=agents')
    const [away, then] = (await page.evaluate(`(() => {
      const one = document.querySelector('.rail .machine:has([data-place="tade"]) > .machine-talk')
      const strip = document.querySelector('.tade')
      const away = one.checkVisibility()
      strip.classList.add('on-shell')
      const then = one.checkVisibility()
      strip.classList.remove('on-shell')
      return [away, then]
    })()`)) as [boolean, boolean]
    note('a terminal in front', size, !away && then, `beside it ${away}, behind a terminal ${then}`)
    // An old link, opened, and come back to.
    for (const [path, id] of [
      ['/?v=tade', HERE],
      ['/?m=tade&v=tade', 'tade'],
    ] as const) {
      await stood(FROM[0]!, 'folded')
      await ready(page, path)
      const got = await at(page)
      note(
        'an old link opens the agents',
        path,
        got.view === 'agents' &&
          got.machine === id &&
          got.agents &&
          got.talk &&
          got.panel === 'docked',
        JSON.stringify(got),
      )
      await picture(`old-link-${id}`)
    }
    await context.close()
  }
}

async function look(made: Engine, origin: string, state: object): Promise<void> {
  const css = over === undefined ? null : await readFile(over, 'utf8')
  for (const [name, it] of Object.entries(CASES).filter(([one]) => only('case', one)))
    for (const { name: at, size, fold } of LOOKS.filter((one) => only('size', one.name)))
      for (const dark of [true, false]) {
        now = it
        const where = `${name} ${at} ${dark ? 'dark' : 'light'}`
        const context = await contextOf(made, size, dark, state)
        const page = await context.newPage()
        const cdp = fold ? await context.newCDPSession(page) : null
        const folded = async () =>
          cdp?.send('Emulation.setDeviceMetricsOverride', {
            width: size.width,
            height: size.height,
            screenWidth: size.width,
            screenHeight: size.height,
            deviceScaleFactor: 2,
            mobile: true,
            displayFeature: { orientation: 'vertical', offset: 475, maskLength: 0 },
            devicePosture: { type: 'continuous' },
          })
        try {
          await folded()
          await page.goto(`${origin}${it.path ?? (it.open ? '/?v=tade' : '/?v=agents')}`)
          await page.waitForSelector('.phone-brand:visible')
          if (css !== null)
            await page.evaluate(
              `{ const s = new CSSStyleSheet(); s.replaceSync(${JSON.stringify(css)}); document.adoptedStyleSheets = [s] }`,
            )
          const desk = at === 'desk'
          const root = desk ? '.rail' : '.phone-drawer'
          const press = async () => {
            if (!desk) await page.click('.phone-brand:visible')
            await page.waitForTimeout(300)
          }
          await page.waitForTimeout(500)
          if (it.open !== undefined) {
            await press()
            await page.evaluate(
              `[...document.querySelectorAll('${desk ? '.rail-tade' : '.drawer-tade'}')].find((one) => one.textContent.trim() === ${JSON.stringify(it.open)}).click()`,
            )
            await page.waitForTimeout(400)
          }
          await press()
          if (!before) {
            measured(where, it, (await page.evaluate(SEEN(root))) as Seen[], !desk)
            await uncut(page, where)
            await folded()
          }
          if (shots !== null) {
            const path = join(
              shots,
              `${before ? 'before-' : ''}${name}-${at}-${dark ? 'dark' : 'light'}.png`,
            )
            const clip = desk ? { x: 0, y: 0, width: 420, height: 560 } : undefined
            await page.screenshot({ path, ...(clip ? { clip } : {}) })
          }
          if (!before && name === 'pair' && !desk) await reached(page, where)
        } catch (problem) {
          note('look', where, false, words(problem))
        } finally {
          await context.close()
        }
      }
}

async function main(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'machines-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    await look(made, origin, state)
    if (!before) await pressed(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'machines', where: '—', verdict: 'fail', said: words(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
