import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Outcome, WebActing } from '../src/acting.ts'
import type { ChannelOut, MentionsOut, RootOut } from '../src/channel-out.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import type {
  PlaceOut,
  PlacesOut,
  ThreadLineOut,
  ThreadOut,
  ThreadSearchOut,
  ThreadsOut,
  ThreadViewOut,
} from '../src/threads-out.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { until } from './browser-until.ts'
import {
  contextOf,
  DUO_OPEN,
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
  TABLETS,
  uncut,
} from './desk-harness.ts'

// The Threads place (`threads-screen.js`) in a real browser, at every shape it is for: a phone each
// way up, the Duo closed (its small screen), the Duo open (its two screens with the hinge between:
// the channel on one and the thread on the other, never a column across the hinge), a tablet, and a
// desk, light and dark. It looks (nothing off an edge, under a band or too small to press, one
// control height, the newest message on the screen), and presses: a message typed in a channel is on
// the screen before it is answered and opens its thread beside it, `@` lists who can be asked and
// says who the words go to, words that name nobody go to Tade, ⤢ and ✕ and the way back, ⌘. and
// ⌘J, a channel read as a list, search, and ⌘K. Then the same place where there are several
// orchestrators, each channel somebody's (`--owned` for that alone). And the folds of long messages
// (`--folds` for those alone). And a message that tags nobody, from sent to answered (`--plain`).
//
// Run by hand, as `browser-desk.ts` is: `node scripts/browser-desk-threads.ts --shots DIR`.

/** Who a message that mentions nobody asks: its channel's orchestrator. */
const PLAIN = { who: 'orchestrator', name: 'Tade' } as const
const SHAPES: readonly Size[] = [
  SIZES[0], // phone
  SIZES[8], // phone on its side
  SIZES[1], // the Duo closed
  DUO_OPEN,
  SIZES[4], // the Duo's inner screen upright, one screen: a small tablet
  SIZES[6], // desk
]

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
// Nothing told: a thread runs on the `medium` size, the model and account Tade's own work runs
// as — `work` here — and its head and its channel's say both, as the TUI's do.
const model = (
  label: string,
  from: 'thread' | 'channel' | 'default' = 'default',
  account: string | null = 'work',
) => ({
  asked: from === 'default' ? null : label.toLowerCase(),
  model: 'claude-opus-5-5',
  label,
  account,
  thinking: null,
  from,
  pending: false,
})
const place = (name: string, over: Partial<PlaceOut> = {}): PlaceOut => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads: 0,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  model: model('Opus 5.5'),
  notify: 'all',
  answers: { ...PLAIN, from: 'default' },
  unreadFollowed: 0,
  newest: null,
  rev: name,
  ...over,
})
const thread = (key: string, title: string, minutes: number, over: Partial<ThreadOut> = {}) =>
  ({
    key,
    kind: key.slice(0, key.indexOf(':')) as ThreadOut['kind'],
    home: 'channel:general',
    linkedInto: [],
    project: null,
    title,
    task: null,
    subjects: [],
    last: { at: ago(minutes), by: 'agent', who: 'Agent', says: `Words in ${title}.` },
    unread: 0,
    waiting: 0,
    state: 'open',
    pinned: false,
    followed: true,
    muted: false,
    agent: {
      id: `here/${key.slice(6)}`,
      state: 'stopped',
      harness: 'durable',
      cwd: '~',
      since: null,
    },
    model: model('Opus 5.5'),
    messages: 6,
    automations: 0,
    titled: 'tade',
    notify: 'all',
    with: PLAIN,
    sort: { active: ago(minutes), created: ago(minutes + 90), title: title.toLowerCase() },
    rev: key.slice(0, 60),
    ...over,
  }) as ThreadOut

const FAN = thread('topic:fan', 'Fan noise on the laptop', 2, {
  unread: 2,
  last: {
    at: ago(2),
    by: 'agent',
    who: 'Agent',
    says: 'Done: excluded ~/Library/Developer, mds_stores is at 2% and the fan is quiet.',
  },
  agent: { id: 'here/fan', state: 'running', harness: 'durable', cwd: '~', since: ago(20) },
  messages: 14,
  automations: 1,
})
const GENERAL: ThreadOut[] = [
  FAN,
  thread('topic:disk', 'Disk space in Downloads', 14, {
    waiting: 1,
    state: 'waiting',
    unread: 1,
    last: { at: ago(14), by: 'agent', who: 'Agent', says: '41 GB in 212 files older than a year.' },
  }),
  // Amir's own (30 Dec, the Duo closed): a long name, its agent at work on a command.
  thread('topic:opus', 'Is there a newer Claude Code with Opus 5.6? Background check', 5, {
    state: 'working',
    doing: 'Running a command',
    agent: { id: 'here/opus', state: 'running', harness: 'durable', cwd: '~', since: ago(6) },
    last: { at: ago(5), by: 'you', who: 'You', says: 'is there a newer Claude Code with 5.6?' },
    messages: 2,
  }),
  thread('topic:regal', 'Regal plan scrutiny', 190, {
    last: { at: ago(190), by: 'you', who: 'You', says: 'ok, write it up as a one-pager' },
    messages: 22,
  }),
  thread('topic:check', 'Disk check', 60 * 7, {
    model: model('Mistral flash', 'channel'),
    automations: 1,
    messages: 31,
  }),
  thread('topic:ideas', 'Side-business ideas', 60 * 50, { messages: 9 }),
  thread('topic:junior', 'Junior harness choice', 60 * 75, {
    last: {
      at: ago(60 * 75),
      by: 'orchestrator',
      who: 'Tade',
      says: 'Pi Durable, with Claude Code.',
    },
    messages: 12,
  }),
]
// The design's own thread: Tade answers, starts an agent on it, and the agent's question is asked in it.
const LOGIN = thread('topic:login', 'Safari login fails', 3, {
  unread: 1,
  state: 'open',
  agent: undefined as never,
  with: PLAIN,
  messages: 5,
  last: { at: ago(3), by: 'orchestrator', who: 'Tade', says: 'I would keep the old cookie.' },
})
GENERAL.unshift(LOGIN)
const ARCHIVED: ThreadOut[] = [
  thread('topic:old', 'Old flight search', 60 * 24 * 20, {
    state: 'archived',
    autoArchived: true,
    messages: 4,
  }),
]
const PLACES: PlacesOut = {
  default: 'channel:general',
  pinned: [{ kind: 'thread', key: 'topic:regal', title: 'Regal plan scrutiny' }],
  channels: [
    place('general', {
      unread: 2,
      unreadFollowed: 1,
      waiting: 1,
      threads: GENERAL.length + ARCHIVED.length,
      newest: { at: ago(3), by: 'orchestrator', who: 'Tade', says: 'I would keep the old cookie.' },
    }),
    place('releases', {
      unread: 1,
      threads: 2,
      newest: { at: ago(140), by: 'agent', who: 'weekly-notes', says: 'Release notes: 14 merged.' },
    }),
    place('ideas'),
    place('incidents', { muted: true, threads: 1 }),
  ],
  archived: [],
  left: 0,
  why: null,
  models: [
    { value: 'small', label: 'Small · Mistral flash', size: 'small', thinking: [] },
    { value: 'medium', label: 'Medium · Opus 5.5', size: 'medium', thinking: ['low', 'high'] },
    { value: 'large', label: 'Large · Opus 5.5 high', size: 'large', thinking: ['high'] },
  ],
  accounts: ['personal', 'work'],
  model: model('Opus 5.5'),
}
const LINES: ThreadLineOut[] = [
  { seq: 1, at: ago(30), by: 'you', kind: 'said', says: 'why is my laptop’s fan going?' },
  {
    seq: 2,
    at: ago(29),
    by: 'agent',
    kind: 'said',
    says: 'mds_stores at 180% for 20 minutes: Spotlight is reindexing ~/Library/Developer. Exclude it?',
  },
  { seq: 3, at: ago(20), by: 'you', kind: 'said', says: 'yes, and tell me when it is done' },
  ...Array.from({ length: 12 }, (_, n) => ({
    seq: 4 + n,
    at: ago(19 - n),
    by: 'agent' as const,
    kind: 'said' as const,
    says: `Checking again (${n + 1}): mds_stores at ${170 - n * 14}%.`,
  })),
  {
    seq: 20,
    at: ago(2),
    by: 'agent',
    kind: 'said',
    says: 'Done: excluded ~/Library/Developer, mds_stores is at 2% and the fan is quiet.',
  },
]

const OPUS: ThreadLineOut[] = [
  {
    seq: 1,
    at: ago(6),
    by: 'you',
    kind: 'said',
    says: 'Background: is there a newer Claude Code with Opus 5.6?',
  },
  {
    seq: 2,
    at: ago(5),
    by: 'agent',
    kind: 'said',
    says: 'Looking at npm, the Homebrew cask and Anthropic’s installer for the newest version.',
  },
]

