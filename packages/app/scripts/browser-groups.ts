import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  applySetting,
  type Config,
  ConfigSchema,
  groupWrites,
  orchestratorsOf,
  parseSetting,
  senderOfTask,
  settingsOf,
  TADE,
} from '@tade/core'
import { FALLBACK_ROOTS, OFF, Streams, Tickets, type WebActing, webServer } from '@tade/web'
import { type LinkChange, type LinkHost, linkingSays, linkNow } from '@tade/workbench/linking'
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
  toTalk,
  uncut,
} from '../../web/scripts/desk-harness.ts'
import { projector } from '../../web/src/reading.ts'
import type { TalkListed } from '../../web/src/talks.ts'
import { exitFor, sayReport, said as words, worstOf } from '../../web/test/browser-plan.ts'
import { deskInput } from '../../web/test/desk-world.ts'
import { NOW } from '../../web/test/fixtures.ts'
import type { Wiring } from '../src/wire/context.ts'
import { ProjectsHere } from '../src/wire/projects-here.ts'
import { settingsPage } from '../src/wire/web-plain-settings.ts'

// Projects, Accounts' marks and Groups in a real browser over the real doors: the rules, the
// settings and the two-step changes are the window's own over a config held in memory, so a
// row this page expects of Settings and no longer gets is seen here. And one of several
// orchestrators with its projects along the top, and its question in the Inbox by its name.
//
// By hand, as `browser-desk.ts` is: `node packages/app/scripts/browser-groups.ts --shots DIR`;
// `--flow` and `--sizes` are its halves, which may run beside each other.

const DESK = SIZES[6] as Size
const first = (): Config =>
  ConfigSchema.parse({
    projects: {
      'fieldnotes-ios': {
        root: '/w/fieldnotes-ios',
        links: [{ account: 'personal' }, { account: 'studio' }],
      },
      'lumen-cli': { root: '/w/lumen-cli', links: [{ account: 'studio' }] },
      'parcel-api': {
        root: '/w/parcel-api',
        group: 'northwind',
        links: [{ account: 'northwind-team' }],
      },
      'harbor-web': {
        root: '/w/harbor-web',
        group: 'northwind',
        links: [{ account: 'northwind-team' }],
      },
      'kestrel-etl': {
        root: '/w/kestrel-etl',
        group: 'bluefin',
        links: [
          { account: 'studio', model: 'claude-opus-5-6', for: ['large'] },
          { account: 'personal', for: ['medium'] },
        ],
      },
      'atlas-docs': { root: '/w/atlas-docs' },
    },
    groups: {
      northwind: { title: 'Northwind', company: true, orchestrator: { account: 'northwind-team' } },
      bluefin: { title: 'Bluefin' },
    },
    accounts: {
      personal: { harness: 'durable' },
      studio: { harness: 'durable' },
      spare: { harness: 'durable' },
      'northwind-team': { harness: 'durable', company: 'northwind' },
      deepseek: { harness: 'durable', kind: 'api-key', provider: 'deepseek' },
    },
    orchestrator: { account: 'personal', per_company: true },
    workers: { own_sign_in: false },
  })

let config = first()
const write = (path: string, value: unknown) => {
  const after = structuredClone(config)
  applySetting(after, path, value as never)
  config = after
}
const host = (): LinkHost => ({
  config,
  working: async () => [],
  sender: (task) => senderOfTask(task),
  carrier: async () => null,
  model: async () => undefined,
  lacks: async () => null,
  carriers: (_project, account) => [account],
  thinks: () => config.orchestrator.account ?? null,
  held: () => [],
  missing: () => null,
  signedIn: async (account) => ({ signedIn: true, who: `${account}@example.com` }) as never,
  write: async (writes) => {
    for (const one of writes) write(one.key, one.value)
  },
  note: async () => {},
})
const client = {
  get config() {
    return config
  },
  linkingSays: (change: LinkChange) => linkingSays(host(), change),
  link: (change: LinkChange, seen: string) => linkNow(host(), change, seen),
  modelsOf: (account: string | null) =>
    account === 'studio' || account === 'spare'
      ? {
          readAt: NOW,
          models: [
            {
              id: 'claude-code/claude-opus-5-6',
              name: 'Claude Opus 5.6',
              thinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
            },
            {
              id: 'claude-code/claude-haiku-5-5',
              name: 'Claude Haiku 5.5',
              thinkingLevels: ['off', 'low', 'medium', 'high'],
            },
          ],
        }
      : null,
  log: { append: async () => {} },
}
const projects = new ProjectsHere({ opts: { client }, note: () => {} } as unknown as Wiring, {
  use: () => {},
})
/** Each press of a setting, through the two rules the window's own write goes through. */
const acting = {
  unlocked: () => true,
  seen: async () => ({ did: true, rev: '', said: '' }),
  set: async (call: { was: string; setting: string; value: string }) => {
    const all = settingsOf(config).flatMap((one) => one.settings)
    const row = all.find((one) => one.path === call.setting)
    const writes = groupWrites(config, call.setting, call.value)
    if (writes !== null) for (const one of writes) write(one.path, one.value)
    else if (row) write(call.setting, parseSetting(row, call.value))
    return { did: true, rev: call.was, said: 'Changed.' }
  },
} as unknown as WebActing

