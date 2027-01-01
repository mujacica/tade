import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Asked, waitingItems } from '@tade/core/pure'
import type { Outcome, WebActing } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { backgroundEndedOut, backgroundOut, footOut } from '../src/foot.ts'
import { gateLooksOut } from '../src/gate-looks.ts'
import type { ChatIn, TaskIn } from '../src/input.ts'
import { HERE, type Place } from '../src/places.ts'
import type { Host } from '../src/protocol.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type {
  PlaceOut,
  PlacesOut,
  ThreadLineOut,
  ThreadOut,
  ThreadsOut,
  ThreadViewOut,
} from '../src/threads-out.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { GATE_CLEAR, GATE_GOING, GATE_LOOKS, GATE_RED, gateTasks } from '../test/desk-gate-world.ts'
import { ACCOUNTS, AWAY } from '../test/desk-plain-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { DUO_SHAPE, EDGE_CONTRAST } from './browser-snippets.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  type Engine,
  engine,
  findings,
  measured,
  note,
  type Page,
  paired,
  pictureOf,
  SCRATCH,
  SIZES,
  type Size,
  STYLESHEETS,
  shots,
  spoken,
  toTalk,
  uncut,
} from './desk-harness.ts'

// The Desk at `/`, in a real browser, at every size it is for: a phone,
// the foldable's two screens each way up, and two desktops, dark and light.
// It looks (nothing off an edge, nothing under the phone's own bands, every
// press a thumb's size), and it presses (allow, deny, filter, Find, back).
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason where there is no browser:
//
//   cd packages/web && pnpm exec playwright install chromium
//   node scripts/browser-desk.ts --shots DIR
// TADE_PLAYWRIGHT and TADE_BROWSER override the package and browser used.

/** The access question's id, as a Tade Server's surface layer names one. */
const ACCESS_ASKED = 'surface-proposal:access-3f9a0c2d71e4b5a8c6d0'
const THREAD_TASK = 'parcel-api/webhook-retries'
const THREAD_KEY = `task:${THREAD_TASK}`
const THREAD_CHANNEL = 'channel:releases'

/** An agent a gate looked at, open beside its project's list. */
const gateAt = (task: string) => `/?v=agents&j=signal-bot&t=${task}`

/** What a gate's pictures are drawn as: a phone's shape and a desk's. */
const GATE_PHONE = pictureOf(390, 844)
const GATE_DESK = pictureOf(720, 450)

const LOOKS = [
  { name: 'you', path: '/' },
  // This machine chosen on the rail: its agents, queue and work, and an agent open beside them.
  { name: 'machine', path: '/?v=agents&j=parcel-api' },
  { name: 'machine-agent', path: '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter' },
  // Threads: the channels, one channel's page, and one thread. On a phone
  // these are three screens, one column at a time (`browser-desk-threads.ts` has the rest).
  { name: 'threads-rail', path: '/?v=threads&list=1', waits: '.th-group a', phone: true },
  {
    name: 'threads-channel',
    path: '/?v=threads&w=channel:releases',
    waits: '.th-page .th-rows li a',
    phone: true,
  },
  {
    name: 'threads-thread',
    path: '/?v=threads&w=channel:releases&at=task:parcel-api/webhook-retries',
    waits: '.th-lines li',
    phone: true,
  },
  { name: 'project', path: '/?by=project' },
  { name: 'filtered', path: '/?p=harbor-web&p=parcel-api' },
  // The Inbox with nothing waiting in it: Tade's mark in the pane's place.
  { name: 'inbox-quiet', path: '/?p=atlas-docs', waits: '.sec, .empty' },
  // The Queue screen went: a project's overview draws its queue.
  {
    name: 'queue-open',
    path: '/?v=project&j=parcel-api',
    open: '.project-screen .pl-row[data-key="parcel-api/rate-limit-headers"] .pl-p',
  },
  { name: 'projects', path: '/?v=projects' },
  { name: 'one-project', path: '/?v=project&j=parcel-api' },
  { name: 'one-project-end', path: '/?v=project&j=parcel-api', end: true },
  { name: 'one-paused', path: '/?v=project&j=tally-billing' },
  { name: 'one-quiet', path: '/?v=project&j=pantry-app' },
  { name: 'approve', path: '/?t=parcel-api/webhook-retries' },
  { name: 'long-command', path: '/?t=orbit-infra/cert-renewal' },
  { name: 'question', path: '/?t=fieldnotes-ios/camera-crash' },
  { name: 'working', path: '/?t=parcel-api/refill-limiter' },
  // Held by what another agent changed: its own page, with Start now in its head.
  { name: 'held', path: '/?t=parcel-api/bulk-refunds' },
  { name: 'find', path: '/', key: 'Control+k' },
  { name: 'filter', path: '/?p=harbor-web', key: 'f' },
  { name: 'very-long', path: '/?t=lumen-cli/very-long' },
  { name: 'very-long-end', path: '/?t=lumen-cli/very-long', last: '.cmdline' },
  { name: 'gone', path: '/?t=parcel-api/not-here' },
  // The conversation with Tade, its own screen: two background jobs counted over its
  // box and a third's end told to it and answered (`BACKGROUND`, `backgroundEnded`).
  { name: 'background', path: '/?v=tade', waits: '.talk-bg', end: true },
  // Its count pressed: the sheet of what runs, each with a Stop, and what ended with how.
  {
    name: 'background-sheet',
    path: '/?v=tade',
    waits: '.talk-bg',
    open: '.talk-bg:visible',
    opens: 'dialog.jobs-sheet[open]',
    phone: true,
  },
  // A phone has no foot: its drawer, opened from the logo, where this machine's row says
  // its free disk after its line (`phone-drawer.js`), as the desk's foot does beside cpu and mem.
  {
    name: 'drawer',
    path: '/',
    open: '.phone-brand:visible',
    opens: 'dialog#phone-drawer[open] .m-row',
    phoneOnly: true,
  },
  // Settings' first page, with how this device draws the page: light, dark or the system's.
  { name: 'settings', path: '/?v=settings', waits: '.settings-home [data-key="tade"]' },
  // Somebody on Slack nobody here knows pressed Request access on their Link card: the
  // admin's question, a row of the Inbox among what asks them (`Surfaces.askForAccess`).
  { name: 'access-request', path: '/', waits: 'a.row:has-text("asks for access")' },
  // A gate's check of an agent's finished work (`gate-look.js`): under way, ended clear, and
  // ended red and opened onto its points; then the list with its column at its narrowest.
  { name: 'gate-going', path: gateAt(GATE_GOING), waits: '.look.is-going' },
  { name: 'gate-clear', path: gateAt(GATE_CLEAR), waits: '.look' },
  {
    name: 'gate-red',
    path: gateAt(GATE_RED),
    waits: '.look.is-found',
    open: '.look-press',
    opens: '.look-points li',
    top: '.look',
  },
  { name: 'gate-list-narrow', path: '/?v=agents&j=signal-bot', waits: '.ag .ag-gate', side: 208 },
] as const

const FIRST_START = 'harbor-web/empty-cart'

/** What the page asked of the window, as it asked it. */
const asked: { verb: string; task: string; [field: string]: unknown }[] = []
const did = (verb: string, call: { task?: string; was: string }): Promise<Outcome> => {
  asked.push({ verb, task: '', ...call })
  return Promise.resolve({ did: true, rev: call.was, said: `${verb}: done` })
}
const acting: WebActing = {
  unlocked: () => true,
  park: (call) => did('park', call),
  answer: (call) => did('answer', call),
  steer: (call) => did('steer', call),
  hurry: (call) => did('hurry', call),
  queue: (call) => did('queue', call),
  done: (call) => did('done', call),
  stop: (call) => did('stop', call),
  close: (call) => did('close', call),
  start: (call) => did('start', call),
  remove: (call) => did('remove', call),
  rename: (call) => did('rename', call),
  model: (call) => did('model', call),
  thinking: (call) => did('thinking', call),
  account: (call) => did('account', call),
  budget: (call) => did('budget', call),
  place: (call) => did('place', call),
  add: (call) => did('add', call),
  queues: (call) => did('queues', call),
  clock: (call) => did('clock', call),
  decide: (call) => did('decide', call),
  check: (call) => did('check', call),
  overrule: (call) => did('overrule', call),
  merge: (call) => did('merge', call),
  comment: (call) => did('comment', call),
  save: (call) => did('save', call),
  review: (call) => did('review', call),
  annotate: (call) => did('annotate', call),
  set: (call) => did('set', call),
  note: (call) => did('note', call),
  tool: (call) => did('tool', call),
  update: (call) => did('update', call),
  reload: (call) => did('reload', call),
  chat: (call) => did('chat', call),
  open: (call) => did('open', call),
  enable: (call) => did('enable', call),
  connect: (call) => did('connect', call),
  delete: (call) => did('delete', call),
  agent: (call) => did('agent', call),
  timer: (call) => did('timer', call),
  retell: (call) => did('retell', call),
  branch: (call) => did('branch', call),
  proposal: (call) => did('proposal', call),
  finished: (call) => did('finished', call),
  quit: (call) => did('quit', call),
  schedule: (call) => did('schedule', call),
  hush: (call) => did('hush', call),
  where: (call) => did('where', call),
  discard: (call) => did('discard', call),
  server: (call) => did('server', call),
  run: (call) => did('run', call),
  push: (call) => did('push', call),
  approve: (call) => did('approve', call),
  resolve: (call) => did('resolve', call),
  question: (call) => did('question', call),
  later: (call) => did('later', call),
  hand: (call) => did('hand', call),
  seen: (call) => did('seen', call),
  dismiss: (call) => did('dismiss', call),
  todo: (call) => did('todo', call),
  todoadd: (call) => did('todoadd', call),
  todochange: (call) => did('todochange', call),
  leftovers: (call) => did('leftovers', call),
}