const TADE = { id: '@tade', name: 'Tade' }
const root = (thread: string, minutes: number, says: string, over: Partial<RootOut> = {}) =>
  ({
    thread,
    title: says,
    by: 'you',
    who: 'You',
    at: ago(minutes),
    says,
    with: PLAIN,
    faces: [TADE],
    replies: 1,
    replied: ago(minutes - 1),
    state: null,
    unread: false,
    followed: true,
    muted: false,
    pinned: false,
    rev: thread,
    ...over,
  }) as RootOut
const ROOTS: RootOut[] = [
  ...Array.from({ length: 6 }, (_, n) =>
    root(`topic:old${n}`, 60 * 26 - n * 9, `an older question, number ${n + 1}`),
  ),
  root('topic:fan', 300, 'what is eating my disk in ~/Downloads? an agent can dig', {
    with: PLAIN,
    faces: [{ id: 'here/fan', name: 'Fan' }],
    replies: 4,
    replied: ago(281),
  }),
  root('run:weekly', 240, 'Release notes for the week, from **14 merged PRs**.', {
    by: 'agent',
    from: 'tade/weekly-release-notes',
    who: 'weekly-release-notes',
    replied: ago(238),
  }),
  root('topic:note', 180, 'note: ask Regal about the annual price before Friday', {
    with: PLAIN,
    faces: [],
    replies: 0,
    replied: null,
  }),
  root('topic:login', 21, 'login fails on Safari since this morning, can you get it fixed?', {
    faces: [TADE, { id: 'tade/login-safari', name: 'login-safari' }],
    replies: 5,
    replied: ago(3),
    unread: true,
    state: { is: 'working', who: 'login-safari' },
  }),
  root('topic:cache', 9, '@ci-cache how far is the cache work?', {
    faces: [{ id: 'tade/ci-cache', name: 'ci-cache' }],
    replied: ago(8),
  }),
  root('topic:broken', 4, 'and the release notes?', {
    faces: [],
    replies: 0,
    replied: null,
    state: { is: 'failed', who: 'Tade' },
  }),
]
/** Started from the page while it is looked at, as the machine then says them. */
const started: RootOut[] = []
const WHO: MentionsOut = {
  who: [
    {
      id: 'tade/login-safari',
      kind: 'agent',
      name: 'login-safari',
      says: 'login-safari',
      project: 'tade',
      state: 'working',
      inThread: true,
      why: null,
    },
    {
      ...TADE,
      kind: 'orchestrator',
      says: 'tade',
      project: null,
      state: null,
      inThread: false,
      why: null,
    },
    {
      id: 'here/new',
      kind: 'agent',
      name: 'A new agent',
      says: 'agent',
      project: null,
      state: null,
      inThread: false,
      why: null,
    },
    {
      id: 'tade/ci-cache',
      kind: 'agent',
      name: 'ci-cache',
      says: 'ci-cache',
      project: 'tade',
      state: 'idle',
      inThread: false,
      why: null,
    },
  ],
  left: 0,
  why: null,
}
const LOGIN_LINES: ThreadLineOut[] = [
  {
    seq: 1,
    at: ago(21),
    by: 'you',
    who: 'You',
    kind: 'said',
    says: 'login fails on Safari since this morning, can you get it fixed?',
  },
  {
    seq: 2,
    at: ago(20),
    by: 'orchestrator',
    from: '@tade',
    who: 'Tade',
    kind: 'said',
    says: 'The cookie lost `SameSite` in **#612**. I started an agent on it; it reports here.',
    answers: 1,
  },
  {
    seq: 3,
    at: ago(20),
    by: 'tade',
    who: 'Tade',
    kind: 'notice',
    says: 'tade/login-safari was made here',
    task: 'tade/login-safari',
    job: 'tade/login-safari',
  },
  {
    seq: 4,
    at: ago(11),
    by: 'agent',
    from: 'tade/login-safari',
    who: 'login-safari',
    kind: 'said',
    says: 'Two ways to fix it: keep the old cookie for one release, or sign everyone out once.',
  },
  {
    seq: 5,
    at: ago(6),
    by: 'you',
    who: 'You',
    kind: 'said',
    says: '@tade which one would you take?',
    to: ['@tade'],
  },
  {
    seq: 6,
    at: ago(3),
    by: 'orchestrator',
    from: '@tade',
    who: 'Tade',
    kind: 'said',
    says: 'I would keep the old cookie: nobody notices, and it goes in 0.6.1.',
    answers: 5,
  },
]
/** What the thread view says beside its lines: work made in it, and what waits for an answer. */
const LOGIN_MORE: Pick<ThreadViewOut, 'agents' | 'asks' | 'jobs'> = {
  agents: [{ task: 'tade/login-safari', state: 'working' }],
  jobs: [
    {
      task: 'tade/login-safari',
      title: 'Safari login cookie',
      state: 'working',
      doing: 'Running the tests',
      model: 'Opus 5.5',
      at: ago(20),
      live: {
        is: 'working',
        says: 'Running the tests',
        worked: { ms: 61_000, since: ago(1), atLeast: false },
        steps: null,
        ended: null,
      },
    },
  ],
  asks: [
    { line: 7, to: '@tade', name: 'Tade', at: ago(1), ahead: 2 },
    { line: 8, to: 'tade/ci-cache', name: 'ci-cache', at: ago(1), failed: 'it was stopped' },
  ],
}

/** Whether the machine has several orchestrators, so each channel is somebody's. */
let companies = false
const mine = (one: ThreadOut): ThreadOut => ({ ...one, owner: '@tade' })
const northwinds = (key: string, title: string, minutes: number, over: Partial<ThreadOut> = {}) => {
  const { agent: _none, ...one } = thread(key, title, minutes, { home: 'channel:northwind' })
  return {
    ...one,
    owner: 'northwind',
    with: PLAIN,
    model: model('Opus 5.5', 'default', 'nw-team'),
    ...over,
  } as ThreadOut
}
const NORTHWIND: ThreadOut[] = [
  northwinds('topic:live', 'Where do you live', 3, {
    messages: 3,
    last: { at: ago(3), by: 'orchestrator', who: 'Northwind', says: 'I look after ledger.' },
  }),
  northwinds('topic:refund', 'Refund rounding in ledger', 95, { messages: 8 }),
]
const COMPANIES: PlacesOut = {
  ...PLACES,
  channels: [
    place('general', { owner: '@tade', unread: 2, waiting: 1, threads: GENERAL.length }),
    place('releases', { owner: '@tade', threads: 2 }),
    place('northwind', {
      owner: 'northwind',
      threads: 2,
      answers: { ...PLAIN, from: 'default' },
    }),
    place('invoices', { owner: 'northwind' }),
    place('harbor', { owner: 'harbor' }),
  ],
  owners: [
    { id: '@tade', name: 'Tade', accounts: ['personal'] },
    { id: 'northwind', name: 'Northwind', accounts: ['nw-team'] },
    { id: 'bluefin', name: 'Bluefin', accounts: ['bluefin-pro'] },
    { id: 'harbor', name: 'Harbor', gone: true, accounts: [] },
  ],
}
const LIVE: ThreadLineOut[] = [
  { seq: 1, at: ago(4), by: 'you', kind: 'said', says: 'where do you live' },
  {
    seq: 2,
    at: ago(4),
    by: 'tade',
    kind: 'notice',
    says: 'This thread’s own agent could not start: nw-team is signed out. Northwind is answering instead.',
  },
  {
    seq: 3,
    at: ago(3),
    by: 'orchestrator',
    owner: 'northwind',
    kind: 'said',
    says: 'With Northwind: I look after ledger and harbor-web, and hear of nothing else.',
  },
]

/** A long report as an agent writes one: words, headings, a table wider than a phone, one that is not, lists and code. */
const REPORT = `**About 634 of the 820 GiB are explained, and most of what grew is simulators and build output.** The rest is in places I could not read. Nothing was deleted.

### What holds the space

"Frees" leaves out what is shared through clones and hard links, so it is less than what a folder says it holds.

| Holder | GiB | Frees | What it is | Safe to remove |
|---|---:|---:|---|---|
${['CoreSimulator', 'DerivedData', 'worktrees', 'Caches', 'vm', 'Containers']
  .map(
    (one, n) =>
      `| \`~/Library/${one}\` | ${214 - n * 31} | ${198 - n * 31} | Left by the work of this week, one for each agent | All but the two in use |`,
  )
  .join('\n')}

### What grew this week

- **Simulators**: 88 GiB since Sunday, one set for each agent that opened the app.
- **Build output**: 47 GiB, as every worktree builds from nothing.
- Everything else moved by less than 2 GiB.

| Day | GiB |
|---|---:|
| Mon | 12 |
| Tue | 31 |

### What I would do

1. Delete the simulators nobody opened since November.
2. Give every worktree the same build output.

