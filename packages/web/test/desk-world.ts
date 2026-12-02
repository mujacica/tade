import type { AgentIn } from '../src/agent.ts'
import type { SnapshotInput, TaskIn } from '../src/input.ts'
import type { Snapshot } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { input, intake, NOW, plan, project, queued, reach, task } from './fixtures.ts'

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
    work('parcel-api', 'rate-limit-headers', 20, {
      state: 'queued',
      lane: 'none',
      queue: 'waiting',
      can: [
        { verb: 'queue', how: 'now' },
        { verb: 'park', how: 'now' },
      ],
    }),
  ]
}

export function deskInput(over: Partial<SnapshotInput> = {}): SnapshotInput {
  return input({
    projects: PROJECTS.map((name) => project({ name, title: '' })),
    tasks: deskTasks(),
    queue: [
      queued({
        task: 'parcel-api/rate-limit-headers',
        project: 'parcel-api',
        state: { kind: 'waiting', on: ['parcel-api/refill-limiter'] },
        waitsOn: [{ task: 'parcel-api/refill-limiter', why: 'both change src/limits.ts' }],
      }),
      ...['card-errors', 'empty-cart', 'image-sizes'].map((name) =>
        queued({
          task: `harbor-web/${name}`,
          project: 'harbor-web',
          state: { kind: 'ready' },
          waitsOn: [],
        }),
      ),
    ],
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
      { name: 'cellar', way: 'to', state: 'up', since: ago(600) },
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
        projects: projects.map((name) => project({ name, title: '' })),
        tasks,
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
