import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { FakeSlack, PERSON, TEAM } from '@tade/integrations-slack/fake'
import { makeAuthority, makeLeaf } from '../../web/src/certificates.ts'
import { exitFor, type Finding, said, worstOf } from '../../web/test/browser-plan.ts'
import { setupPath } from '../src/desk.ts'
import { Server } from '../src/server.ts'

// Tade Server's desk in a real browser at a name of its own: the reworked Add
// to Slack card (`setup-view.js`'s `addToSlack`, over `slack-making.ts`) and
// the Inbox's "Is this you?" row (`for-you-view.js`) — the two views the
// owner-linked-in-Slack work reworked, which no browser had looked at.
//
// Add to Slack is drawn only where the server is reachable (`wizard.ts`) and
// refused unless its origin is https (`slack-making.ts`), and the desk's
// session proofs name the origin the page was served at (`desk.js`'s
// `location.origin` against `serve.ts`'s own) — so this server answers at
// `https://localhost:<port>`, through a proxy that mints a certificate for
// `localhost` (`@tade/web`'s own `certificates.ts`, no dependency) and forwards
// every request and socket to the server's own listener. The browser trusts
// that certificate (`ignoreHTTPSErrors`) and its passkey is Chromium's virtual
// authenticator, as in `browser-desk.ts`. Slack itself is the fake
// (`@tade/integrations-slack/fake`), handed to the server as its Web API, and
// Slack's Allow page is answered by a route, never the network.
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason, exiting 2, where there is no browser:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   TADE_BROWSER=/path/to/chrome node packages/server/scripts/browser-desk-owner.ts
//
// With `TADE_SHOTS=<folder>` it also puts pictures of the card and the row
// there, at a desk's size and a phone's, to be looked at.

const PLAYWRIGHT = process.env.TADE_PLAYWRIGHT ?? 'playwright'
/** A folder to put pictures of the screens in, at a desk and a phone's size. */
const SHOTS = process.env.TADE_SHOTS
const WAIT = 10_000

// The browser's own shapes, as far as this uses them.
interface Page {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  url(): string
  check(selector: string): Promise<void>
  screenshot(opts: { path: string; fullPage?: boolean }): Promise<unknown>
  setViewportSize(size: { width: number; height: number }): Promise<void>
  click(selector: string): Promise<void>
  fill(selector: string, value: string): Promise<void>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  textContent(selector: string): Promise<string | null>
  evaluate<T>(expression: string): Promise<T>
  route(
    url: string,
    answer: (route: {
      fulfill(opts: object): Promise<void>
      request(): { url(): string }
    }) => unknown,
  ): Promise<void>
  on(event: 'pageerror', hear: (error: Error) => void): void
}
interface Context {
  newPage(): Promise<Page>
  newCDPSession(page: Page): Promise<{ send(method: string, params?: object): Promise<unknown> }>
  close(): Promise<void>
}
interface Engine {
  newContext(opts: object): Promise<Context>
  close(): Promise<void>
}

const findings: Finding[] = []
const note = (check: string, ok: boolean, what: string) =>
  findings.push({ check, where: 'server desk', verdict: ok ? 'pass' : 'fail', said: what })

/** Each step in turn: a step that fails is said, and the steps after it are unrun, not passed. */
async function step(check: string, does: () => Promise<string>): Promise<boolean> {
  if (findings.some((one) => one.verdict !== 'pass')) {
    findings.push({
      check,
      where: 'server desk',
      verdict: 'unrun',
      said: 'a step before it failed',
    })
    return false
  }
  try {
    note(check, true, await does())
    return true
  } catch (problem) {
    note(check, false, said(problem))
    // What the page showed when it failed, beside the other pictures.
    if (SHOTS && failedOn !== null)
      await failedOn
        .screenshot({
          path: join(SHOTS, `failed-${check.replace(/\W+/g, '-')}.png`),
          fullPage: true,
        })
        .catch(() => {})
    return false
  }
}

/** The page a failed step is pictured on. */
let failedOn: Page | null = null

async function engine(): Promise<Engine | null> {
  try {
    const loaded = (await import(PLAYWRIGHT)) as {
      chromium: { launch(opts: object): Promise<Engine> }
    }
    const path = process.env.TADE_BROWSER
    return await loaded.chromium.launch({
      headless: true,
      chromiumSandbox: false,
      ...(path === undefined ? {} : { executablePath: path }),
    })
  } catch (problem) {
    findings.push({ check: 'browser', where: '—', verdict: 'unrun', said: said(problem) })
    return null
  }
}