/** A question put with `tade_ask`, for the person, unanswered. */
const question = (id: string, over: Partial<Asked>): Asked => ({
  id,
  question: '',
  options: [],
  recommended: null,
  by: 'orchestrator',
  to: 'person',
  about: null,
  task: null,
  why: null,
  at: NOW - 240_000,
  answered: null,
  ...over,
})

/**
 * What waits on the person as the window folds it (`waitingItems`, the Inbox's
 * groups): the world's own tasks, two questions put with `tade_ask` — one whose
 * options fit on its row and one whose do not.
 */
function inboxOf(tasks: readonly TaskIn[]) {
  const said = (one: TaskIn) => (one.reason?.kind === 'clause' ? one.reason.said : undefined)
  const waiting = waitingItems({
    tasks: tasks.map((one) => ({
      task: one.id,
      title: one.title,
      mark:
        one.state === 'failed'
          ? 'failed'
          : one.state === 'blocked' && one.approval == null && one.question !== true
            ? 'needs-you'
            : one.state === 'working' || one.doing != null || one.stalled === true
              ? 'working'
              : null,
      reason: said(one),
      approval:
        one.approval == null
          ? null
          : {
              id: one.approval.id,
              tool: one.approval.tool,
              command: one.approval.command,
              since: one.approval.sinceAt,
            },
      stalled: one.stalled === true,
      since: one.movedAt,
    })),
    asked: [
      question('q1', {
        question: 'Ship the release tonight, or wait for the Windows run?',
        options: ['Ship it tonight', 'Wait for Windows'],
        recommended: 1,
      }),
      // A team server's access request, as `Surfaces.askForAccess` puts it to an admin.
      question(ACCESS_ASKED, {
        question:
          'Bea in Fake workspace on Slack asks for access to this Tade Server. Approve makes them a member, their Slack account linked, once they make a passkey from the link they are sent; Decline tells them no.',
        options: ['Approve', 'Decline'],
        by: 'orchestrator',
        at: NOW - 90_000,
      }),
      question('q2', {
        question: 'Which label size should the printer use when nobody says?',
        options: [
          'A6 (105 by 148 mm), which most European carriers take',
          '4 by 6 inches, as the US carriers print them',
          'Letter, folded twice',
          'Ask each time',
        ],
        by: 'agent',
        task: 'parcel-api/refill-limiter',
        at: NOW - 120_000,
      }),
    ],
    now: NOW,
  })
  const answered = [
    {
      key: 'approval:parcel-api/webhook-retries:req_old',
      kind: 'approval' as const,
      task: 'parcel-api/webhook-retries',
      says: 'allow npm ci',
      answer: 'Allowed',
      by: 'person' as const,
      device: 'phone1',
      at: NOW - 600_000,
      mine: true,
      said: null,
    },
  ]
  return { waiting: waiting.map((one) => ({ ...one, doc: null })), answered }
}

/**
 * Two machines on the rail — this one and a Tade Server it is linked to — so
 * the rail's tiles are looked at and pressed, as the README's world has them.
 */
const PLACES: Place[] = [
  {
    id: HERE,
    name: 'laptop',
    kind: 'this',
    state: 'live',
    asOf: null,
    said: null,
    inbox: null,
    rev: null,
    verbs: [],
    projects: [],
  },
  {
    id: 'tade',
    name: 'tade',
    kind: 'server',
    state: 'live',
    asOf: NOW - 12_000,
    said: null,
    inbox: 0,
    rev: 14,
    verbs: ['park', 'stop'],
    projects: [],
  },
]

/** What the tiles of `PLACES` are, for whoever judges a picture of them (the done-gate's `screens.ts`). */
const MACHINES =
  'two machines: laptop, this one, with one orchestrator, so none is listed under it; and tade, a Tade Server, which is a second machine and not an orchestrator of the laptop'

/** The machine's own figures, and what the extensions keep in the foot. */
const GB = 1024 ** 3
const HOST: Host = {
  at: new Date(NOW).toISOString(),
  cores: 10,
  cpu: 23,
  load: 3.2,
  memory: { used: 22.6 * GB, total: 32 * GB },
  tade: { cpu: 91, memory: 0.8 * GB, processes: 8 },
  disk: { free: 412 * GB, total: 994 * GB, volumes: 1 },
  trail: { cpu: [], memory: [] },
}
const FOOT = footOut(
  [
    { extension: 'jev', text: 'jev 7 read · 2 flagged $0.31', tone: 'quiet' },
    { extension: 'resources', text: '18% · 1.4 GB · 412 GB free', tone: 'quiet' },
  ],
  [],
)

/** The Threads place, with a task's approval drawn once beside its conversation. */
const threadAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const placeOut = (name: string, over: Partial<PlaceOut> = {}): PlaceOut => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads: 0,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  rev: name,
  ...over,
})
const threadOut = (key: string, over: Partial<ThreadOut> = {}): ThreadOut => ({
  key,
  kind: key.slice(0, key.indexOf(':')) as ThreadOut['kind'],
  home: THREAD_CHANNEL,
  linkedInto: [],
  project: null,
  title: key,
  task: null,
  subjects: [],
  last: null,
  unread: 0,
  waiting: 0,
  state: 'open',
  pinned: false,
  followed: false,
  muted: false,
  rev: key.slice(0, 60),
  ...over,
})
const THREAD_ROWS: ThreadOut[] = [
  threadOut(THREAD_KEY, {
    project: 'parcel-api',
    task: THREAD_TASK,
    title: 'webhook-retries',
    waiting: 1,
    state: 'waiting',
    followed: true,
    last: { at: threadAgo(2), by: 'agent', says: 'Run npm install undici@8?' },
    opening: {
      at: threadAgo(30),
      by: 'you',
      says: 'Retry failed webhooks without losing their payload.',
    },
    replies: 3,
  }),
  threadOut('topic:release-2-4', {
    title: 'Release 2.4',
    pinned: true,
    followed: true,
    unread: 2,
    last: { at: threadAgo(9), by: 'orchestrator', says: 'Notes drafted; ledger-api lands first.' },
    opening: {
      at: threadAgo(80),
      by: 'you',
      says: 'Draft the 2.4 release notes, ledger-api first.',
    },
    replies: 4,
  }),
]
const THREAD_PLACES: PlacesOut = {
  default: 'channel:general',
  pinned: [{ kind: 'thread', key: 'topic:release-2-4', title: 'Release 2.4' }],
  channels: [
    placeOut('general', { unread: 1, threads: 4 }),
    placeOut('releases', { unread: 2, waiting: 1, threads: THREAD_ROWS.length }),
    placeOut('incidents', { unread: 1, threads: 1 }),
  ],
  archived: [],
  left: 0,
  why: null,
}
const THREAD_LINES: ThreadLineOut[] = [
  {
    seq: 1,
    at: threadAgo(30),
    by: 'you',
    kind: 'said',
    says: 'Retry failed webhooks without losing their payload.',
  },
  {
    seq: 2,
    at: threadAgo(29),
    by: 'orchestrator',
    kind: 'said',
    says: 'Started webhook-retries in parcel-api.',
  },
  {
    seq: 3,
    at: threadAgo(12),
    by: 'agent',
    kind: 'said',
    says: 'The retry now keeps the original payload and its signature.',
  },
  {
    seq: 4,
    at: threadAgo(2),
    by: 'agent',
    kind: 'card',
    says: 'Run npm install undici@8?',
    card: {
      waiting: `approval:${THREAD_TASK}:req_webhook-retries`,
      rev: 'req_webhook-retries',
    },
  },
]

async function readThreads(name: 'places' | 'threads' | 'thread', query: string): Promise<string> {
  const wanted = new URLSearchParams(query)
  if (name === 'places') return JSON.stringify(THREAD_PLACES)
  if (name === 'threads') {
    const channel = wanted.get('channel') ?? ''
    const out: ThreadsOut = {
      channel,
      threads: channel === THREAD_CHANNEL ? THREAD_ROWS : [],
      left: 0,
      automations: [],
      why: null,
    }
    return JSON.stringify(out)
  }
  const thread = THREAD_ROWS.find((one) => one.key === wanted.get('thread')) ?? null
  const out: ThreadViewOut = {
    thread,
    lines: thread?.key === THREAD_KEY ? THREAD_LINES : [],
    left: 0,
    agentWords: 'read',
    why: null,
  }
  return JSON.stringify(out)
}

