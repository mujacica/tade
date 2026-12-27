import { homedir } from 'node:os'
import { pathRoots, type WorkCleaning } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import type { AgentWord } from '../frame.ts'
import type { Wiring } from './context.ts'
import { knownHere } from './web-lanes.ts'
import type { WorkJob } from './work.ts'
import type { WorkDoor } from './work-door.ts'
import type { WordsOut } from './work-words.ts'

// What an agent said, as its thread draws it (THREADS-FLOW.md §4.5): the thread's own lines come
// from the journal's fold, and the agent's replies from its own record, read through the door to
// agents' records (`work-door.ts`) the way the away view and a search read one — never on the
// window's thread, and never copied into the journal.
//
// **A frame never reads a record.** `of` answers what the last look found at once; a look is
// started only when the last one is older than `LOOK_MS` and none is in flight, and only for the
// thread somebody has open — so a frame costs a map lookup, a record is read at most once every
// `LOOK_MS` whatever the frame rate, and one look is one bounded page (`work-words.ts`).
//
// What could not be read keeps what the last look found and is said at the machine once for as
// long as it is the same trouble: a thread with no agent words is never drawn as a silent agent
// because its record was busy.

/** How long what one look found stands before the open thread is looked at again. */
export const LOOK_MS = 2_000

/** How many agents' words are kept: the threads looked at lately. */
const KEPT = 8

interface Held {
  words: readonly AgentWord[]
  /** When the last look began (ms), whether or not it has answered. */
  at: number
  looking: boolean
  /** Whether any look has answered yet: before one has, the words are not known, not none. */
  answered: boolean
}

export interface AgentWordsDeps {
  door: WorkDoor
  /** Where one agent's record is read from; null for a task no agent ran. */
  source(task: string): Promise<WorkSource | null>
  cleaning(task: string): WorkCleaning
  now(): number
  /** Something new was found: draw again. */
  changed(): void
  /** A look that failed, in words. */
  trouble(task: string, err: Error): void
}

export class AgentWords {
  private readonly deps: AgentWordsDeps
  private readonly held = new Map<string, Held>()
  private readonly troubled = new Map<string, string>()
  /** How many looks were started, for the probe that holds a frame to never reading a record. */
  looks = 0

  constructor(deps: AgentWordsDeps) {
    this.deps = deps
  }

  /**
   * What `task`'s agent said, as the last look found it, oldest first; and a look started when that
   * is older than `LOOK_MS`. Null before the first look has answered.
   */
  of(task: string): readonly AgentWord[] | null {
    const now = this.deps.now()
    const kept = this.held.get(task)
    if (kept !== undefined) {
      // The newest asked of at the end, so the oldest is the one let go.
      this.held.delete(task)
      this.held.set(task, kept)
    }
    if (kept === undefined || (!kept.looking && now - kept.at >= LOOK_MS)) this.look(task, now)
    const held = this.held.get(task)
    return held?.answered === true ? held.words : null
  }

  private look(task: string, now: number): void {
    const before = this.held.get(task)
    const held: Held = {
      words: before?.words ?? [],
      at: now,
      looking: true,
      answered: before?.answered ?? false,
    }
    this.held.set(task, held)
    while (this.held.size > KEPT) {
      const oldest = this.held.keys().next().value
      if (oldest === undefined || oldest === task) break
      this.held.delete(oldest)
    }
    this.looks += 1
    void this.read(task)
      .then((words) => {
        this.troubled.delete(task)
        const first = !held.answered
        held.answered = true
        if (first || !same(held.words, words)) {
          held.words = words
          this.deps.changed()
        }
      })
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err))
        if (this.troubled.get(task) !== error.message) this.deps.trouble(task, error)
        this.troubled.set(task, error.message)
      })
      .finally(() => {
        held.looking = false
      })
  }

  private async read(task: string): Promise<AgentWord[]> {
    const source = await this.deps.source(task)
    if (source === null) return []
    const job: WorkJob = { kind: 'words', source, cleaning: this.deps.cleaning(task) }
    const answer = await this.deps.door.ask(job, new AbortController().signal)
    return (JSON.parse(answer as string) as WordsOut).words
  }
}

/** Whether two looks found the same words: the same numbers, in order. */
function same(a: readonly AgentWord[], b: readonly AgentWord[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i]?.n !== b[i]?.n || a[i]?.says !== b[i]?.says) return false
  }
  return true
}

/** The reader over one window, through `door`; null where the window has no door to agents' records. */
export function agentWordsThrough(wire: Wiring, door: WorkDoor | undefined): AgentWords | null {
  if (!door) return null
  return new AgentWords({
    door,
    source: (task) => wire.opts.client.agentWork(task),
    cleaning: (task) => ({
      known: knownHere(wire, wire.opts.config),
      places: {
        work: wire.live?.worktreeOf(task) ?? null,
        tade: wire.opts.home,
        home: homedir(),
      },
      roots: pathRoots(),
    }),
    now: () => wire.now(),
    changed: () => wire.draw(),
    trouble: (task, err) =>
      wire.note(new Error(`a thread could not read what ${task}'s agent said: ${err.message}`)),
  })
}
