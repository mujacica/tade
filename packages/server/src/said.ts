import type { TadeEvent } from '@tade/core/events'
import type { SaidEntry, SaidHit, SaidIndex, Where } from '@tade/journal-index-core'
import type { ConversationId, Message } from '@tade/protocol/frames'
import { cleanText } from '@tade/web'
import { CONVERSATION_TYPES, conversationOf, partsOf } from './conversations.ts'

// Searching past conversations on a Tade Server (design §8.5): every line of
// every conversation — a person's with their orchestrator, each task's agent,
// each task's thread — read into the index of what was said
// (`@tade/journal-index-core`'s `said.ts`) as the journal writes it, and found
// again by its words, **only inside what the person asking may see**.
//
// What a person may see is the rule the streams keep (`link.ts`'s
// `readingOf`): their own conversation with their orchestrator, and a task's
// conversations where they may read its project now (`grants.ts`'s
// `mayRead`), asked at the search, never remembered. The index holds a line's
// person (`for`) and project, and the search says who is asking
// (`SaidSeen`).
//
// **The journal is where it reads from**, as every stream does: each
// `said`, `said_back` and `thread_message` line, its words from wherever the
// conversation keeps them (`Conversations.messageOf`), numbered by the line's
// `seq`. Where it read to is kept in the index under the journal's epoch, so a
// restart carries on from there and a journal begun again (a restore, an
// erasure) is read again from its first line. Cleaned as the away view cleans
// before it is kept — credential shapes, machine paths, the keys the server
// knows — so the index holds no key, and a search never finds one.

/** Where the index keeps how far it read the journal: no conversation is called this. */
export const JOURNAL_READ = 'journal'

/** One page of what was found: newest first. */
export const SAID_MOST = 50

/** Following the journal, as `@tade/journal`'s `Journal.follow` does. */
export type Follow = (one: {
  after: number
  where: Where
  deliver: (event: TadeEvent) => Promise<void>
}) => { close(): void }

export interface ServerSaidOptions {
  index: SaidIndex
  follow: Follow
  /** A line's message, with its words from wherever they are kept. */
  messageOf(event: TadeEvent): Promise<Message | undefined>
  /** The journal's epoch now: a new one is a journal begun again. */
  epoch(): string
  /** The keys the server knows (`Server.knownKeys`), taken out of every text kept and every passage found. */
  known?(): readonly string[]
  /** Something that went wrong, in words, where somebody will read it. */
  trouble(words: string): void
}

/** What a person asks: their words, and how many. */
export interface SaidAsked {
  words: readonly string[]
  /** Only conversations about tasks: never their own with their orchestrator. */
  tasksOnly?: boolean
  /** Only this project's tasks. */
  project?: string | null
  /** Only this task's conversations: its agent's and its thread. */
  task?: string | null
  limit: number
}

const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

/**
 * What one line of a conversation is to the index, or null for one it does not
 * keep: no words, or words blanked. What Tade or an agent said is a `reply`,
 * and what anybody else said — a person here, somebody on a thread — is `sent`.
 */
export function saidOf(
  event: TadeEvent,
  message: Message | undefined,
  known: readonly string[] = [],
): SaidEntry | null {
  const conversation = conversationOf(event)
  if (conversation === null || message === undefined || message.text === null) return null
  const text = cleanText(message.text, known).text
  if (text.trim() === '') return null
  const parts = partsOf(conversation)
  const task = parts.kind === 'orchestrator' ? null : parts.task
  return {
    conversation,
    n: event.seq,
    at: Date.parse(event.ts) || 0,
    kind: message.role === 'tade' || message.role === 'agent' ? 'reply' : 'sent',
    author: message.author,
    // Whose a conversation with an orchestrator is, is its name: the line's `for` could say another.
    for: parts.kind === 'orchestrator' ? parts.user : (event.for ?? null),
    project: task === null ? null : projectOf(task),
    task,
    text,
  }
}

export class ServerSaid {
  private readonly opts: ServerSaidOptions
  private follower: { close(): void } | null = null
  /** One write at a time, in the order the journal hands them. */
  private tail: Promise<void> = Promise.resolve()

  private constructor(opts: ServerSaidOptions) {
    this.opts = opts
  }

  /**
   * Read the journal into the index from where it was read to, and follow it.
   * A journal of another epoch than the one read is read again from its first
   * line, everything held before forgotten.
   */
  static async start(opts: ServerSaidOptions): Promise<ServerSaid> {
    const said = new ServerSaid(opts)
    const epoch = opts.epoch()
    const read = await opts.index.read(JOURNAL_READ)
    if (read !== null && read.record !== epoch) await opts.index.forget('everything')
    const after = read !== null && read.record === epoch ? read.through : 0
    said.follower = opts.follow({
      after,
      where: { types: CONVERSATION_TYPES },
      deliver: (event) => said.take(event, epoch),
    })
    return said
  }

  private take(event: TadeEvent, epoch: string): Promise<void> {
    const run = this.tail.then(async () => {
      const entry = saidOf(event, await this.opts.messageOf(event), this.opts.known?.() ?? [])
      if (entry !== null) {
        const held = await this.opts.index.read(entry.conversation)
        await this.opts.index.put({
          conversation: entry.conversation,
          record: epoch,
          through: Math.max(event.seq, held?.through ?? 0),
          entries: [entry],
        })
      }
      await this.opts.index.put({
        conversation: JOURNAL_READ,
        record: epoch,
        through: event.seq,
        entries: [],
      })
    })
    // A line that could not be kept is said, and the next one is still read.
    this.tail = run.catch((cause: unknown) =>
      this.opts.trouble(
        `line ${event.seq} of the journal was not kept for search: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
    )
    return this.tail
  }

  /**
   * What one person may find with these words, newest first: their own
   * conversation with their orchestrator, and every task's conversations in a
   * project they may read now (`sees`).
   */
  async search(
    user: string,
    sees: (project: string) => boolean,
    asked: SaidAsked,
  ): Promise<SaidHit[]> {
    const projects = (await this.opts.index.projects()).filter((one) => sees(one))
    const narrow = asked.project ? projects.filter((one) => one === asked.project) : projects
    const hits = await this.opts.index.search({
      words: asked.words,
      seen: { person: user, projects },
      ...(asked.tasksOnly || asked.project ? { projects: narrow } : {}),
      ...(asked.task ? { conversations: [`agent:${asked.task}`, `thread:${asked.task}`] } : {}),
      limit: Math.min(SAID_MOST, asked.limit),
    })
    // Cleaned again as it is answered: a key the server came to hold after a
    // line was kept is taken out of it all the same.
    const known = this.opts.known?.() ?? []
    return hits.map((hit) => ({ ...hit, passage: cleanText(hit.passage, known).text }))
  }

  /** Everything one person said, and their conversation with their orchestrator: an erasure. */
  async forgetPerson(user: string): Promise<void> {
    await this.tail
    await this.opts.index.forget({ author: user })
    await this.opts.index.forget({ conversation: `orchestrator:${user}` })
  }

  /** A task's conversations, whose words were let go of (`retention.ts`). */
  async forgetTask(task: string): Promise<void> {
    await this.tail
    for (const kind of ['agent', 'thread'] as const)
      await this.opts.index.forget({ conversation: `${kind}:${task}` as ConversationId })
  }

  async close(): Promise<void> {
    this.follower?.close()
    this.follower = null
    await this.tail
    await this.opts.index.close()
  }
}
