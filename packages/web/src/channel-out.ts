import {
  type Askable,
  asksWaiting,
  channelStream,
  mainOf,
  newestSaid,
  type ReactionState,
  type StreamState,
  streamState,
  type ThreadLine,
  talkDoing,
} from '@tade/core/pure'
import { type NewsOut, newsOut } from './catch-up-out.ts'
import { askSaysOut, type LiveOut, liveOut, markOut, stateSaysOut } from './thread-updates-out.ts'
import {
  type FileOut,
  isoOf,
  type LineOut,
  lineOut,
  type ThreadCalledState,
  type ThreadsIn,
  threadRev,
  whoSaid,
  wordsOfLine,
} from './threads-out.ts'

// Channels as Slack has them, said to a device (`tade/1`'s `channelStream`, `threads.ts`): a
// channel's messages with what hangs under each, who may be asked there, who answers, what waits
// for an answer and the work made in a thread. Pure, and beside `threads-out.ts` for its budget.
//
// Every word is cleaned as that file's are; the protocol's shapes are said again here because
// this package does not import it.

/**
 * Who answers where a message mentions nobody: the orchestrator whose the channel is, always
 * (`whoAnswers`). A device draws its box by it, so an older one says `To Tade` there too.
 */
export interface WithOut {
  who: 'orchestrator'
  name: string
}

export interface RootOut extends NewsOut {
  thread: string
  title: string
  by: ThreadLine['by']
  who: string
  from?: string
  at: string
  says: string
  files?: FileOut[]
  with: WithOut
  faces: { id: string; name: string }[]
  replies: number | null
  replied: string | null
  state: { is: StreamState; who: string | null; says?: string } | null
  mark?: ReactionState
  unread: boolean
  followed: boolean
  muted: boolean
  pinned: boolean
  rev: string
}

export interface ChannelOut {
  channel: string
  roots: RootOut[]
  left: number
  before: string | null
  why: string | null
}

export interface MentionOut extends Omit<Askable, 'state'> {
  state: ThreadCalledState | null
}

export interface MentionsOut {
  who: MentionOut[]
  left: number
  why: string | null
}

/** What was asked in a thread and waits, as `ThreadAskSaid`. */
export interface AskOut {
  line: number
  to: string
  name: string
  at: string
  ahead?: number
  failed?: string
  says?: string
}

/** Work made in a thread, as `ThreadJobSaid`. */
export interface JobOut {
  task: string
  title: string
  state: ThreadCalledState
  doing?: string
  model?: string
  at: string
  live?: LiveOut
}

/** What the window knows of one agent for its card: all that is known of it now. */
export interface JobIn {
  title: string | null
  doing: string | null
  model: string | null
}

const SAYS_MOST = 2_000
const MENTIONS_MOST = 50
const ASKS_MOST = 20
const JOBS_MOST = 20

const cut = (text: string, most: number) =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

/** What somebody is called by their id: an orchestrator by its own name, an agent by its task's. */
export function nameOf(id: string, more: ThreadsIn['more']): string {
  if (id.startsWith('here/')) return 'Agent'
  if (id.includes('/')) return cut(id.slice(id.indexOf('/') + 1), 120)
  return cut(more?.owners?.name(id) ?? 'Tade', 120)
}

/** Who answers where a message mentions nobody, as `WithOut` says it: the orchestrator `id`. */
export const answersOut = (id: string, more: ThreadsIn['more']): WithOut => ({
  who: 'orchestrator',
  name: nameOf(id, more),
})

/** A channel's messages, newest page or those before `before`. Null for a channel the area does not know. */
export function channelOut(
  input: ThreadsIn,
  channel: string,
  before: string | null,
  most?: number,
): ChannelOut | null {
  const known = [...input.area.channels, ...input.area.archived].some((one) => one.key === channel)
  if (!known) return null
  const { more, clean } = input
  const page = channelStream(input.fold.threads, channel as never, {
    before,
    ...(most === undefined ? {} : { most }),
  })
  const working = (agent: string) => more?.calledState?.(agent) === 'working'
  return {
    channel,
    roots: page.roots.map(({ thread, line, replies, replied, faces }): RootOut => {
      const owner = more?.owners?.ofThread(thread.key) ?? ''
      const state = streamState(thread, working, mainOf(more?.talkIn?.(thread.key)))
      const who = state?.who == null ? null : nameOf(state.who, more)
      const mark = markOut(thread, line, input)
      const from = line.from ?? (line.by === 'agent' ? (line.task ?? thread.task) : null)
      return {
        thread: thread.key,
        title: cut(clean(thread.title), 300),
        by: line.by,
        who: cut(clean(rootSaidBy(line, thread, more)), 120),
        ...(from ? { from } : {}),
        at: isoOf(line.at),
        says: cut(clean(wordsOfLine(line, thread.key, more)), SAYS_MOST),
        ...(line.files?.length
          ? {
              files: line.files.slice(0, 10).map((one) => ({
                id: one.id,
                name: cut(clean(one.name), 200),
                picture: one.picture,
              })),
            }
          : {}),
        with: answersOut(owner, more),
        faces: faces.map((id) => ({ id, name: nameOf(id, more) })),
        replies,
        replied: replied === null ? null : isoOf(replied),
        state:
          state === null
            ? null
            : { is: state.state, who, ...stateSaysOut(thread, state, who, input) },
        ...(mark === null ? {} : { mark }),
        unread: thread.unread > 0,
        ...newsOut(thread, input),
        followed: thread.followed,
        muted: thread.muted,
        pinned: thread.pinned,
        rev: threadRev(thread, input.agents.get(thread.key)),
      }
    }),
    left: page.left,
    before: page.before,
    why: null,
  }
}

