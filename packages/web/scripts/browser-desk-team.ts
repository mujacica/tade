import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebActing } from '../src/acting.ts'
import type { WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { ChatIn, TaskIn } from '../src/input.ts'
import { Streams } from '../src/peers.ts'
import { projectionKey, type Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { TalkListed } from '../src/talks.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, sayReport, said as words, worstOf } from '../test/browser-plan.ts'
import { said, used } from '../test/desk-talk-world.ts'
import { deskInput, deskTasks } from '../test/desk-world.ts'
import { task as made, NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  DUO_OPEN,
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
  uncut,
} from './desk-harness.ts'

// The orchestrators in the navbar and the agents beside a conversation, in a real browser over the
// real listener: at every size, then one flow as it happens — words to an orchestrator, to an agent,
// and an agent's question answered in its box.
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-team.ts --shots DIR`.

const DESK = SIZES[6] as Size
const LISTED: TalkListed[] = [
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
    fresh: false,
    projects: ['parcel-api', 'harbor-web', 'tally-billing'],
  },
  {
    id: 'bluefin',
    name: 'Bluefin',
    busy: false,
    last: null,
    fresh: true,
    projects: ['kestrel-etl', 'orbit-infra'],
  },
]

const ago = (minutes: number) => NOW - minutes * 60_000
/** The desk's world, with one that has just finished and one that did days ago. */
const first = (): TaskIn[] =>
  deskTasks().map((one) =>
    one.id === 'signal-bot/emoji-fix'
      ? { ...one, since: ago(4) }
      : one.id === 'pantry-app/scan-speed'
        ? { ...one, since: ago(6 * 24 * 60) }
        : one,
  )
const northwind = (): ChatIn[] => [
  said('asked', 31, 'The checkout total is off the edge on my phone.'),
  used('tade_steer', 30.5, {
    task: 'harbor-web/checkout-form',
    message: 'Let the total wrap under its label at 390 px, and add a test.',
  }),
  said('reply', 30, 'The row has a fixed width of 420 px. I told `checkout-form` to fix it.'),
]

let tasks = first()
let talks = LISTED
let busy = false
const chats = new Map<string, ChatIn[]>()
const streams = new Streams()
const held = new Map<string, { reach: Reach; made: ReturnType<typeof projector> }>()
const told: { task: string; said: string }[] = []
const stopped: string[] = []

const inputOf = (reach: Reach) =>
  deskInput({
    reach,
    tasks,
    talk: {
      lines: chats.get(reach.talk ?? 'own') ?? [],
      rev: 'b0',
      busy: busy && reach.talk === 'northwind',
      since: null,
      whose: '',
      mine: true,
      earlier: false,
      known: [],
    },
    ...(talks.length === 0 ? {} : { talks }),
  })

/** The window's beat: every page is sent what changed. */
function beat(): void {
  for (const [key, one] of held) {
    const delta = one.made.beat(inputOf(one.reach), NOW)
    if (delta !== null) streams.push(key, delta, Date.now())
  }
}
const says = (...lines: ChatIn[]) =>
  chats.set('northwind', [...(chats.get('northwind') ?? []), ...lines])
/** A task moved on: made again, so its mark is the one its state has. */
const task = (id: string, over: Partial<TaskIn>) => {
  tasks = tasks.map((one) => {
    if (one.id !== id) return one
    const { mark: _was, ...rest } = one
    return made({ ...rest, ...over })
  })
}

const asking: WebAsking = {
  unlocked: () => true,
  ask: () => Promise.resolve({ did: true, rev: 'b0', said: 'asked' }),
  stop: () => Promise.resolve({ did: true, rev: 'b0', said: 'Stopped.' }),
  keep: () => Promise.resolve('a1b2c3d4e5f6a1b2c3d4e5f6'),
}
const acting = {
  unlocked: () => true,
  steer: (call: { task: string; said: string; was: string }) => {
    told.push({ task: call.task, said: call.said })
    return Promise.resolve({ did: true, rev: call.was, said: 'Told it.' })
  },
  stop: (call: { task: string; was: string }) => {
    stopped.push(call.task)
    return Promise.resolve({ did: true, rev: call.was, said: 'Stopped it.' })
  },
} as unknown as WebActing

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    asking,
    acting,
    streams,
    talks: () => talks,
    readingFor: (reach: Reach) => {
      const key = projectionKey(reach)
      const one = held.get(key) ?? { reach, made: projector(inputOf(reach), NOW) }
      held.set(key, one)
      return one.made
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

function world(): void {
  tasks = first()
  talks = LISTED
  busy = false
  told.length = 0
  chats.clear()
  chats.set('northwind', northwind())
  beat()
}

async function shot(page: Page, name: string): Promise<void> {
  if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
}

async function opened(
  made: Engine,
  origin: string,
  state: object,
  size: Size,
  path: string,
  dark = true,
) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  await page.goto(origin + path)
  return { context, page, noise }
}

// The orchestrators are the tabs at the head of the conversation, and nowhere else: never the rail's or the drawer's.
const NAMES = `[...document.querySelectorAll('.talk-tab-h')].filter((one) => one.checkVisibility()).map((one) => one.firstChild.children[1].textContent).join(', ')`
const ELSEWHERE = `document.querySelectorAll('.rail-tade, .rail-tades, .talks .talk-tab').length`
const BOXES = `[...document.querySelectorAll('.team-agent .team-head > b')].map((one) => one.textContent).join(', ')`
const pressed = (name: string) =>
  `(() => { const one = [...document.querySelectorAll('.talk-tab-h')].filter((x) => x.checkVisibility()).find((x) => x.textContent.includes('${name}')); one?.click(); return one !== undefined })()`

/** Every size: who there is to talk to, on a project's own page too, and who works for the one open. */
async function looked(made: Engine, origin: string, state: object): Promise<void> {
  // Nothing in this world moves, so three sizes are looked at beside each other, each in both themes.
  world()
  const left = SIZES.flatMap((size) => [true, false].map((dark) => ({ size, dark })))
  const some = async () => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      const { size, dark } = next
      const where = `${size.name} ${dark ? 'dark' : 'light'}`
      // A touch layout's own Tade button replaces the collapsed tab strip; open that page directly.
      const direct = size.touch
      const { context, page, noise } = await opened(
        made,
        origin,
        state,
        size,
        direct ? '/?v=tade' : '/?v=agents&j=lumen-cli',
        dark,
      )
      await page.waitForSelector('.tade', { state: 'attached', timeout: 8_000 })
      await page.waitForTimeout(500)
      note(
        'listed nowhere else',
        where,
        (await page.evaluate(ELSEWHERE)) === 0,
        String(await page.evaluate(ELSEWHERE)),
      )
      if (direct) {
        await shot(page, `talk-${size.name}-${dark ? 'dark' : 'light'}`)
      } else {
        // A desk keeps the conversation's tabs, which name every orchestrator and select one.
        const names = await page.evaluate(NAMES)
        note('named', where, names === 'Tade, Northwind, Bluefin', String(names))
        await shot(page, `project-${size.name}-${dark ? 'dark' : 'light'}`)
        note('pressed', where, (await page.evaluate(pressed('Northwind'))) === true, 'Northwind')
        // ⤢ gives the conversation the page, where who works for it is.
        if (size.width > 1100) await page.click('.tade .talk-full')
      }
      await until(page, `document.querySelector('.team-press')?.checkVisibility() === true`)
      await page.waitForTimeout(400)
      await shot(page, `team-${size.name}-${dark ? 'dark' : 'light'}`)
      const at = (await page.evaluate(
        `(() => { const r = document.querySelector('.team-press').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`,
      )) as [number, number]
      await page.mouse.move(at[0], at[1])
      await shot(page, `team-hover-${size.name}-${dark ? 'dark' : 'light'}`)
      await page.click('.team-press')
      await until(page, `document.querySelectorAll('.team-agent').length > 0`)
      await page.waitForTimeout(300)
      const boxes = String(await page.evaluate(BOXES))
      note(
        'its agents',
        where,
        direct
          ? boxes.length > 0
          : boxes === 'checkout-form, refill-limiter, webhook-retries, refund-emails',
        boxes,
      )
      await shot(page, `team-open-${size.name}-${dark ? 'dark' : 'light'}`)
      note(
        'over the page',
        where,
        (await page.evaluate(
          `(() => { const at = document.querySelector('.team').getBoundingClientRect(); return at.left >= 0 && at.right <= innerWidth && at.bottom <= innerHeight })()`,
        )) === true,
        'the overview is on the screen',
      )
      if (size.touch) {
        // Each box's presses, open, are at least 44 by 44 on a touch screen (`team.css`).
        const small = String(
          await page.evaluate(
            `[...document.querySelectorAll('.team-acts .btn')].filter((one) => one.checkVisibility()).filter((one) => { const r = one.getBoundingClientRect(); return r.width < 44 || r.height < 44 }).map((one) => one.getAttribute('aria-label')).join(', ')`,
          ),
        )
        note('box presses', where, small === '', small || 'every one is 44 by 44 or more')
      }
      await page.keyboard.press('Escape')
      await until(page, `document.querySelector('.team').hidden`)
      if (size.height > 480) await measured(page, size, where, 0)
      await uncut(page, where)
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
  await Promise.all([some(), some(), some()])
}

/** One flow as it happens, with the dots moving. */
async function played(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, origin, state, DESK, '/?v=tade')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await until(page, `document.querySelector('.talk-tab-h') !== null`)
  await until(page, `document.querySelector('.team-press')?.checkVisibility() === true`)
  await page.waitForTimeout(400)
  await shot(page, 'flow-0-tade')
  await page.evaluate(pressed('Northwind'))
  await until(page, `document.querySelector('.tade .ti') !== null`)
  await page.click('.team-press')
  await until(page, `document.querySelectorAll('.team-agent').length > 0`)
  await page.waitForTimeout(600)
  const is = async (check: string, body: string, want: unknown) => {
    const got = await page.evaluate(body)
    note(check, 'flow', got === want, `${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
  }
  /** Which dots set off, by their tone, in what follows. */
  const dots = `(() => { globalThis.flew = []; new MutationObserver((all) => { for (const one of all) for (const node of one.addedNodes) if (node.classList?.contains('team-dot')) globalThis.flew.push(node.className.replace('team-dot is-', '')) }).observe(document.querySelector('.team-canvas'), { childList: true }) })()`
  await page.evaluate(dots)
  const flew = async (check: string, want: string) => {
    await is(check, `globalThis.flew.join(' ')`, want)
    await page.evaluate('globalThis.flew.length = 0')
  }

  says(said('asked', -0.01, 'Make the gift card row wrap the same way.'))
  busy = true
  beat()
  await page.waitForTimeout(450)
  await shot(page, 'flow-1-asked')
  await flew('words to the orchestrator', 'you')

  says(
    used('tade_steer', -0.02, {
      task: 'harbor-web/checkout-form',
      message: 'Use the same wrapping rule for the gift card row.',
    }),
  )
  beat()
  await page.waitForTimeout(450)
  await shot(page, 'flow-2-told')
  await flew('words to an agent', 'tade')
  await is(
    'what it was told',
    `[...document.querySelectorAll('.team-agent')].find((one) => one.textContent.includes('checkout-form')).querySelector('.team-told').textContent`,
    'Northwind: Use the same wrapping rule for the gift card row.',
  )

  busy = false
  task('harbor-web/checkout-form', {
    state: 'blocked',
    question: true,
    doing: null,
    reason: { kind: 'clause', said: 'should a long card code wrap, or be cut short?' },
  })
  beat()
  await page.waitForTimeout(450)
  await shot(page, 'flow-3-asks')
  await flew('a question back', 'need')

  await page.evaluate(
    `[...document.querySelectorAll('.team-head')].find((one) => one.textContent.includes('checkout-form')).click()`,
  )
  await is(
    'the cursor is in its box',
    `document.activeElement.getAttribute('aria-label')`,
    'Answer checkout-form',
  )
  await page.keyboard.type('Wrap it.')
  await shot(page, 'flow-4-answering')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(450)
  await shot(page, 'flow-5-answered')
  await flew('your words to it', 'you')
  note(
    'what was sent',
    'flow',
    JSON.stringify(told) ===
      JSON.stringify([{ task: 'harbor-web/checkout-form', said: 'Wrap it.' }]),
    JSON.stringify(told),
  )
  await is('the box is empty again', `document.querySelector('.team-field textarea').value`, '')

  task('harbor-web/checkout-form', {
    state: 'merged',
    finished: true,
    question: false,
    since: NOW,
    reason: { kind: 'clause', said: 'the gift card row wraps like the total' },
  })
  beat()
  await page.waitForTimeout(450)
  await flew('its report', 'done')
  await shot(page, 'flow-6-done')
  // Never from under somebody who has it open.
  await page.keyboard.press('Escape')
  // Ten minutes and a little later, it has left, and is brought back by its count.
  await page.evaluate(`(() => { const was = Date.now; Date.now = () => was() + 11 * 60_000 })()`)
  await until(
    page,
    `![...document.querySelectorAll('.team-agent')].some((one) => one.textContent.includes('checkout-form'))`,
  )
  await is(
    'and its count',
    `document.querySelector('.team-foot .btn-words').textContent`,
    '1 finished earlier',
  )
  await page.click('.team-foot .btn')
  await until(
    page,
    `[...document.querySelectorAll('.team-agent')].some((one) => one.textContent.includes('checkout-form'))`,
  )
  await shot(page, 'flow-7-brought-back')

  // What its row in the sidebar offers is on its box too: stopped there, and opened whole.
  const ON = (task: string, press: string) =>
    `[...document.querySelectorAll('.team-agent')].find((one) => one.textContent.includes('${task}')).querySelector('.team-acts [aria-label="${press} ${task}"]')`
  await page.evaluate(`${ON('refill-limiter', 'Stop')}.click()`)
  await page.waitForTimeout(400)
  note('stopped', 'flow', stopped.join() === 'parcel-api/refill-limiter', stopped.join())
  await page.evaluate(`${ON('refill-limiter', 'More about')}.click()`)
  await page.waitForTimeout(400)
  await shot(page, 'flow-8-menu')
  // The menu is a dialog over the overview: Escape closes the menu, and the overview stays.
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  note(
    'menu over it',
    'flow',
    (await page.evaluate(
      `!document.querySelector('.team').hidden && !document.querySelector('dialog.wmenu[open]')`,
    )) === true,
    'Escape closed the menu and kept the overview',
  )
  const target = String(
    await page.evaluate(
      `(() => { const r = ${ON('refill-limiter', 'Open')}.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height) })()`,
    ),
  )
  note('its presses', 'flow', true, `Open is ${target}`)
  await page.evaluate(`${ON('refill-limiter', 'Open')}.click()`)
  await until(page, `location.search.includes('refill-limiter')`)
  await page.waitForTimeout(400)
  await shot(page, 'flow-9-opened')

  // Another project opened moves no name out of the navbar.
  await page.goto(`${origin}/?v=agents&j=kestrel-etl`)
  await until(page, `document.querySelectorAll('.talk-tab-h').length === 3`)
  await is('still named', NAMES, 'Tade, Northwind, Bluefin')
  // With the one orchestrator it is one tab, `orchestrator`, as the window's, over every agent.
  talks = []
  beat()
  await page.goto(`${origin}/?v=tade`)
  await until(page, `document.querySelector('.team-press')?.checkVisibility() === true`)
  await page.click('.team-press')
  await until(page, `document.querySelectorAll('.team-agent').length > 5`)
  await is('one alone', NAMES, 'orchestrator')
  await page.waitForTimeout(400)
  await shot(page, 'one-orchestrator')
  note('quiet', 'flow', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/**
 * The panel alone, at every size and the Duo open, in both themes: where it stands against its press,
 * the device's own edges, the screens' rail and the composer, and how many agents it shows at once.
 */
async function panel(made: Engine, origin: string, state: object): Promise<void> {
  world()
  talks = []
  beat()
  const left = [...SIZES, DUO_OPEN].flatMap((size) => [true, false].map((dark) => ({ size, dark })))
  const some = async () => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      const { size, dark } = next
      const where = `${size.name} ${dark ? 'dark' : 'light'}`
      const context = await contextOf(made, size, dark, state)
      const page = await context.newPage()
      const noise: string[] = []
      page.on('pageerror', (one) => noise.push(one.message ?? ''))
      // The Duo open is two screens and its hinge, as its browser says them (`browser-desk-threads.ts`).
      const cdp = size.name === 'duo-open' ? await context.newCDPSession(page) : null
      const fold = () =>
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
      await page.goto(`${origin}/?v=tade`)
      await until(page, `document.querySelector('.team-press')?.checkVisibility() === true`)
      await page.waitForTimeout(300)
      await page.click('.team-press')
      await until(page, `document.querySelectorAll('.team-agent').length > 0`)
      await page.waitForTimeout(300)
      await fold()
      const [top, right, bottom, leftInset] = size.insets
      const got = (await page.evaluate(`(() => {
        const box = (one) => one?.checkVisibility() ? one.getBoundingClientRect() : null
        const panel = box(document.querySelector('.team'))
        const press = box(document.querySelector('.team-press'))
        const tabs = box(document.querySelector('body > .tabs'))
        const field = box(document.querySelector('.tade .talk-field, .tade .composer'))
        const rows = [...document.querySelectorAll('.team-agent')].map(box).filter(Boolean)
        const seen = rows.filter((r) => r.top >= panel.top && r.bottom <= panel.bottom + 1).length
        return { panel, press, tabs, field, seen, all: rows.length,
          heights: [...new Set(rows.map((r) => Math.round(r.height)))] }
      })()`)) as {
        panel: DOMRect
        press: DOMRect
        tabs: DOMRect | null
        field: DOMRect | null
        seen: number
        all: number
        heights: number[]
      }
      const p = got.panel
      const inside =
        p.left >= leftInset &&
        p.top >= top &&
        p.right <= size.width - right + 0.5 &&
        p.bottom <= size.height - bottom + 0.5
      note(
        'in the safe area',
        where,
        inside,
        `${Math.round(p.left)},${Math.round(p.top)} → ${Math.round(p.right)},${Math.round(p.bottom)}`,
      )
      const tabs = got.tabs
      const clear =
        tabs === null ||
        p.right <= tabs.left + 0.5 ||
        p.bottom <= tabs.top + 0.5 ||
        tabs.width === 0
      note(
        'clear of the rail',
        where,
        clear,
        tabs === null ? 'no rail' : `rail at ${Math.round(tabs.left)},${Math.round(tabs.top)}`,
      )
      // At the press: a dropdown under it, or a sheet whose top is just under the bar.
      note(
        'at its press',
        where,
        p.top >= got.press.bottom && p.top - got.press.bottom < 24,
        `${Math.round(p.top - got.press.bottom)}px under it`,
      )
      note('rows one height', where, got.heights.length <= 2, got.heights.join(', '))
      note('rows in view', where, true, `${got.seen} of ${got.all}`)
      await shot(page, `panel-${size.name}-${dark ? 'dark' : 'light'}`)
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
  await Promise.all([some(), some(), some()])
}

async function main(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'desk-team-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    // The panel alone, for its pictures: `--panel`.
    if (process.argv.includes('--panel')) return await panel(made, origin, state)
    // Either alone, so the two may run beside each other: `--flow`, `--sizes`.
    if (!process.argv.includes('--sizes')) await played(made, origin, state)
    if (!process.argv.includes('--flow')) await looked(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'team', where: '—', verdict: 'fail', said: words(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
