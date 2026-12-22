import { HOOK_SOURCES, type HookSource, parseConfig, settingsOf } from '@tade/core'
import type { InboxRow } from '@tade/core/intake-inbox'
import type { Item, Message } from '@tade/protocol/frames'
import { type Glance, Glance as GlanceSchema } from '@tade/protocol/glance'
import { PlaceReport } from '@tade/protocol/place'
import { type IntakeGrants, intakeRead } from '@tade/server/desk-intake'
import { deskPlaces } from '@tade/server/desk-places'
import { placeOfHere, placeOfReport } from '@tade/server/hub'
import type { McpSignIn } from '@tade/server/mcp-oauth'
import { deskGroups, deskPages } from '@tade/server/settings'
import type { SetupFacts } from '@tade/server/setup'
import { wizardOf } from '@tade/server/wizard'
import type { ProjectIn, SnapshotInput, TaskIn } from '@tade/web'
import { projector } from '@tade/web/reading'
import { hereReport } from '@tade/web/reported'
import { reachOf } from '@tade/web/surface'
import { intakeGrant } from '@tade/workbench/intake'
import { DESK, PAGE_WORLD, PHONE, task } from '../../../app/test/screens/scenarios/away-page.ts'
import { NOW } from '../../../app/test/screens/scenarios/fixtures.ts'
import {
  type DeskAnswer,
  type DeskWorld,
  notInPicture,
} from '../../../server/scripts/desk-world.ts'
import { glanceOf } from '../../src/server-glance.ts'

// The Tade Server the README's and tade.sh's pictures of the server's desk are
// drawn against: **build-box**, the same morning as the away view's pictures
// (`away-page.ts`). There, the Mac Studio's page has build-box on its rail —
// the 4.2 release notes waiting on you, a flaky login test being found, the
// nightly dependency bump finished. Here is build-box's own desk: that same
// work as its own Tade says it, a request from outside that came in on its
// GitHub watch, and the Mac Studio on its rail as the Mac's own Tade reports
// itself (`hereReport` over the away page's world) — one person's two
// machines, each seen from the other.
//
// **Every answer is the server's own code's**, over fixed data: the glance is
// `glanceOf` over the away view's projection of build-box's Tade, the rail is
// `placeOfHere`, `placeOfReport` and `deskPlaces`, Intake is `intakeRead` over
// a grant `intakeGrant` read out of a config, the Setup the sidebar counts is
// `wizardOf` — so a field the server stops sending is one the picture stops
// showing. Names are made up: no real person, machine or repository.

const ago = (minutes: number) => NOW - minutes * 60_000
const iso = (minutes: number) => new Date(ago(minutes)).toISOString()

/** The person: the server's owner, with no name given, as a personal server's one user is. */
const USER = 'u_1'

/** The Mac Studio's link to build-box: the device its Tade dialled in as. */
export const MAC_STUDIO = 'dev_5c0d1e7a'

// --- build-box's own Tade

const TASKS: TaskIn[] = [
  task({
    id: 'mobile/release-notes',
    state: 'blocked',
    title: 'Draft the 4.2 release notes',
    reason: { kind: 'clause', said: 'asks which of two changelogs to start from' },
    question: true,
    createdAt: ago(48),
    movedAt: ago(6),
    harness: 'claude-code',
    model: 'claude-opus-5',
  }),
  task({
    id: 'mobile/flaky-e2e',
    state: 'working',
    title: 'Find why the login e2e test flakes',
    reason: { kind: 'clause', said: 'running the login test until it fails' },
    createdAt: ago(70),
    movedAt: ago(2),
    since: ago(31),
    doing: { tool: 'Bash', about: 'pnpm e2e login --repeat 40', at: ago(2), ok: null },
    ahead: 1,
    dirty: 2,
    model: 'anthropic/claude-sonnet-5',
  }),
  task({
    id: 'mobile/github-88',
    state: 'parked',
    title: 'Push notifications arrive twice on Android',
    reason: { kind: 'clause', said: 'parked, waiting for a person to approve it' },
    parked: true,
    origin: { kind: 'intake', name: 'github' },
    createdAt: ago(18),
    movedAt: ago(18),
    agents: 0,
    lanes: 0,
    lane: 'none',
    starts: 0,
  }),
  task({
    id: 'nightly/bump-deps',
    state: 'merged',
    title: 'Bump the minor dependencies',
    reason: { kind: 'clause', said: 'finished' },
    finished: true,
    origin: { kind: 'schedule', name: 'nightly' },
    createdAt: ago(160),
    movedAt: ago(95),
    agents: 0,
    lane: 'stopped',
    checks: { state: 'pass', failed: [], missing: [], overridden: false },
  }),
]

