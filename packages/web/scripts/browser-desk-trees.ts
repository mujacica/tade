import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Moved, type Outcome, Unsure, type WebActing } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { blobOf } from '../src/trees.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import {
  CHECKS,
  FILES,
  LOG,
  PROJECT,
  REVIEWS,
  TASK,
  treesInput,
  treesWorld,
} from '../test/desk-trees-world.ts'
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
  type Size,
  shots,
  spoken,
  uncut,
} from './desk-harness.ts'

// A project's work on the Desk, in a real browser, at every size it is for: its
// changes, commits, checks and their logs, reviews and files, and the presses
// that run, overrule and merge. It looks, and it uses them. Run as
// `browser-desk.ts` is, by hand and never in CI.

let trees = treesWorld()
let refuse: string | null = null
const asked: Record<string, unknown>[] = []
/** Said for `refuse`, what the machine answers is that nobody knows. */
const UNKNOWN = 'unknown'
const WORDS = 'A redirect is fine here.\nCould it say which link it followed?'
const did = (verb: string, call: { was: string }): Promise<Outcome> => {
  asked.push({ verb, ...call })
  if (refuse === UNKNOWN) return Promise.reject(new Unsure('it took too long'))
  // A save refused as the window refuses one (`web-save.ts`): the file was written
  // at the machine since it was read, so what is there now is not what was read.
  if (refuse !== null && verb === 'save') {
    const { path = '' } = call as { path?: string }
    const now = `${trees.texts[path] ?? ''}// written at the machine\n`
    trees.texts[path] = now
    return Promise.reject(new Moved(refuse, blobOf(Buffer.from(now))))
  }
  const said = call as { words?: string; thread?: string }
  // What was posted about all of it is among its comments on the next read.
  if (refuse === null && verb === 'comment' && said.thread === '') {
    const body = said.words ?? ''
    const mine = { id: 'mine', by: 'mona', bot: false, at: '2026-12-01T10:00:00Z', body }
    trees.remarks = [...(trees.remarks ?? []), mine]
  }
  // What was saved is what the file holds on the next read, as on a machine.
  if (refuse === null && verb === 'save') {
    const { path, text } = call as { path?: string; text?: string }
    if (path !== undefined && text !== undefined) trees.texts[path] = text
  }
  return Promise.resolve(
    refuse === null
      ? { did: true, rev: call.was, said: `${verb}: done.` }
      : { did: false, rev: call.was, said: refuse },
  )
}
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [name, (call: { was: string }) => did(name, call)]),
]) as unknown as WebActing

const held = new Map<string, ReturnType<typeof projector>>()