/**
 * What the orchestrator left running so it could keep answering (`tade_background`):
 * two jobs still going, counted in the foot and over the conversation's box.
 */
const JOBS = [
  {
    id: 'j-4c1e9a',
    what: 'Watch tade CI on 46b3b4202',
    kind: 'command' as const,
    at: NOW - 6 * 60_000,
    limit: 1_800,
    last: 'checks: 3 of 5 done · types ✓ · tests running',
  },
  { id: 'j-7d20b3', what: 'Find what fills the disk', kind: 'helper' as const, at: NOW - 95_000 },
  {
    id: 'j-0a93f2',
    what: 'typecheck harbor-web',
    kind: 'command' as const,
    at: NOW - 14 * 60_000,
    last: 'Found 0 errors.',
    ended: { at: NOW - 11 * 60_000, how: 'finished' as const, said: 'exit 0' },
  },
  {
    id: 'j-5b71ce',
    what: 'pnpm test in parcel-api',
    kind: 'command' as const,
    at: NOW - 52 * 60_000,
    last: '✓ 380 passed · 12 left',
    ended: {
      at: NOW - 22 * 60_000,
      how: 'stopped' as const,
      said: 'stopped: past its time limit of 30m',
    },
  },
]
const BACKGROUND = backgroundOut(JOBS, [])
const BACKGROUND_ENDED = backgroundEndedOut(JOBS, [])

/** A third job's end, as Tade told the orchestrator, and what it said about it. */
function backgroundEnded(): ChatIn[] {
  const line = (n: number, kind: ChatIn['kind'], text: string): ChatIn => ({
    id: `${new Date(NOW - (3 - n) * 20_000).toISOString()}#0`,
    at: NOW - (3 - n) * 20_000,
    kind,
    from: '',
    text,
    tool: '',
    outcome: '',
    call: null,
    streaming: false,
  })
  return [
    line(
      0,
      'tade',
      'told the orchestrator: Your background job j-0a93f2 (typecheck harbor-web) ended after 3m: exit 0. It printed nothing.',
    ),
    line(
      1,
      'reply',
      'The typecheck I left running on harbor-web finished clean after 3 minutes. Two jobs are still going: the parcel-api tests and the disk helper.',
    ),
  ]
}

