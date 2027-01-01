import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { HERE, type Place } from '../src/places.ts'
import type { Host } from '../src/protocol.ts'
import { projectionKey, type Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { TalkListed } from '../src/talks.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, sayReport, said as words, worstOf } from '../test/browser-plan.ts'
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
  TABLETS,
  uncut,
} from './desk-harness.ts'

// The line under each machine's name, one row at every size: the drawer Tade's
// mark opens and the sheet the machine pill opens, over a machine with large
// numbers, a server that is reconnecting, one that is down for a long reason, and
// long names. Each row is measured: its line and its name one row of type, its
// tile square, 44px to press, no part drawn half, and every part in its words.
//
// Run by hand: `node scripts/browser-machine-line.ts --shots DIR [--before]`.
// `--before` names the shots and lets the rows fail: the page as it was.

const before = process.argv.includes('--before')

const at = (name: string, width: number, height: number, touch = true): Size => ({
  name,
  width,
  height,
  touch,
  insets: [0, 0, 0, 0],
})
const LOOKS: { size: Size; open: string; sheet: string; plain?: boolean }[] = [
  at('phone-320', 320, 568),
  at('phone-375', 375, 812),
  SIZES[0],
  { ...SIZES[1], name: 'duo-closed' },
  { ...SIZES[2], name: 'duo-closed-side' },
  { ...SIZES[4], name: 'duo-open-up' },
  DUO_OPEN,
  { ...TABLETS[0], name: 'ipad' },
  { ...TABLETS[1], name: 'ipad-side' },
  SIZES[6],
].map((size) => ({ size, open: '.phone-brand', sheet: '.phone-drawer[open]' }))
LOOKS.push({
  size: at('narrow-window', 640, 800, false),
  open: '.machine-pill',
  sheet: '.places-sheet[open]',
})

const GB = 1_000_000_000
const HOST: Host = {
  at: new Date(NOW).toISOString(),
  cores: 10,
  cpu: 23,
  load: 3.2,
  memory: null,
  tade: null,
  disk: { free: 146 * GB, total: 994 * GB, volumes: 1 },
  trail: { cpu: [], memory: [] },
}
/** What each line keeps in the drawer, on the narrowest phone (and a Duo on its side, whose cutout takes as much) and wider. */
const KEPT: Record<string, [narrow: string, wide: string]> = {
  laptop: ['3 running · 3 waiting', '3 running · 3 waiting · 2 failing'],
  tade: ['up · Tade Server', 'up · Tade Server'],
  'build-box-in-the-cellar-behind-the-old-printer': [
    '147 running · 12 waiting',
    '147 running · 12 waiting · 341 queued',
  ],
  studio: ['reconnecting', 'reconnecting · last heard 12 min ago'],
}

const agents = (mark: string, n: number, queued = false) =>
  Array.from({ length: n }, (_, i) => ({
    task: `shop/${mark}-${queued}-${i}`,
    title: null,
    mark,
    reason: '',
    movedAt: null,
    rev: `${i}`,
    queued,
    parked: false,
    can: [],
    cannot: [],
  }))
const place = (id: string, name: string, more: object = {}): Place =>
  ({
    id,
    name,
    kind: 'server',
    state: 'live',
    asOf: NOW - 12_000,
    said: null,
    inbox: 0,
    rev: 14,
    verbs: [],
    projects: [],
    ...more,
  }) as Place
const shop = (list: object[]) => [
  { name: 'shop', title: 'Shop', rev: 'p', can: [], cannot: [], agents: list },
]
const PLACES: Place[] = [
  place(HERE, 'laptop', { kind: 'this', asOf: null, inbox: null, rev: null }),
  place('tade', 'tade'),
  place('busy', 'build-box-in-the-cellar-behind-the-old-printer', {
    inbox: 128,
    projects: shop([
      ...agents('working', 147),
      ...agents('needs-you', 12),
      ...agents('idle', 389, true),
    ]),
  }),
  place('stale', 'studio', {
    state: 'stale',
    asOf: NOW - 12 * 60_000,
    projects: shop(agents('working', 3)),
  }),
  place('down', 'attic', {
    state: 'down',
    asOf: null,
    said: 'signed out there: sign in again with tade server link attic',
    inbox: null,
  }),
]
const TALKS: TalkListed[] = [
  { id: null, name: 'Tade', busy: false, last: 10, fresh: false, projects: ['lumen-cli'] },
  {
    id: 'long',
    name: 'Northwind Trading and Logistics International',
    busy: false,
    last: 20,
    fresh: true,
    projects: ['parcel-api'],
  },
]

