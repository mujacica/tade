import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Outcome, WebActing } from '../src/acting.ts'
import { copyFrame } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { sseFrame } from '../src/stream.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { insetsAsVars } from '../test/browser-duo-plan.ts'
import { exitFor, type Finding, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskAgent, deskCopies, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { DUO_SHAPE } from './browser-snippets.ts'

// The Desk at `/next`, in a real browser, at every size it is for: a phone,
// the foldable's two screens each way up, and two desktops, dark and light.
// It looks (nothing off an edge, nothing under the phone's own bands, every
// press a thumb's size), and it presses (allow, deny, filter, Find, back).
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason where there is no browser:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   TADE_BROWSER=/path/to/chrome node packages/web/scripts/browser-desk.ts --shots DIR

const SCRATCH = fileURLToPath(new URL('../../../node_modules/.cache/', import.meta.url))
const PLAYWRIGHT = process.env.TADE_PLAYWRIGHT ?? 'playwright'
const shots = (() => {
  const at = process.argv.indexOf('--shots')
  return at === -1 ? null : (process.argv[at + 1] ?? null)
})()

const SIZES = [
  { name: 'phone', width: 390, height: 844, touch: true, insets: [59, 0, 34, 0] },
  { name: 'duo-small', width: 466, height: 678, touch: true, insets: [84, 0, 34, 0] },
  { name: 'duo-small-side', width: 678, height: 466, touch: true, insets: [0, 0, 34, 84] },
  { name: 'duo-small-tab', width: 594, height: 368, touch: true, insets: [0, 0, 0, 0] },
  { name: 'duo-large-up', width: 669, height: 951, touch: true, insets: [0, 0, 34, 0] },
  { name: 'duo-large', width: 951, height: 669, touch: true, insets: [0, 0, 21, 0] },
  { name: 'desk', width: 1440, height: 900, touch: false, insets: [0, 0, 0, 0] },
  { name: 'wide', width: 1920, height: 1080, touch: false, insets: [0, 0, 0, 0] },
] as const

const LOOKS = [
  { name: 'you', path: '/next' },
  { name: 'project', path: '/next?by=project' },
  { name: 'filtered', path: '/next?p=harbor-web&p=parcel-api' },
  { name: 'queue', path: '/next?v=queue' },
  { name: 'approve', path: '/next?t=parcel-api/webhook-retries' },
  { name: 'long-command', path: '/next?t=orbit-infra/cert-renewal' },
  { name: 'question', path: '/next?t=fieldnotes-ios/camera-crash' },
  { name: 'there', path: '/next?t=tally-billing/tax-rounding&on=cellar' },
  { name: 'working', path: '/next?t=parcel-api/refill-limiter' },
  { name: 'find', path: '/next', key: 'Control+k' },
  { name: 'filter', path: '/next?p=harbor-web&m=~', key: 'f' },
  { name: 'gone', path: '/next?t=parcel-api/not-here' },
] as const

const findings: Finding[] = []
const note = (check: string, where: string, ok: boolean, what: string) =>
  findings.push({ check, where, verdict: ok ? 'pass' : 'fail', said: what })

/** What the page asked of the window, as it asked it. */
const asked: { verb: string; task: string; allow?: boolean; said?: string }[] = []
const did = (verb: string, call: { task?: string; was: string }): Promise<Outcome> => {
  asked.push({ verb, task: '', ...call })
  return Promise.resolve({ did: true, rev: call.was, said: `${verb}: done` })
}
const acting: WebActing = {
  unlocked: () => true,
  park: (call) => did('park', call),
  answer: (call) => did('answer', call),
  steer: (call) => did('steer', call),
  queue: (call) => did('queue', call),
  done: (call) => did('done', call),
  stop: (call) => did('stop', call),
  close: (call) => did('close', call),
  start: (call) => did('start', call),
  remove: (call) => did('remove', call),
  rename: (call) => did('rename', call),
  model: (call) => did('model', call),
  account: (call) => did('account', call),
  place: (call) => did('place', call),
  add: (call) => did('add', call),
  queues: (call) => did('queues', call),
  clock: (call) => did('clock', call),
}

// The browser's own shapes, as far as this uses them.
interface Page {
  goto(url: string, opts?: object): Promise<unknown>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  waitForURL(url: string | ((url: URL) => boolean), opts?: object): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
  evaluate(body: string): Promise<unknown>
  fill(selector: string, value: string): Promise<void>
  click(selector: string): Promise<void>
  screenshot(opts: object): Promise<unknown>
  on(
    event: string,
    hear: (what: { message?: string; type?: () => string; text?: () => string }) => void,
  ): void
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> }
  url(): string
  goBack(): Promise<unknown>
}
interface Context {
  newPage(): Promise<Page>
  addInitScript(script: { content: string }): Promise<void>
  route(url: string, does: (route: Route) => Promise<void>): Promise<void>
  storageState(): Promise<object>
  close(): Promise<void>
}
interface Route {
  fetch(): Promise<{ text(): Promise<string> }>
  fulfill(opts: object): Promise<void>
}
interface Engine {
  newContext(opts: object): Promise<Context>
  close(): Promise<void>
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    readingFor: (reach: Reach) => {
      const made =
        held.get(reach.device) ?? projector(deskInput({ reach }), NOW, { agent: () => deskAgent() })
      held.set(reach.device, made)
      return Object.assign(Object.create(made) as typeof made, {
        copies: () =>
          deskCopies().map(({ machine, snapshot }) =>
            sseFrame(copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot })),
          ),
      })
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