/** The world, with a command of many screens. */
function worldIn(reach: Reach) {
  const base = deskInput({
    reach,
    places: PLACES,
    host: HOST,
    foot: FOOT,
    background: BACKGROUND,
    backgroundEnded: BACKGROUND_ENDED,
  })
  const world =
    base.talk === null
      ? base
      : { ...base, talk: { ...base.talk, lines: [...base.talk.lines, ...backgroundEnded()] } }
  const held = world.tasks.find((one) => one.approval !== null)
  if (held?.approval == null) throw new Error('no agent waits in the world')
  const command = Array.from({ length: 160 }, (_, at) => `echo "line ${at + 1}" >> notes.txt`)
  const tasks = [
    ...world.tasks,
    ...gateTasks(world.tasks.find((one) => one.vitals !== undefined)?.vitals),
    {
      ...held,
      id: 'lumen-cli/very-long',
      project: 'lumen-cli',
      approval: { ...held.approval, id: 'req_very-long', command: command.join('\n') },
    },
  ]
  return { ...world, tasks, inbox: inboxOf(tasks) }
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    threads: { read: readThreads },
    gateLooks: {
      read: async (task, at) => gateLooksOut(GATE_LOOKS.get(task) ?? [], at, []),
      picture: async (_task, _at, file) => ({
        type: 'image/png',
        bytes: file.includes('phone') ? GATE_PHONE : GATE_DESK,
      }),
    },
    // What Settings' first page reads of the machine beside its list.
    accounts: { carry: async () => ACCOUNTS },
    awayThere: async () => AWAY(NOW),
    menus: {
      menu: async (task) => ({
        items:
          task === FIRST_START
            ? [
                {
                  id: 'queue-start',
                  label: 'Start now',
                  off: null,
                  note: null,
                  divider: false,
                  danger: false,
                  act: { kind: 'verb', verb: 'queue', with: { change: 'start' } },
                  startSizes: [
                    { id: 'small', label: 'Small', note: 'Flash', current: true, off: null },
                    { id: 'medium', label: 'Medium', note: 'Sol', current: false, off: null },
                  ],
                },
              ]
            : [],
      }),
    },
    readingFor: (reach: Reach) => {
      const made =
        held.get(reach.device) ?? projector(worldIn(reach), NOW, { agent: () => deskAgent() })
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

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-desk-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)

    // The first-visit budget can be checked without visiting every layout.
    if (process.argv.includes('--weight-only')) return await timed(made, origin, state)
    const only = process.argv.includes('--quick') ? [SIZES[0], SIZES[6]] : SIZES
    const loaded: { file: string; look: string; loads: string[]; shows: string }[] = []
    for (const size of only) {
      for (const dark of size.touch && size.name !== 'phone' && size.name !== 'duo-large'
        ? [true]
        : [false, true]) {
        const context = await contextOf(made, size, dark, state)
        const page = await context.newPage()
        const noise: string[] = []
        page.on('pageerror', (one) => noise.push(one.message ?? ''))
        page.on('console', (one) => {
          if (one.type?.() === 'error') noise.push(one.text?.() ?? '')
        })
        for (const look of LOOKS) {
          // These three also get the desk's edge pass; `measured` stays the dark phone's.
          const phoneGeometry = 'phone' in look && size.name === 'phone' && dark
          if ('phone' in look && !phoneGeometry && size.name !== 'desk') continue
          if ('phoneOnly' in look && size.name !== 'phone') continue
          const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
          try {
            // The sidebar's width as this device keeps it (`sizes.js`), read as the page opens.
            if ('side' in look)
              await page.evaluate(
                `localStorage.setItem('tade.next.sizes', '{"side":${look.side}}')`,
              )
            await toTalk(page, origin, look.path)
            await page.waitForSelector('waits' in look ? look.waits : '.row', {
              state: 'attached',
              timeout: 8_000,
            })
            await page.waitForTimeout(450)
            if ('end' in look) {
              await page.evaluate(
                `for (const one of document.querySelectorAll('.screen:not([hidden]), .screen:not([hidden]) .scroll')) one.scrollTop = 1e6`,
              )
              await page.waitForTimeout(100)
            }
            if ('open' in look) {
              await page.click(look.open)
              // What opens a sheet read on its first press is waited for, not slept on.
              if ('opens' in look) await page.waitForSelector(look.opens, { timeout: 8_000 })
              await page.waitForTimeout(200)
            }
            if ('key' in look) {
              await page.keyboard.press(look.key)
              await page.waitForTimeout(200)
            }
            if ('last' in look) {
              await page.evaluate(
                `{ const one = document.querySelector(${JSON.stringify(look.last)}); one.scrollTop = 1e6; one.scrollIntoView({ block: 'nearest' }) }`,
              )
              await page.waitForTimeout(100)
            }
            if ('top' in look) {
              await page.evaluate(
                `document.querySelector(${JSON.stringify(look.top)}).scrollIntoView({ block: 'start' })`,
              )
              // Its pictures load as they come into view.
              await until(
                page,
                `[...document.querySelectorAll(${JSON.stringify(`${look.top} img`)})].every((one) => one.complete)`,
              )
              await page.waitForTimeout(200)
            }
            if (shots !== null) {
              await mkdir(shots, { recursive: true })
              const file = `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`
              await page.screenshot({ path: join(shots, file) })
              loaded.push({ file, look: look.name, loads: await loadsOf(page), shows: MACHINES })
            }
            await uncut(page, where)
            await named(page, where)
            await spoken(page, where)
            if (size.name === 'phone' && look.name === 'machine') await agentRows(page, where)
            if (size.name === 'phone' && look.name === 'drawer') {
              const row = await page.evaluate(
                `document.querySelector('#phone-drawer .m-row[data-place="here"]')?.textContent ?? ''`,
              )
              note(
                'drawer says disk',
                where,
                /\d+(\.\d)? [GM]B free/.test(String(row)),
                String(row),
              )
            }
            if (look.name === 'gate-list-narrow') await gateWords(page, where)
            if (
              look.name === 'gate-going' ||
              look.name === 'gate-clear' ||
              look.name === 'gate-red'
            )
              await gateGeometry(page, size, where)
            if (look.name === 'very-long-end') await scrolledUp(page, size, where)
            if (look.name === 'approve' || look.name === 'question') await told(page, where)
            if (look.name === 'long-command') await wrapped(page, where)
            if (size.touch) await tabWhole(page, where)
            if (dark && (!('phone' in look) || phoneGeometry)) await measured(page, size, where)
            // axe holds every word to 4.5:1 in both themes (`uncut`); the edge of a
            // button or a box is not words, and is held to its own 3:1 here.
            await edged(page, where)
          } catch (problem) {
            note('drawn', where, false, said(problem))
          } finally {
            if ('side' in look) await page.evaluate(`localStorage.removeItem('tade.next.sizes')`)
          }
        }
        note(
          'quiet',
          `${size.name} ${dark ? 'dark' : 'light'}`,
          noise.length === 0,
          noise.slice(0, 3).join('; ') || 'nothing thrown or logged',
        )
        await context.close()
      }
    }
    // What each shot loaded, for whoever picks among them (the done-gate's `screens.ts`).
    if (shots !== null) {
      await writeFile(join(shots, 'loads.json'), `${JSON.stringify(loaded, null, 1)}\n`)
    }
    await judged(made, origin, state)
    await themed(made, origin, state)
    await tooltips(made, origin, state)
    await railed(made, origin, state)
    await pressed(made, origin, state)
    await timed(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

/**
 * The repository files a screen loaded: its page, and every stylesheet and
 * module under `/assets/`, as `packages/web/src/assets/<name>`.
 */
async function loadsOf(page: Page): Promise<string[]> {
  const urls = (await page.evaluate(
    `[...performance.getEntriesByType('resource').map((one) => one.name),
      ...[...document.styleSheets].map((one) => one.href ?? ''),
      ...[...document.scripts].map((one) => one.src)]`,
  )) as string[]
  const names = urls
    .map((url) => (url ? new URL(url).pathname : ''))
    .filter((path) => path.startsWith('/assets/'))
    .map((path) => `packages/web/src${path}`)
  return [...new Set(['packages/web/src/assets/next/index.html', ...names])].sort()
}

/**
 * Every button's and box's edge at 3:1 on the ground behind it, WCAG's for a
 * control's boundary (1.4.11), which axe does not ask. A control that is a
 * filled ground of its own (the amber press) is told apart by its fill, and
 * one with no edge drawn is not asked.
 */
async function edged(page: Page, where: string): Promise<void> {
  const faint = (await page.evaluate(EDGE_CONTRAST)) as string[]
  note('edges 3:1', where, faint.length === 0, faint.slice(0, 4).join('; ') || 'every edge 3:1')
}

/** Every machine's name in one piece, unless it is wider than the whole of its row. */
async function named(page: Page, where: string): Promise<void> {
  const broken =
    (await page.evaluate(`[...document.querySelectorAll('.picks-side .pick-name, .pick .pick-name')]
    .filter((one) => one.getClientRects().length > 0 && one.checkVisibility())
    .filter((one) => {
      const range = document.createRange()
      range.selectNodeContents(one)
      const lines = new Set([...range.getClientRects()].map((box) => Math.round(box.top)))
      const wide = document.createElement('canvas').getContext('2d')
      wide.font = getComputedStyle(one).font
      return lines.size > 1 && wide.measureText(one.textContent).width < one.parentElement.clientWidth - 20
    })
    .map((one) => one.textContent)`)) as string[]
  note('names', where, broken.length === 0, broken.join(', ') || 'no name broken over lines')
}

/** Every agent row at 390px: title and tokens on line one, doing, time and cost on line two. */
async function agentRows(page: Page, where: string): Promise<void> {
  const drawn = (await page.evaluate(`[...document.querySelectorAll('a.ag')]
    .filter((one) => one.getClientRects().length > 0 && one.checkVisibility())
    .map((one) => ({
      name: one.querySelector('.ag-1 b')?.textContent ?? '',
      lines: ['.ag-1', '.ag-s'].map((selector) => {
        const line = one.querySelector(selector)
        if (!line) return { top: -1, count: 0, height: 0, childHeight: 0 }
        const children = [...line.children].map((child) => {
          const range = document.createRange()
          range.selectNodeContents(child)
          const boxes = [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0)
          return {
            height: child.getBoundingClientRect().height,
            count: new Set(boxes.map((box) => Math.round(box.top))).size,
          }
        })
        return {
          top: Math.round(line.getBoundingClientRect().top),
          height: line.getBoundingClientRect().height,
          childHeight: Math.max(0, ...children.map((child) => child.height)),
          count: Math.max(0, ...children.map((child) => child.count)),
        }
      }),
    }))`)) as {
    name: string
    lines: { top: number; count: number; height: number; childHeight: number }[]
  }[]
  const broken = drawn.filter(
    (one) =>
      one.lines.length !== 2 ||
      one.lines.some((line) => line.count !== 1 || line.height > line.childHeight + 1) ||
      (one.lines[1]?.top ?? -1) <= (one.lines[0]?.top ?? 0),
  )
  note(
    'agent rows',
    where,
    drawn.length > 0 && broken.length === 0,
    broken.map((one) => `${one.name} ${JSON.stringify(one.lines)}`).join(', ') ||
      `${drawn.length} rows, two lines each at 390px`,
  )
}

/** A gate's figures clear of its head's painted actions, and every mark on its words' first line. */
async function gateGeometry(page: Page, size: Size, where: string): Promise<void> {
  const drawn = (await page.evaluate(`(() => {
    const shown = (one) => one != null && one.checkVisibility() && one.getClientRects().length > 0
    const boxOf = (one) => {
      const r = one.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const boxesOf = (one) => {
      const range = document.createRange()
      range.selectNodeContents(one)
      return [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) =>
        ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))
    }
    const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
    const actions = [...document.querySelectorAll(
      '.agent-bar .mh > .acts > .btn:not(.is-stop), .agent-bar .mh > .acts > .is-stop .btn-words'
    )].filter(shown).map((one) => ({ said: one.textContent.trim(), box: boxOf(one) }))
    const figures = [...document.querySelectorAll('.agent-bar .agent-vitals [data-vital]')]
      .filter((one) => !one.hidden && shown(one))
    const covered = []
    for (const part of figures) {
      const words = part.querySelector('.vital-said') ?? part
      for (const box of boxesOf(words)) for (const action of actions)
        if (overlaps(box, action.box)) covered.push(part.getAttribute('data-vital') + ' under ' + action.said)
    }
    const rows = [
      ...[...document.querySelectorAll('.look-press')].map((one) => ({
        mark: one.querySelector(':scope > .mk'), words: one.querySelector('.look-head') })),
      ...[...document.querySelectorAll('.look-points li')].map((one) => ({
        mark: one.firstElementChild, words: one.children[1]?.firstElementChild })),
    ].filter((one) => shown(one.mark) && shown(one.words))
    const misaligned = []
    for (const row of rows) {
      const boxes = boxesOf(row.words)
      if (boxes.length === 0) { misaligned.push({ said: row.words.textContent, apart: null }); continue }
      const top = Math.min(...boxes.map((one) => one.top))
      const first = boxes.filter((one) => Math.abs(one.top - top) < 1)
      const bottom = Math.max(...first.map((one) => one.bottom))
      const mark = boxOf(row.mark)
      const apart = Math.abs((mark.top + mark.bottom - top - bottom) / 2)
      if (apart > 2) misaligned.push({ said: row.words.textContent.trim().slice(0, 60), apart })
    }
    const presses = [...document.querySelectorAll(
      '.look-press, .look-see, .agent-bar .mh > .acts > .btn'
    )].filter(shown)
    const small = ${size.touch} ? presses.map((one) => ({ said: one.textContent.trim(), ...boxOf(one) }))
      .filter((one) => one.width < 44 || one.height < 44) : []
    return { figures: figures.length, covered: [...new Set(covered)], marks: rows.length,
      misaligned, presses: presses.length, small }
  })()`)) as {
    figures: number
    covered: string[]
    marks: number
    misaligned: { said: string; apart: number | null }[]
    presses: number
    small: { said: string; width: number; height: number }[]
  }
  if (size.touch)
    note(
      'gate figures',
      where,
      drawn.figures > 0 && drawn.covered.length === 0,
      drawn.covered.join(', ') || `${drawn.figures} figures clear of the head's actions`,
    )
  note(
    'gate marks',
    where,
    drawn.marks > 0 && drawn.misaligned.length === 0,
    drawn.misaligned.map((one) => JSON.stringify(one)).join(', ') ||
      `${drawn.marks} marks beside their first lines`,
  )
  if (size.touch)
    note(
      'gate targets',
      where,
      drawn.presses > 0 && drawn.small.length === 0,
      drawn.small.map((one) => JSON.stringify(one)).join(', ') ||
        `${drawn.presses} presses at least 44px`,
    )
}

/** A gate's step on each row it holds, whole inside the one line its row shows, however narrow. */
async function gateWords(page: Page, where: string): Promise<void> {
  const rows = (await page.evaluate(`[...document.querySelectorAll('.ag .ag-gate')]
    .filter((one) => one.getClientRects().length > 0 && one.checkVisibility())
    .map((one) => {
      const line = one.parentElement.getBoundingClientRect()
      const step = one.lastChild.getBoundingClientRect()
      const whole = step.left >= line.left - 1 && step.right <= line.right + 1 &&
        step.top >= line.top - 1 && step.bottom <= line.bottom + 1 &&
        step.right <= one.getBoundingClientRect().right + 1
      return { said: one.textContent, whole }
    })`)) as { said: string; whole: boolean }[]
  const cut = rows.filter((one) => !one.whole).map((one) => one.said)
  note(
    'gate words',
    where,
    rows.length > 0 && cut.length === 0,
    cut.join(', ') || 'every step whole',
  )
}

/** A command scrolled to its end: its last line is in its own box, above the phone's own bands. */
async function scrolledUp(page: Page, size: Size, where: string): Promise<void> {
  const at = (await page.evaluate(`(() => {
    const one = document.querySelector('.cmdline')
    const range = document.createRange()
    range.selectNodeContents(one)
    const last = [...range.getClientRects()].at(-1)
    const box = one.getBoundingClientRect()
    return { last: last.bottom, top: last.top, foot: box.bottom, head: box.top, room: innerHeight - ${size.insets[2]} }
  })()`)) as { last: number; top: number; foot: number; head: number; room: number }
  note(
    'scrolled',
    where,
    at.top >= at.head && at.last <= at.foot + 0.5 && at.last <= at.room,
    `the last line ends at ${Math.round(at.last)}, its box at ${Math.round(at.foot)}, the band begins at ${at.room}`,
  )
}

/**
 * An agent that asks has its conversation drawn above what it asks, as it opens:
 * a harness that tells it in words was asked only at the interval's first beat,
 * and a phone drew an empty band there until then (`agent-work.js`).
 */
async function told(page: Page, where: string): Promise<void> {
  const rows = Number(
    await page.evaluate(
      `[...document.querySelectorAll('.work .tlist > *')].filter((one) => one.textContent.trim() !== '').length`,
    ),
  )
  note('told', where, rows > 0, `${rows} rows of its conversation above what it asks`)
}

/**
 * A long command wraps where it can, never mid-word: each line ends at a space,
 * after a separator (\`/ . _ = , : -\`), or where its own line ends, and no line
 * is a flag's dash alone.
 */
async function wrapped(page: Page, where: string): Promise<void> {
  const bad = (await page.evaluate(`(() => {
    const one = document.querySelector('.decide .cmdline')
    if (one === null) return ['no command drawn']
    const chars = []
    const walker = document.createTreeWalker(one, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      for (let at = 0; at < text.nodeValue.length; at++) {
        const range = document.createRange()
        range.setStart(text, at)
        range.setEnd(text, at + 1)
        const box = [...range.getClientRects()].find((r) => r.width > 0)
        chars.push({ c: text.nodeValue[at], top: box === undefined ? null : Math.round(box.top) })
      }
    }
    const lines = []
    let line = ''
    let top = null
    for (const one of chars) {
      if (one.c === '\\n') { lines.push({ text: line, hard: true }); line = ''; top = null; continue }
      if (one.top === null) continue
      if (top !== null && one.top > top + 2) { lines.push({ text: line, hard: false }); line = '' }
      top = one.top
      line += one.c
    }
    lines.push({ text: line, hard: true })
    const out = []
    for (const [at, one] of lines.entries()) {
      if (/^\\s*-+\\s*$/.test(one.text)) out.push('a dash alone: ' + JSON.stringify(one.text))
      const next = lines[at + 1]
      if (one.hard || next === undefined) continue
      const end = one.text.at(-1) ?? ''
      if (!/[\\s/._=,:-]/.test(end) && !/^\\s/.test(next.text)) out.push('mid-word: ' + JSON.stringify(one.text.slice(-12) + ' / ' + next.text.slice(0, 12)))
    }
    return out
  })()`)) as string[]
  note(
    'wrapped',
    where,
    bad.length === 0,
    bad.slice(0, 3).join('; ') || 'every line ends at a break point',
  )
}

/** The project tab that is chosen is whole in its row, never cut by the row's edge. */
async function tabWhole(page: Page, where: string): Promise<void> {
  const cut = (await page.evaluate(`(() => {
    const tab = document.querySelector('.ptabs-row .ptab.on')
    if (tab === null || tab.getClientRects().length === 0) return null
    const row = tab.parentElement.getBoundingClientRect()
    const r = tab.getBoundingClientRect()
    return r.left < row.left - 0.5 || r.right > row.right + 0.5
      ? tab.textContent + ' at ' + Math.round(r.left) + '…' + Math.round(r.right) + ' in ' + Math.round(row.left) + '…' + Math.round(row.right)
      : ''
  })()`)) as string | null
  if (cut !== null) note('tab', where, cut === '', cut || 'the chosen project is whole in its row')
}

/** The insets check itself: what is drawn under a band is said, and what nobody sees is not. */
async function judged(made: Engine, origin: string, state: object): Promise<void> {
  const size = SIZES[0]
  const context = await contextOf(made, size, true, state)
  const page = await context.newPage()
  await page.goto(`${origin}/`)
  await page.waitForSelector('.row')
  const cases = [
    { words: 'seen at the foot', css: 'bottom:4px', told: true },
    { words: 'scrolled at the foot', css: 'bottom:4px;height:20px;overflow:auto', told: true },
    {
      words: 'scrolled above it',
      css: 'bottom:60px;height:20px;overflow:auto',
      told: false,
      long: true,
    },
    {
      words: 'for a reader',
      css: 'top:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap',
      told: false,
    },
    { words: 'small but seen', css: 'top:0;font-size:2px', told: true },
    { words: 'half clipped', css: 'top:0;clip-path:inset(0 20% 0 0)', told: true },
  ]
  for (const one of cases) {
    const words = one.long === true ? `${one.words} `.repeat(60) : one.words
    await page.evaluate(
      `{ const one = document.createElement('p'); one.id = 'put'; one.textContent = ${JSON.stringify(words)}; one.style.cssText = ${JSON.stringify(`position:fixed;left:20px;width:200px;z-index:99;margin:0;${one.css}`)}; document.body.append(one) }`,
    )
    const [top, right, bottom, left] = size.insets
    const { under } = (await page.evaluate(DUO_SHAPE({ top, right, bottom, left }, null))) as {
      under: string[]
    }
    const told = under.some((line) => line.includes(one.words.slice(0, 10)))
    note('judges', one.words, told === one.told, told ? 'said to be under a band' : 'not said')
    await page.evaluate(`document.getElementById('put').remove()`)
  }
  await context.close()
}

/**
 * The Inbox and a machine told apart, at a desk: the Inbox has no project
 * tabs, its pane fills the width beside its list, a machine's tile opens its
 * agents from the Inbox and has room around it to be pressed, and the strip
 * starts at the rail's edge and the foot runs the whole width, saying what Jev
 * and the machine say.
 */
/**
 * The theme a device chose in Settings is the one drawn, whatever its system
 * says, and it is kept: pressed on a system set to dark, Light draws the light
 * ground and still does after a reload; System gives it back to the system.
 */
async function themed(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[0], SIZES[6]]) {
    const context = await contextOf(made, size, true, state)
    const page = await context.newPage()
    const ground = async () =>
      (await page.evaluate(
        `getComputedStyle(document.body).backgroundColor + ' ' + (document.documentElement.getAttribute('data-theme') ?? 'system')`,
      )) as string
    try {
      await page.goto(`${origin}/?v=settings&at=appearance`)
      await page.waitForSelector('.set-choices', { state: 'attached', timeout: 8_000 })
      const before = await ground()
      await page.click('.set-choices [role="radio"]:nth-child(2)')
      const pressed = await ground()
      await page.goto(`${origin}/`)
      await page.waitForSelector('.row', { state: 'attached', timeout: 8_000 })
      const kept = await ground()
      await page.goto(`${origin}/?v=settings&at=appearance`)
      await page.waitForSelector('.set-choices', { state: 'attached', timeout: 8_000 })
      const checked = (await page.evaluate(
        `[...document.querySelectorAll('.set-choices [aria-checked="true"] b')].map((one) => one.textContent).join()`,
      )) as string
      await page.click('.set-choices [role="radio"]:nth-child(1)')
      const back = await ground()
      // The system is dark here: #16171a dark, #fafafb light (`desk.css`'s `--bg`).
      const DARK = 'rgb(22, 23, 26)'
      const LIGHT = 'rgb(250, 250, 251)'
      note(
        'theme',
        size.name,
        before === `${DARK} system` &&
          pressed === `${LIGHT} light` &&
          kept === `${LIGHT} light` &&
          checked === 'Light' &&
          back === `${DARK} system`,
        `on a dark system: ${before}; Light pressed ${pressed}; after a reload ${kept}, ${checked} checked; System ${back}`,
      )
    } catch (problem) {
      note('theme', size.name, false, said(problem))
    }
    await context.close()
  }
}

