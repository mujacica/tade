import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type {
  PlaceOut,
  PlacesOut,
  ThreadLineOut,
  ThreadOut,
  ThreadSearchOut,
  ThreadsOut,
  ThreadViewOut,
} from '../src/threads-out.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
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

// The Threads place (`threads-screen.js`) in a real browser, at every shape it
// is for: a phone each way up, the Duo closed (its small screen), the Duo open
// (its two screens side by side with the hinge between: the list on one, the
// thread on the other, never a column across the hinge), and a desk, light and
// dark. It looks (nothing off an edge, under a band or too small to press, the
// list and the thread each on its own screen of the fold, one control height),
// and presses: New thread opens an empty conversation with no form, the first
// send starts it with its agent in one act, ⌘J folds the orchestrator to a bar
// and ⌘. the thread sidebar, a channel's sort is kept, search highlights what
// it found, and ⌘K goes to a thread by its name. Then the same place where there are
// several orchestrators, each channel somebody's (`--owned` for that alone).
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-threads.ts --shots DIR`.

const SHAPES: readonly Size[] = [
  SIZES[0], // phone
  SIZES[8], // phone on its side
  SIZES[1], // the Duo closed
  DUO_OPEN,
  SIZES[6], // desk
]

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
// Nothing told: a thread runs on the `medium` size, the model and account Tade's own work runs
// as — `work` here — and its head and its channel's say both, as the TUI's do.
const model = (
  label: string,
  from: 'thread' | 'channel' | 'default' = 'default',
  account: string | null = 'work',
) => ({
  asked: from === 'default' ? null : label.toLowerCase(),
  model: 'claude-opus-5-5',
  label,
  account,
  thinking: null,
  from,
  pending: false,
})
const place = (name: string, over: Partial<PlaceOut> = {}): PlaceOut => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads: 0,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  model: model('Opus 5.5'),
  notify: 'all',
  rev: name,
  ...over,
})
const thread = (key: string, title: string, minutes: number, over: Partial<ThreadOut> = {}) =>
  ({
    key,
    kind: key.slice(0, key.indexOf(':')) as ThreadOut['kind'],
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
    agent: {
      id: `here/${key.slice(6)}`,
      state: 'stopped',
      harness: 'durable',
      cwd: '~',
      since: null,
    },
    model: model('Opus 5.5'),
    messages: 6,
    automations: 0,
    titled: 'tade',
    notify: 'all',
    sort: { active: ago(minutes), created: ago(minutes + 90), title: title.toLowerCase() },
    rev: key.slice(0, 60),
    ...over,
  }) as ThreadOut

const FAN = thread('topic:fan', 'Fan noise on the laptop', 2, {
  unread: 2,
  last: {
    at: ago(2),
    by: 'agent',
    who: 'Agent',
    says: 'Done: excluded ~/Library/Developer, mds_stores is at 2% and the fan is quiet.',
  },
  agent: { id: 'here/fan', state: 'running', harness: 'durable', cwd: '~', since: ago(20) },
  messages: 14,
  automations: 1,
})
const GENERAL: ThreadOut[] = [
  FAN,
  thread('topic:disk', 'Disk space in Downloads', 14, {
    waiting: 1,
    state: 'waiting',
    unread: 1,
    last: { at: ago(14), by: 'agent', who: 'Agent', says: '41 GB in 212 files older than a year.' },
  }),
  // Amir's own (30 Dec, the Duo closed): a long name, its agent at work on a command.
  thread('topic:opus', 'Is there a newer Claude Code with Opus 5.6? Background check', 5, {
    state: 'working',
    doing: 'Running a command',
    agent: { id: 'here/opus', state: 'running', harness: 'durable', cwd: '~', since: ago(6) },
    last: { at: ago(5), by: 'you', who: 'You', says: 'is there a newer Claude Code with 5.6?' },
    messages: 2,
  }),
  thread('topic:regal', 'Regal plan scrutiny', 190, {
    last: { at: ago(190), by: 'you', who: 'You', says: 'ok, write it up as a one-pager' },
    messages: 22,
  }),
  thread('topic:check', 'Disk check', 60 * 7, {
    model: model('Mistral flash', 'channel'),
    automations: 1,
    messages: 31,
  }),
  thread('topic:ideas', 'Side-business ideas', 60 * 50, { messages: 9 }),
  thread('topic:junior', 'Junior harness choice', 60 * 75, {
    last: {
      at: ago(60 * 75),
      by: 'orchestrator',
      who: 'Tade',
      says: 'Pi Durable, with Claude Code.',
    },
    messages: 12,
  }),
]
const ARCHIVED: ThreadOut[] = [
  thread('topic:old', 'Old flight search', 60 * 24 * 20, {
    state: 'archived',
    autoArchived: true,
    messages: 4,
  }),
]
const PLACES: PlacesOut = {
  default: 'channel:general',
  pinned: [{ kind: 'thread', key: 'topic:regal', title: 'Regal plan scrutiny' }],
  channels: [
    place('general', { unread: 2, waiting: 1, threads: GENERAL.length + ARCHIVED.length }),
    place('releases', { unread: 1, threads: 2 }),
    place('incidents', { muted: true, threads: 1 }),
  ],
  archived: [],
  left: 0,
  why: null,
  models: [
    { value: 'small', label: 'Small · Mistral flash', size: 'small', thinking: [] },
    { value: 'medium', label: 'Medium · Opus 5.5', size: 'medium', thinking: ['low', 'high'] },
    { value: 'large', label: 'Large · Opus 5.5 high', size: 'large', thinking: ['high'] },
  ],
  accounts: ['personal', 'work'],
  model: model('Opus 5.5'),
}
const LINES: ThreadLineOut[] = [
  { seq: 1, at: ago(30), by: 'you', kind: 'said', says: 'why is my laptop’s fan going?' },
  {
    seq: 2,
    at: ago(29),
    by: 'agent',
    kind: 'said',
    says: 'mds_stores at 180% for 20 minutes: Spotlight is reindexing ~/Library/Developer. Exclude it?',
  },
  { seq: 3, at: ago(20), by: 'you', kind: 'said', says: 'yes, and tell me when it is done' },
  ...Array.from({ length: 12 }, (_, n) => ({
    seq: 4 + n,
    at: ago(19 - n),
    by: 'agent' as const,
    kind: 'said' as const,
    says: `Checking again (${n + 1}): mds_stores at ${170 - n * 14}%.`,
  })),
  {
    seq: 20,
    at: ago(2),
    by: 'agent',
    kind: 'said',
    says: 'Done: excluded ~/Library/Developer, mds_stores is at 2% and the fan is quiet.',
  },
]

const OPUS: ThreadLineOut[] = [
  {
    seq: 1,
    at: ago(6),
    by: 'you',
    kind: 'said',
    says: 'Background: is there a newer Claude Code with Opus 5.6?',
  },
  {
    seq: 2,
    at: ago(5),
    by: 'agent',
    kind: 'said',
    says: 'Looking at npm, the Homebrew cask and Anthropic’s installer for the newest version.',
  },
]

/** Whether the machine has several orchestrators, so each channel is somebody's. */
let companies = false
const mine = (one: ThreadOut): ThreadOut => ({ ...one, owner: '@tade' })
const northwinds = (key: string, title: string, minutes: number, over: Partial<ThreadOut> = {}) => {
  const { agent: _none, ...one } = thread(key, title, minutes, { home: 'channel:northwind' })
  return {
    ...one,
    owner: 'northwind',
    model: model('Opus 5.5', 'default', 'nw-team'),
    ...over,
  } as ThreadOut
}
const NORTHWIND: ThreadOut[] = [
  northwinds('topic:live', 'Where do you live', 3, {
    messages: 3,
    last: { at: ago(3), by: 'orchestrator', who: 'Northwind', says: 'I look after ledger.' },
  }),
  northwinds('topic:refund', 'Refund rounding in ledger', 95, { messages: 8 }),
]
const COMPANIES: PlacesOut = {
  ...PLACES,
  channels: [
    place('general', { owner: '@tade', unread: 2, waiting: 1, threads: GENERAL.length }),
    place('releases', { owner: '@tade', threads: 2 }),
    place('northwind', { owner: 'northwind', threads: 2 }),
    place('invoices', { owner: 'northwind' }),
    place('harbor', { owner: 'harbor' }),
  ],
  owners: [
    { id: '@tade', name: 'Tade', accounts: ['personal'] },
    { id: 'northwind', name: 'Northwind', accounts: ['nw-team'] },
    { id: 'bluefin', name: 'Bluefin', accounts: ['bluefin-pro'] },
    { id: 'harbor', name: 'Harbor', gone: true, accounts: [] },
  ],
}
const LIVE: ThreadLineOut[] = [
  { seq: 1, at: ago(4), by: 'you', kind: 'said', says: 'where do you live' },
  {
    seq: 2,
    at: ago(4),
    by: 'tade',
    kind: 'notice',
    says: 'This thread’s own agent could not start: nw-team is signed out. Northwind is answering instead.',
  },
  {
    seq: 3,
    at: ago(3),
    by: 'orchestrator',
    owner: 'northwind',
    kind: 'said',
    says: 'With Northwind: I look after ledger and harbor-web, and hear of nothing else.',
  },
]

/** What the page asked of the machine, as it asked it. */
const asked: { verb: string; [field: string]: unknown }[] = []
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    (call: { was: string; change?: string }): Promise<Outcome> => {
      asked.push({ verb: name, ...call })
      const rev = name === 'thread' && call.change === 'start' ? 'topic:new' : call.was
      return Promise.resolve({ did: true, rev, said: `${name}: done` })
    },
  ]),
]) as unknown as WebActing

/** Amir's own case (28 Dec, Duo closed): one channel, nothing pinned, nothing recent yet. */
let alone = false
const ALONE: PlacesOut = {
  ...PLACES,
  pinned: [],
  channels: [place('general', { unread: 2, waiting: 1, threads: GENERAL.length })],
}

async function read(name: string, query: string): Promise<string> {
  const wanted = new URLSearchParams(query)
  if (name === 'places') return JSON.stringify(alone ? ALONE : companies ? COMPANIES : PLACES)
  const all = companies ? [...NORTHWIND, ...GENERAL.map(mine)] : GENERAL
  if (name === 'threads') {
    const channel = wanted.get('channel') ?? ''
    const out: ThreadsOut & { archived?: ThreadOut[] } = {
      channel,
      threads: all.filter((one) => one.home === channel),
      left: 0,
      automations:
        channel === 'channel:general'
          ? [{ id: 'disk-check', name: 'disk-check', project: 'tade', posts: { place: channel } }]
          : [],
      why: null,
      ...(channel === 'channel:general' ? { archived: ARCHIVED } : {}),
    }
    return JSON.stringify(out)
  }
  if (name === 'thread search') {
    const q = wanted.get('q') ?? ''
    const hits = [...GENERAL, ...ARCHIVED]
      .filter((one) => `${one.title} ${one.last?.says}`.toLowerCase().includes(q.toLowerCase()))
      .map((one) => {
        const snippet = one.last?.says ?? ''
        const from = Math.max(0, snippet.toLowerCase().indexOf(q.toLowerCase()))
        return {
          thread: one.key,
          title: one.title,
          channel: one.home,
          archived: one.state === 'archived',
          in: 'line' as const,
          n: 1,
          at: one.last?.at ?? ago(0),
          by: one.last?.by ?? null,
          who: one.last?.who ?? null,
          snippet,
          span: { from, length: q.length },
        }
      })
    const out: ThreadSearchOut = {
      q,
      channel: wanted.get('channel'),
      hits,
      left: 0,
      unread: 0,
      why: null,
    }
    return JSON.stringify(out)
  }
  if (name === 'recent threads')
    return JSON.stringify({
      threads: (alone ? [] : all)
        .slice(0, 5)
        .map((one) => ({ thread: one, at: one.last?.at, how: 'wrote' })),
      why: null,
    })
  const one = [...all, ...ARCHIVED].find((each) => each.key === wanted.get('thread')) ?? null
  const out: ThreadViewOut = {
    thread: one,
    lines:
      one?.key === 'topic:fan'
        ? LINES
        : one?.key === 'topic:live'
          ? LIVE
          : one?.key === 'topic:opus'
            ? OPUS
            : [],
    left: 0,
    agentWords: 'read',
    why: null,
  }
  return JSON.stringify(out)
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    // The laptop's own `/api/threads` names three reads today; the rest are asked by name here.
    threads: { read: (name, query) => read(name, query) },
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

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
const box = async (page: Page, selector: string) =>
  (await page.evaluate(`(() => {
    const one = document.querySelector(${JSON.stringify(selector)})
    if (!one?.checkVisibility()) return null
    const { left, top, right, bottom } = one.getBoundingClientRect()
    return { left, top, right, bottom }
  })()`)) as Box | null

/** Every press's height in the Threads place, by its kind: one scale, the Inbox's and Agents'. */
const HEIGHTS = `[...document.querySelectorAll('.threads-screen .btn')]
  .filter((one) => one.checkVisibility())
  .map((one) => Math.round(one.getBoundingClientRect().height))`

const LOOKS = [
  { name: 'channels', path: '/?v=threads', waits: '.th-group' },
  { name: 'channel', path: '/?v=threads&w=channel:general', waits: '.th-page .th-rows li' },
  {
    name: 'thread',
    path: '/?v=threads&w=channel:general&at=topic:fan',
    waits: '.th-lines li',
  },
  {
    name: 'thread-working',
    path: '/?v=threads&w=channel:general&at=topic:opus',
    waits: '.th-lines li',
  },
] as const

async function opened(made: Engine, state: object, size: Size, dark: boolean) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  // Two screens and the hinge between, as a foldable's browser says them; said again before
  // each look, because taking a screenshot puts the browser's own metrics back.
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
  await fold()
  return { context, page, noise, fold, cdp }
}

/** What a phone or the Duo closed shows: one head, the compose icon in it, Recent, Pinned, then the channels. */
async function oneHead(page: Page, look: string, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const shown = (one) => one !== null && one.checkVisibility()
    const heads = [...document.querySelectorAll('.top, .threads-screen > .mh, .th-side-hd, .th-head')]
      .filter(shown).map((one) => one.className)
    const compose = document.querySelector('.threads-screen > .mh .th-new-thread')
    const loose = [...document.querySelectorAll('.th-makes, .th-add, .th-folder')].filter(shown).length
    const sections = [...document.querySelectorAll('.th-group-hd')].filter(shown)
      .map((one) => one.tagName === 'H4' ? one.textContent : '#')
    const words = document.querySelector('.threads-screen')?.textContent ?? ''
    return { heads, compose: shown(compose), loose, sections, projects: /project/i.test(words) }
  })()`)) as {
    heads: string[]
    compose: boolean
    loose: number
    sections: string[]
    projects: boolean
  }
  // One head everywhere, a thread's too: its name, quiet line, ■ Stop and ⋯ are the screen's head.
  note('one head', where, seen.heads.length === 1, `heads drawn: ${seen.heads.join(', ')}`)
  note(
    'no project',
    `${where} words`,
    !seen.projects,
    seen.projects ? 'says project' : 'never says project',
  )
  if (look.startsWith('thread')) return
  note(
    'compose',
    where,
    seen.compose,
    seen.compose ? 'New thread is in the head' : 'not in the head',
  )
  note('no loose icons', where, seen.loose === 0, `${seen.loose} loose icons`)
  if (look !== 'channels') return
  const order = [...new Set(seen.sections)].join(' ')
  const wanted = alone ? 'Channels #' : 'Recent Pinned Channels #'
  note('home order', where, order === wanted, order)
}

