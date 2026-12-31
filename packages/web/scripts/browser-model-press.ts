import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import type { MenuItemIn } from '../src/agent-menu.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  type Engine,
  engine,
  findings,
  note,
  paired,
  SCRATCH,
  type Size,
  shots,
} from './desk-harness.ts'

// The model in an agent's head, pressed: on a phone and a Duo it is in the small
// line under its name, on an iPad and a desk on the head's own line. It asks by
// hit tests how much of the press a finger reaches, that it takes nothing from
// what is around it, and that the list it opens stands clear of the pill and the keys.
//
// Run by hand, never in CI: `node scripts/browser-model-press.ts --shots DIR`,
// with `--size=` for a single look and `--look` where only the pictures are wanted.

const sizes = process.argv.filter((one) => one.startsWith('--size=')).map((one) => one.slice(7))
const wanted = (name: string) => sizes.length === 0 || sizes.includes(name)

/** `line`: the small line is drawn; `room`: what the keys leave; `pill`: how far down a Duo's goes, and from the right. */
const SCREENS = [
  { name: 'phone', width: 390, height: 844, insets: [59, 0, 34, 0], line: true, room: 480 },
  { name: 'duo-closed', width: 466, height: 678, insets: [0, 84, 34, 0], line: true, room: 306 },
  { name: 'duo-closed-top', width: 466, height: 678, insets: [84, 0, 34, 0], line: true, room: 0 },
  { name: 'duo-open-up', width: 669, height: 951, insets: [84, 0, 34, 0], line: true, room: 560 },
  { name: 'duo-open-side', width: 951, height: 669, insets: [0, 0, 21, 0], line: true, room: 360 },
  { name: 'ipad', width: 820, height: 1180, insets: [24, 0, 20, 0], line: false, room: 0 },
  { name: 'desk', width: 1440, height: 900, insets: [0, 0, 0, 0], line: false, room: 0 },
] as const

const act = (id: string, label: string, act: MenuItemIn['act']): MenuItemIn => ({
  id,
  label,
  off: null,
  note: null,
  danger: false,
  divider: false,
  act,
})
const choices = (names: string[], on: string, group?: string) =>
  names.map((id) => ({
    id,
    label: id,
    current: id === on,
    off: null,
    note: null,
    ...(group === undefined ? {} : { group }),
  }))
// As many as a person with three accounts has, so the list is as tall as it gets.
const MENU: MenuItemIn[] = [
  act('stop', 'Stop agent', { kind: 'verb', verb: 'stop' }),
  act('model', 'Model', {
    kind: 'choose',
    verb: 'model',
    why: null,
    choices: [
      ...choices(['opus-5-5', 'sonnet-5-5', 'haiku-5'], 'opus-5-5', 'Claude, on @personal'),
      ...choices(['gpt-5.5', 'gpt-5.5-mini', 'codex-5.5'], '', 'OpenAI, on @work'),
      ...choices(['mistral-5-flash', 'mistral-5-large', 'glm-6'], '', 'OpenRouter'),
    ],
  }),
  act('thinking', 'Thinking', {
    kind: 'choose',
    verb: 'thinking',
    why: null,
    choices: choices(['off', 'low', 'medium', 'high'], 'high'),
  }),
]

const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    async (): Promise<Outcome> => ({ did: true, rev: 'r', said: 'done' }),
  ]),
]) as unknown as WebActing

