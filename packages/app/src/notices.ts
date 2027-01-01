import { type EventType, type TadeEvent, waitedFor } from '@tade/core'

// What Tade tells the orchestrator, and whether it still holds when it is sent.
//
// A notice waits while the orchestrator is on a turn, and what it says can be settled meanwhile:
// the verdict overruled, the proposal decided, the question answered — by the orchestrator itself,
// most often. So each says what it is about, and is held against the journal just before it goes.
//
// **Only a line that settles that very thing drops a notice.** Nothing found, or a look that
// failed, tells it: a notice said late costs a turn, and one dropped on a guess is never heard of.
//
// Pure: what was told and what has happened, in; what still holds, and why the rest does not, out.

/** One thing a notice is about, as the journal names it. */
export type Subject =
  /** What a watch found, by its key. A gate's verdict is `<gate>:<run>`. */
  | { kind: 'finding'; key: string }
  /** Work made and waiting to be started: a proposal, or a task held in the queue. */
  | { kind: 'parked'; task: string }
  /** One item of what an agent left, by its number on the list. */
  | { kind: 'leftover'; from: string; item: number }
  | { kind: 'question'; id: string }
  /** Words said to an agent and not read, and when they were said. */
  | { kind: 'message'; task: string; words: string; at: number }
  | { kind: 'document'; task: string; path: string }
  /** How a task is getting on: nothing once it has finished or gone. */
  | { kind: 'task'; task: string }
  /** That a task finished: nothing once it has gone. */
  | { kind: 'finish'; task: string }

/** What a notice is told with, beside its words. */
export interface NoticeFacts {
  /** What it is about: it is dropped once every one of them is settled. None is never dropped. */
  about?: readonly Subject[]
  /** When it happened, where that is not now. */
  at?: number
  /** The person's own answer, carried by Tade: never dropped, and never in a message with notices. */
  theirs?: boolean
  /** One of a kind: a later one takes the place of an earlier one still waiting. */
  key?: string
}

/** Words as they were written, or made as they are sent: null where there is nothing left to say. */
export type NoticeText = string | (() => string | null)

export interface Notice extends Omit<NoticeFacts, 'at'> {
  at: number
  text: NoticeText
}

/** The lines that settle something a notice is about. */
export const SETTLES = [
  'gate_judged',
  'gate_passed',
  'gate_settled',
  'proposal_decided',
  'leftovers_decided',
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'message_delivered',
  'document_answered',
  'document_triaged',
  'queue_started',
  'run_started',
  'box_started',
  'task_done',
  'task_removed',
] as const satisfies readonly EventType[]

const SETTLING: ReadonlySet<string> = new Set(SETTLES)

/** Of these lines, the ones `settledWhy` reads. */
export function settling(events: readonly TadeEvent[]): TadeEvent[] {
  return events.filter((event) => SETTLING.has(event.type))
}

