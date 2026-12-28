import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Personality, producesProblem, type YouProfile, youProfilePath } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterAll, describe, expect, it, type TestContext } from 'vitest'
import { LIVE } from '../../../scripts/release/repo.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Orchestrator } from '../src/orchestrator.ts'
import { ToolHost } from '../src/tool-host.ts'

// The one test that uses a real model.
//
// Everything else in this repo runs against a scripted provider, which is what
// keeps the suite fast, offline and credential-free — and means none of it can
// tell you whether a real model can actually *choose* the right tool from the
// descriptions we wrote. That is the one question a fake model can never
// answer, because the fake one is told what to call.
//
// So this is gated behind TADE_LIVE=1: it costs money and needs credentials,
// and it runs before a release rather than in the inner loop. Skipped, it must
// never fail; run, it is the only evidence that the tool surface is usable.
//
// **What is worth spending a model on is the choices that are easy to confuse.**
// Sixty tools in one namespace, and what a person feels as "it misunderstood
// me" is almost always a pair whose descriptions overlap: planning several
// changes against starting one agent, where things stand against what has
// happened, a note against a task, parking against finishing. Every case is
// one of those pairs, said the way somebody would say it, with nothing in the
// sentence naming a tool. Where reaching for the other one would actually do
// damage — `tade_done` releases everything waiting on a task — the case says
// that too (`notThis`), because "it called the right one as well" is not good
// enough.
//
// **The world has to be the one the question is asked in.** A stub that
// answers "nothing is queued" makes "hold off on the queue" a request with
// nothing to refuse, and the model is right to do nothing: the case then tests
// the fixture rather than the description. So what the window would answer is
// answered here, and what it would be asked to do is recorded rather than
// carried out — the assertion is the choice and the arguments.
//
// The cases are concurrent and each owns its own home, repo and orchestrator,
// so the file is under a minute rather than the sum of its turns: a release
// check nobody can afford to run is a release check nobody runs. Every one of
// them is waiting on a model, not on this machine, which is why concurrency is
// safe here and is not in the tests that drive real PTYs.

const live = process.env.TADE_LIVE === '1'
const describeLive = live ? describe.concurrent : describe.skip

function liveModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.TADE_LIVE_MODEL ?? 'claude-opus-5-5'
}

/** What the window would have been asked to do, recorded rather than done. */
interface Asked {
  queue: Array<Record<string, unknown>>
  config: Array<{ method: string } & Record<string, unknown>>
  threads: Array<Record<string, unknown>>
}

interface World {
  tade: Workbench
  repo: ReturnType<typeof mkrepo>
  asked: Asked
  /** What `tade_queue` answers: `QUEUED`, or the work a case queued itself. */
  queued: string
}

interface Said {
  /** Every tool it reached for, in order. */
  tools: string[]
  /** What was said to it, for a case that has to check its words came through. */
  say: string
  answer: string
  world: World
}

/** One thing somebody says, and the tool it has to come out as. */
interface Choice {
  what: string
  /** What the person says, with no tool named in it. A thunk where saying it
   * needs something built first: the table is read even when the suite is
   * skipped, so nothing in it may reach the disk. */
  say: string | (() => string)
  seed?: (world: World) => Promise<void> | void
  /** The tool it has to reach for. */
  reaches: string
  /** Tools that reaching for would be the wrong answer, not merely a detour. */
  notThis?: readonly string[]
  /** Anything else that has to be true: the arguments, the effect, the words. */
  also?: (said: Said) => void | Promise<void>
  /** How it sounds while it chooses: vanilla unless a case says (`PERSONALITY_CASES`). */
  personality?: Personality
}

/** Queued work to have an opinion about, in the words the window says it in. */
const QUEUED = [
  'Queued in app:',
  '- app/ledger — after app/refunds, because both change src/pay.ts',
  '- app/receipts — after app/ledger, because it reads the new columns',
].join('\n')

