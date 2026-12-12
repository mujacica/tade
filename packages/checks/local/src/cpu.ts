import { runProgram } from '@tade/core'

// How much CPU a check's process group has used, so a check that has gone
// quiet can be told hung from busy (`index.ts`, `HUNG_MS`).
//
// Quiet alone is not hung. agewright's `lab-divergence` is `cargo run --quiet`
// and passes after 18 to 39 minutes of printing nothing, all of them on the
// CPU. A suite that has hung is quiet and idle both: vitest waiting on a
// process that will never answer prints nothing and uses next to no CPU. So
// whether a quiet check has stopped is the CPU time its group added up, asked
// of `ps`, and a look that could not say is no answer rather than an idle one.

/** How long one look at the process table is given. */
const LOOK_MS = 5_000

/** Seconds of CPU time all of the group's living processes have used, or null where `ps` could not say. */
export type GroupCpu = (pgid: number) => Promise<number | null>

/** The machine's own answer: `ps`, asked asynchronously, with a deadline. */
export const groupCpu: GroupCpu = async (pgid) => {
  const table = await runProgram('ps', ['-A', '-o', 'pgid=,time='], {
    timeoutMs: LOOK_MS,
    maxBuffer: 8 * 1024 * 1024,
  })
  return table.code === 0 ? cpuOfGroup(table.stdout, pgid) : null
}

/**
 * The CPU seconds `ps -A -o pgid=,time=` gives the processes of `pgid`, or
 * null where none of its lines is that group or a time will not parse: a
 * group that is gone has nothing left to be idle.
 */
export function cpuOfGroup(table: string, pgid: number): number | null {
  let total = 0
  let found = false
  for (const line of table.split('\n')) {
    const [group, time] = line.trim().split(/\s+/)
    if (group === undefined || time === undefined || Number(group) !== pgid) continue
    const seconds = secondsOf(time)
    if (seconds === null) return null
    total += seconds
    found = true
  }
  return found ? total : null
}

/**
 * A `ps` time in seconds: macOS's `M:SS.cc`, procps's `[DD-]HH:MM:SS`, or
 * null for anything else.
 */
export function secondsOf(time: string): number | null {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(time)
  if (!match) return null
  const [, days, hours, minutes, seconds] = match
  return (
    Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds)
  )
}
