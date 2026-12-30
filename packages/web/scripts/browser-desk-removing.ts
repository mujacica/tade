import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { TaskIn } from '../src/input.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projectionKey } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput, deskTasks } from '../test/desk-world.ts'
import { task as fixtureTask, NOW } from '../test/fixtures.ts'
import { actingStub } from '../test/harness.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  engine,
  findings,
  note,
  type Page,
  paired,
  SCRATCH,
  SIZES,
  shots,
  uncut,
} from './desk-harness.ts'

// Removing a finished agent in a real browser while the stream keeps saying
// the row is still there. The act is held open by this script, so the updates
// are known to arrive during removal and after its answer. A second removal
// fails and must draw its row back with the reason.
//
// Run from packages/web: node scripts/browser-desk-removing.ts --shots DIR

const SUCCESS = 'signal-bot/emoji-fix'
const FAILURE = 'signal-bot/busy-folder'
const WITNESS = 'signal-bot/witness'
const base = deskInput()
const original = deskTasks().find((one) => one.id === SUCCESS)
if (original === undefined) throw new Error('the finished agent fixture is gone')

const remodel = (one: TaskIn, over: Partial<TaskIn>): TaskIn => {
  const { mark: _mark, ...rest } = one
  return fixtureTask({ ...rest, ...over })
}
const finished = (id: string, title: string): TaskIn =>
  remodel(original, {
    id,
    title,
    branch: `tade/${title}`,
    state: 'merged',
    finished: true,
    lane: 'none',
    review: null,
    can: [...original.can, { verb: 'remove', how: 'now' }],
  })
const first: ReadonlyMap<string, TaskIn> = new Map([
  [SUCCESS, finished(SUCCESS, 'emoji-fix')],
  [FAILURE, finished(FAILURE, 'busy-folder')],
  [
    WITNESS,
    remodel(original, {
      id: WITNESS,
      title: 'witness-0',
      state: 'working',
      finished: false,
      lane: 'running',
      review: null,
    }),
  ],
])
let tasks: TaskIn[] = [...first.values()]
let clock = NOW
const streams = new Streams()
const held = new Map<string, { reach: Reach; made: ReturnType<typeof projector> }>()
const requests = new Map<string, { was: string; resolve: (outcome: Outcome) => void }>()

function inputOf(reach: Reach) {
  return {
    ...base,
    reach,
    tasks,
    projects: base.projects.filter((one) => one.name === 'signal-bot'),
    queue: base.queue.filter((one) => one.project === 'signal-bot'),
  }
}

/** One projection beat, with a witness row whose new name proves it landed. */
function update(n: number): void {
  clock += 1_000
  tasks = tasks.map((one) =>
    one.id === WITNESS ? { ...one, title: `witness-${n}`, movedAt: clock } : one,
  )
  for (const [key, one] of held) {
    const delta = one.made.beat(inputOf(one.reach), clock)
    if (delta !== null) streams.push(key, delta, clock)
  }
}

function listed(id: string, yes: boolean): void {
  tasks = tasks.filter((one) => one.id !== id)
  const one = first.get(id)
  if (yes && one !== undefined) tasks.push({ ...one, movedAt: clock })
}

