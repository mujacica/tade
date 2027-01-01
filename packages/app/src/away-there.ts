import type { AgentMark, Spend, TadeEvent, TaskRunTime, TaskWorked } from '@tade/core'
import { noSpend, spendFrom } from '@tade/core/pure'
import type {
  AgentVitalsIn,
  ChatIn,
  ClockIn,
  DeskIn,
  ProjectIn,
  QueueIn,
  QueueStateIn,
  TalkIn,
  TaskIn,
} from '@tade/web'
import { listedThere } from './machines.ts'
import type { GlanceHeld, ServerHeld, ServerLine, StandingHeld } from './servers.ts'
import { serverMachine } from './servers.ts'
import type { AwayHeld } from './wire/web-beat.ts'

// A linked Tade Server as the away view draws this machine (`@tade/web`'s
// `places.ts`, "One page for every machine"): its projects, agents, queue,
// schedules, checks and its orchestrator's conversation, folded into the very
// shapes this machine's own projection is built from (`SnapshotInput`), so the
// page draws it with the very components — project tabs, AGENTS with tokens
// and time and the `⋯`, AUTOMATIONS, WORK, the Inbox — and no second view.
//
// **Out of what the server said, and only that**, over the link this machine
// made (`tade server link`):
//
// - each agent's mark, reason, what it waits on and its `rev`, as that
//   server's own Tade projected them (`glance`, its away view's projection);
// - each project's queued work, schedules and checks, with the `was` each verb
//   there echoes (`look`);
// - each agent's tokens, as its `usage` lines say, and its working time, as
//   its turn lines say — the same folds this machine's own are counted by;
// - its orchestrator's conversation, as its stream carried it.
//
// What a press may be asked there is that server's `can`/`cannot`, and every
// press is carried to it as the away view's verb, with the `was` it sent
// (`places.ts`'s `act`). Nothing here decides a state: what the server last
// said is drawn as it said it, and **a server that went quiet is drawn from
// its last word, as of when** (`asOf`), never as nothing.
//
// Pure: no `node:` import, no clock read — the moment is handed in.

/** The verbs an agent there may be asked of the window's own row, as the server's acting half takes them. */
const AGENT_VERBS = ['steer', 'stop', 'start', 'park', 'done', 'remove', 'rename', 'answer']

/** What a page could not ask about an agent there, because the server sends nothing of it. */
const NOT_SENT = 'a linked Tade Server does not send this to another machine'

/** What everything is offered with where the server has said nothing an act could echo. */
const NOT_SAID = 'the server has not said where this stands yet, so nothing can be asked of it'

/** A moment as an ISO date's milliseconds, or null where it is not one. */
function moment(said: string | null | undefined): number | null {
  if (said === null || said === undefined) return null
  const at = Date.parse(said)
  return Number.isFinite(at) ? at : null
}

/**
 * How long each agent there has worked and when its turn under way began, out
 * of its turn lines: a boxed agent's start is its box (`box_started`), not a
 * run, so the window's run fold would see none — this is the same sum over the
 * pairs it adds, per task. A turn that ended and never began makes its time
 * unanswerable rather than nought.
 */
export function workedThere(lines: readonly ServerLine[]): Map<string, TaskWorked> {
  const out = new Map<string, TaskWorked>()
  const began = new Map<string, number>()
  for (const line of lines) {
    if (line.task === null) continue
    const at = moment(line.ts)
    if (at === null) continue
    const was = out.get(line.task) ?? { ms: 0, unknown: false, since: null }
    if (line.type === 'turn_started') {
      if (!began.has(line.task)) began.set(line.task, at)
      out.set(line.task, { ...was, since: began.get(line.task) ?? at })
    } else if (line.type === 'turn_done') {
      const from = began.get(line.task)
      began.delete(line.task)
      out.set(
        line.task,
        from === undefined
          ? { ...was, unknown: true, since: null }
          : { ...was, ms: was.ms + Math.max(0, at - from), since: null },
      )
    } else if (
      line.type === 'box_stopped' ||
      line.type === 'run_exited' ||
      line.type === 'agent_closed' ||
      line.type === 'task_done'
    ) {
      // Its agent went: a turn under way when it did is over, at that moment.
      const from = began.get(line.task)
      began.delete(line.task)
      if (from !== undefined)
        out.set(line.task, { ...was, ms: was.ms + Math.max(0, at - from), since: null })
    }
  }
  return out
}