\`\`\`sh
xcrun simctl delete unavailable && du -sh ~/Library/Developer/CoreSimulator ~/Library/Developer/Xcode/DerivedData ~/.tade/worktrees
\`\`\`

${'Nothing here is urgent: at this rate what is free is about nine days. '.repeat(8)}`
/** More than a screenful under the report: with less, a list folded has no room to keep its place in. */
const AFTER: ThreadLineOut[] = Array.from({ length: 6 }, (_, n) => ({
  seq: 3 + n,
  at: ago(29 - n),
  by: n % 2 === 0 ? 'you' : 'agent',
  kind: 'said',
  says: Array.from({ length: 12 }, (_, m) => `Step ${n + 1}.${m + 1}, looked at.`).join('\n\n'),
}))
const LONG_LINES: ThreadLineOut[] = [
  { seq: 1, at: ago(40), by: 'you', kind: 'said', says: 'what filled the disk?' },
  { seq: 2, at: ago(30), by: 'agent', kind: 'said', says: REPORT },
  ...AFTER,
]
/** A thread whose first message is the long one, and then answered. */
const LONG_FIRST: ThreadLineOut[] = [
  { seq: 1, at: ago(40), by: 'agent', kind: 'said', says: REPORT },
  { seq: 2, at: ago(30), by: 'you', kind: 'said', says: 'delete the simulators' },
  ...AFTER,
]
const FOLDED: Record<string, ThreadLineOut[]> = {
  'topic:long': LONG_LINES,
  'topic:long-first': LONG_FIRST,
}
/** The long threads and their channel's message, there only while the folds are looked at. */
let folding = false

/** What a thread's start waits for before it is answered: nothing, unless a look holds it. */
let answering: Promise<void> = Promise.resolve()

/** How the one message of `--plain` stands, as the machine would say it. */
let standing: 'thinking' | 'ahead' | 'main' | 'answered' | 'failed' | null = null
const PLAIN_SAID = 'is the Safari fix out yet?'
const WHY = 'Tade could not answer: its account is signed out.'
const PLAIN_SAYS = {
  thinking: 'Tade is thinking…',
  ahead: 'Tade is on something else · 2 ahead',
  main: 'Tade · Reading the checks',
  failed: 'Tade could not answer',
} as const

/** The channel's message and its thread as they stand, for whichever thread was begun. */
function plainView(key: string): { root: RootOut; view: ThreadViewOut } {
  const stands = standing ?? 'thinking'
  const answered = stands === 'answered'
  const mark = answered ? 'done' : stands === 'failed' ? 'failed' : 'seen'
  const says = answered ? null : PLAIN_SAYS[stands]
  const over = { unread: 0, state: 'open' as const, agent: undefined as never }
  return {
    root: root(key, 0, PLAIN_SAID, {
      faces: answered ? [TADE] : [],
      replies: answered ? 1 : 0,
      replied: answered ? ago(0) : null,
      mark,
      state:
        says === null
          ? null
          : {
              is: stands === 'failed' ? 'failed' : stands === 'main' ? 'working' : 'thinking',
              who: 'Tade',
              says,
            },
    }),
    view: {
      thread: thread(key, PLAIN_SAID, 0, over),
      lines: [
        { seq: 1, at: ago(0), by: 'you', kind: 'said', says: PLAIN_SAID, to: [TADE.id], mark },
        ...(answered
          ? [
              {
                seq: 2,
                at: ago(0),
                by: 'orchestrator' as const,
                kind: 'said' as const,
                from: TADE.id,
                who: 'Tade',
                says: 'Not yet: it is merged, and goes out with the next release.',
              },
            ]
          : []),
      ],
      asks:
        says === null
          ? []
          : [
              {
                line: 1,
                to: TADE.id,
                name: 'Tade',
                at: ago(0),
                says,
                ...(stands === 'ahead' ? { ahead: 2 } : {}),
                ...(stands === 'failed' ? { failed: WHY } : {}),
              },
            ],
      left: 0,
      agentWords: 'read',
      why: null,
    },
  }
}

/** What the page asked of the machine, as it asked it. */
const asked: { verb: string; [field: string]: unknown }[] = []
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    (call: { was: string; change?: string }): Promise<Outcome> => {
      asked.push({ verb: name, ...call })
      const begun = name === 'thread' && call.change === 'start'
      const rev = begun ? `topic:new${started.length || ''}` : call.was
      if (begun) {
        const says = String((call as { text?: string }).text)
        started.push(
          root(rev, 0, says, {
            faces: [],
            replies: 0,
            replied: null,
            state: { is: 'thinking', who: 'Tade' },
          }),
        )
        GENERAL.push(thread(rev, says, 0, { with: PLAIN, unread: 0 }))
      }
      // Held while `answering` is: what is on the screen meanwhile is the page's own.
      return (begun ? answering : Promise.resolve()).then(() => ({
        did: true,
        rev,
        said: `${name}: done`,
      }))
    },
  ]),
]) as unknown as WebActing

/** Amir's own case (28 Dec, Duo closed): one channel, nothing pinned, nothing recent yet. */
let alone = false
const ALONE: PlacesOut = {
  ...PLACES,
  pinned: [],
  channels: [place('general', { unread: 2, waiting: 1, threads: GENERAL.length })],
}

async function read(name: string, query: string): Promise<string> {
  const wanted = new URLSearchParams(query)
  if (name === 'places')
    return JSON.stringify({
      ...(alone ? ALONE : companies ? COMPANIES : PLACES),
      unreadThreads: { followed: 3, unread: 3 },
    })
  if (name === 'mentions') return JSON.stringify(WHO)
  if (name === 'thread' && standing !== null)
    return JSON.stringify(plainView(wanted.get('thread') ?? '').view)
  if (name === 'channel') {
    const channel = wanted.get('channel') ?? ''
    if (standing !== null)
      return JSON.stringify({
        channel,
        roots: [...ROOTS.slice(-3), ...started.slice(-1).map((one) => plainView(one.thread).root)],
        left: 0,
        before: null,
        why: null,
      } satisfies ChannelOut)
    const every =
      channel === 'channel:general'
        ? folding
          ? [root('topic:long-first', 40, REPORT, { by: 'agent', who: 'disk' })]
          : [...ROOTS, ...started]
        : channel === 'channel:northwind'
          ? NORTHWIND.map((one, n) =>
              root(one.key, 90 - n * 80, one.title, {
                with: PLAIN,
                faces: [{ id: 'northwind', name: 'Northwind' }],
                replies: 2,
              }),
            )
          : []
    // Six to a page here, so the press for earlier ones is there to look at.
    const before = wanted.get('before')
    const last = before === null ? every.length : Number(before)
    const first = channel === 'channel:general' ? Math.max(0, last - 9) : 0
    const out: ChannelOut = {
      channel,
      roots: every.slice(first, last),
      left: first,
      before: first > 0 ? String(first) : null,
      why: null,
    }
    return JSON.stringify(out)
  }
  const all = companies ? [...NORTHWIND, ...GENERAL.map(mine)] : GENERAL
  const under = { key: 'channel:general', name: 'general' }
  const fresh = GENERAL.filter((one) => one.unread > 0)
  if (name === 'unread threads')
    return JSON.stringify({
      threads: GENERAL.map((one) => ({
        thread: one.unread > 0 ? { ...one, newReplies: one.unread } : one,
        channel: under,
      })),
      left: 3,
      followed: fresh.length,
      unread: fresh.length,
      catchUp: fresh.map((one) => ({ thread: one.key, group: 'followed' })),
      upTo: 99,
      why: null,
    })
  if (name === 'catch up') {
    const one = fresh.find((each) => each.key === wanted.get('thread')) ?? null
    const lines = one === null ? [] : LINES.slice(-2)
    return JSON.stringify({
      thread: one && { ...one, opening: { at: ago(90), by: 'you', says: one.title } },
      channel: one && under,
      lines,
      from: lines[0]?.seq ?? null,
      upTo: lines.at(-1)?.seq ?? null,
      left: 0,
      why: null,
    })
  }
  if (name === 'threads') {
    const channel = wanted.get('channel') ?? ''
    const out: ThreadsOut & { archived?: ThreadOut[] } = {
      channel,
      threads: all.filter((one) => one.home === channel),
      left: 0,
      automations:
        channel === 'channel:general'
          ? [{ id: 'disk-check', name: 'disk-check', project: 'tade', posts: { place: channel } }]
          : [],
      why: null,
      ...(channel === 'channel:general' ? { archived: ARCHIVED } : {}),
    }
    return JSON.stringify(out)
  }
  if (name === 'thread search') {
    const q = wanted.get('q') ?? ''
    const hits = [...GENERAL, ...ARCHIVED]
      .filter((one) => `${one.title} ${one.last?.says}`.toLowerCase().includes(q.toLowerCase()))
      .map((one) => {
        const snippet = one.last?.says ?? ''
        const from = Math.max(0, snippet.toLowerCase().indexOf(q.toLowerCase()))
        return {
          thread: one.key,
          title: one.title,
          channel: one.home,
          archived: one.state === 'archived',
          in: 'line' as const,
          n: 1,
          at: one.last?.at ?? ago(0),
          by: one.last?.by ?? null,
          who: one.last?.who ?? null,
          snippet,
          span: { from, length: q.length },
        }
      })
    const out: ThreadSearchOut = {
      q,
      channel: wanted.get('channel'),
      hits,
      left: 0,
      unread: 0,
      why: null,
    }
    return JSON.stringify(out)
  }
  if (name === 'recent threads')
    return JSON.stringify({
      threads: (alone ? [] : all)
        .slice(0, 5)
        .map((one) => ({ thread: one, at: one.last?.at, how: 'wrote' })),
      why: null,
    })
  const key = wanted.get('thread') ?? ''
  const long = folding ? FOLDED[key] : undefined
  if (long !== undefined)
    return JSON.stringify({
      thread: thread(key, 'what filled the disk?', 1),
      lines: long,
      left: 0,
      agentWords: 'read',
      why: null,
    } satisfies ThreadViewOut)
  const one = [...all, ...ARCHIVED].find((each) => each.key === key) ?? null
  const out: ThreadViewOut = {
    thread: one,
    ...(one?.key === 'topic:login' ? LOGIN_MORE : {}),
    lines:
      one?.key === 'topic:login'
        ? LOGIN_LINES
        : one?.key === 'topic:fan'
          ? LINES
          : one?.key === 'topic:live'
            ? LIVE
            : one?.key === 'topic:opus'
              ? OPUS
              : [],
    left: 0,
    agentWords: 'read',
    why: null,
  }
  return JSON.stringify(out)
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    // The laptop's own `/api/threads` names three reads today; the rest are asked by name here.
    threads: { read: (name, query) => read(name, query) },
    readingFor: (reach: Reach) => {
      const made = held.get(reach.device) ?? projector(deskInput({ reach }), NOW)
      held.set(reach.device, made)
      return made
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  return {
    server,
    origin: `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`,
    tickets,
  }
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
const box = async (page: Page, selector: string) =>
  (await page.evaluate(`(() => {
    const one = document.querySelector(${JSON.stringify(selector)})
    if (!one?.checkVisibility()) return null
    const { left, top, right, bottom } = one.getBoundingClientRect()
    return { left, top, right, bottom }
  })()`)) as Box | null

/** Every press's height in the Threads place, by its kind: one scale, the Inbox's and Agents'. */
const HEIGHTS = `[...document.querySelectorAll('.threads-screen .btn')]
  .filter((one) => one.checkVisibility())
  .map((one) => Math.round(one.getBoundingClientRect().height))`

const LOOKS = [
  { name: 'channels', path: '/?v=threads&list=1', waits: '.th-group' },
  { name: 'channel', path: '/?v=threads&w=channel:general', waits: '.th-root' },
  { name: 'unread', path: '/?v=threads&w=unread', waits: '.th-news .th-row' },
  { name: 'catch-up', path: '/?v=threads&w=catch-up', waits: '.cu-card' },
  {
    name: 'thread',
    path: '/?v=threads&w=channel:general&at=topic:login',
    waits: '.th-lines li',
  },
  {
    name: 'thread-long',
    path: '/?v=threads&w=channel:general&at=topic:fan',
    waits: '.th-lines li',
  },
  {
    name: 'thread-working',
    path: '/?v=threads&w=channel:general&at=topic:opus',
    waits: '.th-lines li',
  },
  // A channel nobody has written in yet: its mark, why, and how it goes on.
  { name: 'channel-empty', path: '/?v=threads&w=channel:ideas', waits: '.th-none:not([hidden])' },
  // `@` typed in a thread's box: who can be asked, grouped, over the box.
  {
    name: 'picker',
    path: '/?v=threads&w=channel:general&at=topic:login',
    waits: '.th-lines li',
    types: '@',
  },
] as const

async function opened(made: Engine, state: object, size: Size, dark: boolean) {
  const context = await contextOf(made, size, dark, state)
  const page = await context.newPage()
  const noise: string[] = []
  page.on('pageerror', (one) => noise.push(one.message ?? ''))
  page.on('console', (one) => {
    if (one.type?.() === 'error' && !one.text?.().includes('404')) noise.push(one.text?.() ?? '')
  })
  // Two screens and the hinge between, as a foldable's browser says them; said again before
  // each look, because taking a screenshot puts the browser's own metrics back.
  const cdp = size.name === 'duo-open' ? await context.newCDPSession(page) : null
  const fold = async () => {
    await cdp?.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      screenWidth: size.width,
      screenHeight: size.height,
      deviceScaleFactor: 2,
      mobile: true,
      displayFeature: { orientation: 'vertical', offset: 475, maskLength: 0 },
      devicePosture: { type: 'continuous' },
    })
  }
  await fold()
  return { context, page, noise, fold, cdp }
}

