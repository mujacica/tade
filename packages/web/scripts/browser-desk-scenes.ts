import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS, homeShortened } from '../src/fields.ts'
import { backgroundEndedOut, backgroundOut } from '../src/foot.ts'
import { jobOut } from '../src/job-out.ts'
import { HERE, type Place } from '../src/places.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type { TalkListed } from '../src/talks.ts'
import { Tickets } from '../src/tickets.ts'
import type { TodoOut } from '../src/todos.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { aDocument, docsInput, documentsWorld, WORDS_MORE } from '../test/desk-docs-world.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { treesWorld } from '../test/desk-trees-world.ts'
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
  toTalk,
  uncut,
} from './desk-harness.ts'

// Six screens `browser-desk.ts` has no world for, at a phone's width and a
// desk's: what the done-gate is shown when one of them is the work.
//
// 1. `machine-several`: a machine with three orchestrators, listed inside its
//    own box, and a Tade Server beside it, which is another machine.
// 2. `inbox-files`: an Inbox item about a document, with what was handed over
//    with it.
// 3. `job-opened`: a background job opened: its command and what it printed.
// 4. `project-todos`: a project's side, its folded TO-DO heading counting the
//    open to-dos in the made-up data.
// 5. `project-side`: the whole of that side, its three groups, and 6. `project-side-menu`, the
//    project's own ⋯. These two at every width the side is judged at (`SIDES`).
//
// Each shot's entry in `loads.json` says what is on it, so nobody judging the
// picture takes one thing for another. Run by hand, never in CI:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//     node packages/web/scripts/browser-desk-scenes.ts --shots /tmp/shots

const MINUTE = 60_000
const PLAN = 'atlas-docs/search-plan'

const place = (id: string, name: string, more: Partial<Place>): Place => ({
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
})
const PLACES: Place[] = [
  place(HERE, 'laptop', { kind: 'this', asOf: null, inbox: null, rev: null }),
  place('tade', 'tade', {}),
]
const TALKS: TalkListed[] = [
  { id: null, name: 'Tade', busy: false, last: 10, fresh: false, projects: [] },
  {
    ...{ id: 'northwind', name: 'Northwind', busy: false, last: 10, fresh: false },
    projects: ['parcel-api', 'harbor-web'],
  },
  {
    ...{ id: 'bluefin', name: 'Bluefin', busy: false, last: 10, fresh: true },
    projects: ['tally-billing'],
  },
]

const JOB = {
  id: 'j-4c1e9a',
  kind: 'command' as const,
  what: 'Watch tade CI on 46b3b4202',
  at: NOW - 6 * MINUTE,
  limit: 1_800,
}
const COMMAND = 'gh run watch 18422907713 --exit-status --interval 10'
const PRINTED = [
  'main CI 18422907713',
  '  ✓ lint in 41s',
  '  ✓ types in 1m12s',
  '  * tests running',
  '',
].join('\n')

const todo = (task: string, asked: string, open = true): TodoOut => {
  const project = task.split('/')[0] ?? ''
  return {
    task,
    project,
    asked,
    at: new Date(NOW - 5 * MINUTE).toISOString(),
    marks: open ? ['working'] : ['finished'],
    open,
    confirmed: !open,
    rev: `r-${task}`,
    kind: 'asked',
    part: open ? 'working' : 'done',
    projects: [project],
    with: null,
    until: null,
    asks: null,
  }
}
const TODOS = [
  todo(
    'atlas-docs/search-plan',
    'Choose whether the search index is built with the site or refreshed by a job.',
  ),
  todo('atlas-docs/search-build', 'Refresh the search document once the indexing way is chosen.'),
  todo('atlas-docs/old-search', 'Remove the old search page.', false),
  todo('harbor-web/checkout-form', 'Fix the checkout form.'),
]

