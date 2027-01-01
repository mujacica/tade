import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { WebAsking } from '../src/asking.ts'
import { devicesPath } from '../src/devices.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { NO_PLACE, NOT_FOUND, type WebFinding } from '../src/finding.ts'
import type { ChatIn, TalkIn } from '../src/input.ts'
import { Parts } from '../src/parts.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import type { SkillOut } from '../src/skills.ts'
import { chatRows } from '../src/snapshot.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said as problemSaid, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskLines, deskTalk, manyLines, said, threadLines, used } from '../test/desk-talk-world.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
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
  shots,
  spoken,
  toTalk,
  uncut,
} from './desk-harness.ts'

// The conversation with Tade at `/?v=tade`, in a real browser: looked at
// at every size, and used — words being written, reading back, sending with no
// signal, a picture, stop, and the column that is always there on a wide one.
//
// Run by hand, as `browser-desk.ts` is, and with the same two variables:
//
//   TADE_PLAYWRIGHT=… TADE_BROWSER=… \
//   node packages/web/scripts/browser-desk-talk.ts --shots DIR

/** The conversation as the window holds it, which the tests below change. */
let talk: TalkIn = deskTalk()
let mine = ''
const asked: { verb: string; said?: string; key?: string; files?: readonly string[] }[] = []
const kept: string[] = []
/** What a message comes to: in the conversation, at once, unless told otherwise. */
let answering = true
/** What Tade answers itself instead, as it does a slash command. */
let instead: string | null = null

const streams = new Streams()
const parts = new Parts()
const held = new Map<string, ReturnType<typeof projector>>()
const inputOf = (reach: Reach | null) =>
  deskInput({
    ...(reach === null ? {} : { reach }),
    talk: { ...talk, lines: talk.lines.map(ownedBy) },
  })
/** The made-up device's lines are this one's. */
const ownedBy = (line: ChatIn): ChatIn =>
  line.from === 'dev_7f3a9c21' ? { ...line, from: mine } : line

const reaches = new Map<string, Reach>()

/** The window's beat: every page is sent what changed. */
function beat(): void {
  for (const [device, made] of held) {
    const delta = made.beat(inputOf(reaches.get(device) ?? null), NOW)
    if (delta !== null) streams.push(device, delta, Date.now())
  }
}

/** Between two beats: what has been said since. */
function between(): void {
  streams.part(parts.of(chatRows(talk.lines.slice(-12).map(ownedBy), [])), Date.now())
}

function put(...lines: ChatIn[]): void {
  talk = { ...talk, lines: [...talk.lines, ...lines] }
}

const asking: WebAsking = {
  unlocked: () => true,
  ask: (call) => {
    asked.push({ verb: 'ask', ...call })
    if (instead !== null) return Promise.resolve({ did: false, rev: talk.rev, said: instead })
    if (answering) {
      put(
        said('asked', -0.001 * asked.length, call.said, {
          ...(call.key === undefined ? {} : { key: call.key }),
          ...(call.files === undefined
            ? {}
            : {
                files: call.files.map((_, at) => ({
                  id: `1760000000000-9-${at}`,
                  name: 'shot.png',
                  picture: true,
                })),
              }),
        }),
      )
      beat()
    }
    return Promise.resolve({ did: true, rev: talk.rev, said: 'asked' })
  },
  stop: () => {
    asked.push({ verb: 'stop' })
    return Promise.resolve({ did: true, rev: talk.rev, said: 'Stopped.' })
  },
  keep: (file) => {
    kept.push(file.name)
    return Promise.resolve('a1b2c3d4e5f6a1b2c3d4e5f6')
  },
}

/** A picture with something in it, made here: nothing is read off the machine. */
function png(width: number, height: number, noisy = false): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const card = x > 20 && x < width - 20 && y % 60 > 12
      const bar = card && y % 60 > 30 && x < width * 0.6
      rows.set(
        // A photo does not pack small as a png does, and noise is the worst of one.
        noisy
          ? [...randomBytes(3)]
          : bar
            ? [190, 190, 184]
            : card
              ? [246, 246, 244]
              : [222, 222, 217],
        y * (width * 3 + 1) + 1 + x * 3,
      )
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
function crc(bytes: Buffer): number {
  let sum = 0xffffffff
  for (const byte of bytes) {
    sum ^= byte
    for (let bit = 0; bit < 8; bit += 1) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  }
  return (sum ^ 0xffffffff) >>> 0
}
const PICTURE = png(240, 360)
/** Three screenshots of one message (`thumbs`): wide, tall and as a laptop's screen is. */
const SHOTS = new Map([
  ['1760000000000-8-0', png(2_600, 900)],
  ['1760000000000-8-1', png(800, 2_400)],
  ['1760000000000-8-2', png(1_440, 900)],
])

/** What was said before the window holds anything: sixty lines to a page of it. */
let record: ChatIn[] = []
/** The pages of the record that were asked for, and whether it can be read. */
const read = { find: 0, pages: [] as string[], bad: false, slow: 0 }
const PAGED = 60
const finding: WebFinding = {
  async find(ask, signal) {
    read.find += 1
    if (read.slow > 0) await new Promise((done) => setTimeout(done, read.slow))
    if (read.bad || signal.aborted) return NOT_FOUND('unread')
    const end = ask.from === null ? record.length : Number(ask.from)
    const start = Math.max(0, end - PAGED)
    const rows = record.slice(start, end).filter((line) => {
      const low = line.text.toLowerCase()
      return ask.words.every((word) => low.includes(word))
    })
    return {
      ...NOT_FOUND(null),
      found: rows.reverse().map((line) => ({
        id: line.id,
        at: new Date(line.at).toISOString(),
        kind: line.kind,
        said: line.text.slice(0, 160),
        tool: null,
        outcome: null,
        page: String(end),
      })),
      pages: [String(end)],
      next: start === 0 ? null : String(start),
      to: record[start] === undefined ? null : new Date(record[start].at).toISOString(),
    }
  },
  async place(ask) {
    read.pages.push(ask.page)
    if (read.bad) return NO_PLACE('unread')
    const end = Number(ask.page.replace('^', ''))
    const start = Math.max(0, end - PAGED)
    return {
      ...NO_PLACE(null),
      rows: chatRows(record.slice(start, end).map(ownedBy), []),
      older: start === 0 ? null : String(start),
    }
  },
}

const skill = (word: string, about: string, from = 'parcel-api', off: string | null = null) =>
  ({ word, name: word, about, from, off }) satisfies SkillOut
/** Made-up skills: enough to scroll, two of one name, a long one, markup, and one that is off. */
const SKILLS: SkillOut[] = [
  skill('add-route', 'Add a route to the service, with its limits and its test.'),
  skill(
    'deploy',
    'Ship the service to staging, look at its health, and say what changed. '.repeat(3),
  ),
  skill('old-release', 'Cut a release the old way.', 'parcel-api', 'its file could not be read'),
  skill('review', '<b>Read</b> a change <img src=x onerror=alert(1)> before it lands.'),
  skill('account:review', 'Read a change my way.', 'your account'),
  ...Array.from({ length: 16 }, (_, at) =>
    skill(`step-${at + 1}`, `Do step ${at + 1} of the harbour checklist.`, 'Tade'),
  ),
]

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    asking,
    streams,
    saidPicture: (id) =>
      Promise.resolve(
        id === '1760000000000-7-0'
          ? null
          : { type: 'image/png', bytes: SHOTS.get(id.split('?')[0] ?? '') ?? PICTURE },
      ),
    finding,
    skills: {
      agent: async () => ({ skills: SKILLS, commands: [], why: null }),
      talk: async () => ({
        skills: SKILLS,
        commands: [{ word: 'login', about: 'Sign the orchestrator in' }],
        why: null,
      }),
    },
    readingFor: (reach: Reach) => {
      mine = reach.device
      reaches.set(reach.device, reach)
      const made = held.get(reach.device) ?? projector(inputOf(reach), NOW)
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

/** Start over with this conversation, for a page about to open. */
function world(lines: ChatIn[], over: Partial<TalkIn> = {}): void {
  talk = deskTalk({ lines, ...over })
  asked.length = 0
  kept.length = 0
  answering = true
  instead = null
  parts.clear()
  beat()
}

const LOOKS = [
  { name: 'talk', lines: () => deskLines() },
  { name: 'talk-top', lines: () => deskLines(), top: true },
  {
    name: 'talk-busy',
    lines: () => [
      ...deskLines(),
      said('asked', 1, 'Run the whole suite on tally-billing and tell me what is slow.'),
      used('tade_status', 0.9, { project: 'tally-billing' }),
      used('Read', 0.8, { file: 'vitest.config.ts' }),
      used('Bash', 0.7, { command: 'pnpm vitest run --reporter=json > /tmp/out.json' }),
      used('Grep', 0.6, { pattern: 'duration' }),
      used(
        'Bash',
        0.5,
        {
          command:
            'node scripts/slowest.mjs --from /tmp/out.json --top 20 --group file --also-fixtures --format table',
        },
        'running',
      ),
    ],
    busy: true,
  },
  {
    name: 'talk-words',
    lines: () => [...deskLines(), said('asked', 1, 'Say it once more?')],
    type: 'Merge refund-emails once its checks are green, and tell `camera-crash` to support iOS 17 and later.\n\nThen look at why the nightly export takes forty minutes.',
    files: true,
  },
  {
    // Everything that folds, folded, and a line with nowhere to break.
    name: 'talk-long',
    lines: () => [
      said('asked', 9, 'Please look at each of these, one after the other. '.repeat(40)),
      said(
        'tade',
        8,
        `told the orchestrator: ${'harbor-web/checkout-form says it is done. '.repeat(30)}`,
      ),
      used('Bash', 7, { command: `node scripts/run.mjs ${'--only-this-one '.repeat(40)}` }),
      said('reply', 6, `It is in \`${'packages/web/src/assets/'.repeat(9)}talk.js\`, whole.`),
    ],
  },
  {
    // Asked in threads, and heard here: where and by whom over the words, and the way there.
    name: 'talk-threads',
    lines: () => threadLines(),
  },
  { name: 'talk-none', lines: () => [] },
  { name: 'talk-off', lines: () => deskLines(), mine: false },
] as const

/** The keyboard and a photo at a phone's width: no overlay, and Newest above the box. */
async function keyboard(
  made: Engine,
  origin: string,
  state: object,
  size: (typeof SIZES)[number] = SIZES[0] as (typeof SIZES)[number],
  dark = true,
): Promise<void> {
  const context = await contextOf(made, size, dark, state)
  await context.addInitScript({
    content: `(() => {
      class View extends EventTarget { height = ${size.height}; scale = 1; offsetTop = 0 }
      const view = new View()
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: ${size.height}, writable: true })
      Object.defineProperty(window.screen, 'height', { configurable: true, value: ${size.height} })
      window.__view = view
    })()`,
  })
  const page = await context.newPage()
  const until = async (body: string) => {
    for (let at = 0; at < 250; at += 1) {
      if (await page.evaluate(body)) return
      await page.waitForTimeout(20)
    }
    throw new Error(`the phone condition did not hold: ${body}`)
  }
  const box = async (selector: string) =>
    (await page.evaluate(`(() => {
      const one = document.querySelector(${JSON.stringify(selector)})
      if (!one) return null
      const r = one.getBoundingClientRect()
      const s = getComputedStyle(one)
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        display: s.display, position: s.position, paddingLeft: s.paddingLeft }
    })()`)) as {
      top: number
      bottom: number
      left: number
      right: number
      display: string
      position: string
      paddingLeft: string
    } | null
  try {
    world(deskLines())
    await toTalk(page, origin, OPEN)
    await ready(page)
    await page.evaluate(
      `(() => { window.__view.height = ${Math.round(size.height * 0.57)}; window.__view.dispatchEvent(new Event('resize')) })()`,
    )
    await until(`document.documentElement.classList.contains('keyboard-up')`)
    await page.fill(
      '.talk-dock textarea',
      'opening box to type causes buttons to overlap. And newest is overlapping plus adding photo makes it even worse',
    )
    await page.setInputFiles('.talk-dock input[type=file]', [
      { name: 'IMG_7534.jpg', mimeType: 'image/png', buffer: PICTURE },
    ])
    await page.waitForSelector('.talk-dock .chip')
    await until(`getComputedStyle(document.querySelector('.tade .latest')).visibility === 'hidden'`)
    const room = (await page.evaluate('visualViewport.height')) as number
    const dock = await box('.talk-dock')
    const scroll = await box('.talk-scroll')
    const input = await box('.talk-dock textarea')
    note(
      'keyboard nav',
      'phone',
      (await page.evaluate(
        `!(document.querySelector('body > .tabs')?.checkVisibility() ?? false)`,
      )) as boolean,
      'the bottom bar steps aside for the keys',
    )
    note(
      'keyboard dock',
      'phone',
      dock !== null && dock.bottom <= room + 1,
      `${dock?.bottom} ≤ ${room}`,
    )
    note(
      'keyboard room',
      'phone',
      scroll !== null && scroll.bottom > scroll.top,
      `${scroll?.top}–${scroll?.bottom} of conversation`,
    )
    // Right by the clip, never a second gap after it (Amir's phone, 2026-12-28).
    note('keyboard inset', 'phone', input?.paddingLeft === '0px', input?.paddingLeft ?? 'missing')
    // Three lines typed stay inside the box's border: the field scrolls past its cap.
    const field = await box('.talk-field')
    note(
      'keyboard words',
      'phone',
      input !== null && field !== null && input.top >= field.top && input.bottom <= field.bottom,
      `typed ${input?.top}–${input?.bottom} in a box at ${field?.top}–${field?.bottom}`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'keyboard-focus.png') })

    await page.evaluate(`(() => { document.activeElement?.blur() })()`)
    await page.mouse.move(200, 200)
    await page.mouse.wheel(0, -1_000)
    await until(`!document.querySelector('.tade .latest').hidden`)
    const latest = await box('.tade .latest')
    const above = await box('.talk-dock')
    note(
      'keyboard newest',
      'phone',
      latest !== null &&
        above !== null &&
        latest.bottom <= above.top &&
        latest.position === 'absolute' &&
        // Centred over the conversation, which the right rail leaves narrower than the screen.
        Math.abs((latest.left + latest.right) / 2 - (above.left + above.right) / 2) <= 2,
      `${latest?.top}–${latest?.bottom}, composer at ${above?.top}`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'keyboard-newest.png') })
  } finally {
    await context.close()
  }
}

