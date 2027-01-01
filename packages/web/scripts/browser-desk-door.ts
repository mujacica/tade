import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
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
// with no machine answering, opening that gets stuck, this Mac and a phone at the
// home network's `.local` name, the addresses the Desk had before, and the copy a
// device keeps, with the network off.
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
    roots: FALLBACK_ROOTS,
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
    const only = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : SIZES
    for (const size of only)
      for (const dark of [false, true]) {
        try {
          await unpaired(made, origin, size, dark)
          await away(made, origin, size, dark, state)
          await loggingIn(made, origin, size, dark, state)
        } catch (problem) {
          note('drawn', `${size.name} ${dark ? 'dark' : 'light'}`, false, said(problem))
        }
      }
    await pairing(made, link)
    await homeNetwork(made)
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

/**
 * A phone at the machine: asking to be let in as this machine is refused, as it
 * is anywhere but here (`inHere`). This harness is served on loopback, where
 * a browser goes straight to the Desk, so the answer is changed on its way in;
 * `ownDoor` is held by real addresses at the `.local` name.
 */
async function asPhone(context: Context): Promise<void> {
  await context.route('**/api/pair', async (route) => {
    const body = route.request().postData() ?? ''
    if (/"here":true/.test(body))
      await route.fulfill({ status: 401, json: { error: 'no_session', said: 'not here' } })
    else await route.fallback()
  })
}