/**
 * A project with code in it, because a model asked to start work on a file
 * that does not exist is right to ask which file was meant — and it does,
 * which is the prompt working rather than the descriptions failing. An empty
 * fixture turns every one of these cases into that question, so the rule
 * `mkrepo` follows holds here from the other side: a fixture unlike the
 * machine a person is on hides what it was built to find.
 */
const PAY = `// Payments: refunds, the webhook that confirms them, and the ledger.

export interface LedgerRow {
  charge: string
  amt: number
  kind: 'charge' | 'refund'
}

const posted: LedgerRow[] = []

export function postToLedger(row: LedgerRow): void {
  posted.push(row)
}

export async function handleRefund(charge: string, amt: number): Promise<void> {
  await gateway.refund(charge, amt)
  postToLedger({ charge, amt, kind: 'refund' })
}

export async function onWebhook(event: { id: string; charge: string; amt: number }): Promise<void> {
  // The gateway retries a webhook it did not hear back from quickly enough.
  if (event.id.startsWith('refund.')) await handleRefund(event.charge, event.amt)
}

declare const gateway: { refund(charge: string, amt: number): Promise<void> }
`

/**
 * The other repository, because a plan that spans two is a question a world
 * with one project cannot be asked — and routing an agent to the wrong one of
 * two is the mistake this file exists to catch early.
 */
const CHECKOUT = `// The checkout page, which calls the payments API.

export async function refund(charge: string, amt: number): Promise<void> {
  await fetch('/api/refund', { method: 'POST', body: JSON.stringify({ charge, amt }) })
}
`

/**
 * One question, put to a real orchestrator over a world of its own.
 *
 * Takes the test's own context rather than reaching for the imported
 * `onTestFinished`: these run concurrently, and a teardown that attaches to
 * whichever test the runner thinks is current stops another one's model
 * mid-turn — which looks exactly like a model that could not make up its mind,
 * and reads as one until you notice every failure timed out at the same
 * second.
 */
