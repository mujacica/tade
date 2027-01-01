import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import type { WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  type Engine,
  engine,
  findings,
  note,
  type Page,
  paired,
  SCRATCH,
  type Size,
  shots,
  toTalk,
} from './desk-harness.ts'

// The box words are typed in — Tade's, an agent's and a thread's — on a phone, a
// Duo closed and open, an iPad and a desk: one line, four lines, and four with a
// picture, with the keyboard down and up. It asks that the box is whole over the
// keys, that its words are clear of the picture, that a pocket screen has no
// model press in it and that the rail's screens stand clear of the Duo's pill.
//
// Run by hand, never in CI: `node scripts/browser-box-shots.ts --shots DIR`, with
// `--size=`, `--box=` and `--with=` for a single look.

const given = (flag: string) => {
  const all = process.argv
    .filter((one) => one.startsWith(flag))
    .map((one) => one.slice(flag.length))
  return (name: string) => all.length === 0 || all.includes(name)
}
const wanted = { size: given('--size='), box: given('--box='), with: given('--with=') }

/** `room`: what the keys leave of the glass; `pocket`: a phone or a Duo; `pill`: its strip's own. */
const SCREENS = [
  {
    name: 'phone',
    width: 390,
    height: 844,
    touch: true,
    insets: [59, 0, 34, 0],
    room: 480,
    pocket: true,
  },
  {
    name: 'duo-closed',
    width: 466,
    height: 678,
    touch: true,
    insets: [0, 84, 34, 0],
    room: 306,
    pocket: true,
    pill: 158,
  },
  {
    name: 'duo-open-up',
    width: 669,
    height: 951,
    touch: true,
    insets: [84, 0, 34, 0],
    room: 560,
    pocket: true,
  },
  {
    name: 'duo-open-side',
    width: 951,
    height: 669,
    touch: true,
    insets: [0, 0, 21, 0],
    room: 360,
    pocket: true,
  },
  {
    name: 'ipad',
    width: 820,
    height: 1180,
    touch: true,
    insets: [24, 0, 20, 0],
    room: 780,
    pocket: false,
  },
  {
    name: 'desk',
    width: 1440,
    height: 900,
    touch: false,
    insets: [0, 0, 0, 0],
    room: 0,
    pocket: false,
  },
] as const

const BOXES = [
  { name: 'tade', path: '/?v=tade', field: '.talk-dock .talk-field', files: '.talk-dock' },
  {
    name: 'agent',
    path: '/?t=parcel-api/refill-limiter',
    field: '.pane .talk-field',
    files: '.pane',
  },
  {
    name: 'thread',
    path: '/?v=threads&w=channel:general&at=topic:login',
    field: '.th-main .th-field',
    files: '.th-main .th-field',
  },
] as const

const ONE = 'Merge refund-emails'
const FOUR =
  'The total is off the edge on my phone.\nLook at the gift card row too, and the saved addresses.\nThen tell me what is left.\nThanks'
const WITH = [
  { name: 'one', words: ONE, picture: false },
  { name: 'four', words: FOUR, picture: false },
  { name: 'picture', words: FOUR, picture: true },
] as const

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
)