/** Every icon press's own words, over it rather than on it, at a desk in both themes. */
async function tooltips(made: Engine, origin: string, state: object): Promise<void> {
  for (const dark of [false, true]) {
    const context = await contextOf(made, SIZES[6], dark, state)
    const page = await context.newPage()
    const where = `icon tooltip @ desk ${dark ? 'dark' : 'light'}`
    try {
      await page.goto(`${origin}/`)
      await page.waitForSelector('.dock-press', { state: 'visible', timeout: 8_000 })
      const at = (await page.evaluate(`(() => {
        const box = document.querySelector('.dock-press').getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })()`)) as { x: number; y: number }
      // Paced by the tip itself, never a fixed sleep: it shows after a 400ms
      // timer, and a busy machine ran that past the 500ms this used to wait.
      // What did not show by the deadline is the note's to say, not a throw.
      const drawn = () =>
        until(page, `document.querySelector('.tade-tooltip') !== null`, 3_000).catch(() => {})
      const hover = async () => {
        await page.mouse.move(0, 0)
        await page.waitForTimeout(30)
        await page.mouse.move(at.x, at.y)
        await drawn()
      }
      await hover()
      const shown = (await page.evaluate(`(() => {
        const button = document.querySelector('.dock-press')
        const tip = document.querySelector('.tade-tooltip')
        if (tip === null) return null
        const from = button.getBoundingClientRect()
        const box = tip.getBoundingClientRect()
        const style = getComputedStyle(tip)
        return {
          label: tip.textContent,
          expected: button.getAttribute('aria-label'),
          role: tip.getAttribute('role'),
          described: (button.getAttribute('aria-describedby') ?? '').split(/\\s+/).includes(tip.id),
          covers: !(box.right <= from.left || box.left >= from.right || box.bottom <= from.top || box.top >= from.bottom),
          inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          background: style.backgroundColor,
          color: style.color,
        }
      })()`)) as {
        label: string
        expected: string
        role: string
        described: boolean
        covers: boolean
        inside: boolean
        background: string
        color: string
      } | null
      const label = 'Move the orchestrator panel: bottom, left or right'
      note(
        'tooltip label',
        where,
        shown?.label === label &&
          shown.expected === label &&
          shown.role === 'tooltip' &&
          shown.described,
        shown === null
          ? 'no tooltip drawn'
          : `${shown.label}; role ${shown.role}; described ${shown.described}`,
      )
      note(
        'tooltip place',
        where,
        shown !== null && !shown.covers && shown.inside,
        shown === null
          ? 'no tooltip drawn'
          : `covers its button ${shown.covers}; on screen ${shown.inside}`,
      )
      const ground = dark ? 'rgb(236, 236, 239)' : 'rgb(23, 24, 28)'
      const ink = dark ? 'rgb(22, 23, 26)' : 'rgb(250, 250, 251)'
      note(
        'tooltip theme',
        where,
        shown?.background === ground && shown.color === ink,
        shown === null ? 'no tooltip drawn' : `${shown.color} on ${shown.background}`,
      )
      if (shots !== null) {
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `icon-tooltip-desk-${dark ? 'dark' : 'light'}.png`),
        })
      }
      await uncut(page, where)

      await page.mouse.move(0, 0)
      await page.evaluate(`document.querySelector('.dock-press').focus()`)
      await drawn()
      const focused = (await page.evaluate(
        `document.querySelector('.tade-tooltip')?.textContent ?? ''`,
      )) as string
      note('tooltip focus', where, focused === label, focused || 'nothing drawn on keyboard focus')
      await page.keyboard.press('Escape')
      note(
        'tooltip escape',
        where,
        (await page.evaluate(`document.querySelector('.tade-tooltip') === null`)) === true,
        'Escape dismissed it',
      )

      await hover()
      await page.evaluate(`document.querySelector('.list').dispatchEvent(new Event('scroll'))`)
      note(
        'tooltip scroll',
        where,
        (await page.evaluate(`document.querySelector('.tade-tooltip') === null`)) === true,
        'a scroll dismissed it',
      )
      await hover()
      await page.mouse.down()
      note(
        'tooltip press',
        where,
        (await page.evaluate(`document.querySelector('.tade-tooltip') === null`)) === true,
        'a press dismissed it',
      )
      // Release away from the dock press: its click opens a lazily read menu,
      // which is another check, not the dismissal being measured here.
      await page.mouse.move(0, 0)
      await page.mouse.up()
      await page.keyboard.press('Escape')
    } catch (problem) {
      note('tooltip', where, false, said(problem))
    }
    await context.close()
  }
}