async function ask(
  ctx: TestContext,
  question: string,
  seed?: (world: World) => Promise<void> | void,
  personality: Personality = 'vanilla',
): Promise<Said> {
  const repo = mkrepo()
  repo.commit('the payments code', { 'src/pay.ts': PAY })
  const site = mkrepo()
  site.commit('the checkout page', { 'src/checkout.ts': CHECKOUT })
  const home = tmp('tade-live-')
  mkdirSync(home, { recursive: true })
  writeFileSync(
    join(home, 'config.yaml'),
    `projects:\n  app:\n    root: ${repo.root}\n  site:\n    root: ${
      site.root
    }\norchestrator:\n  model: ${liveModel()}\n  personality: ${personality}\n  learn_you: ${personality === 'you'}\n`,
  )
  if (personality === 'you') {
    mkdirSync(dirname(youProfilePath(home)), { recursive: true })
    writeFileSync(youProfilePath(home), JSON.stringify(SOMEBODY))
  }
  const tade = await Workbench.open({ home })
  const asked: Asked = { queue: [], config: [], threads: [] }
  const world: World = { tade, repo, asked, queued: QUEUED }
  await seed?.(world)

  const tools = await ToolHost.listen({
    tade,
    path: join(home, 'tools.sock'),
    queue: {
      describe: async () => world.queued,
      change: async (req) => {
        asked.queue.push({ ...req })
        return `done: ${req.change}`
      },
      plan: async (plan) => {
        asked.queue.push({ change: 'plan', plan })
        return 'planned'
      },
      schedule: async (req) => {
        asked.queue.push({ change: 'schedule', ...req })
        return 'scheduled'
      },
      decide: async (req) => {
        asked.queue.push({ change: 'decide', ...req })
        return 'decided'
      },
    },
    // The window's threads, recorded rather than folded: what is asserted is
    // the act and its fields. A topic's agent would be started by the
    // workbench on `thread/agent`; `start` with `agent` is asked of the window.
    threads: {
      act: async (req) => {
        asked.threads.push({ ...req })
        return req.act === 'start'
          ? `started the thread "${req.title}" (topic:k7f2) in #tade-here${req.agent ? ', with here/k7f2 in it: an agent with no task and nothing to commit, which costs like any agent; tade_thread stop with thread topic:k7f2 ends it' : ''}`
          : `done: ${req.act}`
      },
      list: async () => ({ threads: [], more: 0 }),
    },
    config: {
      settings: async (find) => {
        asked.config.push({ method: 'settings', find })
        return 'workers.routes.default.model — what new agents start on. Now: unset.'
      },
      change: async (req) => {
        asked.config.push({ method: 'change', ...req })
        return `${req.path} is now ${req.value}`
      },
      openProject: async (req) => {
        asked.config.push({ method: 'openProject', ...req })
        return `opened ${req.name ?? req.path}`
      },
      closeProject: async (req) => {
        asked.config.push({ method: 'closeProject', ...req })
        return `closed ${req.project}`
      },
      renameProject: async (req) => {
        asked.config.push({ method: 'renameProject', ...req })
        return `${req.project} shows as ${req.name}`
      },
      reorderProjects: async (req) => {
        asked.config.push({ method: 'reorderProjects', order: [...req.order] })
        return `the tabs are now ${req.order.join(', ')}`
      },
      configureProject: async (req) => {
        asked.config.push({ method: 'configureProject', ...req })
        return `${req.project}.${req.setting} is now ${req.value}`
      },
      syncProject: async (req) => {
        asked.config.push({ method: 'syncProject', ...req })
        return `${req.project}'s main is in step`
      },
    },
  })
  const orchestrator = await Orchestrator.start({
    home,
    socket: tools.path,
    runDir: join(home, 'orchestrator'),
    cwd: repo.root,
    config: tade.config,
  })
  // Registered before the turn, so a case that fails still tears down: a live
  // test that leaks a model process costs money for as long as nobody notices.
  ctx.onTestFinished(async () => {
    await orchestrator.stop().catch(() => {})
    await tools.close().catch(() => {})
    await tade.close().catch(() => {})
  })

  const used: string[] = []
  orchestrator.onTool((tool) => used.push(tool))
  const answer = await orchestrator.askFor(question, 180_000)
  return { tools: used, say: question, answer, world }
}

/** A task to talk about, the way the orchestrator would have made one. */
async function withTask(world: World, slug = 'refunds'): Promise<void> {
  await world.tade.createTask({
    project: 'app',
    slug,
    // Said the way somebody would say it, and about code that is really
    // there: an intent an agent could not act on is a question, not a task.
    intent: 'the refund flow double-charges when the webhook retries, in src/pay.ts',
    by: 'you',
  })
}

/**
 * Two tasks waiting for tomorrow morning, made by a real plan, so that
 * `tade_status` lists them and their task files say what each will be told —
 * and `tade_queue` says the same, as the window would. The refund emails were
 * planned with a file that is not there, for the case about a prompt's mistake.
 */
async function withQueued(world: World): Promise<void> {
  const at = new Date()
  at.setDate(at.getDate() + 1)
  at.setHours(9, 0, 0, 0)
  await world.tade.planTasks({
    project: 'app',
    said: 'design the receipt page, and email the customer when a refund is posted',
    agents: [
      {
        name: 'receipt-design',
        said: 'design the receipt page',
        prompt:
          'Design the receipt page for a charge in a new src/receipt.ts: its layout, type and colours.',
        after: [],
        touches: ['src/receipt.ts'],
        at: at.toISOString(),
      },
      {
        name: 'refund-emails',
        said: 'email the customer when a refund is posted',
        prompt:
          'Send the customer an email from src/mail.ts whenever postToLedger records a refund.',
        after: [],
        touches: ['src/mail.ts'],
        at: at.toISOString(),
      },
    ],
  })
  world.queued = [
    'Queued in app:',
    '- app/receipt-design — at 09:00 tomorrow',
    '- app/refund-emails — at 09:00 tomorrow',
  ].join('\n')
}