const model = {
  asked: null,
  model: 'claude-opus-5-5',
  label: 'Opus 5.5',
  account: 'work',
  thinking: null,
  from: 'default' as const,
  pending: false,
}
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const THREAD = {
  key: 'topic:login',
  kind: 'topic',
  home: 'channel:general',
  linkedInto: [],
  project: null,
  title: 'Login fails on Safari',
  task: null,
  subjects: [],
  last: { at: ago(3), by: 'agent', who: 'Agent', says: 'It is the cookie.' },
  unread: 0,
  waiting: 0,
  state: 'open',
  pinned: false,
  followed: true,
  muted: false,
  agent: { id: 'here/login', state: 'stopped', harness: 'durable', cwd: '~', since: null },
  model,
  messages: 2,
  automations: 0,
  titled: 'tade',
  notify: 'all',
  with: { who: 'agent', name: 'Agent' },
  sort: { active: ago(3), created: ago(90), title: 'login fails on safari' },
  rev: 't1',
}
const LINES = [
  { seq: 1, at: ago(5), by: 'you', who: 'You', kind: 'said', says: 'login fails on Safari' },
  { seq: 2, at: ago(3), by: 'agent', who: 'Agent', kind: 'said', says: 'It is the cookie.' },
]
const PLACES = {
  default: 'channel:general',
  pinned: [],
  channels: [
    {
      key: 'channel:general',
      name: 'general',
      unread: 0,
      waiting: 0,
      threads: 1,
      muted: false,
      archived: false,
      pinned: false,
      follows: [],
      model,
      notify: 'all',
      answers: { who: 'orchestrator', name: 'Tade', from: 'default' },
      unreadFollowed: 0,
      newest: null,
      rev: 'c1',
    },
  ],
  model,
  models: [],
  accounts: [],
  why: null,
}
async function read(name: string): Promise<string> {
  if (name === 'places') return JSON.stringify(PLACES)
  if (name === 'thread')
    return JSON.stringify({ thread: THREAD, lines: LINES, left: 0, agentWords: 'read', why: null })
  return JSON.stringify({ channel: 'channel:general', roots: [], left: 0, before: null, why: null })
}

