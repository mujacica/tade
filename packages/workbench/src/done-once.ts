import {
  clearsSays,
  type EventInput,
  finishedTasks,
  GATE_READS,
  type Gated,
  type GateStanding,
  gateHolds,
  gateSays,
  gateStep,
  gatesFrom,
  isTheirs,
  type TadeEvent,
  THEIR_WORDS,
} from '@tade/core'
import type { EventStore } from './events.ts'

// A task finishes once per time it is worked on. Its agent saying so and the
// orchestrator marking it can both arrive for the same finish — the
// orchestrator acting on an older look while the agent ends its turn — and a
// second `task_done` is a second time for everything that waits on it, with
// nothing to say which was meant. So whoever writes one asks the journal first.
//
// "Already finished" is the task's latest word being `task_done` (`finishedTasks`),
// not "some `task_done` ever": a task started again since, or sent back by its
// gate to an agent still running, has not finished this time yet, and one made again under the same name is new work.
//
// **One a gate holds has not finished to anybody yet**, so there the person's word is
// written, and wins (`@tade/core`'s `gate.ts`): their own mark, or their agent's `tade_done`
// after they told it to. Which words those are Tade reads in the journal itself (`theirDone`);
// an agent never says so. Everybody else is told what holds it and who can clear it.

const READS = [
  ...new Set<TadeEvent['type']>([
    ...GATE_READS,
    'task_done',
    'run_started',
    'gate_settled',
    'task_created',
    'task_removed',
    'message_sent',
    'person_answered',
  ]),
]

/** What saying a task is finished came to, for whoever said it. */
export type DoneCame =
  | {
      came: 'finished' /** The person's words its agent carried, where it is theirs. */
      person?: string
    }
  | { came: 'already'; by: string; at: string }
  /** Written down or not, it does not count as finished yet. */
  | { came: 'held'; standing: GateStanding }

/** Whether the journal already says this task is finished, as of its latest word. */
export async function finishedAlready(
  log: Pick<EventStore, 'read'>,
  task: string,
): Promise<boolean> {
  const lines = await log.read({
    task,
    types: ['task_done', 'run_started', 'gate_settled', 'task_created', 'task_removed'],
  })
  return finishedTasks(lines).has(task)
}

/** Whether the person told this task's agent to mark it finished (`theirDone`), which nothing holds up. */
export async function personSaidDone(
  log: Pick<EventStore, 'read'>,
  task: string,
): Promise<boolean> {
  return theirDone(await log.read({ task, types: READS }), task) !== null
}

/** Write a finish down, once, or say why it is not one. */
export async function finishOnce(
  log: { read: EventStore['read']; append(input: EventInput): Promise<TadeEvent> },
  task: string,
  how: { by: string; gated: Gated; now: number; run?: string | null },
  /** The rest of the line, made only where one is written. */
  detail: () => Promise<Record<string, unknown>>,
): Promise<DoneCame> {
  const lines = await log.read({ task, types: READS })
  const gates = gatesFrom(lines, how.gated)
  const standing = gates.get(task)
  const held = gateHolds(standing, how.now)
  const person = how.by === 'agent' ? theirDone(lines, task) : null
  if (finishedTasks(lines).has(task)) {
    if (!held || !standing) {
      const last = lines.findLast((one) => one.type === 'task_done')
      return { came: 'already', by: String(last?.detail.by ?? ''), at: last?.ts ?? '' }
    }
    if (!isTheirs(how.by) && person === null) return { came: 'held', standing }
  }
  const line = await log.append({
    type: 'task_done',
    task,
    ...(how.run ? { run: how.run } : {}),
    detail: { by: how.by, ...(await detail()), ...(person === null ? {} : { person }) },
  })
  gateStep(gates, line, how.gated)
  const now = gates.get(task)
  if (now && gateHolds(now, how.now)) return { came: 'held', standing: now }
  return { came: 'finished', ...(person === null ? {} : { person }) }
}

/** What an agent, or the orchestrator, is answered for saying a task is finished. */
export function doneSays(task: string, came: DoneCame): string {
  if (came.came === 'already') {
    const who = came.by === 'agent' ? 'its agent' : came.by === 'you' ? 'the person' : came.by
    return `${task} was finished already${who ? `, by ${who}` : ''}${came.at ? ` at ${came.at}` : ''}: nothing new was written.`
  }
  if (came.came === 'held') {
    return `${task} is not finished yet: it is ${gateSays(came.standing)}. ${clearsSays(came.standing)}`
  }
  return came.person === undefined
    ? `${task} is finished.`
    : `${task} is finished, on the person's word ("${came.person}"), whatever its check says.`
}

/**
 * The person's words telling this task's agent to mark it finished, said since it was last
 * started or sent back, or null. Only a line that is theirs: one sent with their name on it
 * (`message_sent`'s `by`), or typed in its lane as its harness heard it — never one an agent
 * reports (`how: 'agent'`), and never Tade's or the orchestrator's.
 */
export function theirDone(lines: readonly TadeEvent[], task: string): string | null {
  let said: string | null = null
  for (const line of lines) {
    if (line.task !== task) continue
    if (
      (line.type === 'run_started' && line.detail.back !== true) ||
      (line.type === 'gate_settled' && line.detail.how === 'sent back') ||
      line.type === 'task_created' ||
      line.type === 'task_removed'
    )
      said = null
    const words =
      line.type === 'message_sent' && isTheirs(line.detail.by)
        ? line.detail.said
        : line.type === 'person_answered' && line.detail.how === 'lane'
          ? line.detail.words
          : null
    if (typeof words !== 'string') continue
    // Said in a thread, theirs is what stands under the heading.
    const at = words.lastIndexOf(THEIR_WORDS)
    const own = (at < 0 ? words : words.slice(at + THEIR_WORDS.length)).trim()
    if (saysDone(own, task)) said = own
  }
  return said
}

const MARK =
  /^(?:(?:ok(?:ay)?|yes|yep|great|good|nice|perfect|fine|alright|all right|please|pls|just|now|then|so|and|can you|could you|would you|you can)[\s,.!:-]+)*(?:mark|set|close|count)\s+(.{0,60}?)\s*(?:as\s+|to\s+)?(?:done|finished|completed?)\b(.{0,40})$/is

/**
 * Whether a message is nothing but "mark it done". Narrow on purpose: one that asks for work
 * as well, sets a condition, or is about several tasks is not read as it, and then the gate
 * holds and says so, which costs a press; read too freely it would finish work nobody meant.
 */
export function saysDone(words: string, task: string): boolean {
  const said = MARK.exec(words.trim())
  if (!said) return false
  const what = (said[1] ?? '').toLowerCase()
  const after = (said[2] ?? '').toLowerCase()
  if (
    /\b(?:not|when|once|after|if|unless|until|before|and|but|then|or|first)\b/.test(
      `${what} ${after}`,
    )
  )
    return false
  if (/\b(?:tasks|both|all|two|them|others?)\b/.test(what)) return false
  const named = /[\w.-]+\/[\w.-]+/.exec(what)?.[0]
  return named === undefined || named === task.toLowerCase()
}
