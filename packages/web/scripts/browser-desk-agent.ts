import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { Outcome, WebActing } from '../src/acting.ts'
import type { MenuItemIn } from '../src/agent-menu.ts'
import { devicesPath } from '../src/devices.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import {
  type DeskEvent,
  DeskRecord,
  deskHelper,
  deskWork,
  deskWorkOf,
  longWork,
  step,
} from '../test/desk-work-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { talk as madeTalk, NOW } from '../test/fixtures.ts'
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
  spoken,
  uncut,
} from './desk-harness.ts'

// An agent's screen on the Desk, in a real browser, at every size it is for:
// its work, its to-do list, what it asks, the search and the menu, dark and
// light. It looks, and it uses it: it reads back, it finds, it sends. Run as
// `browser-desk.ts` is, by hand and never in CI; `--look=<name>` and
// `--size=<name>`, each as often as wanted, draw only those and use nothing.

const given = (flag: string) =>
  process.argv.filter((one) => one.startsWith(flag)).map((one) => one.slice(flag.length))
const ONLY = { looks: given('--look='), sizes: given('--size=') }
const filtered = ONLY.looks.length + ONLY.sizes.length > 0

const WORKING = 'parcel-api/refill-limiter'
const ASKS = 'fieldnotes-ios/camera-crash'
const APPROVE = 'parcel-api/webhook-retries'

/** A picture of `wide` by `high`, as a file of its own. */
function pictureOf(wide: number, high: number): Buffer {
  const part = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(wide, 0)
  head.writeUInt32BE(high, 4)
  head.set([8, 2], 8)
  const rows = Buffer.alloc((wide * 3 + 1) * high)
  for (let y = 0; y < high; y += 1)
    for (let x = 0; x < wide; x += 1)
      rows.set([60 + (x * 140) / wide, 110, 90 + (y * 130) / high], y * (wide * 3 + 1) + 1 + x * 3)
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const data = part('IDAT', deflateSync(rows))
  return Buffer.concat([start, part('IHDR', head), data, part('IEND', Buffer.alloc(0))])
}

/** The files a page handed over (`/api/ask/file`), by name. */
const handed: string[] = []
/** What was asked for of the pictures sent, and whether there are any now. */
const picked: string[] = []
/** Whose work is whose now. */
const records = new Map<string, DeskRecord | null>()
const helper = deskHelper()
const asked: { verb: string; task: string; [field: string]: unknown }[] = []
/** What the next press is answered with, where it is not done. */
let refuse: string | null = null
const did = (verb: string, call: { task?: string; was: string }): Promise<Outcome> => {
  asked.push({ verb, task: '', ...call })
  if (refuse !== null) return Promise.resolve({ did: false, rev: call.was, said: refuse })
  if (verb === 'steer')
    records.get(call.task ?? '')?.add({
      kind: 'sent',
      text: (call as { said?: string }).said ?? '',
      images: [],
    })
  return Promise.resolve({ did: true, rev: call.was, said: `${verb}: done` })
}
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...[
    'park',
    'answer',
    'steer',
    'queue',
    'done',
    'stop',
    'close',
    'start',
    'remove',
    'rename',
    'model',
    'thinking',
    'account',
    'place',
    'add',
    'queues',
    'clock',
    'decide',
    'check',
    'overrule',
    'merge',
    'comment',
  ].map((verb) => [verb, (call: { task?: string; was: string }) => did(verb, call)]),
]) as unknown as WebActing

const item = (id: string, label: string, act: MenuItemIn['act'], over: object = {}) => ({
  id,
  label,
  off: null,
  note: null,
  danger: false,
  divider: false,
  act,
  ...over,
})
const MENU: MenuItemIn[] = [
  item('open', 'Open', { kind: 'page', does: 'open' }),
  item('stop', 'Stop agent', { kind: 'verb', verb: 'stop' }),
  item('done', 'Mark finished', { kind: 'verb', verb: 'done' }),
  item('changes', 'Show changes', { kind: 'page', does: 'changes' }, { note: '57 files' }),
  item('rename', 'Rename', { kind: 'type', verb: 'rename', value: 'refill limiter' }),
  item('model', 'Model', {
    kind: 'choose',
    verb: 'model',
    why: null,
    choices: [
      { id: 'big', label: 'The big one', current: true, off: null, note: 'Slow and careful' },
      { id: 'small', label: 'The small one', current: false, off: null, note: null },
      { id: 'old', label: 'The old one', current: false, off: 'not on this account', note: null },
    ],
  }),
  item('thinking', 'Thinking', {
    kind: 'choose',
    verb: 'thinking',
    why: null,
    choices: [
      { id: 'low', label: 'low', current: false, off: null, note: null },
      { id: 'high', label: 'high', current: true, off: null, note: null },
    ],
  }),
  item('account', 'Account', {
    kind: 'choose',
    verb: 'account',
    choices: [],
    why: 'It has one account',
  }),
  item('edit', 'Open in the editor', { kind: 'here' }, { divider: true }),
  item('branch', 'Copy branch', { kind: 'page', does: 'copy-branch' }, { off: 'it has no branch' }),
  item(
    'remove',
    'Remove agent',
    { kind: 'verb', verb: 'remove' },
    {
      divider: true,
      danger: true,
      remove: {
        lines: [
          'Nothing has said it is finished.',
          'Deletes the worktree and branch; the conversation stays.',
        ],
        anyway: true,
        resume: false,
        finish: true,
      },
    },
  ),
]

const held = new Map<string, ReturnType<typeof projector>>()
const streams = new Streams()

