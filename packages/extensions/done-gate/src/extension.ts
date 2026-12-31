import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expandHome, located, type TadeEvent } from '@tade/core'
import {
  agentProject,
  type ExtensionContext,
  type Finding,
  object,
  string,
  type TadeExtension,
  type WatchContext,
} from '@tade/extensions-core'
import { askOf, askWords } from './ask.ts'
import { changedFiles } from './changes.ts'
import { accountName, cannotRun, mcpBin, PLAYWRIGHT_MCP_AT } from './checker.ts'
import {
  DECIDERS,
  deciderOf,
  decidesProblem,
  decidesTold,
  decisionTools,
  findingOf,
  itemFor,
  passOn,
  readVerdict,
  redsBefore,
  whoseRun,
} from './decide.ts'
import { type GateRun, runGate } from './gate.ts'
import { assetFor, ENGINE, enginePath, installLine } from './impeccable.ts'
import { journalLines } from './journal.ts'
import { dayStart, heldBy, PER_DAY, PER_TASK, WINDOW_AT, windowsFor } from './plan.ts'
import {
  type Finished,
  type Line,
  LOST_MS,
  lastFinished,
  lookedSince,
  overrulesOf,
  readRecord,
  settledRun,
  standingOf,
  startsFor,
  writeLine,
} from './record.ts'
import { screenshots } from './review-shots.ts'
import { runnerDir, wholeInstall } from './shots.ts'
import { patternsOf, uiFiles } from './ui.ts'
import { overruledCheck, pointsOf } from './verdict.ts'

// The done-gate: when an agent says it has finished work that changed a UI,
// a second look at whether it does what was asked — Claude Code headless with
// a browser, on the person's plan, and Impeccable's free detector, on this
// machine. The one-week test (the prove-it's-done research, §10) found that
// pair caught 3 of 5 real complaints at about $0.10 a task at list price.
//
// **It only adds caution.** What it can say is a check row beside the tests
// (`done-gate`, never required and never passed), an Inbox item for anything
// not done or looking wrong, a note to the agent if it is still there, and its
// standing on the task itself (`@tade/core`'s `gate.ts`): while it checks, and
// while its verdict is red and nobody has settled it, the task does not count
// as finished and nothing waiting on it starts. It never approves, passes,
// merges, finishes or unholds anything. A red is settled by the orchestrator,
// or by the person where `decides` says so (`decide.ts`): a point overruled
// with a sentence, written down beside the red and never in place of it, or the
// task sent back, which reopens its own agent with the points.
//
// It runs as part of the task it judges rather than as a task of its own: a
// second task could not keep the first from counting as finished, and the
// evidence it keeps (`runFolder`) is under the project, so it outlives the task.
//
// **Off unless turned on**, unlike Tade's other extensions, because every run
// spends some of the person's plan (`offByDefault`). On, it watches the
// projects its schedule is in: a standing watch, one per project, that a
// person pauses or removes like any schedule — which is the per-project
// switch, with `projects` to name them in one place.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const numberOf = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback

/** Whether the gate looks at a project at all, as `projects` says. */
export function watchesProject(
  settings: Readonly<Record<string, unknown>>,
  project: string,
): boolean {
  const named = settings.projects
  if (!Array.isArray(named) || named.length === 0) return true
  return named.map(String).includes(project)
}

/** When a task last finished, as the journal says, or 0. */
function doneAt(events: readonly TadeEvent[], task: string): number {
  const last = events.findLast((event) => event.type === 'task_done' && event.task === task)
  return last ? Date.parse(last.ts) || 0 : 0
}

/** The finished tasks of a project, newest last, as the journal says: `task_done` lines. */
export function finishedIn(events: readonly TadeEvent[], project: string, since: number): string[] {
  const out: string[] = []
  for (const event of events) {
    if (event.type !== 'task_done' || !event.task) continue
    if (!event.task.startsWith(`${project}/`)) continue
    if (Date.parse(event.ts) < since) continue
    if (!out.includes(event.task)) out.push(event.task)
  }
  return out
}

/** How soon it looks again while a run is going in its project: the run's end is told by a look. */
const AGAIN_MS = 2 * 60_000