/** The phone drawer and composer at 390×844, with iOS's visual viewport moved. */
async function phoneLayout(made: Engine, origin: string, state: object): Promise<void> {
  const size = SIZES[0] as (typeof SIZES)[number]
  const context = await contextOf(made, size, true, state)
  await context.addInitScript({
    content: `(() => {
      class View extends EventTarget { height = ${size.height}; scale = 1; offsetTop = 0 }
      const view = new View()
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: ${size.height}, writable: true })
      window.__view = view
    })()`,
  })
  const page = await context.newPage()
  const until = async (body: string) => {
    for (let at = 0; at < 250; at += 1) {
      if (await page.evaluate(body)) return
      await page.waitForTimeout(20)
    }
    throw new Error(`the phone condition did not hold: ${body}`)
  }
  const shown = (selector: string) =>
    page.evaluate(`(() => {
      const one = document.querySelector(${JSON.stringify(selector)})
      if (!one) return false
      const style = getComputedStyle(one)
      return style.display !== 'none' && style.visibility !== 'hidden' && one.getClientRects().length > 0
    })()`) as Promise<boolean>
  const shot = async (name: string) => {
    if (shots !== null) await page.screenshot({ path: join(shots, name) })
  }
  try {
    if (shots !== null) await mkdir(shots, { recursive: true })
    world(manyLines(80), { busy: true, since: NOW - 72_000, whose: mine })
    await page.goto(`${origin}/?v=you`)
    await until(`document.body.classList.contains('on-inbox')`)
    await page.waitForTimeout(300)
    note('phone inbox has no global composer', 'phone', !(await shown('.talk-dock')), 'Inbox')
    const rail = (await page.evaluate(`(() => {
      const one = document.querySelector('body > .tabs')
      const r = one?.getBoundingClientRect()
      return { words: [...(one?.querySelectorAll('a.tab') ?? [])].map((a) => a.children[1]?.textContent ?? ''),
        left: r?.left ?? 0, right: r?.right ?? 0, bottom: r?.bottom ?? 0,
        direction: one ? getComputedStyle(one).flexDirection : '',
        shown: one?.checkVisibility() ?? false,
        top: document.querySelector('.top-tabs .ptabs')?.checkVisibility() ?? false,
        pill: document.querySelector('.machine-pill')?.checkVisibility() ?? false,
        brand: document.querySelector('.phone-brand')?.checkVisibility() ?? false }
    })()`)) as {
      words: string[]
      left: number
      right: number
      bottom: number
      direction: string
      shown: boolean
      top: boolean
      pill: boolean
      brand: boolean
    }
    note(
      'phone bottom bar',
      'phone',
      rail.shown &&
        rail.words.join('|') === 'Inbox|Threads|Agents|Tade' &&
        rail.direction === 'row' &&
        rail.left > 0 &&
        rail.right < size.width &&
        rail.bottom <= size.height - size.insets[2] + 1,
      `${rail.words.join(', ')} at ${rail.left}–${rail.right}, ending at ${rail.bottom} of ${size.height}`,
    )
    note(
      'phone header',
      'phone',
      rail.brand && !rail.top && !rail.pill,
      `drawer ${rail.brand}, tabs ${rail.top}, pill ${rail.pill}`,
    )
    await shot('phone-inbox.png')

    const logo = (await page.evaluate(`document.querySelector('.phone-brand') !== null`)) as boolean
    note('phone logo opens a drawer', 'phone', logo, String(logo))
    if (logo) {
      await page.click('.phone-brand')
      await until(`document.querySelector('.phone-drawer')?.open === true`)
      const drawer = (await page.evaluate(`(() => {
        const one = document.querySelector('.phone-drawer')
        const r = one.getBoundingClientRect()
        const machines = one.querySelector('.drawer-machines').getBoundingClientRect()
        const nav = one.querySelector('.drawer-nav').getBoundingClientRect()
        return { left: r.left, top: r.top, width: r.width, height: r.height,
          machinesBottom: machines.bottom, navTop: nav.top,
          count: one.querySelectorAll('.drawer-machine').length }
      })()`)) as {
        left: number
        top: number
        width: number
        height: number
        machinesBottom: number
        navTop: number
        count: number
      }
      note(
        'phone drawer is on the left',
        'phone',
        drawer.left === 0 && drawer.top === 0 && drawer.width < size.width && drawer.height > 600,
        JSON.stringify(drawer),
      )
      note(
        'phone machines precede screens',
        'phone',
        drawer.machinesBottom <= drawer.navTop && drawer.count > 0,
        `${drawer.count} machines, ${drawer.machinesBottom} ≤ ${drawer.navTop}`,
      )
      const pill = (await page.evaluate(`(() => {
        const link = [...document.querySelectorAll('.phone-drawer .tab')]
          .find((one) => one.textContent.includes('Inbox'))
        const word = link.children[1].getBoundingClientRect()
        const count = link.querySelector('.n')
        const box = count.getBoundingClientRect()
        const style = getComputedStyle(count)
        return { position: style.position, radius: style.borderRadius,
          overlap: box.left < word.right - 1, text: count.textContent,
          labels: [...document.querySelectorAll('.phone-drawer .tab')].map((one) => one.textContent) }
      })()`)) as {
        position: string
        radius: string
        overlap: boolean
        text: string
        labels: string[]
      }
      note(
        'phone Inbox count is a pill beside the word',
        'phone',
        // The standard button radius, as every chrome pill (2067bdb20), not a full round.
        pill.position === 'static' && !pill.overlap && pill.radius === '6px',
        JSON.stringify(pill),
      )
      note(
        'phone drawer holds every screen',
        'phone',
        ['Agents', 'Inbox', 'Tade', 'Settings'].every((word) =>
          pill.labels.some((one) => one.includes(word)),
        ),
        pill.labels.join(' | '),
      )
      await shot('phone-drawer.png')
      await page.click('.phone-drawer .sheet-close')
      await until(`document.querySelector('.phone-drawer').hidden === true`)
    }

    await toTalk(page, origin, OPEN)
    await ready(page)
    await page.waitForTimeout(300)
    note('phone Tade keeps its composer', 'phone', await shown('.talk-dock'), 'Tade')
    note(
      'phone Tade draws no header row',
      'phone',
      (await page.evaluate(`getComputedStyle(document.querySelector('.tade > .mh')).display`)) ===
        'none',
      'the conversation starts under the top row',
    )
    note(
      'phone Tade keeps an accessible heading',
      'phone',
      (await page.evaluate(
        `document.querySelector('.talk-phone-heading [aria-level="1"]')?.textContent`,
      )) === 'orchestrator',
      'screen-reader-only heading',
    )
    const stop = (await page.evaluate(`(() => {
      const one = document.querySelector('.talk-stop')
      const send = document.querySelector('.talk-row .send')
        const a = one.getBoundingClientRect()
        const b = send.getBoundingClientRect()
      return { words: getComputedStyle(one.querySelector('.btn-words')).display,
        label: one.getAttribute('aria-label'), width: a.width, gap: b.left - a.right }
    })()`)) as { words: string; label: string; width: number; gap: number }
    note(
      'phone Stop is an icon named Stop',
      'phone',
      stop.words === 'none' && stop.label === 'Stop' && stop.width <= 48,
      JSON.stringify(stop),
    )
    note('phone Stop and Send have a gap', 'phone', stop.gap >= 4, `${stop.gap}px`)
    const inset = await page.evaluate(
      `getComputedStyle(document.querySelector('.talk-dock textarea')).paddingLeft`,
    )
    note(
      'phone composer inset is tight',
      'phone',
      Number.parseFloat(String(inset)) <= 8,
      String(inset),
    )
    await shot('phone-tade.png')

    const pinned = (await page.evaluate(
      `document.querySelector('.tade .latest').hidden`,
    )) as boolean
    await page.evaluate(`(() => {
      const one = document.querySelector('.talk-scroll')
      one.scrollTop = 0
      one.dispatchEvent(new Event('scroll'))
    })()`)
    await until(`!document.querySelector('.tade .latest').hidden`)
    const newest = (await page.evaluate(`(() => {
      const one = document.querySelector('.tade .latest')
      const dock = document.querySelector('.talk-dock')
      const scroll = document.querySelector('.talk-scroll')
      const tade = document.querySelector('.tade')
      const a = one.getBoundingClientRect()
      const b = dock.getBoundingClientRect()
      const c = scroll.getBoundingClientRect()
      const d = tade.getBoundingClientRect()
      return { position: getComputedStyle(one).position, height: a.height,
        centre: Math.abs((a.left + a.right - d.left - d.right) / 2),
        above: a.bottom <= b.top, noRow: Math.abs(c.bottom - b.top) <= 1 }
    })()`)) as {
      position: string
      height: number
      centre: number
      above: boolean
      noRow: boolean
    }
    note('phone Newest shows only away from the newest', 'phone', pinned, String(pinned))
    note(
      'phone Newest is a thumb-high centred overlay with no row',
      'phone',
      newest.position === 'absolute' &&
        // A thumb high, never a 24px press a finger misses (a756152b7, `phone.css`).
        newest.height >= 44 &&
        newest.height <= 48 &&
        newest.centre <= 2 &&
        newest.above &&
        newest.noRow,
      JSON.stringify(newest),
    )
    const bounds = (await page.evaluate(`(() => {
      const out = {}
      for (const selector of ['.talk-dock', '.talk-field', '.talk-row', '.talk-clip',
        '.talk-dock textarea', '.talk-stop', '.talk-row .send']) {
        const r = document.querySelector(selector).getBoundingClientRect()
        out[selector] = { left: r.left, right: r.right, width: r.width }
      }
      return out
    })()`)) as Record<string, { left: number; right: number; width: number }>
    const edge = (await page.evaluate('innerWidth')) as number
    const bar = (await page.evaluate(
      `document.querySelector('body > .tabs').getBoundingClientRect().top`,
    )) as number
    const dockEnd = (await page.evaluate(
      `document.querySelector('.talk-dock').getBoundingClientRect().bottom`,
    )) as number
    note(
      'phone composer and every button stay above the bottom bar, the whole width',
      'phone',
      Object.values(bounds).every((one) => one.left >= -1 && one.right <= edge + 1) &&
        bounds['.talk-field']!.width >= edge - 48 &&
        dockEnd <= bar + 1,
      `${edge}px wide, dock ending at ${dockEnd} over the bar at ${bar} · ${JSON.stringify(bounds)}`,
    )
    await shot('phone-newest.png')

    await page.fill('.talk-dock textarea', 'A line being typed must stay visible. '.repeat(20))
    await page.setInputFiles(
      '.talk-dock input[type=file]',
      Array.from({ length: 8 }, (_, at) => ({
        name: `IMG_${at}.jpg`,
        mimeType: 'image/png',
        buffer: PICTURE,
      })),
    )
    await page.waitForSelector('.talk-dock .chip:nth-child(8)')
    const scrollBefore = (await page.evaluate('scrollY')) as number
    await page.evaluate(`(() => {
      window.__view.height = 481
      window.__view.offsetTop = 40
      window.__view.dispatchEvent(new Event('resize'))
    })()`)
    await until(`document.documentElement.classList.contains('keyboard-up')`)
    await page.waitForTimeout(150)
    const keyboard = (await page.evaluate(`(() => {
      const dock = document.querySelector('.talk-dock').getBoundingClientRect()
      const input = document.querySelector('.talk-dock textarea')
      const box = input.getBoundingClientRect()
      const chips = document.querySelector('.chips')
      return { bottom: dock.bottom, top: dock.top, expected: visualViewport.height,
        inputTop: box.top, inputBottom: box.bottom, inputHeight: box.height,
        inputScrolls: input.scrollHeight > input.clientHeight,
        chipsScroll: chips.scrollHeight > chips.clientHeight,
        chipsOverflow: getComputedStyle(chips).overflowY,
        bodyTop: getComputedStyle(document.body).top, scrollY }
    })()`)) as {
      bottom: number
      top: number
      expected: number
      inputTop: number
      inputBottom: number
      inputHeight: number
      inputScrolls: boolean
      chipsScroll: boolean
      chipsOverflow: string
      bodyTop: string
      scrollY: number
    }
    note(
      'phone keyboard docks above the keys with the frame at the top',
      'phone',
      Math.abs(keyboard.bottom - keyboard.expected) <= 2 && keyboard.bodyTop === '0px',
      JSON.stringify(keyboard),
    )
    note(
      'phone typed words stay visible above the keyboard',
      'phone',
      keyboard.inputHeight > 0 &&
        keyboard.inputTop >= keyboard.top &&
        keyboard.inputBottom <= keyboard.bottom + 1,
      `${keyboard.inputTop}–${keyboard.inputBottom} in ${keyboard.top}–${keyboard.bottom}`,
    )
    note(
      'phone attachments and long words scroll inside',
      'phone',
      keyboard.inputScrolls && keyboard.chipsScroll && keyboard.chipsOverflow === 'auto',
      JSON.stringify(keyboard),
    )
    note(
      'phone keyboard does not jump the page',
      'phone',
      keyboard.scrollY === scrollBefore,
      `${scrollBefore} → ${keyboard.scrollY}`,
    )
    await shot('phone-keyboard.png')

    await page.evaluate(`(() => {
      window.__view.height = 440
      window.__view.offsetTop = 96
      window.__view.dispatchEvent(new Event('scroll'))
    })()`)
    await page.waitForTimeout(150)
    const moved = (await page.evaluate(`(() => {
      const dock = document.querySelector('.talk-dock').getBoundingClientRect()
      return { bottom: dock.bottom, expected: visualViewport.height,
        top: getComputedStyle(document.body).top }
    })()`)) as { bottom: number; expected: number; top: string }
    note(
      'phone viewport scroll keeps the dock above the keys and the frame at the top',
      'phone',
      Math.abs(moved.bottom - moved.expected) <= 2 && moved.top === '0px',
      JSON.stringify(moved),
    )
    await shot('phone-keyboard-scrolled.png')
  } finally {
    await context.close()
  }
}

