import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS, OFF, Streams, Tickets, webServer } from '@tade/web'
import { until } from '../../web/scripts/browser-until.ts'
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
  TABLETS,
  uncut,
} from '../../web/scripts/desk-harness.ts'
import { OVERLAPS } from '../../web/scripts/plan-overlap.ts'
import type { SnapshotInput } from '../../web/src/input.ts'
import { projector } from '../../web/src/reading.ts'
import { exitFor, sayReport, said as words, worstOf } from '../../web/test/browser-plan.ts'
import { treesWorld } from '../../web/test/desk-trees-world.ts'
import { deskInput } from '../../web/test/desk-world.ts'
import { NOW } from '../../web/test/fixtures.ts'
import { showPlan } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { renderApp } from '../src/view.ts'
import { both, CASES, type Row } from '../test/plan-rows.ts'
import { ansiToHtml } from './ansi-html.ts'

// A project's plan in a real browser, beside the window's own for the same rows, and the presses
// that open and close it. By hand: `node packages/app/scripts/browser-plan-page.ts --shots DIR`.

const size = (name: string) => [...SIZES, ...TABLETS].find((one) => one.name === name) as Size
const WIDE = ['desk', 'duo-large', 'duo-large-up', 'tablet-up', 'tablet-side']
const LOOKS = ['phone', 'duo-small', ...WIDE].map(size)

const REAL: Row[] = [
  ['schema-for-refunds', true, []],
  ['refund-endpoint-with-retries', true, ['schema-for-refunds']],
  ['refund-emails', false, ['refund-endpoint-with-retries']],
  ['refund-button', false, ['refund-endpoint-with-retries', 'api/partner-refund-webhook']],
  ['release-notes', false, ['refund-emails', 'refund-button', 'schema-for-refunds']],
  ['tidy-the-readme', true, []],
]
/** His own kind of project: names far longer than a row, a fork and a join, and another's work. */
const LONG: Row[] = [
  ['apps-threads-question-and-updates-for-every-surface-we-have', true, []],
  ['project-map-in-the-apps-with-everything-it-waits-for', true, []],
  [
    'terminal-in-apps-beside-the-orchestrator-on-every-wide-screen',
    false,
    [
      'apps-threads-question-and-updates-for-every-surface-we-have',
      'api/orchestrator-beside-everything-else-on-the-desk-and-tablet',
    ],
  ],
  ['a', false, ['terminal-in-apps-beside-the-orchestrator-on-every-wide-screen']],
  [
    'Donaudampfschifffahrtsgesellschaftskapitaensmuetzenabzeichen',
    false,
    ['a', 'apps-threads-question-and-updates-for-every-surface-we-have'],
  ],
  ['last', false, ['a', 'project-map-in-the-apps-with-everything-it-waits-for']],
]
/** Many that several others each wait for, which is as many lines as a plan gets. */
const WEB: Row[] = Array.from(
  { length: 14 },
  (_, i): Row => [
    `step-${i}-of-the-tangle`,
    i < 3,
    [i - 3, i - 5, i - 7].filter((on) => on >= 0).map((on) => `step-${on}-of-the-tangle`),
  ],
)

const ALL: [string, Row[]][] = [
  ['real', REAL],
  ['nothing', CASES[0]?.[1] ?? []],
  ['chain-5', CASES[1]?.[1] ?? []],
  ['one-20', CASES[2]?.[1] ?? []],
  ['tasks-60', CASES[3]?.[1] ?? []],
  ['long', LONG],
  ['tangle', WEB],
]

let input: Partial<SnapshotInput> = {}
/** Checks as this project's own are: one red, one green, and several left to CI for one reason. */
const trees = treesWorld()
trees.checks = [
  ...trees.checks.slice(0, 2),
  ...['secrets', 'server image', 'server container', 'smoke'].map((title) => ({
    ...(trees.checks.at(-1) as (typeof trees.checks)[number]),
    id: title,
    title,
    skip: 'it uses something only the runner knows',
  })),
]

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: false, talking: false, installing: false },
    streams: new Streams(),
    trees: { read: (kind, wanted) => trees.read(kind, wanted) },
    readingFor: (reach) => projector(deskInput({ reach, ...input }), NOW),
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  return {
    server,
    tickets,
    origin: `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`,
  }
}