/** What a phone or the Duo closed shows: one head, the compose icon in the home's, and the channels. */
async function oneHead(page: Page, look: string, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const shown = (one) => one !== null && one.checkVisibility()
    const heads = [...document.querySelectorAll('.top, .threads-screen > .mh, .th-side-hd, .th-head')]
      .filter(shown).map((one) => one.className)
    const compose = document.querySelector('.threads-screen > .mh .th-new-thread')
    const loose = [...document.querySelectorAll('.th-makes')].filter(shown).length
    const sections = [...document.querySelectorAll('.th-group .th-group-hd')].filter(shown)
      .map((one) => one.tagName === 'H4' ? one.textContent : '#')
    const words = document.querySelector('.threads-screen')?.textContent ?? ''
    return { heads, compose: shown(compose), loose, sections, projects: /project/i.test(words) }
  })()`)) as {
    heads: string[]
    compose: boolean
    loose: number
    sections: string[]
    projects: boolean
  }
  // One head everywhere, a thread's too: its name, quiet line, ■ Stop and ⋯ are the screen's head.
  note('one head', where, seen.heads.length === 1, `heads drawn: ${seen.heads.join(', ')}`)
  note(
    'no project',
    `${where} words`,
    !seen.projects,
    seen.projects ? 'says project' : 'never says project',
  )
  if (look !== 'channels') return
  note(
    'compose',
    where,
    seen.compose,
    seen.compose ? 'New thread is in the head' : 'not in the head',
  )
  note('no loose icons', where, seen.loose === 0, `${seen.loose} loose icons`)
  const order = [...new Set(seen.sections)].join(' ')
  const wanted = 'Channels #'
  note('home order', where, order === wanted, order)
}

/**
 * Every head over a thread or a channel is one compact row (Amir, 30 Dec, the Duo closed: the meta
 * line drawn a letter a line down the edge, the title and a second row of emoji half the screen):
 * each of its words is wider than a letter, its quiet line one line, no head taller than about
 * 64px on a phone or the Duo, nothing in it an emoji, and Stop the agent's own ■ Stop.
 */
async function headFits(page: Page, size: Size, look: string, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const shown = (one) => one !== null && one.checkVisibility()
    const heads = [...document.querySelectorAll('.threads-screen > .mh, .th-head')].filter(shown)
    const out = []
    for (const head of heads) {
      const box = head.getBoundingClientRect()
      const letter = parseFloat(getComputedStyle(head).fontSize) * 1.2
      const words = [...head.querySelectorAll('h2, h3, .sub, .th-meta, .btn-words, .th-owner')]
        .filter((one) => shown(one) && one.textContent.trim().length > 1)
        .map((one) => {
          const r = one.getBoundingClientRect()
          const line = parseFloat(getComputedStyle(one).lineHeight) || parseFloat(getComputedStyle(one).fontSize) * 1.4
          return { words: one.textContent.trim().slice(0, 30), width: Math.round(r.width), lines: Math.round(r.height / line) }
        })
      out.push({
        head: head.className,
        height: Math.round(box.height),
        top: Math.round(box.top),
        narrow: words.filter((one) => one.width <= letter).map((one) => one.words + ' ' + one.width + 'px'),
        wrapped: words.filter((one) => one.lines > 2).map((one) => one.words + ' ' + one.lines + ' lines'),
        emoji: new RegExp(String.fromCharCode(92) + 'p{Extended_Pictographic}', 'u').test(head.textContent),
        stop: [...head.querySelectorAll('.th-stop')].filter(shown)
          .map((one) => one.querySelector('.ic-stop') !== null && one.textContent.trim() === 'Stop'),
      })
    }
    return out
  })()`)) as {
    head: string
    height: number
    top: number
    narrow: string[]
    wrapped: string[]
    emoji: boolean
    stop: boolean[]
  }[]
  note('head drawn', where, seen.length > 0, `${seen.length} heads over the ${look}`)
  for (const one of seen) {
    const at = `${where} ${one.head}`
    note(
      'head words',
      at,
      one.narrow.length === 0 && one.wrapped.length === 0,
      [...one.narrow, ...one.wrapped].join('; ') ||
        'every word wider than a letter, none past two lines',
    )
    // Below the phone's own top band, which the head pads over where the top bar steps aside.
    const band = Math.max(0, size.insets[0] - one.top)
    if (size.touch && size.name !== 'duo-open')
      note('head height', at, one.height - band <= 64, `${one.height - band}px tall under the band`)
    note('head emoji', at, !one.emoji, one.emoji ? 'an emoji in the head' : 'line icons and words')
    if (one.stop.length > 0)
      note('head stop', at, one.stop.every(Boolean), 'Stop is ■ Stop, as an agent’s')
  }
}