async function serve(home: string) {
  const tickets = new Tickets()
  const work = deskWorkOf((task, thread) =>
    thread !== null ? helper : (records.get(task) ?? null),
  )
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams,
    work,
    sentPicture: async (task, wanted) => {
      picked.push(`${task} ${wanted.record} ${wanted.n}-${wanted.at}`)
      // The second is wide, the third is tall and the fourth is gone.
      const is = [pictureOf(800, 500), pictureOf(2400, 300), pictureOf(300, 1600)][wanted.at]
      return is === undefined ? null : { type: 'image/png', bytes: is }
    },
    menus: {
      menu: async () => ({
        items: finishedRemove
          ? MENU.map((one) =>
              one.remove === undefined
                ? one
                : { ...one, remove: { lines: [], anyway: false, resume: false, finish: false } },
            )
          : MENU,
      }),
    },
    readingFor: (reach: Reach) => {
      const made =
        held.get(reach.device) ??
        projector(deskInput({ reach, talk: madeTalk({ busy: tadeBusy }) }), NOW, {
          agent: () => deskAgent(),
        })
      held.set(reach.device, made)
      return made
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
    // What a device hands over with its words (`/api/ask/file`), kept by an id as the laptop keeps one.
    asking: {
      unlocked: () => true,
      ask: async () => ({ did: true, rev: 'r', said: 'asked' }),
      stop: async () => ({ did: true, rev: 'r', said: 'stopped' }),
      keep: async (file) => {
        handed.push(file.name)
        return `${handed.length}`.padStart(24, 'a')
      },
    },
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

/** Whether Remove is a finished agent's, which the window closes without a word. */
let finishedRemove = false
/** Whether Tade is answering, so its composer shows Stop beside the agent's. */
let tadeBusy = false

/** Start over: each agent's record as it is made up. */
function world(): void {
  finishedRemove = false
  tadeBusy = false
  records.clear()
  records.set(WORKING, deskWork({ going: true }))
  records.set(ASKS, deskWork({ question: true }))
  records.set(APPROVE, deskWork())
  asked.length = 0
  refuse = null
}

const LONG: DeskEvent[] = [
  {
    kind: 'sent',
    text: 'Please look at each of these, one after the other. '.repeat(60),
    images: [],
  },
  ...step('Bash', { command: `node scripts/run.mjs ${'--only-this-one '.repeat(40)}` }),
  {
    kind: 'reply',
    message: null,
    text: `It is in \`${'packages/web/src/assets/'.repeat(9)}talk.js\`, whole.`,
    part: null,
  },
  { kind: 'reply', message: null, text: 'A very long answer. '.repeat(900), part: null },
  {
    kind: 'todo',
    whole: true,
    items: Array.from({ length: 24 }, (_, n) => ({
      id: `${n}`,
      text: `Look at part ${n} ${n === 2 ? 'and everything it names, one after the other, and write down what each does. '.repeat(4) : ''}`,
      state: n < 2 ? 'done' : n === 2 ? 'doing' : 'waiting',
    })),
  },
]

const menusOnly = process.argv.includes('--menus-only')
const confirmsOnly = process.argv.includes('--confirms')

const LOOKS: {
  name: string
  path: string
  before?(): void
  does?(page: Page): Promise<void>
}[] = [
  { name: 'agent', path: WORKING },
  {
    name: 'agent-top',
    path: WORKING,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.work-scroll').scrollTop = 0`)
    },
  },
  {
    name: 'agent-open',
    path: WORKING,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.work-scroll').scrollTop = 0`)
      await page.waitForTimeout(200)
      await press(page, '.ti-thought summary')
      await press(page, '.ti-calls .steps > summary')
      await page.evaluate(`document.querySelector('.ti-calls .ui-call-press')?.click()`)
      await page.waitForTimeout(200)
    },
  },
  {
    name: 'agent-helper',
    path: WORKING,
    does: async (page) => {
      await press(page, '.helper > summary')
      await page.waitForTimeout(400)
      await page.evaluate(`document.querySelector('.helper').scrollIntoView({ block: 'center' })`)
      await page.waitForTimeout(200)
    },
  },
  { name: 'agent-todo', path: WORKING, does: (page) => press(page, '.todo > summary') },
  // What is known of it opens from its state on a laptop, and its chevron on a phone.
  {
    name: 'agent-about',
    path: WORKING,
    does: async (page) => {
      await page.evaluate(
        `[...document.querySelectorAll('.head-state, .about-toggle')].find((one) => one.checkVisibility())?.click()`,
      )
      await page.waitForTimeout(250)
    },
  },
  { name: 'agent-asks', path: ASKS },
  { name: 'agent-approve', path: APPROVE },
  {
    name: 'agent-find',
    path: WORKING,
    does: async (page) => {
      await page.keyboard.press('s')
      await page.fill('.wfind input', 'retry')
      await page.waitForTimeout(700)
    },
  },
  {
    name: 'agent-found',
    path: WORKING,
    does: async (page) => {
      await page.keyboard.press('s')
      await page.fill('.wfind input', 'duplex')
      await page.waitForTimeout(700)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(500)
    },
  },
  {
    name: 'agent-menu',
    path: WORKING,
    does: async (page) => {
      await page.keyboard.press('m')
      await page.waitForSelector('.agent-actions .action-row')
    },
  },
  {
    name: 'agent-model',
    path: WORKING,
    does: async (page) => {
      await page.keyboard.press('m')
      await page.click('.agent-actions .action-label:text-is("Model")')
      await page.waitForSelector('.wmenu[open]')
    },
  },
  // The questions that remain: the Remove panel of an unfinished agent, and a final press's confirm.
  {
    name: 'confirm-remove',
    path: WORKING,
    does: async (page) => {
      await page.keyboard.press('m')
      await page.click('.agent-actions .action-label:text-is("Remove agent")')
      await page.waitForSelector('.over.confirm[open]')
      await page.waitForTimeout(250)
    },
  },
  // A finished agent with nothing to lose goes in one press, as the window's `×`: a toast with Undo.
  {
    name: 'confirm-undo',
    path: WORKING,
    before: () => {
      finishedRemove = true
    },
    does: async (page) => {
      await page.keyboard.press('m')
      await page.click('.agent-actions .action-label:text-is("Remove agent")')
      await page.waitForSelector('.toast:not([hidden])')
      // The menu hands the focus back to its press, whose tooltip is the keyboard's, not this look's.
      await page.evaluate(`document.activeElement?.blur()`)
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'agent-long',
    path: WORKING,
    before: () => records.set(WORKING, new DeskRecord('l', LONG)),
    does: async (page) => {
      await press(page, '.todo > summary')
      await page.evaluate(`document.querySelector('.work-scroll').scrollTop = 0`)
      await page.waitForTimeout(200)
    },
  },
  { name: 'agent-none', path: WORKING, before: () => records.set(WORKING, null) },
  {
    name: 'agent-untold',
    path: WORKING,
    before: () => {
      const none = new DeskRecord('n')
      none.can = {
        messages: 'this agent says nothing of its own work',
        helpers: 'this agent does not say what its helpers do',
      }
      records.set(WORKING, none)
    },
  },
]

async function press(page: Page, selector: string): Promise<void> {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`)
  await page.waitForTimeout(250)
}

/** The answers of a question that are seen whole, with nothing over them. */
const WHOLE = `[...document.querySelectorAll('.decide .opt')].filter((one) => {
  const r = one.getBoundingClientRect()
  const at = (y) => one.contains(document.elementFromPoint(r.left + r.width / 2, y))
  return at(r.top + 2) && at(r.bottom - 2)
}).length`
const OFF_FOOT = `(() => { const one = document.querySelector('.work-scroll'); return one.scrollHeight - one.scrollTop - one.clientHeight })()`
const off = async (page: Page) => Number(await page.evaluate(OFF_FOOT))
const top = async (page: Page) =>
  Number(await page.evaluate(`document.querySelector('.work-scroll').scrollTop`))

async function open(
  made: Engine,
  origin: string,
  state: object,
  size: Size = SIZES[6],
  path = WORKING,
) {
  const context = await contextOf(made, size, false, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  await page.goto(`${origin}/?t=${path}`)
  await page.waitForSelector('.work .ti-you', { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(400)
  return { context, page, noise }
}

async function looked(
  made: Engine,
  origin: string,
  state: object,
  size: Size,
  dark: boolean,
): Promise<void> {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  for (const look of LOOKS) {
    if (ONLY.looks.length > 0 && !ONLY.looks.includes(look.name)) continue
    if (menusOnly && !['agent-menu', 'agent-model'].includes(look.name)) continue
    if (confirmsOnly && !look.name.startsWith('confirm-')) continue
    const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
    try {
      world()
      look.before?.()
      await page.goto(`${origin}/?t=${look.path}`)
      await page.waitForSelector('.pane .mh:not([hidden])', { timeout: 8_000 })
      await page.waitForTimeout(700)
      if (look.before === undefined) {
        const far = await off(page)
        note('opens at the newest', where, far < 3, `${far} px from the foot`)
      }
      if (look.name === 'agent' && size.name === 'phone-side') {
        const high = Number(await page.evaluate(`document.querySelector('.work').clientHeight`))
        note('half', where, high >= size.height / 2, `its work is ${high} of ${size.height}px`)
      }
      await look.does?.(page)
      if (look.name === 'agent-menu') {
        const measured = (await page.evaluate(`(() => {
          const menu = document.querySelector('.agent-actions[open]');
          const from = document.querySelector('[aria-expanded="true"][aria-haspopup="menu"]');
          const a = menu.getBoundingClientRect();
          const b = from.getBoundingClientRect();
          const inside = a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight;
          const sheet = menu.matches(':modal');
          const near = Math.min(Math.abs(a.top - b.bottom), Math.abs(a.bottom - b.top)) <= 5;
          return { inside, sheet, near, atFoot: Math.abs(a.bottom - innerHeight) <= 1 };
        })()`)) as { inside: boolean; sheet: boolean; near: boolean; atFoot: boolean }
        const phone = size.width <= 720
        note(
          'fits',
          where,
          measured.inside && measured.sheet === phone && (phone ? measured.atFoot : measured.near),
          JSON.stringify(measured),
        )
      }
      if (look.name === 'agent') await laned(page, where)
      if (look.name === 'agent-asks') {
        const whole = Number(await page.evaluate(WHOLE))
        note('answers', where, whole >= 2, `${whole} answers whole`)
      }
      if (look.name === 'agent-todo' && size.name === 'duo-small-tab') {
        const todo = (await page.evaluate(`(() => {
          const list = document.querySelector('.todo-list');
          const more = document.querySelector('.todo-more');
          return {
            overflow: getComputedStyle(list).overflowY,
            client: list.clientHeight,
            scroll: list.scrollHeight,
            more: more?.checkVisibility() ? more.textContent : '',
          };
        })()`)) as { overflow: string; client: number; scroll: number; more: string }
        note(
          'to-do list',
          where,
          todo.overflow === 'auto' && todo.scroll > todo.client && todo.more === 'More below',
          JSON.stringify(todo),
        )
        const end = (await page.evaluate(`(() => {
          const list = document.querySelector('.todo-list');
          const more = document.querySelector('.todo-more');
          list.scrollTop = list.scrollHeight;
          list.dispatchEvent(new Event('scroll'));
          return { top: list.scrollTop, hidden: more.hidden };
        })()`)) as { top: number; hidden: boolean }
        note('to-do list scrolls', where, end.top > 0 && end.hidden, JSON.stringify(end))
        await page.evaluate(`(() => {
          const list = document.querySelector('.todo-list');
          list.scrollTop = 0;
          list.dispatchEvent(new Event('scroll'));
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
      await named(page, where)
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

/**
 * The sizes an agent's head was drawn a letter a line at (26 Dec, a landscape
 * tablet with the agents beside it): with the list open, the pane is as narrow
 * as a phone's, and the head is one line or the line over the work.
 */
const HEADS = [
  { name: 'tablet-side', width: 1000, height: 703, touch: true, insets: [0, 0, 0, 0] },
  { name: 'tablet-side-low', width: 1000, height: 667, touch: true, insets: [0, 0, 0, 0] },
  { name: 'ipad-side', width: 1180, height: 820, touch: true, insets: [0, 0, 0, 0] },
  { name: 'ipad', width: 820, height: 1180, touch: true, insets: [0, 0, 0, 0] },
  { name: 'ipad-mini', width: 768, height: 1024, touch: true, insets: [0, 0, 0, 0] },
  { name: 'ipad-pro', width: 834, height: 1194, touch: true, insets: [0, 0, 0, 0] },
  { name: 'phone-max-side', width: 932, height: 430, touch: true, insets: [0, 59, 21, 59] },
  ...SIZES,
] as const

/** The title's lines, the head's height, and whether Stop and the work are where they should be. */
const HEAD = `(() => {
  const pane = document.querySelector('.pane');
  const title = [...pane.querySelectorAll('h2')].find((one) => one.checkVisibility());
  const line = parseFloat(getComputedStyle(title).lineHeight);
  const t = title.getBoundingClientRect();
  const top = pane.querySelector('.wtop');
  const head = top.classList.contains('is-line') ? top : pane.querySelector('.mh');
  const stop = [...pane.querySelectorAll('.head-primary, .acts .btn')].find((one) => one.checkVisibility());
  const s = stop?.getBoundingClientRect();
  const p = pane.getBoundingClientRect();
  const over = s !== undefined && s.left < t.right && t.left < s.right && s.top < t.bottom && t.top < s.bottom;
  return {
    lines: Math.round(t.height / line),
    wide: Math.round(t.width),
    head: Math.round(head.getBoundingClientRect().height),
    work: Math.round(pane.querySelector('.work').getBoundingClientRect().height),
    stop: s === undefined ? 'none' : over ? 'over the title' : s.right > p.right + 1 ? 'outside the pane' : 'clear',
  };
})()`

/** One line of title, a head of at most three rows, Stop clear of it, and the work under it. */
async function headed(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of HEADS) {
    world()
    const where = `head @ ${size.name}`
    const context = await contextOf(made, size as Size, true, state)
    try {
      const page = await context.newPage()
      // The agents beside it, as they are wherever there is room for them.
      await page.goto(`${origin}/?v=agents&t=${WORKING}`)
      await page.waitForSelector('.pane .mh:not([hidden])', { timeout: 8_000 })
      await page.waitForTimeout(500)
      const m = (await page.evaluate(HEAD)) as {
        lines: number
        wide: number
        head: number
        work: number
        stop: string
      }
      const ok =
        m.lines === 1 && m.wide >= 48 && m.head <= 160 && m.work >= 120 && m.stop === 'clear'
      note('head', where, ok, JSON.stringify(m))
      if (shots !== null) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({ path: join(shots, `head-${size.name}.png`) })
      }
    } catch (problem) {
      note('head', where, false, said(problem))
    }
    await context.close()
  }
}

/**
 * Its work as its lane draws it (`draw.ts`): a white `●` before each thing it
 * said, its steps' grey line indented to the words under it, and what it does
 * now the last row of its work, just over the box, as `⋮ Thinking · 1m 10s` in
 * amber, its `⋮` three dots — never the head's pill, which says only its state's word.
 */
const LANED = `(() => {
  const pane = document.querySelector('.pane');
  const said = [...pane.querySelectorAll('.ti-reply .say-it > .said')].filter((one) => one.checkVisibility());
  const dot = (one) => getComputedStyle(one, '::before');
  // On its first line, whatever comes after it: a list under the words once drew it beside the list.
  const first = (one) => Math.abs(one.getBoundingClientRect().top - (one.firstElementChild ?? one).getBoundingClientRect().top) < 2;
  const range = document.createRange();
  const onTop = (one) => { range.selectNodeContents(one); const box = range.getClientRects()[0]; return box !== undefined && first(one) };
  const dots = said.filter((one) => dot(one).content === '"●"' && dot(one).color === getComputedStyle(one).color && dot(one).float === 'left' && onTop(one)).length;
  const words = said[0]?.getBoundingClientRect().left ?? 0;
  const fold = [...pane.querySelectorAll('.ti-calls .steps.fold > summary')].find((one) => one.checkVisibility());
  const indent = fold === undefined ? null : Math.round(fold.getBoundingClientRect().left - words);
  const grey = fold === undefined ? null : getComputedStyle(fold).color !== getComputedStyle(said[0]).color;
  const items = [...pane.querySelectorAll('.work .tlist > .ti')].filter((one) => one.checkVisibility());
  const doing = pane.querySelector('.ti-doing');
  const last = items.at(-1) === doing;
  const mark = doing?.querySelector('.doing-mark').textContent ?? null;
  const scroll = pane.querySelector('.work-scroll').getBoundingClientRect();
  const box = pane.querySelector('.dock .composer').getBoundingClientRect();
  const d = doing?.getBoundingClientRect();
  const over = d !== undefined && d.bottom <= scroll.bottom + 1 && d.bottom <= box.top;
  const pill = pane.querySelector('.head-state')?.textContent ?? '';
  const mono = getComputedStyle(pane.querySelector('.work-scroll')).fontFamily.startsWith('Plex');
  const writing = pane.querySelector('.dock .composer > .talk-row') !== null;
  return { said: said.length, dots, indent, grey, last, mark, over, pill, mono, writing };
})()`

async function laned(page: Page, where: string): Promise<void> {
  const m = (await page.evaluate(LANED)) as {
    said: number
    dots: number
    indent: number | null
    grey: boolean | null
    last: boolean
    mark: string | null
    over: boolean
    pill: string
    mono: boolean
    writing: boolean
  }
  const ok =
    m.said > 0 &&
    m.dots === m.said &&
    m.indent === 0 &&
    m.grey === true &&
    m.last &&
    m.mark === '' &&
    m.over &&
    !/ · \d/.test(m.pill) &&
    m.mono &&
    m.writing
  note('as its lane', where, ok, JSON.stringify(m))
  await marked(page, where)
}

/**
 * The live line's `⋮` reads as plainly as the words beside it: three dots as
 * tall together as the label's capitals, each as thick as its strokes, in the
 * label's own colour and at least 3:1 on the ground, as a mark must be, standing
 * on the label's line. The face once drew it a hairline, and a phone in the
 * light could not see it.
 */
const MARKED = `(() => {
  const doing = document.querySelector('.pane .ti-doing .doing');
  const label = doing.querySelector('.doing-what');
  const mark = doing.querySelector('.doing-mark');
  const drawn = getComputedStyle(mark);
  // Three dots of its own colour, a 0.29em tile down a box 0.78em high.
  const three = drawn.backgroundImage.startsWith('radial-gradient') && Math.round(parseFloat(drawn.height) / parseFloat(drawn.backgroundSize.split(' ')[1])) === 3;
  const box = mark.getBoundingClientRect();
  const style = getComputedStyle(label);
  const pen = document.createElement('canvas').getContext('2d');
  pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
  const cap = pen.measureText('T').actualBoundingBoxAscent;
  const bar = pen.measureText('|');
  const stroke = bar.actualBoundingBoxRight + bar.actualBoundingBoxLeft;
  const tall = box.height;
  // Where the label's first line is: the foot of an empty inline box at its start.
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0';
  label.prepend(probe);
  const line = probe.getBoundingClientRect().bottom;
  probe.remove();
  const sits = +(box.bottom - line).toFixed(1);
  // Each dot is solid to 90% of the box's width.
  const thick = box.width * 0.9;
  const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 4).map(Number);
  let ground = doing;
  while (ground && (rgb(getComputedStyle(ground).backgroundColor)[3] ?? 1) === 0) ground = ground.parentElement;
  const lum = (c) => { const [r, g, b] = rgb(c).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) };
  const fill = drawn.color;
  const back = getComputedStyle(ground ?? document.body).backgroundColor;
  return { cap: +cap.toFixed(1), tall: +tall.toFixed(1), stroke: +stroke.toFixed(1), thick: +thick.toFixed(1), fill, color: style.color, contrast: +ratio(fill, back).toFixed(2), label: +ratio(style.color, back).toFixed(2), sits, three };
})()`

async function marked(page: Page, where: string): Promise<void> {
  const m = (await page.evaluate(MARKED)) as {
    cap: number
    tall: number
    stroke: number
    thick: number
    fill: string
    color: string
    contrast: number
    label: number
    sits: number
    three: boolean
  }
  const ok =
    m.tall >= m.cap &&
    m.thick >= m.stroke &&
    m.fill === m.color &&
    m.contrast >= m.label &&
    m.contrast >= 3 &&
    Math.abs(m.sits) <= 2 &&
    m.three
  note('its mark', where, ok, JSON.stringify(m))
}

/** Every press has a name, and every id is one thing's. */
async function named(page: Page, where: string): Promise<void> {
  const bad = (await page.evaluate(
    `[...[...document.querySelectorAll('button, a, input, textarea, [role=region]')].filter((one) => one.checkVisibility() && !(one.getAttribute('aria-label') || one.textContent.trim())).map((one) => one.outerHTML.slice(0, 80)), ...[...document.querySelectorAll('[id]')].map((one) => one.id).filter((id, at, all) => all.indexOf(id) !== at)]`,
  )) as string[]
  note('named', where, bad.length === 0, bad.slice(0, 3).join('; ') || 'every press has a name')
}

const reply = (text: string, n: number, end = false): DeskEvent => ({
  kind: 'reply',
  message: 'live',
  text,
  part: { from: n, end },
})

/** Section 5 of the design: the list never lets go of the bottom while words arrive. */
async function written(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[6], SIZES[0]]) {
    world()
    const record = longWork(30)
    records.set(WORKING, record)
    const { context, page, noise } = await open(made, origin, state, size)
    let worst = 0
    let first = 0
    const words = 'The **retry loop** gives up after three tries, and says so. '
    const from = Date.now()
    for (let n = 0; n < 24; n += 1) {
      record.add(reply(words, n * words.length))
      if (n % 6 === 5) record.add(...step('Read', { file_path: `src/later-${n}.ts` }))
      await page.waitForTimeout(80)
      worst = Math.max(worst, await off(page))
      if (first === 0) {
        const drawn = await page.evaluate(
          `document.querySelector('.work').textContent.includes('gives up after three')`,
        )
        if (drawn === true) first = Date.now() - from
      }
    }
    note('stays at the foot', size.name, worst < 3, `${worst} px off it at worst`)
    note('live words', size.name, first > 0 && first < 1_500, `the first drawn after ${first} ms`)
    const pressed = await page.evaluate(`document.querySelector('.work .latest').hidden`)
    note('no press while there', size.name, pressed === true, 'no press down at the foot')
    note('quiet', `written ${size.name}`, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** Section 5 of the design: a slow swipe up is never pulled back. */
async function swiped(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const record = longWork(40)
  records.set(WORKING, record)
  const { context, page } = await open(made, origin, state, SIZES[0])
  const hand = await context.newCDPSession(page)
  const touch = (type: string, y: number) =>
    hand.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: 190, y }],
    })
  // On the work itself, wherever the head above it ends: a thumb on the head scrolls nothing.
  const start =
    Math.round(
      Number(
        await page.evaluate(`document.querySelector('.work-scroll').getBoundingClientRect().top`),
      ),
    ) + 20
  await touch('touchStart', start)
  // What the reader sees move, not scrollTop: a long list measures what it only
  // guessed as it is drawn and puts scrollTop wherever keeps the line in view still.
  // Each step, how far the line at the top of the work went down the screen.
  const went = async () =>
    Number(
      await page.evaluate(`(() => {
        const box = document.querySelector('.work-scroll').getBoundingClientRect()
        const was = globalThis.seenLine
        const by = was?.isConnected ? was.getBoundingClientRect().top - globalThis.seenAt : 0
        const one = [...document.querySelectorAll('.work .ti')].find((x) => x.getBoundingClientRect().bottom > box.top + 5)
        globalThis.seenLine = one
        globalThis.seenAt = one?.getBoundingClientRect().top ?? 0
        return by
      })()`),
    )
  await went()
  let back = 0
  let moved = 0
  for (let n = 1; n <= 60; n += 1) {
    await touch('touchMove', start + n * 4)
    if (n % 3 === 0) record.add(reply('words that keep arriving while somebody reads. ', n * 16))
    await page.waitForTimeout(16)
    const by = await went()
    if (n > 8) back = Math.max(back, -by)
    moved += by
  }
  await touch('touchEnd', 0)
  await page.waitForTimeout(400)
  const after = await went()
  note(
    'a slow swipe up',
    'phone',
    back <= 1 && after >= -1 && moved > 100,
    `moved up ${Math.round(moved)} px, back ${Math.round(back)} at worst, ${Math.round(-after)} after`,
  )
  const words = await page.evaluate(`document.querySelector('.work .latest').textContent`)
  note('new below', 'phone', words === 'New below', String(words))
  await page.click('.work .latest')
  await page.waitForTimeout(300)
  note('and it goes there', 'phone', (await off(page)) < 3, `${await off(page)} px from the foot`)
  await context.close()
}

