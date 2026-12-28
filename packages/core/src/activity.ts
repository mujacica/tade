import type { ReadableEventType } from './event-names.ts'
import { type TadeEvent, typeNow } from './events.ts'

// What the agents did, counted, beside what they cost and how long they took.
//
// `spendFrom` adds up tokens and money and `runtimeFrom` adds up time; this
// adds up the rest of what the journal already says: how many turns the agents
// took and how long the longest was, how many ended in an error or were
// stopped, how often a conversation — an agent's or the orchestrator's — was compacted, how many
// questions were put to you, how many lines you said, and what was committed.
//
// A fold, like the others: nothing keeps a tally. It is handed lines as they
// are written and keeps a few numbers per thing counted — a turn is when it
// ended and how long it took, a commit its sha and its two counts — so asking
// it about any range is one pass over what it holds, and what it holds grows
// by the turn rather than by the line.
//
// Pure: lines in, counts out. No clock read (`now` is handed in), no I/O.

/** Every line this reads: one list, so a reader cannot quietly hand it less. */
export const ACTIVITY_EVENTS = [
  'turn_started',
  'turn_done',
  'commit_seen',
  'said',
  'orchestrator_compacted',
  'agent_compacted',
  'question_asked',
] as const satisfies readonly ReadableEventType[]

/** What the agents did inside one range. Every figure is a count of journal lines, or made of them. */
export interface Activity {
  /** Agents' turns that ended in the range (`turn_done` on a task). */
  turns: number
  /**
   * The longest of those whose beginning was written down, in ms. Null where
   * none was: a journal from before `turn_started` was written has turns with
   * ends and no beginnings, and their length is unknown rather than nought.
   */
  longestTurnMs: number | null
  /** Of `turns`, how many had a beginning, so `longestTurnMs` is the longest of these. */
  turnsTimed: number
  /** Of `turns`, how many ended in an error (`status: 'error'`). */
  failedTurns: number
  /** Of `turns`, how many were stopped before they finished (`status: 'aborted'`). */
  stoppedTurns: number
  /** Distinct agents that ended a turn in the range. */
  agents: number
  /** Times a conversation was compacted: an agent's (`agent_compacted`) or the orchestrator's. */
  compactions: number
  /** Distinct questions put to the person (`question_asked` with `to: 'person'`), by when first put. */
  questions: number
  /** Lines you said or typed to Tade (`said`). */
  messages: number
  /** Commits seen, each once by its sha, by when it was made, and the lines they added and removed. */
  commits: number
  added: number
  removed: number
}

export interface ActivityWindow {
  /** Only what happened at or after this. */
  since: number
}

export function noActivity(): Activity {
  return {
    turns: 0,
    longestTurnMs: null,
    turnsTimed: 0,
    failedTurns: 0,
    stoppedTurns: 0,
    agents: 0,
    compactions: 0,
    questions: 0,
    messages: 0,
    commits: 0,
    added: 0,
    removed: 0,
  }
}

/** One ended turn, as little as answers every question about it. */
interface Turn {
  at: number
  task: string
  /** How long, or -1 where its beginning was never written. */
  ms: number
  status: string
}

/** The same lines, folded as they are written and asked about any range. */
export class ActivityFold {
  private readonly turns: Turn[] = []
  /** When each run's turn under way began: a run's second `turn_started` is the same turn. */
  private readonly began = new Map<string, number>()
  private readonly commits = new Map<string, { at: number; added: number; removed: number }>()
  /** Each question put to the person, by its id, and when it first was. */
  private readonly questions = new Map<string, number>()
  private readonly said: number[] = []
  private readonly compacted: number[] = []
  private lines = 0

  /** How many lines it has counted: the same count asked the same question is the same answer. */
  get size(): number {
    return this.lines
  }

  add(event: TadeEvent): void {
    const type = typeNow(event.type)
    if (!(ACTIVITY_EVENTS as readonly string[]).includes(type)) return
    const at = Date.parse(event.ts)
    if (!Number.isFinite(at)) return
    this.lines++
    switch (type) {
      case 'turn_started': {
        const key = runKey(event)
        // Kept, not restarted: a harness saying again that a turn is under way
        // (pi does on every reconnect) is the same turn, as `runtimeFrom` reads it.
        if (key && !this.began.has(key)) this.began.set(key, when(event, at))
        break
      }
      case 'turn_done': {
        const key = runKey(event)
        const end = when(event, at)
        const start = key ? this.began.get(key) : undefined
        if (key) this.began.delete(key)
        // The orchestrator's turns are not agents' turns, and are not written as these.
        if (!event.task) break
        this.turns.push({
          at: end,
          task: event.task,
          ms: start === undefined ? -1 : Math.max(0, end - start),
          status: typeof event.detail.status === 'string' ? event.detail.status : '',
        })
        break
      }
      case 'commit_seen': {
        const sha = event.detail.sha
        // Each once by its sha: an older journal holds some several times over (`repeated`).
        if (typeof sha === 'string' && sha !== '' && this.commits.has(sha)) break
        const key = typeof sha === 'string' && sha !== '' ? sha : `line:${event.seq}`
        // When it was made, which a window catching up on work done while it
        // was shut knows better than the moment it noticed — as `statsFrom` reads it.
        const made = count(event.detail.at)
        this.commits.set(key, {
          at: made > 0 ? made : at,
          added: count(event.detail.added),
          removed: count(event.detail.removed),
        })
        break
      }
      case 'question_asked': {
        const id = event.detail.id
        if (event.detail.to !== 'person' || typeof id !== 'string') break
        if (!this.questions.has(id)) this.questions.set(id, at)
        break
      }
      case 'said':
        this.said.push(at)
        break
      case 'orchestrator_compacted':
      case 'agent_compacted':
        this.compacted.push(at)
        break
    }
  }

  /** What was done at or after `since`. */
  report(window: ActivityWindow): Activity {
    const since = window.since
    const out = noActivity()
    const agents = new Set<string>()
    for (const turn of this.turns) {
      if (turn.at < since) continue
      out.turns += 1
      agents.add(turn.task)
      if (turn.status === 'error') out.failedTurns += 1
      else if (turn.status === 'aborted') out.stoppedTurns += 1
      if (turn.ms < 0) continue
      out.turnsTimed += 1
      out.longestTurnMs = Math.max(out.longestTurnMs ?? 0, turn.ms)
    }
    out.agents = agents.size
    for (const commit of this.commits.values()) {
      if (commit.at < since) continue
      out.commits += 1
      out.added += commit.added
      out.removed += commit.removed
    }
    for (const at of this.questions.values()) if (at >= since) out.questions += 1
    out.messages = this.said.filter((at) => at >= since).length
    out.compactions = this.compacted.filter((at) => at >= since).length
    return out
  }
}

/** A list of lines, folded the way a window folds them as they are written. */
export function activityFolded(events: readonly TadeEvent[]): ActivityFold {
  const fold = new ActivityFold()
  for (const event of events) fold.add(event)
  return fold
}

export function activityFrom(events: readonly TadeEvent[], window: ActivityWindow): Activity {
  return activityFolded(events).report(window)
}

/** Which run a turn line is about: its own id, or its task's where it lost it. */
function runKey(event: TadeEvent): string | null {
  return event.run ?? (event.task ? `task:${event.task}` : null)
}

/** The moment the harness said it, where the line carries one, else when it was written. */
function when(event: TadeEvent, written: number): number {
  const said = count(event.detail.at)
  return said > 0 ? said : written
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}