/** The agent looked at may be given another model, and told how hard to think. */
const offered = (input: ReturnType<typeof deskInput>): typeof input => ({
  ...input,
  tasks: input.tasks.map((one) =>
    one.id === 'parcel-api/refill-limiter'
      ? {
          ...one,
          can: [
            ...one.can,
            { verb: 'model' as const, how: 'now' as const },
            { verb: 'thinking' as const, how: 'now' as const },
          ],
        }
      : one,
  ),
})

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    menus: { menu: async () => ({ items: MENU }) },
    readingFor: (reach: Reach) => {
      const one =
        held.get(reach.device) ??
        projector(offered(deskInput({ reach })), NOW, { agent: () => deskAgent() })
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

/** Where each is pressed: the small line, an iPad's box, a desk's head. */
const PRESS = (key: 'model' | 'thinking', line: boolean) =>
  line
    ? `.agent-vital[data-vital="${key}"] button`
    : `.pane .run-pick[title="${key === 'model' ? 'Switch its model' : 'How hard it thinks'}"]`

/** Each part of the head's box, and what a finger reaches down and across the press. */
const HEAD = (press: string) => `(() => {
  const box = (one) => { const r = one.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }
  const seen = (what) => [...document.querySelectorAll(what)].find((one) => one.checkVisibility())
  const parts = {}
  for (const [name, what] of Object.entries({ bar: '.agent-bar', back: '.pane .back', name: '.pane h2', line: '.agent-vitals', meter: '.ctx-meter', work: '.work' })) {
    const one = seen(what)
    if (one) parts[name] = box(one)
  }
  const press = seen(${JSON.stringify(press)})
  const out = { parts, cut: [...document.querySelectorAll('.vital-said')].filter((one) => one.checkVisibility() && one.scrollWidth > one.clientWidth).map((one) => one.textContent), shown: [...document.querySelectorAll('.agent-vital')].filter((one) => one.checkVisibility()).map((one) => one.textContent), press: null, down: 0, across: 0, stolen: [], small: [] }
  if (!press) return out
  const words = box(press)
  const x = (words.left + words.right) / 2
  const y = (words.top + words.bottom) / 2
  const hits = (at, up) => { const one = document.elementFromPoint(at, up); return one !== null && press.contains(one) }
  for (let at = 0; at < innerHeight; at += 1) if (hits(x, at)) out.down += 1
  for (let at = 0; at < innerWidth; at += 1) if (hits(at, y)) out.across += 1
  const range = document.createRange()
  const title = seen('.pane h2')
  range.selectNodeContents(title)
  // What must still be reached on itself: the way back, the name's words, every other press of the head.
  for (const one of [...document.querySelectorAll('.wtop :is(button, a)')].filter((one) => one.checkVisibility() && one !== press && !one.closest('.agent-vitals'))) {
    const r = one.getBoundingClientRect()
    if (one.matches('button') && r.height >= 44) {
      let own = 0
      for (let at = Math.ceil(r.top); at < r.bottom; at += 1) { const hit = document.elementFromPoint(r.left + r.width / 2, at); if (hit && one.contains(hit)) own += 1 }
      if (own < 44) out.small.push((one.getAttribute('aria-label') ?? one.textContent) + ' ' + own)
    }
    for (const [px, py] of [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.bottom - 3], [r.right - 4, r.bottom - 3]])
      if (hits(px, py)) out.stolen.push(one.getAttribute('aria-label') ?? one.textContent)
  }
  const t = range.getBoundingClientRect()
  // Every point of the name's words, not one corner of them: the press stands under their middle.
  let over = 0
  let of = 0
  const under = new Set()
  for (let py = Math.ceil(t.top); py < t.bottom; py += 1)
    for (let px = Math.ceil(t.left); px < t.right; px += 2) {
      of += 1
      if (hits(px, py)) over += 1
      else { const one = document.elementFromPoint(px, py); under.add(one?.tagName + '.' + one?.className) }
    }
  // Over a name that opens nothing it may stand; over one that opens About, never.
  if (over > 0 && title.closest('summary') !== null) out.stolen.push('the name, ' + Math.round((100 * over) / of) + '% of its words')
  out.under = [...under]
  out.words = { left: t.left, top: t.top, right: t.right, bottom: t.bottom }
  const foot = parts.work.top
  for (let at = Math.ceil(foot); at < foot + 40; at += 2) if (hits(x, at)) { out.stolen.push('under the head'); break }
  return { ...out, press: words }
})()`
interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface Head {
  parts: Record<string, Box>
  shown: string[]
  cut: string[]
  press: Box | null
  down: number
  across: number
  stolen: string[]
  small: string[]
}

async function run(made: Engine, origin: string, state: object): Promise<void> {
  for (const screen of SCREENS) {
    if (!wanted(screen.name)) continue
    const touch = screen.name !== 'desk'
    const context = await contextOf(made, { ...screen, touch } as unknown as Size, true, state)
    const page = await context.newPage()
    const cdp = touch ? await context.newCDPSession(page) : null
    const tall = (height: number) =>
      cdp?.send('Emulation.setDeviceMetricsOverride', {
        width: screen.width,
        height,
        screenWidth: screen.width,
        screenHeight: screen.height,
        deviceScaleFactor: 2,
        mobile: true,
      })
    const shot = async (name: string) => {
      if (shots === null) return
      const path = join(shots, `${screen.name}-${name}.png`)
      if (cdp === null) {
        await page.screenshot({ path })
        return
      }
      // Playwright's own puts the whole glass back first, and the keys with it.
      const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
        data: string
      }
      await writeFile(path, Buffer.from(data, 'base64'))
    }
    try {
      await tall(screen.height)
      for (const key of ['model', 'thinking'] as const) {
        const press = PRESS(key, screen.line)
        await page.goto(`${origin}/?t=parcel-api/refill-limiter`)
        await page.waitForSelector('.pane .talk-field textarea')
        await page.waitForSelector('.agent-vitals', { state: 'attached' })
        await page.waitForTimeout(900)
        const head = (await page.evaluate(HEAD(press))) as Head
        const where = `${screen.name} ${key}`
        if (key === 'model') await shot('closed')
        note('press', where, head.press !== null, JSON.stringify(head))
        if (head.press === null) {
          // Before there was one, its ⋯ was the only way to the list.
          if (key === 'model') {
            await page.click('.pane [aria-label="More about this agent"]')
            await page.waitForTimeout(500)
            await shot('menu')
            await page.click('.agent-actions .action-row:has-text("Model")')
            await page.waitForTimeout(500)
            await shot('model')
            await page.click('.wmenu[open] .over-head .btn')
            if (screen.room > 0) {
              await page.click('.pane .talk-field textarea')
              await tall(screen.room)
              await page.waitForTimeout(500)
              await shot('closed-keys')
              await tall(screen.height)
            }
          }
          continue
        }
        if (screen.line) {
          // Sideways, the name over it opens About: the press stops at it, a little short of 44px.
          const least = screen.name === 'duo-open-side' ? 42 : 44
          note('high', where, head.down >= least, `${head.down}px down, ${head.across}px across`)
          note(
            'takes nothing',
            where,
            head.stolen.length === 0,
            head.stolen.join(', ') || 'nothing',
          )
          note('whole words', where, head.cut.length === 0, head.cut.join(', ') || 'none cut')
          note('the rest 44px', where, head.small.length === 0, head.small.join(', ') || 'whole')
        }
        for (const keys of screen.room > 0 && key === 'model' ? [false, true] : [false]) {
          if (keys) {
            await page.click('.wmenu[open] .over-head .btn')
            await page.waitForTimeout(200)
            await page.click('.pane .talk-field textarea')
            await tall(screen.room)
            await page.waitForTimeout(500)
            await shot('closed-keys')
          }
          // Asked again: a note over the page may have come and moved the head since.
          const now = ((await page.evaluate(HEAD(press))) as Head).press ?? head.press
          if (touch)
            await page.touchscreen.tap((now.left + now.right) / 2, (now.top + now.bottom) / 2)
          else await page.click(press)
          await page.waitForSelector('.wmenu[open] .wmenu-item')
          await page.waitForTimeout(300)
          const list = (await page.evaluate(`(() => {
            const one = document.querySelector('.wmenu[open]')
            const r = one.getBoundingClientRect()
            const close = one.querySelector('.over-head .btn').getBoundingClientRect()
            return { title: one.querySelector('h2').textContent, top: r.top, bottom: r.bottom, right: r.right, close: { right: close.right, top: close.top }, room: innerHeight, rows: one.querySelectorAll('.wmenu-item').length }
          })()`)) as { title: string; top: number; bottom: number; room: number; rows: number }
          note(
            'list',
            `${where}${keys ? ' keys up' : ''}`,
            list.top >= screen.insets[0] && list.bottom <= list.room + 1,
            JSON.stringify(list),
          )
          await shot(`${key}${keys ? '-keys' : ''}`)
        }
        await tall(screen.height)
      }
      if (screen.name === 'duo-open-side') {
        await page.goto(`${origin}/?t=parcel-api/refill-limiter`)
        await page.waitForSelector('.vital-pick')
        await page.waitForTimeout(900)
        const name = (await page.evaluate(`(() => {
          const range = document.createRange()
          range.selectNodeContents([...document.querySelectorAll('.pane h2')].find((one) => one.checkVisibility()))
          const r = range.getBoundingClientRect()
          return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
        })()`)) as number[]
        await page.touchscreen.tap(name[0] ?? 0, name[1] ?? 0)
        await page.waitForTimeout(500)
        const came = (await page.evaluate(
          `({ about: document.querySelector('.about').open, list: document.querySelector('.wmenu[open]') !== null })`,
        )) as { about: boolean; list: boolean }
        note('the name opens About', screen.name, came.about && !came.list, JSON.stringify(came))
      }
    } catch (problem) {
      note('look', screen.name, false, said(problem))
    } finally {
      await context.close()
    }
  }
}

await mkdir(SCRATCH, { recursive: true })
const home = await mkdtemp(join(SCRATCH, 'model-press-'))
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
