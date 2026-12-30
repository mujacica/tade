import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { footOut } from '../src/foot.ts'
import { HERE, type Place } from '../src/places.ts'
import { projectionKey, type Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { TalkListed } from '../src/talks.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, sayReport, said as words, worstOf } from '../test/browser-plan.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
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

// The desk's left rail and the phone's drawer as Amir saw them (30 Dec): this
// machine, a linked Tade Server named `tade`, and the orchestrators — Tade's own and a
// company's — so the rail's order, its fold, its counts and its names can be seen and
// held at a desk (docked along the bottom and at a side), a Duo laid flat and a phone.
//
// Run by hand: `node scripts/browser-rail-shots.ts --shots DIR`.

const DESK = SIZES[6] as Size
const PHONE = SIZES[0] as Size

const TALKS: TalkListed[] = [
  {
    id: null,
    name: 'Tade',
    busy: false,
    last: 10,
    fresh: false,
    projects: ['fieldnotes-ios', 'lumen-cli', 'atlas-docs', 'pantry-app', 'signal-bot'],
  },
  {
    id: 'northwind',
    name: 'Northwind',
    busy: false,
    last: 20,
    fresh: true,
    projects: ['parcel-api', 'harbor-web', 'tally-billing'],
  },
]

const PLACES: Place[] = [
  {
    id: HERE,
    name: 'laptop',
    kind: 'this',
    state: 'live',
    asOf: null,
    said: null,
    inbox: null,
    rev: null,
    verbs: [],
    projects: [],
  },
  {
    id: 'tade',
    name: 'tade',
    kind: 'server',
    state: 'live',
    asOf: NOW - 12_000,
    said: null,
    inbox: 0,
    rev: 14,
    verbs: ['park', 'stop'],
    projects: [],
  },
]

const FOOT = footOut(
  [
    { extension: 'jev', text: 'jev 7 read · 2 flagged $0.31', tone: 'quiet' },
    { extension: 'resources', text: '18% · 1.4 GB · 412 GB free', tone: 'quiet' },
  ],
  [],
)

/** With `one`, the machine has Tade's orchestrator alone, as Amir's laptop has. */
let alone = false

const asking: WebAsking = {
  unlocked: () => true,
  ask: () => Promise.resolve({ did: true, rev: 'b0', said: 'asked' }),
  stop: () => Promise.resolve({ did: true, rev: 'b0', said: 'Stopped.' }),
  keep: () => Promise.resolve('a1b2c3d4e5f6a1b2c3d4e5f6'),
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    asking,
    talks: () => (alone ? [] : TALKS),
    readingFor: (reach: Reach) => {
      const key = `${alone}:${projectionKey(reach)}`
      const one =
        held.get(key) ??
        projector(
          deskInput({
            reach,
            places: PLACES,
            foot: FOOT,
            talk: deskTalk(),
            ...(alone ? {} : { talks: TALKS }),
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

async function shot(page: Page, name: string, cdp: unknown = null): Promise<void> {
  if (shots === null) return
  if (cdp === null) return void (await page.screenshot({ path: join(shots, `${name}.png`) }))
  const { writeFile } = await import('node:fs/promises')
  const { data } = (await (cdp as { send(m: string, o: object): Promise<{ data: string }> }).send(
    'Page.captureScreenshot',
    { format: 'png' },
  )) as { data: string }
  await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'))
}

/** What the rail says, top to bottom: each part's class and its words. */
const RAIL = `[...document.querySelectorAll('.rail > *')].filter((one) => one.checkVisibility()).map((one) => one.className.split(' ')[0] + (one.matches('.rail-tiles, .rail-tades') ? '[' + [...one.querySelectorAll('.rail-tile')].filter((t) => t.checkVisibility()).map((t) => t.getAttribute('aria-label')).join(' | ') + ']' : '')).join(' / ')`
const FOOT_IS = `[...document.querySelectorAll('.footbar > *')].filter((one) => one.checkVisibility()).map((one) => one.className + ':' + (one.getAttribute('aria-label') ?? one.textContent.trim())).join(' / ')`
const GEOMETRY = `(() => {
  const box = (q) => { const one = document.querySelector(q); return one?.checkVisibility() ? one.getBoundingClientRect() : null }
  const rail = box('.rail'), tade = box('.tade'), foot = box('.footbar'), set = box('.rail-foot, .fb-tools')
  return JSON.stringify({ rail: rail && [rail.left, rail.top, rail.right, rail.bottom], tade: tade && [tade.left, tade.top, tade.right, tade.bottom], foot: foot && [foot.left, foot.top, foot.right, foot.bottom], tools: set && [set.left, set.top, set.right, set.bottom], h: innerHeight })
})()`

async function desk(made: Engine, origin: string, state: object, tag: string): Promise<void> {
  for (const one of [false, true]) {
    alone = one
    for (const dock of ['bottom', 'right', 'left'] as const) {
      const context = await contextOf(made, DESK, true, state)
      await context.addInitScript({
        content: `localStorage.setItem('tade.next.sizes', '${JSON.stringify({ dock })}')`,
      })
      const page = await context.newPage()
      await page.goto(`${origin}/?v=agents&j=lumen-cli`)
      await page.waitForSelector('.rail-tile[data-place="here"]')
      await page.waitForTimeout(900)
      const where = `desk ${one ? 'one' : 'two'} orchestrators, docked ${dock}`
      note('rail', where, true, String(await page.evaluate(RAIL)))
      note('foot', where, true, String(await page.evaluate(FOOT_IS)))
      note('geometry', where, true, String(await page.evaluate(GEOMETRY)))
      await uncut(page, where)
      await shot(page, `${tag}-desk-${one ? 'one' : 'two'}-${dock}`)
      // Folded by its word: one mark in the tone of the most urgent, kept on this device.
      if (
        !one &&
        dock === 'bottom' &&
        (await page.evaluate(
          `document.querySelector('.rail-word')?.checkVisibility() === true`,
        )) === true
      ) {
        await page.click('.rail-word')
        await page.waitForTimeout(200)
        const folded = await page.evaluate(
          `[document.querySelector('.rail-word').getAttribute('aria-expanded'), document.querySelector('.rail-mark').dataset.tone, localStorage.getItem('tade.next.tades-folded')].join()`,
        )
        note('folds', where, folded === 'false,need,true', String(folded))
        await shot(page, `${tag}-desk-two-folded`)
        await page.click('.rail-word')
      }
      await context.close()
    }
  }
}

async function drawer(made: Engine, origin: string, state: object, tag: string): Promise<void> {
  alone = false
  for (const size of [DUO_OPEN as Size, PHONE]) {
    const context = await contextOf(made, size, true, state)
    const page = await context.newPage()
    const cdp = size.name === 'duo-open' ? await context.newCDPSession(page) : null
    const fold = async () =>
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
    await fold()
    await page.goto(`${origin}/?v=agents&j=lumen-cli`)
    await page.waitForTimeout(900)
    await fold()
    await shot(page, `${tag}-${size.name}-page`, cdp)
    const opens = await page.evaluate(
      `(() => { const one = [...document.querySelectorAll('.phone-brand')].find((x) => x.checkVisibility()); one?.click(); return one !== undefined })()`,
    )
    note('drawer opens', size.name, opens === true, String(opens))
    await page.waitForTimeout(500)
    const said = await page.evaluate(
      `[...document.querySelectorAll('.phone-drawer[open] :is(.m-row, .talk-tab, .drawer-foot a, .drawer-tades-head)')].filter((one) => one.checkVisibility()).map((one) => one.getAttribute('aria-label') ?? one.textContent.trim()).join(' | ')`,
    )
    const screens = await page.evaluate(
      `[...document.querySelectorAll('body > .tabs :is(a.tab, .talk-tab)')].filter((one) => one.checkVisibility()).map((one) => one.getAttribute('aria-label')).join(' | ')`,
    )
    note('screens', size.name, true, String(screens))
    note('drawer', size.name, true, String(said))
    note(
      'rows',
      size.name,
      true,
      String(
        await page.evaluate(
          `[...document.querySelectorAll('.phone-drawer[open] .drawer-machine')].map((one) => JSON.stringify([one.innerText, one.getAttribute('aria-label')])).join(' ; ')`,
        ),
      ),
    )
    await uncut(page, `${size.name} drawer`)
    await fold()
    await shot(page, `${tag}-${size.name}-drawer`, cdp)
    await context.close()
  }
}

async function main(): Promise<void> {
  const tag = process.argv.includes('--before') ? 'before' : 'after'
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'rail-shots-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    await desk(made, origin, state, tag)
    await drawer(made, origin, state, tag)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'rail', where: '—', verdict: 'fail', said: words(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
