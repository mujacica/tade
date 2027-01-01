import {
  askSays,
  asksWaiting,
  type LiveIn,
  liveOf,
  liveStateOf,
  type ReactionState,
  reactionOf,
  type streamState,
  type Thread,
  type ThreadAsk,
  type ThreadLine,
  type ThreadLiveState,
  type ThreadMilestone,
  talkDoing,
} from '@tade/core/pure'
import { isoOf, type ThreadsIn } from './threads-out.ts'

// How a thread's work goes, said to a device (`tade/1`'s `threadUpdates`): the live message of each
// piece of work made in it, the mark under each message that asked, which lines are milestones, and
// who is thinking, in words. Every rule is `@tade/core`'s (`thread-updates.ts`); this cleans and cuts.

/** One piece of work's live message, as `ThreadLiveSaid`. */
export interface LiveOut {
  is: ThreadLiveState
  says: string
  worked: { ms: number; since: string | null; atLeast: boolean } | null
  steps: {
    done: number
    of: number
    list: { text: string; state: 'waiting' | 'doing' | 'done' }[]
  } | null
  ended: string | null
}

const cut = (text: string, most: number) =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`
const line = (text: string, clean: (text: string) => string, most: number) =>
  cut(clean(text).replace(/\s+/g, ' ').trim(), most)

/** The live message of work made in a thread; undefined where the window says nothing of it. */
export function liveOut(
  thread: Pick<Thread, 'jobs'>,
  task: string,
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): LiveOut | undefined {
  const job = thread.jobs.find((one) => one.task === task)
  const now = input.more?.liveIn?.(task)
  if (job === undefined || now === undefined) return undefined
  const { is, says, worked, steps, ended } = liveOf(job, now)
  return {
    is,
    says: line(says, input.clean, 120) || says.slice(0, 120),
    worked:
      worked === null
        ? null
        : { ...worked, since: worked.since === null ? null : isoOf(worked.since) },
    steps:
      steps === null
        ? null
        : {
            ...steps,
            list: steps.list.map((one) => ({ ...one, text: line(one.text, input.clean, 200) })),
          },
    ended: ended === null ? null : isoOf(ended),
  }
}

/** The mark under a message; null for none, and where the window says nothing of its work. */
export function markOut(
  thread: Thread,
  said: ThreadLine,
  { more }: Pick<ThreadsIn, 'more'>,
): ReactionState | null {
  const liveIn = more?.liveIn
  if (liveIn === undefined) return null
  return reactionOf(thread, said, {
    liveOf: (job) => liveStateOf(job, liveIn(job.task)),
    answering: (ask) => more?.answering?.(ask) ?? false,
  })
}

/** What a line says of its thread's work: its mark, which milestone it is, and where it is read. */
export function lineUpdateOut(
  thread: Thread,
  said: ThreadLine,
  input: Pick<ThreadsIn, 'more'>,
): { mark?: ReactionState; milestone?: ThreadMilestone; url?: string } {
  if (input.more?.liveIn === undefined) return {}
  const mark = markOut(thread, said, input)
  return {
    ...(mark === null ? {} : { mark }),
    ...(said.milestone === undefined ? {} : { milestone: said.milestone }),
    ...(said.url === undefined || said.url.length > 500 ? {} : { url: said.url }),
  }
}

/** Who is thinking, or what they do now: the words of one thing asked (`askSays`). */
export function askSaysOut(
  ask: Pick<ThreadAsk, 'to' | 'failed'>,
  name: string,
  ahead: number,
  input: Pick<ThreadsIn, 'clean' | 'more'>,
  /** What an orchestrator asked does now: an agent's is its own row's. */
  does: string | null = null,
): { says?: string } {
  const liveIn = input.more?.liveIn
  if (liveIn === undefined) return {}
  const doing = ask.to.includes('/') ? liveIn(ask.to).doing : does
  return {
    says: cut(
      askSays(name, {
        ahead,
        failed: ask.failed !== undefined,
        doing: doing === null ? null : line(doing, input.clean, 120),
      }),
      300,
    ),
  }
}

/** What happens in a thread now, in words, for the end of its message's line in a channel. */
export function stateSaysOut(
  thread: Thread,
  state: NonNullable<ReturnType<typeof streamState>>,
  name: string | null,
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): { says?: string } {
  if (input.more?.liveIn === undefined) return {}
  if (state.state === 'asks') return { says: 'Needs you' }
  const who = name ?? 'Tade'
  const waiting = asksWaiting(thread, thread.asks.length, input.more.ahead ?? (() => 0))
  const asked = waiting.find((one) => one.to === state.who)
  const thinking = state.state === 'thinking'
  const talk = input.more.talkIn?.(thread.key)
  return askSaysOut(
    { to: state.who ?? '', ...(state.state === 'failed' ? { failed: '' } : {}) },
    who,
    thinking ? (asked?.ahead ?? 0) : 0,
    input,
    talkDoing(talk, state.who ?? '', thinking ? (asked?.line ?? null) : null),
  )
}

export type { LiveIn }