/** The runs going on in this window, by task: a run is minutes, and a look has one. */
const going = new Map<string, Promise<Finished>>()

/** The Inbox items this window has put, so a look does not ask the journal again each time. */
const asked = new Set<string>()

async function look(
  ctx: WatchContext,
): Promise<{ found: Finding[]; said?: string; since?: string }> {
  const project = ctx.watching
  const events = await journalLines(ctx.home)
  const record = await readRecord(ctx.home)
  const now = ctx.now()
  if (!watchesProject(ctx.settings, project.name)) {
    // Said on each task once, so a finished one waits on no look that is not coming.
    const why = `${project.name} is not in extensions.done-gate.projects`
    for (const task of finishedIn(events, project.name, Date.parse(ctx.turnedOn) || 0)) {
      if (standingOf(record, task, now, doneAt(events, task)) !== 'new') continue
      await writeLine(ctx.home, { kind: 'skipped', at: now, task, why, final: true })
      await looked(ctx, task, why)
    }
    return { found: [], said: why }
  }
  const found: Finding[] = []
  // What finished red and is not settled: told once each, by its run.
  for (const task of new Set(record.map((line) => line.task))) {
    if (!task.startsWith(`${project.name}/`)) continue
    const run = lastFinished(record, task)
    if (run?.state !== 'failed') continue
    if (settledRun(record, run.run)) continue
    const verdict = await readVerdict(run.folder)
    const points = pointsOf(verdict) ?? []
    if (overruledCheck(points, overrulesOf(record, run.run)) !== null) continue
    // Turned over to the person since it was judged: theirs from here, as the setting says.
    if (whoseRun(record, run) === 'orchestrator' && deciderOf(ctx.settings) === 'person') {
      await passOn(ctx, run, 'extensions.done-gate.decides says the person decides')
      record.push({ kind: 'passed', at: now, task, run: run.run, why: '' })
    }
    const finding = await findingOf(ctx, record, run, verdict, points)
    found.push(finding)
    // The person's is an Inbox item; the orchestrator's is what it is told, and nothing in the Inbox.
    if (whoseRun(record, run) === 'orchestrator' || asked.has(finding.key)) continue
    await ctx.tade?.ask?.(itemFor(run, verdict, points))
    asked.add(finding.key)
  }
  // What has finished since it was turned on and not been looked at: queued
  // once, run one at a time per project, each under the caps.
  const since = Date.parse(ctx.turnedOn) || 0
  const perTask = numberOf(ctx.settings.per_task, PER_TASK)
  const perDay = numberOf(ctx.settings.per_day, PER_DAY)
  const windowAt = numberOf(ctx.settings.window_at, WINDOW_AT)
  let held: string | null = null
  for (const task of finishedIn(events, project.name, since)) {
    const standing = standingOf(record, task, now, doneAt(events, task))
    if (standing === 'done' || standing === 'running' || going.has(task)) continue
    if (standing === 'new') {
      await writeLine(ctx.home, { kind: 'queued', at: now, task, project: project.name })
    }
    if ([...going.keys()].some((one) => one.startsWith(`${project.name}/`))) continue
    const ask = askOf(task, events)
    const root = ask.worktree && existsSync(ask.worktree) ? ask.worktree : expandHome(project.root)
    const shared = root === expandHome(project.root)
    let ui: string[]
    try {
      ui = uiFiles(
        await changedFiles(ctx, root, task, ask.base, shared),
        patternsOf(ctx.settings.ui),
      )
    } catch (err) {
      await writeLine(ctx.home, { kind: 'skipped', at: now, task, why: String(err), final: true })
      await looked(ctx, task, String(err))
      continue
    }
    if (ui.length === 0) {
      await writeLine(ctx.home, { kind: 'skipped', at: now, task, why: 'not ui', final: true })
      await looked(ctx, task, 'it changed no UI')
      continue
    }
    const fresh = await readRecord(ctx.home)
    const capped = heldBy({
      windows: windowsFor(events, 'durable', accountName(ctx, project.name), now),
      windowAt,
      forTask: startsFor(fresh, task),
      perTask,
      today: lookedSince(fresh, project.name, dayStart(now), now),
      // It was sent back: its look again is the one that asked for, so
      // the day's cap does not leave it unlooked (per_task still bounds it).
      perDay: sentBack(fresh, task) ? Number.POSITIVE_INFINITY : perDay,
    })
    // No account or model it may run on is waited out like the caps, and uses up no run.
    held = capped ?? (await cannotRun(ctx, project.name, task, fresh))
    if (held) {
      // Per task is for good; the day and the window come round again, and
      // the same reason is written once, not at every look while it stands.
      const final = capped?.includes('per_task') ?? false
      const last = fresh.findLast((line) => line.task === task)
      if (!(last?.kind === 'skipped' && last.why === held)) {
        await writeLine(ctx.home, { kind: 'skipped', at: now, task, why: held, final })
        // Not looked at, for now or for good: nothing holds the task meanwhile.
        await looked(ctx, task, held)
      }
      continue
    }
    const run = `${new Date(now).toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`
    await writeLine(ctx.home, { kind: 'started', at: now, task, run })
    // On the task itself: it reads as being checked, and is not finished while it is.
    await ctx.tade?.gate?.(task, {
      kind: 'checking',
      run,
      why: `it changed ${ui.length} UI file${ui.length === 1 ? '' : 's'}`,
      until: now + LOST_MS,
    })
    const decides = deciderOf(ctx.settings)
    // Red on this ask before: whoever decides chooses again, so its agent is
    // told nothing by itself, or the two would go round without anybody.
    const again = (await redsBefore(fresh, task, askWords(ask))).length > 0
    const gate: GateRun = {
      task,
      project: project.name,
      root,
      shared,
      uiFiles: ui,
      base: ask.base,
      run,
      decides,
      ...(again
        ? {}
        : {
            tell: async (to: string, words: string) =>
              ctx.tade?.tell ? ctx.tade.tell(to, words) : false,
          }),
      ...(ctx.tade?.frozen ? { frozen: ctx.tade.frozen.bind(ctx.tade) } : {}),
      judged: async (said) => {
        await ctx.tade?.gate?.(task, {
          kind: 'judged',
          run,
          ...said,
          ...(said.state === 'failed' ? { decides } : {}),
        })
      },
    }
    const started = runGate(ctx, gate).finally(() => going.delete(task))
    going.set(task, started)
    // Not awaited: a run is minutes, and the next look reports it.
    started.catch((err: unknown) =>
      writeLine(ctx.home, { kind: 'skipped', at: ctx.now(), task, why: String(err), final: false }),
    )
  }
  // A run going here is told by the look after it ends, and what is queued
  // behind it starts then: looked for again soon rather than at the hour.
  const busy = [...going.keys()].some((one) => one.startsWith(`${project.name}/`))
  const again = busy ? { again: AGAIN_MS } : {}
  return held && found.length === 0
    ? { found, said: `waiting: ${held}`, ...again }
    : { found, ...again }
}