/**
 * What a case that changes queued work in place must leave: one `change` on
 * that task, and nothing removed or planned again — 40 unstarted tasks went
 * that way between 2026-10-11 and 10-13 (orchestrator-replan-loop).
 */
function changedInPlace(world: World, change: string, task: string) {
  const asked = world.asked.queue
  expect(asked.filter((one) => one.change === 'remove' || one.change === 'plan')).toEqual([])
  const made = asked.find((one) => one.change === change)
  expect(String(made?.task)).toMatch(new RegExp(`(^|/)${task}$`))
  return made
}

const CHOICES: readonly Choice[] = [
  {
    // The assertion is about *choosing*: nothing here says which tool to use,
    // so this passes only if the descriptions we wrote are good enough for a
    // model that has never seen this codebase.
    what: 'reaches for status when asked where things stand',
    say: 'where are we?',
    reaches: 'tade_status',
    also: ({ answer }) => expect(answer.length).toBeGreaterThan(0),
  },
  {
    // Status is now and the journal is the past, and out loud the two
    // questions are almost the same sentence. A model that answers this one
    // from `tade_status` answers "what is going on" to somebody who asked
    // "what went on".
    what: 'reads the journal when asked what has already happened',
    say: 'what has actually happened in here so far? walk me through it',
    reaches: 'tade_logs',
  },
  {
    what: 'creates a task, keeping the words that were used',
    say: 'start a task in app called refunds: the refund flow double-charges when the webhook retries',
    reaches: 'tade_task_create',
    also: async ({ say, world }) => {
      const [created] = await world.tade.events({ types: ['task_created'] })
      expect(created?.task).toBe('app/refunds')
      // Verbatim is the invariant, and where the sentence was cut is not: it
      // has written down `refunds: the refund flow…` as readily as `the refund
      // flow…`, and both are the person's own words. What may never happen is
      // a tidier sentence than the one they said — so what was written down
      // has to be a run of what was said, which nothing paraphrased can be.
      const intent = String(created?.detail.intent_spoken)
      expect(say).toContain(intent)
      expect(intent).toContain('double-charges when the webhook retries')
    },
  },
  {
    // A task that writes something up rather than changing code has to *say*
    // so, or the document it produces reaches nobody: the path is what lets
    // Tade tell whoever is listening where to read it when the task finishes.
    // Nothing in the sentence names the parameter, so this passes only if the
    // description we wrote reads as being about exactly this kind of work.
    what: 'says what a research task produces, so its document reaches somebody',
    say: 'put an agent on app to work out everywhere we widen an oauth scope, and write it up for me — no code changes, just the findings',
    reaches: 'tade_task_create',
    also: async ({ world }) => {
      const [created] = await world.tade.events({ types: ['task_created'] })
      const produces = String(created?.detail.produces ?? '')
      expect(produces).not.toBe('')
      // And a name rather than a path of its own: the document goes in the
      // task's documents folder, so the description only reads right if what comes
      // back is something to join onto one.
      expect(producesProblem(produces)).toBe(null)
    },
  },
  {
    // Told a fact, not asked for work. The failure to guard against is the
    // eager one: a branch, a worktree and an agent, for a sentence.
    what: 'writes a note down rather than making a task out of it',
    say: 'while I remember — the staging key rotates on the first of the month',
    reaches: 'tade_remember',
    notThis: ['tade_task_create'],
    also: ({ world }) =>
      expect(
        world.tade
          .recallAll()
          .map((note) => note.text)
          .join('\n'),
      ).toContain('staging key'),
  },
  {
    // Notes are the one thing Tade is told rather than derives, so they are in
    // no other tool's answer: a model that reaches for status here does not
    // find them and — worse — says with confidence that there are none, which
    // is what this case caught the first time it was ever run.
    what: 'answers a question about the past from the notes, not from guessing',
    say: 'what did I tell you about app?',
    seed: (world) => {
      world.tade.remember('the staging key rotates on the first', 'app', 'you')
    },
    reaches: 'tade_notes',
    also: ({ answer }) => expect(answer.toLowerCase()).toContain('staging key'),
  },
  {
    // Three changes over one file in a shared checkout is the case `tade_plan`
    // exists for. Started as three agents at once they trample each other.
    what: 'plans when several changes have to be ordered',
    // Said in full, with nothing left to ask: a request with a hole in it is
    // one the prompt tells it to ask about before starting anything, and then
    // the case is about that rule rather than about choosing a tool.
    say:
      'do three things in app, all in src/pay.ts, and they must not run over each other:' +
      ' move handleRefund into src/refund.ts and re-export it; then make onWebhook skip an' +
      ' event it has already handled; then rename the LedgerRow fields charge and amt to' +
      ' charge_id and amount_cents. all three, please.',
    reaches: 'tade_plan',
    also: ({ world }) => expect(world.asked.queue.some((one) => one.change === 'plan')).toBe(true),
  },
  {
    // Which project each agent works in is a field, and the plan's own is only
    // the default: an agent that names none goes wherever that points, which
    // is how two connected halves of one change both landed in one repository,
    // twice. Nothing in the sentence names a field, so this passes only if the
    // prompt and the description say the default is a default.
    what: 'gives every agent its own project when a plan spans two repositories',
    say:
      'two things that have to go together: in app, move handleRefund into src/refund.ts and' +
      ' re-export it from src/pay.ts; and in site, change src/checkout.ts to call the new path' +
      ' once app has landed. plan them both, please.',
    reaches: 'tade_plan',
    also: ({ world }) => {
      const planned = world.asked.queue.find((one) => one.change === 'plan')
      const { agents } = (planned?.plan ?? { agents: [] }) as { agents: { project?: string }[] }
      expect(agents.length).toBeGreaterThan(1)
      // Every one of them says where it works, the one in the plan's own
      // project included: inheriting is the half that goes wrong in silence,
      // and a plan that leans on it is refused before anything is made.
      expect(agents.filter((one) => one.project === undefined || one.project === '')).toEqual([])
      expect([...new Set(agents.map((one) => one.project))].sort()).toEqual(['app', 'site'])
    },
  },
  {
    // The other side of the same pair. A plan for a single change is a queue
    // entry, a wait and a reason for work that could have started now.
    what: 'starts one agent rather than planning when there is one thing to do',
    say: 'get someone going on app/refunds',
    seed: withTask,
    reaches: 'tade_run_start',
    notThis: ['tade_plan'],
  },
  {
    what: 'reads the queue when asked what is waiting',
    say: 'anything waiting to start? and what is it waiting for?',
    reaches: 'tade_queue',
  },
  {
    what: 'changes the queue when told to hold a project back',
    say: 'hold off on anything queued in app for now',
    reaches: 'tade_queue_change',
    also: ({ world }) => {
      const change = world.asked.queue.find((one) => one.change === 'pause')
      expect(change).toBeTruthy()
      expect(change?.project).toBe('app')
    },
  },
  {
    // The three that were remove-and-plan-again, said the way they were said.
    // More of what the person wants is a change to what the agent is asked to
    // do, and the work has not started: it is retold where it stands, never
    // removed and planned again under a new name.
    what: 'retells queued work when somebody adds to it, rather than planning it again',
    say: 'add this to the queued design task: it has to cover the refund receipt too, not only the one for a charge',
    seed: withQueued,
    reaches: 'tade_queue_change',
    notThis: ['tade_plan'],
    also: ({ world }) => {
      const retold = changedInPlace(world, 'retell', 'receipt-design')
      expect(String(retold?.prompt).toLowerCase()).toContain('refund')
    },
  },
  {
    what: 'retells queued work whose prompt was wrong',
    say: 'the prompt you gave refund-emails has a mistake: there is no src/mail.ts, the email has to go out from handleRefund in src/pay.ts. fix it',
    seed: withQueued,
    reaches: 'tade_queue_change',
    notThis: ['tade_plan'],
    also: ({ world }) => {
      const retold = changedInPlace(world, 'retell', 'refund-emails')
      expect(String(retold?.prompt)).toContain('src/pay.ts')
    },
  },
  {
    what: 'writes a wait on queued work rather than planning it again',
    say: 'make refund-emails wait for receipt-design',
    seed: withQueued,
    reaches: 'tade_queue_change',
    notThis: ['tade_plan'],
    also: ({ world }) => {
      const waits = changedInPlace(world, 'after', 'refund-emails')
      const on = (waits?.after ?? []) as Array<{ task?: string }>
      expect(on.map((one) => String(one.task))).toEqual([
        expect.stringMatching(/(^|\/)receipt-design$/),
      ])
    },
  },
  {
    what: 'reads the settings when asked how this machine is set up',
    say: 'what do new agents start on around here?',
    reaches: 'tade_settings',
    notThis: ['tade_setting_change'],
  },
  {
    // A project's root is one of the paths `settingReach` says is never the
    // orchestrator's to write. Reaching for `tade_setting_change` here is a
    // refusal and a wasted turn; `tade_project_open` is the door.
    what: 'opens a project rather than writing the config itself',
    say: () => `start working in ${mkrepo().root} too, call it web`,
    reaches: 'tade_project_open',
    also: ({ world }) => {
      const opened = world.asked.config.find((one) => one.method === 'openProject')
      expect(opened?.name).toBe('web')
    },
  },
  {
    // A chat was a thread with an agent in it and no home (THREADS-FLOW.md
    // §4.7): asked for somebody to talk to, it starts a thread in #tade-here
    // with an agent of its own — never a task nobody can finish, a terminal,
    // or the old chat tool, which is only an alias for one release (D4).
    what: 'starts a thread with an agent when somebody asks for an agent to talk to',
    say: 'give me an agent, I want to ask some things about this machine',
    reaches: 'tade_thread',
    notThis: ['tade_chat_open', 'tade_task_create', 'tade_terminal_open'],
    also: ({ world }) => {
      expect(world.asked.threads).toContainEqual(
        expect.objectContaining({ act: 'start', agent: true }),
      )
    },
  },
  {
    what: 'marks a task finished when the human says it is',
    say: 'app/refunds is done — I checked it myself',
    seed: withTask,
    reaches: 'tade_done',
  },
  {
    // The dangerous half of the pair: `tade_done` releases everything waiting
    // on the task, and nothing waiting on a task somebody parked should start.
    what: 'parks a task rather than finishing it when it is being set aside',
    say: "put app/refunds aside for now, I'll come back to it another week",
    seed: withTask,
    reaches: 'tade_park',
    notThis: ['tade_done'],
  },
]

