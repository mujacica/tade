import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttp, type Server as HttpServer } from 'node:http'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadConfig, parseSetting, settingsOf, writeSetting } from '@tade/core'
import { taskDir } from '@tade/core/home'
import type { Forge } from '@tade/forges-core'
import { LinkClient } from '@tade/protocol/client'
import type { Glance } from '@tade/protocol/glance'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import type { NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { exitFor, type Finding, said, worstOf } from '../../web/test/browser-plan.ts'
import { setupPath } from '../src/desk.ts'
import { keysPath, writeNodeKey } from '../src/node-keys.ts'
import { boxFor } from '../src/nodes.ts'
import { Server } from '../src/server.ts'
import { type SignInAsk, SignIns } from '../src/sign-in.ts'

// Tade Server's desk (`src/desk/desk.js`), in a real browser, end to end: the
// owner's passkey made at `/setup`, which signs this browser in by the same
// press — its own device key made by WebCrypto and kept in IndexedDB — onto
// Setup's welcome; the desk again after a reload with nothing asked; For you —
// the "Set up your server" card, what asks the person, what failed and what is
// set aside, filtered by project in the address, a Deny pressed and answered
// under its row, and a project's queue in order; something said and read back
// over `tade/1`; a device's code approved at `/link`, one act pressed at
// `/prove`, that device revoked under Devices; and the guided Setup walked
// (`setup-view.js`) — Node (the line that links one, and a look saying why none is), Models (a key refused and explained, then kept, then a
// subscription signed in to in a box after a refusal), GitHub (an App made
// through GitHub's two return pages, each landing back on step 3, and a return
// that comes twice answered as made with GitHub asked once), Address (the
// tunnel form and Cloudflare's refusal), Apps (Slack over Socket Mode, the
// apps that need a name locked), Extras, the restart bar, the checklist with
// the node first, and For you saying a node holds Setup up and its "Finish
// setup" opening the next step, and each project's environment under the
// checklist — a row per project in its state, Work it out pressed on one with
// none, and a blueprint card per proposal drawn as a diff, one dismissed and
// one applied; then Settings (`settings-view.js`) — read off
// config.yaml with nothing writable while the server's own Tade is not
// running, found by a word, no key's value on the page — and, once a Tade
// holds it, `boxes.allow` changed with the passkey and read back. Every write
// is checked to have pressed the passkey exactly once. Last, a task's page
// (`shown-view.js`): its preview opened from Open into a tab of its own at its
// own host, signed in by the one-time entry and showing the box's dev server,
// then closed; its recording's screenshot shown, its video played and its
// trace saved, each fetched with the session as a `blob:` address.
//
// GitHub and the model provider are stand-ins answering as their documented
// shapes do — a local server that sends the browser back as the manifest flow
// does, and a fetch that takes one key — so no real app, account or key.
//
// `test/link.test.ts` holds the server's HTTP ceremonies with a soft
// authenticator and checks the page is served; what only a browser answers —
// `navigator.credentials`, IndexedDB, a non-extractable key signing a session,
// the page's own wiring of all of it — is asked here. The passkey is Chromium's
// virtual authenticator (DevTools' `WebAuthn` domain), so nobody presses anything.
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason, exiting 2, where there is no browser:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   TADE_BROWSER=/path/to/chrome node packages/server/scripts/browser-desk.ts
//
// With `TADE_SHOTS=<folder>` it also puts pictures of every Setup screen, For
// you, a project, History, Tasks, Devices and Settings there, at a desk's size and a phone's, to
// be looked at.

const PLAYWRIGHT = process.env.TADE_PLAYWRIGHT ?? 'playwright'
/** A folder to put pictures of every screen in, at a desk and a phone's size. */
const SHOTS = process.env.TADE_SHOTS
const WAIT = 10_000

// The browser's own shapes, as far as this uses them.
interface Page {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  goBack(): Promise<unknown>
  url(): string
  check(selector: string): Promise<void>
  screenshot(opts: { path: string; fullPage?: boolean }): Promise<unknown>
  setViewportSize(size: { width: number; height: number }): Promise<void>
  click(selector: string): Promise<void>
  selectOption(selector: string, value: string): Promise<unknown>
  fill(selector: string, value: string): Promise<void>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  textContent(selector: string): Promise<string | null>
  isDisabled(selector: string): Promise<boolean>
  inputValue(selector: string): Promise<string>
  evaluate<T>(expression: string): Promise<T>
  route(
    url: string,
    answer: (route: { fulfill(opts: object): Promise<void> }) => unknown,
  ): Promise<void>
  unroute(url: string): Promise<void>
  keyboard: { press(key: string): Promise<void> }
  waitForEvent(event: 'popup', opts?: object): Promise<Page>
  waitForEvent(event: 'download', opts?: object): Promise<{ suggestedFilename(): string }>
  close(): Promise<void>
  on(event: 'pageerror', hear: (error: Error) => void): void
  on(event: 'request', hear: (request: { method(): string; url(): string }) => void): void
}
interface Context {
  newPage(): Promise<Page>
  newCDPSession(page: Page): Promise<{ send(method: string, params?: object): Promise<unknown> }>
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

/**
 * GitHub's App manifest flow as the browser meets it: the form is posted to
 * it, and it sends the browser back to the manifest's `redirect_url` with a
 * code and the word it was given; installing sends it to the `setup_url`. The
 * forge on the server's side exchanges that one code, once, for a fake App.
 */
async function githubStandIn() {
  const port = await freePort()
  const at = `http://127.0.0.1:${port}`
  let installed = ''
  /** Where it last sent the browser back to, code and word included. */
  let sentBack = ''
  const codes = new Set(['code-1'])
  const http = createHttp((req, res) => {
    const url = new URL(req.url ?? '/', at)
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    req.on('end', () => {
      if (req.method === 'POST' && url.pathname === '/settings/apps/new') {
        const manifest = JSON.parse(new URLSearchParams(body).get('manifest') ?? '{}') as {
          redirect_url?: string
        }
        const back = new URL(manifest.redirect_url ?? '')
        back.searchParams.set('code', 'code-1')
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        sentBack = String(back)
        res.writeHead(302, { location: String(back) }).end()
        return
      }
      if (url.pathname === '/apps/tade-next/installations/new' && installed !== '') {
        res
          .writeHead(302, { location: `${installed}?installation_id=1&setup_action=install` })
          .end()
        return
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => http.listen(port, '127.0.0.1', resolve))
  const forge = {
    capabilities: { apps: true },
    appForm(want: { state: string; made: string; installed: string; name: string }) {
      installed = want.installed
      return {
        url: `${at}/settings/apps/new?state=${want.state}`,
        fields: { manifest: JSON.stringify({ name: want.name, redirect_url: want.made }) },
        asks: [{ what: 'Contents: read', why: 'to read your code' }],
        events: [],
      }
    },
    async appMade(code: string) {
      if (!codes.delete(code))
        throw Object.assign(new Error('the stand-in GitHub does not know that code'), {
          trouble: 'missing',
        })
      return {
        id: '4242',
        slug: 'tade-next',
        name: 'Tade (next)',
        owner: 'someone',
        url: `${at}/apps/tade-next`,
        key: '-----BEGIN RSA PRIVATE KEY-----\nFAKE\n-----END RSA PRIVATE KEY-----\n',
        hookSecret: 'FAKE-hook-secret',
      }
    },
    appInstallUrl: (slug: string, state: string) =>
      `${at}/apps/${slug}/installations/new?state=${state}`,
  }
  return {
    forge: forge as unknown as Forge,
    sentBack: () => sentBack,
    close: () => new Promise<void>((resolve) => http.close(() => resolve())),
  }
}

/** A model provider that takes a key ending in GOOD and refuses every other. */
const providerStandIn = (async (_input: string | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers)
  const key = headers.get('x-api-key') ?? headers.get('authorization')?.replace(/^Bearer /, '')
  return new Response('{}', { status: key?.endsWith('GOOD') ? 200 : 401 })
}) as typeof fetch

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

/** What the person's Tade says waits on them, as `glance` would carry it. */
const glanced: Glance = {
  projects: [
    {
      name: 'pay',
      open: true,
      tasks: 4,
      wantsYou: 1,
      working: 0,
      queued: 3,
      limit: 1,
      paused: null,
      rev: 'o1.c0',
    },
    {
      name: 'web',
      open: true,
      tasks: 1,
      wantsYou: 0,
      working: 0,
      queued: 0,
      limit: null,
      paused: null,
    },
  ],
  projectsMore: 0,
  tasks: [
    {
      task: 'pay/refunds',
      project: 'pay',
      title: 'Refunds',
      mark: 'needs-you',
      reason: 'a command waits on your yes',
      wantsYou: true,
      question: false,
      stalled: false,
      parked: false,
      checks: 'unknown',
      approval: {
        id: 'ap-1',
        tool: 'bash',
        since: '2026-12-10T07:00:00.000Z',
        command: 'rm -rf ./build',
        notShown: 0,
      },
      asked: null,
      movedAt: null,
      rev: 'r1',
    },
    {
      task: 'web/flaky',
      project: 'web',
      title: null,
      mark: 'failed',
      reason: 'its agent ended with an error',
      wantsYou: false,
      question: false,
      stalled: false,
      parked: false,
      checks: 'fail',
      approval: null,
      asked: null,
      movedAt: null,
      rev: 'r2',
    },
  ],
  tasksMore: 0,
  queue: [
    {
      task: 'pay/later',
      project: 'pay',
      state: { kind: 'ready' },
      order: null,
      place: 0,
      waitsOn: [],
    },
    {
      task: 'pay/after',
      project: 'pay',
      state: { kind: 'waiting', on: ['later'] },
      order: null,
      place: 1,
      waitsOn: [{ task: 'pay/later', why: null }],
    },
    {
      task: 'pay/aside',
      project: 'pay',
      state: { kind: 'paused', all: false, parked: true },
      order: null,
      place: 2,
      waitsOn: [],
    },
  ],
  queueMore: 0,
}

/**
 * This machine's node, as the desk's sign-in reaches it: a stand-in that
 * takes a while to make its box, as a real one does, refuses the first
 * sign-in in a vendor's program's words, and gives a link — never a real
 * one — the next time; its code takes a few seconds to finish, through the
 * stages a real one reports, so the desk draws them. The node's own half is
 * `packages/node/test/sign-in.test.ts`.
 */
function nodeStandIn(nodeHome: string) {
  const asked: string[] = []
  let refused = false
  let finishing = 0
  const ask = (async (verb: string) => {
    if (verb === 'sign-in-state') {
      const ms = Date.now() - finishing
      return { stage: ms < 2_000 ? 'checking' : 'token', ms: ms % 2_000, within: 60_000 }
    }
    asked.push(verb)
    if (verb === 'sign-in-code') finishing = Date.now()
    await new Promise((resolve) => setTimeout(resolve, verb === 'sign-in-code' ? 4_000 : 1_500))
    if (verb === 'sign-in-code') {
      // Kept where the node keeps it, as the real one does: never a real token.
      writeNodeKey(keysPath(nodeHome), 'subscription', 'sk-ant-oat01-FAKEFAKEFAKEFAKEFAKEFAKE')
      return { kept: 'subscription' }
    }
    if (!refused) {
      refused = true
      throw new Error(
        'claude setup-token ended (127) before a link to sign in at: sh: claude: not found',
      )
    }
    return { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/authorize?FAKE=1' }
  }) as SignInAsk
  return { signIns: new SignIns({ node: async () => ask }), asked }
}

/** One pixel, a real PNG: what a recording's screenshot is, so the page can be asked it loaded. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * A node holding one task's box, as the server meets one over `tade/1`: its
 * box running, the files its test made handed out a piece at a time
 * (`take`), and a port in it reached (`reach`) — here a dev server on this
 * machine, as the node's dialer reaches one inside a box. The node's own
 * half is `packages/node`'s; the server's routes are `test/previews-server.test.ts`.
 */
function boxStandIn(task: string, files: Record<string, Buffer>): NodeSession {
  return {
    device: 'd_node',
    ask: (async (verb: NodeVerb, body: unknown) => {
      if (verb === 'boxes')
        return { boxes: [{ box: boxFor(task), task, state: 'running', lanes: [] }] }
      if (verb === 'take') {
        const { path, offset } = body as { path: string; offset: number }
        const whole = files[path]
        if (!whole) throw new Error(`${path} could not be read`)
        return {
          size: whole.length,
          sha: createHash('sha256').update(whole).digest('hex'),
          offset,
          base64: whole.subarray(offset, offset + 30_000).toString('base64'),
        }
      }
      throw new Error(`not asked here: ${verb}`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async (box, port, bytes, ended) => {
      if (box !== boxFor(task)) return `there is no box ${box} on this node`
      return new Promise((resolve) => {
        const socket = connect(port, '127.0.0.1')
        socket.once('connect', () =>
          resolve({ write: (d) => socket.write(d), resize: () => {}, close: () => socket.end() }),
        )
        socket.once('error', () => resolve(`nothing listens on port ${port} in the box`))
        socket.on('data', (data: Buffer) => bytes(new Uint8Array(data)))
        socket.on('close', () => ended('the connection closed'))
      })
    },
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

async function main(): Promise<void> {
  const made = await engine()
  if (!made) return
  const home = await mkdtemp(join(tmpdir(), 'tade-server-desk-'))
  const nodeHome = await mkdtemp(join(tmpdir(), 'tade-server-desk-node-'))
  const github = await githubStandIn()
  const node = nodeStandIn(nodeHome)
  const port = await freePort()
  // `localhost`, not `127.0.0.1`: a passkey's relying party is a domain, and a browser refuses an address.
  const origin = `http://localhost:${port}`
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: {
      port,
      host: '127.0.0.1',
      origin,
      setup: {
        nodeHome,
        forge: () => github.forge,
        fetch: providerStandIn,
        signIns: node.signIns,
      },
    },
  })
  const errors: string[] = []
  /** The box's dev server, once the Shown step starts one. */
  let dev: HttpServer | null = null
  try {
    const context = await made.newContext({})
    const page = await context.newPage()
    failedOn = page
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
    const shows = (text: string) => page.waitForSelector(`text=${text}`, { timeout: WAIT })
    const linked = () =>
      // Attached, not shown: a Setup step has the page to itself, the sidebar's chip with it.
      page
        .waitForSelector('#state.is-open', { state: 'attached', timeout: WAIT })
        .then(() => 'linked')

    await step('setup', async () => {
      await page.goto((await readFile(setupPath(home), 'utf8')).trim())
      await page.click('text=Make my passkey')
      // Signed in by the same press, and straight onto Setup's welcome: no second sign-in.
      await linked()
      await shows('Let’s set it up')
      if (SHOTS) await pictures(page, 'setup-welcome')
      return 'the owner’s passkey made with the setup link, this browser signed in by it, and Setup’s welcome open'
    })

    await step('comes back', async () => {
      await page.reload()
      await linked()
      const asked = await page.textContent('main')
      if (asked?.includes('Sign in with my passkey')) throw new Error('asked to sign in again')
      return 'reloaded and linked again by signing, with nothing asked'
    })

    await step('for you', async () => {
      await page.goto(`${origin}/`)
      await linked()
      // Before a model is kept, For you says what to do first, and opens it.
      await page.waitForSelector('[data-finish]:has-text("Set up your server")', { timeout: WAIT })
      // Before the server's own Tade runs, nothing is said of what waits: in words, never "nothing".
      await shows('your Tade on the server is not running')
      // The person's Tade, as `glance` reads it: a command waiting in pay, a
      // failed task in web, and pay's queue — one next, one after it, one set aside.
      server.glances.hold(server.owner, async () => glanced)
      await page.reload()
      await linked()
      await page.waitForSelector('[data-group="asks"] [data-task="pay/refunds"]', { timeout: WAIT })
      await page.waitForSelector('[data-task="pay/refunds"] pre:has-text("rm -rf ./build")', {
        timeout: WAIT,
      })
      await page.waitForSelector('[data-group="stuck"] [data-task="web/flaky"]', { timeout: WAIT })
      await page.waitForSelector('[data-group="held"] [data-task="pay/aside"]:has-text("parked")', {
        timeout: WAIT,
      })
      return 'what asks you, what failed and what is set aside, each in its group with its project'
    })

    await step('filter', async () => {
      await page.click('.filter summary')
      await page.check('.pick:has-text("web") input')
      await page.waitForSelector('.filter.only:has-text("Only web")', { timeout: WAIT })
      if (!page.url().includes('p=web')) throw new Error(`the address says ${page.url()}`)
      await shows('2 more need you outside this filter')
      await page.waitForSelector('[data-task="pay/refunds"]', { state: 'detached', timeout: WAIT })
      await page.reload()
      await linked()
      await page.waitForSelector('.filter.only:has-text("Only web")', { timeout: WAIT })
      await page.click('.filter >> text=Clear')
      await page.waitForSelector('[data-task="pay/refunds"]', { timeout: WAIT })
      return 'filtered to web in the address, what is outside counted, kept across a reload, cleared'
    })

    await step('denies', async () => {
      await page.click('[data-task="pay/refunds"] >> text=Deny')
      // Said under the row that was pressed, never at the foot of the page.
      await page.waitForSelector('[data-task="pay/refunds"] .said:has-text("server")', {
        timeout: WAIT,
      })
      return 'Deny pressed, and the server’s own words for what came of it drawn under its row'
    })

    await step('project', async () => {
      await page.click('[data-task="pay/refunds"] >> button.link:has-text("pay")')
      await page.waitForSelector('h2:has-text("pay")', { timeout: WAIT })
      await page.waitForSelector('[data-group="queue"] [data-task="pay/later"] .next', {
        timeout: WAIT,
      })
      await page.waitForSelector(
        '[data-group="queue"] [data-task="pay/after"]:has-text("after later")',
        { timeout: WAIT },
      )
      await page.waitForSelector('[data-group="held"] [data-task="pay/aside"]', { timeout: WAIT })
      await shows('your Tade on the server is not running, so nothing can be said of a project')
      if (SHOTS) await pictures(page, 'project')
      // Closing it is two presses, the second sending `close` over `tade/1`;
      // with no Tade of the owner's holding the server, its answer is in words.
      await page.click('[data-group="close"] >> text=Close on the server…')
      await page.waitForSelector(
        '[data-group="close"] .reason:has-text("none of its agents stop")',
        {
          timeout: WAIT,
        },
      )
      await page.click('[data-group="close"] >> text=Close it')
      await page.waitForSelector(
        '[data-group="close"] .said:has-text("your Tade on it is not running")',
        {
          timeout: WAIT,
        },
      )
      await page.goBack()
      await page.waitForSelector('h2:has-text("For you")', { timeout: WAIT })
      if (SHOTS) await pictures(page, 'for-you')
      return 'pay’s screen: its queue in order with the next marked and why the rest waits, what is set aside, Close asked twice and answered in the server’s words, Back to For you'
    })

    await step('history', async () => {
      // Two finished tasks, as the journal says them: newest first, each with how it finished.
      await server.journal.append({
        type: 'task_done',
        task: 'pay/fix-refunds',
        detail: { by: 'agent', summary: 'Refunds round to the cent.' },
      })
      await server.journal.append({
        type: 'task_done',
        task: 'web/login-page',
        detail: { by: 'rule', rule: 'merged', summary: '' },
      })
      await page.click('nav >> text=History')
      await page.waitForSelector('h2:has-text("History")', { timeout: WAIT })
      await page.waitForSelector(
        '[data-task="pay/fix-refunds"]:has-text("its agent said so"):has-text("Refunds round to the cent.")',
        { timeout: WAIT },
      )
      await page.waitForSelector(
        '[data-task="web/login-page"]:has-text("its rule was met (merged)")',
        {
          timeout: WAIT,
        },
      )
      await page.fill('input.find', 'login')
      await page.waitForSelector('[data-task="pay/fix-refunds"]', {
        state: 'detached',
        timeout: WAIT,
      })
      if (!page.url().includes('q=login')) throw new Error(`the address says ${page.url()}`)
      // Typing goes on where it was: the box keeps its focus across the drawing.
      if (
        !(await page.evaluate<boolean>(
          "document.activeElement?.classList.contains('find') === true",
        ))
      )
        throw new Error('the find box lost its focus')
      await page.fill('input.find', '')
      await page.click('.filter summary')
      await page.check('.pick:has-text("pay") input')
      await page.waitForSelector('[data-task="web/login-page"]', {
        state: 'detached',
        timeout: WAIT,
      })
      await shows('1 more finished outside this filter')
      if (SHOTS) await pictures(page, 'history')
      await page.click('.filter >> text=Clear')
      return 'finished work newest first with how and what, found by name in the address, filtered by project'
    })

    await step('says', async () => {
      await page.click('button[data-view="talk"]')
      await shows('Your Tade')
      const words = 'hello from the browser harness'
      await page.fill('textarea', words)
      await page.keyboard.press('Enter')
      await page.waitForSelector(`.message:has-text("${words}")`, { timeout: WAIT })
      // The person's own words are said as theirs, not as a user id.
      await page.waitForSelector('.message .who:has-text("You")', { timeout: WAIT })
      return 'said and read back in the open conversation, as yours'
    })

    await step('tasks', async () => {
      await page.click('button[data-view="tasks"]')
      await page.waitForSelector('h2:has-text("Tasks")', { timeout: WAIT })
      if (SHOTS) await pictures(page, 'tasks')
      return 'Tasks has a heading, and says what an empty list means'
    })

    const key = makeDeviceKey()
    let device = ''
    await step('links', async () => {
      const given = await askToLink({
        url: origin,
        key: key.publicKey,
        label: 'laptop',
        kind: 'local',
      })
      await page.goto(`${origin}/link#${given.user_code}`)
      await page.waitForSelector('#fingerprint:has-text("laptop (local)")', { timeout: WAIT })
      await page.click('text=Approve with my passkey')
      await shows('laptop is linked')
      const polled = await pollOnce(origin, given.device_code)
      if (!('linked' in polled))
        throw new Error(`the device was not linked: ${JSON.stringify(polled)}`)
      device = polled.linked.device
      return 'a device’s code approved with the passkey, and the device told so'
    })

    await step('held', async () => {
      // A 429 is the door's, answered before the code is looked at: the page says
      // the code may still be waiting, never that it is gone.
      const given = await askToLink({
        url: origin,
        key: makeDeviceKey().publicKey,
        label: 'tablet',
        kind: 'local',
      })
      const challenge = `${origin}/v1/devices/link/${given.user_code}/challenge`
      const approve = `${origin}/v1/devices/link/${given.user_code}/approve`
      // From one code's page to another's is a new fragment only, so nothing loads without a reload.
      await page.goto(`${origin}/link#${given.user_code}`)
      await page.reload()
      await page.waitForSelector('#fingerprint:has-text("tablet (local)")', { timeout: WAIT })
      // The approve held as the door holds it (`serve.ts`): its status, body and Retry-After.
      await page.route(approve, (route) =>
        route.fulfill({
          status: 429,
          headers: { 'retry-after': '60' },
          contentType: 'application/json',
          body: JSON.stringify({ why: 'too many tries from here; wait a minute' }),
        }),
      )
      await page.click('text=Approve with my passkey')
      await shows('The code is still waiting')
      await page.unroute(approve)
      if (await page.isDisabled('text=Approve with my passkey'))
        throw new Error('a press held at the door cannot be pressed again')
      // The peek held by the real door, its ten tries a minute spent from here.
      let status = 0
      for (let tried = 0; status !== 429 && tried < 20; tried++)
        status = (await fetch(challenge, { method: 'POST', body: '{}' })).status
      if (status !== 429) throw new Error(`the door never held the desk’s tries: ${status}`)
      await page.reload()
      await page.waitForSelector('#fingerprint:has-text("Too many tries from here")', {
        timeout: WAIT,
      })
      if (!(await page.isDisabled('text=Approve with my passkey')))
        throw new Error('a code whose key was never shown can be approved')
      return 'a 429 on the approve says the code still waits, and on the peek says to come back'
    })

    await step('proves', async () => {
      const client = new LinkClient({
        url: origin,
        device,
        sign: (text) => signWith(key.privateKey, text),
      })
      client.connect()
      try {
        await client.ready()
        const body = { project: 'pay', was: 'r1', key: 'browser1', rev: 0, review: 12 }
        const words = 'ship it once the flake is gone'
        const challenge = await client.prove('comment', {
          ...body,
          thread: 't1',
          as: 'a-reviewer',
          words,
        })
        await page.goto(challenge.at)
        await page.waitForSelector(`pre:has-text("${words}")`, { timeout: WAIT })
        await page.click('text=Approve with my passkey')
        await page.waitForSelector('h2:has-text("Approved")', { timeout: WAIT })
        return 'the page said what one act was for, then pressed the passkey for it'
      } finally {
        await client.close()
      }
    })

    await step('revokes', async () => {
      await page.goto(`${origin}/`)
      await linked()
      await page.click('button[data-view="devices"]')
      await page.waitForSelector('td:has-text("laptop")', { timeout: WAIT })
      await page.click('tr:has-text("laptop") >> text=Revoke')
      await page.waitForSelector('tr:has-text("laptop") >> td:has-text("revoked")', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'devices')
      return 'the device revoked under Devices with the passkey'
    })

    // --- Setup, guided: one screen a step, the answer under the button pressed ---

    const config = () => readFile(join(home, 'config.yaml'), 'utf8').catch(() => '')
    const keys = () => readFile(join(nodeHome, 'keys.env'), 'utf8').catch(() => '')
    /** The press made, and the passkey pressed exactly once for it. */
    async function once(press: () => Promise<void>, then: () => Promise<unknown>) {
      const before = await presses()
      await press()
      await then()
      const after = await presses()
      if (after !== before + 1)
        throw new Error(`the passkey was pressed ${after - before} times for one write`)
    }
    const screen = (name: string) =>
      page.waitForSelector(`[data-screen="${name}"]`, { timeout: WAIT })

    await step('setup opens', async () => {
      await page.goto(`${origin}/`)
      await linked()
      await page.click('button[data-view="setup"]')
      await screen('welcome')
      const drawn = (await page.textContent('main')) ?? ''
      for (const title of ['Node', 'Models', 'GitHub', 'Address', 'Apps', 'Extras'])
        if (!drawn.includes(title)) throw new Error(`${title} is not on the welcome`)
      if (!drawn.includes('Only the first two are needed'))
        throw new Error('the welcome does not say which steps are needed')
      await page.click('button:has-text("Start")')
      return 'the welcome lists six steps and which are needed'
    })

    await step('setup node', async () => {
      // No node links in this run, so the step says how to link one, and a look says why not.
      await page.waitForSelector('h2:has-text("Where will your agents run?")', { timeout: WAIT })
      await page.waitForSelector('.rail .now:has-text("Node")', { timeout: WAIT })
      if (!page.url().includes('s=node')) throw new Error(`the address says ${page.url()}`)
      await page.waitForSelector(`.copy code:has-text("tade node link --local ${home}")`, {
        timeout: WAIT,
      })
      await page.click('[data-screen="node"] >> button:has-text("Check again")')
      await page.waitForSelector('.told.is-bad:has-text("No node is linked yet")', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'setup-node')
      await page.click('[data-screen="node"] >> button:has-text("Skip for now")')
      await page.waitForSelector('h2:has-text("How should your agents think?")', { timeout: WAIT })
      await page.waitForSelector('.rail .now:has-text("Models")', { timeout: WAIT })
      if (!page.url().includes('s=models')) throw new Error(`the address says ${page.url()}`)
      if (SHOTS) await pictures(page, 'setup-models')
      return 'Start opens Node, with the line that links one and why none is; Skip opens Models, its place in the address'
    })

    await step('a key refused', async () => {
      await page.click('[data-card="key"]')
      await page.click('button:has-text("Continue with a key")')
      await page.click('[data-route="openrouter"]')
      await page.fill('input[name="value"]', 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEBAD0')
      await once(
        () => page.click('button:has-text("Try it and keep it")'),
        () =>
          page.waitForSelector('.told.is-bad:has-text("That key was refused.")', { timeout: WAIT }),
      )
      // The provider's own words are kept, under Details, never the first thing read.
      await page.waitForSelector(
        '.told.is-bad details:has-text("openrouter.ai did not take that key (401)")',
        {
          state: 'attached',
          timeout: 1_000,
        },
      )
      if ((await keys()) !== '') throw new Error('a key the provider refused was kept')
      if (SHOTS) await pictures(page, 'setup-key-refused')
      return 'a refused key said under its button as what happened and what to do, the provider’s words under Details, nothing kept'
    })

    await step('a key kept', async () => {
      // What was typed is still there after a refusal: only the key is changed.
      await page.fill('input[name="value"]', 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD')
      await once(
        () => page.click('button:has-text("Try it and keep it")'),
        () => shows('OpenRouter took it, and it’s kept.'),
      )
      if (!(await keys()).includes('FAKEGOOD')) throw new Error('the key is not in keys.env')
      await page.waitForSelector('.rail .done:has-text("Models")', { timeout: WAIT })
      return 'a good key tried and kept with one press, and Models ticked on the rail'
    })

    await step('sign in, in a box', async () => {
      await page.click('button:has-text("← Pick another way")')
      await page.click('[data-card="claude-code"]')
      await page.click('button:has-text("Continue with Claude")')
      await page.waitForSelector('h2:has-text("Sign in to Claude")', { timeout: WAIT })
      let before = await presses()
      await page.click('ol.steps >> button:has-text("Start")')
      // While the node makes its box, the screen says so at once.
      await page.waitForSelector('text=Starting a box', { timeout: 2_000 })
      await page.waitForSelector(
        '.told.is-bad:has-text("Claude Code isn’t installed on this server.")',
        {
          timeout: WAIT,
        },
      )
      await page.waitForSelector('.told.is-bad details:has-text("sh: claude: not found")', {
        state: 'attached',
        timeout: 1_000,
      })
      if ((await presses()) !== before + 1) throw new Error('the passkey was not pressed once')
      if (SHOTS) await pictures(page, 'setup-signin-refused')
      before = await presses()
      await page.click('ol.steps >> button:has-text("Try again")')
      await page.waitForSelector('a:has-text("Open Claude ↗")', { timeout: WAIT })
      await page.waitForSelector('text=Box ready', { timeout: WAIT })
      await page.waitForSelector('.timer:has-text("more")', { timeout: WAIT })
      if ((await presses()) !== before + 1) throw new Error('the passkey was not pressed once')
      if (SHOTS) await pictures(page, 'setup-signin')
      await page.fill('input[name="code"]', 'FAKE-code#state')
      await page.click('button:has-text("Finish")')
      // Each stage as the node sees it, never a countdown.
      await page.waitForSelector('ul.stages li.is-now:has-text("Claude checking the code")', {
        timeout: WAIT,
      })
      await page.waitForSelector('ul.stages li.is-done:has-text("Code sent to the box")', {
        timeout: 1_000,
      })
      if (SHOTS) await pictures(page, 'setup-signin-finishing')
      if (await page.evaluate<boolean>("document.querySelector('.timer') !== null"))
        throw new Error('a countdown is drawn beside the stages')
      await shows('Signed in to Claude.')
      if (node.asked.join(' ') !== 'sign-in sign-in sign-in-code')
        throw new Error(`the node was asked ${node.asked.join(', ')}`)
      return 'the refusal explained under its button and pressed again, then box ready, the link, a timer, the code carried and each stage drawn'
    })

    await step('github made', async () => {
      await page.click('button:has-text("Continue")')
      await page.waitForSelector('h2:has-text("Let Tade read and push your code")', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'setup-github')
      const before = await presses()
      await page.click('button:has-text("Make the GitHub App")')
      // Back from GitHub onto Setup's GitHub step, never a bare page.
      await page.waitForSelector('[data-screen="github"] >> text=✓ Tade (next) is made', {
        timeout: WAIT,
      })
      if ((await presses()) !== before + 1) throw new Error('the passkey was not pressed once')
      const written = await config()
      if (!written.includes('4242') || !written.includes('tade-next'))
        throw new Error('the App is not in config.yaml')
      if (SHOTS) await pictures(page, 'setup-github-made')
      return 'GitHub sent the browser back to /setup/github/made, the App was kept, and step 3 says what is next'
    })

    await step('github installed', async () => {
      await page.click('a:has-text("Install on repositories")')
      await page.waitForSelector('[data-screen="github"] >> text=✓ Installed on GitHub', {
        timeout: WAIT,
      })
      await page.waitForSelector('.rail .done:has-text("GitHub")', { timeout: WAIT })
      return 'installing sent the browser to /setup/github/installed, back on step 3, done'
    })

    await step('github again', async () => {
      const back = github.sentBack()
      if (back === '') throw new Error('GitHub never sent the browser back')
      // The stand-in exchanges its one code once: a second exchange would be refused.
      await page.goto(back)
      await page.waitForSelector('[data-screen="github"] >> text=✓ Tade (next) is made', {
        timeout: WAIT,
      })
      if (new URL(page.url()).pathname !== '/') throw new Error('the code is left in the address')
      return 'the same return a second time is answered as made, and GitHub is not asked again'
    })

    await step('address', async () => {
      await page.goto(`${origin}/?v=setup&s=address`)
      await linked()
      await page.waitForSelector('h2:has-text("Give your server a name")', { timeout: WAIT })
      await page.click('[data-card="name"]')
      await page.waitForSelector('text=Zone · DNS · Edit', { timeout: WAIT })
      await page.fill('input[name="name"]', 'tade.example.com')
      await page.fill('input[name="token"]', 'cf-FAKE-token-0123456789abcdefghij')
      await once(
        () => page.click('button:has-text("Make the tunnel")'),
        () => page.waitForSelector('[data-screen="address"] .told.is-bad', { timeout: WAIT }),
      )
      if (SHOTS) await pictures(page, 'setup-address')
      await page.click('[data-card="here"]')
      await page.click('[data-screen="address"] >> button:has-text("Continue")')
      await screen('apps')
      return 'a name asked for with the token’s two permissions listed, Cloudflare’s refusal said under its button, then kept on this machine'
    })

    await step('apps', async () => {
      // No public name: only Slack, which Socket Mode hears without one, can be set up.
      await page.waitForSelector('[data-app="linear"]:has-text("Needs a name first")', {
        timeout: WAIT,
      })
      await page.click('[data-app="slack"]')
      await page.waitForSelector('text=turn on Socket Mode', { timeout: WAIT })
      await page.fill('input[name="slack.app"]', 'xapp-1-FAKE-0123456789')
      await page.fill('input[name="slack.bot"]', 'xoxb-FAKE-0123456789')
      await once(
        () => page.click('[data-screen="apps"] >> button:has-text("Keep")'),
        () => page.waitForSelector('[data-screen="apps"] .told.is-good', { timeout: WAIT }),
      )
      await page.waitForSelector('.restart:has-text("Slack")', { timeout: WAIT })
      if (!(await config()).includes('xapp-1-FAKE'))
        throw new Error('the token is not in config.yaml')
      if (SHOTS) await pictures(page, 'setup-apps')
      return 'the apps that need a name locked and said why, Slack kept over Socket Mode, and the restart bar says it waits on one'
    })

    await step('extras', async () => {
      await page.click('[data-screen="apps"] >> button:has-text("Continue")')
      await screen('extras')
      await page.click('[data-extra="jev"] >> .extra-head')
      await page.fill('input[name="jev.key"]', 'FAKE-jev-key-0123456789')
      await once(
        () => page.click('[data-extra="jev"] >> button:has-text("Keep")'),
        () => page.waitForSelector('[data-extra="jev"] .told.is-good', { timeout: WAIT }),
      )
      await page.click('[data-extra="errors"] >> .extra-head')
      await page.fill('input[name="sentry.dsn"]', 'https://FAKE@sentry.example/1')
      await once(
        () => page.click('[data-extra="errors"] >> button:has-text("Keep")'),
        () => page.waitForSelector('[data-extra="errors"] .told.is-good', { timeout: WAIT }),
      )
      // One bar for everything a restart applies, with how to do it here.
      await page.waitForSelector(
        '.restart:has-text("3 changes apply after a restart: Error reports, Second opinions, Slack.")',
        { timeout: WAIT },
      )
      const written = await config()
      if (!written.includes('FAKE-jev-key') || !written.includes('FAKE@sentry.example'))
        throw new Error('the Jev key and the DSN are not in config.yaml')
      if (SHOTS) await pictures(page, 'setup-extras')
      return 'Jev and the DSN each kept with one press, and one bar names all three that wait on a restart'
    })

    await step('done', async () => {
      await page.click('[data-screen="extras"] >> button:has-text("Finish")')
      await screen('done')
      // A model kept and no node linked: the checklist says the node holds it up, and how to link one.
      await page.waitForSelector(
        '.setup-done p:has-text("Nothing runs here until a node is linked")',
        {
          timeout: WAIT,
        },
      )
      await page.waitForSelector('[data-step="node"][data-state="todo"]:has-text("Needed")', {
        timeout: WAIT,
      })
      await page.waitForSelector('[data-step="node"] .copy code:has-text("tade node link")', {
        timeout: WAIT,
      })
      await page.waitForSelector(
        '[data-step="models"]:has-text("Claude subscription · OpenRouter key")',
        { timeout: WAIT },
      )
      await page.waitForSelector('[data-step="address"]:has-text("This machine only")', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'setup-done')
      await page.click('[data-step="address"] >> button:has-text("Set up")')
      await screen('address')
      // Setup's tab opens on the checklist once any step is done.
      await page.click('button:has-text("Exit setup")')
      await page.click('button[data-view="setup"]')
      await screen('done')
      return 'the checklist says what each step needs, holds and wants next, the node first, and Setup opens on it from now on'
    })

    await step('finish setup', async () => {
      await page.click('button[data-view="you"]')
      // No node linked, so not ready: For you says the node comes first, and opens the checklist.
      await page.waitForSelector('[data-finish]:has-text("Set up your server")', {
        timeout: WAIT,
      })
      await page.waitForSelector(
        '[data-finish]:has-text("Nothing runs here until a node is linked")',
        {
          timeout: WAIT,
        },
      )
      await page.click('[data-finish] >> button:has-text("Start setup")')
      await screen('done')
      return 'For you says a node is what holds Setup up, and opens the checklist'
    })

    await step('environments', async () => {
      // Two projects of the owner's Tade, each a real repository: `shop` with two
      // proposals waiting, `docs` with none. Let go of afterwards, so every later
      // step sees the server as it was.
      const shop = mkrepo()
      const docs = mkrepo()
      const started: string[] = []
      const unprojects = server.holdProjects(() => ({
        shop: { root: shop.root },
        docs: { root: docs.root },
      }))
      const unsetup = server.holdEnvironmentSetup(async (project) => {
        started.push(project)
        return `${project}/work-out-its-environment`
      })
      try {
        const kept = await server.environments.propose(
          'shop',
          'test: pnpm test\ninstall: [pnpm install]',
          { by: 'shop/work-out', why: 'pnpm test passed in the box' },
        )
        const aside = await server.environments.propose('shop', 'test: make test\n', {
          by: 'orchestrator',
          why: '',
        })
        await page.goto(`${origin}/`)
        await linked()
        await page.click('button[data-view="setup"]')
        await screen('done')
        await page.waitForSelector('h3:has-text("Projects"):has-text("0 of 2 set up")', {
          timeout: WAIT,
        })
        const row = (project: string) => `li[data-project="${project}"]`
        await page.waitForSelector(
          `${row('shop')}[data-environment="proposed"]:has-text("proposed")`,
          {
            timeout: WAIT,
          },
        )
        await page.waitForSelector(
          `${row('docs')}[data-environment="none"]:has-text("no environment")`,
          { timeout: WAIT },
        )
        if (await page.evaluate<boolean>(`!!document.querySelector('${row('shop')} button')`))
          throw new Error('a project with a proposal waiting offers Work it out')
        // A card per proposal: whose and why, and what it adds against nothing applied.
        const card = (id: string) => `.card.blueprint[data-proposal="${id}"]`
        await page.waitForSelector(`${card(kept.id)} h3:has-text("shop environment")`, {
          timeout: WAIT,
        })
        await page.waitForSelector(
          `${card(kept.id)} p:has-text("shop/work-out · pnpm test passed in the box")`,
          { timeout: WAIT },
        )
        await page.waitForSelector(`${card(kept.id)} pre.diff .add:has-text("pnpm install")`, {
          timeout: WAIT,
        })
        await page.waitForSelector(`${card(aside.id)} pre.diff .add:has-text("make test")`, {
          timeout: WAIT,
        })
        if (SHOTS) await pictures(page, 'setup-environments')

        await once(
          () => page.click(`${row('docs')} >> button:has-text("Work it out")`),
          () =>
            page.waitForSelector(
              `${row('docs')} .told.is-good:has-text("docs/work-out-its-environment is on it.")`,
              { timeout: WAIT },
            ),
        )
        if (started.join(' ') !== 'docs')
          throw new Error(`an agent was put to work on: ${started.join(' ') || 'nothing'}`)

        await once(
          () => page.click(`${card(aside.id)} >> button:has-text("Dismiss")`),
          () => page.waitForSelector(card(aside.id), { state: 'detached', timeout: WAIT }),
        )
        await page.waitForSelector(card(kept.id), { timeout: WAIT })
        await once(
          () => page.click(`${card(kept.id)} >> button:has-text("Apply")`),
          () => page.waitForSelector(card(kept.id), { state: 'detached', timeout: WAIT }),
        )
        // Applied, and with no node to build it on, not built: never "ready".
        await page.waitForSelector(
          `${row('shop')}:is([data-environment="unbuilt"], [data-environment="building"])`,
          { timeout: WAIT },
        )
        const now = await server.environments.proposals('shop')
        if (now.open.length !== 0) throw new Error(`${now.open.length} proposals still wait`)
        if (now.applied === null) throw new Error('no blueprint is applied for shop')
        return 'each project in its state, Work it out putting one agent on the one with none, and a card per proposal drawn as a diff, one dismissed and one applied, each with one press'
      } finally {
        unsetup()
        unprojects()
        await rm(dirname(shop.root), { recursive: true, force: true })
        await rm(dirname(docs.root), { recursive: true, force: true })
      }
    })

    // --- Settings: the server's own config, through its Tade's one write ---

    const boxesAllow = 'input[aria-label="What a server’s boxes may reach"]'
    const settingsSave = `.setting:has(${boxesAllow}) >> button:has-text("Save")`

    await step('settings, read off the file', async () => {
      await page.goto(`${origin}/`)
      await linked()
      await page.click('button[data-view="settings"]')
      await page.waitForSelector('.settings h2:has-text("Settings")', { timeout: WAIT })
      // No Tade of the owner's holds the server yet: read, and said why nothing can be changed.
      await shows('its settings are read off config.yaml and nothing can be changed')
      await page.waitForSelector('details.group summary:has-text("Agents")', { timeout: WAIT })
      // What Setup kept is a key's: never its value on the page, typed or drawn.
      const drawn = await page.evaluate<string>(
        "document.querySelector('main').innerHTML + [...document.querySelectorAll('main input')].map((one) => one.value).join(' ')",
      )
      for (const kept of ['xapp-1-FAKE', 'xoxb-FAKE', 'FAKE-jev-key'])
        if (drawn.includes(kept)) throw new Error(`a key’s value is on the page: ${kept}`)
      await page.fill('input[aria-label="Find a setting"]', 'egress')
      await page.waitForSelector(boxesAllow, { timeout: WAIT })
      const rows = await page.evaluate<number>("document.querySelectorAll('.setting').length")
      if (rows !== 1) throw new Error(`finding “egress” left ${rows} rows`)
      await page.fill(boxesAllow, 'github.com:443')
      if (!(await page.isDisabled(settingsSave)))
        throw new Error('a setting can be saved while nothing can write it')
      if (SHOTS) await pictures(page, 'settings-read')
      return 'Settings read off config.yaml and saying why nothing changes, found by a word, no key’s value on it, Save never offered'
    })

    await step('settings, changed', async () => {
      // The owner's own Tade, stood in for by the core calls its `Settings.write`
      // makes (`test/settings.test.ts`): parse, write, read back.
      const configPath = join(home, 'config.yaml')
      const first = await loadConfig(configPath)
      if (!first.ok) throw new Error(`config.yaml would not load: ${first.issues[0]?.message}`)
      let rows = settingsOf(first.config)
      const written: string[] = []
      const unheld = server.holdSettings(server.owner, {
        rows: () => rows,
        write: async (path, value, by) => {
          const row = rows.flatMap((group) => group.settings).find((one) => one.path === path)
          if (!row) throw new Error(`${path} is no row`)
          const typed = parseSetting(row, value)
          if (value !== '' && typed === undefined) throw new Error(`${path} needs a usable value.`)
          writeSetting(configPath, path, typed)
          const loaded = await loadConfig(configPath)
          if (!loaded.ok) throw new Error(loaded.issues[0]?.message ?? 'it is not a config')
          rows = settingsOf(loaded.config)
          written.push(`${path} by ${by}`)
          return 'Saved. A box takes it as it starts.'
        },
      })
      try {
        await page.goto(`${origin}/?v=settings`)
        await linked()
        await page.fill('input[aria-label="Find a setting"]', 'egress')
        await page.waitForSelector(boxesAllow, { timeout: WAIT })
        if (((await page.textContent('main')) ?? '').includes('read off config.yaml'))
          throw new Error('the page still says nothing can be changed')
        await page.fill(boxesAllow, 'github.com:443 registry.npmjs.org:443')
        // Its tab pressed while it is open reads nothing again, so what is typed
        // stays: counted by the reads the page asks for, not by a wait.
        let reads = 0
        page.on('request', (request) => {
          if (request.method() === 'GET' && new URL(request.url()).pathname === '/v1/settings')
            reads += 1
        })
        await page.click('button[data-view="settings"]')
        if ((await page.inputValue(boxesAllow)) !== 'github.com:443 registry.npmjs.org:443')
          throw new Error('pressing the Settings tab while it was open wiped what was typed')
        // Nor does a word typed to find: the row is drawn again with what was typed in it.
        await page.fill('input[aria-label="Find a setting"]', 'boxes')
        await page.waitForSelector(boxesAllow, { timeout: WAIT })
        if ((await page.inputValue(boxesAllow)) !== 'github.com:443 registry.npmjs.org:443')
          throw new Error('typing a word to find wiped what was typed in a row')
        if (await page.isDisabled(settingsSave))
          throw new Error('what was typed in a row is kept but no longer offered to save')
        // A write refused is said under its row, and stays there through a word typed to find.
        const allowSaid = `.setting:has(${boxesAllow}) .said`
        await page.fill(boxesAllow, 'https://github.com')
        await once(
          () => page.click(settingsSave),
          () =>
            page.waitForSelector(`${allowSaid}:has-text("a tunnel is a host name")`, {
              timeout: WAIT,
            }),
        )
        await page.fill('input[aria-label="Find a setting"]', 'boxes allow')
        await page.waitForSelector(boxesAllow, { timeout: WAIT })
        if (!((await page.textContent(allowSaid)) ?? '').includes('a tunnel is a host name'))
          throw new Error('typing a word to find wiped what a refused write said under its row')
        await page.fill(boxesAllow, 'github.com:443 registry.npmjs.org:443')
        await once(
          () => page.click(settingsSave),
          () =>
            page.waitForSelector('.setting .said:has-text("A box takes it as it starts.")', {
              timeout: WAIT,
            }),
        )
        await page.waitForSelector('.setting .now:has-text("registry.npmjs.org:443")', {
          timeout: WAIT,
        })
        if (!(await config()).includes('registry.npmjs.org:443'))
          throw new Error('boxes.allow is not in config.yaml')
        if (written.join(' · ') !== 'boxes.allow by desk')
          throw new Error(`the held Tade was asked: ${written.join(' · ') || 'nothing'}`)
        // One read, after the change; none for the tab pressed while it was open.
        if (reads !== 1) throw new Error(`Settings was read ${reads} times for one change`)
        if (SHOTS) await pictures(page, 'settings-changed')
        return 'boxes.allow changed with one press, written through the held Tade’s write as the desk’s, its answer under the row and read back'
      } finally {
        unheld()
      }
    })

    await step('shown', async () => {
      // A task of the owner's whose box serves a dev server and kept what its test made.
      const task = 'pay/ui'
      await mkdir(taskDir(home, task), { recursive: true })
      await writeFile(
        join(taskDir(home, task), 'task.yaml'),
        `id: ${task}\nproject: pay\nintent_spoken: make the checkout\ntitle: UI\ncreated: 2026-12-13T08:00:00.000Z\nparked: false\n`,
      )
      const served = createHttp((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(`<h1>the box’s dev server at ${req.url}</h1>`)
      })
      dev = served
      const devPort = await freePort()
      await new Promise<void>((resolve) => served.listen(devPort, '127.0.0.1', resolve))
      server.nodes.join(
        {} as never,
        boxStandIn(task, {
          'test-results/checkout/shot.png': PIXEL,
          'test-results/checkout/video.webm': Buffer.alloc(70_000, 9),
          'test-results/checkout/trace.zip': Buffer.from('PK not really a trace'),
        }),
      )
      // A browser takes every name under `localhost` to this machine, so no DNS is asked.
      writeSetting(join(home, 'config.yaml'), 'boxes.previews', 'preview.localhost')
      const preview = await server.previews.offer({ task, port: devPort, label: 'checkout' })
      const kept = await server.recordings.keep({
        task,
        paths: [
          'test-results/checkout/shot.png',
          'test-results/checkout/video.webm',
          'test-results/checkout/trace.zip',
        ],
        label: 'checkout flow',
      })

      // Where a review's link sends somebody: the task's page, at the recording.
      await page.goto(server.recordingOnDesk(task, kept.id))
      await linked()
      const card = '.card.shown'
      const row = `${card} .row:has-text("checkout · port ${devPort}")`
      await page.waitForSelector(row, { timeout: WAIT })
      await page.waitForSelector(`#recording-${kept.id}:has-text("checkout flow")`, {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'shown')

      // Open: a tab of its own, at the preview's own host, through the one-time entry.
      const [tab] = await Promise.all([
        page.waitForEvent('popup', { timeout: WAIT }),
        page.click(`${row} >> text=Open`),
      ])
      await tab.waitForSelector('text=the box’s dev server at /', { timeout: WAIT })
      if (new URL(tab.url()).host !== `${preview.host}:${port}`)
        throw new Error(`the preview opened at ${tab.url()}, not at ${preview.host}`)
      if (!(await tab.evaluate<boolean>('window.opener === null')))
        throw new Error('the preview’s tab holds the desk as its opener')
      await tab.close()

      // Each of the recording's files, fetched with the session and shown, played or saved.
      const files = `#recording-${kept.id}`
      await page.click(`${files} .row:has-text("shot.png") >> text=Show`)
      await page.waitForSelector(`${files} img[alt="shot.png"][src^="blob:"]`, { timeout: WAIT })
      if (
        !(await page.evaluate<boolean>(
          `document.querySelector('${files} img[alt="shot.png"]').naturalWidth === 1`,
        ))
      )
        throw new Error('the screenshot did not load from its blob: address')
      await page.click(`${files} .row:has-text("video.webm") >> text=Play`)
      await page.waitForSelector(`${files} video[src^="blob:"]`, { timeout: WAIT })
      const [saved] = await Promise.all([
        page.waitForEvent('download', { timeout: WAIT }),
        page.click(`${files} .row:has-text("trace.zip") >> text=Download`),
      ])
      if (saved.suggestedFilename() !== 'trace.zip')
        throw new Error(`the trace was saved as ${saved.suggestedFilename()}`)
      const words = (await page.textContent(`${card} .said`)) ?? ''
      if (words !== '') throw new Error(`the card said: ${words}`)

      // Close: the preview taken down, and its row gone with it.
      await page.click(`${row} >> text=Close`)
      await page.waitForSelector(row, { state: 'detached', timeout: WAIT })
      if ((await server.previews.of(task)).length !== 0)
        throw new Error('the preview is still open on the server')
      return 'a task’s page opened at its recording: its preview in a tab of its own at its own host, showing the box’s dev server with no opener, then closed; its screenshot shown, its video played and its trace saved, each a blob: fetched with the session'
    })

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    await made.close().catch(() => {})
    await server.close().catch(() => {})
    await github.close().catch(() => {})
    await new Promise((resolve) => (dev ? dev.close(resolve) : resolve(null)))
    await rm(home, { recursive: true, force: true })
    await rm(nodeHome, { recursive: true, force: true })
  }
}

await main().catch((problem) => note('run', false, said(problem)))
const worst = worstOf(findings)
for (const one of findings)
  console.log(`${one.verdict.toUpperCase().padEnd(5)} ${one.check}: ${one.said}`)
console.log(
  worst === 'pass'
    ? 'PASSED: the server desk did everything it is for in a real browser.'
    : worst === 'fail'
      ? 'FAILED: see above.'
      : 'UNRUN: no browser here, so nothing was asked — this is not a pass.',
)
process.exit(exitFor(worst))