/** The 64px cap and the keyboard dock together on a short phone. */
async function shortLayout(made: Engine, origin: string, state: object): Promise<void> {
  const size = SIZES[3] as (typeof SIZES)[number]
  const context = await contextOf(made, size, true, state)
  await context.addInitScript({
    content: `(() => {
      class View extends EventTarget { height = ${size.height}; scale = 1; offsetTop = 0 }
      const view = new View()
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: ${size.height}, writable: true })
      window.__view = view
    })()`,
  })
  const page = await context.newPage()
  const until = async (body: string) => {
    for (let at = 0; at < 250; at += 1) {
      if (await page.evaluate(body)) return
      await page.waitForTimeout(20)
    }
    throw new Error(`the short-screen condition did not hold: ${body}`)
  }
  const keyboard = async (selector: string, input: string) => {
    await page.fill(input, 'Two lines remain visible on a short screen. '.repeat(8))
    await page.evaluate(`(() => {
      window.__view.height = 210
      window.__view.offsetTop = 20
      window.__view.dispatchEvent(new Event('resize'))
    })()`)
    await until(`document.documentElement.classList.contains('keyboard-up')`)
    await page.waitForTimeout(150)
    return (await page.evaluate(`(() => {
      const dock = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      const field = document.querySelector(${JSON.stringify(input)})
      const box = field.getBoundingClientRect()
      const bottom = (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? null
      const latest = document.querySelector('.work > .latest')
      return { cap: getComputedStyle(field).maxHeight, bottom: dock.bottom, top: dock.top,
        expected: visualViewport.height,
        inputTop: box.top, inputBottom: box.bottom, inputHeight: box.height,
        bodyTop: getComputedStyle(document.body).top, bodyBottom: bottom('body'),
        paneBottom: bottom('.pane'), workBottom: bottom('.work'),
        latestDisplay: latest ? getComputedStyle(latest).display : 'missing',
        latestPosition: latest ? getComputedStyle(latest).position : 'missing',
        room: document.documentElement.style.getPropertyValue('--room') }
    })()`)) as {
      cap: string
      bottom: number
      top: number
      expected: number
      inputTop: number
      inputBottom: number
      inputHeight: number
      bodyTop: string
      bodyBottom: number | null
      paneBottom: number | null
      workBottom: number | null
      latestDisplay: string
      latestPosition: string
      room: string
    }
  }
  const visible = (one: Awaited<ReturnType<typeof keyboard>>) =>
    one.cap === '64px' &&
    Math.abs(one.bottom - one.expected) <= 2 &&
    one.bodyTop === '0px' &&
    one.inputHeight > 0 &&
    one.inputHeight <= 64 &&
    one.inputTop >= one.top &&
    one.inputBottom <= one.bottom + 1
  try {
    world(deskLines(), { busy: true, since: NOW - 72_000, whose: mine })
    await toTalk(page, origin, OPEN)
    await ready(page)
    const tade = await keyboard('.talk-dock', '.talk-dock textarea')
    note(
      'short phone Tade keeps the cap and the dock',
      'short phone',
      visible(tade),
      JSON.stringify(tade),
    )
    if (shots !== null) {
      await mkdir(shots, { recursive: true })
      await page.screenshot({ path: join(shots, 'short-tade.png') })
    }
    await page.goto(`${origin}/?v=agents&j=parcel-api&t=parcel-api/refill-limiter`)
    await until(`document.body.classList.contains('on-agent')`)
    const agent = await keyboard('.pane > .dock', '.pane .composer textarea')
    note(
      'short phone agent keeps the cap and the dock',
      'short phone',
      visible(agent),
      JSON.stringify(agent),
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'short-agent.png') })
  } finally {
    await context.close()
  }
}

/** An agent's own header and composer, at phone and laptop widths. */
/**
 * The list a slash opens over a box (`trigger-list.js`), over Tade's and over an agent's: at a
 * desk by mouse and keys, and on a phone and a foldable by touch with the keyboard's space gone.
 */
async function slashed(made: Engine, origin: string, state: object): Promise<void> {
  if (shots !== null) await mkdir(shots, { recursive: true })
  for (const name of ['desk', 'phone', 'duo-small', 'duo-large'])
    for (const box of ['tade', 'agent'] as const) {
      const size = SIZES.find((one) => one.name === name) as (typeof SIZES)[number]
      const where = `slash ${box} ${name}`
      try {
        await slashedAt(made, origin, state, size, box, where)
      } catch (problem) {
        note('slash', where, false, problemSaid(problem))
      }
    }
}

/**
 * Send now, in a working agent's More menu: absent on an empty box, there once something is typed,
 * saying what it does where a pointer rests, and sending the words with `now`, which stops the
 * agent's turn — a running command with it — rather than waiting for its step to end.
 */
async function sentNow(made: Engine, origin: string, state: object): Promise<void> {
  for (const name of ['desk', 'phone']) {
    const size = SIZES.find((one) => one.name === name) as (typeof SIZES)[number]
    const where = `send now ${name}`
    const context = await contextOf(made, size, false, state)
    const steered: { said: string; now?: boolean }[] = []
    await context.route('**/api/act/steer', async (route) => {
      steered.push(
        JSON.parse(route.request().postData() ?? '{}') as { said: string; now?: boolean },
      )
      await route.fulfill({ contentType: 'application/json', body: '{"did":true,"said":"told"}' })
    })
    const page = await context.newPage()
    const noise: string[] = []
    page.on('pageerror', (one) => noise.push(one.message ?? ''))
    try {
      world(deskLines())
      await page.goto(`${origin}/?v=agents&j=parcel-api&t=parcel-api/refill-limiter`)
      const field = '.pane > .dock textarea'
      await page.waitForSelector(field)
      await page.waitForTimeout(400)
      const open = async () => {
        await page.click('.pane [aria-label="More about this agent"]')
        await page.waitForSelector('.agent-actions .action-row')
      }
      const item = () =>
        page.evaluate(`(() => {
          const one = [...document.querySelectorAll('.agent-actions .action-row')].find(
            (row) => row.querySelector('.action-label')?.textContent === 'Send now')
          return one === undefined ? null : { shown: one.checkVisibility(), title: one.title }
        })()`) as Promise<{ shown: boolean; title: string } | null>
      await open()
      note('hidden on an empty box', where, (await item()) === null, 'an empty box')
      await page.keyboard.press('Escape')
      await page.fill(field, 'Stop the full run: only run the gates in CI.')
      await page.waitForTimeout(100)
      await open()
      const now = await item()
      note('there once typed', where, now?.shown === true, 'something typed')
      note(
        'says what it does',
        where,
        now?.title.includes('a running command too') === true,
        now?.title ?? '',
      )
      await page.evaluate(`[...document.querySelectorAll('.agent-actions .action-row')].find(
        (row) => row.querySelector('.action-label')?.textContent === 'Send now')?.click()`)
      for (let at = 0; at < 100 && steered.length === 0; at += 1) await page.waitForTimeout(20)
      const last = steered.at(-1)
      note('sent with now', where, last?.now === true, JSON.stringify(last ?? null))
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    } catch (problem) {
      note('send now', where, false, problemSaid(problem))
    } finally {
      await context.close()
    }
  }
}

