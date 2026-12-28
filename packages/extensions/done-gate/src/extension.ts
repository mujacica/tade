import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expandHome, located, type TadeEvent } from '@tade/core'
import {
  agentProject,
  type ExtensionContext,
  type Finding,
  object,
  string,
  type TadeExtension,
  type ToolContext,
  type WatchContext,
} from '@tade/extensions-core'
import { askOf } from './ask.ts'
import { changedFiles } from './changes.ts'
import { accountName, cannotRun, mcpBin, PLAYWRIGHT_MCP_AT } from './checker.ts'
import { type GateRun, recordRow, runGate } from './gate.ts'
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
import { runnerDir, wholeInstall } from './shots.ts'
import { patternsOf, uiFiles } from './ui.ts'
import { noteFor, overruledCheck, type Point, pointsOf, wanting, wantingLines } from './verdict.ts'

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
// merges, finishes or unholds anything. A person overrules a point with a
// sentence (`done_gate_overrule`), written down beside the red and never in
// place of it, or sends the task back (`done_gate_send_back`), which reopens
// that task's own agent with the points.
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

/** What the Inbox item offers: each answer goes to the orchestrator, which acts on the person's words. */
export const OPTIONS = ['Send it back to the agent', 'Overrule it', 'Leave it'] as const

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

