import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebActing } from '../src/acting.ts'
import type { WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import type { ShellCall, ShellFrame, ShellRow, WebShellActing, WebShells } from '../src/shells.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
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
  type Size,
  shots,
  spoken,
  uncut,
} from './desk-harness.ts'

// The Desk's terminals in a real browser at every size: looked at, opened,
// typed into with a keyboard and with the keys on the page, scrolled back and
// closed.
// Run as `browser-desk.ts` is, by hand and never in CI. The terminal here is a
// stand-in that prints what it is typed; `web-shells.test.ts` has a real one.
// `--rename` is only a terminal renamed with a phone's keyboard up.

const PROJECT = 'fieldnotes-ios'
const TASK = 'fieldnotes-ios/camera-crash'
const acted: ShellCall[] = []
let unlocked = true
let opening = true

/** One terminal that answers every line it is typed. */
class Terminal {
  lines: { text: string; rev: number }[] = []
  rev = 1
  cols = 80
  rows = 24
  over = false
  private waits: (() => void)[] = []
  /** Who has its own bytes, where the page is shown it full. */
  readonly raws = new Set<(text: string) => void>()
  readonly row: ShellRow

  constructor(row: ShellRow) {
    this.row = row
    for (let n = 0; n < 260; n++) this.add(`\x1b[38;5;244m${n}\x1b[0m  src/capture/frame-${n}.ts`)
    this.add('\x1b[1;32m✓\x1b[0m 148 tests passed \x1b[2m(3.1 s)\x1b[0m')
    this.add('\x1b[31m✗\x1b[0m camera session closed twice  日本語 ok')
    this.add(
      'a long line that is wider than a phone is, all of it there to be read by scrolling sideways',
    )
    this.add('$ ')
  }
  add(text: string) {
    this.lines.push({ text, rev: this.rev })
  }
  type(data: string) {
    this.rev += 1
    const last = this.lines.at(-1)
    for (const char of data) {
      const now = this.lines.at(-1) ?? last
      if (now === undefined) return
      if (char === '\r') {
        this.add(`you said: ${now.text.slice(2)}`)
        this.add('$ ')
        this.echo(`\r\nyou said: ${now.text.slice(2)}\r\n$ `)
      } else if (char >= ' ') this.echo(char)
      if (char === '\r') {
      } else if (char === '\x7f') now.text = now.text.slice(0, -1)
      else now.text += char < ' ' ? `^${String.fromCharCode(char.charCodeAt(0) + 64)}` : char
      now.rev = this.rev
    }
    this.tell()
  }
  echo(text: string) {
    for (const one of this.raws) one(text)
  }
  size(cols: number, rows: number) {
    // A full-screen program draws itself again at its new size, as htop does on SIGWINCH.
    if (this.row.name === 'watch the simulator') setTimeout(() => this.echo(topAt(rows)), 30)
    this.rev += 1
    this.cols = cols
    this.rows = rows
    this.tell()
  }
  /** Who is told it ended, where the page is shown it full. */
  readonly ends = new Set<() => void>()
  tell() {
    for (const one of this.waits.splice(0)) one()
    if (this.over) for (const one of this.ends) one()
  }
  async frame(since: number, signal: AbortSignal): Promise<ShellFrame | { why: 'gone' }> {
    while (!signal.aborted && !this.over && since >= this.rev) {
      await new Promise<void>((done) => {
        this.waits.push(done)
        signal.addEventListener('abort', () => done(), { once: true })
      })
    }
    if (this.over || signal.aborted) return { why: 'gone' }
    const all = this.lines.length
    const top = Math.max(0, all - this.rows - 40)
    return {
      why: null,
      record: 'R',
      rev: this.rev,
      all,
      top,
      reset: since === 0,
      cols: this.cols,
      rows: this.rows,
      cursor: { line: all - 1, column: this.lines.at(-1)?.text.length ?? 0 },
      own: false,
      lines: this.lines
        .slice(top)
        .flatMap((line, n): [number, string][] =>
          since === 0 || line.rev > since ? [[top + n, line.text]] : [],
        ),
    }
  }
}