const PROJECTS: ProjectIn[] = [
  ['mobile', 'Mobile app'],
  ['nightly', 'Nightly builds'],
].map(([name = '', title = '']) => ({
  name,
  title,
  open: true,
  changes: 0,
  can: [{ verb: 'close', how: 'now' }],
  cannot: [{ verb: 'open', why: 'it is open' }],
  watching: [],
}))

/** build-box's Tade as the away view projects it: the Mac's morning, with build-box's own work in it. */
function input(): SnapshotInput {
  return {
    ...PAGE_WORLD.input(reachOf(DESK)),
    projects: PROJECTS,
    tasks: TASKS,
    queue: [],
    findings: [],
    notes: [],
    intake: [],
    places: [],
  }
}

const glanced = glanceOf(projector(input(), NOW).snapshot())
if (typeof glanced === 'string') throw new Error(`build-box’s Tade has no glance: ${glanced}`)
/** What waits on the person, as build-box's own Tade answers `glance`. */
const GLANCE: Glance = GlanceSchema.parse(glanced)

// --- the rail: build-box, then the Mac Studio as it reports itself

const MAC = PlaceReport.parse(
  hereReport(
    projector(PAGE_WORLD.input(reachOf(DESK)), NOW, { agent: PAGE_WORLD.agent }).snapshot(),
    'Mac Studio',
  ),
)

const PLACES = deskPlaces({
  name: 'hub',
  capabilities: { acts: true, tells: true, views: true, why: {} },
  places: () => [
    placeOfHere({ name: 'build-box', inbox: GLANCE.tasks.filter((one) => one.wantsYou).length }),
    placeOfReport({ device: MAC_STUDIO, label: 'Mac Studio', live: true, report: MAC, asOf: NOW }),
  ],
  act: () => Promise.reject(new Error('nothing is done in a picture')),
})

// --- a request from outside, on build-box's GitHub watch

const CONFIG = parseConfig(
  [
    'boxes:',
    '  allow: [github.com:443, registry.npmjs.org:443]',
    '  previews: preview.build-box.example.com',
    '  budgets: { person_day_usd: 40, month_usd: 600 }',
    'surfaces:',
    '  intake:',
    '    enabled: true',
    '    sources:',
    '      github:',
    '        accept: true',
    '        reply: true',
    '        projects: [mobile]',
    '        from: [octocat]',
    '        mode: propose',
  ].join('\n'),
  '<build-box>',
  { boxed: true },
)
if (!CONFIG.ok) throw new Error(`build-box’s config does not read: ${CONFIG.issues[0]?.message}`)
const CONFIGURED = CONFIG.config
const GRANTS: IntakeGrants = { github: intakeGrant(CONFIGURED, 'github') }

const REQUEST: InboxRow = {
  item: 'github:88',
  source: 'github',
  externalId: '88',
  requester: 'octocat',
  project: 'mobile',
  grant: 'surfaces.intake.sources.github',
  template: null,
  revision: iso(19),
  taken: iso(18),
  hash: 'sha256:9b3e1f07c2d4',
  ref: 'example/mobile#88',
  url: 'https://github.com/example/mobile/issues/88',
  watch: 'intake.github',
  schedule: 'github-issues',
  mode: 'propose',
  tasks: ['mobile/github-88'],
  work: [
    {
      task: 'mobile/github-88',
      parked: true,
      started: false,
      finished: false,
      held: null,
      state: 'parked',
    },
  ],
  state: 'proposed',
  because: 'mobile/github-88 is parked, waiting for a person to approve it',
  attempts: 0,
  tries: 3,
  replies: 1,
  said: ['Tade has this'],
  unsent: [],
  at: ago(18),
}

const PEOPLE = { users: [{ id: USER, role: 'owner' as const }] }

// --- Setup, finished: a node, a subscription, the GitHub App, a name of its own