/** A port nobody holds, so the server's origin can be said before it listens. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

/**
 * The desk served at an https name on this machine, as behind Caddy: a
 * certificate for `localhost` minted here, and every request and socket
 * forwarded to the server's own listener. Add to Slack needs an https origin,
 * and the desk's proofs name the origin the page was served at, so the browser
 * must reach it at exactly that name.
 */
async function tlsProxy(target: number): Promise<{ port: number; close: () => Promise<void> }> {
  const now = Date.now()
  const leaf = makeLeaf(makeAuthority('localhost', now), 'localhost', now)
  const http = createHttps({ key: leaf.key, cert: leaf.cert }, (req, res) => {
    const to = httpRequest(
      {
        host: '127.0.0.1',
        port: target,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (from) => {
        res.writeHead(from.statusCode ?? 502, from.headers)
        from.pipe(res)
      },
    )
    to.on('error', () => res.writeHead(502).end())
    req.pipe(to)
  })
  // The desk's socket (`wss://…/v1/link`): the upgrade forwarded whole, then
  // the two ends piped, as Caddy would.
  http.on('upgrade', (req, socket, head) => {
    const to = connect({ host: '127.0.0.1', port: target }, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
      for (const [key, value] of Object.entries(req.headers))
        for (const one of Array.isArray(value) ? value : [value])
          if (one !== undefined) lines.push(`${key}: ${one}`)
      to.write(`${lines.join('\r\n')}\r\n\r\n`)
      if (head.length > 0) to.write(head)
      socket.pipe(to)
      to.pipe(socket)
    })
    to.on('error', () => socket.destroy())
    socket.on('error', () => to.destroy())
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections()
        http.close(() => resolve())
      }),
  }
}

/** A browser of its own — its own IndexedDB, so its own device key — with a passkey nobody presses. */
async function browserOf(made: Engine, errors: string[], trustSelfSigned = false) {
  const context = await made.newContext(trustSelfSigned ? { ignoreHTTPSErrors: true } : {})
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const devtools = await context.newCDPSession(page)
  await devtools.send('WebAuthn.enable')
  const { authenticatorId } = (await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })) as { authenticatorId: string }
  /** How many times the passkey has signed: one more for every press. */
  const presses = async () => {
    const held = (await devtools.send('WebAuthn.getCredentials', { authenticatorId })) as {
      credentials: Array<{ signCount: number }>
    }
    return held.credentials.reduce((sum, one) => sum + one.signCount, 0)
  }
  return { context, page, presses }
}

