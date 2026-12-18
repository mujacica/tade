import type { TadeEvent } from './events.ts'
import { joined } from './queue.ts'

// A tool call that failed because of the harness or Tade, not because of what the agent asked.
//
// On 2026-12-17 a Pi Durable agent's `read` of a wide screenshot failed — no image processor was
// configured to shrink it — and nobody was told: the failure sat in the agent's lane under a
// `<harness>` title until somebody looked. An agent's own command failing (a test that is red, a
// file that is not there) is its business and it carries on; a harness that cannot do what every
// agent will ask of it again is Tade's, and nothing else will notice it.
//
// So the two are told apart **where they are known**: the harness declares a fault on the
// `tool_result` it sends (`WorkerSignal`'s `fault`), from its own structured record — Pi
// Durable's diagnostic codes, Tade's own relay's — and nothing downstream reads a result's words
// to guess. The workbench writes each one as a `harness_fault` line (kind, harness, tool, whether
// it was healed — never the agent's words or a path), telemetry reports a kind once as Tade's own
// trouble and counts every one, and the window makes **one** parked proposal per kind for the
// orchestrator to decide, however many agents hit it and however often: a recurring fault is one
// fix (`standingFaultWork`). Where a kind has a remedy that changes nothing of the person's — a
// retry, a picture prepared again in memory — the harness applies it in place and says so
// (`healed`); that is reported and said, and never proposed.
//
// Pure: events in, facts and sentences out.

/** The kinds of fault a harness may declare, each a cause in Tade or the harness. */
export const HARNESS_FAULTS = [
  /** A picture the harness could not prepare for the model: no processor, or one that failed. */
  'image_unprepared',
  /** A tool the harness could not run: not there, or not offered to the request. */
  'tool_unavailable',
  /** One of Tade's own tools could not reach the window: the relay or its socket went. */
  'tade_unreachable',
  /** The harness broke its own contract running a tool: an invalid park, a malformed result. */
  'harness_error',
  /**
   * The provider's own check before a turn — Claude Code's `claude auth status` — did not answer:
   * stopped at its deadline or failed by itself. Declared outside any tool call.
   */
  'status_check',
] as const
export type HarnessFault = (typeof HARNESS_FAULTS)[number]

/** What each kind means, in the words a proposal and the orchestrator use. */
export const HARNESS_FAULT_MEANS: Readonly<Record<HarnessFault, string>> = {
  image_unprepared: 'a picture the harness could not prepare for the model',
  tool_unavailable: 'a tool the harness could not run',
  tade_unreachable: "one of Tade's own tools that could not reach Tade",
  harness_error: 'the harness failing while it ran a tool',
  status_check: "a provider's sign-in check before a turn that did not answer",
}

/** The kinds a harness declares outside any tool call, whose failure is not a tool call's. */
const OUTSIDE_TOOL_CALLS: ReadonlySet<HarnessFault> = new Set<HarnessFault>(['status_check'])

/** What failed, as a sentence about a fault of `kind` opens. */
export function faultFailed(kind: HarnessFault): string {
  return OUTSIDE_TOOL_CALLS.has(kind)
    ? "Agents' harnesses failed outside any tool call"
    : "Agents' tool calls failed"
}

/** Who fault work is made by, as `taskOrigin` reads it. */
export const FAULT_BY = 'extension:faults'

/** The name fault work of a kind starts with: numbered after the first, since names are never reused. */
export function faultSlug(kind: HarnessFault): string {
  return `harness-fault-${kind.replace(/_/g, '-')}`
}