async function run(): Promise<void> {
  let made: Engine
  try {
    const loaded = (await import(PLAYWRIGHT)) as {
      chromium: { launch(opts: object): Promise<Engine> }
    }
    const path = process.env.TADE_BROWSER
    made = await loaded.chromium.launch({
      headless: true,
      chromiumSandbox: false,
      ...(path === undefined ? {} : { executablePath: path }),
    })
  } catch (problem) {
    findings.push({ check: 'desk', where: '—', verdict: 'unrun', said: said(problem) })
    return
  }
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-desk-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const first = await made.newContext({})
    const pairing = await first.newPage()
    await pairing.goto(`${origin}/pair#t=${tickets.mint(`${origin}/pair`, Date.now()).value}`)
    await pairing.waitForSelector('#label')
    await pairing.fill('#label', 'the harness')
    await pairing.click('button.pair-press')
    await pairing.waitForURL(`${origin}/`)
    const state = await first.storageState()
    await first.close()

    for (const size of SIZES) {
      for (const dark of size.touch && size.name !== 'phone' && size.name !== 'duo-large'
        ? [true]
        : [false, true]) {
        const context = await contextOf(made, size, dark, state)
        const page = await context.newPage()
        const noise: string[] = []
        page.on('pageerror', (one) => noise.push(one.message ?? ''))
        page.on('console', (one) => {
          if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
        })
        for (const look of LOOKS) {
          const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
          try {
            await page.goto(origin + look.path)
            await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
            await page.waitForTimeout(450)
            if ('key' in look) {
              await page.keyboard.press(look.key)
              await page.waitForTimeout(200)
            }
            if (shots !== null) {
              await mkdir(shots, { recursive: true })
              await page.screenshot({
                path: join(shots, `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
              })
            }
            if (dark) await measured(page, size, where)
          } catch (problem) {
            note('drawn', where, false, said(problem))
          }
        }
        note(
          'quiet',
          `${size.name} ${dark ? 'dark' : 'light'}`,
          noise.length === 0,
          noise.slice(0, 3).join('; ') || 'nothing thrown or logged',
        )
        await context.close()
      }
    }
    await pressed(made, origin, state)
    await timed(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

async function contextOf(made: Engine, size: (typeof SIZES)[number], dark: boolean, state: object) {
  const context = await made.newContext({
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
  await context.route('**/assets/**/*.css', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ contentType: 'text/css', body: insetsAsVars(await answer.text()) })
  })
  return context
}

/** The page's shape at one size: what runs off, what is too small to press. */
async function measured(page: Page, size: (typeof SIZES)[number], where: string): Promise<void> {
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
  const say = (check: string, bad: string[], good: string) =>
    note(check, where, bad.length === 0, bad.length === 0 ? good : bad.slice(0, 4).join('; '))
  say('sideways', off, 'nothing runs off an edge')
  say('insets', shape.under, 'nothing under the phone’s own bands')
  say('squeezed', shape.squeezed, 'no words squeezed a letter to a line')
  if (size.touch) say('targets', shape.small, 'every press is at least 44 by 44')
  // Under an open dialog everything is meant to be out of reach.
  if (size.touch && !dialog) say('covered', shape.covered, 'every press is what a tap reaches')
}

/** The presses, on a desktop by key and on a phone by thumb. */
async function pressed(made: Engine, origin: string, state: object): Promise<void> {
  const desk = await contextOf(made, SIZES[6], false, state)
  const page = await desk.newPage()
  await page.goto(`${origin}/next?t=parcel-api/webhook-retries`)
  await page.waitForSelector('.decide:not([hidden]) .cmdline:not(:empty)')
  const command = await page.evaluate(`document.querySelector('.cmdline').textContent`)
  note(
    'command',
    'desk',
    command === 'npm install undici@8',
    `the command is drawn whole: ${String(command)}`,
  )
  await page.keyboard.press('y')
  await page.waitForTimeout(400)
  const allowed = asked.at(-1)
  note(
    'allow by key',
    'desk',
    allowed?.verb === 'answer' && allowed.allow === true,
    JSON.stringify(allowed),
  )
  await page.keyboard.press('n')
  await page.waitForTimeout(400)
  note('deny by key', 'desk', asked.at(-1)?.allow === false, JSON.stringify(asked.at(-1)))
  await page.keyboard.press('r')
  await page.keyboard.type('use fetch instead')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  note('message', 'desk', asked.at(-1)?.said === 'use fetch instead', JSON.stringify(asked.at(-1)))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('camera')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  note('find', 'desk', page.url().includes('t=fieldnotes-ios/camera-crash'), page.url())
  await page.keyboard.press('f')
  await page.waitForSelector('dialog.filter[open]')
  await page.click('dialog.filter .pick:nth-of-type(2)')
  await page.waitForTimeout(200)
  note('filter', 'desk', page.url().includes('p='), page.url())
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  const only = (await page.evaluate(
    `[...document.querySelectorAll('.row .pj')].map((x) => x.textContent)`,
  )) as string[]
  note(
    'filtered',
    'desk',
    new Set(only.map((one) => one.split(' on ')[0])).size <= 1,
    only.join(', '),
  )
  await desk.close()

  const phone = await contextOf(made, SIZES[0], true, state)
  const hand = await phone.newPage()
  await hand.goto(`${origin}/next`)
  await hand.waitForSelector('a.row')
  await hand.click('a.row')
  await hand.waitForTimeout(300)
  note('open', 'phone', hand.url().includes('t='), hand.url())
  await hand.goBack()
  await hand.waitForTimeout(300)
  const list = await hand.evaluate(`getComputedStyle(document.querySelector('.list')).display`)
  note(
    'back',
    'phone',
    !hand.url().includes('t=') && list !== 'none',
    `${hand.url()} list ${String(list)}`,
  )
  await phone.close()
}

/** What a paint and a key cost here, in a browser four times slower than this one. */
async function timed(made: Engine, origin: string, state: object): Promise<void> {
  const context = await contextOf(made, SIZES[0], true, state)
  const page = await context.newPage()
  const from = Date.now()
  await page.goto(`${origin}/next`)
  await page.waitForSelector('a.row')
  note(
    'opens',
    'phone',
    Date.now() - from < 3_000,
    `${Date.now() - from} ms from asked to the first row`,
  )
  const bytes = await page.evaluate(
    `performance.getEntriesByType('resource').reduce((sum, one) => sum + (one.encodedBodySize || 0), 0)`,
  )
  note(
    'weight',
    'phone',
    Number(bytes) < 320 * 1024,
    `${Math.round(Number(bytes) / 1024)} KB of files`,
  )
  await context.close()
}

await run().catch((problem) => note('desk', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
