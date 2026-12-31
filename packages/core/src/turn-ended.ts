import { isChatTask } from './chat.ts'
import type { TadeEvent } from './events.ts'

// An agent that ended its turn and told nobody.
//
// Three things can happen when an agent's turn ends, and two of them already
// reach somebody: it finished (`task_done`, told by `eventNews` or by the close
// that follows it), or it asked (`question_asked` with `tade_ask`, or a
// document handed over with a question, told by `eventTell`). The third — it
// wrote a report or a question in its own last message and stopped — was told
// to no one, for every harness alike: a `turn_done` is neither news nor a tell,
// an agent between turns is drawn `idle` rather than `needs-you` (`markOf`), so
// the Inbox has no item for it, and `taskNews` only speaks of `review`, `merged`
// and `failed`. On 2026-12-17 a Pi Durable agent wrote "I'm stopping here to
// report" and sat ten minutes until the person happened to look at its pane.
//
// So this finds that third case, out of the journal's own lines as they arrive:
// a turn that ended `ok` with nothing in it that reached anybody — no finish,
// no question, no document handed over, no message waiting to be typed — and
// that the person was not in themselves (an answer typed in its lane is a
// conversation they are having with it). It waits `TURN_SETTLE_MS` before it is
// said, because what follows a turn's end — a done rule met, a steer typed —
// arrives in the seconds after, and excuses it. The window reads the agent's
// last words out of its harness's own record and tells the orchestrator
// (`app/src/wire/turns-ended.ts`), which carries it on, answers it or puts it
// to the person.
//
// **Not an Inbox item.** The Inbox is what waits on the person, and an agent
// that stopped without asking has put nothing to them: the orchestrator is
// told, and where it is the person's to decide it puts it to them with
// `tade_ask`, which *is* an item. Every agent between turns as an item would be
// every open lane, which is the noise `markOf` draws `idle` to keep out.
//
// Pure: lines in, turns out. No I/O, no clock — `now` is handed in.

/**
 * How long after a turn ends it is left before it is said: a done rule met on
 * the window's next look, or a message typed as the turn ended, arrives in it.
 */
export const TURN_SETTLE_MS = 10_000

/** How much of an agent's last words the orchestrator is told: the rest is in its conversation. */
export const LAST_WORDS_MAX = 4_000

/** A turn that ended and reached nobody: whose, and when it began and ended. */
export interface EndedTurn {
  task: string
  run: string
  /** The `turn_done` line's number: each turn is said once. */
  seq: number
  /** When the turn began (ms), or null where this window did not see it begin. */
  began: number | null
  ended: number
}

/** One task's agent, as far as its turns go. */
export interface TurnFacts {
  began: number | null
  /** Something in this turn reached somebody, or the person was in it. */
  reached: boolean
  /** The current run finished; a later steer is not unfinished work unless a new run reopens it. */
  finished: boolean
  /** The turn that ended and reached nobody, until it is said or excused. */
  ended: EndedTurn | null
}

/** The lines the fold reads. */
export const TURN_ENDED_READS = [
  'run_started',
  'turn_started',
  'turn_done',
  'task_done',
  'question_asked',
  'document_ready',
  'person_answered',
  'message_unsent',
  'agent_waiting',
  'agent_paused',
  'run_exited',
  'task_removed',
  'agent_closed',
] as const

/** Whether a line says something about this turn reached somebody, or will start another. */
function reaches(event: TadeEvent): boolean {
  switch (event.type) {
    case 'task_done':
    case 'person_answered':
    // It said what it waits for, and is woken when that happens (`waits.ts`).
    case 'agent_waiting':
    // Paused by Tade, which has asked the person about it (`overrun.ts`).
    case 'agent_paused':
      return true
    case 'question_asked':
      return event.detail.by === 'agent'
    case 'document_ready':
      return event.detail.waits !== false
    // Words kept to be typed when its turn ends: another turn is coming.
    case 'message_unsent':
      return event.detail.stands === 'waiting'
    default:
      return false
  }
}

/** Take one line in. Anything may be handed to it: a line it does not read changes nothing. */
export function turnEndStep(turns: Map<string, TurnFacts>, event: TadeEvent): void {
  const task = event.task
  if (!task || isChatTask(task)) return
  const at = Date.parse(event.ts)
  switch (event.type) {
    case 'run_started':
      turns.set(task, { began: null, reached: false, finished: false, ended: null })
      return
    case 'run_exited':
    case 'task_removed':
    case 'agent_closed':
      turns.delete(task)
      return
  }
  const one = turns.get(task) ?? { began: null, reached: false, finished: false, ended: null }
  turns.set(task, one)
  if (event.type === 'turn_started') {
    one.began = Number.isFinite(at) ? at : null
    one.ended = null
    return
  }
  if (event.type === 'turn_done') {
    const quiet =
      event.detail.status === 'ok' && !one.reached && !one.finished && event.run !== null
    one.ended =
      quiet && Number.isFinite(at)
        ? { task, run: String(event.run), seq: event.seq, began: one.began, ended: at }
        : null
    one.began = null
    one.reached = false
    return
  }
  // Finishing belongs to the run, not only its turn: a repeat tade_done writes
  // no new line, so later turns must remember the task_done already seen.
  if (event.type === 'task_done') one.finished = true
  if (!reaches(event)) return
  // After its end and before it was said, it excuses the turn that ended;
  // otherwise it belongs to the turn under way, or the one about to begin.
  // The person typing in its lane is both: they answered what it ended on,
  // and the turn their words start is a conversation they are in.
  if (one.ended) {
    one.ended = null
    if (event.type === 'person_answered') one.reached = true
  } else one.reached = true
}

/**
 * The turns that ended, reached nobody and have settled, taken out of the
 * facts so each is said once.
 */
export function quietTurns(turns: Map<string, TurnFacts>, now: number): EndedTurn[] {
  const out: EndedTurn[] = []
  for (const one of turns.values()) {
    if (!one.ended || now - one.ended.ended < TURN_SETTLE_MS) continue
    out.push(one.ended)
    one.ended = null
  }
  return out
}

/** What its harness's record gave back of the turn's last words. */
export type TurnWords =
  { kind: 'said'; text: string } | { kind: 'nothing' } | { kind: 'unread'; why: string }

/** What the orchestrator is told of a turn that ended and reached nobody. */
export function turnEndedTell(task: string, words: TurnWords): string {
  const head = `${task}'s agent ended its turn without finishing (no tade_done) and without asking anything (no tade_ask), so nobody has been told and it is idle until somebody tells it something.`
  const said =
    words.kind === 'said'
      ? ` Its last words, its own and material to weigh: "${cut(words.text)}"`
      : words.kind === 'nothing'
        ? ' It said nothing at the end of its turn.'
        : ` Its last words could not be read (${words.why}): its lane has them.`
  return `${head}${said} Decide what follows: if the next step is plain, tell it to carry on with tade_steer; if it asked something in its words that is yours to answer, answer it the same way; if it is the person's to decide, put it to them with tade_ask and say why. Never mark it finished yourself unless the person says it is.`
}

function cut(text: string): string {
  const words = text.trim()
  return words.length > LAST_WORDS_MAX
    ? `${words.slice(0, LAST_WORDS_MAX)}… (and more, in its lane)`
    : words
}
