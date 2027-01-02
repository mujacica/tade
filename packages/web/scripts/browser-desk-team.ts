import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
import { exitFor, insideSafeArea, sayReport, said as words, worstOf } from '../test/browser-plan.ts'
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
  toTalk,
  uncut,
} from './desk-harness.ts'

// The orchestrators in the navbar and the agents beside a conversation, in a real browser over the
// real listener: at every size, then one flow as it happens — words to an orchestrator, to an agent,
// and an agent's question answered in its box.
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-team.ts --shots DIR`.

const DESK = SIZES[6] as Size
const DUO_OPEN_UP = {
  name: 'duo-open-up',
  width: 669,
  height: 951,
  touch: true,
  insets: [84, 0, 34, 0],
} as const
const IPAD = {
  name: 'ipad',
  width: 820,
  height: 1180,
  touch: true,
  insets: [24, 0, 20, 0],
} as const
type TeamSize = Size | typeof DUO_OPEN_UP | typeof IPAD
const FIND_SIZES: TeamSize[] = [DUO_OPEN, DUO_OPEN_UP, IPAD, DESK]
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

/** Enough long names to make the measured row disclose even on a desk. */
const crowded = (): TalkListed[] =>
  Array.from({ length: 6 }, (_, at) => ({
    ...LISTED[at % LISTED.length]!,
    id: at === 0 ? null : `crowded-${at}`,
    name: at === 0 ? 'Tade' : `Orchestrator ${at} with a long name`,
  }))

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

const painted = (page: Page) =>
  page.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`)

async function opened(
  made: Engine,
  origin: string,
  state: object,
  size: TeamSize,
  path: string,
  dark = true,
) {
  const context = await contextOf(made, size as Size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  const cdp =
    size.name === 'duo-open' || size.name === 'duo-open-up'
      ? await context.newCDPSession(page)
      : null
  // A screenshot puts Chromium's own metrics back, so every look after one asks for the fold again.
  const fold = async () => {
    await cdp?.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      screenWidth: size.width,
      screenHeight: size.height,
      deviceScaleFactor: 2,
      mobile: true,
      displayFeature: {
        orientation: size.name === 'duo-open-up' ? 'horizontal' : 'vertical',
        offset: 475,
        maskLength: 0,
      },
      devicePosture: { type: 'continuous' },
    })
    if (cdp !== null) {
      // A screenshot resets Chromium's metrics; the segments can lag the fold being asked for again.
      await page.waitForTimeout(100)
      await painted(page)
    }
  }
  await fold()
  await toTalk(page, origin, path)
  return { context, page, noise, fold, cdp }
}

// Docked or folded, the conversation has a tab per orchestrator. On its whole page the head keeps
// only the chosen one and the top bar has every orchestrator as the project tabs' own component;
// the rail and the drawer list each once, under its machine.
const NAMES = `[...document.querySelectorAll('.talk-tabs > .talk-tab-h')].filter((one) => one.checkVisibility()).map((one) => one.firstChild.children[1].textContent).join(', ')`
const CHOSEN = `document.querySelector('.talk-tabs > .talk-tab-h.on')?.firstChild.children[1].textContent ?? ''`
const ALL_TABS = 'Tade, Northwind, Bluefin'
const UNDER = `['.rail .rail-tades > .rail-tade', '.phone-drawer .drawer-tade'].map((one) => document.querySelectorAll(one).length).join()`
const BOXES = `[...document.querySelectorAll('.team-agent .ag-1 > b')].map((one) => one.textContent).join(', ')`
const SELECTED = '.team-talks .ptab.on'
const TEAM_NAMES = `[...document.querySelectorAll('.team-talks .ptab-name')].map((one) => one.textContent).join(', ')`