/** What was said last is what is on the screen: a list opened at its foot, over its box. */
async function atNewest(page: Page, where: string): Promise<void> {
  const seen = (await page.evaluate(`(() => {
    const lists = [['.th-stream', '.th-root', '.th-chan .th-box'], ['.th-lines', '.th-lines > li', '.th-main .th-box']]
    return lists.flatMap(([list, row, box]) => {
      const node = document.querySelector(list)
      if (!node?.checkVisibility()) return []
      const last = [...document.querySelectorAll(row)].at(-1)?.getBoundingClientRect()
      const foot = document.querySelector(box)?.getBoundingClientRect()
      return [{ list, last: Math.round(last?.bottom ?? -1), box: Math.round(foot?.top ?? 0) }]
    })
  })()`)) as { list: string; last: number; box: number }[]
  for (const one of seen)
    note(
      'at newest',
      `${where} ${one.list}`,
      one.last > 0 && one.last <= one.box + 1,
      `its last ends at ${one.last}px, the box begins at ${one.box}px`,
    )
}

/**
 * What `read` comes to once it is `good`, or as it last was after `ms`: a press's outcome is waited
 * for and never slept for, because a busy machine draws it later and is not wrong for it.
 */
async function soon<T>(
  page: Page,
  read: () => Promise<T>,
  good: (now: T) => boolean,
  ms = 5_000,
): Promise<T> {
  const stop = Date.now() + ms
  for (;;) {
    const now = await read()
    if (good(now) || Date.now() > stop) return now
    await page.waitForTimeout(50)
  }
}

async function placeholderFits(page: Page, where: string): Promise<void> {
  const fit = (await page.evaluate(`(() => {
    const input = [...document.querySelectorAll('.th-box textarea')].find((one) => one.checkVisibility())
    if (!input) return null
    const style = getComputedStyle(input)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2
    return { words: input.placeholder, width: pen.measureText(input.placeholder).width, room,
      whiteSpace: getComputedStyle(input, '::placeholder').whiteSpace }
  })()`)) as { words: string; width: number; room: number; whiteSpace: string } | null
  note(
    'thread placeholder stays on one line',
    where,
    fit !== null && fit.words !== '' && fit.width <= fit.room && fit.whiteSpace === 'nowrap',
    JSON.stringify(fit),
  )
}

async function looked(made: Engine, origin: string, state: object): Promise<void> {
  // Amir's one channel, the home alone, on the one-screen shapes; then the full fixture everywhere.
  alone = true
  for (const shape of [SIZES[0], SIZES[1]]) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page } = await opened(made, state, size, dark)
      const where = `alone @ ${size.name} ${dark ? 'dark' : 'light'}`
      try {
        await page.goto(`${origin}/?v=threads&list=1`)
        await page.waitForSelector('.th-group a.th-group-hd', { timeout: 8_000 })
        await page.waitForTimeout(450)
        await oneHead(page, 'channels', where)
        if (shots !== null)
          await page.screenshot({
            path: join(shots, `alone-${size.name}-${dark ? 'dark' : 'light'}.png`),
          })
        // A channel's row drills into its threads, newest first.
        await page.click('.th-group a.th-group-hd')
        await page.waitForSelector('.th-root', { timeout: 8_000 })
        const last = await page.evaluate(
          `[...document.querySelectorAll('.th-root .th-says')].at(-1)?.textContent`,
        )
        note('drill', where, last === ROOTS.at(-1)?.says, `its newest message is ${last}`)
      } catch (problem) {
        note('drawn', where, false, said(problem))
      }
      await context.close()
    }
  }
  alone = false
  for (const shape of SHAPES) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page, noise, fold, cdp } = await opened(made, state, size, dark)
      for (const look of LOOKS) {
        const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
        try {
          await fold()
          await page.goto(origin + look.path)
          await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
          if ('types' in look) {
            await page.click('.th-main .th-box textarea')
            await page.keyboard.type(look.types)
            await page.waitForSelector('.th-main .trigger-row', { timeout: 8_000 })
          }
          await page.waitForTimeout(450)
          const name = `${look.name}-${size.name}-${dark ? 'dark' : 'light'}.png`
          // Measured before the shot is taken: a screenshot puts the browser's own metrics back.
          const pictured = async () => {
            if (shots === null) return
            await mkdir(shots, { recursive: true })
            // The foldable's through the debugger, which keeps its two screens; the rest as usual.
            if (cdp === null) return void (await page.screenshot({ path: join(shots, name) }))
            const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
              data: string
            }
            await writeFile(join(shots, name), Buffer.from(data, 'base64'))
          }
          await uncut(page, where)
          if (look.name.startsWith('thread')) await placeholderFits(page, where)
          if (look.name !== 'channels') await headFits(page, size, look.name, where)
          // The foot is every screen's, measured by `browser-desk.ts`: here, the Threads place's own.
          if (dark) await measured(page, size, where)
          const heights = [...new Set((await page.evaluate(HEIGHTS)) as number[])].sort()
          const most = size.touch ? 44 : 36
          note(
            'one scale',
            where,
            heights.every((one) => one <= most + 1),
            `presses are ${heights.join(', ')}px tall`,
          )
          const tabs = await page.evaluate(
            `[...document.querySelectorAll('.top-tabs, .ptabs-row')].some((one) => one.checkVisibility())`,
          )
          note(
            'no project',
            where,
            tabs === false,
            tabs ? 'project tabs are drawn' : 'no project tabs',
          )
          // A card begins where what is new does, and a list at its top: neither follows a newest line.
          if (!['channels', 'catch-up', 'unread'].includes(look.name)) await atNewest(page, where)
          if (size.touch && size.name !== 'duo-open' && size.name !== 'phone-side')
            await oneHead(page, look.name, where)
          if (size.name === 'duo-open' && look.name !== 'channels') {
            // The channels on the left, and the channel or the thread open on the right, as Agents
            // is; nothing across the hinge.
            const left = '.th-side'
            const right = /^(channel|unread|catch-up)/.test(look.name) ? '.th-chan' : '.th-main'
            const one = await box(page, left)
            const two = await box(page, right)
            note(
              'hinge',
              where,
              one !== null && two !== null && one.right <= 476 && two.left >= 474,
              `${left} ${one?.left}–${one?.right}, ${right} ${two?.left}–${two?.right}`,
            )
            const head = await page.evaluate(
              `getComputedStyle(document.querySelector('.threads-screen > .mh')).display`,
            )
            note('one head', where, head === 'none', `the screen's own head is ${head}`)
          }
          await pictured()
        } catch (problem) {
          note('drawn', where, false, said(problem))
        }
      }
      note(
        'quiet',
        `${size.name} ${dark ? 'dark' : 'light'}`,
        noise.length === 0,
        noise.join('; ') || 'nothing thrown',
      )
      await context.close()
    }
  }
}

/**
 * Where a folded message ends, read off the page and not out of the page's own sums (`endsOf`): the
 * lines and table rows its foot goes through, and what stands last above it.
 */
const CUT = (of: string) => `(() => {
  const body = document.querySelector('${of}')
  if (body === null) return null
  const foot = body.getBoundingClientRect().bottom
  const through = []
  let last = null
  const saw = (rect, what, words) => {
    if (rect.width === 0) return
    if (rect.top < foot - 1 && rect.bottom > foot + 1) through.push(words.trim().slice(0, 40))
    if (rect.bottom <= foot + 1 && rect.bottom > (last?.bottom ?? -Infinity)) last = { bottom: rect.bottom, what }
  }
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node.textContent.trim() === '' || node.parentElement.closest('tr') !== null) continue
    range.selectNodeContents(node)
    const what = node.parentElement.closest('h1, h2, h3, h4, h5, h6') ? 'a heading' : 'words'
    for (const rect of range.getClientRects()) saw(rect, what, node.textContent)
  }
  for (const table of body.querySelectorAll('table'))
    for (const [n, row] of [...table.querySelectorAll('tr')].entries())
      saw(row.getBoundingClientRect(), n < 2 ? 'the start of a table' : 'a row', row.textContent)
  return { folded: body.classList.contains('is-folded'), through, last: last?.what ?? null }
})()`

/** What is wider than its message, by name, and whether it fades at the edge it goes on past. */
const EDGES = `[...document.querySelectorAll('.th-lines .th-says :is(table, .ui-md-code)')].map((one) => ({
  what: one.tagName === 'TABLE' ? 'table of ' + one.querySelectorAll('th').length : 'code',
  over: one.scrollWidth - one.clientWidth - one.scrollLeft > 1,
  fades: getComputedStyle(one).maskImage !== 'none',
}))`

/**
 * A long message, which needs a real layout: a channel's ends at a whole line, and in its thread
 * every word of it is shown, with what is wider than it fading at the edge it goes on past.
 */