const shot = async (page: Page, name: string) => {
  if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
}
const AT = `location.search`
const TO_TASK = `document.querySelector('.pl-d:not([hidden]) a').click()`
const OPEN = `(document.querySelector('.plan-screen')?.checkVisibility() === true && document.querySelector('.plan-screen').textContent.includes('app › plan'))`
/** What the list scrolls in: the nearest thing round its `plan` press with more than it shows. */
const LIST = `(() => { let at = document.querySelector('.q-plan'); while (at && !(at.scrollHeight > at.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement; return at })()`

async function opened(made: Engine, origin: string, state: object, at: Size, dark: boolean) {
  const context = await contextOf(made, at, dark, state)
  const page = await context.newPage()
  page.on('pageerror', (one) => note('errors', at.name, false, one.message ?? ''))
  return { context, page, go: (path: string) => page.goto(origin + path) }
}

async function looks(made: Engine, origin: string, state: object) {
  for (const [name, rows] of ALL) {
    input = both(rows).input
    for (const at of LOOKS)
      for (const dark of name === 'real' ? [true, false] : [true]) {
        const { context, page, go } = await opened(made, origin, state, at, dark)
        const where = `${name}-${at.name}${dark ? '' : '-light'}`
        await go('/?v=plan&j=app')
        await until(
          page,
          `${OPEN} && (document.querySelector('.pl-row') ?? document.querySelector('.plan-screen .quiet:not(.ld):not([hidden])')) !== null`,
        )
        await page.waitForTimeout(150)
        await shot(page, where)
        await measured(page, at, where)
        await uncut(page, where)
        await clean(page, where)
        // A row opened says the most it ever does, and every fold opened draws the most rows.
        if (await page.evaluate(PRESS)) {
          await page.waitForTimeout(150)
          await shot(page, `${where}-pressed`)
          await measured(page, at, `${where}-pressed`)
          await clean(page, `${where}-pressed`)
        }
        if (await page.evaluate(UNFOLD)) {
          await page.waitForTimeout(150)
          if (at.name === 'duo-small') await shot(page, `${where}-opened`)
          await clean(page, `${where}-opened`)
        }
        await context.close()
      }
  }
}

/** A project's own page: as it opens, a queued row pressed, then every line of it opened. */
async function pages(made: Engine, origin: string, state: object) {
  for (const [name, rows] of ALL) {
    input = both(rows).input
    for (const at of LOOKS)
      for (const dark of name === 'real' ? [true, false] : [true]) {
        const { context, page, go } = await opened(made, origin, state, at, dark)
        const where = `page-${name}-${at.name}${dark ? '' : '-light'}`
        await go('/?v=project&j=app')
        await until(page, `document.querySelector('.project-screen .pl-row') !== null`)
        await page.waitForTimeout(300)
        const looked = async (to: string) => {
          await page.waitForTimeout(150)
          await shot(page, to)
          await measured(page, at, to)
          await uncut(page, to)
          await clean(page, to)
        }
        await looked(where)
        const pressed = await page.evaluate(
          `(() => { const row = document.querySelector('.pl-row:has(.mk-queue) .pl-p'); row?.click(); return row !== null })()`,
        )
        if (pressed) await looked(`${where}-pressed`)
        await page.evaluate(
          `for (const one of document.querySelectorAll('.pf:not([hidden])')) one.open = true`,
        )
        await page.waitForTimeout(150)
        await page.evaluate(`document.querySelector('.project-screen .scroll').scrollTop = 1e6`)
        await looked(`${where}-open`)
        await context.close()
      }
  }
}

/** Presses the row with the most leading to it; false where nothing is drawn. */
const PRESS = `(() => {
  const count = (row) => document.querySelectorAll('.pl-lines [data-to="' + row.getAttribute('data-key') + '"]').length
  const row = [...document.querySelectorAll('.pl-row:not(.is-more)')].sort((a, b) => count(b) - count(a))[0]
  row?.querySelector('.pl-p').click()
  return row !== undefined
})()`
const UNFOLD = `(() => {
  const all = document.querySelectorAll('.is-more .pl-p')
  for (let n = 0; n < 99 && document.querySelector('.is-more .pl-p'); n++) document.querySelector('.is-more .pl-p').click()
  return all.length > 0
})()`

/** Nothing over anything else: no words, no card, no line (`plan-overlap.ts`). */
async function clean(page: Page, where: string) {
  const bad = (await page.evaluate(OVERLAPS)) as string[]
  note(
    'overlap',
    where,
    bad.length === 0,
    bad.length === 0 ? 'nothing over anything' : bad.slice(0, 5).join('; '),
  )
}

