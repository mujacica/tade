import type { AgentIn } from '../src/agent.ts'
import type { DeskIn } from '../src/desk.ts'
import type { QueueIn, SnapshotInput, TaskIn } from '../src/input.ts'
import type { Snapshot } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import {
  checkRun,
  checkTree,
  clock,
  desk,
  input,
  intake,
  NOW,
  plan,
  project,
  queued,
  reach,
  spend,
  task,
} from './fixtures.ts'

// A made-up world for the Desk (`/next`): ten projects, three machines, and work
// in every state at once, so a picture of the page and a measure of what it
// costs are both of a busy day. Every name and word in it is invented.

const ago = (minutes: number) => NOW - minutes * 60_000

const PROJECTS = [
  'parcel-api',
  'fieldnotes-ios',
  'lumen-cli',
  'atlas-docs',
  'harbor-web',
  'tally-billing',
  'kestrel-etl',
  'pantry-app',
  'signal-bot',
  'orbit-infra',
]

const YES = ['park', 'steer', 'done', 'stop'].map((verb) => ({ verb, how: 'now' as const }))

function work(project: string, name: string, minutes: number, over: Partial<TaskIn> = {}): TaskIn {
  return task({
    id: `${project}/${name}`,
    project,
    title: name,
    intent: `Please look at ${name.replaceAll('-', ' ')} and fix what you find.`,
    branch: `tade/${name}`,
    createdAt: ago(minutes + 30),
    movedAt: ago(minutes),
    review: null,
    can: YES,
    cannot: [],
    ...over,
  })
}

const asks = (project: string, name: string, minutes: number, command: string, notShown = 0) =>
  work(project, name, minutes, {
    state: 'blocked',
    reason: { kind: 'approval', tool: 'Bash', also: 0 },
    approval: {
      id: `req_${name}`,
      tool: 'Bash',
      sinceAt: ago(minutes),
      command: notShown > 0 ? command.repeat(400) : command,
    },
    can: [{ verb: 'answer', how: 'now' }, ...YES],
  })

const doing = (tool: string, about: string) => ({ tool, about, at: ago(1), ok: null })

/** The work on the machine that answers the page. */
export function deskTasks(): TaskIn[] {
  return [
    asks('parcel-api', 'webhook-retries', 3, 'npm install undici@8'),
    asks(
      'orbit-infra',
      'cert-renewal',
      5,
      'terraform plan \\\n  -out next.plan \\\n  -var-file=envs/production/europe-west1/certificates.tfvars \\\n  -target=module.certificates.google_certificate_manager_certificate.default',
    ),
    work('fieldnotes-ios', 'camera-crash', 7, {
      state: 'blocked',
      question: true,
      reason: { kind: 'clause', said: 'which iOS versions should the fix support?' },
    }),
    work('lumen-cli', 'windows-ci', 9, {
      state: 'failed',
      reason: { kind: 'clause', said: '2 tests are red on Windows' },
    }),
    work('tally-billing', 'refund-emails', 12, {
      state: 'review',
      finished: true,
      reason: { kind: 'clause', said: 'ready to merge' },
      review: { state: 'open', url: 'https://example.invalid/pull/412' },
    }),
    work('parcel-api', 'refill-limiter', 14, {
      doing: doing('Bash', 'pnpm vitest run test/limiter.test.ts'),
    }),
    work('harbor-web', 'checkout-form', 31, { doing: doing('Edit', 'src/checkout/Address.tsx') }),
    work('fieldnotes-ios', 'offline-sync', 48, {
      doing: doing('Read', 'Sources/Sync/Queue.swift'),
    }),
    work('lumen-cli', 'shell-completions', 22, { stalled: true }),
    work('kestrel-etl', 'late-rows', 64, {
      state: 'blocked',
      reason: { kind: 'clause', said: 'agent idle, waiting for input' },
    }),
    work('signal-bot', 'emoji-fix', 46, { state: 'merged', finished: true, lane: 'none' }),
    work('pantry-app', 'scan-speed', 160, { state: 'merged', finished: true, lane: 'none' }),
    work('parcel-api', 'audit-log-export', 1_500, {
      state: 'parked',
      parked: true,
      lane: 'none',
      reason: { kind: 'clause', said: 'set aside' },
    }),
    ...deskQueue().map((one, at) => {
      const [of = '', name = ''] = one.task.split('/')
      const { state } = one
      return work(of, name, 20 + at, {
        state: 'queued',
        lane: 'none',
        agents: 0,
        queue: state.kind,
        parked: state.kind === 'paused' && state.parked,
        can: ['queue', 'place', 'park', 'remove'].map((verb) => ({ verb, how: 'now' as const })),
      })
    }),
  ]
}

