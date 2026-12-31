import type { DocumentIn } from '../src/documents.ts'
import type { QueueIn, SnapshotInput, TaskIn } from '../src/input.ts'
import { deskInput } from './desk-world.ts'
import { desk, NOW, project, queued, task } from './fixtures.ts'

// Queued work in every way it can stand, for the page of one piece of it
// (`queued-page.js`): what holds it, what is over, and what waits on it.

const ago = (minutes: number) => NOW - minutes * 60_000
const APP = 'harbor-app'
const API = 'parcel-api'

export const TOLD = `Merge the iPhone and the Mac app into one target, **without** a second copy of any screen.

1. Read \`App/Sources\` and \`Mac/Sources\`, and list what is in both.
2. Keep the iPhone's screen where the two differ, and write down what the Mac's did more.
3. Move the shared ones into \`Shared/\`, with one build setting for each platform.

## What must stay
- The Duo's two panes, closed and open.
- Every deep link: \`harbor://task/…\` opens the same screen on both.
- The menu bar's own window, which only the Mac has.

Build both, run the tests of both, and take a picture of each screen on each size before you say it is done. Say which screens you could not make the same, and why.`

const agent = (id: string, title: string, minutes: number, over: Partial<TaskIn> = {}): TaskIn =>
  task({
    id,
    project: id.split('/')[0] ?? '',
    title,
    intent: title,
    branch: `tade/${id.split('/')[1]}`,
    createdAt: ago(minutes + 60),
    movedAt: ago(minutes),
    since: ago(minutes),
    review: null,
    can: ['steer', 'stop', 'done'].map((verb) => ({ verb, how: 'now' as const })),
    cannot: [],
    ...over,
  })

const over = (id: string, title: string, minutes: number) =>
  agent(id, title, minutes, { state: 'merged', finished: true, lane: 'none' })

const AGENTS = [
  agent(`${APP}/threads-on-duo`, 'Threads on the Duo, closed and open', 14, {
    doing: { tool: 'Edit', about: 'App/Sources/ThreadsView.swift', at: ago(1), ok: null },
  }),
  agent(`${APP}/queued-page`, 'The page of a queued task', 41, {
    state: 'blocked',
    reason: { kind: 'clause', said: 'agent idle, waiting for input' },
  }),
  agent(`${APP}/push-tokens`, 'Push tokens that outlive a reinstall', 6, {
    state: 'blocked',
    question: true,
    reason: { kind: 'clause', said: 'keep the old token until the new one is heard?' },
  }),
  agent(`${APP}/mac-shortcuts`, 'Keyboard shortcuts on the Mac', 9, {
    state: 'failed',
    reason: { kind: 'clause', said: '2 tests are red' },
  }),
  over(`${APP}/one-palette`, 'One palette for both apps', 130),
  over(`${APP}/icons`, 'Line icons in place of glyphs', 300),
  over(`${APP}/rail`, 'The rail on the iPad', 1_500),
  over(`${APP}/live-feed`, 'The live feed', 1_700),
  agent(`${API}/cursor-paging`, 'Cursor paging on every list', 22, {
    doing: { tool: 'Bash', about: 'pnpm vitest run test/paging.test.ts', at: ago(1), ok: null },
  }),
  agent(`${APP}/error-plan`, 'Plan the error screens', 35, {
    finished: true,
    lane: 'none',
    state: 'merged',
    produces: { name: 'plan.md', written: true },
  }),
]

const wait = (name: string, why: string, minutes: number | null = null) => ({
  task: name.includes('/') ? name : `${APP}/${name}`,
  why,
  finishedAt: minutes === null ? null : ago(minutes),
})

interface Case {
  name: string
  title: string
  state: QueueIn['state']
  waitsOn?: QueueIn['waitsOn']
  more?: Partial<QueueIn>
  task?: Partial<TaskIn>
}
const on = (...names: string[]) => ({
  kind: 'waiting' as const,
  on: names.map((name) => (name.includes('/') ? name : `${APP}/${name}`)),
})