async function slashedAt(
  made: Engine,
  origin: string,
  state: object,
  size: (typeof SIZES)[number],
  box: 'tade' | 'agent',
  where: string,
): Promise<void> {
  const context = await contextOf(made, size, box === 'tade', state)
  if (size.touch)
    await context.addInitScript({
      content: `(() => {
        class View extends EventTarget { height = ${size.height}; scale = 1; offsetTop = 0 }
        const view = new View()
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: ${size.height}, writable: true })
        window.__view = view
      })()`,
    })
  // What an agent is sent is taken here: nothing behind this page has an agent.
  const steered: string[] = []
  await context.route('**/api/act/steer', async (route) => {
    steered.push((JSON.parse(route.request().postData() ?? '{}') as { said: string }).said)
    await route.fulfill({ contentType: 'application/json', body: '{"did":true,"said":"told"}' })
  })
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  world(deskLines())
  await page.goto(
    origin + (box === 'tade' ? OPEN : '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter'),
  )
  if (box === 'tade') await ready(page)
  const dock = box === 'tade' ? '.talk-dock' : '.pane > .dock'
  const field = `${dock} textarea`
  await page.waitForSelector(field)
  await page.waitForTimeout(400)
  const sent = () => (box === 'tade' ? asked.map((one) => one.said ?? '') : steered)
  const ok = (check: string, good: boolean, words: unknown) =>
    note(check, where, good, String(words))
  const until = async (body: string) => {
    for (let at = 0; at < 150; at += 1) {
      if (await page.evaluate(body)) return
      await page.waitForTimeout(20)
    }
    throw new Error(`it did not hold: ${body}`)
  }
  const press = async (x: number, y: number) =>
    size.touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)
  const type = async (words: string) => {
    await page.fill(field, '')
    await page.keyboard.type(words)
  }
  type Seen = {
    open: boolean
    top: number
    bottom: number
    left: number
    right: number
    room: number
    wide: number
    under: number
    reached: string
    send: boolean
    focused: boolean
    value: string
    names: string[]
    on: string
    onSeen: boolean
    scrolled: number
    over: number
    heard: string
  }
  const look = async () =>
    (await page.evaluate(`(() => {
      const list = document.querySelector('${dock} .trigger')
      const input = document.querySelector('${field}')
      const r = list?.getBoundingClientRect() ?? { top: 0, bottom: 0, left: 0, right: 0 }
      const inside = (one) => { const q = one.getBoundingClientRect(); return q.top >= r.top - 1 && q.bottom <= r.bottom + 1 }
      const hit = (one) => { const q = one.getBoundingClientRect(); return one.contains(document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2)) }
      const rows = [...(list?.querySelectorAll('.trigger-row') ?? [])]
      const on = rows.find((one) => one.getAttribute('aria-selected') === 'true')
      return {
        open: list !== null && list.checkVisibility(), top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        room: visualViewport.height, wide: document.documentElement.clientWidth,
        under: input.getBoundingClientRect().top,
        reached: rows.filter((one) => inside(one) && !hit(one)).map((one) => one.textContent.slice(0, 20)).join(),
        send: hit(document.querySelector('${dock} .send')) && hit(input),
        focused: document.activeElement === input, value: input.value,
        names: rows.map((one) => one.firstElementChild.textContent),
        on: on?.firstElementChild.textContent ?? '', onSeen: on !== undefined && inside(on),
        scrolled: list?.firstElementChild.scrollTop ?? 0, over: list === null ? 0 : list.firstElementChild.scrollHeight - list.firstElementChild.clientHeight,
        heard: document.querySelector('${dock} .trigger + [role=status]')?.textContent ?? '',
      }
    })()`)) as Seen
  /** The middle of a row by its name, once it is in view. */
  const rowAt = async (name: string) =>
    (await page.evaluate(`(() => {
      const one = [...document.querySelectorAll('${dock} .trigger-row')].find((each) => each.firstElementChild.textContent === ${JSON.stringify(name)})
      one.scrollIntoView({ block: 'nearest' })
      const r = one.getBoundingClientRect()
      return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
    })()`)) as { x: number; y: number }
  const opened = `document.querySelector('${dock} .trigger')?.checkVisibility() === true`
  try {
    await page.click(field)
    if (size.touch) {
      // iOS keeps the window's height and shrinks only what is on the glass (`room.js`).
      await page.evaluate(
        `(() => { __view.height = ${Math.round(size.height * 0.57)}; __view.dispatchEvent(new Event('resize')) })()`,
      )
      await until(`document.documentElement.classList.contains('keyboard-up')`)
    }
    if (box === 'agent') {
      await page.click('.pane [aria-label="More about this agent"]')
      await page.waitForSelector('.agent-actions .action-row')
      await page.evaluate(`[...document.querySelectorAll('.agent-actions .action-row')].find(
        (row) => row.querySelector('.action-label')?.textContent === 'Skills and commands')?.click()`)
      // A finger leaves no hover behind; do not leave the walk's mouse on More either.
      await page.mouse.move(0, 0)
    } else await page.keyboard.type('/')
    await until(opened)
    // The More tooltip's wait and hold are 900ms; it is not a layout regression.
    await page.waitForTimeout(1_000)
    let now = await look()
    if (shots !== null)
      await page.screenshot({ path: join(shots, `slash-${box}-${size.name}.png`) })
    ok(
      'opens on the screen',
      now.top >= 0 && now.left >= 0 && now.right <= now.wide && now.bottom <= now.under,
      `${Math.round(now.top)}–${Math.round(now.bottom)} over the box at ${Math.round(now.under)}, ${Math.round(now.left)}–${Math.round(now.right)} of ${now.wide}`,
    )
    ok(
      'clear of the keyboard',
      now.bottom <= now.room && now.send,
      `room to ${now.room}, box and Send reached ${now.send}`,
    )
    ok('tall enough', now.bottom - now.top >= 90, `${Math.round(now.bottom - now.top)}px`)
    ok('rows are what a press reaches', now.reached === '', now.reached || 'every row in view')
    ok('the box keeps the focus', now.focused, now.focused)
    ok(
      'skills, then commands',
      now.names[0] === '/add-route' &&
        now.names.length === SKILLS.length + (box === 'tade' ? 1 : 0),
      `${now.names.length} rows from ${now.names[0]}`,
    )
    ok(
      'a repository’s words are text',
      (await page.evaluate(
        `document.querySelector('${dock} .trigger').querySelector('img, .trigger-about b') === null`,
      )) === true,
      'no markup made',
    )
    await uncut(page, where)
    await spoken(page, where)
    // The list is there for a moment, and two rows of it come before the conversation's third line.
    await measured(page, size, where, 36)

    // A finger drags it, a wheel turns it, and it stays open under both.
    const middle = { x: (now.left + now.right) / 2, y: (now.top + now.bottom) / 2 }
    if (size.touch) {
      const hand = await context.newCDPSession(page)
      const touch = (kind: string, y: number) =>
        hand.send('Input.dispatchTouchEvent', {
          type: kind,
          touchPoints: kind === 'touchEnd' ? [] : [{ x: middle.x, y }],
        })
      await touch('touchStart', middle.y + 30)
      for (let n = 1; n <= 12; n += 1) {
        await touch('touchMove', middle.y + 30 - n * 6)
        await page.waitForTimeout(16)
      }
      await touch('touchEnd', 0)
    } else {
      await page.mouse.move(middle.x, middle.y)
      await page.mouse.wheel(0, 200)
    }
    await page.waitForTimeout(400)
    now = await look()
    ok(
      'scrolls and stays',
      now.open && now.over > 0 && now.scrolled > 20 && now.value === '/',
      `${now.scrolled} of ${now.over}px, open ${now.open}, "${now.value}"`,
    )

    // The arrows go round, and what they are on is in view.
    await page.keyboard.press('ArrowUp')
    now = await look()
    ok(
      'up goes to the last',
      now.on === now.names.at(-1) && now.onSeen,
      `${now.on}, in view ${now.onSeen}`,
    )
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    now = await look()
    ok('down to the second', now.on === '/deploy' && now.onSeen, `${now.on}, in view ${now.onSeen}`)
    await heardIn(context, page, where, now.on)
    await page.keyboard.press('Escape')
    now = await look()
    ok(
      'escape',
      !now.open && now.value === '/' && now.focused,
      `open ${now.open}, "${now.value}", focus ${now.focused}`,
    )

    // Narrowed, chosen with Enter, and nothing sent by it.
    await type('/rev')
    await until(opened)
    now = await look()
    ok('narrows', now.names.join() === '/review,/account:review', now.names)
    ok('is said as it narrows', now.heard === '2 in the list', now.heard)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    now = await look()
    ok(
      'enter chooses',
      now.value === '/review ' && !now.open && now.focused && sent().length === 0,
      `"${now.value}", focus ${now.focused}, ${sent().length} sent`,
    )
    ok('the choice is said', now.heard.includes('review'), now.heard)
    await page.keyboard.type('the last one')
    await page.waitForTimeout(100)
    ok('words after it', !(await look()).open, 'no list over them')
    await page.click(`${dock} .send`)
    await page.waitForTimeout(400)
    ok('sent as it stands', sent().join('|') === '/review the last one', sent().join('|'))

    // One that is off says why and stays out of the box; one pressed goes in, and is not sent.
    await type('/')
    await until(opened)
    const off = await rowAt('/old-release')
    await press(off.x, off.y)
    await page.waitForTimeout(200)
    now = await look()
    ok(
      'one that is off',
      now.value === '/' && now.focused && now.heard.includes('cannot be used'),
      `"${now.value}", ${now.heard}`,
    )
    const far = await rowAt('/step-12')
    await press(far.x, far.y)
    await page.waitForTimeout(200)
    now = await look()
    ok(
      size.touch ? 'a tap chooses' : 'a click chooses',
      now.value === '/step-12 ' && !now.open && now.focused && sent().length === 1,
      `"${now.value}", focus ${now.focused}, ${sent().length} sent`,
    )

    // An ordinary line is left alone, whatever slashes are in it, and a path is sent as it is.
    for (const words of ['fix src/limits.ts and/or /deploy, by 24/12', '/tmp/harbour/build.log']) {
      await type(words)
      await page.waitForTimeout(150)
      now = await look()
      ok('an ordinary line', !now.open && now.value === words, `open ${now.open}, "${now.value}"`)
      await page.click(`${dock} .send`)
      await page.waitForTimeout(400)
      ok('and is sent as typed', sent().at(-1) === words, sent().at(-1))
    }
    ok('quiet', noise.length === 0, noise.join('; ') || 'nothing thrown')
  } finally {
    await context.close()
  }
}

interface Spoken {
  nodeId: string
  backendDOMNodeId?: number
  ignored: boolean
  role?: { value: string }
  name?: { value: string }
  properties?: {
    name: string
    value: { value?: unknown; relatedNodes?: { backendDOMNodeId: number }[] }
  }[]
}

/**
 * What the browser's own accessibility tree hands a screen reader while the list is open. The
 * tree and not a screen reader: what one says of it is a person's to hear.
 */
async function heardIn(
  context: Awaited<ReturnType<typeof contextOf>>,
  page: Page,
  where: string,
  on: string,
): Promise<void> {
  const hand = await context.newCDPSession(page)
  const { nodes } = (await hand.send('Accessibility.getFullAXTree', {})) as { nodes: Spoken[] }
  const seen = nodes.filter((one) => !one.ignored)
  const prop = (one: Spoken | undefined, name: string) =>
    one?.properties?.find((each) => each.name === name)?.value
  const box = seen.find(
    (one) => one.role?.value === 'combobox' && prop(one, 'focused')?.value === true,
  )
  const list = seen.find((one) => one.role?.value === 'listbox')
  const rows = seen.filter((one) => one.role?.value === 'option')
  const chosen = rows.filter((one) => prop(one, 'selected')?.value === true)
  const points = (name: string) => prop(box, name)?.relatedNodes?.[0]?.backendDOMNodeId
  const ok = (check: string, good: boolean, words: unknown) =>
    note(check, where, good, String(words))
  ok(
    'tree: the box',
    (box?.name?.value ?? '') !== '' && prop(box, 'expanded')?.value === true,
    `combobox "${box?.name?.value}", focused, expanded ${prop(box, 'expanded')?.value}`,
  )
  ok(
    'tree: the list',
    list?.name?.value === 'Skills and commands' && rows.length >= SKILLS.length,
    `listbox "${list?.name?.value}", ${rows.length} options`,
  )
  ok(
    'tree: the box points at the list',
    list !== undefined && points('controls') === list.backendDOMNodeId,
    `controls ${points('controls')}`,
  )
  ok(
    'tree: and at the one chosen',
    chosen.length === 1 && points('activedescendant') === chosen[0]?.backendDOMNodeId,
    `${chosen.length} selected, active descendant ${points('activedescendant')}`,
  )
  const name = chosen[0]?.name?.value ?? ''
  ok('tree: its name', name.startsWith(`${on} `) && name.includes('parcel-api '), name.slice(0, 80))
  const off = rows.find((one) => one.name?.value.startsWith('/old-release'))
  ok(
    'tree: one that is off',
    prop(off, 'disabled')?.value === true && (off?.name?.value ?? '').includes('Cannot be used'),
    off?.name?.value,
  )
}