async function folds(made: Engine, origin: string, state: object): Promise<void> {
  folding = true
  for (const shape of [SIZES[0], SIZES[1], SIZES[5], TABLETS[1], SIZES[6]]) {
    const size = shape as Size
    const { context, page, noise } = await opened(made, state, size, true)
    try {
      await page.goto(`${origin}/?v=threads&w=channel:general`)
      await page.waitForSelector('.th-root .th-says.is-folded', { timeout: 8_000 })
      const cut = (await page.evaluate(CUT('.th-root .th-says.is-folded'))) as {
        folded: boolean
        through: string[]
        last: string | null
      } | null
      note(
        'fold ends at a line',
        `a channel’s message @ ${size.name}`,
        cut?.folded === true &&
          cut.through.length === 0 &&
          (cut.last === 'words' || cut.last === 'a row'),
        JSON.stringify(cut),
      )
      for (const [key, name] of [
        ['topic:long-first', 'a first message'],
        ['topic:long', 'a reply'],
      ] as const) {
        FOLDED[key] = key === 'topic:long' ? LONG_LINES : LONG_FIRST
        await page.goto(`${origin}/?v=threads&w=channel:general&at=${key}`)
        await page.waitForSelector('.th-lines .th-says table:visible', { timeout: 8_000 })
        const hidden = await page.evaluate(
          `[...document.querySelectorAll('.th-lines .th-says')].filter((one) => one.scrollHeight > one.clientHeight + 1).length`,
        )
        note('whole', `${name} @ ${size.name}`, hidden === 0, `${hidden} messages cut short`)
        type Edge = { what: string; over: boolean; fades: boolean }
        const edges = await soon(
          page,
          () => page.evaluate(EDGES) as Promise<Edge[]>,
          (all) => all.every((one) => one.fades === one.over),
        )
        note(
          'wide fades',
          `${name} @ ${size.name}`,
          edges.length === 3 &&
            edges.every((one) => one.fades === one.over) &&
            edges.every((one) => one.what !== 'table of 2' || !one.over) &&
            // On a phone the wide table is wider than its message, or this proves nothing.
            (size.width > 500 || edges.some((one) => one.what === 'table of 5' && one.over)),
          JSON.stringify(edges),
        )
        await page.evaluate(
          `for (const one of document.querySelectorAll('.th-lines .th-says :is(table, .ui-md-code)')) one.scrollLeft = 1e5`,
        )
        const ended = await soon(
          page,
          () => page.evaluate(EDGES) as Promise<Edge[]>,
          (all) => all.every((one) => !one.over && !one.fades),
        )
        note(
          'wide at its end',
          `${name} @ ${size.name}`,
          ended.every((one) => !one.over && !one.fades),
          JSON.stringify(ended),
        )
      }
      note('quiet', `folds ${size.name}`, noise.length === 0, noise.join('; ') || 'nothing thrown')
    } catch (problem) {
      note('folds', size.name, false, said(problem))
    }
    await context.close()
  }
  folding = false
}

const OWNED = [
  { name: 'owned-list', path: '/?v=threads&list=1', waits: '.is-owner' },
  { name: 'owned-page', path: '/?v=threads&w=channel:northwind', waits: '.th-root' },
  { name: 'owned-gone', path: '/?v=threads&w=channel:harbor', waits: '.th-owner' },
  {
    name: 'owned-thread',
    path: '/?v=threads&w=channel:northwind&at=topic:live',
    waits: '.th-lines li',
  },
] as const

/**
 * Several orchestrators: each heads its own channels, a new one belongs to the company its name
 * says or whose `+` was pressed, a channel is given to another.
 */
