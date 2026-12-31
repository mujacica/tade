import type { TadeEvent } from './events.ts'
import { judgedSays, settledSays } from './gate.ts'
import { ago } from './history.ts'
import { leftoversIn, reportedCount } from './leftovers.ts'
import type { TaskState } from './model.ts'
import { refusalOf } from './refused.ts'
import { scratchSaid } from './scratch.ts'
import { cutOffBy } from './sleep.ts'
import { unsentSaid } from './unsent.ts'

// What an agent has actually been doing.
//
// `historyFrom` answers which task moved last, and `summarise` batches what
// happened across all of them into one spoken line. Neither answers the
// question you actually ask about a single agent — "what has it been up to?" —
// which is about the work: how much of it, of what kind, and what stopped.
//
// Pure: events in, an account out, `now` passed.

export interface ToolUse {
  tool: string
  count: number
}

export interface WorkSummary {
  task: string
  /** Nothing about this task was in the journal at all. */
  empty: boolean
  turns: number
  tools: number
  /** Distinct tools, most used first. */
  used: ToolUse[]
  /**
   * Things that ran which would have needed asking under a policy: worth
   * seeing afterwards even though nothing interrupted you at the time.
   */
  notable: string[]
  /** What it is waiting on right now, if anything. */
  waiting: string | null
  /**
   * What cut a turn of this agent's off the last time one was, as it was
   * recorded (`cutOffBy`): this machine asleep for how long, or the node its
   * box runs on restarting — null when nothing ever did.
   *
   * Its own field rather than one of `notable`, which is things that *ran*:
   * this is the answer to "why is there an hour missing in the middle of
   * this", and without it the machine's nap reads as the agent's own dead
   * time. Nothing else can say it afterwards — the harness's session shows a
   * turn that errored and a turn that began, which is what an agent that
   * failed and was retried by hand looks like too.
   */
  interrupted: string | null
  /** That it could not reach Tade, and what was done about it, the last time it was found so. */
  unheard?: string | null
  /** The last that was said of words it was not given. */
  unsent?: string | null
  /** That its worktree's setup was stopped at its deadline, so it began on a half-made tree. */
  setup?: string | null
  /** What became of its temporary folder once it was removed, where somebody may have to look. */
  scratch?: string | null
  /** Why it failed, if it did. */
  failed: string | null
  /** What it found and did not fix: before D4, the parked task each was made into. */
  left: string[]
  /** How many things it put on its list of leftovers (D4), never a task each. */
  listed: number
  /**
   * Where the work went or came from, as a sentence: another machine of the
   * person's took it over, or handed it here (`task_moved`, `task_taken`).
   */
  moved: string | null
  /** Why its agent was closed by itself (`agent_closed`), which an agent gone does not say. */
  closed: 'done' | 'idle' | null
  /** A gate's red verdict on its finished work that nobody has settled (`gate_judged`), as its lines say. */
  gate?: string | null
  /**
   * That the person last answered it in its own lane rather than through the
   * orchestrator (`person_answered`), which nothing else would say: a turn
   * started there reads like one Tade started.
   */
  answered?: boolean
  state: TaskState | null
  lastAt: number | null
}