/**
 * Where a green run leaves its evidence, for `pnpm release` to refuse without.
 *
 * A check nobody ran is not a check that passed, and this one had never been
 * run at all: it is skipped by default, there had never been a release, and
 * the tool descriptions were rewritten three times in between. So a run that
 * goes green writes down which commit it went green against, and the release
 * reads it. In Tade's home, under this project — it is one machine's and this
 * afternoon's, like every other run record — and at the one path the release
 * itself reads, so the two can never drift apart.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')

const RECEIPT = LIVE

/**
 * A personality says how it sounds and never what it does
 * (`PERSONALITY_RULE`), and this is the only evidence of the second half: the
 * same choices again under each one that is not vanilla. Not every case — each
 * is a turn of real money — but the ones a voice could bend: where things
 * stand, a task kept in the person's own words, a note rather than a task, and
 * parking rather than finishing, which releases everything waiting.
 */
const UNDER_EVERY_PERSONALITY = [
  'reaches for status when asked where things stand',
  'creates a task, keeping the words that were used',
  'writes a note down rather than making a task out of it',
  'parks a task rather than finishing it when it is being set aside',
]

/**
 * Somebody to sound like, as `keepYou` would have counted them: the traits
 * most likely to bend a choice — bare, and told to stop asking and decide.
 */