async function serve(home: string) {
  const tickets = new Tickets()
  const acting = actingStub({
    remove: (call) => {
      let resolve: (outcome: Outcome) => void = () => {}
      const promise = new Promise<Outcome>((done) => {
        resolve = done
      })
      requests.set(call.task, { was: call.was, resolve })
      return promise
    },
  })
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, installing: false },
    acting,
    streams,
    menus: {
      menu: async () => ({
        items: [
          {
            id: 'remove',
            label: 'Remove agent',
            off: null,
            note: null,
            divider: false,
            danger: true,
            act: { kind: 'verb', verb: 'remove' },
            remove: { lines: [], anyway: false, resume: false, finish: false },
          },
        ],
      }),
    },
    readingFor: (reach: Reach) => {
      const key = projectionKey(reach)
      const one = held.get(key) ?? { reach, made: projector(inputOf(reach), NOW) }
      held.set(key, one)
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

async function requested(task: string) {
  const stop = Date.now() + 12_000
  for (;;) {
    const one = requests.get(task)
    if (one !== undefined) return one
    if (Date.now() > stop) throw new Error(`no removal request for ${task}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function answered(page: Page): Promise<unknown> {
  return (
    page as unknown as {
      waitForResponse(predicate: (response: { url(): string }) => boolean): Promise<unknown>
    }
  ).waitForResponse((response) => response.url().includes('/api/act/remove'))
}

const visible = (page: Page, title: string) =>
  page.evaluate(
    `[...document.querySelectorAll('.side .ag')].some((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(title)}))`,
  ) as Promise<boolean>

async function witness(page: Page, n: number): Promise<void> {
  await until(
    page,
    `[...document.querySelectorAll('.side .ag')].some((one) => one.checkVisibility() && one.textContent.includes('witness-${n}'))`,
  )
}

async function shot(page: Page, name: string): Promise<void> {
  if (shots === null) return
  await mkdir(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

async function remove(page: Page, title: string): Promise<void> {
  // Row actions are drawn under the pointer, as they are for a person.
  await (page as unknown as { hover(selector: string): Promise<void> }).hover(
    `.side .ag:has-text(${JSON.stringify(title)})`,
  )
  await page.click(`button[aria-label="Close agent: ${title}"]`)
  await until(
    page,
    `![...document.querySelectorAll('.side .ag')].some((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(title)}))`,
  )
}

async function flow(made: Awaited<ReturnType<typeof engine>>, origin: string, state: object) {
  if (made === null) return
  const context = await contextOf(made, SIZES[6], true, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  try {
    await page.goto(`${origin}/?v=agents&j=signal-bot`)
    await page.waitForSelector('button[aria-label="Close agent: emoji-fix"]')
    await uncut(page, 'removing @ desk')
    await shot(page, 'removing-before')

    await remove(page, 'emoji-fix')
    const success = await requested(SUCCESS)
    // Still listed on every one of these updates, while the act is held open.
    for (let n = 1; n <= 4; n++) {
      update(n)
      await witness(page, n)
      if (await visible(page, 'emoji-fix')) throw new Error(`emoji-fix returned at update ${n}`)
      await page.waitForTimeout(250)
    }
    const went = answered(page)
    success.resolve({ did: true, rev: 'gone', said: 'removed' })
    await went
    // The answer is not the row list: stale updates after it must not revive it.
    for (let n = 5; n <= 6; n++) {
      update(n)
      await witness(page, n)
      if (await visible(page, 'emoji-fix'))
        throw new Error(`emoji-fix returned after its answer at ${n}`)
    }
    await shot(page, 'removing-stale-updates')
    listed(SUCCESS, false)
    update(7)
    await witness(page, 7)
    if (await visible(page, 'emoji-fix'))
      throw new Error('emoji-fix returned after the list dropped it')
    note(
      'stays gone',
      'desk',
      true,
      'hidden during the act, after its answer, and after the list dropped it',
    )
    await shot(page, 'removing-gone')

    await remove(page, 'busy-folder')
    const failure = await requested(FAILURE)
    // The source can omit the row while the removal is going.
    listed(FAILURE, false)
    update(8)
    await witness(page, 8)
    const refused = answered(page)
    failure.resolve({
      did: false,
      rev: failure.was,
      said: 'could not remove signal-bot/busy-folder: git said the worktree is busy',
    })
    await refused
    // Its unhide arrives on the next projection, with the reason already shown.
    listed(FAILURE, true)
    update(9)
    await witness(page, 9)
    await until(
      page,
      `document.querySelector('.toast')?.textContent.includes('git said the worktree is busy') === true`,
    )
    if (!(await visible(page, 'busy-folder')))
      throw new Error('the failed removal did not bring its row back')
    note(
      'failure returns',
      'desk',
      true,
      'the row and “git said the worktree is busy” are both drawn',
    )
    await shot(page, 'removing-failed')
    note('no page errors', 'desk', noise.length === 0, noise.join('; ') || 'nothing thrown')
  } finally {
    await context.close()
  }
}

async function main(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'desk-removing-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    await flow(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'removal', where: '—', verdict: 'fail', said: said(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
