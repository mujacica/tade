import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer as createHttp } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, parseSetting, settingsOf, writeSetting } from '@tade/core'
import type { Forge } from '@tade/forges-core'
import { LinkClient } from '@tade/protocol/client'
import type { Glance } from '@tade/protocol/glance'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import type { PlaceHandler, PlaceReport, PlaceView, Relayed } from '@tade/protocol/place'
import { exitFor, type Finding, said, worstOf } from '../../web/test/browser-plan.ts'
import { setupPath } from '../src/desk.ts'
import { keysPath, writeNodeKey } from '../src/node-keys.ts'
import { Server } from '../src/server.ts'
import { type SignInAsk, SignIns } from '../src/sign-in.ts'

// Tade Server's desk (`src/desk/desk.js`), in a real browser, end to end: the
// owner's passkey made at `/setup`, which signs this browser in by the same
// press — its own device key made by WebCrypto and kept in IndexedDB — onto
// Setup's welcome; the desk again after a reload with nothing asked; the Inbox —
// the "Set up your server" card, what asks the person, what failed and what is
// set aside, filtered by project in the address, a Deny pressed and answered
// under its row, and a project's queue in order with Close confirmed in the
// sheet; something said to Tade and read back
// over `tade/1`; a device's code approved at `/link`, that device revoked
// under Devices after the confirm sheet; and the guided Setup walked
// (`setup-view.js`) — Node (the line that links one, and a look saying why none is), Models (a key refused and explained, then kept, then a
// subscription signed in to in a box after a refusal), GitHub (an App made
// through GitHub's two return pages, each landing back on step 3, and a return
// that comes twice answered as made with GitHub asked once), Address (the
// tunnel form and Cloudflare's refusal), Apps (Slack over Socket Mode, the
// apps that need a name locked), Extras, the restart bar, the checklist with
// the node first, and the Inbox saying a node holds Setup up and its "Finish
// setup" opening the next step; then Settings (`settings-view.js`) — read off
// config.yaml with nothing writable while the server's own Tade is not
// running, found by a word, no key's value on the page — and, once a Tade
// holds it, `boxes.allow` changed and read back. Every write is checked to
// have pressed no passkey: the login was the passkey (the two doors).
//
// Then a laptop of the owner's links and reports itself over `tade/1` — a
// scripted place (`PlaceHandler`) answering as a laptop's Tade does — so the
// rail draws: its tile, its screen with what each agent waits on, Allow, a
// choice, the sheet of several questions, steer and Stop relayed down to it,
// words said to its Tade, an agent opened on its screen and conversation, and
// the phone's machine pill and sheet. Then every screen is walked, by its own
// row or tab or More, at a desk's size and a phone's: its heading drawn, its
// row lit, nothing wider than the screen. Last, a member: invited, taken up in
// a browser of their own with a passkey of their own, signed in to their own
// Claude subscription on You — its box, link, countdown, code and stages, at a
// desk's size and again at a phone's — kept as theirs on the node, and every
// screen walked as them, the owner's and admins' rows nowhere to be pressed.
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
// With `TADE_SHOTS=<folder>` it also puts pictures of every Setup screen, the
// Inbox, a project, History, Agents, Devices and Settings there, at a desk's size and a phone's, to
// be looked at — and of every screen of the walk (`walk-<who>-<view>-<size>.png`), the
// laptop's screens and the member's sign-in.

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
  on(event: 'pageerror', hear: (error: Error) => void): void
  on(event: 'request', hear: (request: { method(): string; url(): string }) => void): void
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
  /** Whose seat each box signs in to, as the server asked: null for the owner's. */
  const boxes = new Map<string, string | null>()
  const ask = (async (verb: string, body: unknown) => {
    if (verb === 'sign-in-state') {
      const ms = Date.now() - finishing
      return { stage: ms < 2_000 ? 'checking' : 'token', ms: ms % 2_000, within: 60_000 }
    }
    asked.push(verb)
    if (verb === 'sign-in-code') finishing = Date.now()
    await new Promise((resolve) => setTimeout(resolve, verb === 'sign-in-code' ? 4_000 : 1_500))
    if (verb === 'sign-in-code') {
      // Kept where the node keeps it, under whose it is, as the real one does: never a real token.
      const person = boxes.get((body as { id: string }).id) ?? null
      const kept = person === null ? 'subscription' : `subscription:${person}`
      writeNodeKey(keysPath(nodeHome), kept, 'sk-ant-oat01-FAKEFAKEFAKEFAKEFAKEFAKE')
      return { kept }
    }
    if (!refused) {
      refused = true
      throw new Error(
        'claude setup-token ended (127) before a link to sign in at: sh: claude: not found',
      )
    }
    const id = `signin-${String(boxes.size + 1).padStart(12, '0')}`
    boxes.set(id, (body as { person?: string | null }).person ?? null)
    return { id, link: 'https://claude.ai/oauth/authorize?FAKE=1' }
  }) as SignInAsk
  return { signIns: new SignIns({ node: async () => ask }), asked }
}