async function agentLayout(
  made: Engine,
  origin: string,
  state: object,
  laptop = false,
): Promise<void> {
  const size = (laptop ? SIZES[6] : SIZES[0]) as (typeof SIZES)[number]
  const context = await contextOf(made, size, true, state)
  if (!laptop)
    await context.addInitScript({
      content: `(() => {
        class View extends EventTarget { height = ${size.height}; scale = 1; offsetTop = 0 }
        const view = new View()
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: ${size.height}, writable: true })
        window.__view = view
      })()`,
    })
  const page = await context.newPage()
  const until = async (body: string) => {
    for (let at = 0; at < 250; at += 1) {
      if (await page.evaluate(body)) return
      await page.waitForTimeout(20)
    }
    throw new Error(`the agent condition did not hold: ${body}`)
  }
  const shown = (selector: string) =>
    page.evaluate(`(() => {
      const one = document.querySelector(${JSON.stringify(selector)})
      if (!one) return false
      const style = getComputedStyle(one)
      return style.display !== 'none' && style.visibility !== 'hidden' && one.getClientRects().length > 0
    })()`) as Promise<boolean>
  const where = laptop ? 'laptop agent' : 'phone agent'
  try {
    if (shots !== null) await mkdir(shots, { recursive: true })
    world(deskLines())
    await page.goto(`${origin}/?v=agents&j=parcel-api&t=parcel-api/refill-limiter`)
    await until(`document.body.classList.contains('on-agent')`)
    await page.waitForTimeout(300)
    if (laptop) {
      note(
        'laptop agent keeps Stop beside Send',
        where,
        await shown('.agent-dock-stop .talk-stop'),
        'in the composer, as Tade’s is',
      )
      note(
        'laptop agent has no header Stop',
        where,
        !(await shown('.mh .acts .head-primary.is-stop')),
        'the head keeps where to look',
      )
      note('laptop agent hides phone vitals', where, !(await shown('.agent-vitals')), 'unchanged')
      const inset = await page.evaluate(
        `getComputedStyle(document.querySelector('.pane .composer textarea')).paddingLeft`,
      )
      note('laptop agent composer padding is unchanged', where, inset === '12px', String(inset))
      if (shots !== null) await page.screenshot({ path: join(shots, 'laptop-agent.png') })
      return
    }

    note(
      'phone agent gives the bottom bar’s room to its own composer',
      where,
      (await page.evaluate(
        `!(document.querySelector('body > .tabs')?.checkVisibility() ?? false)`,
      )) as boolean,
      'no bar inside an agent: its own head says where',
    )
    note('phone agent keeps its own composer', where, await shown('.pane > .dock'), 'present')
    const stop = (await page.evaluate(`(() => {
      const head = document.querySelectorAll('.mh .acts .head-primary.is-stop').length
      const one = document.querySelector('.agent-dock-stop .head-primary')
      if (!one) return { head, missing: true }
      const send = document.querySelector('.pane .composer .send')
      const a = one.getBoundingClientRect()
      const b = send.getBoundingClientRect()
      return { head, missing: false, words: getComputedStyle(one.querySelector('.btn-words')).display,
        label: one.getAttribute('aria-label'), width: a.width, height: a.height,
        sendHeight: b.height, gap: b.left - a.right }
    })()`)) as {
      head: number
      missing: boolean
      words?: string
      label?: string
      width?: number
      height?: number
      sendHeight?: number
      gap?: number
    }
    note(
      'phone agent Stop moves beside Send as an icon',
      where,
      stop.head === 0 &&
        !stop.missing &&
        stop.words === 'none' &&
        stop.label === 'Stop' &&
        (stop.width ?? 0) <= 48 &&
        (stop.height ?? 0) <= 48 &&
        (stop.sendHeight ?? 0) <= 48 &&
        (stop.gap ?? 0) >= 4,
      JSON.stringify(stop),
    )
    const vitals = (await page.evaluate(`(() => {
      const one = document.querySelector('.agent-vitals')
      if (!one) return null
      const style = getComputedStyle(one)
      const title = document.querySelector('.agent-name h2').getBoundingClientRect()
      const line = one.getBoundingClientRect()
      return { text: one.textContent, whiteSpace: style.whiteSpace, overflow: style.overflowX,
        scrolls: one.scrollWidth >= one.clientWidth, below: title.bottom <= line.top + 1 }
    })()`)) as {
      text: string
      whiteSpace: string
      overflow: string
      scrolls: boolean
      below: boolean
    } | null
    note(
      'phone agent header shows model, thinking, tokens, time and cost',
      where,
      vitals !== null &&
        ['opus-5-5', 'high', '4.1M tok', '$0.62'].every((word) => vitals.text.includes(word)) &&
        /\d/.test(vitals.text),
      vitals?.text ?? 'missing',
    )
    note(
      'phone agent vitals stay on one line under the name',
      where,
      vitals !== null &&
        // One line that gives up whole pieces to fit (`agent-head.js`), or scrolls: never wraps.
        vitals.whiteSpace === 'nowrap' &&
        (vitals.overflow === 'auto' || vitals.overflow === 'hidden') &&
        vitals.below,
      JSON.stringify(vitals),
    )
    const aligned = (await page.evaluate(`(() => {
      const buttons = [...document.querySelectorAll('.agent-bar .back, .agent-bar .mtools > .btn')]
        .filter((one) => one.getClientRects().length > 0)
        .map((one) => {
          const r = one.getBoundingClientRect()
          return { middle: (r.top + r.bottom) / 2, left: r.left, right: r.right }
        })
      return { buttons, width: innerWidth }
    })()`)) as { buttons: { middle: number; left: number; right: number }[]; width: number }
    note(
      'phone agent header controls align and stay on screen',
      where,
      // Tade's mark is in the middle of both lines instead (`browser-desk-top.ts`).
      aligned.buttons.length >= 3 &&
        aligned.buttons.every(
          (one) =>
            Math.abs(one.middle - aligned.buttons[0]!.middle) <= 2 &&
            one.left >= 0 &&
            one.right <= aligned.width,
        ),
      JSON.stringify(aligned),
    )
    const padding = (await page.evaluate(`(() => {
      const input = getComputedStyle(document.querySelector('.pane .composer textarea'))
      const about = getComputedStyle(document.querySelector('.about-body'))
      const brief = document.querySelector('.say-you')
      return { input: input.paddingLeft, about: about.paddingLeft,
        brief: brief ? getComputedStyle(brief).paddingLeft : '12px' }
    })()`)) as { input: string; about: string; brief: string }
    note(
      'phone agent brief and composer padding are tight',
      where,
      padding.input === '0px' && padding.about === '12px' && padding.brief === '12px',
      JSON.stringify(padding),
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'phone-agent.png') })

    await page.fill('.pane .composer textarea', 'Keep this agent message visible. '.repeat(12))
    await page.evaluate(`(() => {
      window.__view.height = 481
      window.__view.offsetTop = 40
      window.__view.dispatchEvent(new Event('resize'))
    })()`)
    await until(`document.documentElement.classList.contains('keyboard-up')`)
    await page.waitForTimeout(150)
    const keyboard = (await page.evaluate(`(() => {
      const dock = document.querySelector('.pane > .dock').getBoundingClientRect()
      const input = document.querySelector('.pane .composer textarea').getBoundingClientRect()
      const stop = document.querySelector('.agent-dock-stop .head-primary').getBoundingClientRect()
      const send = document.querySelector('.pane .composer .send').getBoundingClientRect()
      return { bottom: dock.bottom, top: dock.top, expected: visualViewport.height,
        inputTop: input.top, inputBottom: input.bottom, inputHeight: input.height,
        stopHeight: stop.height, sendHeight: send.height }
    })()`)) as {
      bottom: number
      top: number
      expected: number
      inputTop: number
      inputBottom: number
      inputHeight: number
      stopHeight: number
      sendHeight: number
    }
    note(
      'phone agent composer stays above the keyboard',
      where,
      Math.abs(keyboard.bottom - keyboard.expected) <= 2 &&
        keyboard.inputHeight > 0 &&
        keyboard.inputTop >= keyboard.top &&
        keyboard.inputBottom <= keyboard.bottom + 1 &&
        keyboard.stopHeight <= 48 &&
        keyboard.sendHeight <= 48,
      JSON.stringify(keyboard),
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'phone-agent-keyboard.png') })
  } finally {
    await context.close()
  }
}

