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
}

export interface MachineDetail {
  /**
   * Its schedules, where it sent them — a linked server's, by `look`. Absent
   * where it has not answered one, which is not *none*. Read through
   * `schedulesOf`.
   */
  schedules?: readonly ScheduleThere[]
}

/** A machine's schedules, as it last sent them; none before it did. */
export function schedulesOf(detail: MachineDetail): readonly ScheduleThere[] {
  return detail.schedules ?? []
}