/** A browser of its own — its own IndexedDB, so its own device key — with a passkey nobody presses. */
async function browserOf(made: Engine, errors: string[]) {
  const context = await made.newContext({})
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

const AT = '2026-12-17T09:12:00.000Z'

/**
 * What a laptop of the owner's says of itself, as its Tade's report would: an
 * agent waiting on a command, one asking one question, one asking several, and
 * one at work — so every kind of row and press the rail draws is drawn.
 */
const laptopReport: PlaceReport = {
  name: 'studio-laptop',
  rev: 12,
  inbox: 3,
  projects: [
    {
      name: 'shop',
      title: 'Shop',
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [
        {
          task: 'shop/cart',
          title: 'Fix the cart',
          mark: 'needs-you',
          reason: 'a command waits on your yes',
          movedAt: AT,
          rev: 'r1',
          queued: false,
          parked: false,
          can: ['stop', 'answer', 'steer'],
          cannot: [],
          approval: { id: 'call_1', tool: 'bash', command: 'pnpm test', notShown: 0 },
          asked: null,
        },
        {
          task: 'shop/stores',
          title: 'Pick the store',
          mark: 'needs-you',
          reason: 'it asked you something',
          movedAt: AT,
          rev: 'r2',
          queued: false,
          parked: false,
          can: ['reply', 'park', 'stop'],
          cannot: [],
          approval: null,
          asked: {
            id: 'ask_1',
            kind: 'question',
            says: 'Which store first?',
            questions: [
              {
                ask: 'Which store first?',
                header: null,
                many: false,
                options: [
                  { label: 'EU', detail: null },
                  { label: 'US', detail: 'the default' },
                ],
              },
            ],
            pressable: true,
            why: null,
          },
        },
        {
          task: 'shop/rollout',
          title: 'Plan the rollout',
          mark: 'needs-you',
          reason: 'it asked you something',
          movedAt: AT,
          rev: 'r3',
          queued: false,
          parked: false,
          can: ['reply'],
          cannot: [],
          approval: null,
          asked: {
            id: 'ask_2',
            kind: 'question',
            says: 'Two things before it starts',
            questions: [
              {
                ask: 'Which day?',
                header: 'Day',
                many: false,
                options: [
                  { label: 'Monday', detail: null },
                  { label: 'Friday', detail: null },
                ],
              },
              {
                ask: 'Who hears of it?',
                header: 'Told',
                many: true,
                options: [
                  { label: 'Support', detail: null },
                  { label: 'Sales', detail: null },
                ],
              },
            ],
            pressable: true,
            why: null,
          },
        },
      ],
      agentsMore: 0,
    },
    {
      name: 'docs',
      title: null,
      rev: 'p2',
      can: [],
      cannot: [],
      agents: [
        {
          task: 'docs/readme',
          title: 'Tidy the README',
          mark: 'working',
          reason: 'its agent is working',
          movedAt: AT,
          rev: 'r4',
          queued: false,
          parked: false,
          can: ['park'],
          cannot: [],
          approval: null,
          asked: null,
        },
      ],
      agentsMore: 0,
    },
  ],
  projectsMore: 0,
  talk: [
    { who: 'person', text: 'What is the cart waiting on?', cut: 0, at: AT },
    { who: 'tade', text: 'Your yes on pnpm test, in shop.', cut: 0, at: AT },
  ],
  talkMore: 0,
}

/** One agent of the laptop's, looked at: its screen and conversation, as its away view would answer. */
const laptopLook = (task: string): PlaceView => ({
  task,
  here: true,
  screen: {
    lines: ['$ pnpm test', ' ✓ cart totals (12)', ' ✗ refunds round to the cent'],
    at: AT,
    above: 0,
    cut: 0,
    taken: 0,
  },
  why: null,
  conversation: {
    rev: 'c1',
    turns: [
      {
        id: '1',
        at: AT,
        kind: 'sent',
        text: 'Fix the cart’s totals.',
        tool: null,
        brief: null,
        outcome: null,
        more: false,
      },
      {
        id: '2',
        at: AT,
        kind: 'reply',
        text: 'The totals add up now; one refund test is red.',
        tool: null,
        brief: null,
        outcome: null,
        more: false,
      },
    ],
    more: 0,
    earlier: false,
    taken: 0,
  },
  unread: null,
})

/**
 * One page of the laptop's agent's work, as its away view's work route
 * answers one (`WorkPageOut`): what it was told, thought, called and said.
 */
const laptopWork = (): string =>
  JSON.stringify({
    v: 1,
    harness: 'durable',
    can: {},
    record: 'r1',
    reset: false,
    events: [
      {
        n: 1,
        at: AT,
        taken: 0,
        kind: 'sent',
        text: { words: 'Fix the cart’s totals.', more: 0, text: 0 },
        images: [],
        pictures: [],
      },
      {
        n: 2,
        at: AT,
        taken: 0,
        kind: 'thought',
        message: null,
        text: { words: 'The refunds round before they add.', more: 0, text: 0 },
        part: null,
      },
      {
        n: 3,
        at: AT,
        taken: 0,
        kind: 'call',
        call: 'c1',
        tool: 'bash',
        brief: 'pnpm test',
        input: { words: 'pnpm test', more: 0, text: 0 },
      },
      {
        n: 4,
        at: AT,
        taken: 0,
        kind: 'result',
        call: 'c1',
        ok: false,
        text: { words: '✗ refunds round to the cent', more: 0, text: 0 },
      },
      {
        n: 5,
        at: AT,
        taken: 0,
        kind: 'reply',
        message: null,
        text: { words: 'The totals add up now; one refund test is red.', more: 0, text: 0 },
        part: null,
      },
    ],
    earlier: null,
    next: 5,
    more: false,
    threads: [],
    why: null,
  })

/**
 * A laptop of the owner's, linked and reporting itself as a place on the
 * server's rail over `tade/1`, as a laptop's Tade does (`linked-servers.ts`):
 * scripted, so every verb, word and look relayed down to it is written down
 * and answered as done there.
 */
async function laptopStandIn(server: Server, origin: string) {
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'studio-laptop',
    kind: 'local',
  })
  const acted: Array<{ verb: string; body: Record<string, unknown> }> = []
  const told: string[] = []
  const looked: string[] = []
  const read: string[] = []
  const done = (said: string): Relayed => ({
    outcome: { did: true, rev: 'r9', said },
    again: false,
    refused: null,
  })
  const place: PlaceHandler = {
    linked: (up) => up.report(laptopReport),
    act: async (verb, body) => {
      acted.push({ verb, body: body as Record<string, unknown> })
      return done(`${verb} done on studio-laptop`)
    },
    tell: async (text) => {
      told.push(text)
      return done('Tade on studio-laptop is answering')
    },
    view: async (task) => {
      looked.push(task)
      return { agent: laptopLook(task), refused: null }
    },
    // Its agents' work, as its own route answers: the newest page, and nothing after it.
    read: async (ask) => {
      read.push(`${ask.name} ${ask.task}`)
      const after = new URLSearchParams(ask.query).get('after')
      if (ask.name !== 'work' || after !== null)
        return {
          body: JSON.stringify({ ...JSON.parse(laptopWork()), events: [], earlier: null }),
          refused: null,
        }
      return { body: laptopWork(), refused: null }
    },
  }
  const client = new LinkClient({
    url: origin,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
    backoff: () => 200,
    place,
  })
  client.connect()
  return { id: device.id, acted, told, looked, read, close: () => client.close() }
}

