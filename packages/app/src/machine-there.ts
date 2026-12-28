// What a linked Tade Server says about a machine's work beside its projects and
// agents (`machines.ts`): its schedules, as its `look` answered them
// (`servers.ts`' `schedulesIn`), every string already text and every moment in
// this machine's clock.
//
// Pure: the types `Machine.detail` draws, and their one reader.

/** A schedule there, as its server last said it stands. */
export interface ScheduleThere {
  id: string
  name: string
  project: string
  kind: 'agent' | 'ask' | 'watch'
  when: string
  paused: boolean
  next: number | null
  /**
   * What its agent is told, or its orchestrator asked, each time it runs.
   * Absent where the server did not say, which is never drawn as nothing.
   */
  prompt?: string
  /**
   * For a watch: what it finds is pushed and rung, or only counted in its
   * thread. Absent for a schedule, and where the server did not say.
   */
  loud?: boolean
}

/** A machine a linked server knows of, and what it is labelled with, as the server last said. */
export interface MachineLabelled {
  name: string
  /** The server itself, a node of it, or a local Tade linked to it. */
  kind: 'server' | 'node' | 'laptop'
  labels: readonly string[]
  live: boolean
  /** When the server heard it, in this machine's clock; null for the server itself. */
  asOf: number | null
}

export interface MachineDetail {
  /**
   * Its schedules, where it sent them — a linked server's, by `look`. Absent
   * where it has not answered one, which is not *none*. Read through
   * `schedulesOf`.
   */
  schedules?: readonly ScheduleThere[]
  /**
   * Every machine the server knows of and what each is labelled with — itself,
   * its nodes, the person's linked laptops — as its `machines` answered.
   * Absent where it has not, or cannot (an older server), which is not *none*.
   */
  machines?: readonly MachineLabelled[]
  /** Why it did not say its machines, where it was asked and would not. */
  machinesSaid?: string
  /**
   * The questions put with `tade_ask` waiting on the person there, as its own
   * Tade's Inbox fold has them (`glance`'s `asked`), oldest first. Absent
   * where it has not said (an older server, no glance yet), which is not *none*.
   */
  asked?: readonly AskedThere[]
}

/**
 * What one option of a question there changes, as that machine's Inbox card
 * words it, and the revision a press on it is answered at there (`setsRev`
 * there) — sent back as the `question` verb's `was`, so that machine applies
 * exactly what this card drew.
 */
export interface SetsThere {
  was: string
  changes: readonly { path: string; says: string; reach: string }[]
}

/** One question waiting on the person on another machine: answered there by its id. */
export interface AskedThere {
  id: string
  question: string
  options: readonly string[]
  recommended: number | null
  project: string
  /** Its task's id there, or null for one about nobody's task. */
  task: string | null
  /** When it began waiting, in this machine's clock; null where that machine did not say. */
  since: number | null
  /** What each option changes there, in its words, and the revision it is answered at (`SetsThere`). */
  sets?: readonly SetsThere[]
}

/** A machine's schedules, as it last sent them; none before it did. */
export function schedulesOf(detail: MachineDetail): readonly ScheduleThere[] {
  return detail.schedules ?? []
}
