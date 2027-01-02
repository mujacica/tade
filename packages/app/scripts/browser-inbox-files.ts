import { statSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ConfigSchema, type TadeEvent, taskDocumentsDir } from '@tade/core'
import { FALLBACK_ROOTS, OFF, Streams, Tickets, type WebActing, webServer } from '@tade/web'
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
  spoken,
  TABLETS,
  uncut,
  webkit,
} from '../../web/scripts/desk-harness.ts'
import type { Outcome } from '../../web/src/acting.ts'
import { inboxItemOf } from '../../web/src/addresses.ts'
import type { InboxIn } from '../../web/src/inbox-out.ts'
import { projector } from '../../web/src/reading.ts'
import { VERBS } from '../../web/src/verbs.ts'
import { exitFor, sayReport, said as words, worstOf } from '../../web/test/browser-plan.ts'
import { deskInput } from '../../web/test/desk-world.ts'
import { NOW, task } from '../../web/test/fixtures.ts'
import type { Wiring } from '../src/wire/context.ts'
import { Decisions } from '../src/wire/decisions.ts'
import { documentIn, documentsFor, documentsHeld } from '../src/wire/web-documents.ts'

// What an Inbox card comes with, in a real browser over the window's own folds and its own
// reads of real files: a document alone, a film and a deck with a proposal that follows
// them, and a question about a document among many. Each opened from its card, gone back
// from with what was typed still there, and answered over the file.
//
// By hand, as `browser-desk.ts` is:
//   node packages/app/scripts/browser-inbox-files.ts --film tour.mp4 --page a.html \
//     --deck b.html --pdf c.pdf --shots DIR
// `--film` names an `.mp4` with its `.jpg` and `.captions.vtt` beside it, and each of the
// four is a file of yours: none is kept here. `--size=<name>` and `--look=<name>` narrow it.
// A phone and a tablet are WebKit, a desk is Chrome (`TADE_BROWSER`: one with a film's codec).

const given = (flag: string) => {
  const at = process.argv.indexOf(flag)
  return at === -1 ? null : (process.argv[at + 1] ?? null)
}
const only = (flag: string) =>
  process.argv.filter((one) => one.startsWith(flag)).map((one) => one.slice(flag.length))
const SIZES_ONLY = only('--size=')
const LOOKS_ONLY = only('--look=')

const PLAN = 'atlas-docs/search-plan'
const TOUR = 'parcel-api/tour'
const PUBLISH = 'parcel-api/publish-tour'
const REPORT = 'kestrel-etl/backfill-report'

const MARKDOWN = `# How the site is searched

The search box finds **nothing** today that was written this week. This says why, and what to change.

| Way | How fresh | What can go wrong |
|---|---|---|
| Built with the site | as old as the last build | the build takes 40 s longer |
| A job every hour | at most an hour | the job stops and nobody sees it |

- [x] Read how it is built now
- [ ] Choose one of the two

${Array.from({ length: 8 }, (_, n) => `## ${n + 1}. A part of it\n\nEvery page is read once when the site is built, and its words go into one file.\n`).join('\n')}`

const MOCK = 'atlas-docs/mock-of-the-side'
/** As an agent really put it: the question in the middle of everything else, the document by where it is. */
const mockAsked = (at: string) =>
  `The mock is ready: ${at}. Which direction should be built? All three show Stop, Start or Close in each agent's row, the rest under ⋯, and "Close 2 finished" on Agents, on the closed Duo too. Open it in away to try those buttons; in the app folds, tabs and menus work, but Stop, Start and Close do nothing. I have not seen it drawn in a browser or on a device, so the first look may turn up layout faults.`

const SVG = (words: string) =>
  `<!doctype html><title>${words}</title><style>body{font:20px system-ui;margin:48px;background:#fff;color:#222}i{display:block;height:28px;margin:10px 0;background:#4a7}</style><h1>${words}</h1><i style="width:80%"></i><i style="width:55%"></i><i style="width:30%"></i>`

const lines: TadeEvent[] = []
function say(type: string, task: string | null, detail: Record<string, unknown>, ago: number) {
  lines.push({
    ...{ seq: lines.length + 1, ts: new Date(NOW - ago * 60_000).toISOString(), type, task },
    ...{ urgency: 'notable', lane: null, run: null, detail },
  } as unknown as TadeEvent)
}