/**
 * The foot's usage card (`foot-card.js`): rested on, it opens over the foot,
 * inside the window; its ‹ › step the foot's account with it; Escape closes it.
 */
async function footCard(page: Page): Promise<void> {
  const read = async () =>
    (await page.evaluate(`(() => {
      const card = document.querySelector('.foot-card')
      const at = card?.getBoundingClientRect()
      return {
        open: card !== null && !card.hidden,
        top: at?.top ?? 0, bottom: at?.bottom ?? 0, left: at?.left ?? 0, right: at?.right ?? 0,
        foot: document.querySelector('.footbar').getBoundingClientRect().top,
        width: innerWidth,
        all: card?.textContent.includes('All usage and money') ?? false,
        foots: document.querySelector('.fb-plan .m-name')?.textContent ?? '',
        cards: card?.querySelector('.fc-name')?.textContent ?? '',
      }
    })()`)) as {
      open: boolean
      top: number
      bottom: number
      left: number
      right: number
      foot: number
      width: number
      all: boolean
      foots: string
      cards: string
    }
  try {
    const at = (await page.evaluate(
      `(() => { const r = document.querySelector('.fb-acct').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`,
    )) as [number, number]
    await page.mouse.move(at[0], at[1])
    await page.waitForSelector('.foot-card:not([hidden])', { timeout: 3_000 })
    const box = await read()
    note(
      'usage card',
      'desk',
      box.left >= 0 && box.right <= box.width && box.top >= 0 && box.bottom <= box.foot && box.all,
      `${Math.round(box.left)}–${Math.round(box.right)} of ${box.width}, ${Math.round(box.top)}–${Math.round(box.bottom)} over the foot at ${Math.round(box.foot)}`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'usage-card-desk.png') })
    await page.click('.foot-card .fb-step[aria-label="Next account"]')
    const stepped = await read()
    note(
      'usage card steps',
      'desk',
      stepped.foots !== box.foots && stepped.cards === stepped.foots,
      `${box.foots} → ${stepped.foots}, the card says ${stepped.cards}`,
    )
    await page.keyboard.press('Escape')
    const shut = !(await read()).open
    note('usage card closes', 'desk', shut, shut ? 'Escape closed it' : 'still open after Escape')
    await page.mouse.move(0, 0)
  } catch (problem) {
    note('usage card', 'desk', false, said(problem))
  }
}

/** The visible air on either side of the rail's rule. A selection ring is a
 * shadow, so the tile's own rectangle does not include its outside edge. */
async function ruleRoom(page: Page, where: string): Promise<void> {
  const room = (await page.evaluate(`(() => {
    const rule = document.querySelector('.rail-rule').getBoundingClientRect()
    const threads = document.querySelector('.rail-threads .rail-tip').getBoundingClientRect()
    const box = document.querySelector('.rail-tiles .machine').getBoundingClientRect()
    return { above: rule.top - threads.bottom, below: box.top - rule.bottom }
  })()`)) as { above: number; below: number }
  note(
    'rule room',
    where,
    Math.abs(room.above - room.below) < 0.1,
    `${room.above.toFixed(1)} px from Threads to the rule, ${room.below.toFixed(1)} px from the rule to the machine’s box`,
  )
}