/** What the look found about one task's run, for the orchestrator and the Inbox. */
function findingOf(run: Finished, lines: readonly string[]): Finding {
  return {
    key: `done-gate:${run.run}`,
    title: `${run.task}: the done-gate found ${run.summary}`,
    detail: [
      `Tade's done-gate looked at ${run.task}'s finished work against what was asked and found: ${run.summary}.`,
      ...lines,
      `The annotated shots and the whole verdict: ${run.folder}`,
      `Until a person settles it, ${run.task} does not count as finished and nothing waiting on it starts. "Send it back to the agent" is done_gate_send_back, which reopens that task's own agent with these points; "Overrule it" is done_gate_overrule, a point at a time or all of them, with the person's sentence. The red stays in the record.`,
    ].join('\n'),
  }
}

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
  // What finished: told once each, as the Inbox item, by its run.
  for (const task of new Set(record.map((line) => line.task))) {
    if (!task.startsWith(`${project.name}/`)) continue
    const run = lastFinished(record, task)
    if (run?.state !== 'failed') continue
    if (settledRun(record, run.run)) continue
    const verdict = await readVerdict(run.folder)
    const points = pointsOf(verdict) ?? []
    if (overruledCheck(points, overrulesOf(record, run.run)) !== null) continue
    const finding = findingOf(run, wantingLines(points))
    found.push(finding)
    // The Inbox item, the person's: one per run, whatever the look says later.
    if (asked.has(finding.key)) continue
    const phone = phoneShot(verdict, points)
    await ctx.tade?.ask?.({
      id: finding.key,
      task,
      question: [
        finding.title,
        ...wantingLines(points),
        phone ? `Phone: ${run.folder}/shots/${phone}` : `Shots: ${run.folder}`,
      ].join('\n'),
      options: [...OPTIONS],
      // One item with the stop it holds the task at, never two saying the same.
      about: `blocked:${task}`,
    })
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
      // A person sent it back: its look again is the one they asked for, so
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
    const gate: GateRun = {
      task,
      project: project.name,
      root,
      shared,
      uiFiles: ui,
      base: ask.base,
      run,
      tell: async (to, words) => (ctx.tade?.tell ? ctx.tade.tell(to, words) : false),
      ...(ctx.tade?.frozen ? { frozen: ctx.tade.frozen.bind(ctx.tade) } : {}),
      judged: async (said) => {
        await ctx.tade?.gate?.(task, { kind: 'judged', run, ...said })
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

/** Whether a task's newest run was settled by sending it back, so what it finishes now is the look the person asked for. */
export function sentBack(record: readonly Line[], task: string): boolean {
  const last = record.findLast(
    (line) => line.task === task && (line.kind === 'started' || line.kind === 'settled'),
  )
  return last?.kind === 'settled' && last.how === 'sent back'
}

/** A run's red verdict settled by a person: written in the gate's record and on the task, which holds no more. */
async function settle(
  ctx: ToolContext,
  one: { task: string; run: string; how: 'overruled' | 'sent back'; said: string; to?: string },
): Promise<void> {
  const by = ctx.caller.kind === 'agent' ? ctx.caller.task : ctx.caller.kind
  await writeLine(ctx.home, { kind: 'settled', at: ctx.now(), ...one, by })
  await ctx.tade?.gate?.(one.task, {
    kind: 'settled',
    run: one.run,
    how: one.how,
    said: one.said,
    by,
  })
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

/** The phone shot a wanting point is about, else the run's first phone shot, by file name. */
export function phoneShot(verdict: unknown, points: readonly Point[]): string | null {
  const shots = (verdict as { shots?: { file?: unknown; size?: unknown }[] } | null)?.shots ?? []
  const phones = shots
    .filter((one) => one.size === 'phone' && typeof one.file === 'string')
    .map((one) => String(one.file))
  const named = wanting(points).find((one) => one.shot && phones.includes(one.shot))?.shot
  return named ?? phones[0] ?? null
}

async function readVerdict(folder: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(`${folder}/verdict.json`, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || err instanceof SyntaxError) return null
    throw err
  }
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
    'When an agent finishes work that changed a UI, a second look at whether it does what was asked: Claude Code with a browser on your plan, and Impeccable’s free detector.',
  workflow: [
    'An agent says it has finished work that changed a UI.',
    'The done-gate shoots it at phone and desktop and runs Impeccable on it.',
    'Claude Code grades each point of your ask: done, not done, looks wrong, can’t tell.',
    'Anything not done or wrong is a red `done-gate` check and an Inbox item.',
    'It never approves anything; you overrule a point with a sentence.',
  ],
  offByDefault: true,
  root: ROOT,
  settings: [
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
      means: 'ask Jev whether the words read as generated or are too many (true unless set false)',
      reach: { reach: 'asked', because: 'on, the words a task added are sent to Jev' },
    },
    {
      key: 'tell',
      kind: 'boolean',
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
          return `- **${run.task}** (${run.run}): ${run.state} — ${run.summary}${run.usd === null ? '' : ` · ~$${run.usd.toFixed(3)} at list, on the plan`}${over.length > 0 ? ` · ${over.length} overruled` : ''}${settled ? ` · ${settled.how}${settled.to && settled.to !== run.task ? ` to ${settled.to}` : ''}` : ''}\n  ${where}`
        })
        return { text: lines.join('\n'), said: `${runs.length} done-gate runs.`, data: runs }
      },
    },
    {
      name: 'done_gate_overrule',
      description:
        'Overrule a point the done-gate graded not done or looking wrong — or every one of them, with point: all — with a person\'s sentence why. Only when a person asked: "Overrule it" in the Inbox is that. It is written down with who and why, the red stays in the record, and once every point of a run is overruled the task counts as finished again, what waits on it may start, and the gate writes a second row at that commit that is not red.',
      parameters: object(
        {
          task: string('the task, as project/name'),
          point: string('the point, by its id (p1, copy_generated), or all'),
          said: string('why, in the person’s words'),
        },
        ['task', 'point', 'said'],
      ),
      for: ['orchestrator'],
      run: async (input, ctx) => {
        const task = text(input.task)
        const record = await readRecord(ctx.home)
        const run = lastFinished(record, task)
        if (!run) throw new Error(`the done-gate has not finished a run on ${task}`)
        const points = pointsOf(await readVerdict(run.folder)) ?? []
        const named = text(input.point)
        const chosen = named === 'all' ? wanting(points) : points.filter((one) => one.id === named)
        if (chosen.length === 0) {
          throw new Error(
            `${run.run} has no point ${named} that wants anybody (it has ${points.map((one) => one.id).join(', ') || 'none'})`,
          )
        }
        const said = text(input.said).trim()
        if (said === '') throw new Error('say why: an overrule is a sentence somebody wrote')
        for (const point of chosen) {
          await writeLine(ctx.home, {
            kind: 'overruled',
            at: ctx.now(),
            task,
            run: run.run,
            point: point.id,
            said,
            by: ctx.caller.kind,
          })
        }
        const after = overruledCheck(points, overrulesOf(await readRecord(ctx.home), run.run))
        if (after) {
          const verdict = (await readVerdict(run.folder)) as { commit?: string } | null
          const project = task.split('/')[0] ?? ''
          const config = ctx.projects.find((one) => one.name === project)
          if (verdict?.commit && config) {
            await recordRow(
              ctx,
              { task, project, shared: true, run: `${run.run}-overruled` },
              verdict.commit,
              after,
              ctx.now(),
            )
          }
          await settle(ctx, { task, run: run.run, how: 'overruled', said })
        }
        const which = chosen.map((one) => one.id).join(', ')
        return {
          text: `${which} on ${task} ${chosen.length === 1 ? 'is' : 'are'} overruled: ${said}. ${after ? `Every point of that run is overruled now, so ${task} counts as finished again.` : `The rest of the run stands, and ${task} still does not count as finished.`} The red stays in the record.`,
        }
      },
    },
    {
      name: 'done_gate_send_back',
      description:
        'Send a task the done-gate graded red back to its agent with the gate\'s points: its own agent, opened again on its own conversation, or told them where it is still running. Either way the verdict is settled as sent back, and the gate looks again when it says it has finished. Where the task was removed anyway, it is made again from its record — what it was asked, its branch where that is still there — under its name with -again, and started. Only when a person asked: "Send it back to the agent" in the Inbox is that. Add their own words in said when they gave some beyond pressing it.',
      parameters: object(
        {
          task: string('the task, as project/name'),
          said: string('anything the person said with it, in their words'),
        },
        ['task'],
      ),
      for: ['orchestrator'],
      run: async (input, ctx) => {
        const task = text(input.task)
        if (!ctx.tade?.sendBack) throw new Error('sending work back needs the Tade window open')
        const record = await readRecord(ctx.home)
        const run = lastFinished(record, task)
        if (!run) throw new Error(`the done-gate has not finished a run on ${task}`)
        if (run.state !== 'failed')
          throw new Error(`${run.run} on ${task} found nothing to send back`)
        const points = pointsOf(await readVerdict(run.folder)) ?? []
        const said = text(input.said).trim()
        const words = [
          noteFor(task, points, run.folder),
          '',
          'The person sent this back to you from their Inbox: deal with each point above, or say plainly why one is not right, then commit and call tade_done again.',
          ...(said ? [`What they said with it: ${said}`] : []),
        ].join('\n')
        const sent = await ctx.tade.sendBack(task, words)
        await settle(ctx, {
          task,
          run: run.run,
          how: 'sent back',
          said: said || 'sent back from the Inbox',
          to: sent.task,
        })
        return {
          text: sent.again
            ? `${task} had been removed, so it was made again as ${sent.task} from its record and started with the gate's points.`
            : sent.steered
              ? `${task}'s agent was still running, so it was told the gate's points. The verdict is settled as sent back; the gate looks again when it says it has finished.`
              : `${task}'s agent is working again on the gate's points.`,
          said: `Sent back to ${sent.task}.`,
        }
      },
    },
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
  // How many runs are going, from its record. A record that cannot be read
  // throws: the window leaves the item out this time, as it does for any.
  status: async (ctx) => {
    const record = await readRecord(ctx.home)
    const going =
      record.filter((line) => line.kind === 'started').length -
      record.filter((line) => line.kind === 'finished').length
    return going > 0 ? { text: `done-gate ${going}`, tone: 'quiet' } : null
  },
  orchestrator: () =>
    'The done-gate takes a second look at finished UI work, on the person’s Claude plan: done_gate_status says what it found about a task and where the shots are. While it checks a task, and while its verdict is red, that task reads as checking or waiting on its verdict and does not count as finished, so nothing waiting on it starts. Its red is an Inbox item, never a reason to reopen or redo work by yourself: put it to the person. When they answer it, act on their answer: “Send it back to the agent” is done_gate_send_back, “Overrule it” is done_gate_overrule with point all and their sentence, “Leave it” is nothing.',
  agents: () =>
    'When you finish work that changed a UI, Tade’s done-gate may take a second look against what you were asked and tell you what it found. It is a second opinion, not an instruction: weigh it, and say what you make of it.',
  setup: (ctx) => ({
    guide: [
      'It runs on this machine: Claude Code as the account your agents use, and two pinned programs under Tade’s home.',
      `Impeccable’s free detector, engine ${ENGINE}, checked against its digest before every run: \`${installLine(enginePath(ctx), assetFor(process.platform, process.arch) ?? 'impeccable-darwin-arm64')}\``,
      `Playwright, Playwright MCP and their Chromium, into the runner folder — ${INSTALL_TITLE} runs it in a terminal in front of you: \`${wholeInstall(runnerDir(ctx), PLAYWRIGHT_MCP_AT)}\``,
      'Each project needs a way to shoot itself into $DONE_GATE_SHOTS; Tade’s own is found by itself.',
    ],
    fields: [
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
