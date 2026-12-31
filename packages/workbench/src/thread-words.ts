import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { threadDir } from '@tade/core/home'
import { TADE } from '@tade/core/tade-id'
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
  /** The orchestrator it was said with, by id, where there are several. Absent, Tade's (`toldTo`). */
  with?: string
}

/**
 * The lines of a thread its owner may be told: those said with it, and Tade those that say
 * nobody. A channel given to a company, or a thread moved into one of its, brings none of what
 * was said there before. Every line where there is one orchestrator (`owner` left out).
 */
export function toldTo(owner: string | undefined, lines: readonly ThreadWord[]): ThreadWord[] {
  return lines.filter((one) => owner === undefined || (one.with ?? TADE) === owner)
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
  /** What went with the words, by the id each was handed over as: written on the `said` line, never a path. */
  files?: readonly { id: string; name: string; picture: boolean }[]
  /** Whom the words ask, by id (`who-answers.ts`): what the thread waits for. */
  to?: readonly string[]
}

export class ThreadWords {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  /** Whose a thread is now, where there are several orchestrators: written on every line. */
  private readonly whose: (thread: string) => { with?: string }
  /** Keys already said: the first answer, and a digest of the words it was. */
  private readonly keys = new Map<string, { seq: number; digest: string }>()

  constructor(
    home: string,
    append: (input: EventInput) => Promise<TadeEvent>,
    whose: (thread: string) => { with?: string } = () => ({}),
  ) {
    this.home = home
    this.append = append
    this.whose = whose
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
    return (await fileNow(threadFile(this.home, threadOrThrow(thread)))).lines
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
      const whose = this.whose(key)
      const line = await this.write(threadFile(this.home, key), {
        at: new Date().toISOString(),
        author,
        surface: from.surface,
        text,
        ...whose,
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
          ...(author.startsWith('device ') ? { device: author.slice('device '.length) } : {}),
          ...(from.typedAt === undefined ? {} : { typedAt: from.typedAt }),
          ...(from.files && from.files.length > 0 ? { files: from.files } : {}),
          ...(from.to === undefined ? {} : { to: from.to }),
          ...whose,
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
  async reply(thread: string, text: string, by: Omit<ThreadBy, 'with'>): Promise<TadeEvent> {
    return replyInThread(this.home, this.append, thread, text, { ...by, ...this.whose(thread) })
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
    return summaryInThread(this.home, this.append, thread, text, upTo, {
      ...by,
      ...this.whose(thread),
    })
  }

  private write(path: string, line: Omit<ThreadWord, 'n'>): Promise<ThreadWord> {
    return writeLine(path, line)
  }
}

/** Who wrote a line of a thread's file, and where. */
export interface ThreadBy {
  author: string
  surface: string
  /** The orchestrator it was said with, where there are several. */
  with?: string
  /** Who said it, by id: an orchestrator's, or an agent's. */
  from?: string
  /** The line it answers, by its seq, and any others it answers with it. */
  answers?: number
  also?: readonly number[]
  /** Whom it answers in place of, who could not. */
  instead?: string
}

/**
 * Words said back in a thread — Tade's, or a thread agent's (`author: 'agent'`,
 * filed at its turn's end, design §4.3): the words to its file, then the
 * `said_back` line saying so, with `n` and never the words.
 */
export async function replyInThread(
  home: string,
  append: (input: EventInput) => Promise<TadeEvent>,
  thread: string,
  text: string,
  by: ThreadBy,
): Promise<TadeEvent> {
  const key = threadOrThrow(thread)
  const line = await writeLine(threadFile(home, key), {
    at: new Date().toISOString(),
    author: by.author,
    surface: by.surface,
    text,
    ...(by.with === undefined ? {} : { with: by.with }),
  })
  return append({
    type: 'said_back',
    task: key.startsWith('task:') ? key.slice('task:'.length) : null,
    detail: { thread: key, n: line.n, ...by },
  })
}

/**
 * A summary beside a thread: its words to the file as a line of their own,
 * then the `thread_summary` line with `upTo` (ms) and `n`, never the words.
 */
export async function summaryInThread(
  home: string,
  append: (input: EventInput) => Promise<TadeEvent>,
  thread: string,
  text: string,
  upTo: number,
  by: ThreadBy,
): Promise<TadeEvent> {
  const key = threadOrThrow(thread)
  const line = await writeLine(threadFile(home, key), {
    at: new Date().toISOString(),
    author: by.author,
    surface: by.surface,
    text,
    ...(by.with === undefined ? {} : { with: by.with }),
  })
  return append({
    type: 'thread_summary',
    task: key.startsWith('task:') ? key.slice('task:'.length) : null,
    detail: { thread: key, upTo, n: line.n, ...by },
  })
}

/**
 * Every write to a thread's file in this process, one at a time per file: the
 * window's replies and the person's words (`ThreadWords` in the window), and an
 * agent's reply filed at its turn's end (the workbench's own), so `n` is never
 * handed out twice whichever of them writes. Each write reads the file as it is
 * now — a thread's file is small, and a line another writer added is never
 * numbered over.
 */
const writing = new Map<string, Promise<unknown>>()

/** A file's lines as they are on disk now, and whether its last line was torn. */
async function fileNow(path: string): Promise<{ lines: ThreadWord[]; torn: boolean }> {
  const text = await readFile(path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return ''
    throw cause
  })
  return { lines: wordsIn(text), torn: text !== '' && !text.endsWith('\n') }
}

function writeLine(path: string, line: Omit<ThreadWord, 'n'>): Promise<ThreadWord> {
  const run = (writing.get(path) ?? Promise.resolve()).then(async () => {
    const { lines, torn } = await fileNow(path)
    // The next number is the newest one's plus one, never the count plus one,
    // so a gap left by compaction is never handed out again.
    const n = lines.reduce((newest, one) => Math.max(newest, one.n), 0) + 1
    const one: ThreadWord = { n, ...line }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    // After a torn last line, a newline first, so the new line is never glued to it.
    await appendFile(path, `${torn ? '\n' : ''}${JSON.stringify(one)}\n`, { mode: 0o600 })
    return one
  })
  // The caller has the failure from `run`; the chain only keeps the writes in order.
  const tail = run.catch(() => undefined)
  writing.set(path, tail)
  void tail.then(() => {
    if (writing.get(path) === tail) writing.delete(path)
  })
  return run
}
