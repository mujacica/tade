import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type Asked,
  alwaysAllowChange,
  type SetChange,
  setChangeSays,
  waitingItems,
} from '@tade/core/pure'
import type { Outcome, WebActing } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { SnapshotInput, TaskIn } from '../src/input.ts'
import { Streams } from '../src/peers.ts'
import { type PlainName, type PlainPage, partOf, plainNone, pressOf, rowOf } from '../src/plain.ts'

import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  type Engine,
  engine,
  findings,
  note,
  type Page,
  paired,
  SCRATCH,
  SIZES,
  type Size,
  shots,
} from './desk-harness.ts'

// A decision pressed in the Inbox changes a setting, in a real browser, before
// and after the press, at a phone's width and a desk's: what the done-gate is
// shown when what an Inbox press changes is the work.
//
// Two decisions, each a lasting setting the machine keeps:
//
// 1. The orchestrator's question whose first option carries `sets` (`tade_ask`):
//    Approvals bypass → policy, drawn under the option. Pressed, the question is
//    answered at the change it drew and the setting is policy, which Settings
//    then says.
// 2. An approval under policy: beside Allow once and Deny, Always allow bash —
//    the one standing yes a machine keeps, `approvals.auto_allow` — with the
//    exact change under it. Pressed, the list has bash in it and the call is
//    allowed, and Settings says that too.
//
// The world here answers each press as the window does: the change written,
// then the item gone and Settings reading the new value. Run by hand, as every
// browser check here is, never in CI:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//     node packages/web/scripts/browser-desk-inbox-sets.ts --shots /tmp/shots

const fact = (name: string, words: string) => ({ name, words, tone: '' as const })

const TASK = 'parcel-api/webhook-retries'
const QUESTION = 'q-hold'

/** What this machine's settings are now, as the window keeps them: changed only by a press. */
const settings = { mode: 'bypass', auto_allow: [] as string[] }
/** Each decision answered here, by what was pressed. */
const answered = new Set<string>()
const asked: Record<string, unknown>[] = []

const HOLD: SetChange = {
  path: 'approvals.mode',
  value: 'policy',
  was: 'bypass',
  title: 'Approvals',
  reach: 'approvals decide what agents may do without asking you first',
}

/** The approval waiting, as the window's beat hands it on: soft, its command shown whole. */
const APPROVAL = { id: 'req_bash', tool: 'bash', tier: 'soft', command: 'make dist' }

function world(reach: Reach): SnapshotInput {
  const base = deskInput({ reach })
  const held = base.tasks.find((one) => one.id === TASK)
  if (held === undefined) throw new Error(`no ${TASK} in the world`)
  const waitingOn = !answered.has('always') && settings.mode === 'policy'
  const tasks: TaskIn[] = base.tasks.map((one) =>
    one.id !== TASK
      ? { ...one, approval: null }
      : {
          ...one,
          state: waitingOn ? 'blocked' : 'working',
          approval: waitingOn
            ? {
                id: APPROVAL.id,
                tool: APPROVAL.tool,
                sinceAt: NOW - 3 * 60_000,
                command: `bash: ${APPROVAL.command}`,
              }
            : null,
        },
  )
  const questions: Asked[] = answered.has('hold')
    ? []
    : [
        {
          id: QUESTION,
          question:
            'Two agents ran rm -rf on a build folder today. Hold risky commands for you from now on?',
          options: ['Hold them for me', 'Leave it at bypass'],
          recommended: 0,
          sets: [[HOLD], []],
          by: 'orchestrator',
          to: 'person',
          about: null,
          task: null,
          why: null,
          at: NOW - 4 * 60_000,
          answered: null,
        },
      ]
  const waiting = waitingItems({
    tasks: tasks.map((one) => ({
      task: one.id,
      title: one.title,
      mark: one.approval ? null : 'working',
      approval: one.approval
        ? {
            id: one.approval.id,
            tool: one.approval.tool,
            command: one.approval.command,
            since: one.approval.sinceAt,
          }
        : null,
    })),
    asked: questions,
    now: NOW,
  }).map((one) => {
    // The window's own fold adds Always allow off the supervisor's pending request (`withAlways`).
    if (one.kind !== 'approval') return { ...one, doc: null }
    const always = alwaysAllowChange(APPROVAL, settings)
    return { ...one, doc: null, ...(always ? { always } : {}) }
  })
  return { ...base, tasks, inbox: { waiting, answered: [] } }
}

const did = (verb: string, call: Record<string, unknown>, said: string): Outcome => {
  asked.push({ verb, ...call })
  beat()
  return { did: true, rev: String(call.was ?? ''), said }
}

