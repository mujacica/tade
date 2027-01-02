import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { HOOK_SOURCES, parseConfig, settingsOf } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  StillDocument,
  type StillElement,
  StillEvent,
  StillNode,
} from '../../web/scripts/still-dom.ts'
import { settingsHome } from '../../web/src/assets/next/settings-home.js'
import { DESK_SCRIPTS, deskScript } from '../src/desk.ts'
import { deskGroups, deskPages } from '../src/settings.ts'
import type { SetupFacts } from '../src/setup.ts'
import { wizardOf } from '../src/wizard.ts'

// The eight server screens inside Away, driven through `mountServer` itself in
// the same stand-in document the Desk's tests use. A temporary mirror changes
// only the desk's absolute `/desk/…` import specifiers to relative ones, so
// Node can load the very bytes the server serves (Vitest has no browser loader).

const mirror = tmp('tade-away-screens-')
for (const path of DESK_SCRIPTS) {
  const text = await deskScript(path)
  if (text === null) throw new Error(`the desk serves nothing at ${path}`)
  const out = join(mirror, path.slice(1))
  mkdirSync(dirname(out), { recursive: true })
  const rewritten = text.replace(
    /(['"])(\/desk\/[^'"]+\.js)\1/g,
    (_match: string, quote: string, specifier: string) => {
      const rel = relative(dirname(out), join(mirror, specifier.slice(1))).replaceAll('\\', '/')
      return `${quote}${rel.startsWith('.') ? rel : `./${rel}`}${quote}`
    },
  )
  writeFileSync(out, rewritten)
}
const { mountServer } = (await import(
  pathToFileURL(join(mirror, 'desk/away-screens.js')).href
)) as typeof import('../src/desk/away-screens.js')

const ORIGIN = 'https://server.example'
const NOW = Date.parse('2026-12-24T12:00:00.000Z')
const SCREENS = [
  'setup',
  'people',
  'you',
  'nodes',
  'records',
  'grants',
  'intake',
  'settings',
] as const
type Screen = (typeof SCREENS)[number]
interface SettingsHome {
  node: StillElement
  update(input: {
    tabs: readonly unknown[]
    chips: readonly unknown[]
    typed: string
    on: boolean
    home: boolean
    isServer?: boolean
  }): void
}

// Settings and Setup are answers the server's own folds make, not hands-full
// of fields a view happens to tolerate today.
const parsed = parseConfig('boxes:\n  allow: [github.com:443]\n', '<away-screens-test>', {
  boxed: true,
})
if (!parsed.ok) throw new Error(parsed.issues[0]?.message)
const settingGroups = settingsOf(parsed.config, [], {}, null, true)
const SETTINGS = {
  held: true,
  groups: deskGroups(settingGroups),
  pages: deskPages(settingGroups),
  problem: null,
}
const FACTS: SetupFacts = {
  passkey: true,
  mode: 'personal',
  origin: ORIGIN,
  github: { id: '4127', slug: 'server-tade' },
  models: ['subscription'],
  subscriptions: ['claude'],
  sentry: { dsn: true, token: true },
  jev: true,
  hooks: Object.fromEntries(
    HOOK_SOURCES.map((one) => [one, one === 'github']),
  ) as SetupFacts['hooks'],
  environments: [{ project: 'tade', state: 'none', proposals: 0 }],
  node: { linked: 1, why: null, run: null },
}

const PERSON = {
  id: 'u_2',
  role: 'member',
  name: 'Mia Kovač',
  linked: ['github:mia-k'],
  active: true,
  devices: [
    {
      id: 'dev_mia',
      label: 'Mia’s laptop',
      kind: 'local',
      linked: '2026-12-20T10:00:00.000Z',
      revoked: false,
      login: '2026-12-24T09:00:00.000Z',
    },
  ],
  tade: { running: true, again: null },
  roles: [
    { role: 'viewer', refused: null },
    { role: 'member', refused: null },
    { role: 'admin', refused: null },
  ],
  reach: [],
  seat: { kept: ['Claude subscription'], said: 'their own', unread: null },
  locked: null,
  you: false,
  asked: false,
  disabled: null,
}
const PEOPLE = {
  users: [{ ...PERSON, id: 'u_1', role: 'owner', name: 'Amir', linked: [], devices: [] }, PERSON],
  mode: 'team',
  invites: [],
  waiting: [],
}
const ME = {
  user: 'u_1',
  role: 'owner',
  name: 'Amir',
  linked: [],
  offers: [],
  mode: 'personal',
  may: { invite: true, manage: true, settings: true },
  reach: [],
  asked: [],
  seat: { kept: [], said: 'the server’s own', unread: null },
  tade: { running: true, again: null },
  signIns: [],
  keys: [],
}
const DEVICES = [
  {
    id: 'dev_1',
    label: 'Amir’s laptop',
    kind: 'local',
    linked: '2026-12-20T10:00:00.000Z',
    revoked: false,
    login: '2026-12-24T09:00:00.000Z',
  },
]
const NODE = {
  name: 'node-a',
  linked: true,
  draining: false,
  lost: null,
  lostAt: null,
  heardMs: 1_000,
  heardAt: new Date(NOW - 1_000).toISOString(),
  lostOthers: 0,
  held: 0,
  maxBoxes: 2,
  working: 0,
  load: 0.5,
  cpus: 4,
  memoryFree: 8 * 1024 ** 3,
  diskFree: 100 * 1024 ** 3,
  boxes: [],
  others: 0,
  provider: { name: 'Local', billing: 'own-hardware', boundary: 'namespaces' },
  version: '0.6.0',
  labels: ['linux'],
  local: true,
  spent: null,
}
const RECORDS = {
  lines: [
    {
      seq: 7,
      ts: new Date(NOW).toISOString(),
      type: 'config_changed',
      actor: 'u_1',
      who: 'u_1',
      what: 'changed a setting',
      task: null,
      whom: null,
      refused: false,
      yours: true,
    },
  ],
  older: null,
  keeping: {
    days: 30,
    fallback: '30 days',
    path: 'transcripts.keep_days',
    write: true,
    swept: null,
    problem: null,
  },
  people: [{ id: 'u_1', name: 'Amir', role: 'owner', off: false, erase: 'its owner' }],
  reads: [],
  mode: 'personal',
}
const CHAIN = { segments: 1, intact: true, wrong: [] }
const GRANT_PERSON = {
  id: 'u_2',
  name: 'Mia',
  role: 'member',
  locked: null,
  reaches: 'start',
  levels: ['none', 'read', 'start'],
  granted: 'start',
  since: null,
}
const GRANTS = {
  mode: 'team',
  personal: null,
  people: [GRANT_PERSON],
  projects: [
    {
      project: 'tade',
      restricted: false,
      changed: null,
      said: 'Open to the team.',
      people: [GRANT_PERSON],
      channels: [],
    },
  ],
  channels: [],
}
const INTAKE_ROW = {
  item: 'github:88',
  source: 'github',
  title: 'GitHub',
  externalId: '88',
  name: 'Fix the login',
  requester: 'octocat',
  project: 'tade',
  grant: 'surfaces.intake.sources.github',
  template: null,
  url: 'https://github.com/example/tade/issues/88',
  mode: 'propose',
  state: 'proposed',
  because: 'waiting for a person',
  refusal: null,
  attempts: 0,
  tries: 3,
  replies: 0,
  said: [],
  unsent: [],
  work: [{ task: 'tade/fix-login', parked: true, started: false, finished: false }],
  at: NOW,
  acts: [{ act: 'approve', off: null }],
  checks: [],
  fix: null,
}
const INTAKE = {
  held: true,
  problem: null,
  owner: { id: 'u_1', name: 'Amir' },
  rows: [INTAKE_ROW],
  sources: [
    {
      source: 'github',
      title: 'GitHub',
      grant: { on: true, accept: true, mode: 'propose', projects: ['tade'], reply: true },
      settings: [],
    },
  ],
  settings: true,
}

const TYPICAL: Readonly<Record<string, unknown>> = {
  '/v1/setup': { wizard: wizardOf(FACTS), mode: 'personal', blueprints: [] },
  '/v1/people': PEOPLE,
  '/v1/me': ME,
  '/v1/devices': DEVICES,
  '/v1/nodes': { nodes: [NODE], environments: [], manage: true },
  '/v1/records': RECORDS,
  '/v1/records/chain': CHAIN,
  '/v1/grants': GRANTS,
  '/v1/intake': INTAKE,
  '/v1/settings': SETTINGS,
  '/v1/settings?history=agents.workspace': { changes: [] },
}
const EMPTY: Readonly<Record<string, unknown>> = {
  '/v1/setup': { wizard: null, mode: 'team', blueprints: [] },
  '/v1/people': { users: [], mode: 'team', invites: [], waiting: [] },
  '/v1/me': {
    ...ME,
    role: 'viewer',
    mode: 'team',
    may: { invite: false, manage: false, settings: false },
    seat: { kept: [], said: 'none of their own', unread: null },
    tade: { running: false, again: 'not running' },
  },
  '/v1/devices': [],
  '/v1/nodes': { nodes: [], environments: [], manage: true },
  '/v1/records': { ...RECORDS, lines: [] },
  '/v1/records/chain': CHAIN,
  '/v1/grants': { mode: 'team', personal: null, people: [], projects: [], channels: [] },
  '/v1/intake': { ...INTAKE, rows: [], sources: [], settings: false },
  '/v1/settings': {
    held: false,
    groups: [],
    pages: [],
    problem: 'No settings could be read.',
  },
  '/v1/settings?history=agents.workspace': { changes: [] },
}

interface Call {
  path: string
  method: string
  body: unknown
  credentials: string | undefined
}

function response(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
    json: () => Promise.resolve(body),
    blob: () => Promise.resolve(new Blob([JSON.stringify(body)])),
  }
}

const KEPT = ['document', 'Node', 'location', 'fetch', 'localStorage', 'navigator'] as const
const was = KEPT.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
afterEach(() => {
  for (const [name, descriptor] of was) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, descriptor)
  }
})