/** What the journal says about one kind of fault. */
export interface FaultFacts {
  kind: HarnessFault
  /** Every occurrence, healed or not. */
  count: number
  /** Those the harness could not heal. */
  unhealed: number
  /** The tasks whose agents hit it, in the order they first did. */
  tasks: string[]
  harnesses: string[]
  tools: string[]
  /** When it was first and last seen, in ms. */
  since: number | null
  last: number | null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A `harness_fault` line's kind, or null for anything else. */
export function faultKindOf(event: TadeEvent): HarnessFault | null {
  if (event.type !== 'harness_fault') return null
  const kind = str(event.detail.kind)
  return (HARNESS_FAULTS as readonly string[]).includes(kind) ? (kind as HarnessFault) : null
}

/** Every occurrence of `kind` the journal holds, counted (`since` narrows it to the newer). */
export function faultsIn(events: readonly TadeEvent[], kind: HarnessFault, since = 0): FaultFacts {
  const out: FaultFacts = {
    kind,
    count: 0,
    unhealed: 0,
    tasks: [],
    harnesses: [],
    tools: [],
    since: null,
    last: null,
  }
  const add = (list: string[], value: string) => {
    if (value && !list.includes(value)) list.push(value)
  }
  for (const event of events) {
    if (faultKindOf(event) !== kind) continue
    const at = Date.parse(event.ts)
    if (Number.isFinite(at) && at < since) continue
    out.count += 1
    if (event.detail.healed !== true) out.unhealed += 1
    add(out.tasks, event.task ?? '')
    add(out.harnesses, str(event.detail.harness))
    add(out.tools, str(event.detail.tool))
    if (Number.isFinite(at)) {
      out.since = out.since === null ? at : Math.min(out.since, at)
      out.last = out.last === null ? at : Math.max(out.last, at)
    }
  }
  return out
}

/**
 * How long a kind the orchestrator decided to leave is not proposed again. A day: a fault that
 * comes back tomorrow is news, and one that comes back every minute is not news every minute.
 */
export const LEFT_QUIET_MS = 24 * 3_600_000

/**
 * Where fault work of `kind` in `project` stands, from the journal. `standing`: the newest made and
 * neither finished nor removed. `left`: the orchestrator left it within `LEFT_QUIET_MS`. Either
 * way a new occurrence is counted on it and never proposed again — one kind is one piece of work.
 * `since`: when the newest one ended, so what is proposed next counts only what came after it.
 */
export function faultWorkOf(
  events: readonly TadeEvent[],
  project: string,
  kind: HarnessFault,
  now: number,
): { standing: string | null; left: string | null; since: number } {
  const stem = `${project}/${faultSlug(kind)}`
  const ours = (task: string | null): task is string =>
    task !== null &&
    (task === stem || (task.startsWith(`${stem}-`) && /^\d+$/.test(task.slice(stem.length + 1))))
  const made: string[] = []
  const endedAt = new Map<string, number>()
  const leftAt = new Map<string, number>()
  for (const event of events) {
    if (!ours(event.task)) continue
    const at = Date.parse(event.ts)
    if (event.type === 'task_created' && event.detail.by === FAULT_BY) made.push(event.task)
    else if (event.type === 'task_done' || event.type === 'task_removed') {
      if (!endedAt.has(event.task)) endedAt.set(event.task, at)
    } else if (event.type === 'proposal_decided' && event.detail.decision === 'leave') {
      leftAt.set(event.task, at)
    }
  }
  const newest = made.at(-1)
  if (newest === undefined) return { standing: null, left: null, since: 0 }
  const ended = endedAt.get(newest)
  if (ended === undefined) return { standing: newest, left: null, since: 0 }
  const left = leftAt.get(newest)
  const quiet = left !== undefined && now - left < LEFT_QUIET_MS
  return { standing: null, left: quiet ? newest : null, since: ended }
}

/** The next free name for fault work of `kind`: the stem, then numbered. */
export function nextFaultSlug(
  events: readonly TadeEvent[],
  project: string,
  kind: HarnessFault,
): string {
  const stem = faultSlug(kind)
  const used = new Set(events.map((event) => event.task).filter((task) => task !== null))
  for (let n = 1; ; n++) {
    const slug = n === 1 ? stem : `${stem}-${n}`
    if (!used.has(`${project}/${slug}`)) return slug
  }
}

/** How a count of times is said. */
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** Who hit it and where, in one clause. */
function hitBy(facts: FaultFacts): string {
  const where = facts.tools.length > 0 ? ` in ${joined(facts.tools)}` : ''
  const on = facts.harnesses.length > 0 ? ` on ${joined(facts.harnesses)}` : ''
  const who =
    facts.tasks.length > 0
      ? `, by ${facts.tasks.length === 1 ? 'the agent on' : 'the agents on'} ${joined(facts.tasks)}`
      : ''
  return `${times(facts.count)}${where}${on}${who}`
}

/** What the orchestrator is told about a kind made into parked work. */
export function faultTold(facts: FaultFacts, task: string): string {
  return [
    `${faultFailed(facts.kind)} because of the harness or Tade, not their own commands: ${HARNESS_FAULT_MEANS[facts.kind]} (${facts.kind}), ${hitBy(facts)}.`,
    "It is reported to Sentry as Tade's own trouble.",
    `It is parked as ${task}: decide it with tade_proposal_decide — start it to have an agent fix the cause in Tade, or leave it with your reason.`,
    'One agent on it, never one per agent that hit it: later failures of this kind are counted on it and not proposed again.',
  ].join(' ')
}

/** What is said where no project here is Tade's own code, so there is nowhere to fix it. */
export function faultToldNowhere(facts: FaultFacts): string {
  return [
    `${faultFailed(facts.kind)} because of the harness or Tade, not their own commands: ${HARNESS_FAULT_MEANS[facts.kind]} (${facts.kind}), ${hitBy(facts)}.`,
    "It is reported to Sentry as Tade's own trouble. No project open here is Tade's own repository, so no work was made for it: where Tade reports to a Sentry project somebody watches, the sentry.new-errors watch turns it into work there.",
  ].join(' ')
}

/** What the agent that fixes it is told. */
export function faultPrompt(facts: FaultFacts): string {
  return [
    `${faultFailed(facts.kind)} with a fault the harness declares as its own or Tade's, not the agents': ${HARNESS_FAULT_MEANS[facts.kind]} (${facts.kind}), ${hitBy(facts)}.`,
    'Find the cause in Tade or its harness and fix it there, so no agent hits it again — never by changing the work of the agents that hit it.',
    'Where a remedy changes nothing of the person’s (a retry, preparing something again in memory), it may be applied in place and said, as the healed faults are (packages/core/src/faults.ts).',
    'What is known is in your context file: the kind, the counts, which harness and tool, and which agents. Their words and their files were never recorded with it.',
  ].join(' ')
}

/** The context file of fault work. */
export function faultContext(facts: FaultFacts): string {
  const at = (ms: number | null) => (ms === null ? 'unknown' : new Date(ms).toISOString())
  return [
    `# ${HARNESS_FAULT_MEANS[facts.kind]} (${facts.kind})`,
    '',
    `- seen ${times(facts.count)}, ${facts.unhealed} of them not healed in place`,
    `- first ${at(facts.since)}, last ${at(facts.last)}`,
    `- harness: ${facts.harnesses.join(', ') || 'not said'}`,
    `- tool: ${facts.tools.join(', ') || 'not said'}`,
    `- agents: ${facts.tasks.join(', ') || 'not said'}`,
    '',
    'Where the kind is declared: the harness reads its own record (Pi Durable: `faultOf` in packages/harnesses/durable/src/signals.ts, from each tool result’s diagnostic codes) and says it on the `tool_result` signal’s `fault`. The journal’s `harness_fault` lines are every occurrence; `tade logs` shows them.',
    '',
  ].join('\n')
}
