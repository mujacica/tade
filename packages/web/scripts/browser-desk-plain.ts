import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { ACCOUNTS, AWAY, PLAIN } from '../test/desk-plain-world.ts'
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
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams: new Streams(),
    plain: { read: async (page, wanted) => PLAIN[page](wanted) },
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
      return { ...AWAY(Date.now()), code: 'press' in call && call.press === 'code' ? code : null }
    },
    readingFor: (reach: Reach) => {
      const made = held.get(reach.device) ?? projector(deskInput({ reach }), NOW)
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

/** Only the looks with this in their name: `--look=settings`. */
const LOOK = process.argv.find((one) => one.startsWith('--look='))?.slice('--look='.length) ?? ''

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
  does?(page: Page): Promise<void>
  /** Drawn as a device whose passkey works. */
  passkey?: true
}

const LOOKS: Look[] = [
  ...[...Object.keys(PLAIN), 'accounts', 'devices'].map((view) => ({
    name: `plain-${view}`,
    path: `?v=${view}`,
  })),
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
  { name: 'plain-branch', path: '?v=branches', does: (page) => press(page, 'New branch') },
  {
    name: 'plain-branch-agent',
    path: '?v=branches',
    does: (page) => press(page, 'Rename its branch'),
  },
  { name: 'plain-reload', path: '?v=updates', does: (page) => press(page, 'Reload') },
  { name: 'plain-agent', path: '?v=start', does: (page) => press(page, 'New agent') },
  { name: 'plain-code', path: '?v=devices', does: (page) => press(page, 'Make a pairing link') },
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
    name: 'plain-off-sure',
    path: '?v=extensions',
    passkey: true,
    does: (page) => press(page, 'Turn it off'),
  },
  { name: 'plain-publish', path: '?v=templates&at=publish/fix-a-bug', passkey: true },
  {
    name: 'plain-publish-sure',
    path: '?v=templates&at=publish/fix-a-bug',
    passkey: true,
    does: (page) => press(page, 'Publish it', true),
  },
  // The rows a move is made from, all of one move, and why one stays here.
  { name: 'plain-move-here', path: '?v=move&at=to/studio/harbor-web/export' },
  { name: 'plain-move-kept', path: '?v=move&at=to/studio/harbor-web/kept', passkey: true },
  { name: 'plain-move-one', path: '?v=move&at=to/studio/harbor-web/export', passkey: true },
  { name: 'plain-move-hand', path: '?v=move&at=to/studio/harbor-web/the-table', passkey: true },
  {
    name: 'plain-move-sure',
    path: '?v=move&at=to/studio/harbor-web/the-table',
    passkey: true,
    does: (page) => press(page, 'Hand over to studio', true),
  },
  { name: 'plain-account', path: '?v=accounts', does: (page) => press(page, 'Add an account') },
]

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

