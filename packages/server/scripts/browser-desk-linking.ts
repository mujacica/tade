import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer as createHttp, type Server as HttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Ephemeral, FakeSlack, PERSON, STRANGER, TEAM } from '@tade/integrations-slack/fake'

/** Cy, whom the owner invited at the address Slack verified for her. */
const CY = 'U0FAKECY03'

import { exitFor, type Finding, said, worstOf } from '../../web/test/browser-plan.ts'
import { setupPath } from '../src/desk.ts'
import { githubConnect, linearConnect } from '../src/link-github.ts'
import type { LinkProvider } from '../src/link-providers.ts'
import { slackOpenId } from '../src/link-slack.ts'
import { Server } from '../src/server.ts'

// Linking accounts on a Tade Server, in a real browser, end to end, and pictured
// (`TADE_SHOTS`) at a phone's width and a desk's, light and dark: what the
// done-gate is shown when linking changes, because the laptop's away view never
// draws it.
//
// A team's server with Slack as the fake (`@tade/integrations-slack/fake`):
//
// 1. Amir, the owner, writes to Tade in Slack. Nobody here is linked to his
//    Slack account, so he is shown a private **Link your account** card; its
//    button opens the link page (`link-account.js`), Sign in with Slack is
//    answered by the fake's own `openid.connect.token`, and the page says
//    **Linked** after one press. His App Home is then **Your accounts**, with Connect GitHub and
//    Connect Linear.
// 2. He presses Connect GitHub and Connect Linear from You › Accounts on the
//    desk; each service's sign-in is a stand-in answering as its documented
//    shape, and each lands back on **Linked**. His App Home ticks all three.
// 3. Cy, invited by the owner at the address Slack verified for her, writes to
//    Tade and is linked by herself: no card, no page, one line, her answer.
// 4. Bea, whom nobody here knows, writes too. Her card carries **Request
//    access**; she presses it, and every admin is asked in their Inbox. The
//    owner's Approve sends her a `/join` link, which she takes up in a browser
//    of her own with a passkey of her own, her Slack account linked as she does.
//
// Slack's own screens (a card, the App Home) are drawn here from what the fake
// was sent — its blocks' words and buttons — in a plain page, because nothing
// but Slack draws Slack. The admin's question in the away view's Inbox is
// pictured by `packages/web/scripts/browser-desk.ts` (`access-request`).
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason, exiting 2, where there is no browser:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   TADE_SHOTS=/tmp/shots node packages/server/scripts/browser-desk-linking.ts

const PLAYWRIGHT = process.env.TADE_PLAYWRIGHT ?? 'playwright'
/** A folder to put pictures of every screen in. */
const SHOTS = process.env.TADE_SHOTS
const WAIT = 10_000