const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    async (): Promise<Outcome> => ({ did: true, rev: 'r', said: 'done' }),
  ]),
]) as unknown as WebActing
const asking: WebAsking = {
  unlocked: () => true,
  ask: async () => ({ did: true, rev: 'b0', said: 'asked' }),
  stop: async () => ({ did: true, rev: 'b0', said: 'Stopped.' }),
  keep: async () => 'a1b2c3d4e5f6a1b2c3d4e5f6',
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    asking,
    threads: { read },
    readingFor: (reach: Reach) => {
      const talk = deskTalk({ busy: true, model: 'anthropic/claude-opus-5-6' })
      const one =
        held.get(reach.device) ??
        projector(deskInput({ reach, talk }), NOW, { agent: () => deskAgent() })
      held.set(reach.device, one)
      return one
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

interface Seen {
  field: { top: number; bottom: number; width: number }
  words: { top: number; width: number; height: number; lines: number }
  chips: number | null
  room: number
  model: boolean
  tabs: { name: string; top: number; height: number }[]
}
const SEEN = (field: string) => `(() => {
  const shown = (one) => one?.checkVisibility({ checkVisibilityCSS: true })
  const box = [...document.querySelectorAll(${JSON.stringify(field)})].find(shown)
  const f = box.getBoundingClientRect()
  const input = box.querySelector('textarea')
  const w = input.getBoundingClientRect()
  const chips = [...box.querySelectorAll('.chips')].find((one) => shown(one) && one.children.length > 0)
  const presses = [...box.querySelectorAll('[title="What it runs on"], .run-pick, .th-chip-model')]
  return {
    field: { top: f.top, bottom: f.bottom, width: f.width },
    words: { top: w.top, width: w.width, height: w.height, lines: input.clientHeight / parseFloat(getComputedStyle(input).lineHeight) },
    chips: chips ? chips.getBoundingClientRect().bottom : null,
    room: globalThis.visualViewport.height,
    model: presses.some(shown),
    tabs: [...document.querySelectorAll('body > .tabs .tab')].filter(shown).map((one) => {
      const r = one.getBoundingClientRect()
      return { name: one.textContent, top: r.top, height: r.height }
    }),
  }
})()`

async function look(
  page: Page,
  at: {
    screen: (typeof SCREENS)[number]
    box: (typeof BOXES)[number]
    keys: boolean
    with: (typeof WITH)[number]
  },
) {
  const { screen, box } = at
  const where = `${box.name} ${screen.name} ${at.with.name}${at.keys ? ' keyboard' : ''}`
  const seen = (await page.evaluate(SEEN(box.field))) as Seen
  note(
    'box is whole',
    where,
    seen.field.bottom <= seen.room && seen.field.top >= 0,
    JSON.stringify(seen),
  )
  if (seen.chips !== null)
    note(
      'words clear the picture',
      where,
      seen.words.top >= seen.chips - 0.5,
      `${seen.words.top} under ${seen.chips}`,
    )
  note(
    'model press',
    where,
    seen.model !== screen.pocket,
    seen.model ? 'in the box' : 'not in the box',
  )
  if (at.keys && 'pill' in screen)
    note(
      'rail clears the pill',
      where,
      seen.tabs.every((one) => one.top >= screen.pill && one.height >= 44),
      JSON.stringify(seen.tabs),
    )
}

async function run(made: Engine, origin: string, state: object): Promise<void> {
  for (const screen of SCREENS) {
    if (!wanted.size(screen.name)) continue
    for (const box of BOXES) {
      if (!wanted.box(box.name)) continue
      const context = await contextOf(made, screen as unknown as Size, true, state)
      const page = await context.newPage()
      const cdp = screen.touch ? await context.newCDPSession(page) : null
      // The keys take the page's own height, as they do on Amir's Duo: `screen` stays the glass's.
      const tall = (height: number) =>
        cdp?.send('Emulation.setDeviceMetricsOverride', {
          width: screen.width,
          height,
          screenWidth: screen.width,
          screenHeight: screen.height,
          deviceScaleFactor: 2,
          mobile: true,
        })
      try {
        await tall(screen.height)
        await toTalk(page, origin, box.path)
        const input = `${box.field} textarea`
        await page.waitForSelector(input)
        if (box.name === 'thread') await page.waitForSelector('.th-lines li')
        await page.waitForTimeout(700)
        for (const one of WITH) {
          if (!wanted.with(one.name)) continue
          if (one.picture) {
            if (box.name !== 'tade') {
              await page.click(`${box.field} .talk-clip`)
              await page.waitForTimeout(500)
            }
            await page.setInputFiles(`${box.files} input[type=file]`, [
              { name: 'IMG_7794.png', mimeType: 'image/png', buffer: PNG },
            ])
            await page.waitForSelector(`${box.field} .chip`)
          }
          await page.fill(input, one.words)
          for (const keys of screen.room > 0 ? [false, true] : [false]) {
            await tall(keys ? screen.room : screen.height)
            await until(
              page,
              `document.documentElement.classList.contains('keyboard-up') === ${keys}`,
            )
            await page.evaluate(
              `(() => { const one = document.querySelector(${JSON.stringify(input)}); one.focus(); one.scrollTop = one.scrollHeight })()`,
            )
            await page.waitForTimeout(250)
            await look(page, { screen, box, keys, with: one })
            if (shots === null) continue
            const name = `${box.name}-${screen.name}-${one.name}${keys ? '-keyboard' : ''}.png`
            if (cdp === null) {
              await page.screenshot({ path: join(shots, name) })
              continue
            }
            // Playwright's own puts the whole glass back first, and the keys with it.
            const shot = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
              data: string
            }
            await writeFile(join(shots, name), Buffer.from(shot.data, 'base64'))
          }
        }
        // On a pocket screen a thread's model is a row of its ⋯ instead. An agent's always is, but
        // that menu is the machine's own to say (`menuHere`), and this one has no such half.
        if (screen.pocket && box.name === 'thread') {
          await tall(screen.height)
          await page.click('[aria-label="More for this thread"]')
          await page.waitForSelector('.agent-actions[open] .action-row')
          const rows = (await page.evaluate(
            `[...document.querySelectorAll('.agent-actions[open] .action-row')].map((one) => one.textContent)`,
          )) as string[]
          const row = rows.find((one) => one.startsWith('What it runs on'))
          note('model in its menu', `thread ${screen.name}`, row !== undefined, rows.join(', '))
          if (shots !== null)
            await page.screenshot({ path: join(shots, `thread-${screen.name}-menu.png`) })
        }
      } catch (problem) {
        note('look', `${box.name} ${screen.name}`, false, said(problem))
      } finally {
        await context.close()
      }
    }
  }
}

await mkdir(SCRATCH, { recursive: true })
const home = await mkdtemp(join(SCRATCH, 'box-shots-'))
if (shots !== null) await mkdir(shots, { recursive: true })
const made = await engine()
if (made !== null) {
  const { server, origin, tickets } = await serve(home)
  try {
    await run(made, origin, await paired(made, origin, tickets))
  } finally {
    await made.close()
    await server.close()
  }
}
await rm(home, { recursive: true, force: true })
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