/** The files each task handed over, where its agent would have put them. */
async function written(home: string): Promise<void> {
  const put = async (task: string, name: string, of: string | Buffer) => {
    const path = join(taskDocumentsDir(home, task), name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, of)
    return path
  }
  const copied = async (task: string, name: string, from: string | null) => {
    if (from === null) return
    const path = join(taskDocumentsDir(home, task), name)
    await mkdir(dirname(path), { recursive: true })
    await cp(from, path).catch((err) => note('files', name, false, words(err)))
  }
  const film = given('--film')
  const plan = await put(PLAN, 'plan.md', MARKDOWN)
  say('document_ready', PLAN, { produces: plan, bytes: MARKDOWN.length, waits: true }, 9)

  await copied(TOUR, 'tour.html', given('--page'))
  await copied(TOUR, 'tour.mp4', film)
  await copied(TOUR, 'tour.jpg', film?.replace(/\.mp4$/, '.jpg') ?? null)
  await copied(TOUR, 'tour.captions.vtt', film?.replace(/\.mp4$/, '.captions.vtt') ?? null)
  await copied(TOUR, 'deck.html', given('--deck'))
  await put(TOUR, 'tour-source.zip', Buffer.alloc(8_100_000))
  const page = join(taskDocumentsDir(home, TOUR), 'tour.html')
  say('document_ready', TOUR, { produces: page, bytes: statSync(page).size }, 30)
  say('document_triaged', TOUR, { path: page, decided: 'work follows' }, 20)
  say(
    'task_created',
    PUBLISH,
    { proposed: true, title: 'Publish the tour', by: 'agent', follows: [TOUR] },
    12,
  )
  say(
    'question_asked',
    null,
    {
      ...{ id: 'q-tour', question: 'The tour is cut. Put it on the front page today?' },
      ...{ options: ['Put it up', 'One more cut'], recommended: 0, to: 'person' },
      ...{ by: 'orchestrator', about: `proposal:${PUBLISH}` },
    },
    11,
  )

  const mock = await put(MOCK, 'side-mock.html', SVG('Three directions for the side'))
  say(
    'question_asked',
    MOCK,
    {
      ...{ id: 'q-mock', question: mockAsked(mock), to: 'person', by: 'agent', recommended: 0 },
      options: [
        'A: one list in three groups; a closed section still says what is in it',
        'B: four tabs (Work, To-do, Results, Project); the buttons have words',
        'C: agents as a list, every other section a tile that opens as a page',
        "A, with B's buttons that have words",
      ],
      document: { task: MOCK, path: mock, title: 'Three directions for the side' },
    },
    4,
  )

  const report = await put(REPORT, 'report.md', `# The week that is missing\n\n${MARKDOWN}`)
  await put(REPORT, 'by-day.csv', 'day,rows,late\nmon,120,4\ntue,98,0\nwed,0,0\nthu,143,11\n')
  await put(REPORT, 'notes.docx', Buffer.alloc(18_000))
  await copied(REPORT, 'summary.pdf', given('--pdf'))
  await copied(REPORT, 'walkthrough.mp4', film)
  const still = film?.replace(/\.mp4$/, '.jpg') ?? null
  await copied(REPORT, 'walkthrough.jpg', still)
  await copied(REPORT, 'chart.jpg', still)
  for (const n of [1, 2, 3, 4, 5]) await copied(REPORT, `screens/${n}.jpg`, still)
  await put(
    REPORT,
    'a-very-long-name-for-one-page-about-the-late-rows-of-every-day.html',
    SVG('Late rows'),
  )
  for (const n of [1, 2, 3]) await put(REPORT, `week-${n}.html`, SVG(`Week ${n}`))
  await put(REPORT, 'report-source.zip', Buffer.alloc(240_000))
  await put(REPORT, 'make-report.ts', 'export const weeks = [1, 2, 3]\n')
  say('document_ready', REPORT, { produces: report, bytes: 2_000, waits: true }, 6)
  say(
    'question_asked',
    null,
    {
      ...{ id: 'q-report', question: 'Fill the week in tonight, or leave it out of the report?' },
      ...{ options: ['Fill it in', 'Leave it out'], recommended: 0, to: 'person' },
      ...{ by: 'orchestrator', about: `doc:${REPORT}` },
    },
    5,
  )
}

const asked: Record<string, unknown>[] = []
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    async (call: { was: string }): Promise<Outcome> => {
      if (name !== 'seen') asked.push({ verb: name, ...call })
      return { did: true, rev: call.was, said: 'Answered.' }
    },
  ]),
]) as unknown as WebActing