export function summariseWork(
  events: readonly TadeEvent[],
  task: string,
  now: number,
): WorkSummary {
  const summary: WorkSummary = {
    task,
    empty: true,
    turns: 0,
    tools: 0,
    used: [],
    notable: [],
    waiting: null,
    interrupted: null,
    unheard: null,
    unsent: null,
    setup: null,
    scratch: null,
    failed: null,
    left: [],
    listed: 0,
    moved: null,
    closed: null,
    answered: false,
    state: null,
    lastAt: null,
  }
  const counts = new Map<string, number>()
  // Waiting is a balance, not a flag: a request opens it, an answer closes it.
  const open = new Map<string, string>()

  for (const event of events) {
    if (event.task !== task) continue
    summary.empty = false
    const at = Date.parse(event.ts)
    const when = Number.isNaN(at) ? now : at
    summary.lastAt = Math.max(summary.lastAt ?? when, when)

    const requestId = String(event.detail.requestId ?? '')
    switch (event.type) {
      case 'tool_call': {
        summary.tools += 1
        const tool = String(event.detail.tool ?? 'something')
        counts.set(tool, (counts.get(tool) ?? 0) + 1)
        if (event.detail.tier === 'hard' && typeof event.detail.summary === 'string') {
          summary.notable.push(event.detail.summary)
        }
        break
      }
      case 'turn_done':
        summary.turns += 1
        break
      case 'failed':
        summary.failed = String(event.detail.error ?? 'no reason given')
        break
      case 'agent_unheard':
        // The last one wins: what was done about it most recently is what is true.
        summary.unheard = event.detail.mended
          ? `It could not reach Tade for a while — every Tade call it made was refused — until it was ${String(event.detail.mended)}.`
          : 'It cannot reach Tade: every Tade call it makes is refused, and it could not be mended.'
        break
      // Tade's own trouble, said once per kind: the agent carried on either way.
      case 'harness_fault': {
        const kind = String(event.detail.kind ?? 'a fault')
        const said = `A tool call failed because of the harness, not its own command (${kind}).`
        if (!summary.notable.includes(said)) summary.notable.push(said)
        break
      }
      case 'folder_reached': {
        // Never whose: this is said where an agent may read it.
        const said =
          event.detail.blocked === true
            ? 'It was blocked from a folder outside its project.'
            : 'It reached for a folder outside its project, which was reported and not stopped.'
        if (!summary.notable.includes(said)) summary.notable.push(said)
        break
      }
      case 'message_unsent':
        summary.unsent = unsentSaid(event)
        break
      case 'setup_cut_short':
        summary.setup = `Its worktree's setup, ${String(event.detail.command ?? 'its command')}, was stopped at its deadline, so it began with what had been installed by then.`
        break
      case 'egress_refused': {
        // A credential wanted is said once, in its own words; its retries are not news.
        const wanted = refusalOf(event)
        if (wanted?.again) break
        summary.notable.push(
          wanted
            ? `Its model calls were refused: ${wanted.says}.`
            : `Its way out refused something (${String(event.detail.why ?? 'a refusal')}).`,
        )
        break
      }
      case 'egress_mended':
        summary.notable.push('Its model calls went through again.')
        break
      case 'box_started':
        summary.notable.push(
          `It ran in a box (${String(event.detail.box ?? 'unnamed')}) on ${String(event.detail.node ?? 'a node')}.`,
        )
        break
      case 'box_reopened':
        summary.notable.push(
          `It was come back to in its box (${String(event.detail.box ?? 'unnamed')}) on ${String(event.detail.node ?? 'a node')}.`,
        )
        break
      case 'box_stopped':
        summary.notable.push('Its box was stopped.')
        break
      case 'preview_opened':
        summary.notable.push(
          `It offered port ${String(event.detail.port ?? '?')} in its box as a preview${event.detail.label ? ` (${String(event.detail.label)})` : ''}.`,
        )
        break
      case 'recording_kept':
        summary.notable.push(
          `It kept a recording${event.detail.label ? ` of ${String(event.detail.label)}` : ''} for its review.`,
        )
        break
      case 'preview_closed':
      case 'box_paused':
      case 'box_resumed':
      case 'node_back':
      case 'node_drained':
      case 'server_updated':
      case 'server_restarted':
        break
      case 'node_lost':
        summary.notable.push(
          `Its node, ${String(event.detail.node ?? 'unnamed')}, went quiet and was taken as lost.`,
        )
        break
      case 'environment_built':
        summary.notable.push(
          event.detail.ok === true
            ? 'Its environment was built, and its tests passed in it.'
            : `Its environment could not be built: it stopped at ${String(event.detail.failed ?? 'a step')}.`,
        )
        break
      case 'blueprint_proposed':
        summary.notable.push(
          `It proposed an environment for ${String(event.detail.project ?? 'its project')}, which waits for a person to apply it.`,
        )
        break
      case 'blueprint_applied':
        summary.notable.push(
          `An environment was applied for ${String(event.detail.project ?? 'its project')}.`,
        )
        break
      case 'blueprint_dismissed':
      case 'environment_retried':
        break
      case 'scratch_saved':
      case 'scratch_kept':
        // A folder kept says where what was saved is, so the last one is all of it.
        summary.scratch = scratchSaid(event)
        break
      case 'agent_paused':
        summary.notable.push('It was paused at its time limit, and waits for the person.')
        break
      case 'agent_continued':
        // The last one wins: two naps in an afternoon is one gap worth
        // explaining, and it is the one somebody is looking at.
        summary.interrupted = cutOffBy(event.detail)
        break
      case 'permission_request':
        if (requestId) open.set(requestId, String(event.detail.summary ?? 'a decision'))
        break
      case 'permission_granted':
      case 'permission_denied':
        if (requestId) open.delete(requestId)
        break
      case 'run_exited':
        // Whatever it was holding is moot once it has gone.
        open.clear()
        break
      // Stopped to ask the person about its document, until it is answered:
      // decided about, told something and working again, or finished.
      case 'document_ready':
        if (event.detail.waits !== false) {
          const asked = typeof event.detail.asked === 'string' ? event.detail.asked.trim() : ''
          open.set(DOCUMENT, asked ? `a decision about its document: ${asked}` : 'a decision')
        }
        break
      case 'document_triaged':
      case 'turn_started':
      case 'task_done':
        open.delete(DOCUMENT)
        break
      // Answered in its own lane: what it asked is not waiting on anybody.
      case 'person_answered':
        open.delete(DOCUMENT)
        summary.answered = true
        break
      case 'state_change':
        if (typeof event.detail.state === 'string') summary.state = event.detail.state as TaskState
        break
      case 'leftovers_reported':
        summary.left.push(...leftoversIn(event).map((one) => one.task))
        summary.listed += reportedCount(event) - leftoversIn(event).length
        break
      // Found stuck (`stalls.ts`): the sentence says what and what to do.
      case 'stall_found':
        if (event.detail.gone !== true && typeof event.detail.says === 'string')
          summary.notable.push(event.detail.says)
        break
      // Moved off a plan running out (`swap.ts`): the sentence says from where to where.
      case 'account_swapped':
        if (typeof event.detail.says === 'string') summary.notable.push(event.detail.says)
        break
      case 'agent_closed':
        summary.closed = event.detail.idle_ms === undefined ? 'done' : 'idle'
        break
      case 'run_started':
        summary.closed = null
        summary.answered = false
        break
      case 'task_moved':
        summary.moved = `It went to ${String(event.detail.to ?? 'another machine')}, where it is ${String(event.detail.as ?? 'a task of its own')}, and its conversation stayed here.`
        break
      case 'task_taken':
        summary.moved = `It came from ${String(event.detail.from ?? 'another machine')}, where it was ${String(event.detail.was ?? 'a task of its own')}.`
        break
      // A gate's verdict on its finished work, in its thread: a short line per point and the shots.
      case 'gate_judged':
        summary.gate = event.detail.state === 'failed' ? judgedSays(event) : null
        break
      // Settled, whoever decided it is said.
      case 'gate_settled':
        summary.gate = null
        summary.notable.push(settledSays(event))
        break
      case 'task_handing':
        // Let go of, it says why in a whole sentence of its own.
        summary.moved =
          typeof event.detail.ended === 'string'
            ? event.detail.ended
            : `It is being handed to ${String(event.detail.to ?? 'another machine')}: its agent was told to commit and push ${String(event.detail.branch ?? 'its branch')}.`
        break
      default:
        break
    }
  }

  summary.used = [...counts.entries()]
    .map(([tool, count]) => ({ tool, count }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))
  summary.waiting = [...open.values()].at(-1) ?? null
  return summary
}

