import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { threadDir } from '@tade/core/home'
import { type ThreadKey, threadKind } from '@tade/core/threads'

// Where a thread's words are kept on a laptop (THREADS.md §6, Phase 1 row 1.3):
// the thread's own `thread.jsonl`, in the Server's `Line` shape
// (`server/src/conversations.ts`), so the desk, a phone and the window read one
// thing. A task's thread is in the task's folder; a topic's, a project's
// `general` and a finding's are under `<home>/threads/` (`threadDir`). Nothing
// is written inside a project.
//
// **The person's own words are in their `said` line, as they have always
// been**, verbatim, with the thread it was said in; the file holds them too, as
// line `n`, so a thread is read from one file and the `said` line points at it.
// Every other message — Tade's reply — is a line of the file, and its
// `said_back` carries only `n`: the journal says that it was said, never what.
//
// A message's key makes it once: the same key again is the first answer, which
// is what makes a say safe to send twice. The keys are in the journal, so they
// survive a restart (`remember`).

/** One line of a thread's file: the Server's `Line`. */
export interface ThreadWord {
  n: number
  at: string
  author: string
  surface: string
  text: string
  /** The surface's own id for it: a Slack `ts`, a comment id. */
  external?: string
}

/** Where one thread's words are. */
export function threadFile(home: string, thread: ThreadKey): string {
  return join(threadDir(home, thread), 'thread.jsonl')
}

/** A thread file's lines, oldest first; a torn last line after a crash is skipped. */
function wordsIn(text: string): ThreadWord[] {
  const out: ThreadWord[] = []
  for (const one of text.split('\n')) {
    if (one.trim() === '') continue
    try {
      out.push(JSON.parse(one) as ThreadWord)
    } catch (cause) {
      // A torn last line after a crash is skipped, as every reader of what is on disk does.
      if (!(cause instanceof SyntaxError)) throw cause
    }
  }
  return out
}

/**
 * One thread's words as they are on disk, for whoever only reads them (search):
 * none for a thread never written in, and any other failure thrown.
 */
export async function readThreadWords(home: string, thread: string): Promise<ThreadWord[]> {
  const text = await readFile(threadFile(home, threadOrThrow(thread)), 'utf8').catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return ''
      throw cause
    },
  )
  return wordsIn(text)
}

/** The key's thread, or why it is none: thrown, so a caller reads why. */
function threadOrThrow(thread: string): ThreadKey {
  if (threadKind(thread) === null) throw new Error(`${JSON.stringify(thread)} is not a thread`)
  return thread as ThreadKey
}

const digest = (thread: string, text: string) =>
  createHash('sha256').update(thread).update('\n').update(text).digest('hex')

/** What the person said into a thread, as its journal line is written. */
export interface ThreadSay {
  key: string
  /** Where it was typed: `tade` for the window, a device's surface for one paired. */
  surface: string
  author?: string
  typedAt?: number
}

export class ThreadWords {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  /** Each file's lines, as read once and then added to by this one writer. */
  private readonly files = new Map<string, Promise<ThreadWord[]>>()
  /** Keys already said: the first answer, and a digest of the words it was. */
  private readonly keys = new Map<string, { seq: number; digest: string }>()
  /** Files whose last line was torn: the next line starts on a line of its own. */
  private readonly torn = new Set<string>()
  /** One write at a time, so `n` is never handed out twice. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(home: string, append: (input: EventInput) => Promise<TadeEvent>) {
    this.home = home
    this.append = append
  }

  /** Learn the keys already said in threads, from the journal's own lines. */
  remember(events: Iterable<TadeEvent>): void {
    for (const event of events) {
      if (event.type !== 'said') continue
      const { thread, key, text } = event.detail
      if (typeof thread !== 'string' || typeof key !== 'string' || typeof text !== 'string')
        continue
      this.keys.set(key, { seq: event.seq, digest: digest(thread, text) })
    }
  }

  /** A thread's lines, oldest first; none for one never written. */
  async read(thread: ThreadKey): Promise<readonly ThreadWord[]> {
    return [...(await this.lines(threadFile(this.home, threadOrThrow(thread))))]
  }

