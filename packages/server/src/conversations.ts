import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { taskDir, threadDir } from '@tade/core/home'
import { threadKind, threadName } from '@tade/core/threads'
import {
  type ConversationId,
  type Message,
  orchestratorConversation,
  orchestratorOf,
  TOOL_BRIEF_MOST,
  TOOL_TYPE,
} from '@tade/protocol/frames'
import type { Places } from '@tade/web/command'
import { toolLineOf } from '@tade/web/conversation'
import { userDir } from './home.ts'

// Every conversation on a server (design §8.5), kept so the desk and local Tade
// can read any of them and carry it on:
//
// | conversation        | who speaks                         | where the words are                        |
// |---------------------|------------------------------------|--------------------------------------------|
// | `orchestrator:u_1`  | the person; their orchestrator     | the person's: the journal's `said` line, as local Tade keeps them; Tade's: `users/u_1/orchestrator/messages.jsonl` |
// | `agent:<task>`      | the person (a steer); the agent    | the steer's: `said`; the agent's: the task's `conversation.jsonl` |
// | `thread:<task>`     | anybody, on any surface            | the task's `thread.jsonl`                   |
// | `thread:<key>`      | the person; their Tade             | the person's own Tade's: `said` / `said_back` with `thread`, words in `threads/<key>/thread.jsonl` |
//
// **One thread model with local Tade** (THREADS.md §3.6, §8 row 3.3): a
// thread's key is its subject, the same on every surface. A task's thread is
// `thread:<task>`, as a Server has always said it, and `thread:task:<task>`
// is the same conversation. Every other key — a topic, a run, a finding,
// `general:here` — is no task's: the person's own Tade keeps it, as a
// laptop's window does (`ThreadWords`, its `said` lines naming `thread`), so
// it is theirs alone (`for`) and the server reads it, never writes it.
//
// **The journal says that something was said, never what** — except a
// person's own words, which `said` has always held verbatim and erasure
// blanks. Every other message is a line `n` of its conversation's own file,
// and its journal line (`said_back`, `thread_message`) carries `n`, so a stream
// read by cursor finds each message's words without the journal holding them,
// and the words keep their own retention.
//
// A message's key makes it once: the same key again is the first answer, which
// is what makes a say safe to send twice. The keys are in the journal, so they
// survive a restart (`remember`).
//
// The harness's own session stays the harness's: the orchestrator's model
// turns, tool calls and all, are its session under `users/<id>/orchestrator/`,
// and an agent's are its transcript under the task's `sessions/`. What is kept
// here is the conversation as people see it — who said what, where — which is
// what neither transcript records.

/** One line of a conversation's own file. */
export interface Line {
  n: number
  at: string
  author: string
  surface: string
  text: string
  /** The surface's own id for it: a Slack `ts`, a comment id. */
  external?: string
}

export interface SayFrom {
  user: string
  surface: string
  key: string
  device?: string | null
}

/** What a conversation's id says: a person's orchestrator, a task's agent or thread, or a thread that is no task's. */
export type ConversationParts =
  /** `talk` is a company's orchestrator, on a laptop that keeps one per company; null for Tade's own. */
  | { kind: 'orchestrator'; user: string; talk: string | null }
  | { kind: 'agent' | 'thread'; task: string }
  | { kind: 'keyed'; key: string }

/** What a conversation's id says (`ConversationParts`). */
export function partsOf(conversation: ConversationId): ConversationParts {
  const at = conversation.indexOf(':')
  const kind = conversation.slice(0, at)
  const rest = conversation.slice(at + 1)
  if (kind === 'orchestrator') {
    const whose = orchestratorOf(conversation)
    return { kind, user: whose?.user ?? rest, talk: whose?.talk ?? null }
  }
  if (kind === 'thread' && threadKind(rest) !== null) {
    // A task's thread by its key is the task's thread a Server has always kept.
    return threadKind(rest) === 'task'
      ? { kind: 'thread', task: threadName(rest) }
      : { kind: 'keyed', key: rest }
  }
  return { kind: kind as 'agent' | 'thread', task: rest }
}