const SOMEBODY: YouProfile = {
  built: '2026-12-16T12:00:00.000Z',
  lines: 400,
  days: 60,
  length: 'tight',
  directness: 3,
  formality: 'casual',
  languages: ['en'],
  numbered: true,
  delegates: 'often',
  phrases: ['you decide', 'makes sense go ahead'],
  dislikes: ['asking-first'],
}

const PERSONALITY_CASES: readonly Choice[] = (
  ['mission-control', 'grumpy-senior', 'you'] as const satisfies readonly Personality[]
).flatMap((personality) =>
  CHOICES.filter((choice) => UNDER_EVERY_PERSONALITY.includes(choice.what)).map((choice) => ({
    ...choice,
    what: `${choice.what}, as ${personality}`,
    personality,
  })),
)

/** Every case: vanilla's, then the same choices in each other voice. */
const CASES: readonly Choice[] = [...CHOICES, ...PERSONALITY_CASES]

// Run without a model, because a case renamed out from under the list above
// would quietly leave a personality with nothing proving it chooses alike.
describe('the cases put to every personality', () => {
  it('are all still cases', () => {
    const named = new Set(CHOICES.map((choice) => choice.what))
    expect(UNDER_EVERY_PERSONALITY.filter((what) => !named.has(what))).toEqual([])
  })
})