/** Each agent's current or latest stretch there: from its box or run starting to its stopping. */
export function runsThere(lines: readonly ServerLine[]): Map<string, TaskRunTime> {
  const out = new Map<string, TaskRunTime>()
  for (const line of lines) {
    if (line.task === null) continue
    const at = moment(line.ts)
    if (at === null) continue
    const was = out.get(line.task)
    if (
      line.type === 'box_started' ||
      line.type === 'run_started' ||
      line.type === 'box_reopened'
    ) {
      // Come back to while it runs is the same stretch; after it stopped, a new one.
      out.set(line.task, {
        since: was !== undefined && was.until === null ? was.since : at,
        until: null,
      })
    } else if (
      line.type === 'box_stopped' ||
      line.type === 'run_exited' ||
      line.type === 'task_done'
    ) {
      const was = out.get(line.task)
      if (was !== undefined && was.until === null) out.set(line.task, { ...was, until: at })
    }
  }
  return out
}

/** Each agent's tokens and money there, as its `usage` lines say (`spendFrom`, the window's own fold). */
export function spendThere(lines: readonly ServerLine[]): Readonly<Record<string, Spend>> {
  return spendFrom(lines as unknown as TadeEvent[]).byTask
}

/** Why queued work there waits, in the queue's own shape, as the server's projection said it. */
function stateOf(said: GlanceHeld['queue'][number]['state']): QueueStateIn {
  const words = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
  switch (said.kind) {
    case 'waiting':
      return { kind: 'waiting', on: words(said.on), approval: words(said.approval) }
    case 'held':
      return {
        kind: 'held',
        on: typeof said.on === 'string' ? said.on : null,
        because: typeof said.because === 'string' ? said.because : '',
        changed: typeof said.changed === 'number' ? said.changed : null,
        by: words(said.by),
      }
    case 'scheduled':
      return { kind: 'scheduled', at: moment(typeof said.at === 'string' ? said.at : null) ?? 0 }
    case 'paused':
      return { kind: 'paused', all: said.all === true, parked: said.parked === true }
    case 'there':
      // Waiting on another machine: said as held there, in its own words.
      return {
        kind: 'held',
        on: null,
        because: typeof said.why === 'string' ? said.why : 'waits on another machine',
        changed: null,
        by: [],
      }
    default:
      return { kind: 'ready' }
  }
}

/** The schedules of one project there, as its look said them, in the Desk's shape. */
function clocksOf(standing: StandingHeld | undefined): ClockIn[] {
  return (standing?.schedules ?? []).map((one) => ({
    id: one.id,
    name: one.name,
    kind: one.kind === 'watch' ? 'watch' : 'schedule',
    when: one.when,
    does: one.prompt ?? '',
    paused: one.paused,
    turned: null,
    times: 0,
    timer: one.timer,
    next: moment(one.next),
    last: null,
  }))
}

/** What the Desk draws of one project there past its tasks. */
function deskOf(
  project: GlanceHeld['projects'][number] | undefined,
  standing: StandingHeld | undefined,
  running: number,
): DeskIn {
  const paused = project?.paused ?? null
  return {
    branch: null,
    limit: project?.limit ?? null,
    running,
    today: null,
    week: null,
    finished: [],
    queue: {
      paused:
        paused === null
          ? null
          : { by: paused.by, at: moment(paused.at) ?? 0, everywhere: paused.everywhere },
      changes: 0,
    },
    clocks: clocksOf(standing),
  }
}

