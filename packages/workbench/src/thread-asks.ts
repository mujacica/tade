import { isThreadAgent, type TadeEvent, topicOfAgent } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import { placesFrom } from '@tade/core/places'
import { threadsFrom } from '@tade/core/threads'
import { makerNow } from './acting-as.ts'
import { sameWords } from './person-answered.ts'
import { replyInThread } from './thread-words.ts'

// What agents were asked in threads, and their answers filed where they were asked.
//
// A task's agent answers with `tade_thread_reply`. One that ends its turn without it has its last
// words filed instead, and one that said nothing, or is gone, is said to have — so a question in
// a thread never waits for nobody. A thread's own agent answers by speaking: what it ends each
// turn on is its line there, asked or not.
//
// **A turn answers only what its agent had read.** A question steered into a turn is read at its
// next step, or in the turn after: the end of a turn that never saw it is not its answer.
//
// What is asked is in the journal (`ThreadAsk`), so what waited when Tade closed is read back.

/** The tool's name, as the harness registers it (`THREAD_REPLY_TOOL`). */
export const THREAD_REPLY = 'tade_thread_reply'

/** One question an agent was asked in a thread. */
export interface AskedInThread {
  thread: string
  /** The line that asked it: the question's number. */
  seq: number
  /** The words it was told, as they were sent. */
  words: string
}

/** The thread a question was asked in, its channel, and the line that asked it. */
export interface HeardIn {
  thread: string
  place?: string | null
  answers?: number
}

/**
 * The thread work being made now was asked for in, by rule and never by whoever makes it having to
 * say so: an orchestrator's is the one whose question it is answering; an agent's is its own
 * topic's, else that of a question it was asked and has read. Null for anybody else's work.
 */
export function madeFor(
  by: string | undefined,
  hearing: (() => HeardIn | null) | null,
  asks: Pick<ThreadAsks, 'answering'>,
): (HeardIn & { by: string }) | null {
  const maker = makerNow()
  if (by === 'orchestrator' || (maker !== null && 'orchestrator' in maker)) {
    const heard = hearing?.() ?? null
    return heard === null ? null : { ...heard, by: 'orchestrator' }
  }
  if (maker === null) return null
  const asked = asks.answering(maker.agent)
  const thread = topicOfAgent(maker.agent) ?? asked?.thread
  if (thread === undefined) return null
  return {
    thread,
    ...(asked?.thread === thread ? { answers: asked.seq } : {}),
    by: 'agent',
  }
}

/** What the supervisor says of the agents it runs (`WorkerSupervisorOptions.threadAsks`). */
export interface ThreadTurns {
  began(task: string): void
  read(task: string, words: string): void
  ended(task: string, said: string | null): void
  gone(task: string): void
}

/** The lines that say what was asked and answered in threads. */
const ASK_LINES = [
  'thread_started',
  'said',
  'said_back',
  'thread_trouble',
  'thread_retried',
] as const

export interface ThreadAsksDeps {
  home: string
  append(input: EventInput): Promise<TadeEvent>
  /** Whose a thread is, where there are several orchestrators: written on every line. */
  whose(thread: string): { with?: string }
  /** Where an answer that could not be filed is said. */
  trouble(task: string, why: string): void
}

const nameOf = (task: string): string =>
  isThreadAgent(task) ? 'This thread’s agent' : task.slice(task.indexOf('/') + 1)

export class ThreadAsks implements ThreadTurns {
  private readonly deps: ThreadAsksDeps
  private readonly open = new Map<string, (AskedInThread & { read: boolean })[]>()

  constructor(deps: ThreadAsksDeps) {
    this.deps = deps
  }

  /** Read back what was asked and not answered when Tade last closed: handed over by then, so read. */
  async recall(read: (types: readonly string[]) => Promise<TadeEvent[]>): Promise<void> {
    const lines = await read(ASK_LINES)
    const fold = threadsFrom(lines, { places: placesFrom(lines), now: 0 })
    for (const thread of fold.threads)
      for (const ask of thread.asks) {
        if (ask.failed !== undefined || !ask.to.includes('/')) continue
        this.asked(ask.to, { thread: thread.key, seq: ask.seq, words: '' }).read = true
      }
  }