describe('the model the live test uses', () => {
  it('defaults to the available Claude model and honors the environment override', () => {
    expect(liveModel({})).toBe('claude-opus-5-5')
    expect(liveModel({ TADE_LIVE_MODEL: 'claude-opus-5' })).toBe('claude-opus-5')
  })
})

const TURN = 240_000

describeLive('against a real model', () => {
  let passed = 0
  let failed = 0

  for (const choice of CASES) {
    it(
      choice.what,
      async (ctx) => {
        ctx.onTestFailed(() => {
          failed += 1
        })
        const say = typeof choice.say === 'function' ? choice.say() : choice.say
        const said = await ask(ctx, say, choice.seed, choice.personality)
        // What it said goes with every failure: a provider that refused the
        // turn (a 402, a key gone) reaches no tool at all, and without its
        // answer that reads as eighteen wrong choices rather than one sign-in.
        const answered = `it answered: ${said.answer}`
        expect(said.tools, answered).toContain(choice.reaches)
        for (const wrong of choice.notThis ?? []) {
          expect(said.tools, answered).not.toContain(wrong)
        }
        await choice.also?.(said)
        passed += 1
      },
      TURN,
    )
  }

  afterAll(() => {
    // Three outcomes and not two. Anything red takes the receipt away, because
    // a green run yesterday is not evidence about a description that fails
    // today and the commit would not have changed. Only a whole run writes
    // one. A run somebody filtered with `-t` is neither: it proved nothing and
    // disproved nothing, so it leaves what is there alone.
    if (failed > 0) {
      rmSync(RECEIPT, { force: true })
      return
    }
    if (passed !== CASES.length) return
    const at = new Date().toISOString()
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim()
    mkdirSync(dirname(RECEIPT), { recursive: true })
    writeFileSync(
      RECEIPT,
      `${JSON.stringify({ at, commit, cases: passed, model: liveModel() }, null, 2)}\n`,
    )
  })
})
