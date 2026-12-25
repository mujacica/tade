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
import type { WorkPageSource, WorkSource } from '@tade/workbench'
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
   * A boxed agent's page, read where its record is (`Workbench.boxedWork`), and the source its
   * cleaning uses: null where its record is here. Absent, every record is read here.
   */
  boxed?(task: string, ask: WorkWanted): Promise<{ read: WorkPage; source: WorkPageSource } | null>
}

export function workFor(one: AgentsWork): WebWorkFinding {
  const cleaningFor = (task: string): WorkCleaning => ({
    known: [...one.known()],
    places: one.places(task),
    roots: one.roots ?? pathRoots(),
  })
  const wrong = <T>(
    task: string,
    signal: AbortSignal,
    instead: (why: WorkWhy) => T,
    err: unknown,
  ): T => {
    if (err instanceof WorkBusy) return instead('busy')
    if (!signal.aborted) one.trouble(task, err instanceof Error ? err : new Error(String(err)))
    return instead('unread')
  }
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
      return (await one.door.ask(job({ source, cleaning: cleaningFor(task) }), signal)) as T
    } catch (err) {
      return wrong(task, signal, instead, err)
    }
  }
  return {
    page: async (task, wanted, signal) => {
      // A boxed agent's record is on its node: read there, cleaned here by the same rule.
      if (one.boxed && wanted.thread === null) {
        try {
          const boxed = await one.boxed(task, wanted)
          if (boxed !== null)
            return (await one.door.ask(
              {
                source: boxed.source,
                cleaning: cleaningFor(task),
                kind: 'page',
                wanted,
                read: boxed.read,
              },
              signal,
            )) as string
        } catch (err) {
          return wrong(task, signal, (why) => JSON.stringify(noWork(why)), err)
        }
      }
      return asked(
        task,
        signal,
        (why) => JSON.stringify(noWork(why)),
        (on) => ({ ...on, kind: 'page', wanted }),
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