async function owned(made: Engine, origin: string, state: object): Promise<void> {
  companies = true
  for (const shape of [SIZES[0], SIZES[6]]) {
    const size = shape as Size
    for (const dark of [false, true]) {
      const { context, page, noise } = await opened(made, state, size, dark)
      const at = `@ ${size.name} ${dark ? 'dark' : 'light'}`
      const shot = async (name: string) => {
        if (shots === null) return
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `${name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      const ask = (script: string) => page.evaluate(script)
      try {
        for (const look of OWNED) {
          await page.goto(origin + look.path)
          await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
          await page.waitForTimeout(450)
          await uncut(page, `${look.name} ${at}`)
          if (dark) await measured(page, size, `${look.name} ${at}`)
          await shot(look.name)
        }
        const box = await ask(
          `document.querySelector('.th-main .th-box textarea').placeholder + ' in ' + document.querySelector('.th-main .th-owner').textContent`,
        )
        note(
          'whose it is',
          at,
          /^Ask Northwind\b.* in NNorthwind › # northwind$/.test(String(box)),
          String(box),
        )
        await page.goto(`${origin}/?v=threads&list=1`)
        await page.waitForSelector('.is-owner')
        await page.waitForTimeout(300)
        const heads = await ask(
          `[...document.querySelectorAll('.is-owner .th-group-hd')].map((one) => one.textContent).join()`,
        )
        note('owners', at, heads === 'Tade,Northwind,Bluefin,Harbor · nobody answers', `${heads}`)
        const chosen = `document.querySelector('.th-owners [aria-checked=true] .btn-words')?.textContent`
        await page.click('[aria-label="New channel for Bluefin"]')
        note('its +', at, (await ask(chosen)) === 'Bluefin', `${await ask(chosen)} is picked`)
        await page.click('.th-make .btn.quiet')
        if (size.touch !== true) {
          await page.click('.th-makes [aria-label="New channel"]')
          note('its name', at, (await ask(chosen)) === 'Tade', `${await ask(chosen)} is picked`)
        } else await page.click('[aria-label="New channel for Northwind"]')
        await page.keyboard.type('northwind-refunds')
        await soon(
          page,
          () => ask(chosen),
          (now) => now === 'Northwind',
        )
        note('its name', at, (await ask(chosen)) === 'Northwind', `${await ask(chosen)} is picked`)
        await shot('owned-making')
        asked.length = 0
        await page.click('.th-make .btn.main')
        const sent = await soon(
          page,
          async () => asked.find((one) => one.verb === 'channel'),
          (now) => now !== undefined,
        )
        note('made', at, sent?.owner === 'northwind', JSON.stringify(sent))
        await page.goto(`${origin}/?v=threads&w=channel:releases`)
        await page.waitForSelector('.th-chan .th-owner')
        await page.waitForTimeout(300)
        await page.click('.th-chan .th-owner')
        await page.waitForSelector('.agent-actions[open] .action-row')
        await page.waitForTimeout(200)
        await shot('owned-menu')
        await page.click('.agent-actions .action-row:has-text("Bluefin")')
        const given = await soon(
          page,
          async () => asked.find((one) => one.change === 'owner'),
          (now) => now !== undefined,
        )
        note('given', at, given?.owner === 'bluefin', JSON.stringify(given))
      } catch (problem) {
        await shot('owned-failed').catch(() => {})
        note('owned', at, false, said(problem))
      }
      note('quiet', `owned ${at}`, noise.length === 0, noise.join('; ') || 'nothing thrown')
      await context.close()
    }
  }
  companies = false
}

/** What somebody does in it, on a desk, then on a phone. */
async function pressed(made: Engine, origin: string, state: object): Promise<void> {
  const desk = SIZES[6] as Size
  const { context, page } = await opened(made, state, desk, true)
  const shot = async (name: string) => {
    if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  const ask = (script: string) => page.evaluate(script)
  const wide = async (selector: string) => {
    const one = await box(page, selector)
    return one === null ? 0 : Math.round(one.right - one.left)
  }
  try {
    await page.goto(`${origin}/?v=threads&w=channel:general`)
    await page.waitForSelector('.th-root')
    await page.waitForTimeout(400)
    await page.click('.th-new-thread')
    const focused = await ask(
      `document.activeElement?.matches('.th-chan .th-box textarea') === true`,
    )
    note('new thread', 'its box', focused === true, `the channel's box is focused: ${focused}`)
    // Three typed quickly: on the screen at once, each its own thread, in order.
    asked.length = 0
    let answer = () => {}
    answering = new Promise((done) => {
      answer = done
    })
    for (const words of ['find a cheaper flight', 'what is due on Friday?', 'and the hotel?']) {
      await page.keyboard.type(words)
      await page.keyboard.press('Enter')
    }
    const last3 = `[...document.querySelectorAll('.th-root .th-says')].slice(-3).map((one) => one.textContent).join('|')`
    const wanted = 'find a cheaper flight|what is due on Friday?|and the hotel?'
    const drawn = await soon(
      page,
      () => ask(last3),
      (now) => now === wanted,
    )
    note('sent', 'before it is answered', drawn === wanted, `${drawn}`)
    answer()
    await until(page, `location.search.includes('at=topic')`)
    const begun = async () => asked.filter((one) => one.verb === 'thread' && one.change === 'start')
    const starts = await soon(page, begun, (now) => now.length === 3)
    note(
      'sent',
      'three threads',
      starts.map((one) => one.text).join('|') === wanted,
      `started ${starts.length}`,
    )
    note(
      'sent',
      'beside it',
      (await soon(
        page,
        () => wide('.th-main'),
        (now) => now > 300,
      )) > 300 && (await wide('.th-chan')) > 300,
      `the channel is ${await wide('.th-chan')}px and its thread ${await wide('.th-main')}px`,
    )
    await shot('pressed-sent')
    // Words that name nobody ask the channel's orchestrator, said while they are typed.
    await page.click('.th-chan .th-box textarea')
    await page.keyboard.type('an idea for later')
    // Waited for, never slept for: a busy machine draws it later. Never drawn, it throws and is said.
    await until(page, `document.querySelector('.th-chan .th-goes').textContent === 'To Tade'`)
    note('who it asks', 'a plain message', true, 'the box says To Tade')
    await shot('pressed-plain')
    await page.fill('.th-chan .th-box textarea', '')

    await page.goto(`${origin}/?v=threads&w=channel:general&at=topic:login`)
    await page.waitForSelector('.th-lines li')
    await page.waitForTimeout(300)
    await page.click('.th-main .th-box textarea')
    await page.keyboard.type('is this right, @')
    await page.waitForSelector('.th-main .trigger-row')
    await page.waitForTimeout(200)
    await shot('pressed-at')
    const heads = await ask(
      `[...document.querySelectorAll('.trigger-group')].map((one) => one.textContent).join()`,
    )
    note('picker', 'groups', heads === 'In this thread,Orchestrators,Agents', String(heads))
    await page.keyboard.type('ci')
    await page.keyboard.press('Enter')
    const picked = 'To ci-cache is this right, @ci-cache '
    const to = await soon(
      page,
      () =>
        ask(
          `document.querySelector('.th-main .th-goes').textContent + ' ' + document.querySelector('.th-main textarea').value`,
        ),
      (now) => now === picked,
    )
    note('picker', 'chosen', to === picked, String(to))
    await page.keyboard.type('and @nobody?')
    const trouble = await soon(
      page,
      () => ask(`document.querySelector('.th-main .th-box > p:last-child').textContent`),
      (now) => now !== '',
    )
    note('picker', 'a slip', trouble === '@nobody is nobody here', String(trouble))
    // What is left unsent waits in the thread it was typed in.
    await page.click('.th-root:last-child')
    note(
      'unsent',
      'elsewhere',
      (await soon(
        page,
        () => ask(`document.querySelector('.th-main textarea').value`),
        (now) => now === '',
      )) === '',
      'empty in another thread',
    )
    await page.goBack()
    await page.goto(`${origin}/?v=threads&w=channel:general&at=topic:login`)
    await page.waitForSelector('.th-ask.is-failed .btn')
    await page.waitForTimeout(300)
    asked.length = 0
    await page.click('.th-ask.is-failed .btn')
    const again = await soon(
      page,
      async () => asked.find((one) => one.change === 'retry'),
      (now) => now !== undefined,
    )
    note('try again', 'the line', again?.answers === 8, JSON.stringify(again))

    const half = await wide('.th-main')
    await page.click('.th-full')
    note(
      'full width',
      '⤢',
      (await soon(
        page,
        () => wide('.th-main'),
        (now) => now > half + 200,
      )) >
        half + 200,
      `${half}px, then ${await wide('.th-main')}px`,
    )
    await shot('pressed-full')
    await page.click('.th-to-chan')
    note(
      'back',
      'to the channel',
      (await soon(
        page,
        () => wide('.th-main'),
        (now) => now === 0,
      )) === 0 && (await wide('.th-chan')) > 600,
      `the channel is ${await wide('.th-chan')}px`,
    )
    await page.keyboard.press('Meta+.')
    note(
      'fold',
      '⌘.',
      (await soon(
        page,
        () => wide('.th-side'),
        (now) => now === 0,
      )) === 0,
      'the channels are put away',
    )
    await page.reload()
    await page.waitForSelector('.th-root')
    await page.waitForTimeout(300)
    note('fold', 'kept', (await wide('.th-side')) === 0, 'still put away after a reload')
    await page.click('.th-unfold')
    note(
      'fold',
      'back',
      (await soon(
        page,
        () => wide('.th-side'),
        (now) => now > 200,
      )) > 200,
      'its press brings them back',
    )
    const tall = (await box(page, '.tade'))?.top
    await page.keyboard.press('Meta+j')
    const bar = await soon(
      page,
      () => box(page, '.tade'),
      (now) => now !== null && now.bottom - now.top <= 30,
    )
    note(
      'fold',
      '⌘J',
      bar !== null && bar.bottom - bar.top <= 30,
      `the panel was from ${tall}px; folded it is ${bar ? bar.bottom - bar.top : 'gone'}px tall`,
    )
    await page.keyboard.press('Meta+j')
    await page.click('.th-earlier')
    const count = await soon(
      page,
      () => ask(`document.querySelectorAll('.th-root').length`),
      (now) => Number(now) > 9,
    )
    note('earlier', 'messages', Number(count) > 9, `${count} messages after one press`)
    // Read as a list, kept for this channel.
    await page.click('[aria-label="More for this channel"]')
    await page.waitForSelector('.agent-actions[open] .action-row')
    await page.waitForTimeout(150)
    await shot('pressed-channel-menu')
    await page.click('.agent-actions .action-row:has-text("Name")')
    await page.waitForSelector('.th-page .th-rows li')
    await page.reload()
    await page.waitForSelector('.th-page .th-rows li')
    await page.waitForTimeout(300)
    const first = await ask(`document.querySelector('.th-page .th-rows li b')?.textContent`)
    note(
      'as a list',
      'by name',
      first === 'Regal plan scrutiny' || first === 'and the hotel?',
      `first is ${first}`,
    )
    await shot('pressed-list')
    await page.fill('.th-find input', 'mds_stores')
    const marked = await soon(
      page,
      () => ask(`document.querySelectorAll('.th-hits mark').length`),
      (now) => Number(now) > 0,
    )
    note('search', 'what was said', Number(marked) > 0, `${marked} matches marked`)
    await shot('pressed-search')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+k')
    await page.waitForSelector('.find[open] input')
    await page.keyboard.type('Regal')
    // The thread's own row: the one that looks through the conversations says the word before it comes.
    await page.waitForSelector('.find[open] .hit.on:has-text("Regal plan scrutiny")')
    await page.keyboard.press('Enter')
    await until(page, `location.search.includes('topic:regal')`)
    note('find', '⌘K', true, 'went to the thread by its name')
  } catch (problem) {
    await shot('pressed-failed').catch(() => {})
    note('pressed', 'desk', false, said(problem))
  } finally {
    await context.close()
  }
  await onPhone(made, origin, state)
}

/** On a phone a message sent leaves you in the channel, and back goes up one level at a time. */
async function onPhone(made: Engine, origin: string, state: object): Promise<void> {
  const { context, page } = await opened(made, state, SIZES[0] as Size, true)
  const show = async () =>
    `${await page.evaluate(`document.querySelector('.th-grid').dataset.show`)}`
  const ask = (script: string) => page.evaluate(script)
  /** Where it is, once that is `wanted`. */
  const where = (wanted: string) => soon(page, show, (now) => now === wanted)
  try {
    await page.goto(`${origin}/?v=threads&list=1`)
    await page.waitForSelector('.th-group a.th-group-hd')
    await page.waitForTimeout(400)
    await page.click('.th-group a.th-group-hd')
    await page.waitForSelector('.th-root')
    await page.click('.th-chan .th-box textarea')
    await page.keyboard.type('from my phone')
    await page.click('.th-chan .th-box .send')
    await page.waitForSelector(
      '.th-root:last-child:not(.is-sending) .th-says:has-text("from my phone")',
    )
    const last = await page.evaluate(
      `[...document.querySelectorAll('.th-root .th-says')].at(-1)?.textContent`,
    )
    note(
      'phone',
      'sent',
      last === 'from my phone' && (await show()) === 'chan',
      `${last}, in ${await show()}`,
    )
    await page.click('.th-chan .th-box textarea')
    await page.keyboard.type('@')
    await page.waitForSelector('.th-chan .trigger-row')
    await page.waitForTimeout(200)
    const rows = (await page.evaluate(
      `[...document.querySelectorAll('.trigger-row')].map((one) => Math.round(one.getBoundingClientRect().height))`,
    )) as number[]
    note(
      'phone',
      'picker rows',
      rows.every((one) => one >= 44),
      `${rows.join(', ')}px tall`,
    )
    if (shots !== null) await page.screenshot({ path: join(shots, 'pressed-phone-at.png') })
    await page.keyboard.press('Escape')
    await page.click('.th-root:last-child .th-says')
    note('phone', 'a message', (await where('main')) === 'main', `opened to ${await show()}`)
    await page.click('.threads-screen > .mh .back')
    note('phone', 'back', (await where('chan')) === 'chan', `back to ${await show()}`)
    await page.click('.threads-screen > .mh .back')
    note('phone', 'back again', (await where('side')) === 'side', `back to ${await show()}`)
    // Pressed, Threads is its channels every time, from another place and from inside it. Read
    // again, a page is where it was.
    const press = () =>
      ask(`[...document.querySelectorAll('body > .tabs a')]
      .find((one) => one.getAttribute('aria-label') === 'Threads').click()`)
    const inside = async () => {
      await page.click('.th-group a.th-group-hd >> nth=1')
      await where('chan')
    }
    await inside()
    await page.reload()
    await page.waitForSelector('.th-grid')
    note('phone', 'read again', (await where('chan')) === 'chan', `showing ${await show()}`)
    await press()
    note('phone', 'pressed inside', (await where('side')) === 'side', `showing ${await show()}`)
    await inside()
    await page.goto(`${origin}/?v=agents`)
    await page.waitForSelector('body > .tabs')
    await press()
    await page.waitForSelector('.th-grid')
    note('phone', 'pressed', (await where('side')) === 'side', `showing ${await show()}`)
    await page.goto(`${origin}/?v=threads`)
    await page.waitForSelector('.th-grid')
    note('phone', 'the bare address', (await where('side')) === 'side', `showing ${await show()}`)
    // A link names its thread: it wins, and ‹ goes up from it, not to where it was pressed.
    await page.goto(`${origin}/?v=threads&w=channel:general&at=topic:login`)
    await page.waitForSelector('.th-grid')
    note('phone', 'a link', (await where('main')) === 'main', `opened to ${await show()}`)
    await page.click('.threads-screen > .mh .back')
    note('phone', 'up from a link', (await where('chan')) === 'chan', `back to ${await show()}`)
    // Empty: a starter is words in the box, and nothing is sent.
    await page.goto(`${origin}/?v=threads&w=channel:ideas`)
    await page.click('.th-starts button')
    const typed = await ask(`document.querySelector('.th-chan .th-box textarea').value`)
    note('phone', 'a starter', `${typed}` !== '', `the box says: ${typed}`)
  } catch (problem) {
    if (shots !== null)
      await page.screenshot({ path: join(shots, 'pressed-phone-failed.png') }).catch(() => {})
    note('pressed', 'phone', false, said(problem))
  } finally {
    await context.close()
  }
}

/** Every shape Agents and Threads are compared at: the Duo with its hinge said (`duo-open`) and, as iOS has it, not. */
const BESIDE: readonly Size[] = [
  SIZES[0], // phone
  SIZES[1], // the Duo closed
  SIZES[5], // the Duo open, its browser saying nothing of two screens
  DUO_OPEN,
  SIZES[4], // the Duo open, upright
  { name: 'ipad', width: 1024, height: 768, touch: true, insets: [24, 0, 20, 0] },
  { name: 'ipad-wide', width: 1366, height: 1024, touch: true, insets: [24, 0, 20, 0] },
  SIZES[6], // desk
]
const BESIDE_LOOKS = [
  { name: 'agents', path: '/?v=agents&j=parcel-api', waits: '.side' },
  {
    name: 'agents-open',
    path: '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter',
    waits: '.pane .dock',
  },
  { name: 'threads', path: '/?v=threads&list=1', waits: '.th-group' },
  { name: 'threads-channel', path: '/?v=threads&w=channel:general', waits: '.th-root' },
  {
    name: 'threads-thread',
    path: '/?v=threads&w=channel:general&at=topic:login',
    waits: '.th-lines li',
  },
  {
    name: 'threads-empty',
    path: '/?v=threads&w=channel:ideas',
    waits: '.th-none:not([hidden])',
  },
] as const

/** Where the list ends, where the box ends and where what is under it begins, as drawn. */
const STANDS = `(() => {
  const seen = (what) => [...document.querySelectorAll(what)].find((one) => one.checkVisibility())
  const edge = (one, side) => one ? Math.round(one.getBoundingClientRect()[side]) : null
  const grip = seen('.grip-side')
  // What is under it: the orchestrator's strip or its line where one is, else the foot.
  const foot = seen('body > .tade') ?? seen('.footbar') ?? [...document.querySelectorAll('body > .tabs')]
    .find((one) => one.checkVisibility() && one.getBoundingClientRect().width > innerWidth / 2)
  return {
    list: edge(seen('.side, .th-side'), 'right'),
    pane: edge(seen('.pane:not(.screen-pane), .th-chan, .th-main'), 'left'),
    grip: grip ? edge(grip, 'left') + 4 : null,
    box: edge(seen('.th-field'), 'bottom'),
    foot: foot ? edge(foot, 'top') : null,
  }
})()`

/** Threads beside Agents at every shape: the same split, the same grip, and the box on the foot. */
async function beside(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of BESIDE)
    for (const dark of [false, true]) {
      const { context, page, fold, cdp } = await opened(made, state, size, dark)
      let agents: { list: number | null; grip: number | null } | null = null
      for (const look of BESIDE_LOOKS) {
        const where = `${look.name} @ ${size.name} ${dark ? 'dark' : 'light'}`
        try {
          await fold()
          await page.goto(origin + look.path)
          await page.waitForSelector(look.waits, { state: 'attached', timeout: 8_000 })
          await page.waitForTimeout(450)
          const stands = (await page.evaluate(STANDS)) as {
            [part in 'list' | 'pane' | 'grip' | 'box' | 'foot']: number | null
          }
          if (look.name === 'agents-open') agents = stands
          else if (look.name.startsWith('threads-')) {
            note(
              'splits as Agents',
              where,
              stands.list === agents?.list && stands.grip === agents?.grip,
              `list to ${stands.list}, grip at ${stands.grip}; Agents ${agents?.list}, ${agents?.grip}`,
            )
            if (stands.foot !== null && stands.box !== null)
              note(
                'box on the foot',
                where,
                stands.foot - stands.box <= 16,
                `${stands.foot - stands.box}px between them`,
              )
          }
          if (shots === null) continue
          await mkdir(shots, { recursive: true })
          const path = join(shots, `${size.name}-${dark ? 'dark' : 'light'}-${look.name}.png`)
          if (cdp === null) await page.screenshot({ path })
          else {
            const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
              data: string
            }
            await writeFile(path, Buffer.from(data, 'base64'))
          }
        } catch (problem) {
          note('drawn', where, false, said(problem))
        }
      }
      await context.close()
    }
}

