import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { PlacesOut, ThreadOut } from '../src/threads-out.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { PLAIN } from '../test/desk-plain-world.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  DUO_OPEN,
  type Engine,
  engine,
  findings,
  note,
  paired,
  SCRATCH,
  SIZES,
  type Size,
  shots,
  uncut,
} from './desk-harness.ts'

// Away while it waits, in a real browser: every read a screen waits on is held at the door
// (`context.route`) until the picture of it waiting is taken, then let through, and the screen
// is looked at again once it answered. It looks for Tade's mark (`desk.css`'s `.ld`, `.ld-s`)
// while held, for no empty state while held ("No threads", "Pick a channel", "0 threads",
// "No agents here yet"), for the mark gone once answered, and for the empty state where the
// answer was truly empty (#releases has no threads).
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-loading.ts --shots DIR`.

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const model = {
  asked: null,
  model: 'claude-opus-5-5',
  label: 'Opus 5.5',
  account: 'work',
  thinking: null,
  from: 'default' as const,
  pending: false,
}
const channel = (name: string, threads: number) => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  model,
  notify: 'all' as const,
  rev: name,
})
const thread = (key: string, title: string, minutes: number): ThreadOut =>
  ({
    key,
    kind: 'topic',
    home: 'channel:general',
    linkedInto: [],
    project: null,
    title,
    task: null,
    subjects: [],
    last: { at: ago(minutes), by: 'agent', who: 'Agent', says: `Words in ${title}.` },
    unread: 0,
    waiting: 0,
    state: 'open',
    pinned: false,
    followed: true,
    muted: false,
    agent: { id: `here/${key.slice(6)}`, state: 'stopped', harness: 'durable', cwd: '~' },
    model,
    messages: 4,
    automations: 0,
    titled: 'tade',
    notify: 'all',
    sort: { active: ago(minutes), created: ago(minutes + 60), title: title.toLowerCase() },
    rev: key,
  }) as unknown as ThreadOut
const GENERAL = [
  thread('topic:fan', 'Fan noise on the laptop', 2),
  thread('topic:disk', 'Disk space in Downloads', 40),
]
const PLACES: PlacesOut = {
  default: 'channel:general',
  pinned: [],
  // #releases answers with no threads: its empty state is the truth, said only once it answered.
  channels: [channel('general', GENERAL.length), channel('releases', 0)],
  archived: [],
  left: 0,
  why: null,
  models: [],
  accounts: ['work'],
  model,
} as unknown as PlacesOut

async function read(name: string, query: string): Promise<string> {
  const wanted = new URLSearchParams(query)
  if (name === 'places') return JSON.stringify(PLACES)
  if (name === 'threads') {
    const of = wanted.get('channel') ?? ''
    const threads = GENERAL.filter((one) => one.home === of)
    return JSON.stringify({ channel: of, threads, left: 0, automations: [], why: null })
  }
  if (name === 'recent threads') return JSON.stringify({ threads: [], why: null })
  const one = GENERAL.find((each) => each.key === wanted.get('thread')) ?? null
  const lines = [
    { seq: 1, at: ago(5), by: 'you', kind: 'said', says: 'why is my laptop’s fan going?' },
    { seq: 2, at: ago(2), by: 'agent', kind: 'said', says: 'Spotlight was indexing; it is done.' },
  ]
  return JSON.stringify({ thread: one, lines, left: 0, agentWords: 'read', why: null })
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    threads: { read: (name, query) => read(name, query) },
    plain: { read: async (page, wanted) => PLAIN[page](wanted) },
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
  return {
    server,
    origin: `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`,
    tickets,
  }
}

/** What is held at the door while a screen waits: Threads' reads, a plain screen's, and the stream. */
const HELD = ['**/api/threads*', '**/api/plain/**', '**/api/stream*']

const LOOKS = [
  {
    name: 'threads-home',
    path: '/?v=threads&list=1',
    after: '.th-group a.th-group-hd',
    stream: false,
  },
  { name: 'threads-channel', path: '/?v=threads&w=channel:general', after: '.th-rows li' },
  {
    name: 'threads-thread',
    path: '/?v=threads&w=channel:general&at=topic:fan',
    after: '.th-lines li',
  },
  {
    name: 'threads-empty',
    path: '/?v=threads&w=channel:releases',
    after: '.th-none:not([hidden])',
  },
  { name: 'settings', path: '/?v=settings', after: '.plain-row, .plain-part' },
  { name: 'usage', path: '/?v=usage', after: '.usage-board, .plain-part' },
  // The first snapshot held: the Inbox, an agent list and the projects before the machine answered.
  { name: 'inbox', path: '/', after: '.rows .sec, .icard, .empty-pane', stream: true },
  { name: 'agents', path: '/?v=agents&j=parcel-api', after: '.ag, .sb-none', stream: true },
] as const

/** Words that say "nothing" and must never be on a screen still waiting for its answer. */
const EMPTY_WORDS = [
  'No threads in',
  'Pick a channel',
  '0 threads',
  'No agents here yet',
  'Nothing waits to start',
  'Nothing needs you',
  'No project is open',
]

const SHAPES: readonly Size[] = [SIZES[0], SIZES[1], DUO_OPEN, SIZES[6]]

/** Text on screen that a person can see, without the hidden parts. */
const SHOWN = `(() => {
  const walk = (node) => {
    if (node.nodeType === 3) return node.textContent
    if (node.nodeType !== 1 || !node.checkVisibility?.()) return ''
    return [...node.childNodes].map(walk).join(' ')
  }
  return walk(document.body)
})()`
/** Tade's marks a person could see: laid out, not hidden, and with room on the screen. */
const MARKS = `[...document.querySelectorAll('.ld, .ld-s')].filter((one) => {
  if (!one.checkVisibility({ visibilityProperty: true })) return false
  const box = one.getBoundingClientRect()
  return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth
}).length`

async function look(made: Engine, origin: string, state: object, size: Size, dark: boolean) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const cdp = size.name === 'duo-open' ? await context.newCDPSession(page) : null
  const fold = async () => {
    await cdp?.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      screenWidth: size.width,
      screenHeight: size.height,
      deviceScaleFactor: 2,
      mobile: true,
      displayFeature: { orientation: 'vertical', offset: 475, maskLength: 0 },
      devicePosture: { type: 'continuous' },
    })
  }
  const picture = async (name: string) => {
    if (shots === null) return
    await mkdir(shots, { recursive: true })
    if (cdp === null) return void (await page.screenshot({ path: join(shots, name) }))
    const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
      data: string
    }
    await writeFile(join(shots, name), Buffer.from(data, 'base64'))
  }
  const theme = dark ? 'dark' : 'light'
  // The desk and the phone for every screen; the Duo's two shapes for Threads, which they were asked for.
  const looks = LOOKS.filter(
    (one) => size.name === 'desk' || one.name.startsWith('threads') || size.name === 'phone',
  )
  try {
    for (const one of looks) {
      const where = `${one.name} @ ${size.name} ${theme}`
      let open = () => {}
      const gate = new Promise<void>((done) => {
        open = done
      })
      const held = 'stream' in one && one.stream ? HELD : HELD.slice(0, 2)
      for (const url of held)
        await context.route(url, async (route) => {
          await gate
          await route.fallback().catch(() => {})
        })
      try {
        await fold()
        await page.goto(origin + one.path, { waitUntil: 'commit', timeout: 60_000 })
        // Paced by the mark itself, never a fixed sleep: it must come while the read is held, and
        // then be past the 300 ms in which a quick answer would have come and gone with nothing.
        let marks = 0
        for (let tries = 0; tries < 100 && marks === 0; tries++) {
          await page.waitForTimeout(100)
          marks = (await page.evaluate(MARKS)) as number
        }
        await page.waitForTimeout(400)
        const words = (await page.evaluate(SHOWN)) as string
        const early = EMPTY_WORDS.filter((w) => words.includes(w))
        note('mark while held', where, marks > 0, `${marks} of Tade's marks drawn`)
        note('no empty while held', where, early.length === 0, early.join(', ') || 'none said')
        await picture(`${one.name}-${size.name}-${theme}-loading.png`)
      } finally {
        open()
        for (const url of held) await context.unroute(url)
      }
      try {
        await page.waitForSelector(one.after, { state: 'attached', timeout: 8_000 })
        await page.waitForTimeout(500)
        const marks = (await page.evaluate(MARKS)) as number
        note('mark gone', where, marks === 0, `${marks} of Tade's marks left`)
        if (one.name === 'threads-empty') {
          const words = (await page.evaluate(SHOWN)) as string
          const says = words.includes('No threads in #releases yet')
          note('empty once read', where, says, says ? 'said once it answered' : 'not said')
        }
        // Once answered, the screen is held to the same cut and axe checks as every other walk.
        await uncut(page, where)
        await picture(`${one.name}-${size.name}-${theme}-after.png`)
      } catch (problem) {
        note('answered', where, false, said(problem))
      }
    }
  } finally {
    await context.close()
  }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-loading-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    for (const size of SHAPES)
      for (const dark of [false, true]) await look(made, origin, state, size, dark)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('loading', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