/** Every press that opens or closes it, on two panes and on one. */
async function presses(made: Engine, origin: string, state: object) {
  input = both(REAL).input
  for (const name of ['desk', 'phone']) {
    const at = size(name)
    const { context, page, go } = await opened(made, origin, state, at, true)
    const is = async (what: string, body: string, want: unknown) => {
      await page.waitForTimeout(250)
      const got = await page.evaluate(body)
      note('press', name, got === want, `${what}: ${JSON.stringify(got)}`)
    }
    const TAB = '.ptabs-row .ptab.on'
    await go('/?v=agents&j=app')
    await page.waitForSelector('.q-plan')
    await page.waitForTimeout(400)
    await shot(page, `closed-${name}`)
    await is('not open by itself', OPEN, false)
    await page.click(TAB)
    await page.waitForSelector('.pl-row')
    await is('the tab opens it', OPEN, true)
    if (name === 'desk') {
      await is(
        'the list is still beside it',
        `document.querySelector('.q-plan').checkVisibility()`,
        true,
      )
      await page.click(TAB)
      await is('the tab again closes it', OPEN, false)
      await page.click('.side .q-plan, .q-plan')
      await is('plan opens it', OPEN, true)
      await page.keyboard.press('Escape')
      await is('Escape closes it', OPEN, false)
      await page.click('.q-plan')
      await is('and again', OPEN, true)
    }
    await page.evaluate(`document.querySelector('.plan-screen .scroll').scrollTop = 120`)
    await page.waitForTimeout(150)
    const was = await page.evaluate(`document.querySelector('.plan-screen .scroll').scrollTop`)
    await page.evaluate(`document.querySelectorAll('.pl-p')[1].click()`)
    await is('a row opens where it is', OPEN, true)
    await page.evaluate(TO_TASK)
    await is('and leads to its task', `${AT}.includes('t=app')`, true)
    await shot(page, `box-${name}`)
    await page.evaluate(`history.back()`)
    await is('back is the plan', OPEN, true)
    await is('where it was left', `document.querySelector('.plan-screen .scroll').scrollTop`, was)
    await page.evaluate(TO_TASK)
    await page.waitForTimeout(250)
    await page.keyboard.press('Escape')
    await is('Escape from the task is the plan', OPEN, true)
    await page.evaluate(
      `document.querySelector('.plan-screen [aria-label="Close the plan"]').click()`,
    )
    await is('close closes it', OPEN, false)
    await is('at the project it was opened in', `${AT}`, '?v=agents&j=app')
    await context.close()
  }
}