/** The same page at a laptop width: none of the phone rules may leak into it. */
async function laptopLayout(made: Engine, origin: string, state: object): Promise<void> {
  const size = SIZES[6] as (typeof SIZES)[number]
  const context = await contextOf(made, size, true, state)
  const page = await context.newPage()
  const shown = (selector: string) =>
    page.evaluate(`(() => {
      const one = document.querySelector(${JSON.stringify(selector)})
      if (!one) return false
      const style = getComputedStyle(one)
      return style.display !== 'none' && style.visibility !== 'hidden' && one.getClientRects().length > 0
    })()`) as Promise<boolean>
  try {
    world(deskLines(), { busy: true, since: NOW - 72_000, whose: mine })
    await page.goto(`${origin}/?v=you`)
    await page.waitForSelector('body.on-inbox')
    note('laptop Inbox keeps its composer', 'laptop', await shown('.talk-dock'), 'unchanged')
    note(
      'laptop keeps the rail, not the phone mark',
      'laptop',
      (await shown('.rail')) && !(await shown('.phone-brand')),
      'unchanged',
    )
    if (shots !== null) {
      await mkdir(shots, { recursive: true })
      await page.screenshot({ path: join(shots, 'laptop-inbox.png') })
    }
    await toTalk(page, origin, OPEN)
    await ready(page)
    const header = await shown('.tade > .mh')
    const notes = !(await shown('.tade > .mh a'))
    const words = await page.evaluate(
      `getComputedStyle(document.querySelector('.talk-stop .btn-words')).display`,
    )
    const label = await page.evaluate(
      `document.querySelector('.talk-stop').getAttribute('aria-label')`,
    )
    const inset = await page.evaluate(
      `getComputedStyle(document.querySelector('.talk-dock textarea')).paddingLeft`,
    )
    note('laptop Tade header is its name alone', 'laptop', header && notes, 'no Notes or Chats')
    note(
      'laptop Stop keeps its words and accessible name',
      'laptop',
      words !== 'none' && label === 'Stop what Tade is doing',
      `${String(words)} · ${String(label)}`,
    )
    note('laptop composer padding is unchanged', 'laptop', inset === '12px', String(inset))
    note(
      'laptop does not mount the phone drawer',
      'laptop',
      (await page.evaluate(`document.querySelector('.phone-drawer')?.hidden ?? true`)) as boolean,
      'the wide machine sheet is the one in use',
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'laptop-tade.png') })
  } finally {
    await context.close()
  }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-talk-'))
  const { server, origin, tickets } = await serve(home)
  homeIs = home
  try {
    const state = await paired(made, origin, tickets)
    if (process.argv.includes('--short')) {
      await shortLayout(made, origin, state)
      return
    }
    if (process.argv.includes('--agent')) {
      await agentLayout(made, origin, state)
      return
    }
    if (process.argv.includes('--agent-laptop')) {
      await agentLayout(made, origin, state, true)
      return
    }
    if (process.argv.includes('--laptop')) {
      await laptopLayout(made, origin, state)
      return
    }
    if (process.argv.includes('--phone')) {
      await phoneLayout(made, origin, state)
      return
    }
    if (process.argv.includes('--slash')) {
      await slashed(made, origin, state)
      return
    }
    if (process.argv.includes('--turned')) {
      await turned(made, origin, state)
      await shortApp(made, origin, state)
      return
    }
    if (process.argv.includes('--thumbs')) {
      await thumbs(made, origin, state)
      return
    }
    if (process.argv.includes('--send-now')) {
      await sentNow(made, origin, state)
      return
    }
    for (const size of SIZES) {
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    }
    if (process.argv.includes('--look')) return
    await written(made, origin, state)
    await readBack(made, origin, state)
    await found(made, origin, state)
    await swiped(made, origin, state)
    await sent(made, origin, state)
    for (const at of [0, 3, 6]) await closed(made, origin, state, at)
    await pictured(made, origin, state)
    await thumbs(made, origin, state)
    await keyboard(made, origin, state)
    await slashed(made, origin, state)
    await sentNow(made, origin, state)
    await turned(made, origin, state)
    await shortApp(made, origin, state)
    await wide(made, origin, state)
    await timed(made, origin, state)
    // The last: it signs the device out.
    await signedOut(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

let homeIs = ''
const KEPT = `(localStorage.getItem('tade.next.unsent') ?? 'nothing')`
const BOX = `document.querySelector('.talk-dock textarea').value`
const CAME = `document.querySelector('.talk-dock .came').textContent`
const WAITS = `[...document.querySelectorAll('.is-waiting .waits > .came')].map((one) => one.textContent).join(' | ')`
/** Whether closing the page now would ask first. */
const WARNS = `(() => { const one = new Event('beforeunload', { cancelable: true }); dispatchEvent(one); return one.defaultPrevented })()`

/** The page closed and opened again: what was typed, what waits, and what Tade answered itself. */
async function closed(made: Engine, origin: string, state: object, at: number): Promise<void> {
  world(deskLines())
  const { context, page, noise } = await open(made, origin, state, at)
  const size = SIZES[at] as (typeof SIZES)[number]
  const where = `closed ${size.name}`
  const says = async (check: string, body: string, ok: (said: string) => boolean) => {
    const said = String(await page.evaluate(body))
    note(check, where, ok(said), said.slice(0, 160))
  }
  const again = async () => {
    await toTalk(page, origin, OPEN)
    await ready(page)
    await page.waitForTimeout(600)
  }
  const shaped = async (name: string) => {
    await measured(page, size, `${where} ${name}`)
    await uncut(page, `${where} ${name}`)
    if (shots !== null) await page.screenshot({ path: join(shots, `${name}-${size.name}.png`) })
  }
  await page.fill('.talk-dock textarea', 'half a thought')
  await says('no warning for words', WARNS, (said) => said === 'false')
  await page.setInputFiles('.talk-dock input[type=file]', [
    { name: 'a-name-of-mine.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
  ])
  await page.waitForSelector('.talk-dock .chip')
  await page.waitForTimeout(300)
  await says('a warning for a file', WARNS, (said) => said === 'true')
  await says(
    'no file is kept',
    KEPT,
    (said) => said.includes('half a thought') && !said.includes('a-name-of-mine'),
  )
  await again()
  await says('the draft is back', BOX, (said) => said === 'half a thought')
  await says('its file is asked for', CAME, (said) => said.includes('was not kept'))
  await shaped('closed-draft')
  // Cleared, it is gone; then one with no answer: it may have been sent.
  await page.fill('.talk-dock textarea', '')
  await says('cleared', KEPT, (said) => said === 'nothing')
  let cut = true
  await context.route('**/api/ask/ask', async (route) => {
    if (cut) await route.fulfill({ status: 502, body: 'no' })
    else await (route as unknown as { continue(): Promise<void> }).continue()
  })
  await page.fill('.talk-dock textarea', 'was this sent?')
  await page.click('.talk-dock .send')
  await page.waitForTimeout(400)
  await again()
  await page.waitForTimeout(3_000)
  await says(
    'may have been sent',
    WAITS,
    (said) => said.startsWith('It may have been sent') && !said.includes('tried'),
  )
  note('not by itself', where, asked.length === 0, `${asked.length} asked`)
  await shaped('closed-maybe')
  cut = false
  await page.click('.is-waiting .waits .btn:not([hidden])')
  await page.waitForTimeout(700)
  note('on a press', where, asked.length === 1, `${asked.length} asked`)
  await says('and is gone', KEPT, (said) => said === 'nothing')
  // What Tade answers itself is said, is not sent, and is kept until it is deleted.
  instead =
    'Settings is a panel of the window: open Full view in the header, then ctrl+, on its key row.'
  await page.fill('.talk-dock textarea', '/settings')
  await page.click('.talk-dock .send')
  await page.waitForTimeout(400)
  await says(
    'Tade’s answer',
    WAITS,
    (said) => said.startsWith('Not sent.') && said.includes('Settings is a panel'),
  )
  await shaped('closed-answered')
  await again()
  await says('is still there', WAITS, (said) => said.includes('Settings is a panel'))
  // One press, as in the window: nothing is asked (`talk-row.js`).
  await page.click('.is-waiting .waits .btn:last-child')
  await page.waitForTimeout(200)
  await says('deleted', `${WAITS} + ${KEPT}`, (said) => said === 'nothing')
  const real = noise.filter((one) => !one.includes('Failed to load'))
  note('quiet', where, real.length === 0, real.join('; ') || 'nothing thrown')
  await context.close()
}

/** A device signed out at the machine keeps nothing, with its page open and with it closed. */
async function signedOut(made: Engine, origin: string, state: object): Promise<void> {
  world(deskLines())
  const first = await open(made, origin, state)
  await first.page.fill('.talk-dock textarea', 'closed with this')
  const context = first.context
  const kept = async () => {
    const page = await context.newPage()
    await page.goto(`${origin}/pair`)
    await page.waitForTimeout(800)
    return String(await page.evaluate(KEPT))
  }
  await appendFile(
    devicesPath(homeIs),
    `${JSON.stringify({ kind: 'revoked', device: mine, at: new Date().toISOString(), why: 'revoked at the machine' })}\n`,
  )
  await first.page.keyboard.press('Enter')
  await first.page.waitForURL((url) => url.pathname === '/pair', { timeout: 10_000 })
  note('signed out', 'open', (await kept()) === 'nothing', await kept())
  const page = await context.newPage()
  await page.goto(`${origin}/pair`)
  await page.evaluate(
    `localStorage.setItem('tade.next.unsent', JSON.stringify({ v: 1, device: 'x', talks: {} }))`,
  )
  await toTalk(page, origin, OPEN)
  await page.waitForTimeout(800)
  note('signed out', 'the Desk opened after', (await kept()) === 'nothing', await kept())
  await page.evaluate(`localStorage.setItem('tade.next.unsent', 'left')`)
  note('signed out', 'pairing opened after', (await kept()) === 'nothing', await kept())
  await context.close()
}

/**
 * One tablet both ways up, on Tade's page: the conversation takes the page and
 * the screens stand down the right on a tablet, and in a floating bar along the
 * bottom on a phone and a Duo closed, whatever strip the Duo has down its right.
 * A tablet keeps the status strip along the bottom, a phone does not; a
 * home-screen app reaches the very foot.
 */
type Rect = { top: number; bottom: number; left: number; right: number }

async function turned(made: Engine, origin: string, state: object): Promise<void> {
  const ways = [
    { name: 'tablet-up', width: 820, height: 1180, insets: [24, 0, 20, 0], foot: true },
    { name: 'tablet-side', width: 1180, height: 820, insets: [0, 0, 20, 0], foot: true },
    { name: 'phone-standalone', width: 390, height: 844, insets: [59, 0, 34, 0], foot: false },
    { name: 'duo-strip', width: 466, height: 678, insets: [59, 80, 34, 0], foot: false },
  ] as const
  for (const way of ways) {
    const size = { ...way, touch: true } as unknown as (typeof SIZES)[number]
    const context = await contextOf(made, size, true, state)
    const page = await context.newPage()
    try {
      await toTalk(page, origin, OPEN)
      await ready(page)
      await page.waitForTimeout(300)
      const seen = (await page.evaluate(`(() => {
        const box = (q) => { const one = document.querySelector(q); return one?.checkVisibility() ? one.getBoundingClientRect() : null }
        const rail = box('body > .tabs')
        const nav = document.querySelector('body > .tabs')
        const links = [...document.querySelectorAll('body > .tabs a.tab')]
        const linkBox = (one) => one?.checkVisibility() ? one.getBoundingClientRect() : null
        const code = [...document.querySelectorAll('.tade .ui-md code')].map((one) => one.textContent)
        return { side: box('.side') !== null, tade: box('.tade'), rail,
          direction: nav ? getComputedStyle(nav).flexDirection : '',
          words: links.map((one) => one.children[1]?.textContent ?? ''), first: linkBox(links[0]), last: linkBox(links.at(-1)),
          foot: box('.footbar'), footWords: document.querySelector('.footbar')?.textContent ?? '',
          footPages: [...document.querySelectorAll('.footbar .fb-set')].filter((one) => one.checkVisibility()).map((one) => one.getAttribute('aria-label')).join(),
          body: document.body.getBoundingClientRect().bottom,
          aside: document.documentElement.classList.contains('has-aside'),
          top: box('.top-tabs .ptabs') !== null, tades: box('.top-team .ptab.on') !== null, pill: box('.machine-pill') !== null,
          brand: box('.phone-brand') !== null,
          links: document.querySelectorAll('.tade > .mh a').length,
          title: box('.tade .mh h2')?.width ?? 0,
          tab: parseFloat(getComputedStyle(document.querySelector('.top-team .ptab.on .ptab-name') ?? document.body).fontSize),
          code }
      })()`)) as {
        side: boolean
        tade: Rect | null
        rail: Rect | null
        direction: string
        words: string[]
        first: Rect | null
        last: Rect | null
        foot: Rect | null
        footWords: string
        footPages: string
        body: number
        aside: boolean
        top: boolean
        tades: boolean
        pill: boolean
        brand: boolean
        links: number
        title: number
        tab: number
      }
      note(
        `${way.name} whole page`,
        way.name,
        !seen.side && seen.tade !== null,
        `sidebar ${seen.side}`,
      )
      // A Duo's menu is down its right side; a phone's is along the bottom.
      const narrow = way.name === 'phone-standalone'
      const right = way.width - way.insets[1]
      note(
        `${way.name} ${narrow ? 'bottom bar' : 'screen rail'}`,
        way.name,
        seen.rail !== null &&
          seen.words.join('|') === 'Inbox|Threads|Agents|Tade' &&
          (narrow
            ? seen.direction === 'row' &&
              seen.rail.left > 0 &&
              seen.rail.right < way.width &&
              seen.rail.bottom <= way.height - way.insets[2] + 1
            : seen.direction === 'column' &&
              seen.rail.right >= right - 1 &&
              seen.rail.left > way.width / 2 &&
              seen.rail.bottom >= way.height - 1),
        `${seen.words.join(', ')} at ${seen.rail?.left}–${seen.rail?.right}, ending ${seen.rail?.bottom}, ${seen.direction}`,
      )
      note(
        `${way.name} top lane`,
        way.name,
        // Tade is every project's: its orchestrators' tabs stand where the projects' do (`team.css`).
        seen.brand && seen.tades && !seen.top && !seen.pill,
        `drawer ${seen.brand}, orchestrator tabs ${seen.tades}, project tabs ${seen.top}, pill ${seen.pill}`,
      )
      note(
        `${way.name} status strip`,
        way.name,
        (seen.foot !== null) === way.foot &&
          (way.foot ? (seen.foot?.bottom ?? 0) >= way.height - 1 : true) &&
          // The two pages whose one home on a wide screen is the foot, as icons (`frame.js`).
          seen.footPages === (way.foot ? 'Extensions,Settings' : '') &&
          !/\b(Extensions|Settings|Usage)\b/.test(seen.footWords),
        `foot ${seen.foot?.bottom ?? 'none'}, pages in it: ${seen.footPages || 'none'}`,
      )
      note(
        `${way.name} page at the foot`,
        way.name,
        seen.body >= way.height - 1,
        `page at ${seen.body} of ${way.height}`,
      )
      note(
        `${way.name} title`,
        way.name,
        // The name is the tab's; the heading is there for a screen reader alone (`talk.css`).
        seen.links === 0 && seen.title <= 1 && seen.tab <= 15,
        `${seen.links} links, heading ${seen.title}px wide, tab's words ${seen.tab}px`,
      )
      if (shots !== null) await page.screenshot({ path: join(shots, `${way.name}.png`) })
    } finally {
      await context.close()
    }
  }
}

/**
 * An iPhone's home-screen app as iOS lays it out: the page starts at the very top
 * of the glass and is a status bar short of its foot (`room.js`). The bar of
 * screens stands on the home indicator all the same, what covers the page reaches
 * the glass's foot, and Safari's own tab at that size is left as it is.
 */
async function shortApp(made: Engine, origin: string, state: object): Promise<void> {
  for (const [width, glass, bar] of [
    [390, 844, 47],
    [402, 874, 62],
    [440, 956, 62],
  ] as const) {
    for (const app of [true, false]) {
      const laid = glass - bar
      const size = { ...SIZES[0], width, height: laid, insets: [app ? bar : 0, 0, 34, 0] }
      const context = await contextOf(
        made,
        size as unknown as (typeof SIZES)[number],
        true,
        state,
        {
          screen: { width, height: glass },
        },
      )
      await context.addInitScript({
        content: `Object.defineProperty(navigator, 'standalone', { value: ${app} })`,
      })
      const page = await context.newPage()
      const where = `${app ? 'home-screen app' : 'Safari tab'} @ ${width}x${glass}`
      const foot = app ? glass : laid
      try {
        await toTalk(page, origin, OPEN)
        await ready(page)
        await page.waitForTimeout(300)
        const at = (await page.evaluate(`(() => {
          const foot = (q) => document.querySelector(q).getBoundingClientRect().bottom
          return { body: foot('body'), tabs: foot('body > .tabs'), dock: foot('.talk-dock'),
            nav: document.querySelector('body > .tabs').getBoundingClientRect().top }
        })()`)) as { body: number; tabs: number; dock: number; nav: number }
        note('page at the foot', where, Math.abs(at.body - foot) <= 1, `${at.body} of ${foot}`)
        note(
          'bar on the home indicator',
          where,
          Math.abs(at.tabs - (foot - 34)) <= 1,
          `ends at ${at.tabs}, the indicator's band at ${foot - 34}`,
        )
        note(
          'conversation down to the bar',
          where,
          at.dock <= at.nav && at.nav - at.dock <= 12,
          `the box ends at ${at.dock}, the bar starts at ${at.nav}`,
        )
        await page.click('.phone-brand')
        await page.waitForSelector('.phone-drawer[open]')
        const drawer = Number(
          await page.evaluate(
            `document.querySelector('.phone-drawer').getBoundingClientRect().bottom`,
          ),
        )
        note('drawer to the foot', where, Math.abs(drawer - foot) <= 1, `${drawer} of ${foot}`)
      } catch (problem) {
        note('home-screen app', where, false, problemSaid(problem))
      } finally {
        await context.close()
      }
    }
  }
}

const OPEN = '/?v=tade'
const ready = (page: Page) =>
  page.waitForSelector('.tade .ti', { state: 'attached', timeout: 8_000 })
const open = async (made: Engine, origin: string, state: object, at = 6) => {
  const context = await contextOf(made, SIZES[at] as (typeof SIZES)[number], true, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  await toTalk(page, origin, OPEN)
  await ready(page)
  await page.waitForTimeout(300)
  return { context, page, noise }
}

async function looked(
  made: Engine,
  origin: string,
  state: object,
  size: (typeof SIZES)[number],
  dark: boolean,
): Promise<void> {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  // `--look NAME` draws that one alone.
  const only = process.argv.includes('--look') ? process.argv.at(-1) : null
  for (const look of LOOKS.filter((one) => only === null || one.name === only)) {
    const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
    try {
      world(look.lines(), {
        ...('busy' in look ? { busy: true, since: NOW - 72_000, whose: mine } : {}),
        ...('mine' in look ? { mine: false } : {}),
      })
      await toTalk(page, origin, OPEN)
      await ready(page)
      await page.waitForTimeout(400)
      if ('type' in look) {
        await page.fill('.talk-dock textarea', look.type)
        await page.setInputFiles('.talk-dock input[type=file]', [
          { name: 'nightly.png', mimeType: 'image/png', buffer: PICTURE },
          { name: 'timings.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
        ])
        await page.waitForTimeout(300)
      }
      if ('top' in look) {
        await page.mouse.move(size.width - 60, size.height / 2)
        await page.mouse.wheel(0, -20_000)
        await page.waitForTimeout(250)
      } else {
        const off = Number(
          await page.evaluate(
            `(() => { const one = document.querySelector('.talk-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
          ),
        )
        note('opens at the newest', where, off < 3, `${off} px from the foot`)
      }
      if (shots !== null) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      await uncut(page, where)
      await spoken(page, where)
      if (dark) await measured(page, size, where)
      if (look.name === 'talk-long') await foldsWhole(page, where)
      if (look.name === 'talk-threads') {
        await page.click('.asked-in:not([hidden])')
        await page.waitForTimeout(200)
        note('opens its thread', where, page.url().includes('&at=topic:c0t24'), page.url())
      }
      // Only what is near the screen is on the page, so the rest is scrolled to and asked too.
      if (look.name === 'talk' || look.name === 'talk-long') await uncutUp(page, where)
    } catch (problem) {
      note('drawn', where, false, problemSaid(problem))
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

/**
 * A long command is cut on its line as the window cuts it (`toolDetail`), and is
 * whole once its call is opened.
 */
async function foldsWhole(page: Page, where: string): Promise<void> {
  const line = async () =>
    String(
      await page.evaluate(`document.querySelector('.tade .tl-call .ui-call-words').textContent`),
    )
  const shut = await line()
  await page.click('.tade .tl-call .ui-call-press')
  await page.waitForTimeout(150)
  const whole = String(
    await page.evaluate(
      `document.querySelector('.tade .tl-call .ui-call-body:not([hidden]) pre')?.textContent ?? ''`,
    ),
  )
  note('a long command is cut', where, shut.endsWith('…"') && shut.length < 60, shut)
  note('and opens whole', where, whole.split('--only-this-one').length > 40, whole.slice(0, 60))
  await page.click('.tade .tl-call .ui-call-press')
  await page.waitForTimeout(150)
}

/** The `cut` check on every screenful of the conversation, up to its first line. */
async function uncutUp(page: Page, where: string): Promise<void> {
  for (let up = 1; up <= 60; up += 1) {
    const moved = await page.evaluate(
      `(() => { const one = document.querySelector('.talk-scroll'); const was = one.scrollTop; one.scrollTop -= one.clientHeight * 0.8; return was - one.scrollTop })()`,
    )
    if (Number(moved) < 1) return
    await page.waitForTimeout(60)
    await uncut(page, `${where}, ${up} up`)
  }
  note('cut', where, false, 'sixty screenfuls up was not the top of it')
}

/** An answer being written: drawn as it comes, at the foot, the same once over. */
async function written(made: Engine, origin: string, state: object): Promise<void> {
  world(manyLines(60), { busy: true, since: NOW - 4_000, whose: mine })
  const { context, page, noise } = await open(made, origin, state)
  const words = 'The **retry loop** gives up after three tries, and says so in the log. '
  const line = said('reply', -0.01, '', { streaming: true })
  put(line)
  // The newest answer: nothing is drawn under it while it is being written, as in the window.
  const reads = `[...document.querySelectorAll('.tade .ti-answer')].at(-1).textContent.length`
  let seen = 0
  let worst = 0
  const from = Date.now()
  let first = 0
  for (let n = 1; n <= 24; n += 1) {
    line.text = words.repeat(n)
    between()
    if (n % 10 === 0) beat()
    await page.waitForTimeout(80)
    const now = Number(await page.evaluate(reads))
    if (now > seen) seen = now
    if (first === 0 && now > 0) first = Date.now() - from
    const off = Number(
      await page.evaluate(
        `(() => { const one = document.querySelector('.talk-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
      ),
    )
    worst = Math.max(worst, off)
  }
  note(
    'live words',
    'desk',
    seen > words.length * 18,
    `${seen} characters drawn, the first after ${first} ms`,
  )
  note('stays at the foot', 'desk', worst < 3, `${worst} px off it at worst`)
  line.streaming = false
  talk = { ...talk, busy: false }
  beat()
  await page.waitForTimeout(300)
  const last = await page.evaluate(
    `[...document.querySelectorAll('.tade .ti-answer')].filter((one) => one.textContent.includes('retry loop')).length`,
  )
  note('drawn once', 'desk', last === 1, `${String(last)} copies of the answer`)
  const strong = await page.evaluate(
    `[...document.querySelectorAll('.tade .ti-answer')].at(-1).querySelectorAll('strong').length`,
  )
  note('as markdown', 'desk', Number(strong) === 24, `${String(strong)} bold words`)
  note('quiet', 'written', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** Reading back to the beginning: every line, in order, nothing moving under the reader. */
async function readBack(made: Engine, origin: string, state: object): Promise<void> {
  world(manyLines(900))
  const { context, page, noise } = await open(made, origin, state)
  await page.mouse.move(900, 450)
  // The whole of it is read, page after page, going up.
  let at = 0
  for (let n = 0; n < 120; n += 1) {
    await page.mouse.wheel(0, -2_400)
    await page.waitForTimeout(60)
    at = Number(await page.evaluate(`document.querySelector('.talk-scroll').scrollTop`))
    // The start of it, as the window's strip has it: nothing more said before.
    const top = await page.evaluate(`document.querySelector('.ti-top') !== null`)
    if (top === false && at < 1) break
  }
  const first = await page.evaluate(`document.querySelector('.ti-you')?.textContent ?? ''`)
  note(
    'reads back to the first',
    'desk',
    String(first).includes('Question 0:'),
    String(first).slice(0, 60),
  )
  const size = await page.evaluate(`document.querySelectorAll('.tade .ti').length`)
  note('few on the page', 'desk', Number(size) < 80, `${String(size)} of 900 lines are on the page`)
  // Nothing moves under the reader while more is said.
  await page.mouse.wheel(0, 3_000)
  await page.waitForTimeout(300)
  const place = `(() => { const box = document.querySelector('.talk-scroll').getBoundingClientRect(); const one = [...document.querySelectorAll('.tade .ti')].find((x) => x.getBoundingClientRect().bottom > box.top + 5); if (one === undefined) return 'none'; return one.dataset.k ?? one.textContent.slice(0, 40) + '@' + Math.round(one.getBoundingClientRect().top) })()`
  // Once the wheel has come to rest and what it read in is drawn: what is
  // measured is what new lines do, not the scroll still settling.
  let before = await page.evaluate(place)
  for (let n = 0; n < 30; n += 1) {
    await page.waitForTimeout(100)
    const now = await page.evaluate(place)
    if (now === before) break
    before = now
  }
  for (let n = 0; n < 6; n += 1) {
    put(...manyLines(4).map((one) => ({ ...one, id: `2027-01-0${n + 1}T${one.id.slice(11)}` })))
    beat()
    await page.waitForTimeout(80)
  }
  const after = await page.evaluate(place)
  note(
    'nothing moves',
    'desk',
    before !== 'none' && after !== 'none' && before === after,
    `${String(before)} then ${String(after)}`,
  )
  const press = await page.evaluate(`document.querySelector('.tade .latest').hidden`)
  note('a press down', 'desk', press === false, 'shown while reading further up')
  await page.click('.tade .latest')
  await page.waitForTimeout(300)
  const off = Number(
    await page.evaluate(
      `(() => { const one = document.querySelector('.talk-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
    ),
  )
  note('and it goes there', 'desk', off < 3, `${off} px from the foot`)
  note('quiet', 'read back', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** A slow swipe up by thumb while words arrive is never pulled back down. */
/** Something said long ago: looked for, opened where it was said, and read on from both ways. */
async function found(made: Engine, origin: string, state: object): Promise<void> {
  const DEVICES = new Map([['4b1d0f6a7c2e9358', 'Kitchen iPad']])
  for (const at of [0, 6]) {
    const size = SIZES[at] as (typeof SIZES)[number]
    const all = manyLines(1_400)
    const needle = all[300] as ChatIn
    record = all
      .slice(0, 1_300)
      .map((line) =>
        line === needle ? { ...line, text: 'Move the lighthouse invoices to Thursday.' } : line,
      )
    const newest = all.slice(1_300)
    newest.push(
      said('asked', 0.5, 'And what is left for today?', { from: 'device 4b1d0f6a7c2e9358' }),
    )
    world(newest, { earlier: true, model: 'claude-opus-5-5', devices: DEVICES })
    Object.assign(read, { find: 0, pages: [], bad: false, slow: 60 })
    const { context, page, noise } = await open(made, origin, state, at)
    const where = `find ${size.name}`
    const shot = async (name: string) => {
      if (shots === null) return
      await page.screenshot({ path: join(shots, `${name}-${size.name}.png`) })
    }
    const text = (selector: string) =>
      page.evaluate(`document.querySelector('${selector}')?.textContent ?? ''`).then(String)
    // As the window's strip: no model over the conversation, and a device's words
    // with the window's line under them.
    note(
      'no model',
      where,
      (await text('.tade .mh')).includes('opus') === false,
      await text('.tade .mh'),
    )
    const by = await page.evaluate(
      `[...document.querySelectorAll('.tade .ti-you .by-line')].at(-1)?.textContent`,
    )
    note('device', where, by === 'from Kitchen iPad, not from you', String(by))
    await shot('found-0-heading')
    await measured(page, size, `${where} heading`)
    const find = async (words: string) => {
      await page.keyboard.press('Control+k')
      await page.waitForSelector('dialog.find[open]', { timeout: 4_000 })
      await page.fill('dialog.find .find-in', words)
    }
    await find('lighthouse invoices')
    // Find looks through names first; what was said is the row that asks for it.
    await page.click('.hit.is-turn')
    await page.waitForTimeout(450)
    await shot('found-1-looking')
    await page.waitForSelector('.hit:not(.is-turn)', { timeout: 6_000 })
    for (let n = 0; n < 40; n += 1) {
      if ((await text('.looked')) === 'That is the whole conversation.') break
      await page.waitForTimeout(100)
    }
    note('looked', where, (await text('.looked')).startsWith('That is'), await text('.looked'))
    await shot('found-2-results')
    await measured(page, size, `${where} results`)
    await uncut(page, `${where} results`)
    const asks = read.find
    await page.click('.hit:not(.is-turn)')
    await page.waitForTimeout(900)
    const seen = `(() => { const box = document.querySelector('.talk-scroll').getBoundingClientRect(); const one = [...document.querySelectorAll('.tade .ti')].find((x) => x.textContent.includes('lighthouse invoices')); if (!one) return 'not there'; const at = one.getBoundingClientRect(); return at.top >= box.top && at.bottom <= box.bottom ? 'seen' : 'at ' + Math.round(at.top) })()`
    const on = await page.evaluate(seen)
    note('opens there', where, on === 'seen', String(on))
    note('stops asking', where, read.find === asks, `${read.find - asks} asked after it opened`)
    await shot('found-3-opened')
    await measured(page, size, `${where} opened`)
    // Down, through the gap, page after page.
    // Over the conversation, never the usage beside it, which scrolls on its own.
    const middle = Number(
      await page.evaluate(
        `(() => { const box = document.querySelector('.talk-scroll').getBoundingClientRect(); return box.left + box.width / 2 })()`,
      ),
    )
    await page.mouse.move(middle, size.height / 2)
    const was = read.pages.length
    for (let n = 0; n < 14; n += 1) {
      await page.mouse.wheel(0, 900)
      await page.waitForTimeout(90)
    }
    const order = `(() => { const said = [...document.querySelectorAll('.tade .ti')].flatMap((one) => [...one.textContent.matchAll(/(?:Question|Answer) (\\d+)/g)].map((m) => Number(m[1]))); return said.every((n, i) => i === 0 || n >= said[i - 1]) ? 'in order ' + said[0] : 'out of order ' + said.join() })()`
    const down = String(await page.evaluate(order))
    note(
      'reads on',
      where,
      down.startsWith('in') && read.pages.length > was,
      `${down}, ${read.pages.length - was} more pages`,
    )
    note('not all of it', where, read.pages.length < 20, `${read.pages.length} pages were read`)
    for (let n = 0; n < 30; n += 1) {
      await page.mouse.wheel(0, -900)
      await page.waitForTimeout(60)
    }
    const up = String(await page.evaluate(order))
    note('reads back from there', where, up.startsWith('in'), up)
    await page.click('.tade .latest')
    await page.waitForTimeout(300)
    const last = await text('.tade .ti-you:last-child, .tade .ti:last-child')
    note('and to the newest', where, last.includes('left for today'), last.slice(0, 60))
    // Closed is nobody asking any more.
    Object.assign(read, { find: 0, slow: 200 })
    await find('nothing is called this')
    await page.click('.hit.is-turn')
    await page.waitForTimeout(900)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const closed = read.find
    await page.waitForTimeout(700)
    note(
      'stops when closed',
      where,
      read.find === closed && closed > 0,
      `${closed} asked, then ${read.find - closed}`,
    )
    // A record that could not be read is said, and can be tried again.
    Object.assign(read, { bad: true, slow: 0 })
    await find('lighthouse')
    await page.click('.hit.is-turn')
    await page.waitForTimeout(800)
    note(
      'says it could not',
      where,
      (await text('.looked')).includes('could not be read'),
      await text('.looked'),
    )
    await shot('found-4-unread')
    await measured(page, size, `${where} unread`)
    read.bad = false
    await page.click('.over .more')
    await page.waitForSelector('.hit:not(.is-turn)', { timeout: 6_000 })
    const again = await text('.hit:not(.is-turn)')
    note('and tries again', where, again.includes('lighthouse'), again)
    note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

async function swiped(made: Engine, origin: string, state: object): Promise<void> {
  world(manyLines(80), { busy: true, since: NOW - 4_000, whose: mine })
  const { context, page } = await open(made, origin, state, 0)
  const line = said('reply', -0.01, '', { streaming: true })
  put(line)
  const hand = await context.newCDPSession(page)
  const touch = (type: string, y: number) =>
    hand.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: 190, y }],
    })
  const top = async () =>
    Number(await page.evaluate(`document.querySelector('.talk-scroll').scrollTop`))
  await touch('touchStart', 300)
  let back = 0
  let last = await top()
  for (let n = 1; n <= 60; n += 1) {
    await touch('touchMove', 300 + n * 4)
    if (n % 3 === 0) {
      line.text = 'words that keep arriving while somebody reads. '.repeat(n)
      between()
    }
    await page.waitForTimeout(16)
    const now = await top()
    if (n > 8) back = Math.max(back, now - last)
    last = now
  }
  await touch('touchEnd', 0)
  await page.waitForTimeout(400)
  const end = await top()
  note(
    'a slow swipe up',
    'phone',
    back <= 1 && end <= last + 1,
    `moved back ${back} px at worst, ${end - last} after`,
  )
  await context.close()
}

/** Sending: at once, with no signal, refused, and a draft that stays. */
async function sent(made: Engine, origin: string, state: object): Promise<void> {
  world(deskLines())
  const { context, page, noise } = await open(made, origin, state)
  const count = (words: string) =>
    page.evaluate(
      `[...document.querySelectorAll('.tade .say-you')].filter((one) => one.textContent.includes(${JSON.stringify(words)})).length`,
    )
  await page.keyboard.press('r')
  await page.keyboard.type('first one')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('second line')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  note(
    'enter sends',
    'desk',
    asked.length === 1 && asked[0]?.said === 'first one\nsecond line',
    JSON.stringify(asked[0]),
  )
  note(
    'drawn once',
    'desk',
    (await count('first one')) === 1,
    `${String(await count('first one'))} times`,
  )
  // With no signal: drawn, kept, and sent once when there is.
  await context.setOffline(true)
  await page.keyboard.type('sent in a tunnel')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const waits = await page.evaluate(
    `document.querySelector('.is-waiting .came')?.textContent ?? ''`,
  )
  note('no signal', 'desk', String(waits).includes('No connection'), String(waits))
  if (shots !== null) await page.screenshot({ path: join(shots, 'talk-no-signal-desk-dark.png') })
  await page.keyboard.type('half a thought')
  await context.setOffline(false)
  await page.waitForTimeout(6_000)
  note(
    'sent when there is',
    'desk',
    asked.filter((one) => one.said === 'sent in a tunnel').length === 1,
    `${asked.length} asked`,
  )
  note(
    'in the conversation once',
    'desk',
    (await count('sent in a tunnel')) === 1,
    `${String(await count('sent in a tunnel'))} times`,
  )
  const draft = await page.evaluate(`document.querySelector('.talk-dock textarea').value`)
  note('the draft stays', 'desk', draft === 'half a thought', String(draft))
  // To an agent and back, and it is still there.
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('h')
  await page.waitForTimeout(250)
  note('g h', 'desk', !page.url().includes('v=tade'), page.url())
  await page.keyboard.press('g')
  await page.keyboard.press('t')
  await page.waitForTimeout(250)
  const still = await page.evaluate(`document.querySelector('.talk-dock textarea').value`)
  // `g t` is the panel with the cursor in it, over the page it was pressed on.
  const typing = await page.evaluate(`document.activeElement?.closest?.('.talk-dock') != null`)
  note(
    'and is there after',
    'desk',
    !page.url().includes('v=tade') && still === 'half a thought' && typing === true,
    String(still),
  )
  // A message too long is said, and none of it is cut.
  await page.fill('.talk-dock textarea', 'x'.repeat(4_012))
  await page.click('.talk-dock .send')
  const long = await page.evaluate(
    `document.querySelector('.talk-dock .came').textContent + '|' + document.querySelector('.talk-dock textarea').value.length`,
  )
  note(
    'too long',
    'desk',
    String(long).includes('12 characters too long') && String(long).endsWith('|4012'),
    String(long),
  )
  // Stop, while it answers; and a message may be sent then too.
  await page.fill('.talk-dock textarea', '')
  talk = { ...talk, busy: true, since: NOW - 9_000, whose: mine, rev: 'b1' }
  beat()
  await page.waitForSelector('.talk-stop:not([hidden])')
  await page.click('.talk-stop')
  await page.waitForTimeout(300)
  note('stop', 'desk', asked.at(-1)?.verb === 'stop', JSON.stringify(asked.at(-1)))
  await page.fill('.talk-dock textarea', 'and this while it answers')
  await page.click('.talk-dock .send')
  await page.waitForTimeout(400)
  note(
    'sent while it answers',
    'desk',
    asked.at(-1)?.said === 'and this while it answers',
    JSON.stringify(asked.at(-1)),
  )
  // What is suggested goes in the box, and is not sent.
  const before = asked.length
  await page.click('.offer .btn')
  const offered = await page.evaluate(`document.querySelector('.talk-dock textarea').value`)
  note(
    'a suggestion',
    'desk',
    offered === 'Merge refund-emails' && asked.length === before,
    String(offered),
  )
  // A call opens onto what it was handed and what it answered.
  await page.click('.tade .tl-call .ui-call-press:not([hidden])')
  await page.waitForTimeout(300)
  const opened = await page.evaluate(
    `document.querySelector('.tade .ui-call-body:not([hidden])')?.textContent ?? ''`,
  )
  note('a call opens', 'desk', String(opened).includes('Handed'), String(opened).slice(0, 80))
  // Something said a while ago, found by its words.
  await page.keyboard.press('Control+k')
  await page.keyboard.type('nightly job')
  // Into what was said, past the row back to the names, onto the first line found.
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const found = await page.evaluate(
    `(() => { const one = document.querySelector('.ti.is-found')?.getBoundingClientRect(); return one === undefined ? 'nothing' : one.top > 0 && one.top < innerHeight ? 'on the screen' : 'off it' })()`,
  )
  note('found by its words', 'desk', found === 'on the screen', String(found))
  // An agent an answer names.
  await page.click('.tade .ref')
  await page.waitForTimeout(300)
  note('an agent it names', 'desk', page.url().includes('t='), page.url())
  // A failed look says so: what the browser logs of it is its own.
  const real = noise.filter(
    (one) => !one.includes('ERR_INTERNET') && !one.includes('Failed to load'),
  )
  note('quiet', 'sent', real.length === 0, real.join('; ') || 'nothing thrown')
  await context.close()
}

/** Pictures and files: picked, taken off, sent with the words, drawn after, and gone. */
async function pictured(made: Engine, origin: string, state: object): Promise<void> {
  world([
    ...deskLines(),
    said('asked', 1, 'An old one', {
      files: [{ id: '1760000000000-7-0', name: 'old.png', picture: true }],
    }),
  ])
  const { context, page } = await open(made, origin, state, 0)
  await page.waitForTimeout(400)
  const gone = await page.evaluate(
    `[...document.querySelectorAll('.tade .pic')].map((one) => one.textContent).join()`,
  )
  note('one no longer kept', 'phone', String(gone).includes('no longer kept'), String(gone))
  await page.setInputFiles('.talk-dock input[type=file]', [
    { name: 'shot.png', mimeType: 'image/png', buffer: png(2_600, 900, true) },
    { name: 'off.txt', mimeType: 'text/plain', buffer: Buffer.from('take me off') },
  ])
  await page.waitForSelector('.talk-dock .chip:nth-child(2)')
  await page.waitForTimeout(700)
  await page.click('.talk-dock .chip:nth-child(2) .btn')
  await page.fill('.talk-dock textarea', 'Look at this one')
  await page.click('.talk-dock .send')
  await page.waitForTimeout(1_200)
  note(
    'sent with the words',
    'phone',
    asked.at(-1)?.files?.length === 1 && kept.length === 1,
    `${kept.join()} ${JSON.stringify(asked.at(-1)?.files)}`,
  )
  note('drawn smaller first', 'phone', kept[0] === 'shot.jpg', String(kept[0]))
  const drawn = await page.evaluate(
    `[...document.querySelectorAll('.tade .pic img')].at(-1)?.naturalWidth ?? 0`,
  )
  note('drawn after', 'phone', Number(drawn) > 0, `${String(drawn)} px wide`)
  await context.close()
}

/**
 * Three screenshots said with one message: small pictures in a row under it, each opening whole
 * over the page, where it zooms, pans and steps to the message's next one.
 */
async function thumbs(made: Engine, origin: string, state: object): Promise<void> {
  world([
    ...deskLines(),
    said('asked', 0.2, 'These three, the header is cut on all of them', {
      files: ['wide', 'tall', 'plain'].map((name, at) => ({
        id: `1760000000000-8-${at}`,
        name: `${name}.png`,
        picture: true,
      })),
    }),
  ])
  for (const at of [0, 6]) {
    const size = SIZES[at] as (typeof SIZES)[number]
    const where = `thumbs ${size.name}`
    const { context, page, noise } = await open(made, origin, state, at)
    await page.waitForTimeout(500)
    const box = String(
      await page.evaluate(
        `(() => { const all = [...document.querySelectorAll('.tade .pic[href*="-8-"]')]; if (all.length === 0) return 'none'; const r = all.map((one) => one.getBoundingClientRect()); return Math.round(Math.max(...r.map((one) => one.height))) + ' high, ' + Math.round(Math.max(...r.map((one) => one.width))) + ' wide, rows ' + new Set(r.map((one) => Math.round(one.top))).size })()`,
      ),
    )
    const high = Number(box.split(' ')[0])
    note('small under its message', where, high > 0 && high <= 180, box)
    if (shots !== null) await page.screenshot({ path: join(shots, `thumbs-${size.name}.png`) })
    await page.click('.tade .pic[href$="-8-0"]')
    await page.waitForSelector('dialog.picture-view[open] .picture-whole', { timeout: 5_000 })
    await page.waitForTimeout(400)
    const steps = String(
      await page.evaluate(
        `(() => { const v = document.querySelector('dialog.picture-view'); return [v.querySelector('.picture-whole').getAttribute('src'), v.querySelector('.picture-count')?.textContent ?? 'no count'].join(' · ') })()`,
      ),
    )
    note(
      'opens the whole one',
      where,
      steps.includes('1760000000000-8-0') && !steps.includes('thumb'),
      steps,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, `thumbs-open-${size.name}.png`) })
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(300)
    const next = String(
      await page.evaluate(`document.querySelector('.picture-whole')?.getAttribute('src') ?? ''`),
    )
    note('steps to the next', where, next.includes('1760000000000-8-1'), next)
    await page.keyboard.press('+')
    await page.waitForTimeout(300)
    const zoomed = String(
      await page.evaluate(`getComputedStyle(document.querySelector('.picture-whole')).transform`),
    )
    note('zooms', where, zoomed !== 'none' && !zoomed.startsWith('matrix(1, 0, 0, 1,'), zoomed)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `thumbs-zoomed-${size.name}.png`) })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    const shut = await page.evaluate(`document.querySelector('dialog.picture-view[open]') === null`)
    note('closes on Escape', where, shut === true, String(shut))
    note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** Along the foot of a wide screen, the same conversation and the same draft on its own screen. */
async function wide(made: Engine, origin: string, state: object): Promise<void> {
  world(deskLines())
  const context = await contextOf(made, SIZES[7] as (typeof SIZES)[number], true, state)
  const page = await context.newPage()
  await page.goto(`${origin}/`)
  await page.waitForSelector('.row')
  await ready(page)
  // The orchestrator's strip, always there under the pane as the window's is (466d1a035).
  const at = await page.evaluate(
    `(() => { const box = document.querySelector('.tade').getBoundingClientRect(); return [getComputedStyle(document.querySelector('.tade')).display !== 'none', box.bottom <= innerHeight, document.querySelector('.pane:not([hidden])').getBoundingClientRect().bottom <= box.top + 1].join() })()`,
  )
  note('the strip under the pane', 'wide', at === 'true,true,true', String(at))
  if (shots !== null) await page.screenshot({ path: join(shots, 'talk-strip-wide-dark.png') })
  await uncut(page, 'the strip @ wide dark')
  await page.fill('.talk-dock textarea', 'typed in the strip')
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('t')
  await page.waitForTimeout(300)
  const draft = await page.evaluate(
    `document.querySelector('.talk-dock textarea').value + '|' + document.querySelectorAll('.tade').length + '|' + document.body.classList.contains('on-talk')`,
  )
  note('the same one', 'wide', draft === 'typed in the strip|1|false', String(draft))
  const off = Number(
    await page.evaluate(
      `(() => { const one = document.querySelector('.talk-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
    ),
  )
  note('still at the newest', 'wide', off < 3, `${off} px from the foot`)
  await context.close()
}

/** What a scroll through a long conversation costs, in a browser four times slower. */
async function timed(made: Engine, origin: string, state: object): Promise<void> {
  world(manyLines(600))
  const { context, page } = await open(made, origin, state, 0)
  const hand = await context.newCDPSession(page)
  await hand.send('Performance.enable', {})
  // The main thread's own CPU time in each step — the scroll, its handlers, style, layout and
  // paint — times four, rather than the browser slowed four times and a clock read: the gap
  // between two animation frames, and even how long each task took, is mostly the wait for a
  // loaded machine to schedule the renderer, so it measured the load and failed whatever the page
  // did (at load 28 on 14 cores an empty page read 148 ms a frame, and 36 ms of tasks throttled).
  // Thread time cannot be read throttled either: it counts the throttler's own.
  const cpu = async (): Promise<number> => {
    const { metrics } = (await hand.send('Performance.getMetrics', {})) as {
      metrics: { name: string; value: number }[]
    }
    return (metrics.find((one) => one.name === 'ThreadTime')?.value ?? Number.NaN) * 1000
  }
  const took: number[] = []
  for (let n = 0; n < 90; n += 1) {
    const was = await cpu()
    await page.evaluate(
      `new Promise((done) => { document.querySelector('.talk-scroll').scrollTop -= 60; requestAnimationFrame(() => requestAnimationFrame(done)) })`,
    )
    took.push(((await cpu()) - was) * 4)
  }
  const frames = took.slice(5).sort((a, b) => a - b)
  const p95 = frames[Math.floor(frames.length * 0.95)] ?? Number.NaN
  const back = Number(
    await page.evaluate(
      `(() => { const one = document.querySelector('.talk-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
    ),
  )
  // Or what was timed was a list that went back to its foot each frame.
  note('and it was read back', 'phone, 4x slower', back > 3_000, `${back} px from the foot after`)
  note(
    'scrolling',
    'phone, 4x slower',
    p95 < 60,
    `${Math.round(p95)} ms a frame at the 95th of ${frames.length}, four times its CPU`,
  )
  await context.close()
}

await run().catch((problem) => note('talk', '—', false, problemSaid(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