/** Each machine's and orchestrator's row, measured. */
const ROWS = (sheet: string) => `[...document.querySelectorAll('${sheet} .m-row')].map((row) => {
  const box = (one) => one.getBoundingClientRect()
  const rows = (one) => { const r = document.createRange(); r.selectNodeContents(one); return new Set([...r.getClientRects()].filter((b) => b.width > 0 && b.bottom <= box(one).bottom + 1).map((b) => Math.round(b.top))).size }
  const words = row.querySelector('.m-words'), name = words.querySelector('b') ?? words, line = words.querySelector('.sub')
  const tile = box(row.querySelector('.rail-tile'))
  const parts = line ? [...line.children] : []
  const drawn = parts.filter((one) => box(one).top < box(line).bottom - 1)
  return {
    name: name.textContent, line: line?.textContent ?? '', shown: drawn.map((one) => one.textContent).join(''),
    nameRows: rows(name), lineRows: !line ? 1 : parts.length > 0 ? new Set(drawn.map((one) => Math.round(box(one).top))).size : rows(line), height: box(row).height,
    // A machine's tile is square; an orchestrator's is a bubble, a little wider than it is tall.
    square: row.matches('.drawer-tade') ? tile.width > tile.height : Math.abs(tile.width - tile.height) < 0.5,
    half: drawn.slice(1).some((one) => one.scrollWidth > one.clientWidth + 1 || box(one).right > box(line).right + 1),
    over: row.scrollWidth > row.clientWidth + 1,
  }
})`
interface Row {
  name: string
  line: string
  shown: string
  nameRows: number
  lineRows: number
  height: number
  square: boolean
  half: boolean
  over: boolean
}

async function look(made: Engine, origin: string, state: object): Promise<void> {
  for (const { size, open, sheet } of LOOKS)
    for (const dark of [true, false]) {
      const where = `${size.name} ${dark ? 'dark' : 'light'}`
      const context = await contextOf(made, size, dark, state)
      const page = await context.newPage()
      try {
        await page.goto(`${origin}/?v=agents&j=lumen-cli`)
        await page.waitForSelector(`${open}:visible`)
        await page.click(`${open}:visible`)
        await page.waitForSelector(`${sheet} .m-row`)
        await page.waitForTimeout(400)
        const rows = (await page.evaluate(ROWS(sheet))) as Row[]
        for (const row of rows) {
          const ok =
            row.nameRows === 1 &&
            row.lineRows === 1 &&
            row.square &&
            row.height >= 44 &&
            !row.half &&
            !row.over
          note('one row', where, ok || before, JSON.stringify(row))
        }
        if (!before && sheet.startsWith('.phone-drawer'))
          for (const [name, [narrow, wide]] of Object.entries(KEPT)) {
            const want = size.width === 320 || size.name === 'duo-closed-side' ? narrow : wide
            const shown = rows.find((row) => row.name === name && row.line !== '')?.shown
            note('parts kept', `${where} ${name}`, shown === want, `${shown}, wanted ${want}`)
          }
        const inbox = rows.find((row) => row.name === 'Inbox')
        if (!before && inbox !== undefined)
          note('parts kept', `${where} Inbox`, inbox.shown === inbox.line, inbox.shown)
        note('rows', where, rows.length >= 5, `${rows.length} rows`)
        if (!before) await uncut(page, where)
        if (shots !== null)
          await page.screenshot({
            path: join(
              shots,
              `${before ? 'before' : 'after'}-${size.name}-${dark ? 'dark' : 'light'}.png`,
            ),
          })
      } finally {
        await context.close()
      }
    }
}

async function main(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'machine-line-'))
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    talks: () => TALKS,
    readingFor: (reach: Reach) => {
      const key = projectionKey(reach)
      const one =
        held.get(key) ??
        projector(deskInput({ reach, places: PLACES, talks: TALKS, host: HOST }), NOW)
      held.set(key, one)
      return one
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const origin = `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`
  try {
    await look(made, origin, await paired(made, origin, tickets))
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'machine line', where: '—', verdict: 'fail', said: words(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