const FACTS: SetupFacts = {
  passkey: true,
  mode: 'personal',
  origin: 'https://build-box.example.com',
  github: { id: '4127', slug: 'build-box-tade' },
  models: ['subscription'],
  subscriptions: ['claude'],
  sentry: { dsn: true, token: true },
  jev: true,
  hooks: Object.fromEntries(HOOK_SOURCES.map((one) => [one, one === 'github'])) as Record<
    HookSource,
    boolean
  >,
  environments: [
    { project: 'mobile', state: 'ready', proposals: 0 },
    { project: 'nightly', state: 'ready', proposals: 0 },
  ],
  node: { linked: 1, why: null, run: null },
}

/**
 * The tool servers build-box signs in to through a browser, as the owner has
 * them (`mcpSignIns`): Linear's kept, Figma's not yet — its row offers Connect.
 */
const SIGN_INS: McpSignIn[] = [
  { name: 'figma', title: 'Figma', about: 'Designs and comments', signedIn: false, problem: null },
  { name: 'linear', title: 'Linear', about: 'Issues and projects', signedIn: true, problem: null },
]

const answer = (body: unknown, status = 200): DeskAnswer => ({ status, body })

async function read(path: string): Promise<DeskAnswer> {
  const route = path.split('?')[0]
  switch (route) {
    case '/v1/me':
      return answer({
        user: USER,
        role: 'owner',
        name: null,
        linked: [],
        offers: [],
        mode: 'personal',
        may: { invite: true, manage: true, settings: true },
      })
    case '/v1/setup':
      return answer({ wizard: wizardOf(FACTS, SIGN_INS), mode: 'personal', blueprints: [] })
    case '/v1/places':
      return answer(PLACES)
    case '/v1/proposals':
      return answer([])
    case '/v1/nodes/lost':
      return answer({ nodes: [] })
    case '/v1/intake': {
      const groups = settingsOf(CONFIGURED, [], {}, null, true)
      const got = await intakeRead({
        user: USER,
        may: () => true,
        role: 'owner',
        people: PEOPLE,
        mode: 'personal',
        owner: USER,
        owned: { id: USER, name: null },
        holder: {
          // The title the watch wrote down it found, as the held Tade hands it over.
          read: async () => ({
            rows: [REQUEST],
            grants: GRANTS,
            titles: { [REQUEST.item]: 'Push notifications arrive twice on Android' },
          }),
          approve: () => Promise.reject(new Error('nothing is done in a picture')),
          refuse: () => Promise.reject(new Error('nothing is done in a picture')),
          retry: () => Promise.reject(new Error('nothing is done in a picture')),
        },
        groups: async () => groups,
        write: () => Promise.reject(new Error('nothing is written in a picture')),
      })
      return answer(got.body, got.status)
    }
    case '/v1/settings': {
      // Settings, as the server answers it: Server's own rows, grouped as every surface groups them.
      const groups = settingsOf(CONFIGURED, [], {}, null, true)
      return answer({
        held: true,
        groups: deskGroups(groups),
        pages: deskPages(groups),
        problem: null,
      })
    }
    default:
      // A route no screen in these pictures reads: said, never answered as empty.
      return notInPicture(route ?? path)
  }
}

// --- the streams: build-box's conversations and its tasks' lines

let seq = 0
function line(over: Partial<Item> & Pick<Item, 'ts' | 'type'>): Item {
  seq += 1
  return {
    seq,
    urgency: 'routine',
    actor: null,
    for: USER,
    task: null,
    detail: {},
    ...over,
  }
}
const said = (minutes: number, message: Message): Item =>
  line({ ts: iso(minutes), type: 'message', message })

const TADE = `orchestrator:${USER}` as const
const NOTES = 'agent:mobile/release-notes' as const