/** What the page draws its rows from: the documents that wait, and the proposed task, parked. */
function worldOf(home: string, reach: Parameters<typeof projector>[0]['reach'], inbox: InboxIn) {
  const made = deskInput({ reach, inbox })
  const waits = documentsHeld(lines).filter((one) => one.triaged === null)
  return {
    ...made,
    projects: made.projects.map((one) => ({
      ...one,
      desk: one.desk
        ? {
            ...one.desk,
            documents: waits
              .filter((each) => each.task.startsWith(`${one.name}/`))
              .map((each) => documentIn(home, each, [])),
          }
        : null,
    })),
    tasks: [
      ...made.tasks,
      task({
        ...{ id: PUBLISH, project: 'parcel-api', title: 'Publish the tour', state: 'parked' },
        parked: true,
      }),
    ],
  }
}

async function serve(home: string) {
  const projects = Object.fromEntries(
    ['atlas-docs', 'parcel-api', 'kestrel-etl'].map((one) => [one, { root: `/w/${one}` }]),
  )
  const config = ConfigSchema.parse({ projects })
  const wire = {
    opts: { home, config, client: { log: { append: async () => {}, read: async () => lines } } },
    state: {},
    put: () => {},
    live: {
      ...{ events: [], pending: [], hasLooked: true, refresh: async () => {} },
      queueFacts: () => ({ events: lines, finished: new Map(), gated: new Set() }),
    },
    ...{ now: () => NOW, openedAt: 0, draw: () => {} },
  } as unknown as Wiring
  const decisions = new Decisions(wire, {
    ...{ rows: () => [], acting: () => acting, revOf: () => null, note: () => {}, say: () => {} },
    ...{ tell: async () => {}, steer: async () => {}, decideProposal: async () => '' },
    ask: async () => ({ did: true, rev: '', said: '' }),
  })
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    streams: new Streams(),
    documents: documentsFor({
      ...{ home, events: () => lines, known: () => [], config: () => config, now: () => NOW },
      places: () => ({ work: null, tade: home, home: '/home/somebody' }),
      trouble: (task, err) => note('read', task, false, String(err.stack)),
    }),
    readingFor: (reach) => {
      const made =
        held.get(reach.device) ?? projector(worldOf(home, reach, decisions.forAway([])), NOW)
      held.set(reach.device, made)
      return made
    },
    ...{ tickets, tell: () => {}, confirm: async () => ({ let: true }) as const },
  })
  const bound = await server.listen()
  return { server, origin: `http://${bound.find((one) => one.startsWith('127.0.0.1'))}`, tickets }
}

/** Each card, and what is opened off it, by what its tile is called. */
const CARDS = [
  { look: 'named-in-words', item: 'asked:q-mock', opens: [['page', 'side-mock.html']] },
  { look: 'alone', item: `doc:${PLAN}:plan.md`, opens: [['document', 'plan.md']] },
  {
    look: 'film-and-deck',
    item: `proposal:${PUBLISH}`,
    opens: [
      ['page', 'tour.html'],
      ['film', 'tour.mp4'],
      ['deck', 'deck.html'],
    ],
  },
  {
    look: 'many',
    item: `doc:${REPORT}:report.md`,
    opens: [
      ['document', 'report.md'],
      ['pdf', 'summary.pdf'],
      ['table', 'by-day.csv'],
      ['picture', 'chart.jpg'],
      ['pictures', 'screens/'],
      ['no-preview', 'notes.docx'],
    ],
  },
] as const