async function openScreen(
  at: Screen,
  answers: Record<string, unknown> = TYPICAL,
  status = 200,
  step: string | null = null,
) {
  const doc = new StillDocument()
  const make = doc.createElement.bind(doc)
  doc.createElement = (tag: string) => {
    const element = make(tag)
    // The stand-in reads `href` from the attribute but has no property setter.
    if (tag === 'link')
      Object.defineProperty(element, 'href', {
        get: () => element.getAttribute('href') ?? '',
        set: (value: string) => element.setAttribute('href', String(value)),
      })
    return element
  }
  const into = doc.createElement('main')
  doc.body.append(into)
  // `mountServer` keeps its dialog and sprite as direct children. The stand-in
  // has no `:scope`; this is that one selector, not a second selector engine.
  const query = into.querySelectorAll.bind(into)
  into.querySelectorAll = (selector: string) =>
    selector === ':scope > dialog, :scope > #server-sprite'
      ? into.children.filter((one) => one.localName === 'dialog' || one.id === 'server-sprite')
      : query(selector)

  const calls: Call[] = []
  let pending = 0
  const fetched = async (
    path: string | URL,
    init: { method?: string; body?: string; credentials?: string } = {},
  ) => {
    const url = new URL(String(path), ORIGIN)
    const key = `${url.pathname}${url.search}`
    const method = init.method ?? 'GET'
    calls.push({
      path: key,
      method,
      body: init.body === undefined ? null : JSON.parse(init.body),
      credentials: init.credentials,
    })
    pending += 1
    try {
      if (status !== 200) return response(status, { why: 'the server is down' })
      if (method === 'POST' && answers[`POST ${key}`] !== undefined)
        return response(200, answers[`POST ${key}`])
      if (method === 'POST')
        return response(200, {
          said: 'Done.',
          told: 'Done.',
          task: 'tade/setup',
          code: 'BCDF-GHJK',
          until: '2026-12-24T12:15:00.000Z',
        })
      return response(200, answers[key] ?? null)
    } finally {
      pending -= 1
    }
  }
  const store = new Map<string, string>()
  const globals = {
    document: doc,
    Node: StillNode,
    location: { origin: ORIGIN, hostname: 'server.example', assign() {} },
    fetch: fetched,
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
  }
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

  const settle = async () => {
    let quiet = 0
    for (let turn = 0; turn < 100; turn++) {
      await new Promise<void>((done) => setImmediate(done))
      quiet = pending === 0 ? quiet + 1 : 0
      if (quiet >= 4) return
    }
    throw new Error(`${at} was still answering after 100 turns`)
  }
  const go: Record<string, unknown>[] = []
  const mounted = mountServer({
    ctx: {
      go: (place) => {
        go.push(place)
      },
      session: () => ({ device: 'dev_1' }),
      home: () => ({ view: 'you', project: null, at: '' }),
    },
    into,
  })
  mounted.open(at, step)
  await settle()
  return { into, calls, go, settle }
}