/** A list scrolled down stays where it was while the plan opens over or beside it, and after. */
async function still(made: Engine, origin: string, state: object) {
  input = both(CASES[3]?.[1] ?? []).input
  for (const name of ['desk', 'phone']) {
    const { context, page, go } = await opened(made, origin, state, size(name), true)
    await go('/?v=agents&j=app')
    await page.waitForSelector('.q-plan')
    await page.waitForTimeout(400)
    await page.evaluate(`${LIST}.scrollTop = 150`)
    await page.waitForTimeout(150)
    const was = await page.evaluate(`${LIST}.scrollTop`)
    note('press', name, was === 150, `the list scrolls: ${was}`)
    await page.click('.ptabs-row .ptab.on')
    await page.waitForSelector('.pl-row')
    await page.waitForTimeout(250)
    if (name === 'desk') {
      const beside = await page.evaluate(`${LIST}?.scrollTop`)
      note('press', name, beside === was, `the list did not move as it opened: ${beside}`)
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const now = await page.evaluate(`${LIST}?.scrollTop`)
    note('press', name, now === was, `nor after it closed: ${now}`)
    await context.close()
  }
}

/** The heading's parts as they are drawn: each one's box, its count, and the finger's room. */
const HEAD = `(() => {
  const box = (one) => { const at = document.querySelector('.q-head ' + one)?.getBoundingClientRect(); return at && { l: at.left, r: at.right, y: at.top + at.height / 2, w: at.width, h: at.height } }
  const top = document.querySelector('.q-head .sb-h')
  const held = top.querySelector('.sb-r')
  const on = held.getBoundingClientRect()
  const over = [...document.querySelectorAll('.q-head .q-plan, .q-head .q-scopes .btn, .q-head .sb-n')].some((one) => { const at = one.getBoundingClientRect(); return at.left < on.right + 4 && at.right > on.left - 4 && at.top < on.bottom && at.bottom > on.top })
  return { wide: document.querySelector('.q-head').clientWidth, count: top.querySelector('.sb-n').textContent, words: top.querySelector('.sb-n').getBoundingClientRect().right, whole: held.textContent === '' || (held.scrollWidth <= held.clientWidth && on.width > 20 && !over), top: box('.sb-h'), plan: box('.q-plan'), scopes: box('.q-scopes'), all: box('.q-scopes .btn'), next: box('.q-scopes .btn + .btn') }
})()`

interface Box {
  l: number
  r: number
  y: number
  w: number
  h: number
}

/** Heading, count and `plan` on one row; `all · next` with them where there is room, under them where not. */
async function headings(made: Engine, origin: string, state: object) {
  const at = (name: string, side?: number, paused = false) => ({ name, side, paused })
  const LISTS = [
    ...['phone', 'duo-small', 'duo-large', 'duo-large-up', 'tablet-up', 'tablet-side'].map((one) =>
      at(one),
    ),
    ...[208, 240, 280, 300, 317, 340, 400, 520].map((side) => at('desk', side)),
    ...[208, 280, 340, 380, 400, 520].map((side) => at('desk', side, true)),
  ]
  for (const { name, side, paused } of LISTS) {
    input = both(CASES[2]?.[1] ?? []).input
    const { context, page, go } = await opened(made, origin, state, size(name), true)
    if (side !== undefined)
      await context.addInitScript({
        content: `localStorage.setItem('tade.next.sizes', '${JSON.stringify({ side })}')`,
      })
    await go('/?v=agents&j=app')
    await page.waitForSelector('.q-scopes .btn + .btn')
    await page.waitForTimeout(300)
    if (paused)
      await page.evaluate(`document.querySelector('.q-head .sb-r').textContent = 'paused'`)
    const got = (await page.evaluate(HEAD)) as {
      wide: number
      count: string
      words: number
      whole: boolean
    } & Record<'top' | 'plan' | 'scopes' | 'all' | 'next', Box>
    const where = `head-${name}${side ?? ''}${paused ? '-paused' : ''}`
    const one = Math.abs(got.scopes.y - got.top.y) < 2
    const edge = one ? got.scopes.l : got.plan.l
    note(
      'heading',
      where,
      got.count === '20' &&
        got.whole &&
        Math.abs(got.plan.y - got.top.y) < 2 &&
        edge - got.words >= 8 &&
        (one || got.scopes.y - got.scopes.h / 2 >= got.top.y + got.top.h / 2 - 1),
      `${got.wide} wide, ${one ? 'one row' : 'two rows'}, ${Math.round(edge - got.words)}px after the count`,
    )
    if (size(name).touch)
      note(
        'heading',
        where,
        [got.plan, got.all, got.next].every((press) => press.w >= 44 && press.h >= 44),
        'plan, all and next are 44px',
      )
    await shot(page, where)
    await context.close()
  }
}

/** The window's own, for the same rows. */
async function windows(made: Engine, origin: string, state: object) {
  if (shots === null) return
  for (const [name, rows] of ALL) {
    const frame = { width: 190, height: 52, screen: '', skin: COLOUR }
    const drawn = renderApp(showPlan(both(rows).state), frame as never).map((row) =>
      ansiToHtml(row),
    )
    const { context, page } = await opened(made, origin, state, size('wide'), true)
    await page.goto('about:blank')
    await page.evaluate(
      `document.body.style.cssText = 'margin:0;background:#111';
       const pre = document.createElement('pre');
       pre.style.cssText = 'font:15px/1.3 Menlo,monospace;margin:12px;color:#ddd';
       pre.innerHTML = ${JSON.stringify(drawn.join('\n'))}; document.body.append(pre)`,
    )
    await shot(page, `tui-${name}`)
    await context.close()
  }
}

await mkdir(SCRATCH, { recursive: true })
if (shots !== null) await mkdir(shots, { recursive: true })
const home = await mkdtemp(join(SCRATCH, 'plan-page-'))
const made = await engine()
if (made === null) note('browser', 'all', false, 'no browser to look with')
else {
  const { server, origin, tickets } = await serve(home)
  try {
    input = both(REAL).input
    const state = await paired(made, origin, tickets)
    await presses(made, origin, state)
    await still(made, origin, state)
    await headings(made, origin, state)
    await windows(made, origin, state)
    await looks(made, origin, state)
    await pages(made, origin, state)
  } catch (problem) {
    note('run', 'all', false, words(problem))
  } finally {
    await made.close()
    await server.close()
  }
}
await rm(home, { recursive: true, force: true })
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