async function railed(made: Engine, origin: string, state: object): Promise<void> {
  const context = await contextOf(made, SIZES[6], true, state)
  const page = await context.newPage()
  await page.goto(`${origin}/`)
  await page.waitForSelector('.rail-tile[data-place="here"]')
  await page.waitForTimeout(300)
  const inbox = (await page.evaluate(`(() => {
    const box = (q) => document.querySelector(q)?.getBoundingClientRect() ?? null
    const tabs = document.querySelector('.top-tabs')
    const nav = document.querySelector('body > .tabs')
    const navBox = nav?.getBoundingClientRect() ?? null
    const status = document.querySelector('.footbar')
    const tiles = [...document.querySelectorAll('.rail-tiles .machine')].map((one) => one.getBoundingClientRect())
    const card = document.querySelector('.card-pane:not([hidden]) .icard')?.getBoundingClientRect() ?? null
    const pane = box('.card-pane:not([hidden])')
    return {
      tabs: tabs !== null && tabs.checkVisibility(),
      gap: tiles.length < 2 ? null : tiles[1].top - tiles[0].bottom,
      card: card === null || pane === null ? null : card.width / pane.width,
      strip: box('.tade')?.left ?? null,
      railRight: box('.rail')?.right ?? null,
      foot: box('.footbar')?.left ?? null,
      jev: document.querySelector('.fb-x')?.textContent ?? '',
      machine: document.querySelector('.fb-machine')?.textContent ?? '',
      width: innerWidth,
      // A desk has no screens down the right: they stand there only for a Duo's strip and a thumb.
      rail: nav === null || navBox === null || !nav.checkVisibility() ? null : {
        left: navBox.left, right: navBox.right, direction: getComputedStyle(nav).flexDirection,
        words: [...nav.querySelectorAll('a.tab')].map((one) => one.children[1]?.textContent ?? ''),
      },
      inboxTile: document.querySelector('.rail .rail-inbox')?.checkVisibility() ?? false,
      pageRight: box('.top')?.right ?? null,
      // The usage's own presses (‹ › and the account, which opens its card) are not pages,
      // and nor is a background job's Stop, an act on the job.
      footButtons: status?.querySelectorAll('a.fb-b, button:not(.fb-plan *, .fb-bg *)').length ?? 0,
      footWords: [...(status?.childNodes ?? [])].filter((one) => !one.matches?.('.fb-plan')).map((one) => one.textContent).join(''),
    }
  })()`)) as {
    tabs: boolean
    gap: number | null
    card: number | null
    strip: number | null
    railRight: number | null
    foot: number | null
    jev: string
    machine: string
    width: number
    rail: { left: number; right: number; direction: string; words: string[] } | null
    inboxTile: boolean
    pageRight: number | null
    footButtons: number
    footWords: string
  }
  note('inbox tabs', 'desk', !inbox.tabs, inbox.tabs ? 'project tabs drawn' : 'none drawn')
  note('tile room', 'desk', (inbox.gap ?? 0) >= 8, `${inbox.gap} px between two machines’ boxes`)
  note('inbox wide', 'desk', (inbox.card ?? 0) > 0.85, `the card is ${inbox.card} of its pane`)
  // On a desk the screens are where they were before the one navigation model:
  // the Inbox's tile on the machine rail, and nothing down the right.
  note(
    'screen rail',
    'desk',
    inbox.rail === null && inbox.inboxTile && (inbox.pageRight ?? 0) >= inbox.width - 1,
    `${JSON.stringify(inbox.rail)}, Inbox tile ${inbox.inboxTile}, the top reaches ${inbox.pageRight} of ${inbox.width}`,
  )
  note(
    'foot figures',
    'desk',
    inbox.footButtons === 0 && !/\b(Extensions|Settings|Usage)\b/.test(inbox.footWords),
    `${inbox.footButtons} page buttons | ${inbox.footWords}`,
  )
  note(
    'strip wide',
    'desk',
    // The rail runs the window's height: the strip starts at its edge, the foot under both.
    inbox.strip === inbox.railRight && inbox.foot === 0,
    `the strip starts at ${inbox.strip}, the rail ends at ${inbox.railRight}, the foot at ${inbox.foot}`,
  )
  note(
    'foot says',
    'desk',
    inbox.jev.startsWith('jev') && inbox.machine.startsWith('cpu'),
    `${inbox.jev} | ${inbox.machine}`,
  )
  await footCard(page)
  await page.click('.rail-tile[data-place="here"]')
  await page.waitForTimeout(300)
  const there = (await page.evaluate(
    `({ url: location.search, side: document.querySelector('.side')?.checkVisibility() ?? false, tabs: document.querySelector('.top-tabs')?.checkVisibility() ?? false })`,
  )) as { url: string; side: boolean; tabs: boolean }
  note(
    'machine chosen',
    'desk',
    there.url.includes('v=agents') && there.side && there.tabs,
    `${there.url}: agents ${there.side}, tabs ${there.tabs}`,
  )
  await ruleRoom(page, 'desk selected')
  // A machine with no agent open is the window's empty pane: the mark, and what starts work there.
  const empty = (await page.evaluate(`(() => {
    const pane = document.querySelector('.empty-pane')
    const acts = [...(pane?.querySelectorAll('.empty-acts a') ?? [])].filter((one) => one.checkVisibility())
    return {
      shown: pane?.checkVisibility() ?? false,
      mark: (pane?.querySelector('.quiet-mark')?.checkVisibility() ?? false) && (pane?.querySelectorAll('.quiet-mark > span.on').length ?? 0) > 0,
      acts: acts.map((one) => one.textContent),
      standing: document.body.textContent.includes('Where things stand'),
    }
  })()`)) as { shown: boolean; mark: boolean; acts: string[]; standing: boolean }
  note(
    'machine empty',
    'desk',
    empty.shown &&
      empty.mark &&
      !empty.standing &&
      empty.acts.join('|') === '+ New agent|Open project',
    `pane ${empty.shown}, mark ${empty.mark}, acts ${empty.acts.join('|')}, standing ${empty.standing}`,
  )
  // Held still where less motion was asked for, as every context here asks;
  // asked for motion, it turns once the quiet pace's rest (5.2 s) is over.
  const poses = `[...document.querySelectorAll('.quiet-mark > span')].map((one) => one.className).join()`
  const rest = await page.evaluate(poses)
  await page.waitForTimeout(6500)
  note('empty mark still', 'desk', (await page.evaluate(poses)) === rest, 'less motion asked for')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(page.url())
  await page.waitForSelector('.quiet-mark > span.on')
  let turned = false
  for (let tries = 0; tries < 80 && !turned; tries++) {
    await page.waitForTimeout(100)
    turned = (await page.evaluate(poses)) !== rest
  }
  note(
    'empty mark turns',
    'desk',
    turned,
    turned ? 'a pose after the rest' : 'only the first pose in 8 s',
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.click('.empty-pane .empty-acts a:has-text("New agent")')
  await page.waitForTimeout(300)
  note('empty new agent', 'desk', page.url().includes('v=start'), page.url())
  await page.goBack()
  await page.waitForTimeout(300)
  await page.click('.empty-pane .empty-acts a:has-text("Open project")')
  await page.waitForTimeout(300)
  note('empty open project', 'desk', page.url().includes('v=folders'), page.url())
  await page.goBack()
  await page.waitForTimeout(300)
  // On a desk the Inbox is the machine rail's own tile, over the machines.
  await page.click('.rail .rail-inbox')
  await page.waitForTimeout(300)
  note('inbox again', 'desk', !page.url().includes('v='), page.url())
  // The Inbox holds what needs you and nothing that merely runs, as the window's DECISIONS.
  const groups = (await page.evaluate(
    `[...document.querySelectorAll('.list .sec')].map((one) => one.getAttribute('data-key'))`,
  )) as string[]
  note('inbox only', 'desk', !groups.includes('running'), groups.join(', '))
  await context.close()
}

/** The presses, on a desktop by key and on a phone by thumb. */
async function pressed(made: Engine, origin: string, state: object): Promise<void> {
  const desk = await contextOf(made, SIZES[6], false, state)
  const page = await desk.newPage()
  await page.goto(`${origin}/?t=parcel-api/webhook-retries`)
  await page.waitForSelector('.decide:not([hidden]) .cmdline:not(:empty)')
  const command = await page.evaluate(`document.querySelector('.cmdline').textContent`)
  note(
    'command',
    'desk',
    command === 'npm install undici@8',
    `the command is drawn whole: ${String(command)}`,
  )
  await page.keyboard.press('y')
  await page.waitForTimeout(400)
  const allowed = asked.at(-1)
  note(
    'allow by key',
    'desk',
    allowed?.verb === 'answer' && allowed.allow === true,
    JSON.stringify(allowed),
  )
  await page.keyboard.press('n')
  await page.waitForTimeout(400)
  note('deny by key', 'desk', asked.at(-1)?.allow === false, JSON.stringify(asked.at(-1)))
  await page.keyboard.press('r')
  await page.keyboard.type('use fetch instead')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  note('message', 'desk', asked.at(-1)?.said === 'use fetch instead', JSON.stringify(asked.at(-1)))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('camera')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  note('find', 'desk', page.url().includes('t=fieldnotes-ios/camera-crash'), page.url())
  await page.keyboard.press('f')
  await page.waitForSelector('dialog.filter[open]')
  await page.click('dialog.filter .pick:nth-of-type(2)')
  await page.waitForTimeout(200)
  note('filter', 'desk', page.url().includes('p='), page.url())
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  const only = (await page.evaluate(
    `[...document.querySelectorAll('.row .pj')].map((x) => x.textContent)`,
  )) as string[]
  note(
    'filtered',
    'desk',
    new Set(only.map((one) => one.split(' on ')[0])).size <= 1,
    only.join(', '),
  )
  await queuePressed(page, origin)
  await desk.close()

  const phone = await contextOf(made, SIZES[0], true, state)
  const hand = await phone.newPage()
  await hand.goto(`${origin}/?v=project&j=harbor-web`)
  const second = '.pl-row[data-key="harbor-web/empty-cart"]'
  await hand.waitForSelector(second)
  await hand.click(`${second} .pl-p`)
  await hand.click(`${second} .btn:has-text("Move up")`)
  await hand.waitForTimeout(400)
  note('move by thumb', 'phone', asked.at(-1)?.verb === 'place', JSON.stringify(asked.at(-1)))
  // The Queue screen that was is a project's overview now, and its old address leads there.
  await hand.goto(`${origin}/?v=queue&p=harbor-web`)
  await hand.waitForTimeout(300)
  note('old queue address', 'phone', hand.url().includes('v=project&j=harbor-web'), hand.url())
  // By project, every group is named — what is of no project is Tade's, as the window says it.
  await hand.goto(`${origin}/?by=project`)
  await hand.waitForSelector('.sec .grp-word')
  const heads = (await hand.evaluate(
    `[...document.querySelectorAll('.sec .grp-fold')].map((x) => [x.querySelector('.grp-word')?.textContent ?? '', x.querySelector('.grp-n')?.textContent ?? ''])`,
  )) as [string, string][]
  const bare = heads.filter(([word]) => word.trim() === '')
  note(
    'groups named',
    'phone',
    heads.length > 0 && bare.length === 0 && heads[0]?.[0] === 'Tade',
    heads.map(([word, n]) => `${word || '(none)'} ${n}`).join(', '),
  )
  // No project tab's dot or name is cut by the row's edge. The row scrolls sideways, so a tab's
  // padding may sit under it (the chosen tab made whole moves its neighbour a few px), never its words.
  const cutTabs = (await hand.evaluate(`(() => {
    const out = []
    for (const tab of document.querySelectorAll('.ptabs-row .ptab')) {
      if (tab.getClientRects().length === 0) continue
      const row = tab.parentElement.getBoundingClientRect()
      for (const part of tab.querySelectorAll('.pdot, .ptab-name')) {
        const r = part.getBoundingClientRect()
        const inside = r.left >= row.left - 0.5 && r.right <= row.right + 0.5
        const outside = r.right <= row.left + 0.5 || r.left >= row.right - 0.5
        if (!inside && !outside) out.push(tab.textContent.trim() + ' at ' + Math.round(r.left) + '…' + Math.round(r.right) + ' in ' + Math.round(row.left) + '…' + Math.round(row.right))
      }
    }
    return out
  })()`)) as string[]
  note(
    'tabs whole',
    'phone',
    cutTabs.length === 0,
    cutTabs.join('; ') || 'no tab’s words cut by the row',
  )
  await hand.goto(`${origin}/`)
  await hand.waitForSelector('a.row')
  // What waits on you opens its card (`inbox-card.js`): where it came from, its answers numbered.
  await hand.click('a.row')
  await hand.waitForTimeout(300)
  const front = (await hand.evaluate(
    `[document.querySelector('.icard-from')?.textContent ?? '', document.querySelectorAll('.icard-answer').length]`,
  )) as [string, number]
  note(
    'open',
    'phone',
    hand.url().includes('i=') && front[0].includes('›'),
    `${hand.url()} ${front[0]}`,
  )
  // An answer puts the next one in front, and says over it what was done.
  await hand.goto(`${origin}/?i=parcel-api/webhook-retries`)
  await hand.waitForSelector('.icard-answer')
  const answers = (await hand.evaluate(
    `document.querySelectorAll('.icard-answer').length`,
  )) as number
  if (answers > 0) {
    const was = hand.url()
    await hand.click('.icard-answer')
    await hand.waitForTimeout(500)
    const after = (await hand.evaluate(
      `document.querySelector('.card-did')?.textContent ?? ''`,
    )) as string
    note('next', 'phone', hand.url() !== was && after !== '', `${hand.url()} ${after}`)
  } else note('next', 'phone', false, 'an approval’s card has no answers to press')
  // Back from an agent opened off the list is the list again.
  await hand.goto(`${origin}/`)
  await hand.waitForSelector('a.row')
  await hand.goto(`${origin}/?t=parcel-api/webhook-retries`)
  await hand.goBack()
  await hand.waitForTimeout(300)
  const list = await hand.evaluate(`getComputedStyle(document.querySelector('.list')).display`)
  note(
    'back',
    'phone',
    !hand.url().includes('t=') && list !== 'none',
    `${hand.url()} list ${String(list)}`,
  )
  await phone.close()
}

/** A project's queue's own presses, by key and by pointer. */
async function queuePressed(page: Page, origin: string): Promise<void> {
  const last = () => asked.at(-1)
  const said = async (check: string, ok: () => boolean) => {
    await page.waitForTimeout(400)
    note(check, 'desk', ok(), JSON.stringify(last()))
  }
  await page.goto(`${origin}/?v=project&j=harbor-web`)
  const second = '.pl-row[data-key="harbor-web/empty-cart"] .pl-p'
  await page.waitForSelector(second)
  await page.evaluate(`document.querySelector(${JSON.stringify(second)}).focus()`)
  await page.keyboard.press('Shift+K')
  await said(
    'move up by key',
    () => last()?.verb === 'place' && last()?.before === 'harbor-web/card-errors',
  )
  const focused = await page.evaluate(
    `document.activeElement.closest('.pl-row')?.getAttribute('data-key')`,
  )
  note('focus stays on its row', 'desk', focused === 'harbor-web/empty-cart', String(focused))
  await page.keyboard.press('h')
  await said('hold by key', () => last()?.verb === 'queue' && last()?.change === 'pause')
  await startByKey(page)
  // An approval opened before is not on this screen, so its keys are off.
  await page.keyboard.press('Control+k')
  await page.keyboard.type('webhook')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.decide:not([hidden]) .cmdline:not(:empty)')
  await page.evaluate(`document.activeElement.blur()`)
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await page.waitForSelector('.screen-pane:not([hidden]) .projects-screen:not([hidden])')
  const before = asked.length
  await page.keyboard.press('y')
  await page.keyboard.press('n')
  await page.waitForTimeout(400)
  note(
    'no key allows what is not drawn',
    'desk',
    asked.length === before,
    `${asked.length - before} sent`,
  )
  const lines = await page.evaluate(
    `Math.max(...[...document.querySelectorAll('.row.is-command .s')].map((one) => one.clientHeight / parseFloat(getComputedStyle(one).lineHeight)))`,
  )
  note('a command in the list', 'desk', Number(lines) < 2.5, `${lines} lines at most`)
  await page.goto(`${origin}/?v=project&j=harbor-web`)
  const more = async (words: string) => {
    await page.click('.project-screen .acts .btn:has(use[href$="#i-more"])')
    await page.click(`.project-screen dialog.wmenu[open] .wmenu-item > :has-text("${words}")`)
  }
  await page.waitForSelector(second)
  await more('Pause queue')
  await said('pause a queue', () => last()?.verb === 'queues' && last()?.change === 'pause')
  await page.keyboard.press('Escape')
  await page.goto(`${origin}/?v=project&j=tally-billing`)
  await page.waitForSelector('.band:not([hidden])')
  await page.click('.band .btn')
  await said('resume a queue', () => last()?.verb === 'queues' && last()?.change === 'resume')
  await more('Add to queue')
  await page.fill('.project-screen .addw textarea', 'Write the changelog for the last release')
  await page.keyboard.press('Enter')
  await said(
    'add work',
    () => last()?.verb === 'add' && last()?.project === 'tally-billing' && last()?.words !== '',
  )
  await page.goto(`${origin}/?v=project&j=parcel-api`)
  await page.click('.pf:has-text("Automations") summary')
  await page.click('.pf:has-text("Automations") .ck .btn')
  await said('pause a schedule', () => last()?.verb === 'clock' && last()?.change === 'pause')
  await more('Only this project')
  await page.waitForTimeout(300)
  note(
    'only this project',
    'desk',
    page.url().includes('p=parcel-api') && page.url().includes('j=parcel-api'),
    page.url(),
  )
  await page.keyboard.press('Control+k')
  await page.keyboard.type('pause harbor')
  await page.keyboard.press('Enter')
  await said('pause from Find', () => last()?.verb === 'queues' && last()?.project === 'harbor-web')
}

/** Starting for the first time asks for a size; the preceding Hold is not a Start. */
async function startByKey(page: Page): Promise<void> {
  const before = asked.length
  const sheet = 'dialog.wmenu[open]'
  const receipt = '.queue-part .came:not(.is-bad):has-text("empty-cart queue: done")'
  const timeout = 4_000
  try {
    await page.keyboard.press('s')
    await page.waitForSelector(`${sheet} button[aria-current="true"]:focus`, { timeout })
    note('start waits for size', 'desk', asked.length === before, `${asked.length - before} sent`)
    await page.keyboard.press('Tab')
    await page.waitForSelector(`${sheet} button:focus:has-text("Medium · Sol")`, { timeout })
    await page.keyboard.press('Enter')
    await page.waitForSelector(sheet, { state: 'hidden', timeout })
    await page.waitForSelector(receipt, { timeout })
    const fresh = asked.slice(before)
    const [sent] = fresh
    note(
      'start by key',
      'desk',
      fresh.length === 1 &&
        sent?.verb === 'queue' &&
        sent.task === FIRST_START &&
        sent.change === 'start' &&
        sent.size === 'medium',
      JSON.stringify(fresh),
    )
  } catch (problem) {
    note('start by key', 'desk', false, said(problem))
    await page.keyboard.press('Escape')
  }
}

/** What a paint and a key cost here, in a browser four times slower than this one. */
async function timed(made: Engine, origin: string, state: object): Promise<void> {
  const context = await contextOf(made, SIZES[0], true, state)
  // The stylesheets as the server sends them, compressed: `contextOf` rewrites each one
  // for the foldable's insets and hands it over whole, which weighed about 84 KB of CSS
  // at its full size rather than the 19 KB a phone is sent.
  await context.unroute(STYLESHEETS)
  const page = await context.newPage()
  const from = Date.now()
  await page.goto(`${origin}/`)
  await page.waitForSelector('a.row')
  note(
    'opens',
    'phone',
    Date.now() - from < 3_000,
    `${Date.now() - from} ms from asked to the first row`,
  )
  const bytes = await page.evaluate(
    `performance.getEntriesByType('resource').reduce((sum, one) => sum + (one.encodedBodySize || 0), 0)`,
  )
  note(
    'weight',
    'phone',
    // Everything the page fetched as it opened, type included. Far over what it weighs, as
    // `installable.test.ts`'s limits are: for something large that got in by accident.
    Number(bytes) < 2 * 1024 * 1024,
    `${Math.round(Number(bytes) / 1024)} KB of files`,
  )
  await context.close()
}

await run().catch((problem) => note('desk', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