const TALK: Item[] = [
  said(40, {
    conversation: TADE,
    role: 'person',
    author: USER,
    surface: 'desk',
    text: 'what is build-box doing tonight?',
  }),
  said(39, {
    conversation: TADE,
    role: 'tade',
    author: TADE,
    surface: 'desk',
    text: 'The flaky login test in mobile, and the 4.2 release notes, which wait on you.',
  }),
]
const ASKED: Item[] = [
  said(6, {
    conversation: NOTES,
    role: 'agent',
    author: NOTES,
    surface: 'server',
    text: 'CHANGES.md and the release pull request disagree about 4.2: the pull request also lists the Android widget. Which should the notes start from?',
  }),
]
/** Each task's newest line, as the journal wrote it: what the Agents list says under a row with no words. */
const LAST_LINE: Readonly<Record<string, string>> = {
  'mobile/release-notes': 'question_asked',
  'mobile/flaky-e2e': 'state_change',
  'mobile/github-88': 'intake_accepted',
  'nightly/bump-deps': 'task_done',
}
const TASK_LINES: Item[] = TASKS.map((one) =>
  line({
    ts: new Date(one.movedAt ?? NOW).toISOString(),
    type: LAST_LINE[one.id] ?? 'state_change',
    task: one.id,
  }),
)

export const SERVER_DESK_WORLD: DeskWorld = {
  now: NOW,
  host: 'build-box.example.com',
  user: USER,
  // The person's own browsers: the laptop and the phone the away view's pictures are drawn on.
  devices: [DESK.id, PHONE.id],
  read,
  glance: GLANCE,
  streams: {
    conversations: [...TALK, ...ASKED],
    tasks: TASK_LINES,
    [`conversation/${TADE}`]: TALK,
    [`conversation/${NOTES}`]: ASKED,
  },
}

/**
 * build-box reached at a LAN address over plain http, Slack not set up: the
 * Slack screen says Add to Slack needs an https address and where to give it
 * one, and offers the steps by hand alone (`server-stills.test.ts`).
 */
export const SERVER_DESK_ON_LAN: DeskWorld = {
  ...SERVER_DESK_WORLD,
  host: '192.168.1.20:7480',
  read: async (path) =>
    path.split('?')[0] === '/v1/setup'
      ? answer({
          wizard: wizardOf({ ...FACTS, origin: 'http://192.168.1.20:7480' }),
          mode: 'personal',
          blueprints: [],
        })
      : read(path),
}

/**
 * build-box with the model defaults a fresh server is given
 * (`MODEL_DEFAULTS`): Setup › Models draws each way to a model and what pays
 * for it, and who uses which, out of the same rows All settings draws
 * (`/v1/settings`, `deskGroups(settingsOf(…))`), as the server answers them.
 */
const MODELLED = parseConfig(
  [
    'workers:',
    '  default: opus',
    '  routes:',
    '    opus: { model: claude-opus-5-5, thinking: high }',
    '    sonnet: { model: claude-sonnet-5-5 }',
    '    haiku: { model: claude-haiku-5-5 }',
    '  roles: { act: opus, plan: opus, research: opus, answer: sonnet }',
    'orchestrator: { model: claude-sonnet-5-5 }',
  ].join('\n'),
  '<build-box>',
  { boxed: true },
)
if (!MODELLED.ok) throw new Error(`build-box’s models do not read: ${MODELLED.issues[0]?.message}`)
const MODELLED_CONFIG = MODELLED.config

export const SERVER_DESK_MODELS: DeskWorld = {
  ...SERVER_DESK_WORLD,
  read: async (path) => {
    const route = path.split('?')[0]
    if (route === '/v1/setup')
      return answer({
        wizard: wizardOf({ ...FACTS, models: ['subscription', 'anthropic'] }),
        mode: 'personal',
        blueprints: [],
      })
    if (route === '/v1/settings')
      return answer({
        held: true,
        groups: deskGroups(settingsOf(MODELLED_CONFIG, [], {}, null, true)),
        pages: deskPages(settingsOf(MODELLED_CONFIG, [], {}, null, true)),
        problem: null,
      })
    return read(path)
  },
}

/**
 * build-box with a Slack app connected that was made before shared-channel
 * checks: the Slack card says which scopes it lacks and links the manifest to
 * remake it from, before any press is refused (`server-stills.test.ts`).
 */
export const SERVER_DESK_SLACK_LACKING: DeskWorld = {
  ...SERVER_DESK_WORLD,
  read: async (path) =>
    path.split('?')[0] === '/v1/setup'
      ? answer({
          wizard: wizardOf({
            ...FACTS,
            hooks: { ...FACTS.hooks, slack: true },
            slack: { bot: true, app: false, missing: ['channels:read', 'groups:read'] },
          }),
          mode: 'personal',
          blueprints: [],
        })
      : read(path),
}