  /**
   * The person says something in a thread, once per key: its words to the
   * thread's file, then its `said` line naming the thread and the line. Answers
   * the journal's `seq`, and whether it was already said; the same key for
   * other words is refused in words.
   */
  async say(
    thread: string,
    text: string,
    from: ThreadSay,
  ): Promise<{ seq: number; again: boolean } | string> {
    const key = threadOrThrow(thread)
    const sum = digest(key, text)
    const before = this.keys.get(from.key)
    if (before) {
      return before.digest === sum
        ? { seq: before.seq, again: true }
        : 'that key was used for other words'
    }
    // Claimed before the first await, so the same key twice at once is said once.
    const claim = { seq: 0, digest: sum }
    this.keys.set(from.key, claim)
    try {
      const author = from.author ?? 'you'
      const line = await this.write(threadFile(this.home, key), {
        at: new Date().toISOString(),
        author,
        surface: from.surface,
        text,
      })
      const event = await this.append({
        type: 'said',
        task: key.startsWith('task:') ? key.slice('task:'.length) : null,
        detail: {
          text,
          thread: key,
          n: line.n,
          key: from.key,
          surface: from.surface,
          ...(from.typedAt === undefined ? {} : { typedAt: from.typedAt }),
        },
      })
      claim.seq = event.seq
      return { seq: event.seq, again: false }
    } catch (cause) {
      this.keys.delete(from.key)
      throw cause
    }
  }

  /**
   * Tade says something back in a thread: the words to its file, then the
   * `said_back` line saying so, with `n` and never the words.
   */
  async reply(
    thread: string,
    text: string,
    by: { author: string; surface: string },
  ): Promise<TadeEvent> {
    const key = threadOrThrow(thread)
    const line = await this.write(threadFile(this.home, key), {
      at: new Date().toISOString(),
      author: by.author,
      surface: by.surface,
      text,
    })
    return this.append({
      type: 'said_back',
      task: key.startsWith('task:') ? key.slice('task:'.length) : null,
      detail: { thread: key, n: line.n, author: by.author, surface: by.surface },
    })
  }

  /**
   * A summary beside a thread (THREADS.md, "Summaries and catch-up"): its words to the thread's
   * file as a line of their own, then the `thread_summary` line with `upTo` —
   * as of when (ms) — and `n`, never the words. Every word before it is kept.
   */
  async summary(
    thread: string,
    text: string,
    upTo: number,
    by: { author: string; surface: string },
  ): Promise<TadeEvent> {
    const key = threadOrThrow(thread)
    const line = await this.write(threadFile(this.home, key), {
      at: new Date().toISOString(),
      author: by.author,
      surface: by.surface,
      text,
    })
    return this.append({
      type: 'thread_summary',
      task: key.startsWith('task:') ? key.slice('task:'.length) : null,
      detail: { thread: key, upTo, n: line.n, author: by.author, surface: by.surface },
    })
  }

  private lines(path: string): Promise<ThreadWord[]> {
    let held = this.files.get(path)
    if (!held) {
      held = readFile(path, 'utf8').then(
        (text) => {
          if (text !== '' && !text.endsWith('\n')) this.torn.add(path)
          return wordsIn(text)
        },
        (cause: NodeJS.ErrnoException) => {
          if (cause.code === 'ENOENT') return []
          // A read that failed is not kept: the next one tries the disk again.
          this.files.delete(path)
          throw cause
        },
      )
      this.files.set(path, held)
    }
    return held
  }

  private write(path: string, line: Omit<ThreadWord, 'n'>): Promise<ThreadWord> {
    const run = this.tail.then(async () => {
      const lines = await this.lines(path)
      // The next number is the newest one's plus one, never the count plus one,
      // so a gap left by compaction is never handed out again.
      const n = lines.reduce((newest, one) => Math.max(newest, one.n), 0) + 1
      const one: ThreadWord = { n, ...line }
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      // After a torn last line, a newline first, so the new line is never glued to it.
      const lead = this.torn.has(path) ? '\n' : ''
      await appendFile(path, `${lead}${JSON.stringify(one)}\n`, { mode: 0o600 })
      this.torn.delete(path)
      lines.push(one)
      return one
    })
    // The caller has the failure from `run`; the tail only keeps the writes in order.
    this.tail = run.catch(() => undefined)
    return run
  }
}