const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    (call: Record<string, unknown>) => Promise.resolve(did(name, call, `${name}: done`)),
  ]),
  // The question, pressed: its change applied, as `Decisions.answerAsked` does, then answered.
  [
    'question',
    (call: { id: string; picked: number | null; was: string }) => {
      if (call.id !== QUESTION || call.picked !== 0) {
        answered.add('hold')
        return Promise.resolve(did('question', call, 'Answered: Leave it at bypass'))
      }
      settings.mode = HOLD.value
      answered.add('hold')
      return Promise.resolve(
        did('question', call, `Answered: Hold them for me · ${setChangeSays(HOLD)}.`),
      )
    },
  ],
  // The approval, pressed: Always allow writes the list first, as `answer`'s `keep` does.
  [
    'answer',
    (call: { allow: boolean; keep?: string; was: string }) => {
      const change = alwaysAllowChange(APPROVAL, settings)?.change
      if (call.keep !== undefined && change) settings.auto_allow.push(APPROVAL.tool)
      answered.add('always')
      const kept = call.keep !== undefined && change ? `. ${setChangeSays(change)}.` : ''
      return Promise.resolve(
        did('answer', call, call.allow ? `allowed ${APPROVAL.tool}${kept}` : 'denied'),
      )
    },
  ],
]) as unknown as WebActing

/** Settings › Approvals as the machine sends it, read from what the presses changed. */
function settingsPage(): PlainPage {
  return {
    ...plainNone('settings', null),
    at: 'approvals',
    parts: [
      partOf('approvals', 'Approvals', {
        rows: [
          rowOf('approvals.mode', 'Approvals', {
            said: settings.mode,
            facts: [fact('When nothing is set', 'bypass')],
            long: 'bypass never interrupts; policy holds risky commands until you answer',
            presses: [
              pressOf('set', 'Change', `m-${settings.mode}`, {
                typed: { setting: 'approvals.mode' },
              }),
            ],
          }),
          rowOf('approvals.auto_allow', 'Tools that never ask', {
            said: settings.auto_allow.join(' ') || 'none',
            facts: [fact('When nothing is set', 'none')],
            long: 'under policy approvals, these tools run without asking you first, by their exact names',
            presses: [
              pressOf('set', 'Change', `a-${settings.auto_allow.join('-')}`, {
                typed: { setting: 'approvals.auto_allow' },
              }),
            ],
          }),
        ],
      }),
    ],
  }
}

const streams = new Streams()
const held = new Map<string, { made: ReturnType<typeof projector>; reach: Reach }>()