/** Every case, by the last part of its task's id. */
export const CASES: Case[] = [
  {
    name: 'one-wait',
    title: 'Threads in the menu bar',
    state: on('threads-on-duo'),
    waitsOn: [wait('threads-on-duo', 'it draws the same rows')],
  },
  {
    name: 'six-waits',
    title: 'Merge the iPhone and Mac apps into one target, with one copy of every screen',
    state: on('threads-on-duo', 'queued-page', 'push-tokens', 'mac-shortcuts'),
    waitsOn: [
      wait('one-palette', 'the colours move into Shared first', 130),
      wait('threads-on-duo', 'both change ThreadsView.swift'),
      wait('queued-page', 'the new page is one of the screens to merge'),
      wait('icons', 'both change the asset catalogue', 300),
      wait('push-tokens', 'it changes how the app starts, which the merge moves'),
      wait('mac-shortcuts', 'the Mac target has to be green before it goes'),
    ],
    more: { needs: ['os-macos', 'xcode'], notBefore: NOW + 5 * 3_600_000 },
  },
  {
    name: 'other-project',
    title: 'Load the next page of deliveries as you scroll',
    state: on(`${API}/cursor-paging`),
    waitsOn: [wait(`${API}/cursor-paging`, 'it asks for the cursor that adds')],
  },
  {
    name: 'approval',
    title: 'Build the error screens',
    state: { ...on('error-plan'), approval: [`${APP}/error-plan`] },
    waitsOn: [wait('error-plan', 'it builds what the plan says', 35)],
  },
  {
    name: 'a-time',
    title: 'Nightly build',
    state: { kind: 'scheduled', at: NOW + 11 * 3_600_000 },
  },
  {
    name: 'a-label',
    title: 'Record the Mac walkthrough',
    state: {
      kind: 'held',
      on: null,
      because:
        'it needs os-macos, xcode, and vps is not labelled xcode: put it on a machine that is (tade_servers lists each machine’s labels)',
      changed: null,
      by: [],
    },
    more: { needs: ['os-macos', 'xcode'] },
  },
  {
    name: 'held',
    title: 'Release notes for 2.4',
    state: {
      kind: 'held',
      on: `${APP}/mac-shortcuts`,
      because: `${APP}/mac-shortcuts failed`,
      changed: null,
      by: [],
    },
    waitsOn: [
      wait('mac-shortcuts', 'the notes list them'),
      wait('one-palette', 'and the new colours', 130),
      wait('icons', '', 300),
      wait('rail', 'the iPad is new in 2.4', 1_500),
      wait('live-feed', '', 1_700),
    ],
  },
  {
    name: 'paused',
    title: 'Trim the app’s size',
    state: { kind: 'paused', all: false, parked: false },
  },
  {
    name: 'parked',
    title: 'Try the new list on watchOS',
    state: { kind: 'paused', all: false, parked: true },
    task: { parked: true },
  },
  { name: 'next', title: 'Dark mode in the widgets', state: { kind: 'ready' } },
  {
    name: 'chain',
    title: 'One set of tokens for both apps',
    state: on('threads-on-duo'),
    waitsOn: [
      wait('threads-on-duo', 'it still adds colours of its own'),
      wait('one-palette', 'the names come from there', 130),
    ],
  },
  {
    name: 'chain-second',
    title: 'Tokens in the widgets',
    state: on('chain'),
    waitsOn: [wait('chain', 'it reads the same tokens')],
  },
  {
    name: 'chain-last',
    title: 'Pictures of every widget',
    state: on('chain', 'chain-second', 'next'),
    waitsOn: [
      wait('chain', ''),
      wait('chain-second', 'they show the new colours'),
      wait('next', 'and dark mode'),
    ],
  },
]

export const queuedRows = (): QueueIn[] =>
  CASES.map((one, place) =>
    queued({
      task: `${APP}/${one.name}`,
      project: APP,
      place,
      state: one.state,
      waitsOn: one.waitsOn ?? [],
      rev: `w${one.name}`,
      runs: { size: 'large', model: 'anthropic/claude-opus-5-5' },
      ...one.more,
    }),
  )

export const queuedTasks = (): TaskIn[] => [
  ...AGENTS,
  ...CASES.map((one, at) =>
    agent(`${APP}/${one.name}`, one.title, 20 + at, {
      state: one.task?.parked ? 'parked' : 'queued',
      lane: 'none',
      agents: 0,
      starts: 0,
      ran: null,
      model: null,
      since: null,
      intent: one.title,
      origin:
        at % 2 === 0
          ? { kind: 'you', name: 'you' }
          : { kind: 'orchestrator', name: 'orchestrator' },
      queue: one.state.kind,
      can: ['queue', 'place', 'park', 'remove'].map((verb) => ({ verb, how: 'now' as const })),
      ...one.task,
    } as Partial<TaskIn>),
  ),
]

/** What `approval` waits for you to approve. */
const PLAN: DocumentIn = {
  task: `${APP}/error-plan`,
  name: 'plan.md',
  at: ago(35),
  state: 'written',
  bytes: 4_200,
  asked: 'Is this the right set of screens?',
  summary: 'Six error screens, and what each says',
  finished: true,
  followed: [],
  decided: null,
}

export function queuedInput(over: Partial<SnapshotInput> = {}): SnapshotInput {
  const quiet = desk({
    limit: 3,
    running: 3,
    queue: { paused: null, changes: 0 },
    clocks: [],
    finished: [],
  })
  return deskInput({
    projects: [
      project({ name: APP, title: '', desk: { ...quiet, documents: [PLAN] } }),
      project({ name: API, title: '', desk: quiet }),
    ],
    tasks: queuedTasks(),
    queue: queuedRows(),
    intake: [],
    ...over,
  })
}