  /** An agent is about to be told a question. */
  asked(task: string, ask: AskedInThread): { read: boolean } {
    const mine = this.open.get(task) ?? []
    const one = { ...ask, read: false }
    this.open.set(task, [...mine.filter((each) => each.seq !== ask.seq), one])
    return one
  }

  /** It could not be told: whoever asked says why. */
  untold(task: string, seq: number): void {
    this.take(task, (one) => one.seq === seq)
  }

  /** What an agent is asked and has not answered, oldest first. */
  waiting(task: string): readonly AskedInThread[] {
    return this.open.get(task) ?? []
  }

  /** The newest question an agent has read and not answered: what it is on now. */
  answering(task: string): AskedInThread | null {
    return this.open.get(task)?.findLast((one) => one.read) ?? null
  }

  began(task: string): void {
    for (const one of this.open.get(task) ?? []) one.read = true
  }

  read(task: string, words: string): void {
    for (const one of this.open.get(task) ?? [])
      if (!one.read && sameWords(one.words, words, true)) one.read = true
  }

  ended(task: string, said: string | null): void {
    const answered = this.take(task, (one) => one.read)
    const own = topicOfAgent(task)
    if (said !== null) {
      // In its own thread it speaks whether or not it was asked.
      const threads = new Set([
        ...(own === null ? [] : [own]),
        ...answered.map((one) => one.thread),
      ])
      for (const thread of threads)
        this.file(
          task,
          thread,
          said,
          answered.filter((one) => one.thread === thread).map((one) => one.seq),
        )
      return
    }
    for (const one of answered) this.unanswered(task, one, 'ended its turn without answering')
  }

  gone(task: string): void {
    for (const one of this.take(task, () => true))
      this.unanswered(task, one, 'stopped before it answered')
  }

  /** What `tade_thread_reply` does: the answer, filed where it was asked. */
  async reply(call: { task: string; input: Record<string, unknown> }): Promise<string> {
    const text = typeof call.input.text === 'string' ? call.input.text.trim() : ''
    if (text === '') throw new Error('say the answer: one with no words answers nothing')
    const mine = this.open.get(call.task) ?? []
    const { question } = call.input
    const one = question === undefined && mine.length === 1 ? mine[0] : undefined
    const found = one ?? mine.find((each) => each.seq === question)
    if (found === undefined)
      throw new Error(
        mine.length === 0
          ? 'nothing asked you in a thread waits for an answer: say this in your own conversation'
          : `say which question it answers: ${mine.map((each) => each.seq).join(', ')} wait for you`,
      )
    await this.write(call.task, found.thread, text, [found.seq])
    this.take(call.task, (each) => each.seq === found.seq)
    return 'Filed in the thread. Carry on with what you were doing.'
  }

  private take(task: string, which: (one: AskedInThread & { read: boolean }) => boolean) {
    const mine = this.open.get(task) ?? []
    const left = mine.filter((one) => !which(one))
    if (left.length === 0) this.open.delete(task)
    else this.open.set(task, left)
    return mine.filter(which)
  }

  private write(task: string, thread: string, text: string, seqs: readonly number[]) {
    const [answers, ...also] = seqs
    return replyInThread(this.deps.home, this.deps.append, thread, text, {
      author: 'agent',
      surface: 'tade',
      from: task,
      ...(answers === undefined ? {} : { answers }),
      ...(also.length > 0 ? { also } : {}),
      ...this.deps.whose(thread),
    })
  }

  private file(task: string, thread: string, text: string, seqs: readonly number[]): void {
    this.write(task, thread, text, seqs).catch((err: unknown) =>
      this.deps.trouble(
        task,
        `what ${task} said could not be filed in ${thread}: ${err instanceof Error ? err.message : String(err)}`,
      ),
    )
  }

  private unanswered(task: string, one: AskedInThread, why: string): void {
    this.deps
      .append({
        type: 'thread_trouble',
        detail: {
          thread: one.thread,
          why,
          says: `${nameOf(task)} ${why}.`,
          from: task,
          answers: one.seq,
          ...this.deps.whose(one.thread),
        },
      })
      .catch((err: unknown) =>
        this.deps.trouble(
          task,
          `${one.thread} could not be told that ${task} ${why}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }
}