/** Whether a task's newest run was settled by sending it back, so what it finishes now is the look that asked for. */
export function sentBack(record: readonly Line[], task: string): boolean {
  const last = record.findLast(
    (line) => line.task === task && (line.kind === 'started' || line.kind === 'settled'),
  )
  return last?.kind === 'settled' && last.how === 'sent back'
}

/** A task the gate will not look at: said on it, so nothing waits on a look that is not coming. */
async function looked(ctx: WatchContext, task: string, why: string): Promise<void> {
  await ctx.tade?.gate?.(task, {
    kind: 'judged',
    run: '',
    state: 'skipped',
    summary: `not looked at: ${why}`,
    points: [],
    shots: null,
  })
}

/**
 * Why the gate cannot run here, in words that fix it, or null. Never the
 * network, and nothing started: files looked at.
 *
 * Only what a run cannot do without — Claude Code, and the browser it is
 * handed. Impeccable's engine and the pinned Playwright that shoots are each
 * a part of the evidence, and a run without one says so in its verdict
 * (`detect`, `shoot`) rather than not running at all.
 */
export function readyProblem(ctx: ExtensionContext): string | null {
  const wrong = decidesProblem(ctx.settings)
  if (wrong) return wrong
  if (!located('claude', ctx.env).includes('/')) {
    return 'Claude Code (`claude`) is not on PATH: install it and sign in, as your agents do'
  }
  const runner = runnerDir(ctx)
  if (!existsSync(mcpBin(runner))) {
    return `the pinned Playwright MCP is not installed in ${runner}: press ${INSTALL_TITLE} on the Done-gate's page in Extensions, which runs \`${wholeInstall(runner, PLAYWRIGHT_MCP_AT)}\` in a terminal in front of you`
  }
  return null
}