/** Every queue there is: one with each reason to wait, one that is full, one that is paused. */
export function deskQueue(): QueueIn[] {
  const of = (project: string, rows: (Partial<QueueIn> & { name: string })[]) =>
    rows.map(({ name, ...over }, place) =>
      queued({ task: `${project}/${name}`, project, place, waitsOn: [], ...over }),
    )
  return [
    ...of('parcel-api', [
      {
        name: 'rate-limit-headers',
        state: { kind: 'waiting', on: ['parcel-api/refill-limiter'] },
        waitsOn: [{ task: 'parcel-api/refill-limiter', why: 'both change src/limits.ts' }],
      },
      { name: 'idempotency-keys-on-every-write', state: { kind: 'ready' } },
      {
        name: 'error-bodies',
        state: {
          kind: 'waiting',
          on: ['parcel-api/error-format-plan'],
          approval: ['parcel-api/error-format-plan'],
        },
        waitsOn: [{ task: 'parcel-api/error-format-plan', why: 'it builds what the plan says' }],
      },
      { name: 'nightly-export', state: { kind: 'scheduled', at: NOW + 11 * 3_600_000 } },
      { name: 'old-sdk', state: { kind: 'paused', all: false, parked: true } },
      {
        name: 'bulk-refunds',
        state: {
          kind: 'held',
          on: null,
          because: 'webhook-retries changed src/refunds.ts, which this was going to change',
          changed: null,
          by: [],
        },
      },
    ]),
    ...of(
      'harbor-web',
      ['card-errors', 'empty-cart', 'image-sizes'].map((name) => ({
        name,
        state: { kind: 'ready' as const },
      })),
    ),
    ...of('tally-billing', [
      { name: 'invoice-totals', state: { kind: 'paused', all: true, parked: false } },
      { name: 'dunning-copy', state: { kind: 'paused', all: false, parked: false } },
    ]),
  ]
}

/** What one project says of itself past its tasks. */
function factsOf(name: string): DeskIn {
  const quiet: Partial<DeskIn> = {
    branch: null,
    limit: null,
    running: 0,
    today: { ...spend(0), usdOnPlan: 0, hasCost: false },
    week: { ...spend(0), usdOnPlan: 0, hasCost: false },
    finished: [],
    queue: { paused: null, changes: 0 },
    clocks: [],
  }
  if (name === 'parcel-api') {
    return desk({
      ...quiet,
      branch: { name: 'main', head: '4be19c0', dirty: 6, ahead: 2, base: 'origin/main' },
      limit: 3,
      running: 2,
      today: spend(6.4),
      week: spend(41.2),
      finished: [
        { task: 'parcel-api/retry-jitter', at: ago(95), by: 'its agent' },
        { task: 'parcel-api/docs-links', at: ago(210), by: 'you' },
      ],
      clocks: [
        clock({ id: 'nightly', name: 'Nightly dependency look', last: null }),
        clock({
          id: 'errors',
          kind: 'watch',
          name: 'New errors',
          when: 'every hour',
          does: 'looks for new errors, and proposes work on what it finds to Tade',
          next: ago(-25),
          last: { at: ago(35), failed: true },
        }),
        clock({
          id: 'reviews',
          kind: 'watch',
          name: 'Reviews with a comment that nobody answered',
          when: 'every 10 minutes',
          does: 'proposes an agent to Tade',
          paused: true,
          turned: { by: 'you', at: ago(300) },
          times: 1,
        }),
      ],
    })
  }
  if (name === 'harbor-web') {
    return desk({
      ...quiet,
      branch: { name: 'main', head: '90aa1f2', dirty: 0, ahead: 0, base: 'origin/main' },
      limit: 1,
      running: 1,
      today: spend(2.1),
      week: spend(18),
    })
  }
  if (name === 'tally-billing') {
    return desk({
      ...quiet,
      today: null,
      week: null,
      queue: { paused: { by: 'you', at: ago(78), everywhere: false }, changes: 1 },
    })
  }
  return desk(quiet)
}

/** Each project's own checks in its checkout: one green, one red, the rest never run. */
function checksIn() {
  const run = (check: string, minute: number, over = {}) =>
    checkRun({ check, minute, by: null, ...over })
  return [
    checkTree({
      project: 'parcel-api',
      runs: [run('types', 200), run('lint', 201, { ms: 4_000 }), run('tests', 202)],
    }),
    checkTree({
      project: 'harbor-web',
      runs: [run('types', 180), run('tests', 190), run('tests', 240, { state: 'failed' })],
    }),
  ]
}