/**
 * Every head over a thread or a channel is one compact row (Amir, 30 Dec, the Duo closed: the meta
 * line drawn a letter a line down the edge, the title and a second row of emoji half the screen):
 * each of its words is wider than a letter, its quiet line one line, no head taller than about
 * 64px on a phone or the Duo, nothing in it an emoji, and Stop the agent's own ■ Stop.
 */
async function headFits(page: Page, size: Size, look: string, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const shown = (one) => one !== null && one.checkVisibility()
    const heads = [...document.querySelectorAll('.threads-screen > .mh, .th-head')].filter(shown)
    const out = []
    for (const head of heads) {
      const box = head.getBoundingClientRect()
      const letter = parseFloat(getComputedStyle(head).fontSize) * 1.2
      const words = [...head.querySelectorAll('h2, h3, .sub, .th-meta, .btn-words, .th-owner')]
        .filter((one) => shown(one) && one.textContent.trim().length > 1)
        .map((one) => {
          const r = one.getBoundingClientRect()
          const line = parseFloat(getComputedStyle(one).lineHeight) || parseFloat(getComputedStyle(one).fontSize) * 1.4
          return { words: one.textContent.trim().slice(0, 30), width: Math.round(r.width), lines: Math.round(r.height / line) }
        })
      out.push({
        head: head.className,
        height: Math.round(box.height),
        top: Math.round(box.top),
        narrow: words.filter((one) => one.width <= letter).map((one) => one.words + ' ' + one.width + 'px'),
        wrapped: words.filter((one) => one.lines > 2).map((one) => one.words + ' ' + one.lines + ' lines'),
        emoji: new RegExp(String.fromCharCode(92) + 'p{Extended_Pictographic}', 'u').test(head.textContent),
        stop: [...head.querySelectorAll('.th-stop')].filter(shown)
          .map((one) => one.querySelector('.ic-stop') !== null && one.textContent.trim() === 'Stop'),
      })
    }
    return out
  })()`)) as {
    head: string
    height: number
    top: number
    narrow: string[]
    wrapped: string[]
    emoji: boolean
    stop: boolean[]
  }[]
  note('head drawn', where, seen.length > 0, `${seen.length} heads over the ${look}`)
  for (const one of seen) {
    const at = `${where} ${one.head}`
    note(
      'head words',
      at,
      one.narrow.length === 0 && one.wrapped.length === 0,
      [...one.narrow, ...one.wrapped].join('; ') ||
        'every word wider than a letter, none past two lines',
    )
    // Below the phone's own top band, which the head pads over where the top bar steps aside.
    const band = Math.max(0, size.insets[0] - one.top)
    if (size.touch && size.name !== 'duo-open')
      note('head height', at, one.height - band <= 64, `${one.height - band}px tall under the band`)
    note('head emoji', at, !one.emoji, one.emoji ? 'an emoji in the head' : 'line icons and words')
    if (one.stop.length > 0)
      note('head stop', at, one.stop.every(Boolean), 'Stop is ■ Stop, as an agent’s')
  }
}

async function placeholderFits(page: Page, where: string): Promise<void> {
  const fit = (await page.evaluate(`(() => {
    const input = document.querySelector('.th-box textarea')
    if (!input) return null
    const style = getComputedStyle(input)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2
    return { words: input.placeholder, width: pen.measureText(input.placeholder).width, room,
      whiteSpace: getComputedStyle(input, '::placeholder').whiteSpace }
  })()`)) as { words: string; width: number; room: number; whiteSpace: string } | null
  note(
    'thread placeholder stays on one line',
    where,
    fit !== null && fit.words !== '' && fit.width <= fit.room && fit.whiteSpace === 'nowrap',
    JSON.stringify(fit),
  )
}

async function looked(made: Engine, origin: string, state: object): Promise<void> {
  // Amir's one channel, the home alone, on the one-screen shapes; then the full fixture everywhere.
  alone = true
  for (const shape of [SIZES[0], SIZES[1]]) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page } = await opened(made, state, size, dark)
      const where = `alone @ ${size.name} ${dark ? 'dark' : 'light'}`
      try {
        await page.goto(`${origin}/?v=threads`)
        await page.waitForSelector('.th-group a.th-group-hd', { timeout: 8_000 })
        await page.waitForTimeout(450)
        await oneHead(page, 'channels', where)
        if (shots !== null)
          await page.screenshot({
            path: join(shots, `alone-${size.name}-${dark ? 'dark' : 'light'}.png`),
          })
        // A channel's row drills into its threads, newest first.
        await page.click('.th-group a.th-group-hd')
        await page.waitForSelector('.th-page .th-rows li', { timeout: 8_000 })
        const first = await page.evaluate(
          `document.querySelector('.th-page .th-rows li b')?.textContent`,
        )
        note('drill', where, first === 'Fan noise on the laptop', `first thread is ${first}`)
      } catch (problem) {
        note('drawn', where, false, said(problem))
      }
      await context.close()
    }
  }
  alone = false
  for (const shape of SHAPES) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page, noise, fold, cdp } = await opened(made, state, size, dark)
      for (const look of LOOKS) {
        const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
        try {
          await fold()
          await page.goto(origin + look.path)
          await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
          await page.waitForTimeout(450)
          const name = `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`
          // Measured before the shot is taken: a screenshot puts the browser's own metrics back.
          const pictured = async () => {
            if (shots === null) return
            await mkdir(shots, { recursive: true })
            // The foldable's through the debugger, which keeps its two screens; the rest as usual.
            if (cdp === null) return void (await page.screenshot({ path: join(shots, name) }))
            const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
              data: string
            }
            await writeFile(join(shots, name), Buffer.from(data, 'base64'))
          }
          await uncut(page, where)
          if (look.name.startsWith('thread')) await placeholderFits(page, where)
          if (look.name !== 'channels') await headFits(page, size, look.name, where)
          // The foot is every screen's, measured by `browser-desk.ts`: here, the Threads place's own.
          if (dark) await measured(page, size, where)
          const heights = [...new Set((await page.evaluate(HEIGHTS)) as number[])].sort()
          const most = size.touch ? 44 : 36
          note(
            'one scale',
            where,
            heights.every((one) => one <= most + 1),
            `presses are ${heights.join(', ')}px tall`,
          )
          const tabs = await page.evaluate(
            `[...document.querySelectorAll('.top-tabs, .ptabs-row')].some((one) => one.checkVisibility())`,
          )
          note(
            'no project',
            where,
            tabs === false,
            tabs ? 'project tabs are drawn' : 'no project tabs',
          )
          if (size.touch && size.name !== 'duo-open' && size.name !== 'phone-side')
            await oneHead(page, look.name, where)
          if (size.name === 'duo-open' && look.name !== 'channels') {
            // The list on the left screen, the thread on the right, nothing across the hinge.
            const list = await box(page, '.th-side')
            const talk = await box(page, '.th-main')
            note(
              'hinge',
              where,
              list !== null && talk !== null && list.right <= 476 && talk.left >= 474,
              `list ${list?.left}–${list?.right}, thread ${talk?.left}–${talk?.right}`,
            )
            const head = await page.evaluate(
              `getComputedStyle(document.querySelector('.threads-screen > .mh')).display`,
            )
            note('one head', where, head === 'none', `the screen's own head is ${head}`)
          }
          await pictured()
        } catch (problem) {
          note('drawn', where, false, said(problem))
        }
      }
      note(
        'quiet',
        `${size.name} ${dark ? 'dark' : 'light'}`,
        noise.length === 0,
        noise.join('; ') || 'nothing thrown',
      )
      await context.close()
    }
  }
}