/**
 * One conversation, however it is spelled: `thread:task:<task>` is
 * `thread:<task>`, so a stream asked by either finds the lines of both.
 */
export function canonicalConversation(conversation: ConversationId): ConversationId {
  const parts = partsOf(conversation)
  return parts.kind === 'thread' ? (`thread:${parts.task}` as ConversationId) : conversation
}

/** Where a conversation's own file is. */
export function conversationFile(home: string, conversation: ConversationId): string {
  const parts = partsOf(conversation)
  if (parts.kind === 'orchestrator')
    return parts.talk === null
      ? join(userDir(home, parts.user), 'orchestrator', 'messages.jsonl')
      : join(userDir(home, parts.user), 'orchestrator', parts.talk, 'messages.jsonl')
  // Where the person's own Tade writes it (`ThreadWords`, `threadFile`): its home is the server's.
  if (parts.kind === 'keyed') return join(threadDir(home, parts.key), 'thread.jsonl')
  return join(
    taskDir(home, parts.task),
    parts.kind === 'thread' ? 'thread.jsonl' : 'conversation.jsonl',
  )
}

/** The task a conversation is about, or null for a person's orchestrator or a thread that is no task's. */
export function taskOfParts(parts: ConversationParts): string | null {
  return parts.kind === 'agent' || parts.kind === 'thread' ? parts.task : null
}

/** The types of line a conversation is read from. */
export const CONVERSATION_TYPES = ['said', 'said_back', 'thread_message'] as const

/**
 * The conversation a journal line is part of; null for one that is part of
 * none. A person's own Tade names a thread that is no task's by `thread`
 * (`ThreadWords`), not `conversation`: that thread's conversation. A task's
 * by its key is the task's thread (`canonicalConversation`).
 */
export function conversationOf(event: TadeEvent): ConversationId | null {
  if (!(CONVERSATION_TYPES as readonly string[]).includes(event.type)) return null
  const said = event.detail.conversation
  if (typeof said === 'string') return canonicalConversation(said as ConversationId)
  const thread = event.detail.thread
  if (event.type === 'thread_message' || typeof thread !== 'string') return null
  const kind = threadKind(thread)
  if (kind === null) return null
  return kind === 'task'
    ? (`thread:${threadName(thread)}` as ConversationId)
    : (`thread:${thread}` as ConversationId)
}

/** Why the server says nothing into a thread that is no task's: the person's own Tade keeps it. */
export const NOT_KEPT_HERE =
  'a thread that is no task’s is kept by your own Tade, which says what is said in it'

const digest = (conversation: string, text: string) =>
  createHash('sha256').update(conversation).update('\n').update(text).digest('hex')

export class Conversations {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  /** Each file's lines, as read once and then added to by this one writer. */
  private readonly files = new Map<string, Promise<Line[]>>()
  /** Keys already said, and what for: the first answer, and the words it was. */
  private readonly keys = new Map<string, { seq: number; digest: string }>()
  private readonly heard = new Set<(event: TadeEvent, text: string) => void>()
  /** One write at a time per file, so `n` is never handed out twice. */
  private tail = Promise.resolve()

  constructor(home: string, append: (input: EventInput) => Promise<TadeEvent>) {
    this.home = home
    this.append = append
  }

  /** Learn the keys already said, from the journal's own lines. */
  remember(events: Iterable<TadeEvent>): void {
    for (const event of events) {
      const conversation = conversationOf(event)
      const key = event.detail.key
      if (conversation === null || typeof key !== 'string') continue
      const words =
        typeof event.detail.text === 'string'
          ? event.detail.text
          : String(event.detail.digest ?? '')
      this.keys.set(key, {
        seq: event.seq,
        digest:
          typeof event.detail.digest === 'string'
            ? event.detail.digest
            : digest(conversation, words),
      })
    }
  }

  /** Told of every message a person says, after it is written down: the orchestrator listens here. */
  onSaid(listener: (event: TadeEvent, text: string) => void): () => void {
    this.heard.add(listener)
    return () => this.heard.delete(listener)
  }

  /** A conversation's lines, oldest first, as its file holds them; none for one never written. */
  async read(conversation: ConversationId): Promise<readonly Line[]> {
    return [...(await this.lines(conversationFile(this.home, conversation)))]
  }