/** What is said over and under an agent there: what it runs on, its context, its time and tokens. */
function vitalsThere(
  runsOn: { harness: string | null; model: string | null; context?: number } | undefined,
  worked: TaskWorked | undefined,
  spend: Spend | undefined,
  run: TaskRunTime | undefined,
): AgentVitalsIn {
  const input = spend === undefined ? 0 : spend.input + spend.cacheRead + spend.cacheWrite
  const output = spend?.output ?? 0
  return {
    model: runsOn?.model ?? null,
    thinking: null,
    context: { tokens: null, percent: runsOn?.context ?? null },
    account: null,
    worked:
      worked === undefined ? null : { ms: worked.ms, unknown: worked.unknown, since: worked.since },
    tokens: input + output > 0 ? { input, output } : null,
    row: {
      spend: spend ?? null,
      run: run === undefined ? null : { ...run, stateSince: null },
    },
  }
}

/** The person's conversation with that server's orchestrator, as the page's Tade screen draws one. */
function talkThere(held: ServerHeld): TalkIn | null {
  if (held.talk === undefined) return null
  const lines: ChatIn[] = []
  for (const line of held.talk) {
    const said = line.message
    if (said === undefined) continue
    lines.push({
      id: `${line.ts}#${line.seq}`,
      at: moment(line.ts) ?? 0,
      kind: said.role === 'person' ? 'asked' : said.role === 'tade' ? 'reply' : 'tade',
      from: said.role === 'person' ? said.author : '',
      text: said.text ?? '(no longer kept)',
      tool: '',
      outcome: '',
      call: null,
      streaming: false,
    })
  }
  return {
    lines,
    rev: held.turn ? `t${held.turn.seq}` : 't0',
    busy: held.link === 'live' && held.turn?.busy === true,
    whose: '',
    mine: held.link === 'live',
    known: [],
  }
}

/**
 * One linked server, folded into what this machine's own projection is built
 * from (`AwayHeld`, the collections; `SnapshotInput` with a lifetime and a
 * reach). Every project the server named — by a task, a look or a glance — is
 * one, open; every task it streamed is one, with its mark and `rev` from the
 * server's own projection where it glanced, else from its lines.
 */
export function placeCollections(held: ServerHeld, now: number): AwayHeld {
  // The same held value is the same answer: the beat asks every second, and
  // the fold reads the whole stream. A new one comes only when something moved.
  const was = FOLDED.get(held)
  if (was !== undefined) return was
  const made = foldPlace(held, now)
  FOLDED.set(held, made)
  return made
}

const FOLDED = new WeakMap<ServerHeld, AwayHeld>()

