import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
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
  shots,
  spoken,
  uncut,
} from './desk-harness.ts'

// The way in, in a real browser at every size, dark and light: pairing, opening
// with no machine answering, opening that gets stuck, the addresses the Desk had
// before, and the copy a device keeps, with the network off.
//
// Run by hand like `browser-desk.ts`, with the same two variables and `--shots`.

/** What the machine's answer to a pairing is held by, until a look says. */
const gate: { answer: ((yes: boolean) => void) | null } = { answer: null }
let asks = false

async function serve(home: string) {
  const tickets = new Tickets()
  const read = projector(deskInput({}), NOW)
  const server = webServer({
    home,
    surface: { ...OFF, enabled: true, port: 0, installing: true, keepsView: true },
    readingFor: () => read,
    tickets,
    tell: () => {},
    confirm: () =>
      asks
        ? new Promise((resolve) => {
            gate.answer = (yes) => resolve(yes ? { let: true } : { let: false, why: 'refused' })
          })
        : Promise.resolve({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

/** One look: drawn, measured, pictured. */
async function look(page: Page, size: (typeof SIZES)[number], dark: boolean, name: string) {
  const where = `${name} @ ${size.name} ${dark ? 'dark' : 'light'}`
  if (shots !== null) {
    await mkdir(shots, { recursive: true })
    await page.screenshot({
      path: join(shots, `${name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
    })
  }
  await uncut(page, where)
  await spoken(page, where)
  await measured(page, size, where)
}

const textOf = async (page: Page) => String(await page.evaluate('document.body.textContent'))
const addressOf = (page: Page) => page.url().replace(/^https?:\/\/[^/]+/, '')

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-door-'))
  const { server, origin, tickets } = await serve(home)
  const link = () => `${origin}/pair#t=${tickets.mint(`${origin}/pair`, Date.now()).value}`
  let closed = false
  try {
    const state = await paired(made, origin, tickets)
    asks = true
    for (const size of SIZES)
      for (const dark of [false, true]) {
        try {
          await unpaired(made, origin, size, dark)
          await away(made, origin, size, dark, state)
        } catch (problem) {
          note('drawn', `${size.name} ${dark ? 'dark' : 'light'}`, false, said(problem))
        }
      }
    await pairing(made, link)
    await addresses(made, origin, state)
    await kept(made, origin, state, async () => {
      closed = true
      await server.close()
    })
  } finally {
    await made.close()
    if (!closed) await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

/** A device nobody let in: pairing, whatever it asked for, and with a code in hand. */
async function unpaired(made: Engine, origin: string, size: (typeof SIZES)[number], dark: boolean) {
  const context = await contextOf(made, size, dark, {})
  const page = await context.newPage()
  await page.goto(`${origin}/?v=queue`)
  await page.waitForURL(`${origin}/pair`, { timeout: 8_000 })
  await page.waitForSelector('.steps')
  await look(page, size, dark, 'pair')
  // A code that is none of this machine's: the form as it stands with one.
  await page.goto(`${origin}/pair#t=${'a'.repeat(27)}`)
  await page.evaluate('location.reload()')
  await page.waitForSelector('.steps')
  await context.close()
  const coded = await contextOf(made, size, dark, {})
  const form = await coded.newPage()
  await form.goto(`${origin}/pair#t=${'a'.repeat(27)}`)
  await form.waitForSelector('#label')
  note(
    'code',
    `${size.name}`,
    addressOf(form) === '/pair',
    `the address is ${addressOf(form)} once the code was read`,
  )
  await look(form, size, dark, 'pair-code')
  await coded.close()
}

/** A paired device, and no answer: the Desk's own page, and then the Desk. */
async function away(
  made: Engine,
  origin: string,
  size: (typeof SIZES)[number],
  dark: boolean,
  state: object,
) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  await page.goto(`${origin}/`)
  await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(300)
  let down = true
  await context.route('**/api/devices', async (route) => {
    if (down) await route.fulfill({ status: 502, body: 'Bad Gateway' })
    else {
      const answer = await route.fetch()
      await route.fulfill({
        status: answer.status(),
        contentType: 'application/json',
        body: await answer.text(),
      })
    }
  })
  await page.goto(`${origin}/?v=queue`)
  await page.waitForSelector('.last-counts', { timeout: 8_000 })
  await look(page, size, dark, 'not-answering')
  down = false
  await page.click('button.main')
  await page.waitForSelector('.qr, .row', { state: 'attached', timeout: 8_000 })
  note('answers', size.name, addressOf(page) === '/?v=queue', `open at ${addressOf(page)}`)
  await context.close()

  // The page's own script never arrives: words and a way on, with no script at all.
  const stuck = await contextOf(made, size, dark, state)
  await stuck.route('**/next/boot.js', async () => {})
  const slow = await stuck.newPage()
  await slow.goto(`${origin}/?v=queue`, { waitUntil: 'commit' })
  await slow.waitForSelector('.wait-long a', { timeout: 14_000 })
  // The page is still loading, so the harness has not put this size's bands on it.
  const sides = ['top', 'right', 'bottom', 'left']
  for (const [at, side] of sides.entries())
    await slow.evaluate(
      `document.documentElement.style.setProperty('--duo-inset-${side}', '${size.insets[at]}px')`,
    )
  await look(slow, size, dark, 'taking-long')
  note(
    'stuck',
    size.name,
    (await slow.evaluate(`document.querySelector('.wait-long a').href === location.href`)) === true,
    'Try again asks for the address it is at',
  )
  await stuck.close()
}

/** Being let in, refused, and what letting in leads to. */
async function pairing(made: Engine, link: () => string) {
  const size = SIZES[0]
  for (const yes of [false, true]) {
    const context = await contextOf(made, size, true, {})
    const page = await context.newPage()
    const at = link()
    await page.goto(at)
    await page.waitForSelector('#label')
    await page.fill('#label', yes ? 'the door' : 'a stranger')
    await page.click('button.pair-press')
    await page.waitForTimeout(400)
    await look(page, size, true, 'pair-waiting')
    for (let n = 0; gate.answer === null && n < 40; n++) await page.waitForTimeout(100)
    gate.answer?.(yes)
    gate.answer = null
    if (yes) {
      await page.waitForURL(new URL('/', at).href, { timeout: 8_000 })
      await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
      note('paired', 'let in', addressOf(page) === '/', `pairing ends at ${addressOf(page)}`)
    } else {
      await page.waitForSelector('.pair-trouble:not([hidden])', { timeout: 8_000 })
      await look(page, size, true, 'pair-refused')
    }
    await context.close()
  }
}

/** Every address that led to the Desk before leads to it now. */
async function addresses(made: Engine, origin: string, state: object) {
  const context = await contextOf(made, SIZES[6], false, state)
  const page = await context.newPage()
  for (const [was, is] of [
    ['/next', '/'],
    ['/next?v=queue&p=parcel-api', '/?v=queue&p=parcel-api'],
    ...OLD_ADDRESSES,
  ] as const) {
    await page.goto(origin + was)
    await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
    note('address', was, addressOf(page) === is, `opens ${addressOf(page)}`)
  }
  await context.close()
}

/** The full view's own addresses, since it went. */
const OLD_ADDRESSES: readonly (readonly [string, string])[] = [
  ['/draw', '/'],
  ['/draw/', '/'],
  ['/draw/?agent=parcel-api%2Frefund-flow', '/?t=parcel-api/refund-flow'],
]

/** The copy a device keeps: the Desk with the machine gone, at every address, and nothing of the work in it. */
async function kept(made: Engine, origin: string, state: object, close: () => Promise<void>) {
  const context = (await made.newContext({
    viewport: { width: 390, height: 844 },
    storageState: state,
  })) as Context
  const page = await context.newPage()
  await page.goto(`${origin}/`)
  await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
  await page.evaluate(`navigator.serviceWorker.ready.then(() => true)`)
  await page.waitForTimeout(1_500)
  await close()
  for (const path of ['/', '/?v=queue', '/next', '/pair', '/somewhere']) {
    await page.goto(origin + path)
    await page.waitForTimeout(1_200)
    const words = await textOf(page)
    const says = path === '/pair' ? /Can’t reach Tade/ : /The machine is not answering/
    note('kept', path, says.test(words), words.trim().slice(0, 90))
  }
  const held = (await page.evaluate(`caches.keys().then((names) =>
    Promise.all(names.map((name) => caches.open(name).then((one) => one.keys()))).then(
      (all) => all.flat().map((one) => new URL(one.url).pathname)))`)) as string[]
  const api = held.filter((path) => path.startsWith('/api'))
  note(
    'kept',
    'caches',
    api.length === 0 && held.length > 50,
    `${held.length} kept, ${api.length} of the machine’s answers`,
  )
  await context.close()
}

await run().catch((problem) => note('door', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
