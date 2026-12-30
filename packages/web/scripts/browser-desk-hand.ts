import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { type Asked, waitingItems } from '@tade/core/pure'
import type { Outcome, WebActing } from '../src/acting.ts'
import type { AskCall, WebAsking } from '../src/asking.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said as problemSaid, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk, said } from '../test/desk-talk-world.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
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

// Hand to Tade in a real browser, on a phone and a desk: one press sends the
// item as the person's line, a double press sends once, and the composer keeps
// what was already typed. Run by hand, never in CI:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//     node packages/web/scripts/browser-desk-hand.ts --shots /tmp/hand-shots

const QUESTION: Asked = {
  id: 'q-hand',
  question: 'Should this Inbox item go to Tade now?',
  options: ['Yes, send it', 'No, leave it'],
  recommended: 0,
  by: 'orchestrator',
  to: 'person',
  about: null,
  task: null,
  why: null,
  at: NOW - 60_000,
  answered: null,
}
const ITEM = 'asked:q-hand'
const messages: AskCall[] = []
let conversation = deskTalk({ lines: [] })
let streams = new Streams()
const held = new Map<string, ReturnType<typeof projector>>()
const reaches = new Map<string, Reach>()

const did = (verb: string, call: { was: string }): Promise<Outcome> =>
  Promise.resolve({ did: true, rev: call.was, said: `${verb}: done.` })
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [name, (call: { was: string }) => did(name, call)]),
]) as unknown as WebActing

function inputOf(reach: Reach | null) {
  const waiting = waitingItems({ tasks: [], asked: [QUESTION], now: NOW })
  const lines = conversation.lines.map((line) =>
    reach !== null && line.from === 'dev_7f3a9c21' ? { ...line, from: reach.device } : line,
  )
  return deskInput({
    ...(reach === null ? {} : { reach }),
    talk: { ...conversation, lines },
    inbox: { waiting: waiting.map((one) => ({ ...one, doc: null })), answered: [] },
  })
}

function beat(): void {
  for (const [device, made] of held) {
    const delta = made.beat(inputOf(reaches.get(device) ?? null), NOW)
    if (delta !== null) streams.push(device, delta, Date.now())
  }
}

const asking: WebAsking = {
  unlocked: () => true,
  ask: (call) => {
    messages.push(call)
    conversation = {
      ...conversation,
      lines: [
        ...conversation.lines,
        said('asked', -0.001 * messages.length, call.said, {
          ...(call.key === undefined ? {} : { key: call.key }),
        }),
      ],
    }
    beat()
    return Promise.resolve({ did: true, rev: conversation.rev, said: 'Tade is answering' })
  },
  stop: () => Promise.resolve({ did: true, rev: conversation.rev, said: 'Stopped.' }),
}

async function serve(home: string) {
  conversation = deskTalk({ lines: [] })
  streams = new Streams()
  held.clear()
  reaches.clear()
  messages.length = 0
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    asking,
    streams,
    readingFor: (reach: Reach) => {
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

async function handed(made: Engine, origin: string, state: object, size: Size): Promise<void> {
  const where = size.name
  const context = await contextOf(made, size, false, state)
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (one) => errors.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') errors.push(one.text?.() ?? '')
  })
  // Type first, then leave the conversation for the Inbox. The hand-over
  // must not put its own words into this draft or clear it.
  await page.goto(`${origin}/?v=tade`)
  await page.waitForSelector('.talk-dock textarea', { timeout: 8_000 })
  await page.fill('.talk-dock textarea', 'keep this unsent')
  await page.goto(`${origin}/?i=${encodeURIComponent(ITEM)}`)
  await page.waitForSelector('.icard-hand', { timeout: 8_000 })
  // Two presses on the same button: the second is the double-press case,
  // not a second item and not a retry with a new idempotency key.
  await page.evaluate(`globalThis.__handButton = document.querySelector('.icard-hand')`)
  await page.click('.icard-hand')
  await page.evaluate(`globalThis.__handButton?.click()`)
  await page.waitForTimeout(500)
  note('no browser errors', where, errors.length === 0, errors.join('; '))
  const body = messages[0]
  note(
    'sends once at once',
    where,
    messages.length === 1 && body?.inbox?.[0] === ITEM,
    JSON.stringify(messages),
  )
  const draft = (await page.evaluate(
    `document.querySelector('.talk-dock textarea')?.value ?? ''`,
  )) as string
  note('keeps the unsent composer', where, draft === 'keep this unsent', draft)
  const lines = (await page.evaluate(`document.querySelector('.tlist')?.innerText ?? ''`)) as string
  note(
    'lands as the person’s line',
    where,
    lines.includes('Please settle this Inbox item'),
    lines.slice(-240),
  )
  await uncut(page, where)
  if (shots !== null) {
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `hand-${where}.png`) })
  }
  await context.close()
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  for (const size of [SIZES[0], SIZES[6]]) {
    const home = await mkdtemp(join(SCRATCH, 'tade-away-hand-'))
    const { server, origin, tickets } = await serve(home)
    try {
      const state = await paired(made, origin, tickets)
      await handed(made, origin, state, size)
    } finally {
      await server.close()
      await rm(home, { recursive: true, force: true })
    }
  }
  await made.close()
}

await run().catch((problem) => note('hand', '—', false, problemSaid(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