interface FindLayout {
  shown: boolean
  left: number
  right: number
  edge: number
  teamLeft: number
  projects: number
  lists: number
  tabs: number
  allTabs: number
  compact: boolean
  more: boolean
  label: string
  labelClipped: boolean
}
const FIND_LAYOUT = `(() => {
  const top = document.querySelector('.top')
  const find = document.querySelector('.find-press')
  const team = document.querySelector('.top-team')
  if (!top || !find || !team) return null
  const bar = top.getBoundingClientRect()
  const at = find.getBoundingClientRect()
  const words = find.querySelector('.btn-words')
  const visible = (one) => one.checkVisibility()
  return {
    shown: visible(find),
    left: at.left,
    right: at.right,
    edge: bar.right - (Number.parseFloat(getComputedStyle(top).paddingRight) || 0),
    teamLeft: team.getBoundingClientRect().left,
    projects: [...document.querySelectorAll('.top-tabs .ptab')].filter(visible).length,
    lists: [...document.querySelectorAll('.top-team .team-todos')].filter(visible).length,
    tabs: [...document.querySelectorAll('.team-talks .ptab')].filter(visible).length,
    allTabs: document.querySelectorAll('.team-talks .ptab').length,
    compact: document.querySelector('.team-talks-wrap').classList.contains('is-compact'),
    more: document.querySelector('.team-talk-more')?.checkVisibility() === true,
    label: words?.textContent ?? '',
    labelClipped: words ? words.scrollWidth > words.clientWidth + 1 : false,
  }
})()`
async function findLayout(page: Page): Promise<FindLayout | null> {
  return (await page.evaluate(FIND_LAYOUT)) as FindLayout | null
}
function noteFind(at: FindLayout | null, where: string, required = true): void {
  if (required || at?.shown === true) {
    note(
      'Find at the right end',
      where,
      at?.shown === true && Math.abs(at.right - at.edge) <= 1,
      at === null
        ? 'no top bar'
        : `Find ends at ${Math.round(at.right)}; the bar's content edge is ${Math.round(at.edge)}`,
    )
  }
  note(
    'only orchestrator tabs at the left',
    where,
    at !== null && at.projects === 0 && at.lists === 0 && (!at.shown || at.teamLeft < at.left),
    at === null
      ? 'no top bar'
      : `${at.projects} project tabs, ${at.lists} top-bar lists; switcher starts ${Math.round(at.teamLeft)}, Find ${Math.round(at.left)}`,
  )
}
const teamPressed = (name: string) =>
  `(() => { const one = [...document.querySelectorAll('.team-talks .ptab, .team-talk-menu .ptab')].filter((x) => x.checkVisibility()).find((x) => x.querySelector('.ptab-name')?.textContent === '${name}'); one?.click(); return one !== undefined })()`
const talkPressed = (name: string) =>
  `(() => { const one = [...document.querySelectorAll('.talk-tabs > .talk-tab-h')].filter((x) => x.checkVisibility()).find((x) => x.firstChild.children[1].textContent === '${name}'); one?.click(); return one !== undefined })()`

/** Every visible orchestrator identity letter wears the shared small tile's 6px corner. */
async function boxyTiles(page: Page, where: string): Promise<void> {
  const seen =
    (await page.evaluate(`[...document.querySelectorAll('.rail-tade, .team-tile, .th-own')]
    .filter((one) => one.checkVisibility())
    .map((one) => ({
      tile: one.className,
      width: Math.round(one.getBoundingClientRect().width),
      radius: getComputedStyle(one).borderRadius
    }))`)) as { tile: string; width: number; radius: string }[]
  note(
    'orchestrator identity tiles are rounded squares',
    where,
    seen.length > 0 && seen.every((one) => one.radius === '6px'),
    JSON.stringify(seen),
  )
}