export function deskInput(over: Partial<SnapshotInput> = {}): SnapshotInput {
  return input({
    projects: PROJECTS.map((name) => project({ name, title: '', desk: factsOf(name) })),
    tasks: deskTasks(),
    queue: deskQueue(),
    checks: checksIn(),
    intake: [
      intake({
        project: 'harbor-web',
        title: 'Export button does nothing on Safari',
        because: 'parked, waiting for a person to approve it',
        tasks: [],
        work: [],
      }),
    ],
    plans: [
      plan({
        account: 'work',
        windows: [
          { label: '5 hours', used: 62, resetsAt: NOW + 2 * 3_600_000 },
          { label: 'week', used: 38, resetsAt: NOW + 3 * 86_400_000 },
        ],
      }),
      plan({ harness: 'codex', account: null, windows: [], cannotTell: 'codex was not asked yet' }),
    ],
    machines: [
      { name: 'cellar', way: 'to', state: 'up', since: ago(600), answers: true },
      { name: 'attic', way: 'from', state: 'asleep', since: ago(90) },
    ],
    ...over,
  })
}

/** What another machine last told this one, as the page is handed it. */
export function deskCopies(): { machine: string; snapshot: Snapshot }[] {
  const of = (tasks: TaskIn[], projects: string[]) =>
    projector(
      input({
        reach: reach(),
        projects: projects.map((name) =>
          project({ name, title: '', desk: factsOf(`${name} there`) }),
        ),
        tasks,
        checks: [],
        queue: [],
        intake: [],
        plans: [],
        machines: [],
      }),
      NOW,
    ).snapshot()
  return [
    {
      machine: 'cellar',
      snapshot: of(
        [
          asks('tally-billing', 'tax-rounding', 16, 'psql -f migrations/0042_round.sql'),
          work('atlas-docs', 'search-index', 5, { doing: doing('Bash', 'pnpm build:index') }),
        ],
        ['tally-billing', 'atlas-docs'],
      ),
    },
    {
      machine: 'attic',
      snapshot: of([work('kestrel-etl', 'dedupe-orders', 200)], ['kestrel-etl']),
    },
  ]
}

/** A conversation with every kind of turn in it, long enough to scroll. */
export function deskAgent(): AgentIn {
  const at = (s: number) => ago(40) + s * 1_000
  const call = (id: string, tool: string, about: string, ok: boolean, s: number) =>
    ({
      kind: 'tool',
      id,
      tool,
      input: { command: about },
      ok,
      result: ok ? 'Tests 48 passed (48)' : 'expected 3 to be 2',
      at: at(s),
    }) as const
  return {
    activity: [],
    earlier: null,
    lane: { kind: 'none', why: 'no agent' },
    conversation: {
      kind: 'read',
      rev: '1',
      before: '2048',
      turns: [
        {
          kind: 'sent',
          text: 'Webhooks that fail are retried with an empty body. Find out why and fix it.',
          at: at(0),
        },
        call('t1', 'Read', 'src/webhooks/retry.ts', true, 4),
        call('t2', 'Bash', 'pnpm vitest run test/retry.test.ts', false, 9),
        call(
          't3',
          'Bash',
          'node --inspect-brk node_modules/vitest/vitest.mjs run test/retry.test.ts --reporter=verbose',
          true,
          30,
        ),
        {
          kind: 'reply',
          text: 'The first retry sends an empty body. I can repeat it every time.\n\n| Try | Body sent |\n|---|---|\n| 1 | 312 bytes |\n| 2 | 0 bytes |\n\nThe body is a stream, and a stream is read **once**:\n\n```ts\nawait fetch(url, { method: "POST", body: request.body, duplex: "half", headers: copiedHeadersOf(request) })\n```',
          at: at(40),
        },
        { kind: 'sent', text: 'Can you keep the change small?', at: at(60) },
        call('t4', 'Edit', 'src/webhooks/retry.ts', true, 70),
        {
          kind: 'reply',
          text: 'Yes. The built-in fetch cannot send a half-read body again, and `undici` 8 can:\n\n1. Keep the body in memory, as it is under 1 MB.\n2. Send the same bytes on every try.\n3. Add a test that fails without this.\n\nI need to add one package for that.',
          at: at(90),
        },
      ],
    },
    known: [],
  }
}