async function serve(home: string) {
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams: new Streams(),
    trees: { read: (kind, wanted) => trees.read(kind, wanted) },
    readingFor: (reach: Reach) => {
      const made = held.get(reach.device) ?? projector(treesInput(true, { reach }), NOW)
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

function world(): void {
  trees = treesWorld()
  asked.length = 0
  refuse = null
}

/** Every check that is asked here passed. */
function green(): void {
  trees.state = 'pass'
  trees.checks = [CHECKS[1]!]
}

/** Only the looks with one of these in their name: `--look=findings` or `--look=a,b`. */
const LOOK = (
  process.argv.find((one) => one.startsWith('--look='))?.slice('--look='.length) ?? ''
).split(',')

const MINE = `j=${PROJECT}&w=${TASK}`
/** A long file of the agent's own tree, edited in the page. */
const EDITED = 'src/links/check.ts'
const AT_FILE = `?v=files&${MINE}&at=${EDITED}`
/** Why a save was refused, as the window says it where the file moved. */
const MOVED = `${EDITED} changed since it was opened`
const OWN = `j=${PROJECT}`
const LOG_AT = 'tests+abc123-0011aabb.log'

const LOOKS: { name: string; path: string; before?(): void; does?(page: Page): Promise<void> }[] = [
  { name: 'tree-changes', path: `?v=changes&${MINE}` },
  {
    name: 'tree-changes-down',
    path: `?v=changes&${MINE}`,
    does: async (page) => {
      for (const one of ['pnpm-lock', 'docs/', 'public/']) await press(page, '.file-fold', one)
      await down(page)
    },
  },
  { name: 'tree-green', path: `?v=changes&${MINE}`, before: green },
  {
    name: 'tree-red-there',
    path: `?v=changes&${MINE}`,
    before: () => {
      green()
      trees.reviews[0] = { ...REVIEWS[0]!, checks: 'failed' }
    },
  },
  {
    name: 'tree-not-run',
    path: `?v=changes&${MINE}`,
    before: () => {
      trees.state = 'unknown'
      trees.checks = [CHECKS[2]!]
    },
  },
  {
    name: 'tree-red-sure',
    path: `?v=changes&${MINE}`,
    does: (page) => press(page, '.band.merge button', 'Merge'),
  },
  {
    name: 'tree-sure',
    path: `?v=changes&${MINE}`,
    before: green,
    does: (page) => press(page, '.band.merge button', 'Merge'),
  },
  {
    name: 'tree-refused',
    path: `?v=changes&${MINE}`,
    before: () => {
      green()
      refuse = 'GitHub refused: the branch is protected, and 1 more approval is needed'
    },
    does: async (page) => {
      await press(page, '.band.merge button', 'Merge')
      await press(page, '.band.merge button', 'Merge')
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'tree-shared',
    path: `?v=changes&${MINE}`,
    before: () => {
      trees.shared = true
    },
  },
  {
    name: 'tree-findings-part',
    path: `?v=changes&${MINE}`,
    before: () => {
      trees.findings = [trees.findings[1]!]
      trees.judged = {
        all: 1,
        part: '3 files were too long to read whole',
        trouble: 'the judge did not answer in time',
      }
    },
    does: (page) =>
      page
        .evaluate(`document.querySelector('.tree-changes .findings').scrollIntoView()`)
        .then(() => {}),
  },
  {
    name: 'tree-findings',
    path: `?v=checks&${OWN}`,
    does: (page) =>
      page
        .evaluate(`document.querySelector('.checks-all .findings').scrollIntoView()`)
        .then(() => {}),
  },
  { name: 'tree-own', path: `?v=changes&${OWN}` },
  { name: 'tree-commits', path: `?v=commits&${MINE}` },
  { name: 'tree-commit', path: `?v=commits&${MINE}&at=${'1'.padStart(40, 'c')}` },
  { name: 'tree-checks', path: `?v=checks&${MINE}` },
  {
    name: 'tree-overrule',
    path: `?v=checks&${OWN}`,
    does: async (page) => {
      await press(page, 'button', 'Overrule the red')
      await page.fill('.overrule textarea', 'The link farm is down everywhere, and ours is not.')
      await page.evaluate(`document.querySelector('.overrule').scrollIntoView({ block: 'end' })`)
    },
  },
  {
    name: 'tree-running',
    path: `?v=checks&${OWN}`,
    before: () => {
      trees.over = {
        running: { since: '', by: 'you', done: 1, total: 3 },
        overruled: {
          by: 'you',
          reason: 'The link farm is down everywhere',
          at: '',
          scope: 'this project',
          until: new Date(NOW + 3_600_000).toISOString(),
        },
      }
    },
  },
  { name: 'tree-log', path: `?v=checks&${MINE}&at=${LOG_AT}` },
  { name: 'tree-log-end', path: `?v=checks&${MINE}&at=types` },
  { name: 'tree-reviews', path: `?v=reviews&${OWN}` },
  { name: 'tree-review', path: `?v=reviews&${OWN}&at=412` },
  {
    name: 'tree-review-down',
    path: `?v=reviews&${OWN}&at=412`,
    does: (page) =>
      page
        .evaluate(`document.querySelector('.thread')?.scrollIntoView({ block: 'start' })`)
        .then(() => {}),
  },
  {
    name: 'tree-remarks',
    path: `?v=reviews&${OWN}&at=412`,
    does: (page) =>
      page
        .evaluate(
          `document.querySelector('.remark')?.closest('.sec').scrollIntoView({ block: 'start' })`,
        )
        .then(() => {}),
  },
  {
    name: 'tree-comment',
    path: `?v=reviews&${OWN}&at=412`,
    does: (page) => written(page, 'header .btn:has-text("Comment")', WORDS),
  },
  {
    name: 'tree-comment-check',
    path: `?v=reviews&${OWN}&at=412`,
    does: async (page) => {
      await written(page, 'header .btn:has-text("Comment")', WORDS)
      await page.click('.say [type="submit"]')
      await page.waitForTimeout(400)
    },
  },
  {
    name: 'tree-reply-check',
    path: `?v=reviews&${OWN}&at=412`,
    does: async (page) => {
      await written(page, '.thread .btn:has-text("Reply")', `${WORDS}\n\n<b>not bold</b>`)
      await page.click('.say [type="submit"]')
      await page.waitForTimeout(400)
    },
  },
  {
    name: 'tree-comment-unknown',
    path: `?v=reviews&${OWN}&at=412`,
    does: async (page) => {
      await written(page, 'header .btn:has-text("Comment")', WORDS)
      await page.click('.say [type="submit"]')
      refuse = UNKNOWN
      await page.click('.say .btn:has-text("Post it as mona")')
      await page.waitForTimeout(400)
    },
  },
  {
    name: 'tree-comment-off',
    path: `?v=reviews&${OWN}&at=412`,
    before: () => {
      trees.review = {
        saying: { as: '', where: '', rev: '', why: 'gh is not signed in: run `gh auth login`' },
      }
    },
    does: (page) =>
      page
        .evaluate(`document.querySelector('.thread')?.scrollIntoView({ block: 'center' })`)
        .then(() => {}),
  },
  { name: 'tree-review-red', path: `?v=reviews&${OWN}&at=415` },
  { name: 'tree-files', path: `?v=files&${OWN}` },
  { name: 'tree-file', path: `?v=files&${OWN}&at=src/links/check.ts` },
  {
    name: 'tree-slow',
    path: `?v=changes&${OWN}`,
    before: () => {
      trees.why = { changes: 'slow', checks: 'unread' }
    },
  },
  { name: 'tree-line', path: `?v=changes&${MINE}`, does: lined },
  { name: 'tree-line-file', path: `?v=files&${MINE}&at=src/links/check.ts`, does: lined },
  { name: 'tree-file-mine', path: `?v=files&${MINE}&at=src/links/check.ts` },
  { name: 'tree-project', path: `?v=project&j=${PROJECT}` },
  { name: 'tree-agent', path: `?t=${TASK}` },
  { name: 'tree-for-you', path: '' },
  // A file edited in the page, and a change's lines kept as comments (the Away spike's piece 7).
  { name: 'tree-edit', path: AT_FILE, does: (page) => editing(page) },
  {
    name: 'tree-edit-typed',
    path: AT_FILE,
    does: async (page) => {
      await editing(page)
      await typedIn(page, 'export const line0 = 10')
    },
  },
  {
    name: 'tree-edit-saved',
    path: AT_FILE,
    does: async (page) => {
      await editing(page)
      await typedIn(page, 'export const line0 = 10')
      await saving(page)
    },
  },
  {
    name: 'tree-edit-refused',
    path: AT_FILE,
    before: () => {
      refuse = MOVED
    },
    does: async (page) => {
      await editing(page)
      await typedIn(page, 'export const line0 = 10')
      await saving(page)
    },
  },
  {
    name: 'tree-edit-held',
    path: `?v=files&${MINE}&at=src/links/keys.ts`,
    before: () => {
      trees.texts['src/links/keys.ts'] = 'export const KEY = "sk-live-0000"\n'
    },
    does: (page) => editing(page),
  },
  {
    name: 'tree-edit-change',
    path: `?v=changes&${MINE}`,
    does: (page) => editing(page, '.file-edit', 'Edit this file'),
  },
  { name: 'tree-comments', path: `?v=changes&${MINE}`, does: (page) => commentedOn(page) },
  // Approved and resolved as the person, and where a check runs (the Away spike's piece 4).
  {
    name: 'tree-approve-sure',
    path: `?v=reviews&${OWN}&at=415`,
    does: (page) => press(page, 'section.band button', 'Approve'),
  },
  {
    name: 'tree-resolved',
    path: `?v=reviews&${OWN}&at=412`,
    does: async (page) => {
      await press(page, '.thread button', 'Resolve')
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'tree-where',
    path: `?v=checks&${MINE}`,
    does: async (page) => {
      await press(page, '.checks-list button', 'Leave it to CI')
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'tree-comments-sent',
    path: `?v=changes&${MINE}`,
    does: async (page) => {
      await commentedOn(page)
      await press(page, '.wcomments button', 'Send them')
      await page.waitForTimeout(400)
    },
  },
]

/** The editor opened on a file, by the press that says Edit, and all of it read. */
async function editing(page: Page, selector = '.stand-row button', words = 'Edit'): Promise<void> {
  await press(page, selector, words)
  await page.waitForSelector('dialog.wedit[open]', { timeout: 8_000 })
  await page.waitForTimeout(500)
}

/** A line typed at the top, as a person would: the whole file is too much to fill in. */
async function typedIn(page: Page, line: string): Promise<void> {
  await page.evaluate(
    `{ const one = document.querySelector('.wedit-text'); one.focus(); one.setSelectionRange(0, 0) }`,
  )
  await page.keyboard.type(`${line}\n`)
  await page.waitForTimeout(150)
}

async function saving(page: Page): Promise<void> {
  await press(page, 'dialog.wedit button', 'Save')
  await page.waitForTimeout(500)
}

/** Two lines of a change kept as comments on them, and nothing sent. */
async function commentedOn(page: Page): Promise<void> {
  await page.waitForTimeout(400)
  for (const [at, words] of [
    [6, 'Why is this one not awaited?'],
    [9, 'This reads the same file twice.'],
  ] as const) {
    await lineAt(page, at)
    await page.waitForSelector('dialog.wline:not(.wedit)[open] textarea', { timeout: 8_000 })
    await page.fill('dialog.wline:not(.wedit)[open] textarea', words)
    await press(page, 'dialog.wline:not(.wedit)[open] button', 'Add as a comment')
  }
  await page.evaluate(`document.querySelector('.wcomments')?.scrollIntoView({ block: 'start' })`)
  await page.waitForTimeout(250)
}

/** The `n`th line that can be pressed, pressed once it is drawn: a loaded machine draws late. */
async function lineAt(page: Page, n: number): Promise<void> {
  for (let tries = 0; tries < 40; tries += 1) {
    const there = await page.evaluate(
      `document.querySelectorAll('.dl[role="option"]').length > ${n}`,
    )
    if (there === true) break
    await page.waitForTimeout(200)
  }
  await page.evaluate(`document.querySelectorAll('.dl[role="option"]')[${n}].click()`)
}

/** A line pressed, and something written of it. */
async function lined(page: Page): Promise<void> {
  await page.waitForTimeout(400)
  await lineAt(page, 6)
  await page.waitForTimeout(250)
  await page.fill('.wline textarea', 'What happens here when it is slow?')
}

/** A press on Comment or Reply, and something written there, as a person does it. */
async function written(page: Page, opens: string, words: string): Promise<void> {
  await page.click(`.tree-reviews ${opens}`)
  await page.waitForSelector('.say[open] textarea', { timeout: 8_000 })
  await page.fill('.say textarea', words)
}

async function down(page: Page): Promise<void> {
  await page.evaluate(
    `{ const one = document.querySelector('.tree-screen .scroll'); one.scrollTop = 700 }`,
  )
  await page.waitForTimeout(200)
}

async function press(page: Page, selector: string, words: string): Promise<void> {
  await page.evaluate(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.checkVisibility() && one.textContent.trim().startsWith(${JSON.stringify(words)}))?.click()`,
  )
  await page.waitForTimeout(250)
}

async function opened(made: Engine, size: Size, dark: boolean, state: object) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  // An editor with something unsaved asks before the page is left; the next look leaves it.
  page.on('dialog', (one) => void one.accept?.())
  return { context, page, noise }
}

async function go(page: Page, origin: string, path: string): Promise<void> {
  await page.goto(`${origin}/${path}`)
  await page.waitForSelector('.row, .screen .mh', {
    state: 'attached',
    timeout: 8_000,
  })
  await page.waitForTimeout(700)
}

async function looked(
  made: Engine,
  origin: string,
  state: object,
  size: Size,
  dark: boolean,
): Promise<void> {
  const { context, page, noise } = await opened(made, size, dark, state)
  for (const look of LOOKS.filter((one) => LOOK.some((part) => one.name.includes(part)))) {
    const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
    try {
      world()
      look.before?.()
      await go(page, origin, look.path)
      await look.does?.(page)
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
  // What was refused is a 409, which the browser says itself.
  const loud = noise.filter((one) => !/status of 4/.test(one))
  note(
    'quiet',
    `${size.name} ${dark ? 'dark' : 'light'}`,
    loud.length === 0,
    loud.slice(0, 3).join('; ') || 'nothing thrown or logged',
  )
  await context.close()
}

const has = async (page: Page, selector: string, words: string) =>
  (await page.evaluate(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((one) => one.checkVisibility() && one.textContent.includes(${JSON.stringify(words)}))`,
  )) === true

/** A line told to its agent: by a tap and by the keyboard, in its box and never sent. */
async function told(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of SIZES) {
    world()
    const { context, page, noise } = await opened(made, size, false, state)
    const where = `told ${size.name}`
    const box = async () => {
      await page.waitForSelector('.pane .dock textarea', { timeout: 8_000 })
      await page.waitForTimeout(400)
      return String(await page.evaluate(`document.querySelector('.pane .dock textarea').value`))
    }
    await go(page, origin, `?v=changes&${MINE}`)
    await page.waitForTimeout(500)
    const pressed = '.dl.is-add[role="option"]'
    const line = String(
      await page.evaluate(`document.querySelector('${pressed} .dl-n').textContent`),
    )
    await page.click(pressed)
    await page.fill('.wline textarea', 'Why this?')
    await page.click('.wline button[type="submit"]')
    const first = await box()
    note('in the box', where, first.endsWith(`:${line}: Why this?`), first)
    note('its agent', where, page.url().includes(`t=${TASK}`), page.url())
    await measured(page, size, where)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-line-box-${size.name}.png`) })
    await page.goBack()
    await page.waitForTimeout(600)
    await page.evaluate(`document.querySelector('.dl[role="option"][tabindex="0"]').focus()`)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    await page.keyboard.type('And this?')
    await page.click('.wline button[type="submit"]')
    const both = await box()
    note('and another', where, both.startsWith(`${first}\n`) && both.endsWith('And this?'), both)
    note('nothing sent', where, asked.length === 0, `${asked.length} sent`)
    await page.fill('.pane .dock textarea', '')
    note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** What was written of a line, with the page closed and opened again. */
async function keptLine(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of SIZES) {
    world()
    const { context, page, noise } = await opened(made, size, false, state)
    const where = `kept ${size.name}`
    const line = async (n: number) => {
      await lineAt(page, n)
      await page.waitForTimeout(250)
      return String(await page.evaluate(`document.querySelector('.wline textarea').value`))
    }
    const again = async () => {
      await go(page, origin, `?v=changes&${MINE}`)
      await page.waitForTimeout(500)
    }
    await again()
    await line(6)
    await page.fill('.wline textarea', 'half a thought')
    const warns = await page.evaluate(
      `(() => { const one = new Event('beforeunload', { cancelable: true }); dispatchEvent(one); return one.defaultPrevented })()`,
    )
    note('no warning', where, warns === false, String(warns))
    await again()
    const back = await line(6)
    note('it is back', where, back === 'half a thought', back)
    await measured(page, size, where)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-line-kept-${size.name}.png`) })
    await page.evaluate(`document.querySelector('.wline').close()`)
    const other = await line(8)
    note('not another line’s', where, other === '', other)
    await page.evaluate(`document.querySelector('.wline').close()`)
    await line(6)
    await page.click('.wline button[type="submit"]')
    await page.waitForSelector('.pane .dock textarea', { timeout: 8_000 })
    await page.waitForTimeout(400)
    const kept = String(await page.evaluate(`localStorage.getItem('tade.next.unsent')`))
    note('once', where, kept.split('half a thought').length === 2 && !kept.includes('line'), kept)
    note('nothing sent', where, asked.length === 0, `${asked.length} sent`)
    note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** What presses a line did not load: said, and asked for again by a press. */
async function unread(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    world()
    const { context, page } = await opened(made, size, false, state)
    const where = `unread ${size.name}`
    let down = true
    await context.route('**/next/tree-line.js', async (route) => {
      if (down) await route.fulfill({ status: 503, body: '' })
      else await route.fulfill({ response: await route.fetch() })
    })
    await go(page, origin, `?v=changes&${MINE}`)
    await page.waitForTimeout(800)
    const says = () => has(page, '.piece-foot [role="status"]', 'You cannot press a line here')
    note('said', where, await says(), 'why no line can be pressed')
    note('drawn', where, await has(page, '.dl.is-add', ''), 'the change is there all the same')
    await measured(page, size, where)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-line-unread-${size.name}.png`) })
    down = false
    await press(page, '.piece-foot button', 'Try again')
    await page.waitForTimeout(800)
    const on = await page.evaluate(`document.querySelector('.dl.is-add[role="option"]') !== null`)
    note('again', where, on === true && !(await says()), 'lines are pressed after Try again')
    await context.close()
  }
}

/** Read, run, overruled and merged, by keyboard and by press. */
async function used(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, SIZES[6], false, state)
  const ready = async () => page.waitForTimeout(600)
  await go(page, origin, `?t=${TASK}`)
  // The window's word for it (`actions`), so by its class rather than its words.
  await page.evaluate(`document.querySelector('.pane .to-changes')?.click()`)
  await ready()
  note('opened', 'used', page.url().includes('v=changes'), page.url())
  note('diff', 'used', await has(page, '.dl.is-add', 'AbortSignal'), 'its first diff is drawn')
  await press(page, '.file-fold', 'pnpm-lock.yaml')
  await ready()
  for (let n = 0; n < 12; n += 1) await press(page, '.file-body button', 'Show more of it')
  const rows = Number(await page.evaluate(`document.querySelectorAll('.dl.is-add').length`))
  note('whole', 'used', rows === 3_009, `${rows} lines added are drawn`)
  await page.keyboard.press('m')
  await page.keyboard.press('m')
  note('red', 'used', asked.length === 0, `${asked.length} sent by its key with a check red`)
  green()
  await go(page, origin, `?v=changes&${MINE}`)
  await page.keyboard.press('m')
  await page.waitForTimeout(200)
  note('asks twice', 'used', asked.length === 0, `${asked.length} sent after one press`)
  await page.keyboard.press('m')
  await page.waitForTimeout(400)
  const merged = asked.at(-1) ?? {}
  note('merged', 'used', merged.verb === 'merge' && merged.review === 412, JSON.stringify(merged))
  world()
  await go(page, origin, `?v=checks&${MINE}`)
  await press(page, '.run-checks button', 'Run the checks')
  await page.waitForTimeout(400)
  note('ran', 'used', asked.at(-1)?.verb === 'check', JSON.stringify(asked.at(-1)))
  await press(page, '.check a', 'Read its log')
  await ready()
  const end = (await page.evaluate(
    `{ const one = document.querySelector('.tree-screen .scroll'); one.scrollHeight - one.scrollTop - one.clientHeight }`,
  )) as number
  note('log', 'used', end < 60, `a log opens ${end}px from its end`)
  for (let n = 0; n < 8; n += 1) await press(page, '.text button', 'Show what came before')
  const log = await page.evaluate(`document.querySelector('.text-body').textContent`)
  note('whole log', 'used', log === LOG, `${String(log).length} of ${LOG.length} characters`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  note('back', 'used', page.url().endsWith(`v=checks&j=${PROJECT}&w=${TASK}`), page.url())
  await press(page, 'button', 'Overrule the red')
  await page.keyboard.type('It is down everywhere')
  await press(page, '.overrule button', 'Overrule it')
  await press(page, '.overrule button', 'Overrule it')
  await page.waitForTimeout(400)
  const over = asked.at(-1) ?? {}
  note(
    'overruled',
    'used',
    over.verb === 'overrule' &&
      over.reason === 'It is down everywhere' &&
      over.scope === 'next push',
    JSON.stringify(over),
  )
  // Found by name.
  await page.keyboard.press('Escape')
  await page.keyboard.press('/')
  await page.keyboard.type(`files of ${PROJECT}`)
  await page.keyboard.press('Enter')
  await ready()
  note('found', 'used', page.url().includes(`v=files&j=${PROJECT}`), page.url())
  await press(page, '.entry a', 'src/')
  await ready()
  await press(page, '.entry a', 'index.ts')
  await ready()
  note('file', 'used', await has(page, '.text-body', 'links/check.ts'), 'a file is drawn')
  await page.goBack()
  await page.waitForTimeout(400)
  note('back', 'used', page.url().endsWith('at=src/'), page.url())
  // The review that waits for the person is an Inbox row, and its card opens on its screen.
  await go(page, origin, '')
  await ready()
  await page.evaluate(
    `[...document.querySelectorAll('a.row')].find((one) => one.textContent.includes('#415'))?.click()`,
  )
  await ready()
  await page.evaluate(`document.querySelector('a.icard-open[href*="v=reviews"]')?.click()`)
  await ready()
  note(
    'review',
    'used',
    page.url().includes('v=reviews') && page.url().includes('at=415'),
    page.url(),
  )
  note('quiet', 'used', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

/** A comment and a reply, written, shown back and sent once; and one nobody knows about. */
async function commented(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    world()
    const { context, page, noise } = await opened(made, size, false, state)
    const where = `comment ${size.name}`
    const of = `?v=reviews&${OWN}&at=412`
    const post = '.say .btn:has-text("Post it as mona")'
    const check = async () => {
      await page.click('.say [type="submit"]')
      await page.waitForSelector(post, { timeout: 8_000 })
    }
    await go(page, origin, of)
    await written(page, 'header .btn:has-text("Comment")', WORDS)
    await check()
    note('shown first', where, asked.length === 0, `${asked.length} sent before the press`)
    const back = String(await page.evaluate(`document.querySelector('.say-words').textContent`))
    note('its words', where, back === WORDS, back)
    // A script on the page is no press.
    await page.evaluate(
      `[...document.querySelectorAll('.say .btn')].find((one) => one.textContent.startsWith('Post it')).click()`,
    )
    await page.waitForTimeout(300)
    note('no script', where, asked.length === 0, `${asked.length} sent by a script's press`)
    await page.click(post)
    await page.waitForTimeout(400)
    const one = asked.at(-1) ?? {}
    note(
      'posted',
      where,
      asked.length === 1 && one.verb === 'comment' && one.words === WORDS && one.thread === '',
      JSON.stringify(one),
    )
    note('said', where, await has(page, '.say .came', 'done.'), 'it says what came of it')
    await measured(page, size, where)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-comment-posted-${size.name}.png`) })
    await page.click('.say .btn:has-text("Close")')
    const mine = String(
      await page.evaluate(`[...document.querySelectorAll('.remark')].at(-1)?.textContent ?? ''`),
    )
    note('seen there', where, mine.startsWith('mona') && mine.includes('which link'), mine)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-remarks-posted-${size.name}.png`) })
    await written(page, '.thread .btn:has-text("Reply")', 'It follows one.')
    await check()
    refuse = UNKNOWN
    await page.click(post)
    await page.waitForTimeout(400)
    const two = asked.at(-1) ?? {}
    note('replied', where, asked.length === 2 && two.thread === 't0', JSON.stringify(two))
    note('not known', where, await has(page, '.say .came', 'does not know'), 'it says so')
    const left = await page.evaluate(
      `[...document.querySelectorAll('.say button')].filter((one) => one.checkVisibility()).map((one) => one.textContent).join('|')`,
    )
    note('no blind press', where, left === 'Close|I looked and it is not there', String(left))
    await page.waitForTimeout(3_000)
    note('not again', where, asked.length === 2, `${asked.length} sent in the end`)
    const loud = noise.filter((each) => !/status of (4|5)/.test(each))
    note('quiet', where, loud.length === 0, loud.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** Approve, Resolve and where a check runs: each sent once, by the person's own press. */
async function verdicts(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, SIZES[6], false, state)
  await go(page, origin, `?v=reviews&${OWN}&at=415`)
  await press(page, 'section.band button', 'Approve')
  note('approve asks first', 'verdicts', asked.length === 0, `${asked.length} sent by one press`)
  await page.evaluate(`document.querySelector('dialog.confirm[open] .btn.main')?.click()`)
  await page.waitForTimeout(400)
  const yes = asked.at(-1) ?? {}
  note('approved', 'verdicts', asked.length === 1 && yes.verb === 'approve', JSON.stringify(yes))
  await go(page, origin, `?v=reviews&${OWN}&at=412`)
  await press(page, '.thread button', 'Resolve')
  await page.waitForTimeout(400)
  const settled = asked.at(-1) ?? {}
  note(
    'resolved',
    'verdicts',
    asked.length === 2 && settled.verb === 'resolve' && settled.thread === 't0',
    JSON.stringify(settled),
  )
  await go(page, origin, `?v=checks&${MINE}`)
  const before = asked.length
  await press(page, '.checks-list button', 'Leave it to CI')
  await press(page, '.checks-list button', 'Run it here')
  await page.waitForTimeout(400)
  const moved = asked.slice(before)
  note(
    'where it runs',
    'verdicts',
    moved.length === 2 &&
      moved.every((one) => one.verb === 'where') &&
      moved.map((one) => one.here).join() === 'false,true',
    JSON.stringify(moved),
  )
  const loud = noise.filter((one) => !/status of 4/.test(one))
  note('quiet', 'verdicts', loud.length === 0, loud.join('; ') || 'nothing thrown')
  await context.close()
}