/** A view of the desk's, and what says it is drawn. */
interface Screen {
  view: string
  heading: string
}

/**
 * Every view the desk has, each by the heading it draws first (`desk.js`'s
 * `go`), seen: a list's, or — where a phone opens a view on its pane, as Tade
 * opens on your conversation and Setup on a step — the pane's.
 */
const SCREENS: readonly Screen[] = [
  { view: 'inbox', heading: 'main h1:has-text("Inbox"):visible' },
  {
    view: 'tade',
    heading: 'main h1:has-text("Tade"):visible, main h2:has-text("Your Tade"):visible',
  },
  { view: 'agents', heading: 'main h1:has-text("Agents"):visible' },
  { view: 'projects', heading: 'main h1:has-text("Projects"):visible' },
  { view: 'history', heading: 'main h1:has-text("History"):visible' },
  { view: 'settings', heading: 'main h2:has-text("Settings"):visible' },
  { view: 'setup', heading: 'main h1:has-text("Setup"):visible, main [data-screen] h2:visible' },
  { view: 'people', heading: 'main h1:has-text("People"):visible' },
  { view: 'intake', heading: 'main h1:has-text("Intake"):visible' },
  { view: 'grants', heading: 'main h1:has-text("Grants"):visible' },
  { view: 'nodes', heading: 'main h1:has-text("Boxes & nodes"):visible' },
  { view: 'records', heading: 'main h2:has-text("Records"):visible' },
  { view: 'me', heading: 'main .you .pane-head h2:visible' },
]

/** The views a phone's tab bar opens (`desk.js`'s `TABS`); every other is under More. */
const PHONE_TABS = ['inbox', 'tade', 'agents', 'projects']

/** The two sizes every screen is walked at. */
const SIZES = [
  ['desk', 1440, 900],
  ['phone', 390, 844],
] as const

/**
 * Every screen `who` reaches, walked at a desk's size and a phone's by its own
 * row, tab or More — its heading drawn, its row lit, nothing wider than the
 * screen — and every row `who` may not press nowhere to be pressed. Says
 * every screen that is wrong, not only the first.
 */