async function looked(made: Engine, origin: string, state: object, size: Size, dark: boolean) {
  const looks = LOOKS.filter((one) => one.name.includes(LOOK))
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
      await look.does?.(page)
      if (shots !== null) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      await uncut(page, where)
      await spoken(page, where)
      await measured(page, size, where)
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
    `{ const pick = document.querySelector('.plain-form select'); pick.value = 'pi'; pick.form.requestSubmit() }`,
  )
  await page.waitForTimeout(400)
  const set = asked.at(-1) ?? {}
  note('set', 'used', set.verb === 'set' && set.value === 'pi', JSON.stringify(set))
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
      `{ const pick = document.querySelector('.plain-form select'); pick.value = 'pi'; pick.form.requestSubmit() }`,
    )
    await page.waitForTimeout(500)
    const came = String(await page.evaluate(`document.querySelector('.plain-screen').innerText`))
    note(`maybe set, ${turn}`, 'used', came.includes('may have been done already'), 'it says so')
  }
  note('the same press', 'used', keys.length === 2 && keys[0] === keys[1], keys.join(', '))
  await go(page, origin, '?v=notes')
  await press(page, 'Forget it')
  note('asks twice', 'used', asked.at(-1)?.verb === 'set', 'one press forgets nothing')
  await press(page, 'Forget it? Press again')
  await page.waitForTimeout(300)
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
  await page.evaluate(
    `[...document.querySelectorAll('.plain-screen a.btn')].find((one) => one.textContent === 'Turn it on')?.click()`,
  )
  await page.waitForTimeout(600)
  note('shown first', 'proved', page.url().includes('on/server/linear'), page.url())
  const words = String(await page.evaluate(`document.querySelector('.plain-blocks').innerText`))
  note(
    'all of it',
    'proved',
    words.includes('linear-mcp-server-with-a-name') && words.includes('mcp_linear_create'),
    words.slice(-80),
  )
  await press(page, 'Turn it on')
  const before = await page.evaluate('globalThis.tadeGot')
  note('asks twice', 'proved', sent.length === 0 && before === 0, 'one press turns nothing on')
  await press(page, 'Press again, then use your passkey')
  await page.waitForTimeout(500)
  const body = JSON.parse(sent[0] ?? '{}') as Record<string, unknown>
  note(
    'the passkey goes with it',
    'proved',
    (await page.evaluate('globalThis.tadeGot')) === 1 &&
      body.name === 'linear' &&
      body.was === 'w1' &&
      typeof body.proof === 'object',
    sent[0]?.slice(0, 120) ?? 'nothing was sent',
  )
  const came = String(await page.evaluate(`document.querySelector('.plain-screen').innerText`))
  // The machine is asked on an address with no passkey, so it says where instead.
  note(
    'the machine decides',
    'proved',
    came.includes('Do this at the machine') && !asked.some((one) => one.verb === 'enable'),
    'refused at an address with no passkey',
  )
  await context.close()
}

/** Moved only after all of it was drawn, by the second press, with the passkey's answer. */
async function movedAway(made: Engine, origin: string, state: object): Promise<void> {
  asked.length = 0
  const context = await contextOf(made, SIZES[6], false, state)
  await withPasskey(context)
  const sent: string[] = []
  await context.route('**/api/act/move', async (route) => {
    sent.push(route.request().postData() ?? '')
    const got = await route.fetch()
    await route.fulfill({ status: got.status(), body: await got.text() })
  })
  const page = await context.newPage()
  await go(page, origin, '?v=queued')
  await page.evaluate(
    `[...document.querySelectorAll('.plain-screen a.btn')].find((one) => one.textContent.startsWith('Move'))?.click()`,
  )
  await page.waitForTimeout(600)
  note('from the queue', 'moved', page.url().includes('v=move'), page.url())
  await page.evaluate(
    `[...document.querySelectorAll('.plain-screen a.btn')].find((one) => one.getAttribute('href')?.includes('harbor-web/export') || one.getAttribute('href')?.includes('harbor-web%2Fexport'))?.click()`,
  )
  await page.waitForTimeout(600)
  const words = String(await page.evaluate(`document.querySelector('.plain-blocks')?.innerText`))
  note(
    'all of it',
    'moved',
    words.includes('Fix the export button') && words.includes('is paused, so it waits there'),
    words.slice(-80),
  )
  await press(page, 'Move to studio')
  note(
    'asks twice',
    'moved',
    sent.length === 0 && (await page.evaluate('globalThis.tadeGot')) === 0,
    'one press moves nothing',
  )
  await press(page, 'Press again, then use your passkey')
  await page.waitForTimeout(500)
  const body = JSON.parse(sent[0] ?? '{}') as Record<string, unknown>
  note(
    'the passkey goes with it',
    'moved',
    body.task === 'harbor-web/export' &&
      body.to === 'studio' &&
      body.project === 'harbor-web' &&
      body.was === 'w-move' &&
      body.machine === undefined &&
      typeof body.proof === 'object',
    sent[0]?.slice(0, 160) ?? 'nothing was sent',
  )
  note('the machine decides', 'moved', !asked.some((one) => one.verb === 'move'), 'refused here')
  await context.close()
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-plain-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const only = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : SIZES
    for (const size of only)
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    await used(made, origin, state)
    await proved(made, origin, state)
    await movedAway(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('plain', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