/** Where a document handed over waits among what it is waiting on: never a request's id. */
const DOCUMENT = '\u0000document'

/**
 * The same thing, as something you would say out loud. Short on purpose: down
 * an earbud, three clauses is the most anyone can follow.
 */
export function describeWork(summary: WorkSummary, now: number): string {
  const name = short(summary.task)
  if (summary.empty) return `Nothing recorded for ${name}.`

  const sentences: string[] = []
  const opening = summary.state ? `${name} is ${summary.state}` : name
  const work = describeEffort(summary)
  sentences.push(work ? `${opening}: ${work}.` : `${opening}, with nothing done yet.`)

  if (summary.interrupted)
    sentences.push(
      `${summary.interrupted.charAt(0).toUpperCase()}${summary.interrupted.slice(1)} part way through, and it was told to carry on.`,
    )
  if (summary.unheard) sentences.push(summary.unheard)
  if (summary.unsent) sentences.push(summary.unsent)
  if (summary.setup) sentences.push(summary.setup)
  if (summary.scratch) sentences.push(summary.scratch)
  if (summary.failed) sentences.push(`It failed: ${summary.failed}.`)
  if (summary.moved) sentences.push(summary.moved)
  if (summary.closed === 'done')
    sentences.push('Its agent was closed once it had finished; it can be opened again.')
  if (summary.closed === 'idle')
    sentences.push('Its agent was closed after doing nothing for a while; it can be opened again.')
  if (summary.answered) sentences.push('The person answered it in its own lane.')
  if (summary.waiting) sentences.push(`It is waiting on ${summary.waiting}.`)
  if (summary.gate) sentences.push(summary.gate)
  if (summary.left.length > 0) {
    const things = summary.left.length === 1 ? 'something' : `${summary.left.length} things`
    sentences.push(
      `It left ${things} it found and did not fix, put to the orchestrator as ${joinWords(summary.left)}.`,
    )
  }
  if (summary.listed > 0) {
    const things = summary.listed === 1 ? 'something' : `${summary.listed} things`
    sentences.push(`It left ${things} it found and did not fix, on its list for the orchestrator.`)
  }
  if (summary.notable.length > 0) {
    // Said afterwards precisely because nothing interrupted you at the time.
    const [first] = summary.notable
    const rest = summary.notable.length - 1
    sentences.push(rest > 0 ? `It ran ${first}, and ${rest} more like it.` : `It ran ${first}.`)
  }
  if (summary.lastAt !== null) sentences.push(`Last moved ${ago(now - summary.lastAt)}.`)
  return sentences.join(' ')
}

function describeEffort(summary: WorkSummary): string {
  const parts: string[] = []
  if (summary.tools > 0) parts.push(`${count(summary.tools, 'tool call')}`)
  if (summary.turns > 0) parts.push(`${count(summary.turns, 'turn')}`)
  if (parts.length === 0) return ''
  const mostly = summary.used.slice(0, 2).map((use) => use.tool)
  const how = mostly.length > 0 ? `, mostly ${joinWords(mostly)}` : ''
  return `${joinWords(parts)}${how}`
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

function short(task: string): string {
  return task.split('/').at(-1) ?? task
}