const terminals = new Map<string, Terminal>()
function opened(project: string, task: string, name: string, agent = false): Terminal {
  const n = terminals.size + 1
  const id = agent
    ? `${task}/agent`
    : task === ''
      ? `${project}/terminals/${n}`
      : `${task}/shell-${n}`
  const made = new Terminal({ id, since: n, project, task, name, agent })
  terminals.set(id, made)
  return made
}
/** Whether the page is shown its terminals full (this machine's own door) or cleaned (`--cleaned`). */
const CLEANED = process.argv.includes('--cleaned')
/** Which agent keyboards a device took, where it is shown them cleaned. */
const taken = new Set<string>()
function fresh() {
  terminals.clear()
  taken.clear()
  acted.length = 0
  unlocked = true
  opening = true
  opened(PROJECT, '', 'terminal 1')
  opened(PROJECT, '', 'watch the simulator')
  opened(PROJECT, TASK, 'camera-crash shell')
  // Beside the task, its agent's own Screen: listed first on that page (`shellsIn`), so the walk
  // below, which types into the shell beside it, opens a page only the looks ask for.
  if (!process.argv.includes('--use')) opened(PROJECT, TASK, 'camera crash', true)
  // A second project with a terminal of its own, so the whole-machine list proves its grouping.
  opened('parcel-api', '', 'parcel logs')
}

/** The terminals a person opened: an agent's own Screen is not one of them. */
const userTerminals = () =>
  [...terminals.values()].filter((one) => !one.over && one.row.agent !== true)

/** A full-screen program, as htop draws itself: what a full terminal shows exactly. */
const TOP = [
  '\x1b[?1049h\x1b[H\x1b[2J',
  '\x1b[1;36m  CPU\x1b[0m[\x1b[32m|||||||||||||||\x1b[31m||||\x1b[0m        42.1%]   \x1b[1;36mTasks:\x1b[0m 182, 3 running\r\n',
  '\x1b[1;36m  Mem\x1b[0m[\x1b[32m||||||||||||\x1b[34m|||\x1b[33m|||\x1b[0m     6.12G/16.0G]   \x1b[1;36mLoad:\x1b[0m 2.14 1.98 1.77\r\n',
  '\r\n\x1b[30;42m  PID USER      PRI  NI  RES S CPU% MEM%   TIME+  Command                \x1b[0m\r\n',
  '\x1b[30;46m 4121 amir       20   0  412M R 38.2  2.5  4:12.07 node packages/cli     \x1b[0m\r\n',
  ' 3310 amir       20   0  188M S  4.1  1.1  0:41.80 \x1b[32mpnpm vitest run\x1b[0m\r\n',
  ' 2207 amir       20   0   96M S  1.0  0.6  0:08.13 \x1b[32mgit fetch\x1b[0m\r\n',
  '\x1b[24;1H\x1b[30;46mF1\x1b[0mHelp \x1b[30;46mF3\x1b[0mSearch \x1b[30;46mF5\x1b[0mTree \x1b[30;46mF9\x1b[0mKill \x1b[30;46mF10\x1b[0mQuit',
].join('')

/** The program drawn to fit `rows`, as htop draws itself: as many of its lines as there is room for, and its keys at the bottom. */
function topAt(rows: number): string {
  const body = TOP.split('\x1b[24;1H')
  const lines = (body[0] ?? '').split('\r\n').slice(0, Math.max(1, rows - 1))
  return `${lines.join('\r\n')}\x1b[${rows};1H${body[1] ?? ''}`
}