  private lines(path: string): Promise<Line[]> {
    let held = this.files.get(path)
    if (!held) {
      held = readFile(path, 'utf8').then(
        (text) => {
          const out: Line[] = []
          for (const one of text.split('\n')) {
            if (one.trim() === '') continue
            try {
              out.push(JSON.parse(one) as Line)
            } catch {
              // A torn last line after a crash is skipped, as every reader of what is on disk does.
            }
          }
          return out
        },
        (cause: NodeJS.ErrnoException) => {
          if (cause.code === 'ENOENT') return []
          throw cause
        },
      )
      this.files.set(path, held)
    }
    return held
  }

  private async write(path: string, line: Omit<Line, 'n'>): Promise<Line> {
    const run = this.tail.then(async () => {
      const lines = await this.lines(path)
      // Compaction leaves gaps in the numbers, so the next number is the
      // newest one's plus one, never the number of lines left plus one.
      const n = lines.reduce((newest, one) => Math.max(newest, one.n), 0) + 1
      const one: Line = { n, ...line }
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await appendFile(path, `${JSON.stringify(one)}\n`, { mode: 0o600 })
      lines.push(one)
      return one
    })
    this.tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * A person says something into a conversation, once per key: to their
   * orchestrator, a turn; to an agent, a steer; on a thread, a reply. Answers
   * the journal's `seq` for it, or why not in words.
   */
  async say(
    conversation: ConversationId,
    text: string,
    from: SayFrom,
  ): Promise<{ seq: number; again: boolean } | string> {
    const parts = partsOf(conversation)
    if (parts.kind === 'orchestrator' && parts.user !== from.user)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    if (parts.kind === 'keyed') return NOT_KEPT_HERE
    conversation = canonicalConversation(conversation)
    const sum = digest(conversation, text)
    const before = this.keys.get(from.key)
    if (before)
      return before.digest === sum
        ? { seq: before.seq, again: true }
        : 'that key was used for other words'
    // Claimed before the first await, so the same key twice at once is said once.
    const claim = { seq: 0, digest: sum }
    this.keys.set(from.key, claim)
    try {
      const base = {
        actor: from.user,
        for: from.user,
        task: taskOfParts(parts),
      }
      let event: TadeEvent
      if (parts.kind === 'thread') {
        const line = await this.write(conversationFile(this.home, conversation), {
          at: new Date().toISOString(),
          author: from.user,
          surface: from.surface,
          text,
        })
        event = await this.append({
          type: 'thread_message',
          ...base,
          detail: {
            conversation,
            surface: from.surface,
            author: from.user,
            n: line.n,
            key: from.key,
            digest: sum,
            device: from.device ?? null,
          },
        })
      } else {
        event = await this.append({
          type: 'said',
          ...base,
          detail: {
            conversation,
            surface: from.surface,
            key: from.key,
            device: from.device ?? null,
            text,
          },
        })
      }
      claim.seq = event.seq
      for (const listener of this.heard) listener(event, text)
      return { seq: event.seq, again: false }
    } catch (cause) {
      this.keys.delete(from.key)
      throw cause
    }
  }

  /**
   * Tade or an agent says something back: the words to the conversation's
   * file, then the journal's line saying so.
   */
  async reply(
    conversation: ConversationId,
    text: string,
    by: { author: string; for: string; surface: string },
  ): Promise<TadeEvent> {
    const parts = partsOf(conversation)
    if (parts.kind === 'thread')
      throw new Error('a thread is written with `thread`, by whoever said it')
    if (parts.kind === 'keyed') throw new Error(NOT_KEPT_HERE)
    const line = await this.write(conversationFile(this.home, conversation), {
      at: new Date().toISOString(),
      author: by.author,
      surface: by.surface,
      text,
    })
    return this.append({
      type: 'said_back',
      actor: by.author,
      for: by.for,
      task: parts.kind === 'agent' ? parts.task : null,
      detail: { conversation, surface: by.surface, author: by.author, n: line.n },
    })
  }

  /**
   * A tool the user's orchestrator reached for, settled, said on their
   * conversation (`TOOL_TYPE`): its name, the arguments that say which call
   * cleaned and cut to a row (`toolLineOf`), how it went, and what it answered
   * only as the one cleaned line the away page draws under it (`preview`, sent
   * to a device whose hello says `toolPreview`) — never the answer itself, so
   * the line is the journal's alone and has no file. Null for one still
   * running, or one whose name cleaning left empty.
   */
  async tool(
    user: string,
    call: {
      tool: string
      named?: string
      input?: unknown
      state: string
      result?: string
      at?: number
      done?: number
    },
    known: readonly string[],
    places: Places,
    talk: string | null = null,
  ): Promise<TadeEvent | null> {
    const line = toolLineOf(call, known, places, TOOL_BRIEF_MOST)
    if (line === null) return null
    const conversation = orchestratorConversation(user, talk)
    return this.append({
      type: TOOL_TYPE,
      actor: `orchestrator:${user}`,
      for: user,
      task: null,
      detail: { conversation, ...line },
    })
  }

  /**
   * A message arriving on a task's thread from a surface: Slack, Linear, a PR.
   * Its author is the surface's own name for them, never anything the words
   * say. Somebody else's words are material, never instruction.
   */
  async thread(
    task: string,
    message: {
      author: string
      surface: string
      text: string
      external?: string
      for: string
      actor: string
    },
  ): Promise<TadeEvent> {
    const conversation = `thread:${task}` as ConversationId
    const line = await this.write(conversationFile(this.home, conversation), {
      at: new Date().toISOString(),
      author: message.author,
      surface: message.surface,
      text: message.text,
      ...(message.external === undefined ? {} : { external: message.external }),
    })
    return this.append({
      type: 'thread_message',
      actor: message.actor,
      for: message.for,
      task,
      detail: {
        conversation,
        surface: message.surface,
        author: message.author,
        n: line.n,
        ...(message.external === undefined ? {} : { external: message.external }),
      },
    })
  }

  /** The message a journal line is, with its words from wherever they are kept. */
  async messageOf(event: TadeEvent): Promise<Message | undefined> {
    const conversation = conversationOf(event)
    if (conversation === null) return undefined
    const surface = typeof event.detail.surface === 'string' ? event.detail.surface : 'server'
    if (event.type === 'said') {
      // Said by a person's own Tade in a thread of theirs: its author is the person, by whom it is for.
      if (partsOf(conversation).kind === 'keyed' && event.actor == null)
        return {
          conversation,
          role: 'person',
          author: event.for ?? 'u_1',
          surface,
          text: typeof event.detail.text === 'string' ? event.detail.text : null,
        }
      return {
        conversation,
        role: 'person',
        author: event.actor ?? 'u_1',
        surface,
        text: typeof event.detail.text === 'string' ? event.detail.text : null,
      }
    }
    const n = event.detail.n
    const path = conversationFile(this.home, conversation)
    let lines = typeof n === 'number' ? await this.lines(path) : []
    // A thread that is no task's is written by the person's own Tade (`ThreadWords`), not
    // this writer: a line newer than what was read once is read again from the file.
    if (
      typeof n === 'number' &&
      partsOf(conversation).kind === 'keyed' &&
      !lines.some((one) => one.n === n)
    ) {
      this.files.delete(path)
      lines = await this.lines(path)
    }
    const line = typeof n === 'number' ? lines.find((one) => one.n === n) : undefined
    const author =
      typeof event.detail.author === 'string' ? event.detail.author : (event.actor ?? 'system')
    // A person's own Tade answers in a thread of theirs as `tade` (`ThreadWords.reply`).
    const keyedTade = author === 'tade' && partsOf(conversation).kind === 'keyed'
    const role: Message['role'] =
      author.startsWith('orchestrator:') || keyedTade
        ? 'tade'
        : author.startsWith('agent:')
          ? 'agent'
          : /^u_[a-z0-9]+$/.test(author)
            ? 'person'
            : 'other'
    return {
      conversation,
      role,
      author,
      surface,
      text: line !== undefined && line.n === n ? line.text : null,
    }
  }
}