const words = (node: StillElement) => node.textContent.replace(/\s+/g, ' ').trim()
function click(node: StillElement, selector: string): void {
  const found = node.querySelector(selector)
  if (found === null) throw new Error(`no ${selector}; the screen says: ${words(node)}`)
  found.click()
}
function submitted(node: StillElement, selector: string): void {
  const found = node.querySelector(selector)
  if (found === null) throw new Error(`no ${selector}; the screen says: ${words(node)}`)
  found.dispatchEvent(new StillEvent('submit'))
}
function posted(calls: readonly Call[], path: string): Call {
  const found = calls.find((one) => one.method === 'POST' && one.path === path)
  if (found === undefined) throw new Error(`nothing pressed ${path}: ${JSON.stringify(calls)}`)
  return found
}

describe('the eight server screens inside Away', () => {
  it('Setup renders the server’s answer, and Work it out presses its endpoint', async () => {
    const view = await openScreen('setup')
    expect(words(view.into)).toContain('Setup')
    expect(words(view.into)).toContain('tade')
    click(view.into, '[data-project="tade"] button')
    await view.settle()
    expect(posted(view.calls, '/v1/setup/environments/setup').body).toEqual({ project: 'tade' })
  })

  it('Setup’s project step lists what GitHub gives, and Open has the server fetch it', async () => {
    const shop = { repo: 'acme/shop', private: true, kilobytes: 2048 }
    const going = { repo: 'acme/shop', name: 'shop', why: null, details: null, taken: false }
    const view = await openScreen(
      'setup',
      {
        ...TYPICAL,
        'POST /v1/setup/project/state': { fetches: [] },
        'POST /v1/setup/project/repositories': { shown: [shop], of: 1, complete: true },
        'POST /v1/setup/project/fetch': { ...going, state: 'open' },
      },
      200,
      'project',
    )
    const row = view.into.querySelector('[data-repo="acme/shop"]')
    expect(row && words(row)).toContain('Private · 2 MB')
    click(view.into, '[data-repo="acme/shop"] button')
    await view.settle()
    expect(posted(view.calls, '/v1/setup/project/fetch').body).toEqual({ repo: 'acme/shop' })
    expect(words(view.into)).toContain('acme/shop is open')
  })

  it('Setup’s project step says why one failed, with Try again and another name where the name was taken', async () => {
    const view = await openScreen(
      'setup',
      {
        ...TYPICAL,
        'POST /v1/setup/project/state': {
          fetches: [
            {
              repo: 'acme/shop',
              name: 'shop',
              state: 'failed',
              why: 'There is already a folder called shop on this server.',
              details: null,
              taken: true,
            },
          ],
        },
        'POST /v1/setup/project/repositories': { shown: [], of: 0, complete: true },
        'POST /v1/setup/project/fetch': {
          repo: 'acme/shop',
          name: 'shop-two',
          state: 'open',
          why: null,
          details: null,
          taken: false,
        },
      },
      200,
      'project',
    )
    const failed = view.into.querySelector('[data-fetch="acme/shop"]')
    if (failed === null) throw new Error(`no failed fetch: ${words(view.into)}`)
    expect(words(failed)).toContain('There is already a folder called shop on this server.')
    const name = failed.querySelector('input')
    if (name === null) throw new Error('nowhere to type another name')
    name.value = 'shop-two'
    name.dispatchEvent(new StillEvent('input'))
    click(failed, 'button')
    await view.settle()
    expect(posted(view.calls, '/v1/setup/project/fetch').body).toEqual({
      repo: 'acme/shop',
      name: 'shop-two',
    })
  })

  it('Setup’s project step without GitHub says what connecting gives, and still opens a folder or an empty project', async () => {
    const view = await openScreen(
      'setup',
      {
        ...TYPICAL,
        '/v1/setup': {
          ...(TYPICAL['/v1/setup'] as Record<string, unknown>),
          wizard: wizardOf({ ...FACTS, github: null }),
        },
        'POST /v1/setup/project/state': { fetches: [] },
      },
      200,
      'project',
    )
    for (const said of ['Connect GitHub to choose', 'Open the folder', 'Make an empty project'])
      expect(words(view.into)).toContain(said)
    expect(view.calls.some((one) => one.path.endsWith('/repositories'))).toBe(false)
  })

  it('People renders a person, and a role press presses its endpoint', async () => {
    const view = await openScreen('people')
    expect(words(view.into)).toContain('People')
    expect(words(view.into)).toContain('Mia Kovač')
    click(view.into, '.row[data-user="u_2"]')
    click(view.into, '[data-key="admin"]')
    await view.settle()
    expect(posted(view.calls, '/v1/people/role').body).toEqual({ user: 'u_2', role: 'admin' })
  })

  it('You renders the signed-in person, and a link code presses its endpoint', async () => {
    const view = await openScreen('you')
    expect(words(view.into)).toContain('Amir on server.example')
    expect(words(view.into)).toContain('Take a link code')
    click(view.into, '[data-act="link-code"]')
    await view.settle()
    expect(posted(view.calls, '/v1/me/link-code').body).toEqual({})
  })

  it('Boxes & nodes renders a node, and Drain presses its endpoint', async () => {
    const view = await openScreen('nodes')
    expect(words(view.into)).toContain('Boxes & nodes')
    expect(words(view.into)).toContain('node-a')
    click(view.into, '[data-act="drain"]')
    await view.settle()
    expect(posted(view.calls, '/v1/nodes/drain').body).toEqual({
      node: 'node-a',
      draining: true,
    })
  })

  it('Records renders the audit and chain, and Keeping presses its endpoint', async () => {
    const view = await openScreen('records')
    expect(words(view.into)).toContain('changed a setting')
    expect(words(view.into)).toContain('Chain intact')
    click(view.into, '[data-days="90"]')
    await view.settle()
    expect(posted(view.calls, '/v1/records/keep').body).toEqual({ days: 90 })
  })

  it('Grants renders a project and person, and a grant presses its endpoint', async () => {
    const view = await openScreen('grants')
    expect(words(view.into)).toContain('Grants')
    expect(words(view.into)).toContain('Mia')
    click(view.into, '[data-level="read"]')
    await view.settle()
    expect(posted(view.calls, '/v1/grants/grant').body).toEqual({
      project: 'tade',
      user: 'u_2',
      level: 'read',
    })
  })

  it('Intake renders a request, and Approve presses its endpoint', async () => {
    const view = await openScreen('intake')
    expect(words(view.into)).toContain('Fix the login')
    expect(words(view.into)).toContain('Approve into the queue')
    click(view.into, '[data-act="approve"]')
    await view.settle()
    expect(posted(view.calls, '/v1/intake/act').body).toEqual({
      item: 'github:88',
      act: 'approve',
    })
  })

  it('Settings renders the server’s rows, and Save presses its endpoint', async () => {
    const view = await openScreen('settings')
    expect(words(view.into)).toContain('Settings')
    expect(words(view.into)).toContain('What a server’s boxes may reach')
    click(view.into, '[data-page="agents"]')
    expect(words(view.into)).toContain('Where agents work')
    click(view.into, '[data-path="agents.workspace"]')
    const field = view.into.querySelector('select[aria-label="Where agents work"]')
    if (field === null) throw new Error(`no setting field: ${words(view.into)}`)
    field.value = 'worktree'
    field.dispatchEvent(new StillEvent('change'))
    submitted(view.into, '[data-setting="agents.workspace"] form')
    await view.settle()
    expect(posted(view.calls, '/v1/settings').body).toEqual({
      path: 'agents.workspace',
      value: 'worktree',
    })
  })

  it('gives a plain message, never a blank pane, for every empty answer', async () => {
    const expected: Record<Screen, string> = {
      setup: 'Setting the server up is its owner’s or an admin’s.',
      people: 'Choose a person.',
      you: 'What you may do here',
      nodes: 'No node has reported to this server',
      records: 'Nothing in the audit yet.',
      grants: 'The owner’s Tade has no project',
      intake: 'Nothing has come in from outside.',
      settings: 'There is no setting to show.',
    }
    for (const at of SCREENS) {
      const view = await openScreen(at, EMPTY)
      expect(words(view.into), at).toContain(expected[at])
    }
  })

  it('gives a plain error, never a blank pane or an unhandled rejection, for every error answer', async () => {
    for (const at of SCREENS) {
      const view = await openScreen(at, TYPICAL, 500)
      expect(words(view.into), at).toMatch(/could not be read|the server is down/)
    }
  })

  it('offers the eight links on a server alone', () => {
    Object.defineProperty(globalThis, 'document', {
      value: new StillDocument(),
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'localStorage', {
      value: { getItem: () => null, setItem() {} },
      configurable: true,
      writable: true,
    })
    const home = settingsHome() as SettingsHome
    const update = (isServer: boolean) =>
      home.update({ tabs: [], chips: [], typed: '', on: true, home: true, isServer })
    update(false)
    const links = home.node.querySelector('.set-server')
    expect(links?.hidden).toBe(true)
    update(true)
    expect(links?.hidden).toBe(false)
    const hrefs = links?.querySelectorAll('a').map((one) => one.getAttribute('href')) ?? []
    expect([...hrefs].sort()).toEqual(SCREENS.map((at) => `/?v=server&at=${at}`).sort())
  })
})