const seen = (selector: string) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.checkVisibility())`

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
  const way = `${size.name}-${dark ? 'dark' : 'light'}`
  const shot = async (name: string) => {
    if (shots !== null) await page.screenshot({ path: join(shots, `${name}-${way}.png`) })
  }
  const card = async (item: string) => {
    // The address a notification and Copy link hand out, as the page spells it.
    await page.goto(`${origin}/i/${encodeURIComponent(item)}`)
    await page.waitForSelector('.icard-doc', { state: 'visible', timeout: 8_000 })
    await page.waitForTimeout(1_200)
  }
  for (const { look, item, opens } of CARDS) {
    if (LOOKS_ONLY.length > 0 && !LOOKS_ONLY.includes(look)) continue
    const where = `${look} @ ${way}`
    try {
      await card(item)
      await shot(`card-${look}`)
      await uncut(page, where)
      await spoken(page, where)
      // The rest of it, where the card is longer than the screen.
      const more = (await page.evaluate(
        `{ const one = ${seen('.icard-files')}; const low = one !== undefined && one.getBoundingClientRect().bottom > innerHeight - 80; if (low) one.scrollIntoView({ block: 'start' }); low }`,
      )) as boolean
      if (more) {
        await page.waitForTimeout(900)
        await shot(`card-${look}-files`)
      }
      for (const [what, name] of opens) {
        const named = `${where}: ${name}`
        await page.evaluate(`${seen('.icard-own textarea')}?.focus()`)
        await page.evaluate(
          `{ const box = ${seen('.icard-own textarea')}; if (box) { box.value = 'half a thought'; box.dispatchEvent(new Event('input', { bubbles: true })) } }`,
        )
        await page.evaluate(`${seen('.if-all')}?.click()`)
        await page.waitForTimeout(200)
        const went = await page.evaluate(
          `{ const one = [...document.querySelectorAll('.icard-doc, .if-tiles a')].find((one) => one.checkVisibility() && decodeURIComponent(one.href).includes(${JSON.stringify(`:${name}`)})); one?.click(); one !== undefined }`,
        )
        note('listed', named, went === true, 'its tile is on the card')
        if (went !== true) continue
        await page.waitForSelector('.doc-pane', { state: 'visible', timeout: 8_000 })
        await page.waitForTimeout(what === 'pdf' || what === 'film' ? 2_200 : 1_300)
        await shot(`opened-${look}-${what}`)
        await uncut(page, named)
        const over = await page.evaluate(
          `{ const one = ${seen('.doc-answer')}; one ? one.textContent : '' }`,
        )
        note('answerable', named, String(over) !== '', String(over).slice(0, 80))
        await page.goBack()
        await page.waitForTimeout(500)
        const kept = await page.evaluate(
          `[new URL(location.href).searchParams.get('i'), ${seen('.icard-own textarea')}?.value ?? null]`,
        )
        const [i, typed] = kept as [string, string | null]
        note(
          'back',
          named,
          i === inboxItemOf(item) && typed === 'half a thought',
          `${i} · ${typed}`,
        )
      }
    } catch (problem) {
      await shot(`failed-${look}`)
      note('drawn', where, false, words(problem))
    }
  }
  // WebKit's own picture-taking puts a style in the page, which its policy refuses.
  const own = shots === null ? /(?!)/ : /^Refused to apply a stylesheet/
  // axe asks every frame for its part, and a page's closed frame has no origin to be asked at.
  const loud = noise.filter(
    (one) =>
      !/status of 4|^Blocked script execution|^Unable to post message to/.test(one) &&
      !own.test(one),
  )
  note('quiet', way, loud.length === 0, loud.slice(0, 3).join('; ') || 'nothing thrown')
  await context.close()
}

/** Answered over an opened film: sent after its hold, once, as the card would. */
async function used(made: Engine, origin: string, state: object): Promise<void> {
  const context = await contextOf(made, SIZES[6] as Size, false, state)
  const page: Page = await context.newPage()
  await page.goto(
    `${origin}/?t=${encodeURIComponent(`doc:${TOUR}:tour.mp4`)}&i=${encodeURIComponent(PUBLISH)}`,
  )
  await page.waitForTimeout(1_800)
  asked.length = 0
  await page.evaluate(
    `[...document.querySelectorAll('.doc-answer button')].find((one) => one.textContent.includes('Put it up'))?.click()`,
  )
  await page.waitForTimeout(700)
  note('held', 'used', asked.length === 0, `${asked.length} sent at once; ${page.url()}`)
  if (shots !== null)
    await page.screenshot({ path: join(shots, 'answered-over-film-desk-light.png') })
  // Its hold runs out on the page's clock, which a busy machine slows.
  for (let n = 0; asked.length === 0 && n < 40; n += 1) await page.waitForTimeout(500)
  await page.waitForTimeout(500)
  note('answered', 'used', asked.length === 1, JSON.stringify(asked))
  await context.close()
}

async function run(): Promise<void> {
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-inbox-files-'))
  await written(home)
  const { server, origin, tickets } = await serve(home)
  const wanted = [...SIZES, ...TABLETS].filter(
    (one) => SIZES_ONLY.length === 0 || SIZES_ONLY.includes(one.name),
  )
  try {
    for (const [touch, start] of [
      [true, webkit],
      [false, engine],
    ] as const) {
      const sizes = wanted.filter((one) => one.touch === touch)
      const made = sizes.length === 0 ? null : await start()
      if (made === null) continue
      try {
        const state = await paired(made, origin, tickets)
        for (const size of sizes)
          for (const dark of [false, true]) await looked(made, origin, state, size, dark)
        if (!touch && LOOKS_ONLY.length === 0) await used(made, origin, state)
      } finally {
        await made.close()
      }
    }
  } finally {
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('inbox files', '—', false, words(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