async function walk(
  page: Page,
  origin: string,
  who: string,
  hidden: readonly string[],
): Promise<string> {
  const wrong: string[] = []
  const shown = SCREENS.filter((one) => !hidden.includes(one.view))
  for (const [size, width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await page.goto(`${origin}/`)
    await page.waitForSelector('#state.is-open', { state: 'attached', timeout: WAIT })
    // The rows a role may see are shown once `/v1/me` answers: You is everybody's, Boxes & nodes whoever starts work.
    await page.waitForSelector('#nav [data-view="nodes"]:not([hidden])', {
      state: 'attached',
      timeout: WAIT,
    })
    for (const view of hidden) {
      const offered = await page.evaluate<string[]>(
        `[...document.querySelectorAll('[data-view="${view}"], [data-more="${view}"]')].filter((one) => !one.hidden).map((one) => one.id || one.closest('[id]')?.id || one.tagName)`,
      )
      if (offered.length > 0)
        wrong.push(`${view} @ ${size}: offered to ${who} in ${offered.join(', ')}`)
    }
    for (const { view, heading } of shown) {
      const where = `${view} @ ${size}`
      try {
        if (size === 'desk') await page.click(`#nav [data-view="${view}"]`)
        else if (PHONE_TABS.includes(view)) await page.click(`#tabs [data-tab="${view}"]`)
        else {
          await page.click('#tabs [data-tab="more"]')
          await page.click(`#more [data-more="${view}"]`)
        }
        await page.waitForSelector(heading, { timeout: WAIT })
        const lit =
          size === 'desk'
            ? `#nav [data-view="${view}"][aria-current="page"]`
            : `#tabs [data-tab="${PHONE_TABS.includes(view) ? view : 'more'}"][aria-current="page"]`
        await page.waitForSelector(lit, { state: 'attached', timeout: 1_000 })
        const wider = await page.evaluate<number>(
          'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth',
        )
        if (wider > 1) throw new Error(`the page is ${wider}px wider than the screen`)
        const mainWider = await page.evaluate<number>(
          "(() => { const main = document.querySelector('main'); return main.scrollWidth - main.clientWidth })()",
        )
        if (mainWider > 1) throw new Error(`what main holds is ${mainWider}px wider than it`)
        if (SHOTS) await shot(page, `walk-${who}-${view}-${size}`, width, height)
      } catch (problem) {
        wrong.push(`${where}: ${said(problem)}`)
        if (SHOTS)
          await page
            .screenshot({ path: join(SHOTS, `failed-walk-${who}-${view}-${size}.png`) })
            .catch(() => {})
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  if (wrong.length > 0) throw new Error(wrong.join(' · '))
  return `${shown.length} screens drawn at a desk’s size and a phone’s, each by its own row or tab, lit, nothing sideways${hidden.length > 0 ? `; ${hidden.join(', ')} nowhere to be pressed` : ''}`
}

/** The screen as it is at one size, into `TADE_SHOTS`, as tall as what main holds. */
async function shot(page: Page, name: string, width: number, height: number): Promise<void> {
  const tall = await page.evaluate<number>("document.querySelector('main')?.scrollHeight ?? 0")
  if (tall > height) await page.setViewportSize({ width, height: tall + 80 })
  await page.screenshot({ path: join(SHOTS ?? '.', `${name}.png`), fullPage: true })
  await page.setViewportSize({ width, height })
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
  /** The laptop on the rail, once it has linked. */
  let laptop: Awaited<ReturnType<typeof laptopStandIn>> | null = null
  /** Stops the laptop's link: nothing until it has linked. */
  let unlinkLaptop = () => {}
  try {
    const { page, presses } = await browserOf(made, errors)
    failedOn = page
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

    await step('inbox', async () => {
      await page.goto(`${origin}/`)
      await linked()
      // Before a model is kept, the Inbox says what to do first, and opens it.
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
      await page.click('[data-task="pay/refunds"] >> button.pill:has-text("pay")')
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
      // Closing it is two presses, the second in the confirm sheet sending `close`
      // over `tade/1`; with no Tade of the owner's holding the server, its answer is in words.
      await page.click('[data-group="close"] >> text=Close on the server…')
      await page.waitForSelector('#confirm .bul:has-text("None of its agents stop")', {
        timeout: WAIT,
      })
      await page.click('#confirm >> text=Close it')
      await page.waitForSelector(
        '[data-group="close"] .said:has-text("your Tade on it is not running")',
        {
          timeout: WAIT,
        },
      )
      await page.goBack()
      await page.waitForSelector('h1:has-text("Inbox")', { timeout: WAIT })
      if (SHOTS) await pictures(page, 'inbox')
      return 'pay’s screen: its queue in order with the next marked and why the rest waits, what is set aside, Close confirmed in the sheet and answered in the server’s words, Back to the Inbox'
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
      await page.waitForSelector('h1:has-text("History")', { timeout: WAIT })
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
      // Emptied, the list is drawn again, filter and all: opened before that, it is drawn shut.
      await page.waitForSelector('[data-task="pay/fix-refunds"]', { timeout: WAIT })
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
      await page.click('button[data-view="tade"]')
      await shows('Your Tade')
      const words = 'hello from the browser harness'
      await page.fill('textarea', words)
      await page.keyboard.press('Enter')
      await page.waitForSelector(`.message:has-text("${words}")`, { timeout: WAIT })
      // The person's own words are said as theirs, not as a user id.
      await page.waitForSelector('.message .who:has-text("You")', { timeout: WAIT })
      return 'said and read back in the open conversation, as yours'
    })

    await step('agents', async () => {
      await page.click('button[data-view="agents"]')
      await page.waitForSelector('h1:has-text("Agents")', { timeout: WAIT })
      if (SHOTS) await pictures(page, 'agents')
      return 'Agents has a heading, and says what an empty list means'
    })

    const key = makeDeviceKey()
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

    await step('revokes', async () => {
      await page.goto(`${origin}/`)
      await linked()
      // Your devices are on You, beside your accounts, your seat and your Tade.
      await page.click('button[data-view="me"]')
      await page.waitForSelector('.you .kv:has-text("laptop")', { timeout: WAIT })
      await page.click('.you .kv:has-text("laptop") >> text=Revoke')
      // Revoking cannot be undone, so the confirm sheet asks once more; no passkey is asked.
      await page.click('#confirm >> text=Revoke it')
      await page.waitForSelector('.you .kv:has-text("laptop") >> text=revoked', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'you')
      return 'the device revoked under You after the confirm sheet'
    })

    // --- Setup, guided: one screen a step, the answer under the button pressed ---

    const config = () => readFile(join(home, 'config.yaml'), 'utf8').catch(() => '')
    const keys = () => readFile(join(nodeHome, 'keys.env'), 'utf8').catch(() => '')
    /** The press made, and no passkey pressed for it: a write is an act of the login. */
    async function once(press: () => Promise<void>, then: () => Promise<unknown>) {
      const before = await presses()
      await press()
      await then()
      const after = await presses()
      if (after !== before)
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
      await page.click('[data-screen="welcome"] >> button:has-text("Start")')
      return 'the welcome lists six steps and which are needed'
    })

    await step('setup node', async () => {
      // No node links in this run, so the step says how to link one, and a look says why not.
      await page.waitForSelector('h2:has-text("Where will your agents run?")', { timeout: WAIT })
      await page.waitForSelector('[data-step="node"][aria-current="true"]', { timeout: WAIT })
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
      await page.waitForSelector('[data-step="models"][aria-current="true"]', { timeout: WAIT })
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
      await page.waitForSelector('[data-step="models"][data-state="done"]', { timeout: WAIT })
      return 'a good key tried and kept with one press, and Models ticked on its row'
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
      if ((await presses()) !== before) throw new Error('the passkey was asked for a write')
      if (SHOTS) await pictures(page, 'setup-signin-refused')
      before = await presses()
      await page.click('ol.steps >> button:has-text("Try again")')
      await page.waitForSelector('a:has-text("Open Claude ↗")', { timeout: WAIT })
      await page.waitForSelector('text=Box ready', { timeout: WAIT })
      await page.waitForSelector('.timer:has-text("more")', { timeout: WAIT })
      if ((await presses()) !== before) throw new Error('the passkey was asked for a write')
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
      if ((await presses()) !== before) throw new Error('the passkey was asked for a write')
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
      await page.waitForSelector('[data-step="github"][data-state="done"]', { timeout: WAIT })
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
        '[data-screen="done"] p:has-text("Nothing runs here until a node is linked")',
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
      await page.click('[data-step="address"] button.title')
      await screen('address')
      // Setup's row opens on the checklist once any step is done.
      await page.click('button[data-view="inbox"]')
      await page.click('button[data-view="setup"]')
      await screen('done')
      return 'the checklist says what each step needs, holds and wants next, the node first, and Setup opens on it from now on'
    })

    await step('finish setup', async () => {
      await page.click('button[data-view="inbox"]')
      // No node linked, so not ready: the Inbox says the node comes first, and opens the checklist.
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
      return 'the Inbox says a node is what holds Setup up, and opens the checklist'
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

    // --- A laptop on the rail: a place of the owner's, its screen, its presses and its Tade ---

    await step('a laptop reports', async () => {
      laptop = await laptopStandIn(server, origin)
      unlinkLaptop = laptop.close
      const id = laptop.id
      // Its first report is in the server's places before the page is asked to read them.
      const until = Date.now() + WAIT
      while (
        !server
          .placesFor(server.owner)
          ?.places()
          .some((one) => one.id === id && one.rev === 12)
      ) {
        if (Date.now() > until) throw new Error('the laptop’s report never reached the server')
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await page.goto(`${origin}/`)
      await linked()
      await page.waitForSelector('body.has-rail', { state: 'attached', timeout: WAIT })
      // This server first, then the laptop, its name, that it is up and what waits there in its label.
      await page.waitForSelector('.rail-tile[aria-label="studio-laptop, up, 3 waiting"]', {
        timeout: WAIT,
      })
      const tiles = await page.evaluate<string[]>(
        "[...document.querySelectorAll('nav.rail .rail-tile')].map((one) => one.getAttribute('aria-label'))",
      )
      if (tiles.length !== 2) throw new Error(`the rail has ${tiles.join(' | ')}`)
      return 'a laptop of the owner’s linked over tade/1 and reported itself, and the rail drew this server and its tile, up, with what waits there'
    })

    const laptopRow = (title: string) => `.place-screen li.row:has(.title:text-is("${title}"))`

    await step('the laptop’s screen', async () => {
      await page.click('nav.rail .rail-tile[aria-label^="studio-laptop"]')
      await page.waitForSelector('.place-screen .place-head h1:has-text("studio-laptop")', {
        timeout: WAIT,
      })
      if (!page.url().includes(`m=${laptop?.id}`)) throw new Error(`the address says ${page.url()}`)
      await page.waitForSelector('.place-project h2:has-text("shop")', { timeout: WAIT })
      await page.waitForSelector('.place-project h2:has-text("docs")', { timeout: WAIT })
      // What waits there, drawn so it can be answered here.
      await page.waitForSelector(`${laptopRow('Fix the cart')} pre.cmd:has-text("pnpm test")`, {
        timeout: WAIT,
      })
      for (const word of ['Allow', 'Deny', 'Stop'])
        await page.waitForSelector(`${laptopRow('Fix the cart')} button:text-is("${word}")`, {
          timeout: 1_000,
        })
      await page.waitForSelector(`${laptopRow('Pick the store')} button:text-is("EU")`, {
        timeout: 1_000,
      })
      await page.waitForSelector(`${laptopRow('Plan the rollout')} button:text-is("Answer…")`, {
        timeout: 1_000,
      })
      await page.waitForSelector(
        `${laptopRow('Fix the cart')} textarea[aria-label="Tell its agent something"]`,
        {
          timeout: 1_000,
        },
      )
      await page.waitForSelector('.place-talk h2:has-text("Tade on studio-laptop")', {
        timeout: 1_000,
      })
      await shows('Your yes on pnpm test, in shop.')
      // Kept across a reload: the address names it.
      await page.reload()
      await linked()
      await page.waitForSelector('.place-screen .place-head h1:has-text("studio-laptop")', {
        timeout: WAIT,
      })
      if (SHOTS) await pictures(page, 'laptop')
      // `pictures` leaves the desk's size, so the rows are pressed at it.
      return 'its screen: each project and agent, the command one waits on with Allow, Deny and Stop, a question’s options, Answer… for several, steer, and Tade on it — kept in the address across a reload'
    })

    await step('the laptop’s presses', async () => {
      const relayed = () => laptop?.acted ?? []
      const was = (verb: string, check: (body: Record<string, unknown>) => boolean) =>
        relayed().some((one) => one.verb === verb && check(one.body))
      await page.click(`${laptopRow('Fix the cart')} button:text-is("Allow")`)
      await page.waitForSelector(
        `${laptopRow('Fix the cart')} .said:has-text("answer done on studio-laptop")`,
        {
          timeout: WAIT,
        },
      )
      if (!was('answer', (body) => body.allow === true && body.approval === 'call_1'))
        throw new Error(`Allow relayed ${JSON.stringify(relayed())}`)
      await page.click(`${laptopRow('Pick the store')} button:text-is("US")`)
      await page.waitForSelector(`${laptopRow('Pick the store')} .said:has-text("reply done")`, {
        timeout: WAIT,
      })
      if (!was('reply', (body) => body.asked === 'ask_1' && JSON.stringify(body.picks) === '[[1]]'))
        throw new Error(`US relayed ${JSON.stringify(relayed())}`)
      // Several questions: picked in a sheet, sent together once every one has an answer.
      await page.click(`${laptopRow('Plan the rollout')} button:text-is("Answer…")`)
      await page.waitForSelector('dialog.pick-sheet[open]', { timeout: WAIT })
      if (!(await page.isDisabled('dialog.pick-sheet >> button:text-is("Send")')))
        throw new Error('the sheet can be sent with nothing picked')
      await page.click('dialog.pick-sheet >> button:text-is("Friday")')
      await page.click('dialog.pick-sheet >> button:text-is("Support")')
      await page.click('dialog.pick-sheet >> button:text-is("Sales")')
      if (SHOTS) await pictures(page, 'laptop-sheet')
      await page.click('dialog.pick-sheet >> button:text-is("Send")')
      await page.waitForSelector('dialog.pick-sheet', { state: 'detached', timeout: WAIT })
      if (
        !was(
          'reply',
          (body) => body.asked === 'ask_2' && JSON.stringify(body.picks) === '[[1],[0,1]]',
        )
      )
        throw new Error(`the sheet relayed ${JSON.stringify(relayed())}`)
      await page.fill(`${laptopRow('Fix the cart')} textarea`, 'Leave the refunds test for now')
      await page.click(`${laptopRow('Fix the cart')} button:text-is("Tell it")`)
      await page.waitForSelector(
        `${laptopRow('Fix the cart')} .place-steer .said:has-text("steer done")`,
        {
          timeout: WAIT,
        },
      )
      if (!was('steer', (body) => body.said === 'Leave the refunds test for now'))
        throw new Error(`steer relayed ${JSON.stringify(relayed())}`)
      // Stopping cannot be undone from here: one more press, in the confirm sheet.
      await page.click(`${laptopRow('Fix the cart')} button:text-is("Stop")`)
      await page.waitForSelector('#confirm[open] >> text=On studio-laptop', { timeout: WAIT })
      await page.click('#confirm >> text=Stop it')
      await page.waitForSelector(`${laptopRow('Fix the cart')} .said:has-text("stop done")`, {
        timeout: WAIT,
      })
      if (!was('stop', (body) => body.confirm === true))
        throw new Error(`Stop relayed ${JSON.stringify(relayed())}`)
      return 'Allow, an option, the sheet of several questions, steer and Stop (after the confirm sheet) each relayed down to the laptop with its own body, and its answer said under the row'
    })

    await step('talking to its Tade', async () => {
      await page.fill(
        'textarea[aria-label="Say something to Tade on studio-laptop"]',
        'Is the cart done?',
      )
      await page.keyboard.press('Enter')
      await page.waitForSelector(
        '.place-say .said:has-text("Tade on studio-laptop is answering")',
        {
          timeout: WAIT,
        },
      )
      if (laptop?.told.join(' · ') !== 'Is the cart done?')
        throw new Error(`the laptop was told ${laptop?.told.join(' · ') || 'nothing'}`)
      if (
        (await page.inputValue('textarea[aria-label="Say something to Tade on studio-laptop"]')) !==
        ''
      )
        throw new Error('what was said is still in the box')
      return 'words said to the laptop’s Tade with Enter, relayed down once, and the box emptied'
    })

    await step('the laptop’s agent opened', async () => {
      await page.click('button[aria-label="Open Fix the cart"]')
      // The away view's own work view, as this machine's Desk draws its own agents.
      await page.waitForSelector('.place-work .work .tlist', { timeout: WAIT })
      await shows('The totals add up now; one refund test is red.')
      await page.waitForSelector('.place-work :text("pnpm test")', { timeout: WAIT })
      if (!laptop?.read.includes('work shop/cart'))
        throw new Error('the laptop was never asked for its agent’s work')
      if (SHOTS) await pictures(page, 'laptop-agent')
      await page.click('button:has-text("← studio-laptop")')
      await page.waitForSelector('.place-project h2:has-text("shop")', { timeout: WAIT })
      return 'an agent there opened in the away view’s own work view, read from the laptop, and back to its list'
    })

    await step('the laptop on a phone', async () => {
      await page.setViewportSize({ width: 390, height: 844 })
      // While a laptop is chosen its screen is the whole page: this server's tabs are not drawn,
      // and the machine pill is the way back.
      if (
        (await page.evaluate<string>(
          "getComputedStyle(document.querySelector('#tabs')).display",
        )) !== 'none'
      )
        throw new Error('this server’s tabs are drawn over the laptop’s screen')
      await page.click('.machine-pill:visible')
      await page.waitForSelector('dialog.sheet[open] .m-row:has-text("studio-laptop")', {
        timeout: WAIT,
      })
      if (SHOTS) await shot(page, 'laptop-machines-phone', 390, 844)
      await page.click('dialog.sheet[open] .m-row >> nth=0')
      await page.waitForSelector('#tabs [data-tab="inbox"]:visible', { timeout: WAIT })
      await page.waitForSelector('main h1:has-text("Inbox")', { timeout: WAIT })
      // And from this server's own Inbox, the pill again to the laptop.
      await page.click('.machine-pill:visible')
      await page.click('dialog.sheet[open] .m-row:has-text("studio-laptop")')
      await page.waitForSelector('.place-screen .place-head h1:has-text("studio-laptop")', {
        timeout: WAIT,
      })
      await page.waitForSelector('.machine-pill:visible .pill-name:has-text("studio-laptop")', {
        timeout: WAIT,
      })
      const wider = await page.evaluate<number>(
        'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth',
      )
      if (wider > 1) throw new Error(`the laptop’s screen is ${wider}px wider than a phone`)
      await page.setViewportSize({ width: 1280, height: 720 })
      return 'on a phone the laptop’s screen is the page, the machine pill opens the sheet of machines, back to this server’s Inbox and to the laptop again, no wider than the phone'
    })

    // --- Every screen, walked at a desk's size and a phone's ---

    await step('every screen, as the owner', () => walk(page, origin, 'owner', []))

    // --- A member: invited, taken up with a passkey of their own, and signed in to their own subscription on You ---

    await server.team.setMode(server.owner, 'team')
    const invited = await server.team.invite(server.owner, { role: 'member', name: 'Mia' })
    const member = await browserOf(made, errors)
    const mia = member.page
    /** The member's id, once they have taken the invitation up. */
    let miaId = ''

    await step('a member joins', async () => {
      failedOn = mia
      await mia.goto(`${origin}/join#i=${invited.secret}`)
      await mia.waitForSelector('h2:has-text("Join as a member")', { timeout: WAIT })
      await mia.click('text=Make my passkey and join')
      await mia.waitForSelector('.you .pane-head h2:has-text("Mia on")', { timeout: WAIT })
      await mia.waitForSelector('#state.is-open', { state: 'attached', timeout: WAIT })
      miaId = server.team.active().find((one) => one.name === 'Mia')?.id ?? ''
      if (miaId === '') throw new Error('nobody called Mia uses the server')
      return 'the invitation taken up in a browser of the member’s own with their own passkey, onto You'
    })

    const ownSignIn = '.you .kv:has-text("Claude subscription")'
    const signInHere = '.you .sign-in-here'

    const SIZE_OF = { desk: [1440, 900], phone: [390, 844] } as const

    /** The member's sign-in to Claude on You, through every stage, at the size the page is. */
    async function signsIn(size: keyof typeof SIZE_OF, again: boolean) {
      const before = await member.presses()
      await mia.click(`${ownSignIn} button:has-text("${again ? 'Sign in again' : 'Sign in'}")`)
      await mia.click(`${signInHere} ol.steps >> button:has-text("Start")`)
      await mia.waitForSelector(`${signInHere} >> text=Starting a box`, { timeout: 2_000 })
      await mia.waitForSelector(`${signInHere} >> text=Box ready`, { timeout: WAIT })
      await mia.waitForSelector(`${signInHere} a:has-text("Open Claude ↗")`, { timeout: WAIT })
      // The countdown: how long the link and its code wait on the node.
      await mia.waitForSelector(`${signInHere} .timer:has-text("more")`, { timeout: WAIT })
      const wider = await mia.evaluate<number>(
        'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth',
      )
      if (wider > 1) throw new Error(`the sign-in is ${wider}px wider than the screen at ${size}`)
      if (SHOTS) await shot(mia, `member-signin-${size}`, SIZE_OF[size][0], SIZE_OF[size][1])
      await mia.fill(`${signInHere} input[name="code"]`, 'FAKE-code#state')
      await mia.click(`${signInHere} button:has-text("Finish")`)
      // Each stage as the node sees it, never a countdown beside them.
      await mia.waitForSelector(
        `${signInHere} ul.stages li.is-now:has-text("Claude checking the code")`,
        {
          timeout: WAIT,
        },
      )
      await mia.waitForSelector(
        `${signInHere} ul.stages li.is-done:has-text("Code sent to the box")`,
        {
          timeout: 1_000,
        },
      )
      if (await mia.evaluate<boolean>("document.querySelector('.you .timer') !== null"))
        throw new Error(`a countdown is drawn beside the stages at ${size}`)
      if (SHOTS)
        await shot(mia, `member-signin-finishing-${size}`, SIZE_OF[size][0], SIZE_OF[size][1])
      await mia.waitForSelector(
        `${ownSignIn}:has-text("Signed in: yours, used only for work you ask for")`,
        {
          timeout: WAIT,
        },
      )
      if ((await member.presses()) !== before)
        throw new Error(`the passkey was asked for a sign-in at ${size}`)
    }

    await step('a member signs in on You', async () => {
      await mia.setViewportSize({ width: 1440, height: 900 })
      await mia.waitForSelector(`${ownSignIn}:has-text("Not signed in")`, { timeout: WAIT })
      // Setup is the owner's and admins': a member signs in from You, never from there.
      await signsIn('desk', false)
      const kept = await keys()
      const theirs = `TADE_NODE_KEY_SUBSCRIPTION_${miaId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}=`
      if (!kept.includes(theirs)) throw new Error('the member’s sign-in is not kept as theirs')
      // And again on a phone: the same box, link, countdown, code and stages, at its width.
      await mia.setViewportSize({ width: 390, height: 844 })
      await signsIn('phone', true)
      await mia.setViewportSize({ width: 1280, height: 720 })
      return 'Sign in on You at a desk’s size and a phone’s: the box, the link, the countdown, the code carried and each stage, no passkey asked, kept on the node as the member’s own'
    })

    await step('every screen, as a member', () =>
      walk(mia, origin, 'member', ['setup', 'people', 'intake', 'grants', 'records']),
    )
    await member.context.close().catch(() => {})

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    unlinkLaptop()
    await made.close().catch(() => {})
    await server.close().catch(() => {})
    await github.close().catch(() => {})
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