const each = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const itemOf = (value: unknown): unknown => (value as { item?: unknown } | null)?.item
/** Words as compared: how a harness wraps or quotes them is not a difference. */
const plain = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/`/g, '').replace(/\s+/g, ' ').trim() : ''

/** Why one subject needs nobody any more, in a clause, or null while it does. */
export function settledWhy(
  subject: Subject,
  since: number,
  events: readonly TadeEvent[],
): string | null {
  const later = (event: TadeEvent, than = since) => Date.parse(event.ts) > than
  const gateKey = (event: TadeEvent) => `${event.detail.gate}:${event.detail.run}`
  const on = (task: string, types: readonly EventType[]) =>
    events.find((event) => event.task === task && types.includes(event.type) && later(event))
  switch (subject.kind) {
    case 'finding': {
      const settled = events.find(
        (event) => event.type === 'gate_settled' && gateKey(event) === subject.key,
      )
      if (settled) return `its verdict was settled: ${String(settled.detail.how)}`
      const task = events.find(
        (event) => event.type === 'gate_judged' && gateKey(event) === subject.key,
      )?.task
      if (!task) return null
      if (on(task, ['gate_passed'])) return `${task} passed its gate since`
      return on(task, ['task_removed']) ? `${task} was removed` : null
    }
    case 'parked': {
      const decided = events.find(
        (event) => event.type === 'proposal_decided' && event.task === subject.task && later(event),
      )
      if (decided) return `${subject.task} was decided: ${String(decided.detail.decision)}`
      if (on(subject.task, ['queue_started', 'run_started', 'box_started']))
        return `${subject.task} was started`
      if (on(subject.task, ['task_done'])) return `${subject.task} finished`
      return on(subject.task, ['task_removed']) ? `${subject.task} was removed` : null
    }
    case 'leftover': {
      const decided = events.some(
        (event) =>
          event.type === 'leftovers_decided' &&
          event.task === subject.from &&
          [
            ...each(event.detail.start).map(itemOf),
            ...each(event.detail.fold).map(itemOf),
            ...each(event.detail.leave),
          ].includes(subject.item),
      )
      return decided ? `item ${subject.item} of ${subject.from}'s list was decided` : null
    }
    case 'question': {
      for (const event of events) {
        if (event.detail.id !== subject.id) continue
        if (event.type === 'question_answered') return `question ${subject.id} was answered`
        if (event.type === 'question_withdrawn') return `question ${subject.id} was withdrawn`
        if (
          event.type === 'question_asked' &&
          event.detail.to === 'person' &&
          event.detail.by === 'orchestrator'
        )
          return `question ${subject.id} was passed to the person`
      }
      return null
    }
    case 'message': {
      const words = plain(subject.words)
      const read = events.some(
        (event) =>
          event.type === 'message_delivered' &&
          event.task === subject.task &&
          later(event, subject.at - 1) &&
          words !== '' &&
          plain(event.detail.said) === words,
      )
      if (read) return `${subject.task} read it`
      if (on(subject.task, ['task_done'])) return `${subject.task} finished`
      return on(subject.task, ['task_removed']) ? `${subject.task} was removed` : null
    }
    case 'document': {
      const decided = events.find(
        (event) =>
          (event.type === 'document_answered' || event.type === 'document_triaged') &&
          event.task === subject.task &&
          event.detail.path === subject.path &&
          later(event),
      )
      return decided ? `the document ${subject.task} produced was answered` : null
    }
    case 'task':
      if (on(subject.task, ['task_done'])) return `${subject.task} finished`
      return on(subject.task, ['task_removed']) ? `${subject.task} was removed` : null
    case 'finish':
      return on(subject.task, ['task_removed']) ? `${subject.task} was removed` : null
  }
}

/** What a journal line told as a notice is about, and when it happened. */
export function aboutEvent(event: TadeEvent): NoticeFacts {
  const at = Date.parse(event.ts)
  const when = Number.isNaN(at) ? {} : { at }
  const task = event.task
  if (!task) return when
  const path = [event.detail.produces, event.detail.path].find(
    (one): one is string => typeof one === 'string' && one.trim() !== '',
  )
  switch (event.type) {
    case 'document_answered':
      return { ...when, theirs: true }
    case 'document_triaged':
      return event.detail.via === 'inbox' ? { ...when, theirs: true } : when
    case 'question_asked':
      return { ...when, about: [{ kind: 'question', id: String(event.detail.id) }] }
    case 'document_ready':
    case 'task_done':
      if (path && event.detail.missing !== true)
        return { ...when, about: [{ kind: 'document', task, path: path.trim() }] }
      return { ...when, about: [{ kind: 'finish', task }] }
    case 'agent_unheard':
    case 'permission_request':
      return { ...when, about: [{ kind: 'task', task }] }
    default:
      return when
  }
}

/** What of a notice is settled, and whether all of it is. The person's own is never judged. */
export function standingOf(
  one: Pick<Notice, 'about' | 'at' | 'theirs'>,
  events: readonly TadeEvent[],
): { gone: boolean; settled: string[] } {
  const about = one.theirs ? [] : (one.about ?? [])
  const settled = about.flatMap((subject) => settledWhy(subject, one.at, events) ?? [])
  return { gone: about.length > 0 && settled.length === about.length, settled }
}

/** How old a notice is before it says when it happened. */
export const SAYS_WHEN_MS = 3 * 60_000

/** What still holds, as the one message it goes as: newest first, with its time where it is old. */
export function noticesSay(
  notices: readonly { at: number; text: string; settled?: readonly string[] }[],
  now: number,
  clock: (at: number) => string,
): string {
  const said = [...notices]
    .sort((a, b) => b.at - a.at)
    .map((one) => {
      const old = now - one.at >= SAYS_WHEN_MS
      const when = old ? `(${clock(one.at)}, ${waitedFor(now - one.at)} ago) ` : ''
      const since = one.settled?.length
        ? `\nSettled since, so leave these out: ${one.settled.join('; ')}.`
        : ''
      return `${when}${one.text}${since}`
    })
  if (said.length === 1) return said[0] ?? ''
  return [`${said.length} things to tell you, newest first:`, ...said].join('\n\n— — —\n\n')
}