/** A file opened, changed and saved whole against what was read; refused, it keeps what was typed. */
async function edited(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    world()
    const { context, page, noise } = await opened(made, size, false, state)
    const where = `edit ${size.name}`
    const box = async () =>
      String(await page.evaluate(`document.querySelector('.wedit-text').value`))
    const came = async () =>
      (await page.evaluate(
        `(() => { const one = document.querySelector('dialog.wedit .came'); return { said: one.hidden ? '' : one.textContent, bad: one.classList.contains('is-bad') } })()`,
      )) as { said: string; bad: boolean }
    await go(page, origin, AT_FILE)
    await editing(page)
    const read = await box()
    note(
      'all of it',
      where,
      read === FILES[EDITED],
      `${read.length} of ${FILES[EDITED]?.length} characters`,
    )
    const blob = blobOf(Buffer.from(FILES[EDITED] ?? ''))
    await typedIn(page, 'export const line0 = 10')
    const first = await box()
    note('nothing sent', where, asked.length === 0, `${asked.length} sent before Save`)
    await saving(page)
    const saved = asked.at(-1) ?? {}
    note(
      'saved',
      where,
      asked.length === 1 &&
        saved.verb === 'save' &&
        saved.path === EDITED &&
        saved.task === TASK &&
        saved.text === first &&
        saved.was === blob,
      JSON.stringify({ ...saved, text: `${String(saved.text).length} characters` }),
    )
    const done = await came()
    note('said', where, done.said === 'save: done.' && !done.bad, JSON.stringify(done))
    note('kept', where, (await box()) === first, 'what was saved is what the box holds')
    // Refused, as where it moved: said, in red, and what was typed is still there.
    refuse = MOVED
    await typedIn(page, 'export const line0 = 20')
    const second = await box()
    await saving(page)
    const no = await came()
    note(
      'refused',
      where,
      no.said.includes('It changed at the machine') && no.bad,
      JSON.stringify(no),
    )
    note('typed stays', where, (await box()) === second, 'a refused save keeps what was typed')
    note(
      'against what was read',
      where,
      asked.length === 2 && asked.at(-1)?.was === blobOf(Buffer.from(first)),
      `${asked.length} sent, the second against ${String(asked.at(-1)?.was).slice(0, 12)}`,
    )
    await measured(page, size, where)
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-edit-refused-used-${size.name}.png`) })
    if (!size.touch) {
      refuse = null
      await page.evaluate(`document.querySelector('.wedit-text').focus()`)
      await page.keyboard.press('Control+s')
      await page.waitForTimeout(500)
      note(
        'saved by key',
        where,
        asked.length === 3 && asked.at(-1)?.verb === 'save',
        `${asked.length} sent`,
      )
    }
    const loud = noise.filter((one) => !/status of 4/.test(one))
    note('quiet', where, loud.length === 0, loud.join('; ') || 'nothing thrown')
    await context.close()
  }
}

/** Two lines kept as comments, drawn over the screen, and sent to the agent as one message. */
async function commentsSent(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    world()
    const { context, page, noise } = await opened(made, size, false, state)
    const where = `comments ${size.name}`
    await go(page, origin, `?v=changes&${MINE}`)
    await commentedOn(page)
    const head = String(
      await page.evaluate(`document.querySelector('.wcomments-head')?.textContent ?? ''`),
    )
    note('listed', where, head.startsWith('2 comments for'), head)
    const marked = Number(await page.evaluate(`document.querySelectorAll('.dl.is-said').length`))
    note('on their lines', where, marked === 2, `${marked} lines are marked`)
    note('nothing sent', where, asked.length === 0, `${asked.length} sent before the press`)
    await measured(page, size, where)
    await press(page, '.wcomments button', 'Send them')
    await page.waitForTimeout(500)
    const one = asked.at(-1) ?? {}
    const said = String(one.said ?? '')
    note(
      'one message',
      where,
      asked.length === 1 &&
        one.verb === 'steer' &&
        said.startsWith('Comments on your work, one a line:\n') &&
        said.split('\n').length === 3 &&
        said.includes('not awaited?') &&
        said.includes('the same file twice.'),
      JSON.stringify(one),
    )
    const left = Number(
      await page.evaluate(`document.querySelectorAll('.wcomments-list li').length`),
    )
    const gone = Number(await page.evaluate(`document.querySelectorAll('.dl.is-said').length`))
    note(
      'cleared',
      where,
      left === 0 && gone === 0,
      `${left} listed and ${gone} marked after sending`,
    )
    if (shots !== null)
      await page.screenshot({ path: join(shots, `tree-comments-used-${size.name}.png`) })
    note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
    await context.close()
  }
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-trees-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const only = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : SIZES
    for (const size of only)
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    await used(made, origin, state)
    await told(made, origin, state)
    await keptLine(made, origin, state)
    await unread(made, origin, state)
    await commented(made, origin, state)
    await verdicts(made, origin, state)
    await edited(made, origin, state)
    await commentsSent(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('trees', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
