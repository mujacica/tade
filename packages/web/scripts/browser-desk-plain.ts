import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { waitingItems } from '@tade/core/pure'
import type { Outcome, WebActing } from '../src/acting.ts'
import { PLAIN_VIEWS } from '../src/assets/next/plain.js'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { ACCOUNTS, AWAY, PLAIN, USAGE_REST } from '../test/desk-plain-world.ts'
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
  type Size,
  shots,
  spoken,
  uncut,
} from './desk-harness.ts'

// The Desk's plain screens in a real browser at every size it is for: each one
// looked at, a form opened and filled in, a press that asks once more. Run as
// `browser-desk.ts` is, by hand and never in CI.

const asked: Record<string, unknown>[] = []
const did = (verb: string, call: { was: string }): Promise<Outcome> => {
  asked.push({ verb, ...call })
  return Promise.resolve({ did: true, rev: call.was, said: `${verb}: done.` })
}
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [name, (call: { was: string }) => did(name, call)]),
]) as unknown as WebActing

const held = new Map<string, ReturnType<typeof projector>>()

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams: new Streams(),
    plain: {
      read: async (page, wanted) => {
        const answer = PLAIN[page](wanted)
        return page === 'usage' && wanted.at === 'rest/project'
          ? { ...answer, usage: USAGE_REST }
          : answer
      },
    },
    accounts: {
      carry: async (call) => {
        asked.push({ ...call })
        return { ...ACCOUNTS, said: call.do === 'look' ? null : `${call.do}: done.` }
      },
    },
    awayThere: async (call) => {
      asked.push({ ...call })
      const code = {
        url: `https://tade.example.com/pair#${'k'.repeat(90)}`,
        device: 'new',
        secondsLeft: 540,
      }
      const pressed = 'press' in call ? call.press : ''
      // Linking a Tade Server: what to approve at its desk, and the code to compare there.
      const linking = {
        server: 'tade.example.com',
        approve: `https://tade.example.com/desk/link#${'c'.repeat(64)}`,
        code: '4821-7730',
        fingerprint: `SHA256:${'Zm9vYmFy'.repeat(5)}`,
        minutes: 10,
      }
      return {
        ...AWAY(Date.now()),
        code: pressed === 'code' ? code : null,
        linking: pressed === 'link' ? linking : null,
      }
    },
    readingFor: (reach: Reach) => {
      const made = held.get(reach.device) ?? projector(withProposal(deskInput({ reach })), NOW)
      held.set(reach.device, made)
      return made
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

/** Proposed work waiting in the Inbox, as the window's fold puts it (`waitingItems`): a parked task. */
const PROPOSED = 'parcel-api/old-sdk'
function withProposal(input: ReturnType<typeof deskInput>): ReturnType<typeof deskInput> {
  const proposal = {
    task: PROPOSED,
    schedule: 'sentry.new-errors',
    key: 'f1',
    title: 'Fix the flaky upload retry',
    links: [],
    at: NOW - 60_000,
  }
  const waiting = waitingItems({ tasks: [], proposals: [{ proposal, settled: null }], now: NOW })
  return {
    ...input,
    inbox: { waiting: waiting.map((one) => ({ ...one, doc: null })), answered: [] },
  }
}

/** Only the looks with one of these in their name: `--look=settings` or `--look=a,b`. */
const LOOK = (
  process.argv.find((one) => one.startsWith('--look='))?.slice('--look='.length) ?? ''
).split(',')
/** Only the sizes with one of these in their name: `--size=phone,desk`. */
const SIZE = (
  process.argv.find((one) => one.startsWith('--size='))?.slice('--size='.length) ?? ''
).split(',')

/**
 * A device whose passkey works here. This check is served on the loopback
 * address, which never asks for one, so the answer that says whether one works
 * is changed on its way in, and the authenticator is a stand-in. What the
 * machine makes of the press is its own, and it refuses it.
 */
async function withPasskey(context: Context): Promise<void> {
  await context.route('**/api/devices', async (route) => {
    const got = JSON.parse(await (await route.fetch()).text()) as { you?: object }
    const passkey = { asks: true, made: true, proven: true, hours: 12 }
    await route.fulfill({ json: { ...got, you: { ...got.you, passkey } } })
  })
  await context.route('**/api/passkey/challenge', async (route) => {
    await route.fulfill({
      json: { ceremony: 'get', options: { challenge: 'AAEC', allowCredentials: [] } },
    })
  })
  await context.addInitScript({
    content: `{
      const bytes = new Uint8Array([1, 2, 3]).buffer
      const made = { rawId: bytes, response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes } }
      globalThis.tadeGot = 0
      Object.defineProperty(navigator, 'credentials', {
        value: { get: async () => { globalThis.tadeGot += 1; return made } },
      })
    }`,
  })
}

interface Look {
  name: string
  path: string
  does?(page: Page, context: Context): Promise<void>
  /** Drawn as a device whose passkey works. */
  passkey?: true
}

const LOOKS: Look[] = [
  // Only the pages the page still draws: Branches, Automations and Proposed work are
  // the Agents list's sections now (`browser-side-press.ts` follows their old addresses).
  ...[
    ...Object.keys(PLAIN).filter((view) => PLAIN_VIEWS.includes(view)),
    'accounts',
    'devices',
  ].map((view) => ({
    name: `plain-${view}`,
    path: `?v=${view}`,
  })),
  {
    name: 'plain-usage-rest',
    path: '?v=usage&at=rest/project',
    does: async (page) => {
      await page.waitForSelector('.ub-row.is-other', { state: 'attached', timeout: 8_000 })
      await page.evaluate(
        `document.querySelector('.ub-row.is-other')?.scrollIntoView({ block: 'center', inline: 'nearest' })`,
      )
    },
  },
  {
    name: 'plain-settings-foot',
    path: '?v=settings',
    does: async (page) => {
      await page.evaluate(
        `document.querySelector('.settings-home [data-key="tade-itself"]')?.scrollIntoView({ block: 'end' })`,
      )
    },
  },
  { name: 'plain-settings-group', path: '?v=settings&at=agents' },
  {
    name: 'plain-settings-setup',
    path: '?v=settings',
    does: async (page, context) => {
      await context.route('**/api/accounts', (route) =>
        route.fulfill({ json: { ...ACCOUNTS, accounts: [] } }),
      )
      await page.reload()
      await page.waitForSelector('.set-banner:not([hidden])', { timeout: 8_000 })
      await context.unroute('**/api/accounts')
    },
  },
  {
    name: 'plain-set',
    path: '?v=settings',
    does: async (page) => {
      await firstGroup(page)
      await press(page, 'Change')
    },
  },
  {
    name: 'plain-key',
    path: '?v=settings',
    does: async (page) => {
      await firstGroup(page)
      await press(page, 'Set it')
    },
  },
  { name: 'plain-note', path: '?v=notes', does: (page) => press(page, 'Add a note') },
  {
    name: 'plain-retell',
    path: '?v=queued',
    does: (page) => press(page, 'Change what it is told'),
  },
  { name: 'plain-reload', path: '?v=updates', does: (page) => press(page, 'Reload') },
  { name: 'plain-agent', path: '?v=start', does: (page) => press(page, 'New agent') },
  {
    name: 'plain-code',
    path: '?v=devices',
    does: (page) => press(page, 'Show QR and pairing code'),
  },
  { name: 'plain-one', path: '?v=extensions&at=one/extension/sentry' },
  { name: 'plain-on-here', path: '?v=extensions&at=on/server/linear' },
  { name: 'plain-on-unknown', path: '?v=extensions&at=on/server/shelf' },
  { name: 'plain-on', path: '?v=extensions&at=on/server/linear', passkey: true },
  {
    name: 'plain-on-sure',
    path: '?v=extensions&at=on/server/linear',
    passkey: true,
    does: (page) => press(page, 'Turn it on', true),
  },
  {
    name: 'plain-off',
    path: '?v=extensions&at=one/extension/sentry',
    does: async (page) => page.click('.plain-screen [role="switch"]'),
  },
  { name: 'plain-publish', path: '?v=templates&at=publish/fix-a-bug', passkey: true },
  {
    name: 'plain-publish-sure',
    path: '?v=templates&at=publish/fix-a-bug',
    passkey: true,
    does: (page) => press(page, 'Publish it', true),
  },
  { name: 'plain-account', path: '?v=accounts', does: (page) => press(page, 'Add an account') },
  // The presses a device was missing (the Away spike's piece 4).
  { name: 'plain-proposal-start', path: '?v=proposals', does: (page) => press(page, 'Start it') },
  { name: 'plain-proposal-hand', path: '?v=proposals', does: (page) => press(page, 'Hand to') },
  { name: 'plain-finished-sure', path: '?v=finished', does: (page) => press(page, 'Close all') },
  { name: 'plain-link', path: '?v=devices', does: (page) => press(page, 'Link one', true) },
  { name: 'plain-linking', path: '?v=devices', does: (page) => linked(page) },
]

/** A Tade Server linked: its address given, and what to approve at its desk drawn. */
async function linked(page: Page): Promise<void> {
  // Devices is the machine's own answer, which a loaded machine can be slow to give.
  await page.waitForSelector('.plain-screen button:has-text("Link one")', { timeout: 8_000 })
  await press(page, 'Link one')
  await page.waitForSelector('.plain-form input', { timeout: 8_000 })
  await page.fill('.plain-form input', 'https://tade.example.com')
  await press(page, 'Save')
  await page.waitForTimeout(400)
  await page.evaluate(
    `[...document.querySelectorAll('.plain-row')].find((one) => one.textContent.includes('desk'))?.scrollIntoView({ block: 'center' })`,
  )
}

async function press(page: Page, words: string, into = false): Promise<void> {
  await page.evaluate(
    `const one = [...document.querySelectorAll('.plain-screen button')].find((one) => one.checkVisibility() && one.textContent.trim().startsWith(${JSON.stringify(words)})); one?.click(); if (${into}) one?.scrollIntoView({ block: 'center' })`,
  )
  await page.waitForTimeout(300)
}

/**
 * Settings' first group, which `?v=settings` opened until its first page became
 * the index of sections (`settings-home.js`): the machine's own first, by its tabs.
 */
async function firstGroup(page: Page): Promise<void> {
  const at = String(
    await page.evaluate(
      `fetch('/api/plain/settings').then((one) => one.json()).then((body) => body.tabs[0]?.at ?? '')`,
    ),
  )
  await page.goto(new URL(`/?v=settings&at=${encodeURIComponent(at)}`, page.url()).href)
  await page.waitForSelector('.plain-screen .mh', { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(600)
}

async function go(page: Page, origin: string, path: string): Promise<void> {
  await page.goto(`${origin}/${path}`)
  await page.waitForSelector('.plain-screen .mh', { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(600)
}

/** The shared reading column, and every Usage bar inside the track that holds it. */
async function plainFit(page: Page, where: string, usage: boolean): Promise<void> {
  const shape = (await page.evaluate(`(() => {
    const scroll = document.querySelector('.plain-screen > .scroll')
    const col = scroll?.querySelector(':scope > .col')
    if (!(scroll instanceof HTMLElement) || !(col instanceof HTMLElement)) return null
    const outside = scroll.getBoundingClientRect()
    const column = col.getBoundingClientRect()
    const row = col.querySelector('.ub-row')
    const meter = row?.querySelector('.ub-meter')
    const bars = [...col.querySelectorAll('.ub-meter')].map((track) => {
      const bar = track.firstElementChild
      if (!(bar instanceof HTMLElement)) return { name: '', inside: false }
      const t = track.getBoundingClientRect()
      const b = bar.getBoundingClientRect()
      return {
        name: track.parentElement?.textContent ?? '',
        inside: b.left >= t.left - 1 && b.right <= t.right + 1,
      }
    })
    return {
      width: column.width,
      left: Math.abs(column.left - outside.left - parseFloat(getComputedStyle(scroll).paddingLeft)),
      sideways: Math.max(
        scroll.scrollWidth - scroll.clientWidth,
        document.scrollingElement ? document.scrollingElement.scrollWidth - innerWidth : 0,
      ),
      rows: col.querySelectorAll('.ub-row').length,
      rowClient: row instanceof HTMLElement ? row.clientWidth : 0,
      rowScroll: row instanceof HTMLElement ? row.scrollWidth : 0,
      meterRow: meter instanceof HTMLElement ? getComputedStyle(meter).gridRowStart : '',
      bars,
    }
  })()`)) as {
    width: number
    left: number
    sideways: number
    rows: number
    rowClient: number
    rowScroll: number
    meterRow: string
    bars: { name: string; inside: boolean }[]
  } | null
  if (shape === null) {
    note('plain column', where, false, 'no plain reading column was drawn')
    return
  }
  note(
    'plain column',
    where,
    // Usage and money takes the pane's width (`settings.css`'s `.is-usage`); the rest keep 54rem.
    (usage ? shape.width <= 1792 : shape.width <= 865) && shape.left <= 1,
    `${Math.round(shape.width)}px wide, ${Math.round(shape.left)}px from the reading edge`,
  )
  if (!usage) return
  const bad = shape.bars.filter((one) => !one.inside)
  const narrow = shape.width <= 720 && shape.meterRow !== '2'
  const ok =
    shape.rows > 0 &&
    shape.sideways <= 1 &&
    shape.rowScroll <= shape.rowClient + 1 &&
    !narrow &&
    bad.length === 0
  const said =
    shape.rows === 0
      ? 'no ranked rows were drawn'
      : shape.sideways > 1
        ? `${Math.ceil(shape.sideways)}px of sideways scroll`
        : shape.rowScroll > shape.rowClient + 1
          ? `a row is ${shape.rowScroll - shape.rowClient}px wider than its column`
          : narrow
            ? 'a narrow column keeps the desktop row'
            : bad.length > 0
              ? bad.map((one) => one.name).join('; ')
              : 'every bar is inside its track; no sideways scroll'
  note('usage bars', where, ok, said)
}

/**
 * No head row holds only a way back (`pane.css`'s `is-top`): ‹ alone on a band
 * between the top bar and the page took half a Duo on Usage and money, and
 * Settings said its name twice. And the page's name is said once on screen.
 */
const HEADS = `(() => {
  const shown = (one) => one instanceof HTMLElement && one.checkVisibility({ checkVisibilityCSS: true }) && one.getBoundingClientRect().height > 1 && one.getBoundingClientRect().width > 1
  const lone = [...document.querySelectorAll('.mh')].filter(shown).filter((head) => {
    const back = [...head.querySelectorAll(':scope > .back')].some(shown)
    if (!back) return false
    const rest = [...head.children].filter((one) => !one.classList.contains('back')).filter(shown)
    return rest.every((one) => (one.innerText ?? '').trim() === '' && one.querySelector('a, button, input, select') === null)
  })
  const name = document.querySelector('.plain-screen .mh h2')?.textContent?.trim() ?? ''
  const said = name === '' ? 0 : [...document.querySelectorAll('.top-inbox > span, .plain-screen .mh h2, .set-named')]
    .filter(shown).filter((one) => one.textContent.trim() === name).length
  const touch = matchMedia('(pointer: coarse) and (max-width: 1100px)').matches
  const back = !touch || [...document.querySelectorAll('.top-back, .plain-screen .mh .back')].filter(shown).length === 1
  const broken = [...document.querySelectorAll('.set-words b')].filter(shown)
    .filter((one) => one.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(one).fontSize))
    .map((one) => one.textContent)
  return { back, broken, lone: lone.map((one) => Math.round(one.getBoundingClientRect().height)), name, said }
})()`

async function heads(page: Page, where: string): Promise<void> {
  const got = (await page.evaluate(HEADS)) as {
    lone: number[]
    name: string
    said: number
    back: boolean
    broken: string[]
  }
  note(
    'heads',
    where,
    got.lone.length === 0 && got.said === 1 && got.back && got.broken.length === 0,
    got.lone.length > 0
      ? `a head ${got.lone.join(', ')}px high holds only Back`
      : got.said !== 1
        ? `${got.name} is said ${got.said} times`
        : !got.back
          ? 'a touch screen has no way back'
          : got.broken.length > 0
            ? `a row's title is broken over lines: ${got.broken.join(', ')}`
            : 'no head holds only Back; the name is said once',
  )
}

async function looked(made: Engine, origin: string, state: object, size: Size, dark: boolean) {
  const looks = LOOKS.filter((one) => LOOK.some((part) => one.name.includes(part)))
  await lookedAs(
    made,
    origin,
    state,
    size,
    dark,
    looks.filter((one) => one.passkey !== true),
  )
  const keyed = looks.filter((one) => one.passkey === true)
  if (keyed.length > 0) await lookedAs(made, origin, state, size, dark, keyed, true)
}

async function lookedAs(
  made: Engine,
  origin: string,
  state: object,
  size: Size,
  dark: boolean,
  looks: readonly Look[],
  passkey = false,
) {
  const context = await contextOf(made, size, dark, state)
  if (passkey) await withPasskey(context)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  for (const look of looks) {
    const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
    try {
      await go(page, origin, look.path)
      await look.does?.(page, context)
      if ((size.name as string) === 'sidebar') {
        // A narrow reading pane in a wide window: container rules, not the
        // viewport's media queries, must lay its contents out.
        await page.evaluate(`(() => {
          document.body.style.gridTemplateColumns = '64px 420px minmax(0, 1fr)'
          const pane = document.querySelector('main.pane.screen-pane')
          if (pane instanceof HTMLElement) pane.style.gridColumn = '2'
        })()`)
      }
      if (shots !== null) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      await uncut(page, where)
      await spoken(page, where)
      await measured(page, size, where)
      await plainFit(page, where, look.name.startsWith('plain-usage'))
      await heads(page, where)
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

/** Found by name, filled in, asked twice, read on and left again. */
async function used(made: Engine, origin: string, state: object): Promise<void> {
  asked.length = 0
  const context = await contextOf(made, SIZES[6], false, state)
  const page = await context.newPage()
  await go(page, origin, '?v=settings')
  await firstGroup(page)
  await press(page, 'Change')
  await page.evaluate(
    `{ const pick = document.querySelector('.plain-form select'); pick.value = 'high'; pick.form.requestSubmit() }`,
  )
  await page.waitForTimeout(400)
  const set = asked.at(-1) ?? {}
  note('set', 'used', set.verb === 'set' && set.value === 'high', JSON.stringify(set))
  // Something in between answers: it may have been done, and by hand it is the same press.
  const keys: string[] = []
  await context.route('**/api/act/set', async (route) => {
    const real = route as unknown as { request(): { postDataJSON(): { key: string } } }
    keys.push(real.request().postDataJSON().key)
    await route.fulfill({ status: 502, body: '<h1>Bad gateway</h1>' })
  })
  await go(page, origin, '?v=settings')
  await firstGroup(page)
  await press(page, 'Change')
  for (const turn of ['first', 'second']) {
    await page.evaluate(
      `{ const pick = document.querySelector('.plain-form select'); pick.value = 'high'; pick.form.requestSubmit() }`,
    )
    await page.waitForTimeout(500)
    const came = String(await page.evaluate(`document.querySelector('.plain-screen').innerText`))
    note(`maybe set, ${turn}`, 'used', came.includes('may have been done already'), 'it says so')
  }
  note('the same press', 'used', keys.length === 2 && keys[0] === keys[1], keys.join(', '))
  await go(page, origin, '?v=notes')
  // One press, as the window's `×` on a note forgets it: no confirm (9fca8003a, "Away asks only
  // where the window asks").
  await press(page, 'Forget it')
  await page.waitForTimeout(300)
  const confirmed = await page.evaluate(`document.querySelector('dialog.confirm[open]') !== null`)
  note('asks once', 'used', confirmed === false, 'no confirm over a forget')
  note('forgot', 'used', asked.at(-1)?.change === 'forget', JSON.stringify(asked.at(-1)))
  await press(page, 'Show more')
  await page.waitForTimeout(300)
  await go(page, origin, '?v=start')
  await press(page, 'New agent')
  await page.keyboard.type('Fix the export button')
  await press(page, 'Save')
  await page.waitForTimeout(300)
  const agent = asked.at(-1) ?? {}
  note(
    'agent',
    'used',
    agent.verb === 'agent' && agent.words === 'Fix the export button',
    JSON.stringify(agent),
  )
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  note('left', 'used', !page.url().includes('v=start'), page.url())
  await go(page, origin, '?v=search')
  await page.evaluate(`document.querySelector('.plain-find input').focus()`)
  await page.keyboard.type('harbour')
  await page.waitForTimeout(700)
  const found = await page.evaluate(
    `document.querySelector('.plain-row a[href]')?.getAttribute('href') ?? ''`,
  )
  note('words in files', 'used', String(found).includes('at=src/export.ts'), String(found))
  await page.keyboard.press('Escape')
  await page.evaluate('document.activeElement.blur()')
  await page.keyboard.press('/')
  await page.keyboard.type('usage and money')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  note('found', 'used', page.url().includes('v=usage'), page.url())
  await context.close()
}

/** Where on Settings: its home, each group, one setting's own page, the filters and a search. */
const SETTINGS_AT = [
  '',
  'agents',
  'voice',
  'row/orchestrator.thinking',
  'changed',
  'safety',
  'find',
]

/** What of Settings is drawn, and whether its two halves lie on each other or one under the other. */
const HALVES = `(() => {
  const boxOf = (what) => {
    const one = document.querySelector('.plain-screen ' + what)
    const box = one?.checkVisibility() ? one.getBoundingClientRect() : null
    return box === null || box.height === 0 ? null : box
  }
  const [side, main, list] = ['.set-side', '.set-main', '.settings-home'].map(boxOf)
  const apart = side === null || main === null || side.right <= main.left
  const under = side !== null && main !== null && side.bottom <= main.top
  return {
    list: list !== null,
    main: main !== null,
    apart: apart || (list === null && under),
    narrowest: Math.min(...[side, main].filter((one) => one !== null).map((one) => one.width)),
    back: boxOf('.mh .back') !== null,
    find: boxOf('.find-in') !== null,
  }
})()`

/**
 * Settings' list and what is open are side by side or one at a time, at any
 * width, scrolled or not — and still once an agent was opened, whose sheet
 * (`agent.css`) stays on the page: its rule for `.work` once laid the open page
 * over the list. `docked` is room taken by something beside the screen.
 */
async function halved(made: Engine, origin: string, state: object): Promise<void> {
  const sizes = [
    ...[390, 720, 721, 860, 884, 900, 1100, 1440, 1920].map((width) => ({ width, docked: 0 })),
    { width: 1440, docked: 640 },
  ]
  for (const agent of [false, true])
    for (const { width, docked } of sizes) {
      const size = { ...SIZES[6], width, height: 700 } as unknown as Size
      const context = await contextOf(made, size, true, state)
      const page = await context.newPage()
      await page.goto(`${origin}/${agent ? '?t=parcel-api/webhook-retries' : '?v=settings'}`)
      await page.waitForSelector(agent ? '.pane .work-scroll' : '.plain-screen .settings-home', {
        state: 'attached',
        timeout: 8_000,
      })
      // Gone to in the page, never by loading it again: what an agent brought stays.
      const go = (to: string) =>
        page.evaluate(
          `history.pushState({}, '', ${JSON.stringify(to)}); dispatchEvent(new PopStateEvent('popstate', { state: {} }))`,
        )
      for (const at of SETTINGS_AT) {
        const beside = docked === 0 ? '' : `, ${docked} docked beside it`
        const where = `settings ${at || 'home'} @ ${width}${beside}${agent ? ', after an agent' : ''}`
        await go('/?v=settings')
        // The home itself: beside an open group the list is there before the page has moved.
        await page.waitForSelector('.plain-screen .is-home .settings-home', { timeout: 8_000 })
        await page.evaluate(
          `document.querySelector('.plain-screen').style.marginRight = '${docked}px'`,
        )
        if (at === 'find') await page.fill('.plain-screen .find-in', 'push')
        else if (at !== '') await go(`/?v=settings&at=${at}`)
        await page.waitForTimeout(at === 'find' ? 500 : 250)
        for (const down of [0, 300]) {
          await page.evaluate(`document.querySelector('.plain-screen .scroll').scrollTop = ${down}`)
          const seen = (await page.evaluate(HALVES)) as {
            list: boolean
            main: boolean
            apart: boolean
            narrowest: number
            back: boolean
            find: boolean
          }
          const drawn = at === '' ? seen.list : seen.main
          const wayBack = seen.list || seen.back || (at === 'find' && seen.find)
          note(
            'halves',
            `${where}${down === 0 ? '' : ', scrolled'}`,
            drawn && seen.apart && seen.narrowest >= 300 && wayBack,
            JSON.stringify(seen),
          )
        }
      }
      // Where one half is drawn at a time, the head's Back is pressed and the list is there.
      await go('/?v=settings&at=voice')
      await page.waitForSelector('.plain-screen .is-settings:not(.is-home)', {
        state: 'attached',
        timeout: 8_000,
      })
      const alone = (await page.evaluate(HALVES)) as { list: boolean }
      if (!alone.list) {
        await page.click('.plain-screen .mh .back')
        await page.waitForTimeout(250)
        const { list } = (await page.evaluate(HALVES)) as { list: boolean }
        note(
          'back to the list',
          `settings @ ${width}${agent ? ', after an agent' : ''}`,
          list,
          page.url(),
        )
      }
      await context.close()
    }
}

/** Settings' filters: the one that is on said as a link says it, and a thumb's size on a touch screen alone. */
async function filtered(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    const context = await contextOf(made, size, true, state)
    const page = await context.newPage()
    await go(page, origin, '?v=settings')
    const drawn = (await page.evaluate(
      `[...document.querySelectorAll('.set-chip')].map((one) => one.getBoundingClientRect().height)`,
    )) as number[]
    const high = size.touch ? 44 : 32
    note(
      'filters',
      `settings home @ ${size.name}`,
      drawn.length === 2 && drawn.every((one) => one === high),
      `${drawn.join(' and ')} high, ${high} wanted`,
    )
    // Beside an open filter on a desk; a phone shows one at a time.
    await go(page, origin, '?v=settings&at=changed')
    await uncut(page, `settings changed @ ${size.name}`)
    await context.close()
  }
}

/** Turned on only after all of it was drawn, by the second press, with the passkey's answer. */
async function proved(made: Engine, origin: string, state: object): Promise<void> {
  asked.length = 0
  const context = await contextOf(made, SIZES[6], false, state)
  await withPasskey(context)
  const sent: string[] = []
  await context.route('**/api/act/enable', async (route) => {
    sent.push(route.request().postData() ?? '')
    const got = await route.fetch()
    await route.fulfill({ status: got.status(), body: await got.text() })
  })
  const page = await context.newPage()
  await go(page, origin, '?v=extensions')
  await page.click('.set-listing [data-key="server:linear"]')
  await page.waitForTimeout(600)
  // The switch of one that is off turns nothing on: it opens all of it.
  await page.click('.plain-screen [role="switch"]')
  await page.waitForTimeout(600)
  note('shown first', 'proved', page.url().includes('on/server/linear'), page.url())
  const words = String(
    await page.evaluate(`document.querySelector('.set-main .plain-blocks').innerText`),
  )
  note(
    'all of it',
    'proved',
    words.includes('linear-mcp-server-with-a-name') && words.includes('mcp_linear_create'),
    words.slice(-80),
  )
  await press(page, 'Turn it on')
  const before = await page.evaluate('globalThis.tadeGot')
  note('asks twice', 'proved', sent.length === 0 && before === 0, 'one press turns nothing on')
  await page.evaluate(`document.querySelector('dialog.confirm[open] .btn.main')?.click()`)
  await page.waitForTimeout(500)
  const body = JSON.parse(sent[0] ?? '{}') as Record<string, unknown>
  // Two doors (decided 16 Dec): the press asks no passkey of its own.
  note(
    'the second press sends it',
    'proved',
    (await page.evaluate('globalThis.tadeGot')) === 0 &&
      body.name === 'linear' &&
      body.was === 'w1' &&
      !('proof' in body),
    sent[0]?.slice(0, 120) ?? 'nothing was sent',
  )
  await context.close()
}

/** The presses a device was missing, pressed: what reaches the machine, and only on the confirm. */
async function missing(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    asked.length = 0
    const where = `missing ${size.name}`
    const context = await contextOf(made, size, false, state)
    const page = await context.newPage()
    const sure = () =>
      page.evaluate(`document.querySelector('dialog.confirm[open] .btn.main')?.click()`)
    // Proposed work is decided in the Inbox, Start or Leave, as the window's DECISIONS decide it;
    // its old page's address lands there (asked for by the person, 30 Dec).
    await go(page, origin, '?v=proposals')
    note('proposals land in the Inbox', where, new URL(page.url()).search === '', page.url())
    await page.waitForSelector('.list .row', { timeout: 8_000 })
    // It is Tade's to decide first, so it waits under With Tade, folded, as the window's does.
    await page.evaluate(`[...document.querySelectorAll('.list .grp-fold')].find((one) =>
      one.textContent.includes('With Tade') && one.getAttribute('aria-expanded') !== 'true')?.click()`)
    await page.waitForTimeout(300)
    await page.evaluate(`(() => {
      const row = [...document.querySelectorAll('.list li')].find((one) =>
        one.textContent.includes('old-sdk'))
      const start = [...(row?.querySelectorAll('button') ?? [])].find((one) => one.textContent.trim() === 'Start')
      start?.click()
    })()`)
    await page.waitForTimeout(500)
    const started = asked.at(-1) ?? {}
    note(
      'proposal',
      where,
      started.verb === 'proposal' &&
        started.decision === 'start' &&
        started.because === 'started from the Inbox' &&
        started.task === PROPOSED &&
        started.was === String(NOW - 60_000),
      JSON.stringify(started),
    )
    await go(page, origin, '?v=finished')
    await press(page, 'Close all 3')
    note('finished asks first', where, asked.length === 1, `${asked.length} sent by one press`)
    await sure()
    await page.waitForTimeout(300)
    note('finished', where, asked.at(-1)?.verb === 'finished', JSON.stringify(asked.at(-1)))
    await go(page, origin, '?v=devices')
    await linked(page)
    const link = asked.find((one) => one.press === 'link') ?? {}
    note('link', where, link.url === 'https://tade.example.com', JSON.stringify(link))
    const drawn = String(await page.evaluate(`document.querySelector('.plain-screen').innerText`))
    note(
      'linking',
      where,
      drawn.includes('4821-7730') && drawn.includes('tade.example.com’s desk'),
      'the code to compare and where to approve it are drawn',
    )
    await context.close()
  }
}

const PLAIN_SIZES = [
  ...SIZES,
  { name: 'ultrawide', width: 3000, height: 1200, touch: false, insets: [0, 0, 0, 0] },
  { name: 'sidebar', width: 1440, height: 900, touch: false, insets: [0, 0, 0, 0] },
] as const

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-plain-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const available = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : PLAIN_SIZES
    const only = available.filter((one) => SIZE.some((part) => one.name.includes(part)))
    for (const size of only)
      for (const dark of [true, false]) await looked(made, origin, state, size as Size, dark)
    await used(made, origin, state)
    await proved(made, origin, state)
    await missing(made, origin, state)
    await halved(made, origin, state)
    await filtered(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('plain', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