const shells: WebShells = {
  list: () =>
    [...terminals.values()].flatMap((one) =>
      one.over ? [] : [one.row.agent ? { ...one.row, taken: taken.has(one.row.id) } : one.row],
    ),
  follow: async (id, _since, cursor, signal) =>
    (await terminals.get(id)?.frame(cursor?.rev ?? 0, signal)) ?? { why: 'gone' },
  older: async (id, _since, before) => {
    const lines = terminals.get(id)?.lines ?? []
    const from = Math.max(0, before - 200)
    return { why: null, from, lines: lines.slice(from, before + 4).map((one) => one.text) }
  },
  // Its own bytes, at this machine's own door: the screen, then what it prints.
  ...(CLEANED
    ? {}
    : {
        raw: async (
          id: string,
          _since: number,
          bytes: (data: Uint8Array) => void,
          ended: (why: 'gone') => void,
        ) => {
          const one = terminals.get(id)
          if (one === undefined) return { why: 'gone' as const }
          const encode = (text: string) => bytes(new TextEncoder().encode(text))
          const end = () => ended('gone')
          one.raws.add(encode)
          one.ends.add(end)
          // As `Shells.raw` reads it: the screen and a thousand lines above, for the VT's scrollback.
          const rows = one.lines.slice(-1_000).map((line) => line.text)
          // The `watch the simulator` one runs a full-screen program.
          if (one.row.name === 'watch the simulator') setTimeout(() => encode(TOP), 50)
          return {
            rows,
            cols: one.cols,
            height: one.rows,
            cursor: { line: rows.length - 1, column: rows.at(-1)?.length ?? 0 },
            stop: () => {
              one.raws.delete(encode)
              one.ends.delete(end)
            },
          }
        },
      }),
}
const shellActs: WebShellActing = {
  unlocked: () => unlocked,
  opens: () => opening,
  act: async (call) => {
    acted.push(call)
    if (call.do === 'open' && !opening)
      return { did: false, rev: '', said: 'a Tade Server opens no terminal from a device' }
    if (call.do === 'open') {
      const made = opened(call.project, call.task, `terminal ${terminals.size + 1}`)
      return { did: true, rev: `${made.row.id}@${made.row.since}`, said: 'opened' }
    }
    const one = terminals.get(call.id)
    if (call.do === 'take') taken.add(call.id)
    if (call.do === 'let go') taken.delete(call.id)
    if (call.do === 'type') one?.type(call.data)
    if (call.do === 'resize') one?.size(call.cols, call.rows)
    if (call.do === 'close' && one !== undefined) {
      one.over = true
      one.tell()
    }
    return { did: true, rev: call.id, said: call.do }
  },
}
const sent: string[] = []
const asking: WebAsking = {
  unlocked: () => true,
  ask: async (one) => {
    sent.push(JSON.stringify(one))
    return { did: true, rev: 'b1', said: 'Tade is answering' }
  },
  stop: async () => ({ did: true, rev: 'b0', said: 'stopped it' }),
  keep: async () => '',
}
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [name, async () => ({ did: true, rev: '', said: name })]),
]) as unknown as WebActing

const held = new Map<string, ReturnType<typeof projector>>()

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    asking,
    shells,
    shellActs,
    streams: new Streams(),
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