/** Every size: who there is to talk to, on a project's own page too, and who works for the one open. */
async function looked(made: Engine, origin: string, state: object): Promise<void> {
  // Nothing in this world moves, so three sizes are looked at beside each other, each in both themes.
  world()
  const left = [...SIZES, DUO_OPEN].flatMap((size) => [true, false].map((dark) => ({ size, dark })))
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
        'listed under its machine',
        where,
        /^([1-9]\d*),\1$/.test(String(await page.evaluate(UNDER))),
        `on the rail and in the drawer: ${await page.evaluate(UNDER)}`,
      )
      if (direct) {
        await shot(page, `talk-${size.name}-${dark ? 'dark' : 'light'}`)
      } else {
        // Docked, the head itself has every orchestrator; the whole page leaves switching to the top bar.
        const names = await page.evaluate(NAMES)
        note('named', where, names === ALL_TABS, String(names))
        if (size.width > 1100) await boxyTiles(page, where)
        await shot(page, `project-${size.name}-${dark ? 'dark' : 'light'}`)
        // ⤢ gives the conversation the page, where who works for it is.
        if (size.width > 1100) {
          await page.click('.tade .talk-full')
          await until(page, `${NAMES} === 'Tade'`)
          const whole = String(await page.evaluate(NAMES))
          note('one head tab on the whole page', where, whole === 'Tade', whole)
        }
      }
      await until(page, `document.querySelector('${SELECTED}')?.checkVisibility() === true`)
      if (!direct) {
        note(
          'pressed in the top bar',
          where,
          (await page.evaluate(teamPressed('Northwind'))) === true,
          'Northwind',
        )
        await until(
          page,
          `document.querySelector('${SELECTED} .ptab-name')?.textContent === 'Northwind'`,
        )
      }
      await page.waitForTimeout(400)
      note(
        'named in the top bar',
        where,
        (await page.evaluate(TEAM_NAMES)) === 'Tade, Northwind, Bluefin',
        String(await page.evaluate(TEAM_NAMES)),
      )
      note(
        'never a nought',
        where,
        (await page.evaluate(
          `[...document.querySelectorAll('.team-talks .ptab-n .tc')].every((one) => one.textContent !== '⠿0' && one.textContent !== '!0')`,
        )) === true,
        'running and waiting appear only above 0',
      )
      // The project and orchestrator switchers sit side by side, drawn by one component and sheet.
      await shot(page, `team-${size.name}-${dark ? 'dark' : 'light'}`)
      const at = (await page.evaluate(
        `(() => { const r = document.querySelector('${SELECTED}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`,
      )) as [number, number]
      await page.mouse.move(at[0], at[1])
      await shot(page, `team-hover-${size.name}-${dark ? 'dark' : 'light'}`)
      await page.click(SELECTED)
      await until(page, `document.querySelectorAll('.team-agent').length > 0`)
      await page.waitForTimeout(300)
      await boxyTiles(page, where)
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
        // Each row's ⋯ is at least 44 by 44 on a touch screen (`team.css`).
        const small = String(
          await page.evaluate(
            `[...document.querySelectorAll('.team-more')].filter((one) => one.checkVisibility()).filter((one) => { const r = one.getBoundingClientRect(); return r.width < 44 || r.height < 44 }).map((one) => one.getAttribute('aria-label')).join(', ')`,
          ),
        )
        note('row menus', where, small === '', small || 'every one is 44 by 44 or more')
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

/** Three orchestrators with the panel docked, folded and on the whole page. A head-tab press puts
 * that conversation in front and opens a folded panel without navigating away from the work. */
async function panelTabs(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, origin, state, DESK, '/?v=agents&j=lumen-cli')
  const where = 'three orchestrators'
  await until(page, `${NAMES} === ${JSON.stringify(ALL_TABS)}`)
  const docked = String(await page.evaluate(NAMES))
  note('docked has a tab for each', where, docked === ALL_TABS, docked)
  const behind = page.url()
  await page.click('.tade .talk-fold')
  await until(
    page,
    `document.body.classList.contains('tade-folded') && ${NAMES} === ${JSON.stringify(ALL_TABS)}`,
  )
  const folded = String(await page.evaluate(NAMES))
  note('folded has a tab for each', where, folded === ALL_TABS, folded)
  note(
    'the folded head press is found',
    where,
    (await page.evaluate(talkPressed('Northwind'))) === true,
    'Northwind',
  )
  await until(
    page,
    `document.querySelector('.tade')?.getAttribute('aria-label') === 'Northwind' && !document.body.classList.contains('tade-folded') && ${CHOSEN} === 'Northwind'`,
  )
  note(
    'a press keeps the page behind',
    where,
    page.url() === behind && (await page.evaluate(CHOSEN)) === 'Northwind',
    `${page.url()} · ${await page.evaluate(CHOSEN)}`,
  )
  const unfolded = String(await page.evaluate(NAMES))
  note('unfolded still has a tab for each', where, unfolded === ALL_TABS, unfolded)
  await page.click('.tade .talk-full')
  await until(page, `document.body.classList.contains('on-talk') && ${NAMES} === 'Northwind'`)
  const whole = String(await page.evaluate(NAMES))
  note('the whole page has only the chosen head tab', where, whole === 'Northwind', whole)
  const top = String(await page.evaluate(TEAM_NAMES))
  note('the whole page top bar has every orchestrator', where, top === ALL_TABS, top)
  await page.evaluate(teamPressed('Bluefin'))
  await until(page, `${NAMES} === 'Bluefin' && ${CHOSEN} === 'Bluefin'`)
  const chosen = String(await page.evaluate(NAMES))
  note('the whole page still has only its chosen head tab', where, chosen === 'Bluefin', chosen)
  note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** One flow on a desk: the panel at its selected tab, a row's menu over it, and a row opening its agent. */
