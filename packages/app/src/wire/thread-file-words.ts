import { readThreadWords } from '@tade/workbench/thread-words'

// The words of a thread's replies, for the window's thread (the Threads place and the lower pane's
// tab): Tade's and its agent's replies are `said_back` lines in the journal carrying only their
// line `n` in the thread's own file (design §4.3), so the window read them as "…" — a reply cut to
// nothing, which is one of Kenan's three (30 Dec). The away view reads them from that file
// (`ThreadMore.words`); this is the window's look at the same file, for the thread drawn now.
//
// **A frame never reads a file.** `of` answers what the last look found at once and starts a look
// only when that is older than `LOOK_MS` and none is in flight, as `AgentWords` does for records:
// a frame costs a map lookup, and a file is read at most once every `LOOK_MS`.

/** How long what one look found stands before the drawn thread's file is read again. */
export const FILE_LOOK_MS = 2_000

/** How many threads' words are kept: those looked at lately. */
const KEPT = 8

interface Held {
  /** Each line's words by its `n`; null until a look has answered. */
  words: ReadonlyMap<number, string> | null
  at: number
  looking: boolean
}

export interface ThreadFileWordsDeps {
  read(thread: string): Promise<readonly { n: number; text: string }[]>
  now(): number
  /** Something new was read: draw again. */
  changed(): void
  /** A look that failed, in words: said once for as long as it is the same trouble. */
  trouble(thread: string, err: Error): void
}

export class ThreadFileWords {
  private readonly deps: ThreadFileWordsDeps
  private readonly held = new Map<string, Held>()
  private readonly troubled = new Map<string, string>()
  /** How many looks were started, for a test that holds a frame to never reading a file. */
  looks = 0

  constructor(deps: ThreadFileWordsDeps) {
    this.deps = deps
  }

  /** What `thread`'s file said, by line, as the last look found it; null before one answered. */
  of(thread: string): ReadonlyMap<number, string> | null {
    const now = this.deps.now()
    const kept = this.held.get(thread)
    if (kept !== undefined) {
      this.held.delete(thread)
      this.held.set(thread, kept)
    }
    if (kept === undefined || (!kept.looking && now - kept.at >= FILE_LOOK_MS))
      this.look(thread, now)
    return this.held.get(thread)?.words ?? null
  }

  private look(thread: string, now: number): void {
    const held: Held = { words: this.held.get(thread)?.words ?? null, at: now, looking: true }
    this.held.set(thread, held)
    while (this.held.size > KEPT) {
      const oldest = this.held.keys().next().value
      if (oldest === undefined || oldest === thread) break
      this.held.delete(oldest)
    }
    this.looks += 1
    void this.deps
      .read(thread)
      .then((lines) => {
        this.troubled.delete(thread)
        const words = new Map(lines.map((one) => [one.n, one.text]))
        if (held.words === null || !same(held.words, words)) {
          held.words = words
          this.deps.changed()
        }
      })
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err))
        if (this.troubled.get(thread) !== error.message) this.deps.trouble(thread, error)
        this.troubled.set(thread, error.message)
      })
      .finally(() => {
        held.looking = false
      })
  }
}

function same(a: ReadonlyMap<number, string>, b: ReadonlyMap<number, string>): boolean {
  if (a.size !== b.size) return false
  for (const [n, text] of a) if (b.get(n) !== text) return false
  return true
}

/** The reader over a home's thread files. */
export function threadFileWordsIn(
  home: string,
  wire: { now(): number; draw(): void; note(err: Error): void },
): ThreadFileWords {
  return new ThreadFileWords({
    read: (thread) => readThreadWords(home, thread),
    now: () => wire.now(),
    changed: () => wire.draw(),
    trouble: (thread, err) =>
      wire.note(new Error(`a thread could not read its replies (${thread}): ${err.message}`)),
  })
}