/** What the button says. */
export const INSTALL_TITLE = 'Install Playwright'

/**
 * The button beside the setup, while what is missing is the runner: the whole
 * pinned install into the runner folder. Claude Code missing is not something
 * a command here fixes — it is signed in as your agents are — so it offers none.
 */
export function installOf(ctx: ExtensionContext): { title: string; command: string } | null {
  const runner = runnerDir(ctx)
  if (!located('claude', ctx.env).includes('/')) return null
  if (existsSync(mcpBin(runner))) return null
  return { title: INSTALL_TITLE, command: wholeInstall(runner, PLAYWRIGHT_MCP_AT) }
}

export const doneGateExtension: TadeExtension = {
  name: 'done-gate',
  title: 'Done-gate',
  description:
    'When an agent finishes a change you can see, it looks at the screens and compares them with what you asked for. It uses Claude Code, on your plan.',
  summary: 'Checks finished screens',
  icon: 'eye',
  workflow: [
    'An agent says it has finished work that changed a UI.',
    'The done-gate shoots it at phone and desktop and runs Impeccable on it.',
    'Claude Code grades each point of your ask: done, not done, looks wrong, can’t tell.',
    'Anything not done or wrong is a red `done-gate` check, which holds the task.',
    'The orchestrator sends it back or overrules it, or you do (`decides`).',
    'A review whose change is a UI’s gets before and after screenshots.',
    'It never approves anything, and no agent settles its own verdict.',
  ],
  offByDefault: true,
  root: ROOT,
  settings: [
    {
      key: 'decides',
      kind: 'string',
      means:
        'who decides a red verdict: orchestrator (unless set) — it looks at the shots, sends the work back or overrules it, and tells you what it did; or person — each red is an item in your Inbox',
      reach: {
        reach: 'asked',
        because: 'it decides whether a red verdict is settled without asking you',
      },
    },
    {
      key: 'projects',
      kind: 'list',
      means: 'the projects it looks at; all of them where its watch is on, unless set',
      reach: {
        reach: 'asked',
        because: 'it decides whose finished work spends your plan on a second look',
      },
    },
    {
      key: 'ui',
      kind: 'list',
      means:
        'the paths that are a UI, as globs; web routes, components, styles and Away unless set',
      reach: { reach: 'asked', because: 'it decides which finished tasks are looked at' },
    },
    {
      key: 'shoot',
      kind: 'map',
      means:
        'the command that shoots each project into $DONE_GATE_SHOTS; Tade’s own harness for Tade',
      reach: { reach: 'never', because: 'it is a command run on this machine as you' },
    },
    {
      key: 'fixtures',
      kind: 'list',
      means:
        'the projects whose `shoot` command draws only made-up data, so its shots may go on a review in a public repository; Tade’s own harness does. No other project’s ever do',
      reach: {
        reach: 'asked',
        because: 'it lets pictures drawn on this machine be posted where anybody can read them',
      },
    },
    {
      key: 'simulator',
      kind: 'map',
      means:
        'a phone app shot in the iOS simulator at the iPhone Duo, iPhone and iPad, as project:app=App.app, project:bundle=id, project:build=line, project:launch=arg+{tade}, project:places=a+b; pointed at a frozen copy of this machine’s Tade',
      reach: { reach: 'never', because: 'it builds and runs a program on this machine as you' },
    },
    {
      key: 'screens',
      kind: 'map',
      means:
        'which screens each UI file draws, as project:glob=screen+screen (* for every screen); Tade’s own for Tade, else what each shot loaded',
      reach: { reach: 'asked', because: 'it decides which shots the checker is shown' },
    },
    {
      key: 'preview',
      kind: 'map',
      means: 'the address the checker may open for each project, where one is served',
      reach: { reach: 'asked', because: 'the checker’s browser opens it' },
    },
    {
      key: 'account',
      kind: 'string',
      means:
        'the Claude account it runs as; the one your agents run as unless set. A project linked to accounts is only looked at on one of them',
      reach: { reach: 'asked', because: 'it is whose plan every run spends' },
    },
    {
      key: 'model',
      kind: 'string',
      means:
        'the Claude model it runs on, off its account’s own list: one by its id, or `sonnet` for the newest that account has. Unset, it starts on the newest Sonnet and stays on that one',
      reach: { reach: 'asked', because: 'it decides how much of the plan a run takes' },
    },
    {
      key: 'budget_usd',
      kind: 'number',
      means: 'the most one run may take at list price, as Claude Code counts it (0.6)',
      reach: { reach: 'asked', because: 'it bounds how much of the plan one run takes' },
    },
    {
      key: 'per_task',
      kind: 'number',
      means: 'how many runs one task may have (2)',
      reach: { reach: 'asked', because: 'it bounds how much of the plan one task takes' },
    },
    {
      key: 'per_day',
      kind: 'number',
      means: 'how many runs that looked a day, in each project (10)',
      reach: { reach: 'asked', because: 'it bounds how much of the plan a day takes' },
    },
    {
      key: 'window_at',
      kind: 'number',
      means: 'how full a plan window may be, in percent, before runs wait for it to reset (85)',
      reach: {
        reach: 'asked',
        because: 'it decides whether the gate takes from a window your agents need',
      },
    },
    {
      key: 'copy',
      kind: 'boolean',
      unset: true,
      means: 'ask Jev whether the words read as generated or are too many (true unless set false)',
      reach: { reach: 'asked', because: 'on, the words a task added are sent to Jev' },
    },
    {
      key: 'tell',
      kind: 'boolean',
      unset: true,
      means: 'tell the agent what it found, if it is still there (true unless set false)',
      reach: { reach: 'asked', because: 'it decides whether a second look reaches the agent' },
    },
    {
      key: 'impeccable',
      kind: 'string',
      means: 'where Impeccable’s engine is; under Tade’s home unless set',
      reach: { reach: 'never', because: 'it is a program run on this machine as you' },
    },
    {
      key: 'runner',
      kind: 'string',
      means:
        'the folder holding the pinned Playwright and Playwright MCP; under Tade’s home unless set',
      reach: { reach: 'never', because: 'it holds programs run on this machine as you' },
    },
  ],
  ready: (ctx) => readyProblem(ctx),
  install: (ctx) => installOf(ctx),
  tools: [
    {
      name: 'done_gate_status',
      description:
        "What the done-gate did about a project's finished tasks: which it looked at, what each came to and cost, and where the shots are. Reads its own record; asks nothing.",
      parameters: object({
        project: string('project name; every project when left out'),
        task: string('one task, as project/name'),
      }),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const record = await readRecord(ctx.home)
        const task = text(input.task)
        // An agent's own project where it names none; everybody else's every one.
        const project = text(input.project) || (agentProject(ctx) ?? '')
        const runs = record.filter(
          (line): line is Finished =>
            line.kind === 'finished' &&
            (task ? line.task === task : !project || line.task.startsWith(`${project}/`)),
        )
        if (runs.length === 0) {
          return { text: 'The done-gate has finished no run here yet.', said: 'No done-gate runs.' }
        }
        const lines = runs.slice(-20).map((run) => {
          const over = overrulesOf(record, run.run)
          const settled = settledRun(record, run.run)
          // A run kept inside its task's folder by an older Tade went with the task.
          const where = existsSync(run.folder) ? run.folder : `${run.folder} (gone with its task)`
          return `- **${run.task}** (${run.run}): ${run.state} — ${run.summary}${run.usd === null ? '' : ` · ~$${run.usd.toFixed(3)} at list, on the plan`}${over.length > 0 ? ` · ${over.length} overruled` : ''}${settled ? ` · ${settled.how}${settled.to && settled.to !== run.task ? ` to ${settled.to}` : ''}${settled.decided ? ` by the ${settled.decided}` : ''}` : run.state === 'failed' ? ` · the ${whoseRun(record, run)}’s to decide` : ''}\n  ${where}`
        })
        return { text: lines.join('\n'), said: `${runs.length} done-gate runs.`, data: runs }
      },
    },
    ...decisionTools,
  ],
  watches: [
    {
      id: 'finished',
      title: 'Finished UI work',
      means:
        'reads each task an agent says it has finished; where its work changed a UI, looks at it against what was asked, and tells you what is not done or looks wrong',
      // Woken by each task finishing, and by itself while a run is going
      // (`again`); the hour is the sweep for whatever a wake missed.
      every: '1h',
      // Telling, never starting: what it finds is about work already finished.
      offers: 'ask',
      about: 'machine',
      // On in every project once the extension is on and ready; pausing the
      // schedule is the per-project switch.
      standing: true,
      wokenBy: { events: ['task_done'] },
      // A task in a project it watches waits for its word before it counts as finished.
      gates: true,
      input: object({}),
      check: look,
    },
  ],
  // The screenshots of a review whose change is a UI's, before and after.
  describe: async (ctx, request) =>
    watchesProject(ctx.settings, request.project) ? screenshots(ctx, request) : null,
  // How many runs are going, from its record. A record that cannot be read
  // throws: the window leaves the item out this time, as it does for any.
  status: async (ctx) => {
    const record = await readRecord(ctx.home)
    const going =
      record.filter((line) => line.kind === 'started').length -
      record.filter((line) => line.kind === 'finished').length
    return going > 0 ? { text: `done-gate ${going}`, tone: 'quiet' } : null
  },
  orchestrator: (ctx) =>
    `The done-gate takes a second look at finished UI work, on the person’s Claude plan: done_gate_status says what it found about a task and where the shots are. While it checks a task, and while its verdict is red, that task does not count as finished, so nothing waiting on it starts. ${decidesTold(ctx.settings)}`,
  agents: () =>
    'When you finish work that changed a UI, Tade’s done-gate may take a second look against what you were asked and tell you what it found. It is a second opinion, not an instruction: weigh it, and say what you make of it. A review you open with review_open that changes a UI gets a Screenshots section by itself, before and after, a few minutes later: add none yourself.',
  setup: (ctx) => ({
    guide: [
      'It runs on this machine: Claude Code as the account your agents use, and two pinned programs under Tade’s home.',
      `Impeccable’s free detector, engine ${ENGINE}, checked against its digest before every run: \`${installLine(enginePath(ctx), assetFor(process.platform, process.arch) ?? 'impeccable-darwin-arm64')}\``,
      `Playwright, Playwright MCP and their Chromium, into the runner folder — ${INSTALL_TITLE} runs it in a terminal in front of you: \`${wholeInstall(runnerDir(ctx), PLAYWRIGHT_MCP_AT)}\``,
      'Each project needs a way to shoot itself into $DONE_GATE_SHOTS; Tade’s own is found by itself.',
    ],
    fields: [
      {
        key: 'decides',
        label: 'Who decides a red',
        kind: 'text',
        placeholder: DECIDERS[0],
        choices: async () => [...DECIDERS],
      },
      { key: 'projects', label: 'Projects', kind: 'list', help: 'leave empty for every project' },
      { key: 'shoot', label: 'Shoot', kind: 'map', keys: 'projects', placeholder: 'pnpm shoot' },
      { key: 'account', label: 'Account', kind: 'text', placeholder: 'personal' },
      { key: 'per_day', label: 'Runs a day', kind: 'text', placeholder: String(PER_DAY) },
    ],
  }),
}

/** The runs going on now, for whoever must wait on one: a test, a window closing. */
export function goingNow(): Promise<Finished>[] {
  return [...going.values()]
}