const LOOK = process.argv.find((one) => one.startsWith('--look='))?.slice('--look='.length) ?? ''
const LOOKS: {
  name: string
  path: string
  before?(): void
  does?(page: Page): Promise<void>
  check?(page: Page, where: string): Promise<void>
}[] = [
  {
    name: 'shell-list',
    path: '?v=terminals&list=1',
    check: async (page: Page, where: string) => {
      if (onDesk(where)) return besideTade(page, where)
      const rows = (await page.evaluate(
        `[...document.querySelectorAll('.terminals-screen .plain-name')].map((one) => one.textContent)`,
      )) as string[]
      note(
        'person-opened terminals only',
        where,
        rows.length === userTerminals().length && rows.every((one) => !one.startsWith('Screen ·')),
        JSON.stringify(rows),
      )
    },
  },
  ...(CLEANED
    ? [
        {
          name: 'shell-server',
          path: '?v=terminals&list=1',
          before: () => {
            opening = false
            terminals.clear()
            opened(PROJECT, TASK, 'camera crash', true)
          },
          check: async (page: Page, where: string) => {
            if (onDesk(where)) return
            const seen = (await page.evaluate(`({
              groups: document.querySelectorAll('.terminals-screen .term-group').length,
              rows: [...document.querySelectorAll('.terminals-screen .plain-name')].map((one) => one.textContent),
              newTerminal: [...document.querySelectorAll('button')].some((one) => one.checkVisibility() && one.textContent.trim() === 'New terminal')
            })`)) as { groups: number; rows: string[]; newTerminal: boolean }
            note(
              'server list',
              where,
              seen.groups === 0 && seen.rows.length === 0 && !seen.newTerminal,
              JSON.stringify(seen),
            )
          },
        },
      ]
    : []),
  {
    name: 'shell-nav',
    path: `?v=agents&j=${PROJECT}`,
    check: async (page, where) => {
      if (onDesk(where)) return besideTade(page, where)
      const seen = (await page.evaluate(`({
        side: document.querySelector('.side-terminals')?.checkVisibility() === true,
        label: document.querySelector('.side-terminals')?.getAttribute('aria-label') ?? '',
        count: document.querySelector('.side-terminal-count')?.textContent ?? '',
        main: [...document.querySelectorAll('body > .tabs a.tab, .phone-drawer .drawer-nav a.tab')]
          .some((one) => one.textContent.trim().startsWith('Terminals')),
        rail: document.querySelector('.rail-terminals') !== null
      })`)) as { side: boolean; label: string; count: string; main: boolean; rail: boolean }
      note(
        'Agents side entry',
        where,
        seen.side &&
          seen.label === `Terminals ${userTerminals().length}` &&
          seen.count === String(userTerminals().length) &&
          !seen.main &&
          !seen.rail,
        JSON.stringify(seen),
      )
    },
  },
  {
    name: 'shell-drawer',
    path: `?v=agents&j=${PROJECT}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.phone-brand')?.click()`)
      await page.waitForTimeout(300)
    },
    check: async (page, where) => {
      const words = (await page.evaluate(
        `[...document.querySelectorAll('.phone-drawer .drawer-nav a.tab')].map((one) => one.textContent.trim())`,
      )) as string[]
      note(
        'main drawer nav',
        where,
        words.length === 4 && !words.some((one) => one.startsWith('Terminals')),
        JSON.stringify(words),
      )
    },
  },
  {
    name: 'shell-new',
    path: `?v=terminals&list=1&j=${PROJECT}`,
    does: (page) => press(page, 'New terminal'),
  },
  { name: 'shell-open', path: `?v=terminals&j=${PROJECT}` },
  { name: 'shell-agent', path: `?v=terminals&j=${PROJECT}&w=${TASK}` },
  // A full-screen program, drawn exactly where it is full and as rows where it is cleaned.
  {
    name: 'shell-program',
    path: `?v=terminals&j=${PROJECT}&at=${encodeURIComponent(`${PROJECT}/terminals/2@2`)}`,
  },
  // An agent's keyboard taken where it is shown cleaned: typed into from then on.
  {
    name: 'shell-agent-taken',
    path: `?v=terminals&j=${PROJECT}&w=${TASK}`,
    does: (page) => press(page, 'Take the keyboard'),
  },
  {
    name: 'shell-typing',
    path: `?v=terminals&j=${PROJECT}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.term-type').focus()`)
      await press(page, 'more')
    },
  },
  {
    name: 'shell-back',
    path: `?v=terminals&j=${PROJECT}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.term-box').scrollTop = 350`)
      await page.waitForTimeout(400)
    },
  },
  {
    name: 'shell-ended',
    path: `?v=terminals&j=${PROJECT}`,
    does: async (page) => {
      const one = [...terminals.values()].at(0)
      if (one !== undefined) one.over = true
      one?.tell()
      await page.waitForTimeout(400)
    },
  },
  // Grown to the whole page and docked at the side, the terminal stays the one in front.
  {
    name: 'shell-beside-full',
    path: `?v=terminals&j=${PROJECT}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.tade .talk-full')?.click()`)
      await page.waitForTimeout(800)
    },
    check: (page, where) => stillInFront(page, where),
  },
  {
    name: 'shell-beside-docked',
    path: `?v=terminals&j=${PROJECT}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.dock-press')?.click()`)
      await page.waitForTimeout(500)
      await page.evaluate(
        `[...document.querySelectorAll('.agent-actions .action-row')].find((one) => one.textContent.includes('right'))?.click()`,
      )
      await page.waitForTimeout(900)
    },
    check: (page, where) => stillInFront(page, where),
  },
  { name: 'shell-none', path: '?v=terminals&j=parcel-api' },
  // Called something else, as the window's own Rename… does (the Away spike's piece 4).
  {
    name: 'shell-rename',
    path: `?v=terminals&j=${PROJECT}`,
    does: (page) => press(page, 'Rename'),
  },
  {
    name: 'shell-no-acts',
    path: `?v=terminals&j=${PROJECT}`,
    before: () => {
      unlocked = false
    },
  },
  { name: 'shell-project', path: `?v=project&j=${PROJECT}` },
  { name: 'shell-from-agent', path: `?t=${TASK}` },
]