/** Who a channel's message is by: an automation's by what it is called, where it says. */
function rootSaidBy(
  line: ThreadLine,
  thread: Parameters<typeof whoSaid>[1],
  more: ThreadsIn['more'],
): string {
  return line.from === undefined ? whoSaid(line, thread, more?.owners) : nameOf(line.from, more)
}

/** Who may be asked, in the order a picker draws them, bounded. */
export function mentionsOut(who: readonly Askable[], clean: (text: string) => string): MentionsOut {
  const kept = who.slice(0, MENTIONS_MOST)
  return {
    who: kept.map((one) => ({
      ...one,
      name: cut(clean(one.name), 120),
      state: one.state as ThreadCalledState | null,
      why: one.why === null ? null : cut(clean(one.why), 300),
    })),
    left: who.length - kept.length,
    why: null,
  }
}

/** The newest thing said in any of a channel's threads, for a phone's row. */
export function newestIn(
  threads: readonly ThreadsIn['fold']['threads'][number][],
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): LineOut | null {
  const newest = newestSaid(threads)
  return newest === null ? null : lineOut(newest.line, newest.thread, input)
}

/** What a line of a thread says beyond its words: who by id and name, whom it asked, what it answers, the work made at it. */
export function lineMoreOut(
  line: ThreadLine,
  thread: Parameters<typeof whoSaid>[1],
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): { from?: string; who: string; to?: string[]; answers?: number; job?: string } {
  return {
    ...(line.from === undefined ? {} : { from: line.from }),
    who: cut(input.clean(rootSaidBy(line, thread, input.more)), 120),
    ...(line.to === undefined ? {} : { to: line.to.slice(0, 4) }),
    ...(line.answers === undefined ? {} : { answers: line.answers }),
    ...(line.type === 'conversation_attached' && line.task ? { job: line.task } : {}),
  }
}

/** What waits for an answer in a thread, oldest first, each with what it waits behind or why it failed. */
export function asksOut(
  thread: ThreadsIn['fold']['threads'][number],
  input: Pick<ThreadsIn, 'clean' | 'more'>,
  ahead: (to: string, line: number) => number,
): AskOut[] {
  const talk = input.more?.talkIn?.(thread.key)
  const main = mainOf(talk)
  const waiting = asksWaiting(thread, ASKS_MOST, ahead).map((one) => ({
    line: one.line,
    to: one.to,
    name: nameOf(one.to, input.more),
    at: isoOf(one.at),
    ...(one.ahead > 0 ? { ahead: one.ahead } : {}),
    ...(one.failed === undefined ? {} : { failed: cut(input.clean(one.failed), 400) }),
    ...askSaysOut(
      one,
      nameOf(one.to, input.more),
      one.ahead,
      input,
      talkDoing(talk, one.to, one.line),
    ),
  }))
  if (main === null || waiting.length >= ASKS_MOST) return waiting
  if (thread.asks.some((one) => one.to === main && one.failed === undefined)) return waiting
  // On it in its main conversation: said as one who is asked, on the person's newest line.
  const line =
    thread.lines.findLast((one) => one.by === 'you' || one.by === 'device') ??
    thread.root ??
    thread.lines.at(-1)
  const name = nameOf(main, input.more)
  return [
    ...waiting,
    {
      line: line?.seq ?? 0,
      to: main,
      name,
      at: isoOf(line?.at ?? thread.last),
      ...askSaysOut({ to: main }, name, 0, input, talkDoing(talk, main, null)),
    },
  ]
}

/** The work made in a thread: one card each, however much its agent does. */
export function jobsOut(
  thread: ThreadsIn['fold']['threads'][number],
  input: Pick<ThreadsIn, 'clean' | 'more'>,
  jobOf: (task: string) => JobIn,
): JobOut[] {
  const made = new Map<string, number>(thread.jobs.map((job) => [job.task, job.at]))
  for (const line of thread.lines)
    if (line.type === 'conversation_attached' && line.task && !made.has(line.task))
      made.set(line.task, line.at)
  // The newest, where there are more: the ones still going.
  return [...made].slice(-JOBS_MOST).map(([task, at]) => {
    const { title, doing, model } = jobOf(task)
    const state = input.more?.calledState?.(task) ?? 'unknown'
    const live = liveOut(thread, task, input)
    const said = doing === null ? '' : input.clean(doing).replace(/\s+/g, ' ').trim()
    return {
      task,
      title: cut(input.clean(title ?? task.slice(task.indexOf('/') + 1)), 300),
      state,
      ...(state === 'working' && said !== '' ? { doing: cut(said, 120) } : {}),
      ...(model ? { model: cut(model, 40) } : {}),
      at: isoOf(at),
      ...(live === undefined ? {} : { live }),
    }
  })
}