const documents = documentsWorld(6_000)
for (const [name, words] of [
  ['measured.csv', 'way,fresh,minutes\nwith the site,last build,0.7\nevery hour,1 h,2.1\n'],
  ['questions.md', '# What is still open\n\nWho restarts the job when it stops?\n'],
] as const) {
  documents.written.set(
    `${PLAN} ${name}`,
    aDocument({ name, at: NOW - 13 * MINUTE, bytes: words.length }),
  )
  WORDS_MORE.set(name, words)
}

/** The made-up world, with atlas-docs on a branch its checkout can say. */
function onBranch(made: ReturnType<typeof docsInput>) {
  const branch = { name: 'main', head: '90aa1f2', dirty: 1, ahead: 2, base: 'origin/main' }
  return {
    ...made,
    projects: made.projects.map((one) =>
      one.name === 'atlas-docs' && one.desk ? { ...one, desk: { ...one.desk, branch } } : one,
    ),
  }
}

async function serve(home: string) {
  const trees = treesWorld()
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, talking: true, installing: false },
    documents,
    talks: () => TALKS,
    trees: { read: (kind, wanted) => trees.read(kind, wanted) },
    lists: async () => JSON.stringify(LISTS),
    todos: async () => ({ todos: TODOS, parts: [], left: 0, why: null }),
    job: async ({ id, from }) =>
      id !== JOB.id
        ? null
        : jobOut(
            {
              job: { ...JOB, asked: null, cwd: '/Users/sam/src/harbor-web' },
              ended: null,
              thread: null,
              command: COMMAND,
              out: {
                ...{ before: '', text: from === undefined ? PRINTED : '', open: '', after: '' },
                ...{ from: 0, next: PRINTED.length, size: PRINTED.length, more: false },
              },
            },
            [],
            (text) => homeShortened(text, '/Users/sam'),
          ),
    readingFor: (reach: Reach) => {
      const one =
        held.get(reach.device) ??
        projector(
          onBranch(
            docsInput({
              reach,
              places: PLACES,
              talks: TALKS,
              talk: deskTalk({ busy: false, model: 'anthropic/claude-opus-5-6' }),
              background: backgroundOut([{ ...JOB, last: '* tests running' }], []),
              backgroundEnded: backgroundEndedOut([], []),
            }),
          ),
          NOW,
        )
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

const NEXT = 'packages/web/src/assets/next'

interface Scene {
  name: string
  /** What is on it, as its world has it: never how it should look. */
  shows: string
  loads: string[]
  open: (page: Page, origin: string, phone: boolean) => Promise<void>
  /** What must be on it, asked of the page. */
  has: string
  /** Drawn at the narrowest phone, the Duo and a tablet too (`SIDES`). */
  everywhere?: boolean
}
/** The widths a project's side is judged at besides a phone's 390 and a desk's 1440. */
const SIDES: Size[] = [
  { name: 'phone-narrow', width: 320, height: 568, touch: true, insets: [20, 0, 0, 0] },
  ...SIZES.filter((one) => ['duo-small', 'duo-large'].includes(one.name)),
  { name: 'tablet-up', width: 768, height: 1024, touch: true, insets: [24, 0, 20, 0] },
]
const SIDE_LOADS = ['agents.js', 'side.css', 'side-said.js', 'side-folds.js', 'side-lists.js'].map(
  (one) => `${NEXT}/${one}`,
)
/** What extensions list for atlas-docs (`/api/lists`). */
const row = (id: string, title: string, label: string, text: string) => ({
  ...{ id, title, label, marks: [], figures: [{ text }], links: [] },
})
const LISTS = {
  why: null,
  sections: [
    ['deps.outdated', 'DEPENDENCIES', row('zod', 'zod', 'npm', '4.1.0 → 5.0.2')],
    ['sentry.issues', 'SENTRY', row('a', 'Search page is empty', 'DOCS-4', '12 times')],
    ['review.open', 'REVIEWS', row('b', 'Build the search index', '#41', '2 files')],
  ].map(([id, title, one]) => ({ id, title, more: 0, problem: null, rows: [one] })),
}
const SCENES: Scene[] = [
  {
    name: 'machine-several',
    shows:
      'two machines: laptop, this one, whose three orchestrators are Tade, Northwind and Bluefin; and tade, a Tade Server, which is a second machine with one orchestrator of its own, so none is listed under it',
    loads: [`${NEXT}/rail.css`, `${NEXT}/rail.js`, `${NEXT}/phone-drawer.js`],
    open: async (page, origin, phone) => {
      await page.goto(`${origin}/?v=agents`)
      await page.waitForSelector('.top', { state: 'attached' })
      if (phone) await page.click('.phone-brand:visible')
      await page.waitForSelector('.machine .rail-tade', { state: 'attached', timeout: 8_000 })
    },
    has: `['Northwind', 'Bluefin'].every((name) => [...document.querySelectorAll('.machine')].some((one) => one.checkVisibility() && one.querySelector('[data-place="here"]') && one.textContent.includes(name)))`,
  },
  {
    name: 'inbox-files',
    shows:
      'one Inbox item opened: its document, plan.md, as a tile over the question, the answers, and the two files handed over with it, measured.csv and questions.md',
    loads: [`${NEXT}/inbox-files.js`, `${NEXT}/inbox-card.js`, `${NEXT}/doc-tile.js`],
    open: async (page, origin) => {
      await page.goto(`${origin}/?i=doc:${PLAN}:plan.md`)
      await page.waitForSelector('.icard-files .if-tiles a', { state: 'visible', timeout: 8_000 })
    },
    has: `[...document.querySelectorAll('.icard-files .if-tiles a')].filter((one) => one.checkVisibility()).length === 2 && [...document.querySelectorAll('.icard-doc')].some((one) => one.checkVisibility())`,
  },
  {
    name: 'job-opened',
    shows:
      'one background job opened from the conversation: a command still running for 6 minutes, and the four lines it has printed',
    loads: [`${NEXT}/job-open.js`, `${NEXT}/jobs-sheet.js`, `${NEXT}/jobs.css`],
    open: async (page, origin) => {
      await toTalk(page, origin)
      await page.click('.talk-bg:visible')
      await page.waitForSelector('dialog.jobs-sheet[open]')
      await page.click(`.jobs-sheet [data-key="${JOB.id}"] .job-go`)
      await page.waitForSelector('.jobs-sheet .job-one .job-meta:not(:empty)')
    },
    has: `document.querySelector('.jobs-sheet').textContent.includes('tests running')`,
  },
  {
    name: 'project-todos',
    shows:
      'atlas-docs’s project side with its TO-DO section folded and its heading counting 2 open to-dos: “Choose whether the search index is built with the site or refreshed by a job.” and “Refresh the search document once the indexing way is chosen.” The data also holds a finished atlas-docs to-do, “Remove the old search page.”, and an open harbor-web to-do, “Fix the checkout form.”, neither counted here',
    loads: [`${NEXT}/agents.js`, `${NEXT}/todo-read.js`],
    open: async (page, origin) => {
      await page.goto(`${origin}/?v=agents&j=atlas-docs`)
      await page.waitForSelector(
        '.side [data-section="todos"] .sb-h[aria-expanded="false"] .sb-n:text-is("2")',
        { state: 'visible', timeout: 8_000 },
      )
      await page.evaluate(
        `document.querySelector('.side [data-section="todos"]')?.scrollIntoView({ block: 'center' })`,
      )
    },
    has: `(() => { const one = document.querySelector('.side [data-section="todos"]'); return one?.checkVisibility() && one.classList.contains('is-shut') && one.querySelector('.sb-h')?.getAttribute('aria-expanded') === 'false' && one.querySelector('.sb-w')?.textContent === 'To-do' && one.querySelector('.sb-n')?.textContent === '2' })()`,
  },
  {
    name: 'project-side',
    shows:
      'atlas-docs’s whole side as it comes: its agents, always open, with the folded smart queue under them; then To look at, which is To-do, Documents and Changes; then Project, which is Reviews, Automations, Notes, Files, Git, Dependencies and Sentry. Every closed section says what is in it, or only a name and a count where Project stands in two columns on a phone; an empty one says so in words',
    loads: SIDE_LOADS,
    everywhere: true,
    open: async (page, origin) => {
      await page.goto(`${origin}/?v=agents&j=atlas-docs`)
      await page.waitForSelector('.side [data-section="list:sentry.issues"]', {
        state: 'visible',
        timeout: 8_000,
      })
      for (const key of ['docs', 'changes', 'files', 'git'])
        await page.waitForSelector(`.side [data-section="${key}"] .sb-r:not(:empty)`, {
          state: 'attached',
          timeout: 8_000,
        })
    },
    has: `(() => {
      const side = document.querySelector('.side')
      const words = [...side.querySelectorAll('.side-gh')].map((one) => one.textContent).join()
      const wide = side.scrollWidth <= side.clientWidth
      const zero = [...side.querySelectorAll('.sb-n')].some((one) => one.textContent === '0')
      const cut = [...side.querySelectorAll('.sb-w')].some((one) => { const at = one.getBoundingClientRect(); const head = one.closest('.sb-h').getBoundingClientRect(); return at.right > head.right })
      const mute = [...side.querySelectorAll('.sb.is-none .sb-r')].some((one) => one.textContent === '' || getComputedStyle(one).fontSize === '0px')
      return words === 'To look at,Project' && wide && !zero && !cut && !mute
    })()`,
  },
  {
    name: 'project-side-menu',
    shows:
      'the project’s own ⋯ opened at the end of its Agents heading: New agent, New to-do, New automation and New note, then the queue’s pause and its plan where it has one',
    loads: [`${NEXT}/side-menu.js`, `${NEXT}/agent-action-list.js`],
    everywhere: true,
    open: async (page, origin) => {
      await page.goto(`${origin}/?v=agents&j=atlas-docs`)
      await page.waitForSelector('.side .side-more', { state: 'visible', timeout: 8_000 })
      await page.click('.side .side-more')
      await page.waitForSelector('dialog.agent-actions[open] .action-row', { state: 'visible' })
    },
    has: `document.querySelector('dialog.agent-actions[open]')?.textContent.includes('New automation')`,
  },
]

async function looked(made: Engine, origin: string, state: object, size: Size, scenes = SCENES) {
  const taken: { file: string; look: string; loads: string[]; shows: string }[] = []
  const context = await contextOf(made, size, false, state)
  const page = await context.newPage()
  page.on('pageerror', (one) => note('quiet', size.name, false, one.message ?? ''))
  for (const scene of scenes) {
    const where = `${scene.name} @ ${size.name}`
    try {
      await scene.open(page, origin, size.touch)
      await page.waitForTimeout(450)
      note('shows', where, (await page.evaluate(scene.has)) === true, scene.shows)
      await uncut(page, where)
      if (shots === null) continue
      const file = `${scene.name}-${size.name}-light.png`
      await page.screenshot({ path: join(shots, file) })
      taken.push({ file, look: scene.name, loads: scene.loads, shows: scene.shows })
    } catch (problem) {
      note('drawn', where, false, said(problem))
    }
  }
  await context.close()
  return taken
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-scenes-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    const taken = []
    for (const size of [SIZES[0], SIZES[6]])
      taken.push(...(await looked(made, origin, state, size)))
    const sides = SCENES.filter((one) => one.everywhere)
    for (const size of SIDES) taken.push(...(await looked(made, origin, state, size, sides)))
    if (shots !== null) {
      // After what the other harnesses wrote: the done-gate's map puts one first where it is the work (`screens.ts`).
      const list = join(shots, 'loads.json')
      const had = await readFile(list, 'utf8').then(
        (text) => JSON.parse(text) as unknown[],
        () => [],
      )
      await writeFile(list, `${JSON.stringify([...had, ...taken], null, 1)}\n`)
    }
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('scenes', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