const OWNED = [
  { name: 'owned-list', path: '/?v=threads', waits: '.is-owner' },
  { name: 'owned-page', path: '/?v=threads&w=channel:northwind', waits: '.th-page .th-rows li' },
  { name: 'owned-gone', path: '/?v=threads&w=channel:harbor', waits: '.th-owner' },
  {
    name: 'owned-thread',
    path: '/?v=threads&w=channel:northwind&at=topic:live',
    waits: '.th-lines li',
  },
] as const

/**
 * Several orchestrators: each heads its own channels, a new one belongs to the company its name
 * says or whose `+` was pressed, a channel is given to another, and a thread says who answers.
 */
async function owned(made: Engine, origin: string, state: object): Promise<void> {
  companies = true
  for (const shape of [SIZES[0], SIZES[6]]) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page, noise } = await opened(made, state, size, dark)
      const at = `@ ${size.name} ${dark ? 'dark' : 'light'}`
      const shot = async (name: string) => {
        if (shots === null) return
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      const ask = (script: string) => page.evaluate(script)
      try {
        for (const look of OWNED) {
          await page.goto(origin + look.path)
          await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
          await page.waitForTimeout(450)
          await uncut(page, `${look.name} ${at}`)
          if (dark) await measured(page, size, `${look.name} ${at}`)
          await shot(look.name)
        }
        const box = await ask(`document.querySelector('.th-box textarea').placeholder`)
        note('who answers', at, String(box).startsWith('Message Northwind'), String(box))
        await page.goto(`${origin}/?v=threads`)
        await page.waitForSelector('.is-owner')
        await page.waitForTimeout(300)
        const heads = await ask(
          `[...document.querySelectorAll('.is-owner .th-group-hd')].map((one) => one.textContent).join()`,
        )
        note('owners', at, heads === 'Tade,Northwind,Bluefin,Harbor · nobody answers', `${heads}`)
        const chosen = `document.querySelector('.th-owners [aria-checked=true] .btn-words')?.textContent`
        await page.click('[aria-label="New channel for Bluefin"]')
        note('its +', at, (await ask(chosen)) === 'Bluefin', `${await ask(chosen)} is picked`)
        await page.click('.th-make .btn.quiet')
        if (size.touch !== true) {
          await page.click('.th-makes [aria-label="New channel"]')
          note('its name', at, (await ask(chosen)) === 'Tade', `${await ask(chosen)} is picked`)
        } else await page.click('[aria-label="New channel for Northwind"]')
        await page.keyboard.type('northwind-refunds')
        await page.waitForTimeout(100)
        note('its name', at, (await ask(chosen)) === 'Northwind', `${await ask(chosen)} is picked`)
        await shot('owned-making')
        asked.length = 0
        await page.click('.th-make .btn.main')
        await page.waitForTimeout(200)
        const sent = asked.find((one) => one.verb === 'channel')
        note('made', at, sent?.owner === 'northwind', JSON.stringify(sent))
        await page.goto(`${origin}/?v=threads&w=channel:releases`)
        await page.waitForSelector('.th-owner')
        await page.waitForTimeout(300)
        await page.click('.th-owner')
        await page.waitForSelector('.agent-actions[open] .action-row')
        await page.waitForTimeout(200)
        await shot('owned-menu')
        await page.click('.agent-actions .action-row:has-text("Bluefin")')
        await page.waitForTimeout(200)
        const given = asked.find((one) => one.change === 'owner')
        note('given', at, given?.owner === 'bluefin', JSON.stringify(given))
      } catch (problem) {
        await shot('owned-failed').catch(() => {})
        note('owned', at, false, said(problem))
      }
      note('quiet', `owned ${at}`, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
  companies = false
}

/** New thread, the first send, the two folds, sort kept, search and ⌘K: on a desk. */
async function pressed(made: Engine, origin: string, state: object): Promise<void> {
  const desk = SIZES[6] as Size
  const { context, page } = await opened(made, state, desk, true)
  const shot = async (name: string) => {
    if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  try {
    await page.goto(`${origin}/?v=threads&w=channel:general`)
    await page.waitForSelector('.th-group')
    await page.waitForTimeout(400)
    await page.click('.th-new-thread')
    await page.waitForTimeout(200)
    const form = await page.evaluate(
      `document.querySelector('.th-make:not([hidden]) input') !== null`,
    )
    const focused = await page.evaluate(
      `document.activeElement?.matches('.th-box textarea') === true`,
    )
    note(
      'draft',
      'New thread',
      form === false && focused === true,
      `a form: ${form}; the box focused: ${focused}`,
    )
    await shot('pressed-draft')
    await page.keyboard.type('find a cheaper flight to Sarajevo for 3 Jan')
    await page.keyboard.press('Enter')
    await until(page, `location.search.includes('at=topic')`)
    const start = asked.find((one) => one.verb === 'thread' && one.change === 'start')
    note(
      'draft',
      'first send',
      start?.agent === true && start.channel === 'channel:general' && start.title === '',
      `started with ${JSON.stringify(start)}`,
    )
    await page.goto(`${origin}/?v=threads&w=channel:general&at=topic:fan`)
    await page.waitForSelector('.th-lines li')
    await page.waitForTimeout(300)
    const list = await box(page, '.th-channel')
    const read = await box(page, '.th-main')
    note(
      'beside',
      'a thread',
      list !== null && read !== null && list.right <= read.left + 1 && read.right - read.left > 400,
      `its channel ${list?.left}–${list?.right}, the thread ${read?.left}–${read?.right}`,
    )
    await shot('pressed-beside')
    await page.click('.th-widen')
    await page.waitForTimeout(200)
    const full = await box(page, '.th-main')
    note(
      'beside',
      'full width',
      (await box(page, '.th-channel')) === null &&
        full !== null &&
        read !== null &&
        full.right - full.left > read.right - read.left,
      `the thread is ${full ? full.right - full.left : 0}px wide`,
    )
    await shot('pressed-wide')
    const tall = (await box(page, '.tade'))?.top
    await page.keyboard.press('Meta+j')
    await page.waitForTimeout(200)
    const bar = await box(page, '.tade')
    note(
      'fold',
      '⌘J',
      bar !== null && bar.bottom - bar.top <= 30,
      `the panel was from ${tall}px; folded it is ${bar ? bar.bottom - bar.top : 'gone'}px tall`,
    )
    await page.keyboard.press('Meta+.')
    await page.waitForTimeout(200)
    const side = await box(page, '.th-side')
    const whole = await box(page, '.th-main')
    note(
      'fold',
      '⌘.',
      side === null && whole !== null && whole.right - whole.left > 1200,
      side === null
        ? `the thread sidebar folded; the thread is ${whole ? whole.right - whole.left : 0}px wide`
        : 'still drawn',
    )
    await shot('pressed-folded')
    await page.reload()
    await page.waitForSelector('.th-lines li')
    await page.waitForTimeout(300)
    const kept = await box(page, '.tade')
    note(
      'fold',
      'kept',
      kept !== null && kept.bottom - kept.top <= 30,
      'still folded after a reload',
    )
    await page.keyboard.press('Meta+j')
    await page.keyboard.press('Meta+.')
    await page.goto(`${origin}/?v=threads&w=channel:general`)
    await page.waitForSelector('.th-sort')
    await page.click('.th-sort')
    await page.click('.agent-actions [role="menuitemradio"]:has-text("Name")')
    await page.waitForTimeout(200)
    await page.reload()
    await page.waitForSelector('.th-page .th-rows li')
    await page.waitForTimeout(300)
    const first = await page.evaluate(
      `document.querySelector('.th-page .th-rows li b')?.textContent`,
    )
    note('sort', '#general by name', first === 'Disk check', `first is ${first}`)
    await page.fill('.th-find input', 'mds_stores')
    await page.waitForTimeout(600)
    const marked = await page.evaluate(`document.querySelectorAll('.th-hits mark').length`)
    note('search', 'what was said', Number(marked) > 0, `${marked} matches marked`)
    await shot('pressed-search')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+k')
    await page.waitForSelector('.find[open] input')
    await page.keyboard.type('Regal')
    await page.waitForTimeout(500)
    await page.keyboard.press('Enter')
    await until(page, `location.search.includes('topic:regal')`)
    note('find', '⌘K', true, 'went to the thread by its name')
  } catch (problem) {
    if (shots !== null)
      await page.screenshot({ path: join(shots, 'pressed-failed.png') }).catch(() => {})
    note('pressed', 'desk', false, said(problem))
  } finally {
    await context.close()
  }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-threads-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (!process.argv.includes('--presses') && !process.argv.includes('--owned'))
      await looked(made, origin, state)
    if (!process.argv.includes('--looks')) await owned(made, origin, state)
    if (!process.argv.includes('--looks') && !process.argv.includes('--owned'))
      await pressed(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('threads', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