/** A device nobody let in: pairing, whatever it asked for, and with a code in hand. */
async function unpaired(made: Engine, origin: string, size: (typeof SIZES)[number], dark: boolean) {
  const context = await contextOf(made, size, dark, {})
  await asPhone(context)
  const page = await context.newPage()
  await page.goto(`${origin}/?v=docs`)
  await page.waitForURL(`${origin}/pair`, { timeout: 8_000 })
  await page.waitForSelector('.steps')
  await look(page, size, dark, 'pair')
  // A code that is none of this machine's: the form as it stands with one.
  await page.goto(`${origin}/pair#t=${'a'.repeat(27)}`)
  await page.evaluate('location.reload()')
  await page.waitForSelector('.steps')
  await context.close()
  const coded = await contextOf(made, size, dark, {})
  await asPhone(coded)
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
  await page.goto(`${origin}/?v=docs`)
  await page.waitForSelector('.last-counts', { timeout: 8_000 })
  await look(page, size, dark, 'not-answering')
  // The page's own Try now, waited for while the machine is still away: a bare
  // `button.main` could be one of the Desk's, hidden, and under load the page's
  // own retry can answer before a click lands, leaving only those to wait on.
  const tryNow = '.outside button.main:visible:enabled'
  await page.waitForSelector(tryNow, { timeout: 8_000 })
  down = false
  await page.click(tryNow)
  await page.waitForSelector('.pl-row, .row', { state: 'attached', timeout: 8_000 })
  note('answers', size.name, addressOf(page) === '/?v=docs', `open at ${addressOf(page)}`)
  await context.close()

  // The page's own script never arrives: words and a way on, with no script at all.
  const stuck = await contextOf(made, size, dark, state)
  await stuck.route('**/next/boot.js', async () => {})
  const slow = await stuck.newPage()
  await slow.goto(`${origin}/?v=docs`, { waitUntil: 'commit' })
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

/**
 * A remote device whose login ran out, and one that has yet to make its passkey:
 * the login screen and nothing else. This is served on the loopback address,
 * which never asks for one, so the machine's answer about this device is changed
 * on its way in, and the authenticator is a stand-in that counts its presses.
 */
async function loggingIn(
  made: Engine,
  origin: string,
  size: (typeof SIZES)[number],
  dark: boolean,
  state: object,
) {
  const needs = [
    { name: 'login', passkey: { asks: true, offered: true, made: true, proven: false, hours: 12 } },
    {
      name: 'login-make',
      passkey: {
        asks: true,
        offered: true,
        made: false,
        proven: false,
        hours: 12,
        makeBy: new Date(NOW + 240_000).toISOString(),
      },
    },
  ]
  for (const need of needs) {
    const context = await contextOf(made, size, dark, state)
    await context.route('**/api/devices', async (route) => {
      const got = JSON.parse(await (await route.fetch()).text()) as { you?: object }
      const you = { ...got.you, label: 'Mona’s phone', passkey: need.passkey }
      await route.fulfill({ json: { ...got, you } })
    })
    await context.route('**/api/passkey/challenge', async (route) => {
      await route.fulfill({
        json: need.passkey.made
          ? { ceremony: 'get', options: { challenge: 'AAEC', allowCredentials: [] } }
          : {
              ceremony: 'create',
              options: {
                challenge: 'AAEC',
                rp: { name: 'Tade' },
                user: { id: 'AAEC', name: 'mona', displayName: 'Mona' },
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
              },
            },
      })
    })
    await context.addInitScript({
      content: `{
        globalThis.tadeGot = 0
        Object.defineProperty(navigator, 'credentials', {
          value: { get: async () => { globalThis.tadeGot += 1; return null }, create: async () => { globalThis.tadeGot += 1; return null } },
        })
      }`,
    })
    const page = await context.newPage()
    await page.goto(`${origin}/?v=docs`)
    await page.waitForSelector('.login-press:not([hidden])', { timeout: 8_000 })
    await page.waitForTimeout(300)
    await look(page, size, dark, need.name)
    const where = `${need.name} ${size.name} ${dark ? 'dark' : 'light'}`
    const only = await page.evaluate(`document.querySelector('.row, .pane') === null`)
    note('only the login', where, only === true, 'nothing of the Desk is drawn behind it')
    await page.click('.login-press')
    await page.waitForTimeout(400)
    const got = await page.evaluate('globalThis.tadeGot')
    note('one ceremony', where, got === 1, `${String(got)} asked of the authenticator by one press`)
    await context.close()
  }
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

/** The home network's name, which every browser here reaches through `proxied`. */
const LOCAL = 'studio.local'

/**
 * The home network's door at its `.local` name, its certificate taken as a
 * person who installed /ca would have it, and the browser's requests to the
 * name carried to this machine's listener by a CONNECT proxy, so the socket's
 * peer is loopback as it is for a browser on the Mac. Whose door it is, is the
 * machine's interfaces (`ownDoor`): this Mac's own has `127.0.0.1`; a machine
 * whose only address is a phone's is the same browser standing in for a phone.
 */
async function homeNetwork(made: Engine): Promise<void> {
  for (const mac of [true, false]) {
    const home = await mkdtemp(join(SCRATCH, 'tade-away-local-'))
    const tickets = new Tickets()
    const read = projector(deskInput({}), NOW)
    let askedAnybody = 0
    const server = webServer({
      home,
      roots: FALLBACK_ROOTS,
      surface: {
        ...OFF,
        enabled: true,
        port: 0,
        network: { name: LOCAL, port: 0 },
        passkeyMs: 12 * 3_600_000,
      },
      readingFor: () => read,
      tickets,
      tell: () => {},
      confirm: async () => {
        askedAnybody += 1
        return { let: true }
      },
      networkAt: ['127.0.0.1'],
      interfaces: () =>
        mac
          ? { lo0: [{ address: '127.0.0.1', internal: true }] }
          : { en0: [{ address: '192.168.1.42', internal: false }] },
    })
    const proxy = createServer()
    try {
      await server.listen()
      const port = Number(String(server.network).split(':')[1])
      proxy.on('connect', (_req: unknown, socket: Socket, head: Buffer) => {
        const up = connect(port, '127.0.0.1', () => {
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          up.write(head)
          up.pipe(socket)
          socket.pipe(up)
        })
        up.on('error', () => socket.destroy())
        socket.on('error', () => up.destroy())
      })
      await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
      const via = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
      const origin = `https://${LOCAL}:${port}`
      const context = await contextOf(
        made,
        SIZES[0],
        false,
        {},
        {
          proxy: { server: via },
          ignoreHTTPSErrors: true,
        },
      )
      const page = await context.newPage()
      const who = mac ? 'this Mac' : 'a phone'
      await page.goto(`${origin}/?v=docs`)
      if (mac) {
        // Straight to the Desk: no code, nobody asked, no passkey.
        await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
        note('here', `${who} at ${LOCAL}`, addressOf(page) === '/', `opens ${addressOf(page)}`)
        const login = await page.evaluate(`document.querySelector('.login-press') !== null`)
        note('here', `${who}: no login`, login === false, 'no passkey asked')
        note('here', `${who}: nobody asked`, askedAnybody === 0, `${askedAnybody} asked`)
        await look(page, SIZES[0], false, 'local-desk')
      } else {
        await page.waitForURL(`${origin}/pair`, { timeout: 8_000 })
        await page.waitForSelector('.steps', { timeout: 8_000 })
        const words = await textOf(page)
        note('here', `${who} at ${LOCAL}`, /Pair this device/.test(words), words.slice(0, 60))
        // With a code, and the machine's yes: the login, not the Desk. A page
        // of its own, because only the hash would change on this one.
        const coded = await context.newPage()
        await coded.goto(`${origin}/pair#t=${tickets.mint(`${origin}/pair`, Date.now()).value}`)
        await coded.waitForSelector('#label', { timeout: 8_000 })
        await coded.click('button.pair-press')
        await coded.waitForSelector('.login-press:not([hidden])', { timeout: 8_000 })
        const desk = await coded.evaluate(`document.querySelector('.row, .pane') === null`)
        note('here', `${who}: logs in`, desk === true, 'the passkey login and nothing behind it')
        note('here', `${who}: was asked`, askedAnybody === 1, `${askedAnybody} asked`)
      }
      await context.close()
    } catch (problem) {
      note('here', mac ? 'this Mac' : 'a phone', false, said(problem))
    } finally {
      proxy.close()
      await server.close()
      await rm(home, { recursive: true, force: true })
    }
  }
}

/** Every address that led to the Desk before leads to it now. */
async function addresses(made: Engine, origin: string, state: object) {
  const context = await contextOf(made, SIZES[6], false, state)
  const page = await context.newPage()
  for (const [was, is] of [
    ['/next', '/'],
    ['/next?v=docs&p=parcel-api', '/?v=docs&p=parcel-api'],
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
  for (const path of ['/', '/?v=docs', '/next', '/pair', '/somewhere']) {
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