/** The window's beat: every page is sent what changed. */
function beat(): void {
  for (const [device, one] of held) {
    const delta = one.made.beat(world(one.reach), NOW)
    if (delta !== null) streams.push(device, delta, Date.now())
  }
}

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams,
    plain: {
      read: async (page: PlainName) =>
        page === 'settings' ? settingsPage() : plainNone(page, null),
    },
    readingFor: (reach: Reach) => {
      const one = held.get(reach.device) ?? { made: projector(world(reach), NOW), reach }
      held.set(reach.device, one)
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

function reset(): void {
  settings.mode = 'bypass'
  settings.auto_allow = []
  answered.clear()
  asked.length = 0
  beat()
}

const visible = (page: Page, selector: string, words: string) =>
  page.evaluate(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(words)}))`,
  ) as Promise<boolean>

async function pressOn(page: Page, words: string): Promise<void> {
  await page.evaluate(
    `[...document.querySelectorAll('.icard-answer, .question-sheet button')].find((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(words)}))?.click()`,
  )
}

/** Each decision: the card listing its change, the press, what it did, and Settings after. */
const DECISIONS = [
  {
    name: 'inbox-sets-question',
    item: `asked:${QUESTION}`,
    row: 'Two agents ran',
    press: 'Hold them for me',
    shows: 'sets Approvals: bypass → policy',
    did: 'Approvals: bypass → policy',
    setting: 'policy',
    before: () => {},
  },
  {
    name: 'inbox-sets-always',
    item: `approval:${TASK}:${APPROVAL.id}`,
    row: 'webhook-retries',
    press: 'Always allow bash',
    shows: 'sets Tools that never ask: unset → bash',
    did: 'Tools that never ask: unset → bash',
    setting: 'bash',
    before: () => {
      settings.mode = 'policy'
      answered.add('hold')
      beat()
    },
  },
] as const

/** One picture, and what its list has in it, by name, where it is of the Inbox. */
interface Shot {
  file: string
  items?: string[]
}

/**
 * The names in the list as the page drew it, a phone's under its card
 * included: read off the page, so what is said beside a picture is what is in
 * it. What waits in the window's own fold is not all of it: a request from
 * outside is a row here and no item there.
 */
const listed = (page: Page) =>
  page.evaluate(
    `[...document.querySelectorAll('a.row')].map((one) => (one.querySelector('.row-1 b') ?? one).textContent.trim())`,
  ) as Promise<string[]>

async function looked(made: Engine, origin: string, state: object, size: Size): Promise<Shot[]> {
  const files: Shot[] = []
  const context = await contextOf(made, size, false, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  const shot = async (name: string, ofList = false) => {
    if (shots === null) return
    await mkdir(shots, { recursive: true })
    const file = `${name}-${size.name}-light.png`
    await page.screenshot({ path: join(shots, file) })
    files.push({ file, ...(ofList ? { items: await listed(page) } : {}) })
  }
  for (const one of DECISIONS) {
    const where = `${one.name} @ ${size.name}`
    try {
      reset()
      one.before()
      await page.goto(`${origin}/?i=${encodeURIComponent(one.item)}`)
      await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
      // A phone shows the list first: the row is pressed, as a finger would.
      if (!(await visible(page, '.icard-answer', one.press)))
        await page.evaluate(
          `[...document.querySelectorAll('a.row')].find((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(one.row)}))?.click()`,
        )
      await page.waitForSelector('.icard-answer', { state: 'visible', timeout: 8_000 })
      await page.waitForTimeout(450)
      note(
        'shows',
        where,
        await visible(page, '.icard-sets li', one.shows),
        `the card says “${one.shows}”`,
      )
      // Drawn is not pressed: nothing changed until it is.
      // Looking is said (`seen`); answering is not, until the press.
      const pressed = asked.filter((each) => each.verb === 'question' || each.verb === 'answer')
      note('unpressed', where, pressed.length === 0, 'nothing answered before the press')
      await shot(`${one.name}-before`, true)
      await pressOn(page, one.press)
      // Past the card's hold (`UNDO_MS`), so the answer is sent and what it did is said.
      await page.waitForTimeout(5_600)
      note(
        'did',
        where,
        (await page.evaluate(
          `document.querySelector('.card-did > span').title.includes(${JSON.stringify(one.did)})`,
        )) === true,
        `after the press its title says “${one.did}”`,
      )
      const line = (await page.evaluate(`(() => {
        const did = document.querySelector('.card-did > span')
        const undo = document.querySelector('.card-undo').getBoundingClientRect()
        const at = did.getBoundingClientRect()
        return { words: did.textContent, high: at.height / parseFloat(getComputedStyle(did).lineHeight),
          cut: did.scrollWidth > did.clientWidth + 1,
          beside: undo.left >= at.right && undo.top < at.bottom && at.top < undo.bottom }
      })()`)) as { words: string; high: number; cut: boolean; beside: boolean }
      note(
        'one line',
        where,
        line.high < 1.5 && !line.cut && line.beside,
        `“${line.words}”, ${line.high.toFixed(1)} lines${line.cut ? ', cut' : ''}, Undo ${line.beside ? 'beside it' : 'elsewhere'}`,
      )
      await shot(`${one.name}-after`, true)
      await page.goto(`${origin}/?v=settings&at=approvals`)
      await page.waitForTimeout(700)
      note('kept', where, await visible(page, 'body', one.setting), `Settings says ${one.setting}`)
      await shot(`${one.name}-settings`)
    } catch (problem) {
      await shot(`${one.name}-failed`)
      note('drawn', where, false, said(problem))
    }
  }
  // The filter's chip, naming two projects: one line, cut with an ellipsis, the whole on hover.
  try {
    reset()
    await page.goto(`${origin}/?p=harbor-web&p=parcel-api`)
    await page.waitForSelector('.pick-press', { state: 'attached', timeout: 8_000 })
    await page.waitForTimeout(300)
    const chip = (await page.evaluate(`(() => {
      const one = document.querySelector('.pick-press')
      const words = one.querySelector('.btn-words')
      const line = parseFloat(getComputedStyle(words).lineHeight)
      return { lines: Math.round(words.getBoundingClientRect().height / line), title: one.title }
    })()`)) as { lines: number; title: string }
    const where = `inbox-sets-filter @ ${size.name}`
    note('one line', where, chip.lines === 1, `the filter chip is ${chip.lines} line(s)`)
    note(
      'hover',
      where,
      chip.title === 'Only harbor-web, parcel-api',
      `its title is “${chip.title}”`,
    )
    await shot('inbox-sets-filter')
  } catch (problem) {
    note('drawn', `inbox-sets-filter @ ${size.name}`, false, said(problem))
  }
  note('quiet', size.name, noise.length === 0, noise.slice(0, 3).join('; ') || 'nothing thrown')
  await context.close()
  return files
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-inbox-sets-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const files: Shot[] = []
    for (const size of [SIZES[0], SIZES[6]])
      files.push(...(await looked(made, origin, state, size)))
    if (shots !== null) {
      note('shots', '—', files.length > 0, `${files.length} pictures in ${shots}`)
      // Beside the away harness's own list, for the done-gate to place these by (`screens.ts`).
      const list = join(shots, 'loads.json')
      const had = await readFile(list, 'utf8').then(
        (text) => JSON.parse(text) as unknown[],
        () => [],
      )
      const mine = files.map(({ file, items }) => ({
        file,
        ...(items
          ? { items, shows: `the Inbox’s list has ${items.join('; ') || 'nothing in it'}` }
          : {}),
        look: file.replace(/-(phone|desk)-light\.png$/, ''),
        loads: [
          'packages/web/src/assets/next/inbox-press.js',
          'packages/web/src/assets/next/inbox-card.js',
        ],
      }))
      await writeFile(list, `${JSON.stringify([...mine, ...had], null, 1)}\n`)
    }
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('inbox-sets', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
