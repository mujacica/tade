import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import { DOCUMENT_PIECE } from '../src/documents.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { SnapshotInput } from '../src/input.ts'
import { Streams } from '../src/peers.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import {
  aDocument,
  docsInput,
  documentsWorld,
  FILMS,
  UNDECIDED,
  WORDS,
  WORDS_MORE,
} from '../test/desk-docs-world.ts'
import { DeskRecord, deskWork, deskWorkOf } from '../test/desk-work-world.ts'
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
  TABLETS,
  uncut,
} from './desk-harness.ts'

// Documents and questions on the Desk, in a real browser, at every size they
// are for: the list, a document read whole, what is decided of it, the queue
// row that waits for it, and an agent's question as presses. It looks, and it
// uses them. Run as `browser-desk.ts` is, by hand and never in CI; `--look=<name>`
// and `--size=<name>`, each as often as wanted, draw only those and use nothing.

const given = (flag: string) =>
  process.argv.filter((one) => one.startsWith(flag)).map((one) => one.slice(flag.length))
const ONLY = { looks: given('--look='), sizes: given('--size=') }

/**
 * `--doc=<path>`, as often as wanted: a file of yours, photographed as a document — Markdown, a page,
 * a table or an `.mp4`, whose captions are another `--doc`. A film needs a browser with its codec
 * (`TADE_BROWSER`).
 */
const MINE = given('--doc=').map((path) => ({
  name: basename(path),
  bytes: readFileSync(path),
}))

const PLAN = 'doc:atlas-docs/search-plan:plan.md'
const ASKS = 'fieldnotes-ios/camera-crash'

let documents = documentsWorld(6_000)
let record = deskWork({ question: true })
let refuse: string | null = null
const asked: Record<string, unknown>[] = []
const did = (verb: string, call: { was: string }): Promise<Outcome> => {
  asked.push({ verb, ...call })
  return Promise.resolve(
    refuse === null
      ? { did: true, rev: call.was, said: verb === 'decide' ? 'approved' : `${verb}: done` }
      : { did: false, rev: call.was, said: refuse },
  )
}
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [name, (call: { was: string }) => did(name, call)]),
]) as unknown as WebActing

const held = new Map<string, ReturnType<typeof projector>>()

/** A machine that lets this device delete a document, as one does for a person logged in. */
function deleting(input: SnapshotInput): SnapshotInput {
  return {
    ...input,
    projects: input.projects.map((one) => ({
      ...one,
      can: [...one.can, { verb: 'discard', how: 'now' as const }],
    })),
  }
}