/** A desk has them beside the orchestrator; every other size, the Terminals screen. */
const onDesk = (where: string) => /@ (desk|wide) /.test(where)

/** On a desk: no entry down the side, a tab each beside the orchestrator's, and a line under them. */
async function besideTade(page: Page, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const head = document.querySelector('.tade > .mh')
    const lit = head.querySelector('.talk-tab-h.on')
    const line = getComputedStyle(head)
    return {
      side: document.querySelector('.side-terminals')?.checkVisibility() === true,
      tabs: [...document.querySelectorAll('.talk-term .talk-tab-h')].map((one) => one.textContent),
      add: document.querySelector('.term-add')?.checkVisibility() === true,
      rule: line.borderBottomWidth + ' ' + line.borderBottomStyle,
      sits: Math.round(head.getBoundingClientRect().bottom - 1 - lit.getBoundingClientRect().bottom),
    }
  })()`)) as { side: boolean; tabs: string[]; add: boolean; rule: string; sits: number }
  const own = userTerminals().filter((one) => one.row.project === PROJECT)
  const all = [own.length, userTerminals().length]
  note(
    'terminals beside the orchestrator',
    where,
    !seen.side &&
      all.includes(seen.tabs.length) &&
      seen.add &&
      seen.rule === '1px solid' &&
      seen.sits === 0,
    JSON.stringify(seen),
  )
}

/** The terminal is in the conversation's place, and the orchestrator's tab reads whole beside it. */
async function stillInFront(page: Page, where: string): Promise<void> {
  if (!onDesk(where)) return
  const seen = (await page.evaluate(`(() => {
    const tab = document.querySelector('.talk-tabs')
    return [document.querySelector('.tade.on-shell .term-box')?.checkVisibility() === true, tab.scrollWidth <= tab.clientWidth]
  })()`)) as boolean[]
  note('terminal stays in front', where, seen.every(Boolean), JSON.stringify(seen))
}

async function press(page: Page, starts: string): Promise<void> {
  await page.evaluate(
    `[...document.querySelectorAll('button')].find((one) => one.checkVisibility() && one.textContent.trim().startsWith(${JSON.stringify(starts)}))?.click()`,
  )
  await page.waitForTimeout(300)
}

async function go(page: Page, origin: string, path: string, ready = '.mh'): Promise<void> {
  await page.goto(`${origin}/${path}`)
  await page.waitForSelector(ready, { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(700)
}

async function looked(made: Engine, origin: string, state: object, size: Size, dark: boolean) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  for (const look of LOOKS.filter((one) => one.name.includes(LOOK))) {
    const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
    try {
      fresh()
      look.before?.()
      await go(page, origin, look.path)
      await look.does?.(page)
      await look.check?.(page, where)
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

const typed = () => acted.flatMap((one) => (one.do === 'type' ? [one.data] : [])).join('')
const shown = (page: Page) =>
  page.evaluate(`document.querySelector('.term-rows')?.textContent ?? ''`) as Promise<string>

/** Opened, typed into, scrolled back, left and closed; then something said. */
async function used(made: Engine, origin: string, state: object): Promise<void> {
  fresh()
  const context = await contextOf(made, SIZES[6], false, state)
  const page = await context.newPage()
  await go(page, origin, `?t=${TASK}`)
  await page.evaluate(`document.querySelector('.pane .mtabs a.to-shells').click()`)
  await page.waitForTimeout(900)
  note('from the agent', 'used', page.url().includes('v=terminals'), page.url())
  const sized = acted.find((one) => one.do === 'resize')
  note(
    'fits the box',
    'used',
    sized !== undefined && 'cols' in sized && sized.cols > 80,
    JSON.stringify(sized),
  )
  await page.click('.term-box')
  await page.keyboard.type('pnpm test')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  note('typed', 'used', typed() === 'pnpm test\r', JSON.stringify(typed()))
  note(
    'answered',
    'used',
    (await shown(page)).includes('you said: pnpm test'),
    'its answer is drawn',
  )
  acted.length = 0
  for (const key of ['Escape', 'Tab', 'ArrowUp', 'Control+c', 'Control+k', 'Backspace']) {
    await page.keyboard.press(key)
  }
  await page.waitForTimeout(400)
  note(
    'every key is its own',
    'used',
    typed() === '\x1b\t\x1b[A\x03\x0b\x7f',
    JSON.stringify(typed()),
  )
  await page.evaluate(
    `{ const given = new DataTransfer(); given.setData('text/plain', 'one\\ntwo'); document.querySelector('.term-type').dispatchEvent(new ClipboardEvent('paste', { clipboardData: given, cancelable: true })) }`,
  )
  await page.waitForTimeout(300)
  const pasted = acted.findLast((one) => one.do === 'type')
  note(
    'pasted',
    'used',
    pasted?.do === 'type' && pasted.pasted && pasted.data === 'one\rtwo',
    JSON.stringify(pasted),
  )
  acted.length = 0
  await page.keyboard.press('Control+]')
  await page.keyboard.type('x')
  await page.waitForTimeout(300)
  note('left', 'used', typed() === '', 'ctrl and ] leaves the keyboard to the page')
  for (let n = 0; n < 4; n++) {
    await page.evaluate(`document.querySelector('.term-box').scrollTop = 0`)
    await page.waitForTimeout(300)
  }
  const back = await page.evaluate(
    `[document.querySelectorAll('.term-row').length, document.querySelector('.term-row').textContent]`,
  )
  note(
    'scrolled back',
    'used',
    Number(String(back).split(',')[0]) >= 260 && String(back).includes('frame-0'),
    String(back),
  )
  await page.evaluate(`document.querySelector('.term-newest').click()`)
  await page.waitForTimeout(200)
  const end = await page.evaluate(
    `(() => { const one = document.querySelector('.term-box'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`,
  )
  note('newest', 'used', Number(end) < 4, String(end))
  await press(page, 'New terminal')
  const project = await page.evaluate(`document.querySelector('.term-picker select')?.value`)
  note('project asked', 'used', project === PROJECT, String(project))
  await press(page, 'Open terminal')
  await page.waitForTimeout(400)
  note(
    'opened',
    'used',
    acted.some((one) => one.do === 'open' && one.task === TASK),
    page.url(),
  )
  // Opened from an agent's page it is the project's, so it is a tab beside the orchestrator.
  const front = await page.evaluate(
    `document.querySelector('.tade.on-shell .talk-term .talk-tab-h.on')?.textContent ?? ''`,
  )
  note('beside the orchestrator', 'used', front !== '', String(front))
  await page.evaluate(
    `document.querySelector('.talk-term:has(.talk-tab-h.on) [aria-label^="More about"]').click()`,
  )
  await page.waitForTimeout(500)
  await page.evaluate(
    `[...document.querySelectorAll('.agent-actions .action-row')].find((one) => one.textContent.startsWith('Rename')).click()`,
  )
  await page.fill('.term-beside .term-name input', 'build watcher')
  await press(page, 'Save')
  await page.waitForTimeout(400)
  const named = acted.findLast((one) => one.do === 'rename')
  note(
    'renamed',
    'used',
    named?.do === 'rename' && named.name === 'build watcher',
    JSON.stringify(named ?? null),
  )
  // One press, as the window's own Close on a terminal's tab: no question in between.
  await page.evaluate(
    `document.querySelector('.talk-term:has(.talk-tab-h.on) [aria-label^="Close"]').click()`,
  )
  await page.waitForTimeout(500)
  note(
    'closed',
    'used',
    acted.some((one) => one.do === 'close'),
    page.url(),
  )
  // It ends by itself while somebody looks at it: its tab goes and the conversation is back, as in
  // the window, and nothing typed then reaches another terminal.
  fresh()
  acted.length = 0
  await go(page, origin, `?v=terminals&j=${PROJECT}`)
  const [first] = [...terminals.values()]
  if (first !== undefined) first.over = true
  first?.tell()
  await page.waitForTimeout(6_000)
  await page.keyboard.type('ls')
  await page.waitForTimeout(500)
  note(
    'ended goes back to the orchestrator',
    'used',
    !acted.some((one) => one.do === 'type') &&
      (await page.evaluate(
        `document.querySelector('.tade.on-shell') === null && document.querySelector('.talk-scroll').checkVisibility()`,
      )) === true,
    'nothing is typed into the next one',
  )
  await context.close()
  await touched(made, origin, state)
  await renamed(made, origin, state)
}

/** A phone: its keyboard's own letters, a ctrl that is held, and a press that keeps the keyboard up. */
async function touched(made: Engine, origin: string, state: object): Promise<void> {
  fresh()
  const context = await contextOf(made, SIZES[0], true, state)
  const page = await context.newPage()
  await go(page, origin, `?v=terminals&j=${PROJECT}`)
  await page.evaluate(`document.querySelector('.term-type').focus()`)
  const letter = (text: string) =>
    page.evaluate(
      `document.querySelector('.term-type').dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: ${JSON.stringify(text)}, cancelable: true, bubbles: true }))`,
    )
  await letter('l')
  await letter('s')
  await press(page, 'ctrl')
  await letter('c')
  await letter('c')
  await press(page, 'esc')
  await press(page, '↑')
  await page.waitForTimeout(400)
  note(
    'phone keys',
    'touched',
    typed() === 'ls\x03c\x1b[A'.replace('c\x1b', 'c\x1b\x1b'),
    JSON.stringify(typed()),
  )
  const up = await page.evaluate(`document.activeElement.className`)
  note('keyboard stays', 'touched', up === 'term-type', String(up))
  await context.close()
}

/**
 * Renamed with the keyboard up, on a phone and a closed Duo either way up: the box that is typed
 * into and its Save are there, above the keys. iOS keeps the window's height and shrinks only what
 * is on the glass (`room.js`), so that is what is moved here.
 */
async function renamed(made: Engine, origin: string, state: object): Promise<void> {
  for (const name of ['phone', 'phone-side', 'duo-small', 'duo-small-side']) {
    fresh()
    acted.length = 0
    const size = SIZES.find((one) => one.name === name) as Size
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
    await go(page, origin, `?v=terminals&j=${PROJECT}`)
    await press(page, 'Rename…')
    const room = Math.round(size.height * 0.57)
    await page.evaluate(
      `(() => { __view.height = ${room}; __view.dispatchEvent(new Event('resize')) })()`,
    )
    await until(page, `document.documentElement.classList.contains('keyboard-up')`, 8_000)
    await page.waitForTimeout(300)
    const seen = (await page.evaluate(`(() => {
      const hit = (one) => {
        const r = one.getBoundingClientRect()
        return r.width > 0 && r.top >= 0 && r.bottom <= ${room} && r.right <= innerWidth &&
          one.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))
      }
      const box = document.querySelector('.term-name input')
      return { box: hit(box), save: hit(document.querySelector('.term-name .btn')),
        focused: document.activeElement === box, wide: Math.round(box.getBoundingClientRect().width),
        others: [...document.querySelectorAll('.terminals-screen .mh .acts > .btn')].filter((one) => one.checkVisibility()).length,
        screen: Math.round(document.querySelector('.term-screen').getBoundingClientRect().height) }
    })()`)) as Record<string, unknown>
    note(
      'the name box with the keys up',
      name,
      seen.box === true && seen.save === true && seen.focused === true && seen.others === 0,
      JSON.stringify(seen),
    )
    if (shots !== null) await page.screenshot({ path: join(shots, `rename-${name}.png`) })
    if (seen.box === true) {
      await page.fill('.term-name input', 'build watcher')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
    }
    note(
      'renamed with the keys up',
      name,
      acted.some((one) => one.do === 'rename' && one.name === 'build watcher'),
      JSON.stringify(acted.at(-1) ?? null),
    )
    const after = await page.evaluate(
      `document.querySelector('.terminals-screen .mh .acts').checkVisibility()`,
    )
    note('and the presses step aside again', name, after === false, String(after))
    await context.close()
  }
}

/** The entry is at most two presses from every kind of page, on desk, phone and Duo. */
async function reachable(made: Engine, origin: string, state: object): Promise<void> {
  const pages = [
    '',
    '?v=threads',
    `?v=project&j=${PROJECT}`,
    `?t=${TASK}`,
    '?v=docs',
    '?v=machine',
    '?v=settings',
  ]
  for (const size of [SIZES[0], SIZES[5], SIZES[6]]) {
    const context = await contextOf(made, size, false, state)
    const page = await context.newPage()
    for (const path of pages) {
      fresh()
      await go(page, origin, path, '.top')
      // The side's entry is one press; reaching Agents is one on a visible main nav,
      // or two through Tade's mark and its drawer.
      let presses = 1
      let listed = false
      // On a desk they are beside the orchestrator on every page that has its pane.
      if (size.name === 'desk') {
        await until(page, `document.querySelectorAll('.talk-term').length > 0`, 8_000)
        await besideTade(page, `reach ${path} @ desk light`)
        continue
      }
      try {
        const direct = (await page.evaluate(`(() => {
          const one = [...document.querySelectorAll('body > .tabs a.tab')]
            .find((each) => each.textContent.trim().startsWith('Agents'))
          if (one?.checkVisibility() !== true) return false
          one.click()
          return true
        })()`)) as boolean
        if (direct) presses += 1
        else {
          presses += 2
          await page.evaluate(`document.querySelector('.phone-brand')?.click()`)
          await page.waitForTimeout(200)
          await page.evaluate(
            `[...document.querySelectorAll('.phone-drawer .drawer-nav a.tab')].find((one) => one.textContent.trim().startsWith('Agents'))?.click()`,
          )
        }
        await until(
          page,
          `document.querySelector('.side-terminals')?.checkVisibility() === true`,
          8_000,
        )
        await page.evaluate(`document.querySelector('.side-terminals')?.click()`)
        await until(
          page,
          `location.search.includes('v=terminals') && location.search.includes('list=1') && document.querySelector('.terminals-screen')?.checkVisibility() === true && document.querySelectorAll('.terminals-screen .term-group').length > 0`,
          8_000,
        )
        listed = true
      } catch {
        // The note below says which page and size did not reach the list through the side.
      }
      const url = new URL(page.url())
      const where = `${size.name} from ${path}`
      const fromProject = path === `?v=project&j=${PROJECT}` || path === `?t=${TASK}`
      const defaulted = !fromProject || url.searchParams.get('j') === PROJECT
      note(
        'terminals reachable through Agents side',
        where,
        url.searchParams.get('v') === 'terminals' &&
          url.searchParams.get('list') === '1' &&
          defaulted &&
          listed === true,
        `${presses} ${presses === 1 ? 'press' : 'presses'} · ${page.url()}`,
      )
      const expected = JSON.stringify(String(userTerminals().length))
      try {
        await until(
          page,
          `document.querySelector('.side-terminal-count')?.textContent === ${expected}`,
          8_000,
        )
      } catch {
        // The count note below holds what the side actually drew.
      }
      const count = await page.evaluate(
        `document.querySelector('.side-terminal-count')?.textContent ?? ''`,
      )
      note(
        'open count on Agents side',
        where,
        count === String(userTerminals().length),
        `${count} of ${userTerminals().length}`,
      )
      const main = (await page.evaluate(
        `[...document.querySelectorAll('body > .tabs a.tab, .phone-drawer .drawer-nav a.tab, .rail-terminals')].some((one) => one.textContent.trim().startsWith('Terminals'))`,
      )) as boolean
      note('main nav excludes Terminals', where, !main, String(main))
    }
    await context.close()
  }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-shell-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (process.argv.includes('--rename')) {
      await renamed(made, origin, state)
      return
    }
    const reach = process.argv.includes('--reach')
    const shotsOnly = process.argv.includes('--shots-only')
    const names = process.argv.filter((one) => one.startsWith('--size=')).map((one) => one.slice(7))
    const only =
      names.length > 0
        ? SIZES.filter((one) => names.includes(one.name))
        : process.argv.includes('--quick')
          ? [SIZES[0], SIZES[6]]
          : SIZES
    for (const size of process.argv.includes('--use') || reach ? [] : only)
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    if (!reach && !shotsOnly) await used(made, origin, state)
    if (!shotsOnly) await reachable(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('shell', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