const listed = (): TalkListed[] =>
  orchestratorsOf(config).map((id) => ({
    id: id === TADE ? null : id,
    name: id === TADE ? 'Tade' : (config.groups[id]?.title ?? id),
    busy: false,
    last: null,
    fresh: false,
    projects: Object.keys(config.projects).filter(
      (one) => (config.projects[one]?.group === 'northwind' ? 'northwind' : TADE) === id,
    ),
  }))
const QUESTION = {
  key: 'asked:q1',
  rev: 'person:q1',
  kind: 'asked' as const,
  group: 'asks' as const,
  owner: 'person' as const,
  project: '',
  task: null,
  with: 'northwind',
  from: 'Northwind',
  since: NOW - 60_000,
  says: 'Ship the new checkout before the weekend, or after?',
  options: ['Before', 'After'],
  recommended: 1,
  asked: 'q1',
  seen: false,
  doc: null,
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    projects,
    streams: new Streams(),
    talks: listed,
    plain: {
      read: async (_page, wanted) => settingsPage(settingsOf(config), wanted),
    },
    readingFor: (reach) => {
      const made =
        held.get(`${reach.device}:${reach.talk ?? ''}`) ??
        projector(
          deskInput({ reach, talks: listed(), inbox: { waiting: [QUESTION], answered: [] } }),
          NOW,
        )
      held.set(`${reach.device}:${reach.talk ?? ''}`, made)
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

async function opened(made: Engine, state: object, url: string, size: Size, dark: boolean) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  await page.goto(url)
  return { context, page, noise }
}
const shot = async (page: Page, name: string) => {
  if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
}
const HAS = (text: string) =>
  `document.querySelector('.plain-screen .parts')?.textContent.includes(${JSON.stringify(text)})`
/** The press with these words, in the row or card that says `near`. */
const PRESS = (words: string, near = '') =>
  `(() => { const all = [...document.querySelectorAll('.plain-screen button')].filter((one) => one.checkVisibility() && !one.disabled && one.textContent.trim().startsWith(${JSON.stringify(words)})); const one = all.find((each) => each.closest('.plain-row, .plain-part')?.textContent.includes(${JSON.stringify(near)})); one?.click(); return one !== undefined })()`

const LOOKS = [
  ['projects', '?v=links', 'Runs on'],
  ['project', '?v=links&at=kestrel-etl', 'Add an account'],
  ['groups', '?v=groups', 'Everything else'],
  ['group', '?v=groups&at=northwind', 'own Tade'],
  ['group-plain', '?v=groups&at=bluefin', 'Keep it apart'],
] as const

async function looked(made: Engine, origin: string, state: object): Promise<void> {
  const left = LOOKS.flatMap((look) =>
    SIZES.flatMap((size) =>
      (size === DESK || size === SIZES[0] ? [true, false] : [true]).map((dark) => ({
        look,
        size,
        dark,
      })),
    ),
  )
  const some = async () => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      const { look, size, dark } = next
      const [name, path, words] = look
      const where = `${name} ${size.name} ${dark ? 'dark' : 'light'}`
      const { context, page, noise } = await opened(made, state, `${origin}/${path}`, size, dark)
      await until(page, HAS(words))
      await page.waitForTimeout(250)
      await shot(page, `${name}-${size.name}-${dark ? 'dark' : 'light'}`)
      if (size.height > 480) await measured(page, size, where, 0)
      await uncut(page, where)
      // A page wider than its pane is cut at the edge there, where `measured` sees no sideways.
      const past = await page.evaluate(
        `(() => { const main = document.querySelector('.set-main').getBoundingClientRect(); return Math.max(...[...document.querySelectorAll('.set-main *')].filter((one) => one.checkVisibility()).map((one) => Math.round(one.getBoundingClientRect().right - main.right))) })()`,
      )
      note('fits', where, Number(past) <= 1, `${past}px past the pane’s edge`)
      note('quiet', where, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
  await Promise.all([some(), some(), some()])
}

async function played(made: Engine, origin: string, state: object): Promise<void> {
  const { context, page, noise } = await opened(made, state, `${origin}/?v=links`, DESK, true)
  const is = async (check: string, body: string, want: unknown) => {
    const got = await page.evaluate(body)
    note(check, 'flow', got === want, `${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
  }
  const at = async (path: string, words: string) => {
    await page.goto(`${origin}/${path}`)
    await until(page, HAS(words))
  }
  // An account keeps its colour from one page to the next.
  const MARK = `[...document.querySelectorAll('.acct-list li, .plain-name')].find((one) => one.textContent.trim().endsWith('studio'))?.querySelector('.acct-mark')?.className`
  await until(page, HAS('Runs on'))
  const mark = await page.evaluate(MARK)
  await at('?v=links&at=kestrel-etl', 'Add an account')
  await is('one mark an account', MARK, mark)

  // A link's model and how hard it thinks, changed where it stands: only levels its model has.
  await page.evaluate(PRESS('Change', 'studio'))
  await until(page, `document.querySelector('.plain-form') !== null`)
  await page.selectOption('.plain-form [name="model"]', 'claude-haiku-5-5')
  await is(
    'levels it has',
    `[...document.querySelector('.plain-form [name="thinking"]').options].filter((one) => !one.hidden).map((one) => one.value).join(' ')`,
    ' off low medium high',
  )
  await page.selectOption('.plain-form [name="thinking"]', 'low')
  await shot(page, 'flow-0-changing')
  await page.evaluate(PRESS('See what it changes'))
  await until(page, HAS('What it changes'))
  await shot(page, 'flow-0-changed')
  await page.evaluate(PRESS('Save it'))
  await until(page, HAS('claude-haiku-5-5 · thinking low'))
  const [changed] = config.projects['kestrel-etl']?.links ?? []
  note(
    'changed',
    'flow',
    changed?.model === 'claude-haiku-5-5' &&
      changed.thinking === 'low' &&
      changed.for?.join() === 'large',
    JSON.stringify(changed),
  )

  await page.evaluate(PRESS('Add', 'spare'))
  await until(page, `document.querySelector('.plain-form') !== null`)
  await shot(page, 'flow-1-adding')
  await page.evaluate(PRESS('See what it changes'))
  await until(page, HAS('What it changes'))
  await shot(page, 'flow-2-weighed')
  await page.evaluate(PRESS('Add it'))
  await until(page, `document.querySelector('[data-key="uses"]')?.textContent.includes('spare')`)
  note('added', 'flow', config.projects['kestrel-etl']?.links?.length === 3, 'three links')
  await page.evaluate(PRESS('Remove', 'spare'))
  await page.evaluate(PRESS('Remove', 'spare'))
  await until(page, `!document.querySelector('[data-key="uses"]')?.textContent.includes('spare')`)
  note('removed', 'flow', config.projects['kestrel-etl']?.links?.length === 2, 'two again')

  await at('?v=groups', 'Everything else')
  await page.evaluate(PRESS('New group'))
  await until(page, `document.querySelector('.plain-form input') !== null`)
  await page.fill('.plain-form input', 'Client A')
  await shot(page, 'flow-3-naming')
  await page.evaluate(PRESS('Make it'))
  await until(page, `location.search.includes('at=client-a')`)
  await until(page, HAS('Keep it apart'))
  await page.evaluate(PRESS('Put it in', 'atlas-docs'))
  await until(
    page,
    `document.querySelector('[data-key="projects"]')?.textContent.includes('in this group')`,
  )
  note('put in', 'flow', config.projects['atlas-docs']?.group === 'client-a', 'atlas-docs')
  await shot(page, 'flow-4-made')
  await page.evaluate(PRESS('Keep it apart'))
  await until(page, HAS('What it changes'))
  await shot(page, 'flow-5-apart')
  await page.evaluate(PRESS('Keep it apart', 'What it changes'))
  await until(page, HAS('It does not run yet'))
  note('kept apart', 'flow', config.groups['client-a']?.company === true, 'a company')
  await page.evaluate(PRESS('Add', 'spare'))
  await until(page, HAS('Give spare'))
  await page.evaluate(PRESS('Give it', 'What it changes'))
  await until(
    page,
    `document.querySelector('[data-key="accounts"]')?.textContent.includes('its own')`,
  )
  note('given', 'flow', config.accounts.spare?.company === 'client-a', 'spare')
  await shot(page, 'flow-6-its-own')

  // An older link to a group's settings leads to its page.
  await page.goto(`${origin}/?v=settings&at=project-groups/northwind`)
  await until(page, `location.search.includes('v=groups')`)

  // One of several orchestrators, by its name, with its own projects along the top.
  await toTalk(page, origin)
  await until(page, `document.querySelectorAll('.rail-tade').length > 1`)
  await page.evaluate(
    `[...document.querySelectorAll('.rail-tade')].find((one) => one.textContent.includes('Northwind')).click()`,
  )
  await until(page, `document.querySelector('.top-inbox').textContent.includes('Northwind')`)
  await is(
    'its projects on top',
    `[...document.querySelectorAll('.top-tabs .ptab')].filter((one) => one.checkVisibility()).map((one) => one.querySelector('.ptab-name').textContent).sort().join(', ')`,
    'harbor-web, parcel-api',
  )
  await page.waitForTimeout(300)
  await shot(page, 'flow-7-tade')
  await page.goto(`${origin}/?v=you`)
  await until(page, `document.body.textContent.includes('Northwind asks you')`)
  await page.waitForTimeout(300)
  await shot(page, 'flow-8-inbox')
  note('quiet', 'flow', noise.length === 0, noise.join('; ') || 'nothing thrown')
  await context.close()
}

async function main(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'desk-groups-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (!process.argv.includes('--flow')) await looked(made, origin, state)
    if (!process.argv.includes('--sizes')) await played(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await main().catch((problem) => {
  findings.push({ check: 'groups', where: '—', verdict: 'fail', said: words(problem) })
})
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
