import type { Delta, PROTOCOL_VERSION, Snapshot } from './protocol.ts'
import type { Frame } from './stream.ts'

// Another machine's projection, as a page's stream carried it: the shape of
// a `machine` frame, and nothing that sends one.
//
// The window no longer passes any machine's projection on to a page: no
// machine keeps a copy of another's, so a door draws the machine it is on.
// What is left is what the page's store still reads (`store.js`'s
// `applyCopy`), and the starts asked of a machine a link holds, which this
// window's own rows draw (`starting-there.ts`). Both go with the page's and
// the window's other machines.

/** What is said of one start asked of another machine. */
export interface StartSaid {
  /** A word while it is asked (`starting`), or what came of it, as a sentence. */
  said: string
  /** Still asked; or over, with no row to show for it: not started, or not known. */
  how: 'asked' | 'no' | 'unknown'
}

/** Every start asked of one machine, by task id. */
export type Starts = Readonly<Record<string, StartSaid>>

/** What one `machine` frame says. */
export type CopyFrame =
  /** The copy, whole: on a stream's opening, on its machine's restart, or where a change would not apply. */
  | { v: typeof PROTOCOL_VERSION; machine: string; kind: 'whole'; snapshot: Snapshot }
  /** What changed since the revision `from`, which the page's copy must be at. */
  | { v: typeof PROTOCOL_VERSION; machine: string; kind: 'change'; from: number; delta: Delta }
  /** The machine is no longer one this door holds a copy of. */
  | { v: typeof PROTOCOL_VERSION; machine: string; kind: 'gone' }
  /**
   * What was asked of it to start from here, all of it each time: beside the
   * copy and never in it, because the copy is that machine's own answer and
   * its revisions are that machine's. A whole copy drops it, so it follows one.
   */
  | {
      v: typeof PROTOCOL_VERSION
      machine: string
      kind: 'starting'
      /** Null for none. */
      tasks: Starts | null
    }

/** One frame on the stream. */
export function copyFrame(frame: CopyFrame): Frame {
  return { event: 'machine', data: frame }
}