async function serve(home: string) {
  const tickets = new Tickets()
  const work = deskWorkOf(() => record)
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams: new Streams(),
    work,
    documents: {
      list: (wanted) => documents.list(wanted),
      piece: (wanted) => documents.piece(wanted),
      picture: (wanted) => documents.picture(wanted),
      html: (wanted) => documents.html(wanted),
      tile: (wanted) => documents.tile(wanted),
      file: (wanted) => documents.file(wanted),
      ranged: (wanted) => documents.ranged(wanted),
      captions: (wanted) => documents.captions(wanted),
    },
    readingFor: (reach: Reach) => {
      const made = held.get(reach.device) ?? projector(deleting(docsInput({ reach })), NOW)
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
  documents = documentsWorld(MINE.length === 0 ? 6_000 : DOCUMENT_PIECE)
  for (const { name, bytes } of MINE) {
    const words = /\.mp4$/.test(name) ? '' : bytes.toString('utf8')
    if (words === '') FILMS.set(name, bytes)
    else WORDS_MORE.set(name, words)
    if (/\.vtt$/.test(name)) continue
    const title = /^# (.+)|<title>([^<]+)/m.exec(words)
    const of = {
      task: 'atlas-docs/search-plan',
      name,
      bytes: bytes.length,
      decided: { by: 'you', words: '', at: NOW, approved: true },
      ...(title === null ? {} : { title: title[1] ?? title[2] ?? '' }),
    }
    documents.written.set(`${of.task} ${name}`, aDocument(of))
  }
  record = deskWork({ question: true })
  asked.length = 0
  refuse = null
}

const MANY = {
  kind: 'question' as const,
  call: 'many',
  plan: null,
  asks: [
    {
      ask: 'Which of the two formats should the labels be written in, now that the printer takes both of them and the old one is slower?',
      short: 'Format',
      many: false,
      options: [
        { label: 'PDF', about: 'Every printer takes it, and it is the bigger file.' },
        { label: 'ZPL', about: null },
      ],
    },
    {
      ask: 'Which sizes?',
      short: 'Sizes',
      many: true,
      options: [
        { label: 'A6', about: null },
        { label: '4 by 6 inches', about: null },
        { label: `A_name_with_no_break_${'in_it_'.repeat(14)}`, about: null },
      ],
    },
  ],
}

const LOOKS: { name: string; path: string; before?(): void; does?(page: Page): Promise<void> }[] = [
  { name: 'docs-for-you', path: '' },
  { name: 'docs-list', path: '?v=docs' },
  {
    name: 'docs-list-all',
    path: '?v=docs',
    does: async (page) => {
      await press(page, 'button', 'Show ')
    },
  },
  {
    name: 'docs-search',
    path: '?v=docs',
    does: async (page) => {
      await page.fill('.doc-find', 'safari')
      await page.waitForTimeout(700)
    },
  },
  { name: 'docs-none', path: '?v=docs&p=signal-bot' },
  { name: 'doc', path: `?t=${PLAN}` },
  {
    name: 'doc-menu',
    path: `?t=${PLAN}`,
    does: async (page) => {
      await page.click('.doc-pane .acts .btn')
      await page.waitForSelector('.agent-actions[open] .action-row')
    },
  },
  {
    // One opened from a path, read over the page in the same look.
    name: 'doc-file',
    path: '',
    does: async (page) => {
      const body = { kind: 'markdown', words: WORDS['plan.md'], next: null, file: 'f', why: null }
      await page.evaluate(
        `import('/assets/next/file-view.js').then((one) => one.openFile({ ask: async () => (${JSON.stringify({ status: 200, body })}) }, 'docs/plan.md'))`,
      )
      await page.waitForSelector('.file-view[open] .doc-title')
    },
  },
  {
    name: 'doc-contents',
    path: `?t=${PLAN}`,
    does: async (page) => {
      await page.evaluate(`document.querySelector('.doc-toc-fold')?.click()`)
    },
  },
  {
    name: 'doc-foot',
    path: `?t=${PLAN}`,
    does: (page) => toFoot(page),
  },
  {
    name: 'doc-sure',
    path: `?t=${PLAN}`,
    does: async (page) => {
      await press(page, '.doc-fold', 'Decide')
      await page.fill('.doc-decide textarea', 'By a job, every hour.\nAnd say when it last ran.')
      await press(page, '.doc-decide button', 'Go ahead')
    },
  },
  {
    name: 'doc-refused',
    path: `?t=${PLAN}`,
    before: () => {
      refuse = 'this was decided about already: you, at 14:02'
    },
    does: async (page) => {
      await press(page, '.doc-fold', 'Decide')
      await press(page, '.doc-decide button', 'Close, nothing to do')
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'doc-open',
    path: `?t=${PLAN}`,
    does: (page) => press(page, '.doc-fold', 'Decide'),
  },
  {
    name: 'doc-decided',
    path: '?t=doc:kestrel-etl/backfill:backfill.md',
    does: (page) => press(page, '.doc-fold', 'Show'),
  },
  // Deleted for the reason in the box (the Away spike's piece 4): the confirm it asks first.
  {
    name: 'doc-delete',
    path: `?t=${PLAN}`,
    does: async (page) => {
      await press(page, '.doc-fold', 'Decide')
      await page.fill('.doc-decide textarea', 'The indexing plan replaced it.')
      await press(page, '.doc-decide button', 'Delete it')
    },
  },
  { name: 'doc-missing', path: '?t=doc:parcel-api/labels:labels.md' },
  { name: 'doc-gone', path: '?t=doc:pantry-app/none:none.md' },
  {
    name: 'doc-long',
    path: '?t=doc:harbor-web/safari-export:what-is-wrong.md',
    before: () => {
      const key = 'harbor-web/safari-export what-is-wrong.md'
      const was = documents.written.get(key) ?? UNDECIDED[1]
      documents.written.set(key, {
        ...aDocument(was),
        asked: `${'Is it this, or that, or neither of the two? '.repeat(30)}${'no_break_at_all_'.repeat(12)}`,
      })
    },
    does: (page) => press(page, '.doc-fold', 'Decide'),
  },
  {
    name: 'doc-agent',
    path: '?t=doc:harbor-web/safari-export:what-is-wrong.md',
  },
  {
    name: 'doc-queue',
    path: '?v=project&j=atlas-docs',
    does: async (page) => {
      await openRow(page, 'atlas-docs/search-build')
      await page.evaluate(
        `document.querySelector('.pl-row.is-open')?.scrollIntoView({ block: 'center' })`,
      )
      await page.waitForTimeout(200)
    },
  },
  { name: 'ask-one', path: `?t=${ASKS}` },
  {
    name: 'ask-many',
    path: `?t=${ASKS}`,
    before: () => {
      record = new DeskRecord('m', [MANY])
    },
    does: async (page) => {
      await press(page, 'button.opt', 'PDF')
    },
  },
]

for (const { name } of MINE) {
  const path = `?v=docs&t=doc:atlas-docs/search-plan:${name}`
  const short = name.replace(/\.\w+$/, '')
  if (/\.vtt$/.test(name)) continue
  LOOKS.push({ name: `mine-${short}`, path })
  if (/\.mp4$/.test(name)) {
    LOOKS.push({ name: `mine-${short}-plays`, path, does: (page) => plays(page, name) })
    continue
  }
  LOOKS.push({
    name: `mine-${short}-table`,
    path,
    does: async (page) => {
      await page.evaluate(
        `[...document.querySelectorAll('.doc-pages table')].find((one) => one.rows[0].cells.length > 2)?.scrollIntoView({ block: 'start' })`,
      )
      await page.waitForTimeout(200)
    },
  })
}

async function press(page: Page, selector: string, words: string): Promise<void> {
  await page.evaluate(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.checkVisibility() && one.textContent.startsWith(${JSON.stringify(words)}))?.click()`,
  )
  await page.waitForTimeout(250)
}

/** A film played from its middle, by what was asked for: parts of it, and its captions where it has them. */
async function plays(page: Page, name: string): Promise<void> {
  const got = (await page.evaluate(`(async () => {
    const film = document.querySelector('.doc-film')
    film.muted = true
    film.currentTime = 2
    await film.play()
    await new Promise((done) => setTimeout(done, 700))
    film.pause()
    const at = film.currentTime
    film.currentTime = film.duration - 1
    await new Promise((done) => film.addEventListener('seeked', done, { once: true }))
    film.currentTime = 4
    await new Promise((done) => film.addEventListener('seeked', done, { once: true }))
    await new Promise((done) => setTimeout(done, 300))
    return {
      at,
      said: film.textTracks[0]?.activeCues?.[0]?.text ?? '',
      full: document.fullscreenEnabled && typeof film.requestFullscreen === 'function',
    }
  })()`)) as { at: number; said: string; full: boolean }
  const captioned = WORDS_MORE.has(name.replace(/\.mp4$/, '.vtt'))
  note('plays', name, got.at > 2.2, `at ${got.at} s after 0.7 s from 2 s`)
  note('captions', name, captioned === (got.said !== ''), got.said || 'none')
  note('full screen', name, got.full, 'the player can fill the screen')
}

/** A task's row on its project's page, pressed open. */
async function openRow(page: Page, task: string): Promise<void> {
  const row = `.project-screen .pl-row[data-key="${task}"] .pl-p`
  await page.waitForSelector(row)
  await page.click(row)
  await page.waitForTimeout(250)
}

async function toFoot(page: Page): Promise<void> {
  for (let n = 0; n < 8; n += 1) {
    await page.evaluate(
      `{ const one = document.querySelector('.doc-pane .scroll'); one.scrollTop = one.scrollHeight }`,
    )
    await page.waitForTimeout(150)
  }
}

async function opened(made: Engine, size: Size, dark: boolean, state: object) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
  })
  return { context, page, noise }
}

async function go(page: Page, origin: string, path: string): Promise<void> {
  await page.goto(`${origin}/${path}`)
  await page.waitForSelector('.row, .screen .mh, .doc-pane .mh', {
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
  for (const look of LOOKS) {
    if (ONLY.looks.length > 0 && !ONLY.looks.includes(look.name)) continue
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
  // What was refused is a 409, and a page's script is kept from running: the browser says both itself.
  const loud = noise.filter((one) => !/status of 4|^Blocked script execution/.test(one))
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

/** Read to its end, and decided, by keyboard and by press. */
async function used(made: Engine, origin: string, state: object): Promise<void> {
  world()
  const { context, page, noise } = await opened(made, SIZES[6], false, state)
  await go(page, origin, '')
  await page.keyboard.press('g')
  await page.keyboard.press('d')
  await page.waitForTimeout(600)
  note('key', 'used', await has(page, '.docs-screen h2', 'Documents'), 'g then d opens the list')
  await page.keyboard.press('j')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(900)
  note('opened', 'used', await has(page, '.doc-pane h2', 'plan.md'), page.url())
  await toFoot(page)
  const whole = WORDS['plan.md'] ?? ''
  const parts = Number(await page.evaluate(`document.querySelectorAll('.doc-pages h4').length`))
  note('whole', 'used', parts === (whole.match(/^## /gm) ?? []).length, `${parts} parts drawn`)
  const part = await page.evaluate(
    `parseFloat(getComputedStyle(document.querySelector('.doc-pages h4')).fontSize)`,
  )
  note('headed', 'used', part === 26, `a part's heading ${part} px, over words of 17`)
  const wide = await page.evaluate(`document.querySelector('.doc-picture img')?.naturalWidth`)
  note('picture', 'used', wide === 320, `a picture ${wide} px wide`)
  await page.keyboard.press('r')
  await page.keyboard.type('Every hour')
  await page.keyboard.press('Escape')
  await press(page, '.doc-decide button', 'Go ahead')
  note('asks twice', 'used', asked.length === 0, `${asked.length} sent after one press`)
  await press(page, '.doc-decide button', 'Go ahead')
  await page.waitForTimeout(400)
  const { verb, decision, said: words, task } = asked.at(-1) ?? {}
  note(
    'approved',
    'used',
    verb === 'decide' && decision === 'approve' && words === 'Every hour',
    `${verb} ${decision} ${task}: ${words}`,
  )
  await page.goBack()
  await page.waitForTimeout(400)
  note('back', 'used', page.url().endsWith('?v=docs'), page.url())
  // Written again while it is open: said, and read again on a press.
  await go(page, origin, `?t=${PLAN}`)
  documents.written.set('atlas-docs/search-plan plan.md', aDocument({ at: NOW }))
  await page.fill('.doc-decide textarea', 'x')
  await press(page, '.doc-decide button', 'Close, nothing to do')
  await page.waitForTimeout(500)
  note(
    'again',
    'used',
    await has(page, '.doc-again', 'written again'),
    'it says it was written again',
  )
  await press(page, '.doc-again button', 'Read the new one')
  await page.waitForTimeout(400)
  note('again', 'used', !(await has(page, '.doc-again', 'written again')), 'and it is read again')
  // The queue's own press.
  await go(page, origin, '?v=project&j=atlas-docs')
  await openRow(page, 'atlas-docs/search-build')
  asked.length = 0
  await press(page, '.pl-row.is-open button', 'Go ahead with plan.md')
  await press(page, '.pl-row.is-open button', 'Go ahead with plan.md')
  await page.waitForTimeout(400)
  note(
    'queue',
    'used',
    asked.length === 1 && asked[0]?.decision === 'approve',
    JSON.stringify(asked[0] ?? null).slice(0, 160),
  )
  // A question: one press, then several picks together.
  await go(page, origin, `?t=${ASKS}`)
  asked.length = 0
  await press(page, 'button.opt', 'iOS 17')
  await page.waitForTimeout(400)
  note('answered', 'used', asked.at(-1)?.said === 'iOS 17 and later', JSON.stringify(asked.at(-1)))
  record = new DeskRecord('m', [MANY])
  await go(page, origin, `?t=${ASKS}`)
  asked.length = 0
  await press(page, 'button.opt', 'ZPL')
  await press(page, 'button.opt', 'A6')
  await press(page, 'button.opt', '4 by 6')
  await press(page, '.decide .row-btn button', 'Answer')
  await page.waitForTimeout(400)
  const sent = String(asked.at(-1)?.said ?? '')
  note(
    'answered several',
    'used',
    sent.endsWith('\nZPL\n\nWhich sizes?\nA6, 4 by 6 inches'),
    sent.slice(-60),
  )
  // Deleted, for the reason typed: nothing by the first press, then once by the confirm's.
  world()
  await go(page, origin, `?t=${PLAN}`)
  asked.length = 0
  await press(page, '.doc-fold', 'Decide')
  await page.fill('.doc-decide textarea', 'The indexing plan replaced it.')
  await press(page, '.doc-decide button', 'Delete it')
  note('delete asks first', 'used', asked.length === 0, `${asked.length} sent by one press`)
  await page.evaluate(`document.querySelector('dialog.confirm[open] .btn.main')?.click()`)
  await page.waitForTimeout(400)
  const gone = asked.at(-1) ?? {}
  note(
    'deleted',
    'used',
    asked.length === 1 && gone.verb === 'discard' && gone.why === 'The indexing plan replaced it.',
    JSON.stringify(gone),
  )
  note('quiet', 'used', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-docs-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const only = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : [...SIZES, ...TABLETS]
    for (const size of only.filter(
      (one) => ONLY.sizes.length === 0 || ONLY.sizes.includes(one.name),
    ))
      for (const dark of [true, false]) await looked(made, origin, state, size, dark)
    if (ONLY.looks.length + ONLY.sizes.length === 0) await used(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('docs', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