async function played(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, origin, state, DESK, '/?v=tade')
  await until(page, `document.querySelector('.talk-tab-h') !== null`)
  await until(page, `document.querySelector('${SELECTED}')?.checkVisibility() === true`)
  await page.evaluate(teamPressed('Northwind'))
  await until(page, `document.querySelector('${SELECTED} .ptab-name')?.textContent === 'Northwind'`)
  await page.click(SELECTED)
  await until(page, `!document.querySelector('.team').hidden`)
  await until(page, `document.querySelectorAll('.team-agent').length > 0`)
  await page.waitForTimeout(300)
  await shot(page, 'flow-0-open')
  const is = async (check: string, body: string, want: unknown) => {
    const got = await page.evaluate(body)
    note(check, 'flow', got === want, `${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
  }
  await is(
    'no presses on a row',
    `document.querySelectorAll('.team-agent .btn:not(.team-more)').length`,
    0,
  )
  // An agent's figures, as its row in the sidebar has them.
  await is(
    'its tokens on line one',
    `[...document.querySelectorAll('.team-agent')].some((one) => one.querySelector('.ag-t').textContent.endsWith('tok'))`,
    true,
  )
  // ⋯ is its menu, a dialog over the panel: Escape closes the menu, and the panel stays.
  const ROW = (task: string) =>
    `[...document.querySelectorAll('.team-agent')].find((one) => one.textContent.includes('${task}'))`
  await page.evaluate(`${ROW('refill-limiter')}.querySelector('.team-more').click()`)
  await page.waitForTimeout(400)
  await shot(page, 'flow-1-menu')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  note(
    'menu over it',
    'flow',
    (await page.evaluate(
      `!document.querySelector('.team').hidden && !document.querySelector('dialog.wmenu[open]')`,
    )) === true,
    'Escape closed the menu and kept the panel',
  )
  // A tap opens the agent, and the panel goes.
  await page.evaluate(`${ROW('refill-limiter')}.querySelector('.team-row').click()`)
  await until(page, `location.search.includes('refill-limiter')`)
  await is('the panel went', `document.querySelector('.team').hidden`, true)
  await shot(page, 'flow-2-opened')
  note('quiet', 'flow', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** Two orchestrators on a phone, Duo and desk: one top-bar tab press switches, and the next press on the
 * selected tab opens the team. Their row starts where Agents' project row starts; Tade's own bar
 * keeps only that row at the left and Find at the right. Where it does not fit, ▾ lists the others. */
async function switched(made: Engine, origin: string, state: object): Promise<void> {
  world()
  talks = LISTED.slice(0, 2)
  beat()
  for (const size of [SIZES[0], SIZES[4], DUO_OPEN, DESK]) {
    for (const dark of [true, false]) {
      const where = `${size.name} ${dark ? 'dark' : 'light'}`
      const { context, page, noise, fold, cdp } = await opened(
        made,
        origin,
        state,
        size,
        '/?v=agents',
        dark,
      )
      const picture = async (name: string) => {
        if (cdp === null) await shot(page, name)
        else if (shots !== null) {
          const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
            data: string
          }
          await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'))
        }
        await fold()
        await painted(page)
      }
      await until(page, `document.querySelector('.top-tabs .ptab')?.checkVisibility() === true`)
      await painted(page)
      const projectAt = (await page.evaluate(`(() => {
        const row = document.querySelector('.top-tabs .ptabs-row').getBoundingClientRect()
        const tabs = [...document.querySelectorAll('.top-tabs .ptab')]
        const one =
          tabs.find((tab) => {
            const r = tab.getBoundingClientRect()
            return r.left >= row.left - 1 && r.right <= row.right + 1
          }) ??
          document.querySelector('.top-tabs .ptab.on') ??
          tabs[0]
        const r = one.getBoundingClientRect()
        return { left: r.left, top: r.top }
      })()`)) as { left: number; top: number }
      if (size.name === 'duo-open') {
        const selected = (await page.evaluate(`(() => {
          const tab = document.querySelector('.top-tabs .ptab.on')
          const row = document.querySelector('.top-tabs .ptabs-row').getBoundingClientRect()
          if (!tab) return { whole: false, left: 0, right: 0, rowLeft: 0, rowRight: 0 }
          const at = tab.getBoundingClientRect()
          return {
            whole: at.left >= row.left - 1 && at.right <= row.right + 1,
            left: at.left,
            right: at.right,
            rowLeft: row.left,
            rowRight: row.right
          }
        })()`)) as {
          whole: boolean
          left: number
          right: number
          rowLeft: number
          rowRight: number
        }
        note(
          'the selected project tab is whole',
          where,
          selected.whole,
          `selected ${Math.round(selected.left)}…${Math.round(selected.right)}; row ${Math.round(selected.rowLeft)}…${Math.round(selected.rowRight)}`,
        )
      }
      await picture(`switch-project-${size.name}-${dark ? 'dark' : 'light'}`)
      await toTalk(page, origin)
      await until(page, `document.querySelector('${SELECTED}')?.checkVisibility() === true`)
      await until(page, `document.querySelectorAll('.team-talks .ptab').length === 2`)
      await painted(page)
      const laid = (await page.evaluate(`(() => {
        const tab = document.querySelector('.team-talks .ptab').getBoundingClientRect()
        return {
          orchestrator: { left: tab.left, top: tab.top },
          heading: getComputedStyle(document.querySelector('.top-inbox')).display,
        }
      })()`)) as {
        orchestrator: { left: number; top: number }
        heading: string
      }
      const find = await findLayout(page)
      note(
        'the Agents project row’s left edge',
        where,
        Math.abs(laid.orchestrator.left - projectAt.left) <= 1 &&
          Math.abs(laid.orchestrator.top - projectAt.top) <= 1,
        `orchestrator ${Math.round(laid.orchestrator.left)},${Math.round(laid.orchestrator.top)}; Agents project ${Math.round(projectAt.left)},${Math.round(projectAt.top)}`,
      )
      noteFind(find, where, size.name === 'duo-open' || size.name === 'desk')
      if (size.name === 'duo-open') {
        note(
          'Find is a named icon on the open Duo',
          where,
          find?.shown === true &&
            find.right - find.left === 44 &&
            find.label === 'Find or do anything',
          find === null ? 'no Find' : `${Math.round(find.right - find.left)}px · ${find.label}`,
        )
      }
      note('no duplicate Tade heading', where, laid.heading === 'none', laid.heading)
      await picture(`switch-0-two-${size.name}-${dark ? 'dark' : 'light'}`)
      const compact = (await page.evaluate(
        `document.querySelector('.team-talks-wrap').classList.contains('is-compact')`,
      )) as boolean
      note(
        'two tabs, or the narrow disclosure',
        where,
        compact
          ? ((await page.evaluate(
              `document.querySelector('.team-talk-more')?.checkVisibility() === true`,
            )) as boolean)
          : ((await page.evaluate(
              `[...document.querySelectorAll('.team-talks .ptab')].every((one) => one.checkVisibility())`,
            )) as boolean),
        compact ? 'selected tab and ▾' : 'both tabs visible',
      )
      const same = (await page.evaluate(`(() => {
        const project = document.querySelector('.top-tabs .ptab')
        const orchestrator = document.querySelector('${SELECTED}')
        if (!project || !orchestrator || !project.querySelector('.pdot') || !orchestrator.querySelector('.pdot')) return false
        const a = getComputedStyle(project)
        const b = getComputedStyle(orchestrator)
        return ['height', 'borderTopLeftRadius', 'borderTopRightRadius', 'fontFamily', 'fontSize', 'fontWeight', 'paddingLeft', 'paddingRight', 'gap'].every((one) => a[one] === b[one])
      })()`)) as boolean
      note(
        'the project tab styling',
        where,
        same,
        'height, radius, dot, font, padding and gap agree',
      )
      if (compact) {
        if (size.name.startsWith('duo-')) {
          // Playwright cannot synthesise a click in this fold emulation; prove the hit target here.
          const hit = (await page.evaluate(`(() => {
            const one = document.querySelector('.team-talk-more')
            const r = one.getBoundingClientRect()
            const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return { hit: at === one || one.contains(at), at: at?.outerHTML.slice(0, 160) ?? 'nothing' }
          })()`)) as { hit: boolean; at: string }
          note('the disclosure hit target', where, hit.hit, hit.at)
          await page.evaluate(`document.querySelector('.team-talk-more').click()`)
        } else await page.click('.team-talk-more')
        await until(page, `!document.querySelector('.team-talk-menu').hidden`)
        await picture(`switch-1-others-${size.name}-${dark ? 'dark' : 'light'}`)
      }
      note(
        'one tab press switches',
        where,
        (await page.evaluate(teamPressed('Northwind'))) === true,
        'Northwind',
      )
      await until(
        page,
        `document.querySelector('.tade')?.getAttribute('aria-label') === 'Northwind'`,
      )
      await until(
        page,
        `document.querySelector('${SELECTED} .ptab-name')?.textContent === 'Northwind'`,
      )
      note(
        'the panel stayed shut',
        where,
        (await page.evaluate(`document.querySelector('.team').hidden`)) === true,
        'one press only switched',
      )
      await picture(`switch-2-northwind-${size.name}-${dark ? 'dark' : 'light'}`)
      // The next press is on the tab already selected: it opens the panel as it was.
      if (size.name.startsWith('duo-'))
        await page.evaluate(`document.querySelector('${SELECTED}').click()`)
      else await page.click(SELECTED)
      await until(page, `!document.querySelector('.team').hidden`)
      note('the selected tab opens the team', where, true, 'second tab press')
      await picture(`switch-3-team-${size.name}-${dark ? 'dark' : 'light'}`)
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
}

/** Find stays at the top bar's right end with one orchestrator, several, and the measured ▾ row:
 * on the open Duo both ways up, an iPad and a desk. Project tabs and the top-bar lists stay out. */
async function findRight(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of FIND_SIZES) {
    for (const kind of ['one', 'several', 'compact'] as const) {
      world()
      talks = kind === 'one' ? [] : kind === 'several' ? LISTED.slice(0, 2) : crowded()
      beat()
      const where = `${size.name} ${kind}`
      const expected = kind === 'one' ? 1 : kind === 'several' ? 2 : 6
      const { context, page, noise, fold, cdp } = await opened(
        made,
        origin,
        state,
        size,
        '/?v=tade',
      )
      await until(page, `document.querySelector('${SELECTED}')?.checkVisibility() === true`)
      await until(page, `document.querySelectorAll('.team-talks .ptab').length === ${expected}`)
      if (kind === 'compact') {
        await until(
          page,
          `document.querySelector('.team-talks-wrap').classList.contains('is-compact') && document.querySelector('.team-talk-more')?.checkVisibility() === true`,
        )
      }
      await painted(page)
      const at = await findLayout(page)
      noteFind(at, where)
      if (size.name === 'duo-open-up') {
        note(
          'Find’s whole name is drawn',
          where,
          at?.shown === true && !at.labelClipped,
          at === null ? 'no Find' : `label clipped: ${at.labelClipped}`,
        )
      }
      let row = at !== null && at.allTabs === expected
      if (at !== null && kind === 'compact') row = row && at.compact && at.more && at.tabs === 1
      else if (at !== null && kind === 'one') row = row && !at.compact && !at.more && at.tabs === 1
      else if (at !== null) {
        row = row && (at.compact ? at.more && at.tabs === 1 : at.tabs === 2)
      }
      note('the orchestrator row', where, row, JSON.stringify(at))
      const name = `find-${kind}-${size.name}-dark`
      if (cdp === null) await shot(page, name)
      else if (shots !== null) {
        const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
          data: string
        }
        await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'))
      }
      await fold()
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
}

/**
 * The panel alone, at every size and the Duo open, in both themes: where it stands against its tab,
 * the device's own edges, the screens' rail and the composer, and how many agents it shows at once.
 */
/** A rectangle as the page measures one: no DOM types in a Node script. */
interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

async function panel(made: Engine, origin: string, state: object): Promise<void> {
  world()
  talks = []
  beat()
  const all = [...SIZES, DUO_OPEN]
  const asked = process.argv.find((one) => one.startsWith('--panel='))
  const names = asked?.slice('--panel='.length).split(',')
  const sizes = names === undefined ? all : all.filter((size) => names.includes(size.name))
  const unknown = names?.filter((name) => !all.some((size) => size.name === name)) ?? []
  if (unknown.length > 0) throw new Error(`unknown panel size: ${unknown.join(', ')}`)
  const left = sizes.flatMap((size) => [true, false].map((dark) => ({ size, dark })))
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
      await toTalk(page, origin)
      await until(page, `document.querySelector('${SELECTED}')?.checkVisibility() === true`)
      await page.waitForTimeout(300)
      await shot(page, `one-${size.name}-${dark ? 'dark' : 'light'}`)
      await page.click(SELECTED)
      await until(page, `document.querySelectorAll('.team-agent').length > 0`)
      await page.waitForTimeout(300)
      await fold()
      const got = (await page.evaluate(`(() => {
        const box = (one) => one?.checkVisibility() ? one.getBoundingClientRect() : null
        const panel = box(document.querySelector('.team'))
        const press = box(document.querySelector('${SELECTED}'))
        const tabs = box(document.querySelector('body > .tabs'))
        const field = box(document.querySelector('.tade .talk-field'))
        const rows = [...document.querySelectorAll('.team-agent')].map(box).filter(Boolean)
        const seen = rows.filter((r) => r.top >= panel.top && r.bottom <= panel.bottom + 1).length
        const brow = document.documentElement.classList.contains('has-brow')
        return { panel, press, tabs, field, seen, all: rows.length, brow,
          heights: [...new Set(rows.map((r) => Math.round(r.height)))] }
      })()`)) as {
        panel: Box
        press: Box
        tabs: Box | null
        field: Box | null
        seen: number
        all: number
        brow: boolean
        heights: number[]
      }
      const p = got.panel
      const inside = insideSafeArea(p, size, got.brow)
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
      // At the selected tab: a dropdown under it, or a sheet whose top is just under the bar.
      note(
        'at its tab',
        where,
        p.top >= got.press.bottom && p.top - got.press.bottom < 24,
        `${Math.round(p.top - got.press.bottom)}px under it`,
      )
      note('rows one height', where, got.heights.length <= 2, got.heights.join(', '))
      const field = got.field
      note(
        'clear of the composer',
        where,
        field === null || p.bottom <= field.top + 0.5,
        field === null ? 'no composer' : `composer at ${Math.round(field.top)}`,
      )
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
    // One flow alone, for its pictures: `--find`, `--panel[=size,…]`, `--switch`, `--tabs`.
    if (process.argv.includes('--find')) return await findRight(made, origin, state)
    if (process.argv.includes('--tabs')) return await panelTabs(made, origin, state)
    if (process.argv.some((one) => one === '--panel' || one.startsWith('--panel=')))
      return await panel(made, origin, state)
    if (process.argv.includes('--switch')) return await switched(made, origin, state)
    // Either alone, so the flows and sizes may run beside each other: `--flow`, `--sizes`.
    if (!process.argv.includes('--sizes')) {
      await played(made, origin, state)
      await switched(made, origin, state)
      await panelTabs(made, origin, state)
    }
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
