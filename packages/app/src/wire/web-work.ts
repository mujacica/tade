import type { WorkPage } from '@tade/harnesses-core'
import {
  type MachineRoots,
  noFound,
  noPiece,
  noWork,
  type Places,
  pathRoots,
  type WebWorkFinding,
  type WorkBatch,
  type WorkCleaning,
  type WorkWanted,
  type WorkWhy,
} from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import type { WorkJob } from './work.ts'
import { WorkBusy, type WorkDoor } from './work-door.ts'

// The window's half of an agent's own words and work (`@tade/web`'s `work.ts`):
// which record it is, what cleaning takes out, and what went wrong in words.
// Everything else is the thread's (`work-door.ts`).

/** How long one look for something new waits for it. */
export const FOLLOW_MS = 10_000

export interface AgentsWork {
  door: WorkDoor
  source(task: string): Promise<WorkSource | null>
  known(): readonly string[]
  places(task: string): Places
  /** The machine folders to clean with; the server's read unless a test injects them. */
  roots?: MachineRoots
  /** A record that could not be read, said at the machine. */
  trouble(task: string, err: Error): void
  /**
   * A boxed agent's page, read where its record is (`Workbench.boxedWork`):
   * null where its record is here. Absent, every record is read here.
   */
  boxed?(task: string, ask: WorkWanted): Promise<WorkPage | null>
}

export function workFor(one: AgentsWork): WebWorkFinding {
  /** Ask the thread, and say what went wrong where it did. */
  const asked = async <T>(
    task: string,
    signal: AbortSignal,
    instead: (why: WorkWhy) => T,
    job: (on: { source: WorkSource; cleaning: WorkCleaning }) => WorkJob,
  ): Promise<T> => {
    try {
      const source = await one.source(task)
      if (source === null) return instead('none')
      const cleaning = {
        known: [...one.known()],
        places: one.places(task),
        roots: one.roots ?? pathRoots(),
      }
      return (await one.door.ask(job({ source, cleaning }), signal)) as T
    } catch (err) {
      if (err instanceof WorkBusy) return instead('busy')
      if (!signal.aborted) one.trouble(task, err instanceof Error ? err : new Error(String(err)))
      return instead('unread')
    }
  }
  return {
    page: async (task, wanted, signal) => {
      // A boxed agent's record is on its node: read there, cleaned here by the same rule.
      let read: WorkPage | null = null
      if (one.boxed && wanted.thread === null) {
        try {
          read = await one.boxed(task, wanted)
        } catch (err) {
          one.trouble(task, err instanceof Error ? err : new Error(String(err)))
          return JSON.stringify(noWork('unread'))
        }
      }
      return asked(
        task,
        signal,
        (why) => JSON.stringify(noWork(why)),
        (on) => ({ ...on, kind: 'page', wanted, ...(read === null ? {} : { read }) }),
      )
    },
    piece: (task, wanted, signal) =>
      asked(
        task,
        signal,
        (why) => JSON.stringify(noPiece(why)),
        (on) => ({ ...on, kind: 'piece', wanted }),
      ),
    find: (task, wanted, signal) =>
      asked(
        task,
        signal,
        (why) => JSON.stringify(noFound(why)),
        (on) => ({ ...on, kind: 'find', wanted }),
      ),
    follow: (task, thread, cursor, signal) =>
      asked(
        task,
        signal,
        (why): WorkBatch => ({ json: null, reset: false, record: '', next: -1, why }),
        (on) => ({ ...on, kind: 'follow', thread, cursor, waitMs: FOLLOW_MS }),
      ),
  }
}
