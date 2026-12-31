import type { ExtensionWorkbench } from './port.ts'

// A section an extension adds to the description of a review Tade opened: the
// screenshots of what it changes, a table of sizes, whatever it can say about
// one change that a reader wants beside it.
//
// Its own file for `hold.ts`' reason. Types only.
//
// **It never holds a review up.** It is asked once the review is open, and
// again after a later push, so one that takes minutes, fails or has nothing to
// say changes nothing about the opening. **It only ever writes its own
// section**: whoever holds the forge puts it between two marks and leaves the
// rest of the description as somebody wrote it (`review/src/sections.ts`).

/** One review, as an extension is asked for its section. */
export interface DescribeRequest {
  project: string
  /** The project's repository on this machine, which has both commits. Its files are anybody's: read commits. */
  root: string
  /** The task it was opened for, where there is one. */
  task: string | null
  /** The commit its change begins from, and the one it is at. */
  from: string
  head: string
  /** The commit this was last answered for; null the first time. */
  was: string | null
  /**
   * Whether its repository is private. **Null is not knowing, and is to be
   * treated as public**: what is written or attached there may be read by anybody.
   */
  private: boolean | null
  /**
   * Keep a picture where the description can show it, and answer its address.
   * It cannot be taken back. Null where the forge keeps none.
   */
  attach: ((picture: { name: string; type: string; bytes: Uint8Array }) => Promise<string>) | null
  tade: ExtensionWorkbench | null
  signal: AbortSignal
}

/** What it has to say. */
export interface Section {
  /** What its marks name it by, the same every time: `screenshots`. Anybody who reads the source sees it. */
  id: string
  /** The section, heading and all. Empty takes away the one that is there. */
  markdown: string
  /** What went wrong, for this machine only: never written on the review. */
  problem?: string
}
