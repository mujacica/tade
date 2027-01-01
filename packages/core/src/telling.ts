// What Tade tells an orchestrator, made at the moment it is sent rather than when it was thought of.
//
// Handed to a harness mid-turn, a message waits in the harness's own queue, one a turn, where
// nothing can look at it again: on 1 January 2027 they waited up to 37 minutes there, and named
// verdicts, proposals and questions settled long before. So whoever runs the conversation keeps
// this until nothing is in flight, asks it to look (`ready`), and takes its words (`take`) in the
// same breath as it sends them.

export interface Telling {
  /** Look at whatever its words depend on. Bounded, and never throws: a look that failed still tells. */
  ready(): Promise<void>
  /** The words as they are true now, or null where nothing is left to say. Never waits. */
  take(): string | null
  /** What `take` last answered reached the harness, or did not and is still to be said. */
  settled(sent: boolean): void
}

/** Words as they were written, or ones made as they are sent. */
export type Told = string | Telling