/** Duo closed, its strip down the right, as Amir holds it. */
const DUO_CLOSED = {
  name: 'duo-closed',
  width: 466,
  height: 678,
  touch: true,
  insets: [0, 84, 34, 0],
} as const

/** A message that tags nobody: sent from a channel's box, then the thread and the channel's row in every state after. */
async function plain(made: Engine, origin: string, state: object): Promise<void> {
  for (const size of [SIZES[6], SIZES[0], DUO_CLOSED] as readonly Size[])
    for (const dark of [true, false]) {
      standing = 'thinking'
      started.length = 0
      asked.length = 0
      const { context, page } = await opened(made, state, size, dark)
      const at = `@ ${size.name} ${dark ? 'dark' : 'light'}`
      const shot = async (name: string) => {
        if (shots === null) return
        await mkdir(shots, { recursive: true })
        await page.screenshot({
          path: join(shots, `plain-${name}-${size.name}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      const words = (where: string) =>
        page.evaluate(
          `[...document.querySelectorAll(${JSON.stringify(where)})].filter((one) => one.checkVisibility()).map((one) => one.textContent).join(' | ')`,
        ) as Promise<string>
      try {
        await page.goto(`${origin}/?v=threads&w=channel:general`)
        await page.waitForSelector('.th-chan .th-box textarea:visible', { timeout: 8_000 })
        await page.click('.th-chan .th-box textarea')
        await page.keyboard.type(PLAIN_SAID)
        const goes = await soon(
          page,
          () => words('.th-chan .th-goes'),
          (now) => now.includes('To Tade'),
        )
        note('says who', at, goes.includes('To Tade'), goes)
        await shot('typed')
        await page.click('.th-chan .th-box .send')
        await page.waitForSelector('.th-main .th-ask:visible', { timeout: 8_000 })
        const sent = asked.find((one) => one.change === 'start')
        note(
          'asks by tagging nobody',
          at,
          sent?.text === PLAIN_SAID && String(sent?.to ?? '') === '',
          JSON.stringify(sent),
        )
        const key = started.at(-1)?.thread ?? ''
        for (const one of ['thinking', 'ahead', 'main', 'failed', 'answered'] as const) {
          standing = one
          const told = one === 'answered' ? 'goes out with the next release' : PLAIN_SAYS[one]
          await page.goto(`${origin}/?v=threads&w=channel:general&at=${key}`)
          const said = await soon(
            page,
            () => words('.th-main .th-lines'),
            (now) => now.includes(told),
          )
          note(`${one} in the thread`, at, said.includes(told), said)
          if (one === 'failed')
            note('to ask again', at, said.includes('Try again') && said.includes(WHY), said)
          await shot(`${one}-thread`)
          await page.goto(`${origin}/?v=threads&w=channel:general`)
          const row = one === 'answered' ? '1 reply' : told
          const roots = await soon(
            page,
            () => words('.th-chan .th-root'),
            (now) => now.includes(row),
          )
          note(`${one} in the channel`, at, roots.includes(row), roots)
          await shot(`${one}-channel`)
        }
      } catch (problem) {
        note('plain', at, false, said(problem))
      }
      await context.close()
    }
  standing = null
}

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-threads-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    if (process.argv.includes('--plain')) return await plain(made, origin, state)
    if (process.argv.includes('--beside')) return await beside(made, origin, state)
    if (process.argv.includes('--folds')) return await folds(made, origin, state)
    if (!process.argv.includes('--presses') && !process.argv.includes('--owned'))
      await looked(made, origin, state)
    if (!process.argv.includes('--presses') && !process.argv.includes('--owned'))
      await folds(made, origin, state)
    if (!process.argv.includes('--looks')) await owned(made, origin, state)
    if (!process.argv.includes('--looks') && !process.argv.includes('--owned'))
      await pressed(made, origin, state)
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('threads', '—', false, said(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