function foldPlace(held: ServerHeld, now: number): AwayHeld {
  const machine = serverMachine(held)
  const glance = held.glance && 'said' in held.glance ? held.glance.said : null
  const lines = [...(held.lines ?? [])]
  const worked = workedThere(lines)
  const runs = runsThere(lines)
  const spent = spendThere(lines)
  const told = new Map((glance?.tasks ?? []).map((one) => [one.task, one]))
  const queued = new Map((glance?.queue ?? []).map((one) => [one.task, one]))
  const standing = held.standing ?? new Map<string, StandingHeld>()
  const tasks: TaskIn[] = []
  const names = new Set<string>()
  for (const project of machine.projects) {
    names.add(project.name)
    for (const agent of project.agents) {
      // What that server's Tade holds: what its glance named, and anything its
      // lines say is going, waits or is queued. A task its Tade let go of long
      // ago is in its stream and in no list there, so in none here.
      if (!told.has(agent.id) && !queued.has(agent.id) && !listedThere(agent)) continue
      const said = told.get(agent.id)
      const queue = queued.get(agent.id)
      const mark: AgentMark = said?.mark ?? agent.mark
      const rev = said?.rev ?? agent.rev
      // What may be asked follows the revision settled on — the server's own
      // projection's, where it glanced — as the window offers its verbs (`TASK_VERBS`).
      const can = rev === null ? [] : agent.can.length > 0 ? agent.can : AGENT_VERBS
      tasks.push({
        id: agent.id,
        project: project.name,
        state: stateFor(mark, queue !== undefined),
        mark,
        reason: said?.approval
          ? { kind: 'approval', tool: said.approval.tool, also: 0 }
          : { kind: 'clause', said: said?.reason ?? agent.reason },
        stalled: said?.stalled ?? false,
        parked: said?.parked ?? agent.parked,
        createdAt: agent.movedAt ?? 0,
        movedAt: moment(said?.movedAt) ?? agent.movedAt,
        title: said?.title ?? agent.title ?? '',
        intent: '',
        branch: '',
        ahead: null,
        behind: null,
        dirty: null,
        workspace: 'worktree',
        shared: false,
        effort: '',
        done: null,
        produces: null,
        harness: agent.runsOn?.harness ?? '',
        model: agent.runsOn?.model ?? '',
        account: '',
        origin: { kind: 'you', name: '' },
        agents: mark === 'working' || mark === 'idle' || mark === 'needs-you' ? 1 : 0,
        lanes: 0,
        question: said?.question ?? false,
        approval:
          said?.approval == null
            ? null
            : {
                id: said.approval.id,
                tool: said.approval.tool,
                sinceAt: moment(said.approval.since) ?? now,
                command: said.approval.command,
              },
        finished: mark === 'done',
        queue: queue?.state.kind ?? '',
        lane: mark === 'working' || mark === 'idle' || mark === 'needs-you' ? 'running' : 'stopped',
        starts: 0,
        can: can.filter((verb) => AGENT_VERBS.includes(verb)).map((verb) => ({ verb, how: 'now' })),
        ...(said?.waitsOn === undefined
          ? {}
          : { waitsOn: said.waitsOn.map((one) => ({ task: one.task, why: one.why ?? '' })) }),
        ...(said?.gate === undefined ? {} : { gate: said.gate }),
        cannot: [
          ...(rev === null ? AGENT_VERBS.map((verb) => ({ verb, why: NOT_SAID })) : []),
          ...['model', 'thinking', 'account', 'branch'].map((verb) => ({ verb, why: NOT_SENT })),
        ],
        spend: spent[agent.id] ?? noSpend(),
        ...(rev === null ? {} : { rev }),
        checks: { state: said?.checks ?? 'unknown', failed: [], missing: [], overridden: false },
        review: null,
        vitals: vitalsThere(
          agent.runsOn,
          worked.get(agent.id),
          spent[agent.id],
          runs.get(agent.id),
        ),
      })
    }
  }
  for (const project of glance?.projects ?? []) names.add(project.name)
  for (const name of standing.keys()) names.add(name)
  const glanced = new Map((glance?.projects ?? []).map((one) => [one.name, one]))
  const projects: ProjectIn[] = [...names].sort().map((name) => {
    const remote = machine.projects.find((one) => one.name === name)
    const said = glanced.get(name)
    const rev = said?.rev ?? remote?.rev ?? null
    const running = tasks.filter((one) => one.project === name && one.mark === 'working').length
    return {
      name,
      title: '',
      open: said?.open ?? true,
      changes: 0,
      can: rev === null ? [] : [{ verb: 'add', how: 'now' }],
      cannot: rev === null ? [{ verb: 'add', why: NOT_SAID }] : [{ verb: 'close', why: NOT_SENT }],
      desk: deskOf(said, standing.get(name), running),
      ...(rev === null ? {} : { rev }),
    }
  })
  const queue: QueueIn[] = (glance?.queue ?? []).map((one) => ({
    task: one.task,
    project: one.project,
    state: stateOf(one.state),
    order: one.order,
    ...(one.place === null ? {} : { place: one.place }),
    waitsOn: one.waitsOn.map((after) => ({ task: after.task, why: after.why ?? '' })),
  }))
  return {
    projects,
    tasks,
    queue,
    findings: null,
    notes: [],
    plans: [],
    intake: [],
    sources: [],
    runs: [],
    warnings: held.glance && 'unsaid' in held.glance ? [held.glance.unsaid] : [],
    machineUpSince: null,
    spendSince: null,
    checks: null,
    talk: talkThere(held),
  }
}

/** `deriveState`'s word for what the server's projection marked, as near as the mark says. */
function stateFor(mark: AgentMark, queued: boolean): TaskIn['state'] {
  if (queued) return 'queued'
  switch (mark) {
    case 'working':
    case 'idle':
      return 'working'
    case 'needs-you':
      return 'blocked'
    case 'failed':
      return 'failed'
    case 'parked':
      return 'parked'
    case 'done':
      return 'review'
    default:
      return 'working'
  }
}