/** The screen as it is, at a desk's size and a phone's, into `TADE_SHOTS`. */
async function pictures(page: Page, name: string): Promise<void> {
  for (const [size, width, height] of [
    ['desk', 1440, 900],
    ['phone', 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height })
    // The page never scrolls, its main does: as tall as what main holds, so nothing is cut.
    const tall = await page.evaluate<number>("document.querySelector('main')?.scrollHeight ?? 0")
    if (tall > height) await page.setViewportSize({ width, height: tall + 80 })
    await page.screenshot({ path: join(SHOTS ?? '.', `${name}-${size}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** Nothing drawn wider than a phone: the page's own width against the screen's. */
async function sideways(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 })
  const wider = await page.evaluate<number>(
    'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth',
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  if (wider > 1) throw new Error(`${what} is ${wider}px wider than a phone`)
}

async function main(): Promise<void> {
  const made = await engine()
  if (!made) return
  const home = await mkdtemp(join(tmpdir(), 'tade-server-desk-owner-'))
  const fake = await new FakeSlack().start()
  const plain = await freePort()
  const proxy = await tlsProxy(plain)
  // `https://localhost`, not a loopback http origin: reachable, so the card is
  // drawn (`wizard.ts`), and https, so Add to Slack is not refused
  // (`slack-making.ts`). The browser reaches it through the proxy above.
  const origin = `https://localhost:${proxy.port}`
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: plain, host: '127.0.0.1', origin, setup: { slackApi: fake.api } },
  })
  const errors: string[] = []
  const browser = await browserOf(made, errors, true)
  const page = browser.page
  try {
    failedOn = page
    const shows = (text: string) => page.waitForSelector(`text=${text}`, { timeout: WAIT })
    const linked = () =>
      page
        .waitForSelector('#state.is-open', { state: 'attached', timeout: WAIT })
        .then(() => 'linked')
    const config = () => readFile(join(home, 'config.yaml'), 'utf8').catch(() => '')
    const owner = () => server.users.users.find((one) => one.id === server.owner)

    await step('setup at a name', async () => {
      await page.goto((await readFile(setupPath(home), 'utf8')).trim())
      await page.click('text=Make my passkey')
      // Signed in by the same press, onto Setup's board, at the https name.
      await linked()
      await page.waitForSelector('[data-screen="board"]', { timeout: WAIT })
      if (!page.url().startsWith(origin)) throw new Error(`the desk is at ${page.url()}`)
      return 'the owner’s passkey made at the https name, this browser signed in by it, and Setup’s board open'
    })

    /** Where Slack's Allow sent the browser back, kept to ask again. */
    let returned = ''

    await step('slack, added in one press', async () => {
      await page.goto(`${origin}/?v=setup&s=slack`)
      await linked()
      await page.waitForSelector('[data-screen="slack"]', { timeout: WAIT })
      // The reworked card, above the steps by hand: one token, then Allow.
      await page.waitForSelector('[data-slack="add"] input[name="slack.configuration"]', {
        timeout: WAIT,
      })
      await shows('Make Tade’s own Slack app in your workspace')
      await page.waitForSelector('[data-slack="add"] >> button:has-text("Add to Slack")', {
        timeout: WAIT,
      })
      await shows('Or by hand')
      // Slack's own Allow page, answered here, never the network: the code the
      // fake will exchange, sent back to where the manifest says to return.
      await page.route('https://slack.com/**', async (route) => {
        const url = new URL(route.request().url())
        const back = new URL(url.searchParams.get('redirect_uri') ?? origin)
        back.searchParams.set('code', fake.allow(url.searchParams.get('client_id') ?? '', PERSON))
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        returned = String(back)
        await route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><title>Slack</title><body><a id="allow" href="${returned}">Allow</a></body>`,
        })
      })
      await page.fill('input[name="slack.configuration"]', fake.configuration)
      await page.fill('input[name="slack.refresh"]', [...fake.refreshes][0] ?? '')
      const before = await browser.presses()
      await page.click('[data-slack="add"] >> button:has-text("Add to Slack")')
      // Slack's page, then Allow, which sends the browser back to the desk.
      await page.waitForSelector('#allow', { timeout: WAIT })
      await page.click('#allow')
      await page.waitForSelector('[data-slack="allowed"]', { timeout: WAIT })
      await shows('✓ Slack works in Fake workspace. Nothing restarted.')
      await shows('You are linked as yourself: what you ask in Slack comes in as you')
      await shows('Tade said hello in your DM')
      await shows('Buttons: not yet proved — press one in Slack')
      if ((await browser.presses()) !== before) throw new Error('the passkey was asked for a write')
      // What Slack handed back is kept, and never drawn.
      const written = await config()
      for (const kept of [
        `slack_token: ${fake.bot}`,
        `slack_signing_secret: ${fake.made[0]?.signing ?? ''}`,
        `slack_client_id: ${fake.made[0]?.client ?? ''}`,
      ])
        if (!written.includes(kept)) throw new Error(`not kept: ${kept.split(':')[0]}`)
      const drawn = (await page.textContent('main')) ?? ''
      for (const secret of [fake.bot, fake.made[0]?.signing ?? '', fake.made[0]?.secret ?? ''])
        if (secret !== '' && drawn.includes(secret)) throw new Error('a key’s value is on the page')
      // Linked as themselves: whoever pressed Allow, to whoever pressed Add.
      if (!(owner()?.linked ?? []).includes(`slack:${TEAM}:${PERSON}`))
        throw new Error('the owner is not linked as themselves')
      for (const method of [
        'apps.manifest.create',
        'oauth.v2.access',
        'auth.test',
        'conversations.open',
        'chat.postMessage',
      ])
        if (!fake.seen.some((one) => one.method === method))
          throw new Error(`Slack was never asked ${method}`)
      await sideways(page, 'the allowed card')
      if (SHOTS) await pictures(page, 'slack-added')
      return 'one token pasted, Add to Slack pressed, Slack’s Allow answered and returned to, the card saying it works, linked as yourself and hello said in the DM, every secret kept and none drawn, no passkey asked'
    })

    await step('slack, returned again', async () => {
      // A reload of the return asks again with the same code and is answered
      // the same, and Slack is not asked again (`slack-making.ts`).
      const exchanged = fake.seen.filter((one) => one.method === 'oauth.v2.access').length
      await page.goto(returned)
      await page.waitForSelector('[data-slack="allowed"]', { timeout: WAIT })
      await shows('✓ Slack works in Fake workspace. Nothing restarted.')
      if (fake.seen.filter((one) => one.method === 'oauth.v2.access').length !== exchanged)
        throw new Error('Slack was asked to exchange the same code twice')
      return 'the same return a second time answered the same, and Slack not asked again'
    })

    await step('slack, made and fixed', async () => {
      // Made here and a refresh token kept: on a fresh load the card is the
      // made one, and one press sets the app to this server's manifest again.
      await page.goto(`${origin}/?v=setup&s=slack`)
      await linked()
      await page.waitForSelector('[data-slack="made"]', { timeout: WAIT })
      await shows('Fix my app')
      const before = await browser.presses()
      await page.click('[data-slack="made"] >> button:has-text("Fix my app")')
      await shows('Fixed: Slack has this server’s address, events and buttons again.')
      if ((await browser.presses()) !== before) throw new Error('the passkey was asked for a write')
      for (const method of ['tooling.tokens.rotate', 'apps.manifest.update'])
        if (!fake.seen.some((one) => one.method === method))
          throw new Error(`Slack was never asked ${method}`)
      await sideways(page, 'the made card')
      if (SHOTS) await pictures(page, 'slack-made')
      return 'the made card on a fresh load, Fix my app pressed, the refresh token rotated and the manifest set again, no passkey asked'
    })

    await step('the inbox asks who', async () => {
      // Somebody nobody is linked to speaks on a platform of its own: the owner
      // is asked once, on the desk, whether the account is them.
      const platform = new ScriptedIntegration()
      platform.people.set('P9', 'Bea')
      await server.surfaces.add(platform)
      platform.direct('hi — is anybody there?', 'P9')
      const until = Date.now() + WAIT
      while (server.surfaces.waiting(server.owner).length === 0) {
        if (Date.now() > until) throw new Error('the question never reached the desk')
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      const [waiting] = server.surfaces.waiting(server.owner)
      if (
        waiting?.kind !== 'identity' ||
        waiting.name !== 'Bea' ||
        waiting.workspace !== 'Scripted'
      )
        throw new Error(`the question came as ${JSON.stringify(waiting)}`)
      await page.goto(`${origin}/`)
      await linked()
      const row = '[data-proposal]'
      // The row as the rework drew it: the question as a question, and its two presses.
      await page.waitForSelector(`${row}:has-text("Is Bea in Scripted you?")`, { timeout: WAIT })
      await page.waitForSelector(`${row}:has-text("is this you?")`, { timeout: WAIT })
      await page.waitForSelector(`${row}:has-text("“hi — is anybody there?”")`, { timeout: WAIT })
      await page.waitForSelector(`${row} >> button:has-text("Yes, it’s me")`, { timeout: WAIT })
      await page.waitForSelector(`${row} >> button:has-text("Not me")`, { timeout: WAIT })
      await sideways(page, 'the “is this you?” row')
      if (SHOTS) await pictures(page, 'inbox-is-this-you')
      const before = await browser.presses()
      await page.click(`${row} >> button:has-text("Yes, it’s me")`)
      // Answered: the account linked to the owner, and the row gone.
      await page.waitForSelector(row, { state: 'detached', timeout: WAIT })
      if ((await browser.presses()) !== before) throw new Error('the passkey was asked for a write')
      if (!(owner()?.linked ?? []).includes('scripted:P9'))
        throw new Error('the account is not linked to the owner')
      return 'the row asking “Is Bea in Scripted you?” with its two presses and their first line, Yes pressed, the account linked to the owner and the row gone, no passkey asked'
    })

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    await browser.context.close().catch(() => {})
    await server.close().catch(() => {})
    await fake.stop().catch(() => {})
    await proxy.close().catch(() => {})
    await made.close().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => note('run', false, said(problem)))
const worst = worstOf(findings)
for (const one of findings)
  console.log(`${one.verdict.toUpperCase().padEnd(5)} ${one.check}: ${one.said}`)
console.log(
  worst === 'pass'
    ? 'PASSED: the reworked Slack card and the “is this you?” row did what they are for in a real browser.'
    : worst === 'fail'
      ? 'FAILED: see above.'
      : 'UNRUN: no browser here, so nothing was asked — this is not a pass.',
)
process.exit(exitFor(worst))