/** Reading back to the first word, with nothing moving under the reader. */
async function readBack(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const record = longWork(220)
  records.set(WORKING, record)
  const { context, page, noise } = await open(made, origin, state)
  await page.mouse.move(1_100, 450)
  for (let n = 0; n < 160; n += 1) {
    await page.mouse.wheel(0, -2_400)
    await page.waitForTimeout(50)
    const said = String(
      await page.evaluate(`document.querySelector('.work .ti-top')?.textContent ?? ''`),
    )
    if (said.includes('starts here') && (await top(page)) < 1) break
  }
  const first = String(
    await page.evaluate(`document.querySelector('.work .ti-you')?.textContent ?? ''`),
  )
  note('reads back to the first', 'desk', first.includes('Round 0:'), first.slice(0, 60))
  const size = Number(await page.evaluate(`document.querySelectorAll('.work .ti').length`))
  note('few on the page', 'desk', size < 90, `${size} lines of it are on the page`)
  await page.mouse.wheel(0, 3_000)
  await page.waitForTimeout(300)
  const place = `(() => { const box = document.querySelector('.work-scroll').getBoundingClientRect(); const one = [...document.querySelectorAll('.work .ti')].find((x) => x.getBoundingClientRect().bottom > box.top + 5); return one.textContent.slice(0, 40) + '@' + Math.round(one.getBoundingClientRect().top) })()`
  // Once the wheel has stopped moving it: read before then, its own last frames were counted.
  let before = await page.evaluate(place)
  for (let n = 0, still = 0; n < 30 && still < 2; n += 1) {
    await page.waitForTimeout(100)
    const now = await page.evaluate(place)
    still = now === before ? still + 1 : 0
    before = now
  }
  for (let n = 0; n < 6; n += 1) {
    record.add(reply('more of it, said while somebody reads. ', n * 40))
    await page.waitForTimeout(80)
  }
  const after = await page.evaluate(place)
  note('nothing moves', 'desk', before === after, `${String(before)} then ${String(after)}`)
  note('quiet', 'read back', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** Something far back: found, opened where it is, read on from, and back to the newest. */
async function found(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const record = longWork(220)
  records.set(WORKING, record)
  const { context, page, noise } = await open(made, origin, state)
  await page.keyboard.press('s')
  await page.fill('.wfind input', 'the lighthouse')
  await page.waitForSelector('.whit', { timeout: 8_000 })
  await page.waitForTimeout(500)
  const many = Number(await page.evaluate(`document.querySelectorAll('.whit').length`))
  note('finds it', 'desk', many === 1, `${many} found`)
  await page.click('.whit')
  await page.waitForTimeout(700)
  const seen = await page.evaluate(
    `(() => { const box = document.querySelector('.work-scroll').getBoundingClientRect(); const one = [...document.querySelectorAll('.work .ti-reply')].find((x) => x.textContent.includes('lighthouse')); if (one === undefined) return 'not drawn'; const at = one.getBoundingClientRect(); return at.top >= box.top && at.bottom <= box.bottom ? 'on the screen' : 'off the screen' })()`,
  )
  note('opens it', 'desk', seen === 'on the screen', String(seen))
  // Read on from there to the newest, with nothing missing on the way.
  await page.mouse.move(1_100, 500)
  for (let n = 0; n < 200; n += 1) {
    await page.mouse.wheel(0, 2_400)
    await page.waitForTimeout(40)
    const last = String(
      await page.evaluate(
        `[...document.querySelectorAll('.work .ti-reply')].at(-1)?.textContent ?? ''`,
      ),
    )
    if (last.includes('Answer 219.') && (await off(page)) < 3) break
  }
  const end = String(
    await page.evaluate(
      `[...document.querySelectorAll('.work .ti-reply')].at(-1)?.textContent ?? ''`,
    ),
  )
  note('reads on to the newest', 'desk', end.includes('Answer 219.'), end.slice(0, 40))
  record.add(reply('And here is a new one.', 0))
  await page.waitForTimeout(400)
  const live = await page.evaluate(
    `document.querySelector('.work').textContent.includes('And here is a new one.')`,
  )
  note('follows again', 'desk', live === true, 'a new word is drawn')
  // Found again, and back at one press.
  await page.fill('.wfind input', 'Round 3:')
  await page.waitForSelector('.whit', { timeout: 8_000 })
  await page.click('.whit')
  await page.waitForTimeout(600)
  await page.click('.work .latest')
  await page.waitForTimeout(700)
  const back = await off(page)
  const newest = await page.evaluate(
    `document.querySelector('.work').textContent.includes('And here is a new one.')`,
  )
  note('back at one press', 'desk', back < 3 && newest === true, `${back} px from the foot`)
  await page.keyboard.press('Escape')
  note('quiet', 'found', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** Pictures sent to it: drawn where they can be, named where not, and never asked for by a path. */
async function pictures(
  made: Engine,
  origin: string,
  state: object,
  sizes: readonly Size[] = SIZES,
): Promise<void> {
  for (const size of sizes) {
    world()
    picked.length = 0
    const images = ['one', 'wide', 'tall', 'gone'].map((name) => `/home/you/shots/${name}.png`)
    const said: DeskEvent[] = [
      { kind: 'sent', text: 'It looks like this now.', images: [...images, 'picture'] },
      { kind: 'reply', message: null, text: 'I see it.', part: null },
    ]
    records.set(WORKING, new DeskRecord('pics', said))
    const { context, page, noise } = await open(made, origin, state, size)
    const where = `pictures ${size.name}`
    await page.waitForTimeout(600)
    const drawn = (await page.evaluate(`(() => {
      const you = document.querySelector('.work .you')
      const room = document.querySelector('.work-scroll').getBoundingClientRect()
      return {
        drawn: [...you.querySelectorAll('img')].map((one) => one.naturalWidth).join(' '),
        wide: [...you.querySelectorAll('.pic, .file')].every((one) => {
          const at = one.getBoundingClientRect()
          return at.left >= room.left && at.right <= room.right + 0.5
        }),
        names: [...you.querySelectorAll('.file, .pic .quiet')].map((one) => one.textContent).join(', '),
        leads: [...you.querySelectorAll('a')].map((one) => one.getAttribute('href')).join(' '),
      }
    })()`)) as Record<string, string>
    note('drawn', where, drawn.drawn === '800 2400 300', drawn.drawn ?? '')
    note('in the room', where, Boolean(drawn.wide), 'nothing wider than the conversation')
    note('named', where, drawn.names === '…/gone.png, A picture', drawn.names ?? '')
    note('no path', where, !`${drawn.leads}${picked}`.includes('shots'), drawn.leads ?? '')
    note('once each', where, picked.length === 4, picked.join(', '))
    await measured(page, size, where)
    await uncut(page, where)
    await spoken(page, where)
    if (shots !== null) await page.screenshot({ path: join(shots, `pictures-${size.name}.png`) })
    // The one that is gone is an answer the browser writes down by itself.
    const real = noise.filter((one) => !one.includes('404'))
    note('quiet', where, real.length === 0, real.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** A picture picked with the clip beside its box: shown as a thumbnail, handed over, and steered by id. */
async function attached(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    world()
    handed.length = 0
    asked.length = 0
    const { context, page, noise } = await open(made, origin, state, size)
    const where = `attached ${size.name}`
    await page.waitForSelector('.pane .dock .talk-clip', { timeout: 8_000 })
    // Nothing of what picks one is read until the clip is pressed (`box-clip.js`).
    const before = await page.evaluate(
      `document.querySelector('.pane .dock input[type=file]') === null`,
    )
    note('lazy', where, before === true, 'no picker before the clip is pressed')
    await page.click('.pane .dock .talk-clip')
    await page.waitForSelector('.pane .dock input[type=file]', {
      state: 'attached',
      timeout: 8_000,
    })
    await page.setInputFiles('.pane .dock input[type=file]', [
      { name: 'clipped-header.png', mimeType: 'image/png', buffer: pictureOf(800, 500) },
    ])
    await page.waitForSelector('.pane .dock .box-files .chip img', { timeout: 8_000 })
    await page.fill('.pane .dock textarea', 'the header still clips on a phone, see this')
    if (shots !== null) await page.screenshot({ path: join(shots, `attached-${size.name}.png`) })
    await page.click('.pane .dock .send')
    await page.waitForTimeout(800)
    const steer = asked.find((one) => one.verb === 'steer')
    note('handed', where, handed.join() === 'clipped-header.png', handed.join() || 'nothing handed')
    note(
      'steered with it',
      where,
      Array.isArray(steer?.files) && (steer.files as string[]).length === 1,
      JSON.stringify(steer?.files ?? null),
    )
    const gone = await page.evaluate(`document.querySelector('.pane .dock .box-files').hidden`)
    note('gone with the words', where, gone === true, 'the strip is empty again')
    await measured(page, size, where)
    const real = noise.filter((one) => !one.includes('404'))
    note('quiet', where, real.length === 0, real.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** A message: sent, kept where it did not go, and never sent twice. */
async function sent(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await open(made, origin, state)
  const steers = () => asked.filter((one) => one.verb === 'steer')
  await page.keyboard.press('r')
  await page.keyboard.type('first one')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(600)
  const drawn = Number(
    await page.evaluate(
      `[...document.querySelectorAll('.work .you')].filter((one) => one.textContent.includes('first one')).length`,
    ),
  )
  note(
    'sent',
    'desk',
    steers().length === 1 && drawn === 1,
    `${steers().length} sent, drawn ${drawn}`,
  )
  // Typed and not sent: there when this agent is opened again.
  await page.keyboard.type('half a thou')
  await page.keyboard.press('Escape')
  // Another agent and back, within the page: the Inbox lists only what waits on
  // you, so a working agent is reached by its address rather than by a row.
  const visit = (task: string) =>
    page.evaluate(
      `history.pushState(null, '', '/?t=${task}'); dispatchEvent(new PopStateEvent('popstate'))`,
    )
  await visit('parcel-api/webhook-retries')
  await page.waitForTimeout(400)
  const other = await page.evaluate(`document.querySelector('.pane .dock textarea').value`)
  await visit(WORKING)
  await page.waitForTimeout(400)
  const mine = await page.evaluate(`document.querySelector('.pane .dock textarea').value`)
  note(
    'a draft each',
    'desk',
    other === '' && mine === 'half a thou',
    `${String(other)}|${String(mine)}`,
  )
  // No signal: the words stay, and the same press again is the same message.
  await context.setOffline(true)
  await page.keyboard.press('r')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const still = await page.evaluate(`document.querySelector('.pane .dock textarea').value`)
  await context.setOffline(false)
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(800)
  note(
    'kept with no signal',
    'desk',
    still === 'half a thou' && steers().length === 2,
    `${String(still)}; ${steers().length} sent`,
  )
  // Refused: it says why, and the words stay.
  refuse = 'It is not running now'
  await page.keyboard.type('once more')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const why = String(await page.evaluate(`document.querySelector('.pane .dock').textContent`))
  const left = await page.evaluate(`document.querySelector('.pane .dock textarea').value`)
  note(
    'refused',
    'desk',
    left === 'once more' && why.includes('not running'),
    `${String(left)}: ${why.slice(0, 80)}`,
  )
  await page.keyboard.press('Escape')
  refuse = null
  // The menu: a model, a name, and one that asks again.
  await page.keyboard.press('m')
  await page.waitForTimeout(400)
  const pick = (words: string) => {
    const label = JSON.stringify(words)
    return page.click(
      `.agent-actions .action-label:text-is(${label}), :is(.wmenu, .confirm)[open] .btn .btn-words:text-is(${label})`,
    )
  }
  await pick('Thinking')
  await page.waitForTimeout(150)
  await pick('low')
  await page.waitForTimeout(400)
  note('thinking', 'desk', asked.at(-1)?.level === 'low', JSON.stringify(asked.at(-1)))
  await page.keyboard.press('m')
  await page.waitForTimeout(400)
  await pick('Rename')
  await page.waitForTimeout(150)
  await page.fill('.wmenu input', 'the limiter')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  note('rename', 'desk', asked.at(-1)?.title === 'the limiter', JSON.stringify(asked.at(-1)))
  await page.keyboard.press('m')
  await page.waitForTimeout(400)
  await pick('Remove agent')
  await page.waitForTimeout(200)
  const once = asked.at(-1)?.verb
  await pick('Remove anyway')
  await page.waitForTimeout(400)
  note(
    'asks twice',
    'desk',
    once !== 'remove' && asked.at(-1)?.verb === 'remove',
    `${once}, ${asked.at(-1)?.verb}`,
  )
  // With no signal the browser says so itself.
  const loud = noise.filter(
    (one) => !/ERR_INTERNET_DISCONNECTED|status of 4|Failed to load/.test(one),
  )
  note('quiet', 'sent', loud.length === 0, loud.join('; ') || 'nothing thrown')
  await context.close()
}

const KEPT = `(localStorage.getItem('tade.next.unsent') ?? 'nothing')`
const BOX = `document.querySelector('.pane .dock textarea').value`
/** What is said at the message box, where it can be seen. */
const SAID = `[...document.querySelectorAll('.pane .dock .came')].filter((one) => one.checkVisibility()).map((one) => one.textContent).join(' ')`
/** Whether closing the page now would ask first. */
const WARNS = `(() => { const one = new Event('beforeunload', { cancelable: true }); dispatchEvent(one); return one.defaultPrevented })()`

/** What was typed to an agent, with the page closed and opened again. */
async function unsent(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of SIZES) {
    world()
    const { context, page, noise } = await open(made, origin, state, size)
    const where = `unsent ${size.name}`
    const says = async (check: string, body: string, ok: (said: string) => boolean) => {
      const said = String(await page.evaluate(body))
      note(check, where, ok(said), said.slice(0, 160))
    }
    const again = async (path = WORKING) => {
      await page.goto(`${origin}/?t=${path}`)
      await page.waitForSelector('.work .ti-you', { state: 'attached', timeout: 8_000 })
      await page.waitForTimeout(400)
    }
    const shaped = async (name: string) => {
      await measured(page, size, `${where} ${name}`)
      await uncut(page, `${where} ${name}`)
      if (shots !== null) await page.screenshot({ path: join(shots, `${name}-${size.name}.png`) })
    }
    const box = '.pane .dock textarea'
    await page.fill(box, 'half a thought')
    await says('no warning', WARNS, (said) => said === 'false')
    await again(APPROVE)
    await says('not another agent’s', BOX, (said) => said === '')
    await again()
    await says('it is back', BOX, (said) => said === 'half a thought')
    await shaped('unsent-draft')
    await page.fill(box, '')
    await says('cleared', KEPT, (said) => said === 'nothing')
    // Something in between answered, or nobody did: it may have been sent.
    let cut = ''
    const keys: string[] = []
    await context.route('**/api/act/steer', async (route) => {
      const real = route as unknown as {
        request(): { postDataJSON(): { key: string } }
        abort(): Promise<void>
        continue(): Promise<void>
      }
      keys.push(real.request().postDataJSON().key)
      if (cut === '') await real.continue()
      else if (cut === 'nothing') await real.abort()
      else await route.fulfill({ status: 502, body: '<h1>Bad gateway</h1>' })
    })
    for (const came of ['proxy', 'nothing']) {
      const before = asked.length
      const words = `was this sent, ${came}?`
      cut = came
      keys.length = 0
      await page.fill(box, words)
      await page.click('.pane .dock .send')
      await page.waitForTimeout(500)
      await says(`${came}: says it may have gone`, SAID, (said) =>
        said.includes('may have been sent already'),
      )
      await says(`${came}: the words stay`, BOX, (said) => said === words)
      await says(`${came}: and are kept`, KEPT, (said) => said.includes(words))
      await shaped(`unsent-${came}`)
      await again()
      await page.waitForTimeout(800)
      note(`${came}: not by itself`, where, keys.length === 1, `${keys.length} sent`)
      await says(`${came}: the words are back`, BOX, (said) => said === words)
      await says(`${came}: still says so`, SAID, (said) =>
        said.includes('may have been sent already'),
      )
      await shaped(`unsent-maybe-${came}`)
      cut = ''
      await page.click('.pane .dock .send')
      await page.waitForTimeout(700)
      note(`${came}: on a press`, where, asked.length === before + 1, `${asked.length - before}`)
      const same = keys.length === 2 && keys[0] === keys[1]
      note(`${came}: the same message`, where, same, keys.join(', '))
      await says(`${came}: and is gone`, KEPT, (said) => said === 'nothing')
    }
    const real = noise.filter((one) => !one.includes('Failed to load'))
    note('quiet', where, real.length === 0, real.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** The other words of a question, with another agent opened and the page closed. */
async function unsentAnswer(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of SIZES) {
    world()
    const asking = { ask: '', short: '', many: true, options: [{ label: 'This', about: null }] }
    const asks = ['Which one is it?', 'And when?'].map((ask) => ({ ...asking, ask }))
    const asksIt = (call: string) => {
      const record = new DeskRecord(call, [{ kind: 'question', call, plan: null, asks }])
      records.set(ASKS, record)
      return record
    }
    asksIt('one')
    const { context, page, noise } = await open(made, origin, state, size)
    const where = `unsent answer ${size.name}`
    const says = async (check: string, body: string, ok: (said: string) => boolean) => {
      const said = String(await page.evaluate(body))
      note(check, where, ok(said), said.slice(0, 160))
    }
    const at = async (path: string) => {
      await page.goto(`${origin}/?t=${path}`)
      await page.waitForSelector('.pane .dock textarea', { state: 'attached', timeout: 8_000 })
      await page.waitForTimeout(600)
    }
    const first = '.ask:nth-child(1) .opt-other'
    const second = '.ask:nth-child(2) .opt-other'
    const boxes = `[...document.querySelectorAll('.opt-other')].filter((one) => one.checkVisibility()).map((one) => one.value).join('|')`
    const shaped = async (name: string) => {
      await measured(page, size, `${where} ${name}`)
      await uncut(page, `${where} ${name}`)
      if (shots !== null) await page.screenshot({ path: join(shots, `${name}-${size.name}.png`) })
    }
    await at(ASKS)
    await page.fill(second, 'not before Friday')
    await says('no warning', WARNS, (said) => said === 'false')
    await at(WORKING)
    await at(ASKS)
    await says('it is back, under its own', boxes, (said) => said === '|not before Friday')
    await says('not in the message box', BOX, (said) => said === '')
    await shaped('unsent-answer')
    await page.fill(second, '')
    await says('cleared', KEPT, (said) => said === 'nothing')
    // No answer came, and the page was closed: it may have been sent.
    let cut = true
    await context.route('**/api/act/steer', async (route) => {
      const real = route as unknown as { abort(): Promise<void>; continue(): Promise<void> }
      await (cut ? real.abort() : real.continue())
    })
    await page.fill(first, 'neither')
    await page.fill(second, 'later')
    await page.click('.decide .row-btn .btn.main:has-text("Answer")')
    await page.waitForTimeout(500)
    await at(ASKS)
    note('not by itself', where, asked.length === 0, `${asked.length} asked`)
    await says('the words are back', boxes, (said) => said === 'neither|later')
    await says('it says so', `document.querySelector('.decide').textContent`, (said) =>
      said.includes('This may have been sent already.'),
    )
    await shaped('unsent-answer-maybe')
    cut = false
    await page.click('.decide .row-btn .btn.main:has-text("Answer")')
    await page.waitForTimeout(700)
    note('on a press', where, asked.length === 1, `${asked.length} asked`)
    await says('and is gone', KEPT, (said) => said === 'nothing')
    // Answered somewhere else: what was written for it goes.
    const record = asksIt('two')
    await at(ASKS)
    await page.fill(first, 'too late')
    await says('kept', KEPT, (said) => said.includes('too late'))
    record.add({ kind: 'answered', call: 'two', ok: true, answers: [], text: 'This' })
    await page.waitForTimeout(800)
    await says('gone with its question', KEPT, (said) => said === 'nothing')
    const real = noise.filter((one) => !one.includes('Failed to load'))
    note('quiet', where, real.length === 0, real.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** The last: it signs the device out, with words typed to two agents. */
async function signedOut(made: Engine, origin: string, state: object, home: string) {
  world()
  const { context, page } = await open(made, origin, state)
  await page.fill('.pane .dock textarea', 'for one')
  await page.goto(`${origin}/?t=${APPROVE}`)
  await page.waitForSelector('.pane .dock textarea', { state: 'attached', timeout: 8_000 })
  await page.waitForTimeout(400)
  await page.fill('.pane .dock textarea', 'for another')
  const before = String(await page.evaluate(KEPT))
  const device = JSON.parse(before).device
  await appendFile(
    devicesPath(home),
    `${JSON.stringify({ kind: 'revoked', device, at: new Date().toISOString(), why: 'revoked at the machine' })}\n`,
  )
  await page.click('.pane .dock .send')
  await page.waitForURL((url) => url.pathname === '/pair', { timeout: 10_000 })
  const left = String(await page.evaluate(KEPT))
  note('signed out', 'desk', before.includes('for one') && left === 'nothing', left)
  await context.close()
}

const NARROW = {
  name: 'phone-narrow',
  width: 320,
  height: 568,
  touch: true,
  insets: [20, 0, 0, 0],
} as const
const FIX_SIZES = [
  NARROW,
  SIZES[0],
  SIZES[1],
  SIZES[2],
  SIZES[4],
  SIZES[5],
  SIZES[8],
  DUO_OPEN,
] as const

/** The three phone/Duo regressions, with a real Inbox press and measured text. */
async function phoneFixes(made: Engine, origin: string, state: object): Promise<void> {
  const placeholder = (selector: string) => `(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return null
    const style = getComputedStyle(input)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2
    return { words: input.placeholder, width: pen.measureText(input.placeholder).width, room,
      whiteSpace: getComputedStyle(input, '::placeholder').whiteSpace }
  })()`
  for (const size of FIX_SIZES) {
    for (const dark of [true, false]) {
      world()
      const context = await contextOf(made, size as Size, dark, state)
      const page = await context.newPage()
      const where = `phone fixes @ ${size.name} ${dark ? 'dark' : 'light'}`
      const cdp = size.name === 'duo-open' ? await context.newCDPSession(page) : null
      if (cdp !== null)
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: size.width,
          height: size.height,
          screenWidth: size.width,
          screenHeight: size.height,
          deviceScaleFactor: 2,
          mobile: true,
          displayFeature: { orientation: 'vertical', offset: 475, maskLength: 0 },
          devicePosture: { type: 'continuous' },
        })
      const shot = async (name: string) => {
        if (shots === null) return
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      try {
        await page.goto(`${origin}/`)
        await page.waitForSelector('.list a.row', { timeout: 8_000 })
        await page.waitForTimeout(300)
        const row = (await page.evaluate(`(() => {
          const one = [...document.querySelectorAll('.list a.row')].find((link) =>
            link.textContent.includes('webhook-retries') && link.checkVisibility())
          if (!one) return false
          one.click()
          return true
        })()`)) as boolean
        await page.waitForTimeout(350)
        const opened = (await page.evaluate(`(() => {
          const one = document.querySelector('.icard-open')
          if (one?.checkVisibility()) one.click()
          return location.search
        })()`)) as string
        if (row && opened.includes('t='))
          await page.waitForSelector('.pane .mh:not([hidden])', { timeout: 8_000 })
        await page.waitForTimeout(350)
        const nav = (await page.evaluate(`(() => {
          const current = [...document.querySelectorAll('nav.tabs a.tab[aria-current]')]
            .map((one) => one.getAttribute('aria-label') ?? '')
          return { current, opened: location.search }
        })()`)) as { current: string[]; opened: string }
        note(
          'agent opened from Inbox highlights Agents',
          where,
          row &&
            opened.includes('t=') &&
            nav.current.length > 0 &&
            nav.current.every((one) => one.startsWith('Agents')),
          JSON.stringify({ row, ...nav }),
        )
        await shot('agent-nav')

        await page.goto(`${origin}/?t=${WORKING}`)
        await page.waitForSelector('.pane .dock textarea', { timeout: 8_000 })
        await page.waitForSelector('.agent-vitals', { state: 'attached', timeout: 8_000 })
        await page.waitForTimeout(500)
        const box = (await page.evaluate(placeholder('.pane .dock textarea'))) as {
          words: string
          width: number
          room: number
          whiteSpace: string
        } | null
        note(
          'agent composer placeholder stays on one line',
          where,
          box !== null && box.words !== '' && box.width <= box.room && box.whiteSpace === 'nowrap',
          JSON.stringify(box),
        )
        const vitals = (await page.evaluate(`(() => {
          const one = document.querySelector('.agent-vitals')
          if (!one) return null
          const style = getComputedStyle(one)
          const parts = [...one.querySelectorAll('[data-vital]')].filter((part) =>
            !part.hidden && part.checkVisibility())
            .map((part) => ({ text: part.textContent, width: part.getBoundingClientRect().width,
              scroll: part.scrollWidth, top: part.getBoundingClientRect().top }))
          return { shown: parts.map((part) => part.text).join(' · '),
            whiteSpace: style.whiteSpace, height: one.getBoundingClientRect().height,
            line: parseFloat(style.lineHeight), parts }
        })()`)) as {
          shown: string
          whiteSpace: string
          height: number
          line: number
          parts: { text: string; width: number; scroll: number; top: number }[]
        } | null
        note(
          'agent vitals stay on one aligned line',
          where,
          vitals !== null &&
            vitals.whiteSpace === 'nowrap' &&
            vitals.height <= vitals.line + 4 &&
            vitals.parts.length > 0 &&
            vitals.parts.every((part) => part.width <= part.scroll + 1) &&
            new Set(vitals.parts.map((part) => Math.round(part.top))).size === 1 &&
            vitals.shown.includes('$0.62'),
          JSON.stringify(vitals),
        )
        await shot('agent-fixed')

        await page.goto(`${origin}/?v=tade`)
        await page.waitForSelector('.talk-dock textarea', { timeout: 8_000 })
        await page.waitForTimeout(400)
        const talk = (await page.evaluate(placeholder('.talk-dock textarea'))) as {
          words: string
          width: number
          room: number
          whiteSpace: string
        } | null
        note(
          'Tade composer placeholder stays on one line',
          where,
          talk !== null &&
            talk.words !== '' &&
            talk.width <= talk.room &&
            talk.whiteSpace === 'nowrap',
          JSON.stringify(talk),
        )
      } catch (problem) {
        note('phone fixes drawn', where, false, said(problem))
      }
      await context.close()
    }
  }
}

const COMPOSER_SIZES = [SIZES[0], SIZES[1], SIZES[2], SIZES[4], SIZES[5], SIZES[6]] as const
const COMPOSER_WORDS = 'latest to testflight already? keep this text wide'
type ComposerRect = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}
type ComposerLook = {
  field: ComposerRect
  words: ComposerRect
  row: boolean
  chips: boolean
  chipsAbove: boolean
  clip: ComposerRect | null
  mic: ComposerRect | null
  stop: ComposerRect | null
  send: ComposerRect | null
  agentOnlyInRow: boolean
  placeholder: string
}

/** The agent's and Tade's composers with the same file and words, side by side in the proof. */
async function composerPairs(made: Engine, origin: string, state: object): Promise<void> {
  const look = (field: string) => `(() => {
    const box = document.querySelector(${JSON.stringify(field)})
    if (!box) return null
    const input = box.querySelector('textarea')
    const row = box.querySelector(':scope > .talk-row')
    const at = (one) => {
      if (!one) return null
      const r = one.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        width: r.width, height: r.height }
    }
    const f = at(box)
    const words = at(input)
    const writing = at(row)
    const chips = at(box.querySelector('.chips'))
    const control = (selector) => at((row ?? box).querySelector(selector))
    return { field: f, words, row: row !== null,
      chips: chips !== null, chipsAbove: chips !== null && writing !== null && chips.bottom <= writing.top + 1,
      clip: control('.talk-clip'), mic: control('.talk-mic'),
      stop: control('.talk-stop'), send: control('.send'),
      agentOnlyInRow: Boolean(row?.querySelector('.agent-slash, .send-now')),
      placeholder: getComputedStyle(input, '::placeholder').whiteSpace }
  })()`
  for (const size of COMPOSER_SIZES)
    for (const dark of [true, false]) {
      world()
      tadeBusy = true
      held.clear()
      const where = `composer pair @ ${size.name} ${dark ? 'dark' : 'light'}`
      const context = await contextOf(made, size, dark, state)
      const page = await context.newPage()
      const shot = async (who: string) => {
        if (shots === null) return
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `composer-${who}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      try {
        await page.goto(`${origin}/?t=${WORKING}`)
        await page.waitForSelector('.pane .dock textarea', { timeout: 8_000 })
        await page.click('.pane .dock .talk-clip')
        await page.waitForSelector('.pane .dock input[type=file]', { state: 'attached' })
        await page.setInputFiles('.pane .dock input[type=file]', [
          { name: 'composer.png', mimeType: 'image/png', buffer: pictureOf(800, 500) },
        ])
        await page.waitForSelector('.pane .dock .box-files .chip img')
        await page.fill('.pane .dock textarea', COMPOSER_WORDS)
        await page.waitForTimeout(300)
        const agent = (await page.evaluate(look('.pane .composer'))) as ComposerLook
        await shot('agent')
        await page.click('.pane [aria-label="More about this agent"]')
        await page.waitForSelector('.agent-actions .action-row')
        const extras =
          (await page.evaluate(`[...document.querySelectorAll('.agent-actions .action-row')]
          .map((one) => one.querySelector('.action-label')?.textContent ?? '')`)) as string[]
        await shot('agent-menu')

        await page.goto(`${origin}/?v=tade`)
        await page.waitForSelector('.talk-dock textarea', { timeout: 8_000 })
        await page.setInputFiles('.talk-dock input[type=file]', [
          { name: 'composer.png', mimeType: 'image/png', buffer: pictureOf(800, 500) },
        ])
        await page.waitForSelector('.talk-field .chips .chip img')
        await page.fill('.talk-dock textarea', COMPOSER_WORDS)
        await page.waitForTimeout(300)
        const tade = (await page.evaluate(look('.talk-field'))) as ComposerLook
        await shot('tade')

        const ordered = (one: ComposerLook) =>
          one.row &&
          one.clip !== null &&
          one.mic !== null &&
          one.stop !== null &&
          one.send !== null &&
          one.clip.left < one.words.left &&
          one.words.left < one.mic.left &&
          one.mic.left < one.stop.left &&
          one.stop.left < one.send.left
        note(
          'chips and writing row are inside the field',
          where,
          agent.chips && agent.chipsAbove && agent.row,
          JSON.stringify(agent),
        )
        note(
          'agent extras are behind More, out of the writing row',
          where,
          !agent.agentOnlyInRow &&
            extras.includes('Skills and commands') &&
            extras.includes('Send now'),
          JSON.stringify({ agent, extras }),
        )
        note(
          'Stop is beside Send while the turn runs',
          where,
          ordered(agent),
          JSON.stringify(agent),
        )
        note('Tade has the same writing row', where, ordered(tade), JSON.stringify(tade))
        const same = (key: 'clip' | 'mic' | 'stop' | 'send') => {
          const a = agent[key]
          const b = tade[key]
          return (
            a !== null &&
            b !== null &&
            Math.abs(a.width - b.width) <= 1 &&
            Math.abs(a.height - b.height) <= 1
          )
        }
        note(
          'the shared buttons have the same sizes',
          where,
          (['clip', 'mic', 'stop', 'send'] as const).every(same),
          JSON.stringify({ agent, tade }),
        )
        const inset = (one: ComposerLook) => ({
          left: one.words.left - one.field.left,
          right: one.field.right - one.words.right,
        })
        const a = inset(agent)
        const b = inset(tade)
        note(
          'the text has the same room beside the shared buttons',
          where,
          agent.row &&
            tade.row &&
            Math.abs(a.left - b.left) <= 1 &&
            Math.abs(a.right - b.right) <= 1,
          JSON.stringify({ agent: a, tade: b }),
        )
        note(
          'both placeholders stay on one line',
          where,
          agent.placeholder === 'nowrap' && tade.placeholder === 'nowrap',
          JSON.stringify({ agent: agent.placeholder, tade: tade.placeholder }),
        )
      } catch (problem) {
        note('composer pair drawn', where, false, said(problem))
      } finally {
        await context.close()
      }
    }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-agent-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (process.argv.includes('--composer-pairs')) {
      await composerPairs(made, origin, state)
      return
    }
    if (process.argv.includes('--phone-fixes')) {
      await phoneFixes(made, origin, state)
      return
    }
    if (process.argv.includes('--attach')) {
      await attached(made, origin, state)
      return
    }
    if (process.argv.includes('--pictures')) {
      await pictures(made, origin, state, [SIZES[0], SIZES[6]])
      return
    }
    if (!confirmsOnly && !filtered) await headed(made, origin, state)
    if (process.argv.includes('--head-only')) return
    const only = confirmsOnly
      ? [SIZES[0], SIZES[1], SIZES[5], SIZES[6]]
      : process.argv.includes('--quick')
        ? [SIZES[0], SIZES[6]]
        : SIZES
    for (const size of only.filter(
      (one) => ONLY.sizes.length === 0 || ONLY.sizes.includes(one.name),
    ))
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    if (menusOnly || confirmsOnly || filtered) return
    await written(made, origin, state)
    await swiped(made, origin, state)
    await readBack(made, origin, state)
    await found(made, origin, state)
    await sent(made, origin, state)
    await unsent(made, origin, state)
    await unsentAnswer(made, origin, state)
    await pictures(made, origin, state)
    await signedOut(made, origin, state, home)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('agent', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