// The browser's own shapes, as far as this uses them.
interface Page {
  goto(url: string): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
  url(): string
  setContent(html: string): Promise<void>
  screenshot(opts: { path: string; fullPage?: boolean; timeout?: number }): Promise<unknown>
  setViewportSize(size: { width: number; height: number }): Promise<void>
  emulateMedia(media: { colorScheme: 'light' | 'dark' }): Promise<void>
  click(selector: string): Promise<void>
  fill(selector: string, value: string): Promise<void>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  waitForURL(url: (url: URL) => boolean, opts?: object): Promise<unknown>
  textContent(selector: string): Promise<string | null>
  evaluate<T>(expression: string): Promise<T>
  route(
    url: string,
    answer: (route: {
      request(): { url(): string }
      fulfill(opts: object): Promise<void>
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
  findings.push({ check, where: 'linking', verdict: ok ? 'pass' : 'fail', said: what })

/** The page a failed step is pictured on. */
let failedOn: Page | null = null

/** Each step in turn: a step that fails is said, and the steps after it are unrun, not passed. */
async function step(check: string, does: () => Promise<string>): Promise<boolean> {
  if (findings.some((one) => one.verdict !== 'pass')) {
    findings.push({ check, where: 'linking', verdict: 'unrun', said: 'a step before it failed' })
    return false
  }
  try {
    note(check, true, await does())
    return true
  } catch (problem) {
    note(check, false, said(problem))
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

/** A browser of its own — its own device key — with a passkey nobody presses. */
async function browserOf(made: Engine, errors: string[]) {
  const context = await made.newContext({})
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const devtools = await context.newCDPSession(page)
  await devtools.send('WebAuthn.enable')
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  return { context, page }
}

/**
 * The screen as it is, at a desk's width and a phone's, in light and in dark,
 * into `TADE_SHOTS` as `linking-<name>-<size>-<theme>.png`, the names the
 * done-gate reads a screen and a size out of.
 */
async function pictures(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  try {
    await picturesNow(page, name)
  } catch {
    // A page still settling from a sign-in's redirects is pictured once it has.
    await page.waitForTimeout(1_000)
    await picturesNow(page, name)
  }
}

async function picturesNow(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    for (const [size, width, height] of [
      ['phone', 390, 844],
      ['desk', 1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height })
      const tall = await page.evaluate<number>(
        "Math.max(document.querySelector('main')?.scrollHeight ?? 0, document.body.scrollHeight)",
      )
      if (tall > height) await page.setViewportSize({ width, height: tall + 40 })
      // A capture after a sign-in's redirects waited out its time now and then where a
      // full-page one of the same page did not: the one tried again as the other.
      const path = join(SHOTS, `linking-${name}-${size}-${theme}.png`)
      await page
        .screenshot({ path, timeout: WAIT })
        .catch(() => page.screenshot({ path, fullPage: true, timeout: WAIT }))
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** Nothing drawn wider than a phone. */
async function sideways(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 })
  const wider = await page.evaluate<number>(
    'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth',
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  if (wider > 1) throw new Error(`${what} is ${wider}px wider than a phone`)
}

const escaped = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  )

/** Slack's mrkdwn as far as Tade's cards use it: `*bold*` and line breaks. */
const mrkdwn = (text: string) =>
  escaped(text)
    .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>')

/** A plain page standing in for Slack's own drawing of what Tade sent: words and buttons, nothing else. */
function slackPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)}</title><style>
:root { color-scheme: light dark; --bg: #fff; --ink: #1d1c1d; --dim: #616061; --line: #dddddd; --primary: #007a5a; }
@media (prefers-color-scheme: dark) { :root { --bg: #1a1d21; --ink: #d1d2d3; --dim: #9a9b9e; --line: #35373b; --primary: #148567; } }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.47 -apple-system, "Segoe UI", sans-serif; }
main { max-width: 760px; margin: 0 auto; padding: 20px 16px; }
.head { color: var(--dim); font-size: 13px; border-bottom: 1px solid var(--line); padding-bottom: 8px; margin-bottom: 16px; }
.msg { display: grid; grid-template-columns: 36px 1fr; gap: 8px; margin: 12px 0; }
.av { width: 36px; height: 36px; border-radius: 6px; background: #f5a623; }
.who { font-weight: 700; } .only { color: var(--dim); font-size: 13px; }
.btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.btn { border: 1px solid var(--line); border-radius: 4px; padding: 6px 12px; font-weight: 700; background: transparent; color: var(--ink); min-height: 36px; }
.btn.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
h1 { font-size: 22px; margin: 0 0 12px; }
.row { border-bottom: 1px solid var(--line); padding: 12px 0; }
</style></head><body><main><div class="head">${escaped(title)} — drawn from what Tade sent the fake Slack</div>${body}</main></body></html>`
}

/** A private card as Slack draws one: who it is from, that only you see it, its words and buttons. */
function cardHtml(you: string, said: { text: string; buttons: { label: string; url?: string }[] }) {
  const buttons = said.buttons
    .map(
      (one, at) =>
        `<button class="btn${at === 0 ? ' primary' : ''}" type="button">${escaped(one.label)}</button>`,
    )
    .join('')
  return `<div class="msg"><div class="av" aria-hidden="true"></div><div><div><span class="who">Tade</span> <span class="only">Only visible to you, ${escaped(you)}</span></div><div>${mrkdwn(said.text)}</div>${buttons ? `<div class="btns">${buttons}</div>` : ''}</div></div>`
}

/** The App Home Tade published (`views.publish`), as Slack draws its blocks. */
function homeHtml(view: Record<string, unknown> | undefined): string {
  const blocks = (view?.blocks ?? []) as Array<Record<string, unknown>>
  let out = ''
  for (const block of blocks) {
    const text = String((block.text as { text?: unknown } | undefined)?.text ?? '')
    if (block.type === 'header') out += `<h1>${escaped(text)}</h1>`
    else if (block.type === 'section') out += `<div class="row">${mrkdwn(text)}</div>`
    else if (block.type === 'actions') {
      const elements = (block.elements ?? []) as Array<{ text?: { text?: string }; style?: string }>
      out += `<div class="btns">${elements
        .map(
          (one) =>
            `<button class="btn${one.style === 'primary' ? ' primary' : ''}" type="button">${escaped(one.text?.text ?? '')}</button>`,
        )
        .join('')}</div>`
    }
  }
  return out
}

/** GitHub's and Linear's token and user endpoints, as a sign-in asks them, and their authorize pages. */
async function servicesStandIn() {
  const http: HttpServer = createHttp((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    req.on('end', () => {
      const send = (value: unknown, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      const url = new URL(req.url ?? '/', 'http://here')
      // Each authorize page sends the browser straight back, as Allow would: the code it hands out.
      if (url.pathname === '/github/authorize' || url.pathname === '/linear/authorize') {
        const back = new URL(url.searchParams.get('redirect_uri') ?? '')
        back.searchParams.set('code', 'good')
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        res.writeHead(302, { location: String(back) }).end()
        return
      }
      if (url.pathname === '/github/token')
        return send(
          body.includes('"code":"good"')
            ? { access_token: 'ghu_short', token_type: 'bearer' }
            : { error: 'bad_verification_code' },
        )
      if (url.pathname === '/github/user')
        return req.headers.authorization === 'Bearer ghu_short'
          ? send({ login: 'amir-gh', id: 7 })
          : send({}, 401)
      if (url.pathname === '/linear/token')
        return new URLSearchParams(body).get('code') === 'good'
          ? send({ access_token: 'lin_user', token_type: 'Bearer' })
          : send({ error: 'invalid_grant' }, 400)
      if (url.pathname === '/linear/graphql')
        return send({ data: { viewer: { id: 'usr-amir', organization: { id: 'org-acme' } } } })
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', () => resolve()))
  const address = http.address()
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  return { base, close: () => new Promise<void>((resolve) => http.close(() => resolve())) }
}

/** Waits for what `ready` answers, in steps, or throws naming it. */
async function until<T>(what: string, ready: () => T | null | undefined | false): Promise<T> {
  const by = Date.now() + WAIT
  for (;;) {
    const got = ready()
    if (got) return got
    if (Date.now() > by) throw new Error(`${what} never came`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

async function main(): Promise<void> {
  const made = await engine()
  if (!made) return
  const home = await mkdtemp(join(tmpdir(), 'tade-server-linking-'))
  const fake = await new FakeSlack().start()
  const services = await servicesStandIn()
  const port = await freePort()
  // `localhost`, not `127.0.0.1`: a passkey's relying party is a domain.
  const origin = `http://localhost:${port}`
  // The Slack app the server made with Add to Slack, as the fake knows it.
  const app = { client: `${TEAM}.c11e47`, secret: 'shh-client-secret' }
  fake.made.push({
    app: 'A0MADE0001',
    manifest: {},
    client: app.client,
    secret: app.secret,
    signing: 's',
  })
  const keys: Record<string, string> = {
    'extensions.intake.slack_client_id': app.client,
    'extensions.intake.slack_client_secret': app.secret,
    'extensions.intake.github_app_client_id': 'Iv1.client',
    'extensions.intake.github_app_client_secret': 'gh-client-secret',
    'extensions.intake.linear_agent_client_id': 'lin-client',
    'extensions.intake.linear_agent_client_secret': 'lin-secret',
  }
  const ctx = { origin: () => origin, secret: async (path: string) => keys[path] ?? null, fetch }
  // Sign in with Slack begins at Slack's own page, which the browser is answered at by a route.
  const providers: LinkProvider[] = [
    slackOpenId(ctx, { api: fake.api, authorize: `${origin}/__slack/authorize` }),
    githubConnect(ctx, {
      authorize: `${services.base}/github/authorize`,
      token: `${services.base}/github/token`,
      api: `${services.base}/github`,
    }),
    linearConnect(ctx, {
      authorize: `${services.base}/linear/authorize`,
      token: `${services.base}/linear/token`,
      api: `${services.base}/linear/graphql`,
    }),
  ]
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port, host: '127.0.0.1', origin },
    links: { providers },
  })
  const errors: string[] = []
  const owner = await browserOf(made, errors)
  const page = owner.page
  /** The card shown to `user` alone, newest first, once there is one. */
  const cardFor = (user: string, text: string) =>
    until(`the card “${text}” to ${user}`, () =>
      [...fake.ephemerals].reverse().find((one) => one.user === user && one.text.includes(text)),
    )
  const linkOf = (card: Ephemeral) => {
    const url = card.buttons.find((one) => one.url)?.url
    if (!url) throw new Error('the card has no link button')
    return url
  }
  const amir = () => server.users.users.find((one) => one.id === server.owner)
  try {
    failedOn = page
    const shows = (text: string, on: Page = page) =>
      on.waitForSelector(`text=${text}`, { timeout: WAIT })

    await step('the owner’s passkey', async () => {
      await page.goto((await readFile(setupPath(home), 'utf8')).trim())
      await page.click('text=Make my passkey')
      await page.waitForSelector('[data-screen="board"]', { timeout: WAIT })
      await server.team.setMode(server.owner, 'team')
      await server.surfaces.add(fake.integration())
      return 'the owner’s passkey made, this browser signed in by it, and the server a team’s'
    })

    await step('a Link card in Slack', async () => {
      fake.dm('is main green?')
      const card = await cardFor(PERSON, 'Link your Slack account')
      const labels = card.buttons.map((one) => one.label)
      if (labels[0] !== 'Link your account')
        throw new Error(`the card's buttons are ${labels.join(', ')}`)
      await page.setContent(slackPage('Slack · DM with Tade', cardHtml('Amir', card)))
      await sideways(page, 'the Link card')
      await pictures(page, 'slack-card')
      return `a private card to Amir alone: “${card.text.split('\n')[0]}”, with ${labels.join(' and ')}`
    })

    await step('the link page links Slack', async () => {
      const card = await cardFor(PERSON, 'Link your Slack account')
      // Slack's sign-in page, answered here: the fake's code, sent back to where Tade said.
      await page.route(`${origin}/__slack/authorize**`, async (route) => {
        const url = new URL(route.request().url())
        const back = new URL(url.searchParams.get('redirect_uri') ?? origin)
        back.searchParams.set('code', fake.signIn(app.client, url.searchParams.get('nonce') ?? ''))
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        await route.fulfill({ status: 302, headers: { location: String(back) } })
      })
      await page.goto(linkOf(card))
      await shows('Link Amir in Fake workspace')
      await page.waitForSelector('button:has-text("Link my account")', { timeout: WAIT })
      // One title and one press: nothing to read before it.
      const paragraphs = await page.evaluate<number>(
        "document.querySelectorAll('main p:not(:empty)').length",
      )
      if (paragraphs > 0)
        throw new Error(`the link page asks them to read ${paragraphs} paragraph(s)`)
      await sideways(page, 'the link page')
      await pictures(page, 'page-slack')
      await page.click('button:has-text("Link my account")')
      await shows('Linked')
      await pictures(page, 'linked-slack')
      if (!(amir()?.linked ?? []).includes(`slack:${TEAM}:${PERSON}`))
        throw new Error('Amir is not linked to his Slack account')
      if (amir()?.email !== 'amir@example.test')
        throw new Error('the address Slack verified for Amir was not kept')
      return 'the button opened the link page, one press, Sign in with Slack answered by the fake, Linked, the account his and the address Slack verified kept'
    })

    await step('the App Home lists the rest', async () => {
      fake.openHome(PERSON)
      const view = await until('the App Home', () => {
        const one = fake.homes.get(PERSON)
        return one && JSON.stringify(one).includes('Connect GitHub') ? one : null
      })
      const said = JSON.stringify(view)
      for (const want of ['Your accounts', 'Linked to', 'Connect GitHub', 'Connect Linear'])
        if (!said.includes(want)) throw new Error(`the App Home does not say ${want}`)
      await page.setContent(slackPage('Slack · Tade › Home', homeHtml(view)))
      await pictures(page, 'slack-home')
      return 'Your accounts: linked to him on this server, with Connect GitHub and Connect Linear'
    })

    for (const [service, provider] of [
      ['GitHub', 'github'],
      ['Linear', 'linear'],
    ] as const) {
      await step(`Connect ${service} from You`, async () => {
        await page.goto(`${origin}/you`)
        const press = `button[data-act="connect"]:has-text("Connect ${service}")`
        await page.waitForSelector(press, { timeout: WAIT })
        if (provider === 'github') {
          await sideways(page, 'You › Accounts')
          await pictures(page, 'you-accounts')
        }
        await page.click(press)
        await page.waitForSelector(`main button.primary:has-text("Connect ${service}")`, {
          timeout: WAIT,
        })
        await pictures(page, `page-${provider}`)
        await page.click(`main button.primary:has-text("Connect ${service}")`)
        await shows('Linked')
        if (!(amir()?.linked ?? []).some((one) => one.startsWith(`${provider}:`)))
          throw new Error(`Amir has no ${service} account linked`)
        return `Connect ${service} on You, its sign-in answered by the stand-in, back on Linked, the account his`
      })
    }

    await step('every account ticked', async () => {
      await page.goto(`${origin}/you`)
      await page.waitForSelector('text=amir-gh', { timeout: WAIT })
      await pictures(page, 'you-linked')
      fake.openHome(PERSON)
      const view = await until('the App Home again', () => {
        const one = JSON.stringify(fake.homes.get(PERSON) ?? {})
        return one.includes('amir-gh') && one.includes('Linear: ') && !one.includes('Connect')
          ? fake.homes.get(PERSON)
          : null
      })
      await page.setContent(slackPage('Slack · Tade › Home', homeHtml(view)))
      await pictures(page, 'slack-home-linked')
      return 'You › Accounts and the App Home both list Slack, GitHub and Linear linked, and no Connect left'
    })

    await step('somebody invited at her address is linked by herself', async () => {
      // Cy, invited by the owner at the address Slack verified for her: no card, no page.
      fake.users.set(CY, { name: 'Cy', team: TEAM, email: 'cy@example.test' })
      await server.team
        .invite(server.owner, { role: 'member', email: 'cy@example.test' })
        .then((made) => server.team.accept(made.secret))
      fake.dm('what is running?', { user: CY })
      const told = await until('the line to Cy', () =>
        (fake.messages.get(fake.dmWith(CY)) ?? []).find((one) =>
          one.text.includes('verified address'),
        ),
      )
      if (fake.ephemerals.some((one) => one.user === CY))
        throw new Error('Cy was shown a Link card though her address was vouched for')
      const cy = server.users.users.find((one) =>
        (one.linked ?? []).includes(`slack:${TEAM}:${CY}`),
      )
      if (!cy) throw new Error('Cy is not linked to her Slack account')
      const dm = `<div class="msg"><div class="av" aria-hidden="true"></div><div><div><span class="who">Cy</span></div><div>what is running?</div></div></div>${cardHtml('Cy', { text: told.text, buttons: [] }).replace(/<span class="only">[^<]*<\/span>/, '')}`
      await page.setContent(slackPage('Slack · DM with Tade', dm))
      await sideways(page, 'the automatic link')
      await pictures(page, 'slack-linked-by-address')
      return `Cy wrote to Tade and was linked as ${cy.id} by the address Slack verified, with no card: “${told.text}”`
    })

    await step('somebody nobody knows asks for access', async () => {
      fake.dm('can you look at the refund bug?', { user: STRANGER })
      const card = await cardFor(STRANGER, 'Link your Slack account')
      const labels = card.buttons.map((one) => one.label)
      if (!labels.includes('Request access'))
        throw new Error(`Bea's card has only ${labels.join(', ')}`)
      await page.setContent(slackPage('Slack · DM with Tade', cardHtml('Bea', card)))
      await pictures(page, 'slack-card-access')
      const access = card.buttons.find((one) => one.label === 'Request access')
      fake.pressEphemeral(card, access?.value ?? '')
      const told = await cardFor(STRANGER, 'Asked: an admin')
      await page.setContent(slackPage('Slack · DM with Tade', cardHtml('Bea', told)))
      await pictures(page, 'slack-access-asked')
      return `Bea's card carries ${labels.join(' and ')}; Request access pressed, and she is told “${told.text}”`
    })

    await step('the owner approves, and Bea joins', async () => {
      const asked = await (async () => {
        const by = Date.now() + WAIT
        for (;;) {
          const lines = await server.journal.read({ types: ['question_asked'] })
          const mine = lines.find(
            (one) => one.for === server.owner && String(one.detail.id).includes('access-'),
          )
          if (mine) return mine
          if (Date.now() > by) throw new Error('the owner was never asked')
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      })()
      // The owner's answer, as their own Tade writes it from the Inbox's Approve.
      await server.append({
        type: 'question_answered',
        actor: server.owner,
        for: server.owner,
        detail: { id: asked.detail.id, answer: 'Approve', picked: 0, by: 'person' },
      })
      const sent = await until('her /join link', () => {
        const dm = fake.messages.get(fake.dmWith(STRANGER)) ?? []
        return dm.find((one) => one.text.includes('/join#i='))
      })
      const join = /(\S+\/join#i=\S+)/.exec(sent.text)?.[1]?.replace(/[>)|].*$/, '') ?? ''
      const bea = await browserOf(made, errors)
      failedOn = bea.page
      await bea.page.goto(join.replace(/^https?:\/\/[^/]+/, origin))
      await bea.page.waitForSelector('button:has-text("Make my passkey and join")', {
        timeout: WAIT,
      })
      await sideways(bea.page, 'the join page')
      await pictures(bea.page, 'join')
      await bea.page.click('button:has-text("Make my passkey and join")')
      await bea.page.waitForURL((url) => url.pathname === '/', { timeout: WAIT })
      const joined = server.users.users.find((one) =>
        (one.linked ?? []).includes(`slack:${TEAM}:${STRANGER}`),
      )
      if (!joined) throw new Error('Bea joined with no Slack account linked')
      await bea.context.close()
      failedOn = page
      return `the owner's Approve sent Bea a /join link in her own DM; she made a passkey and joined as ${joined.role}, her Slack account linked`
    })

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    await owner.context.close().catch(() => {})
    await server.close().catch(() => {})
    await fake.stop().catch(() => {})
    await services.close().catch(() => {})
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
    ? 'PASSED: a person linked Slack, GitHub and Linear, and an admin let somebody in, in a real browser.'
    : worst === 'fail'
      ? 'FAILED: see above.'
      : 'UNRUN: no browser here, so nothing was asked — this is not a pass.',
)
process.exit(exitFor(worst))
