import type { TadeEvent } from './events.ts'

// Moves to another machine that were asked for and never answered, as the
// journal tells them: nobody here knows whether the work is there. What may
// be done with such work is `@tade/workbench`'s `moved-away.ts`.

/** A move that was asked for and never answered: to which machine, and by which id. */
export interface MoveUnsure {
  machine: string
  /** What that machine knows it by, where it took it; empty where that is not known. */
  id: string
  /** The line that says so: a warning about it, or a start anyway, is a later one. */
  seq: number
  /** Who was told it may be there, and when last, in milliseconds. */
  warned: Readonly<Record<string, number>>
  /** Somebody who had been told said to start it here anyway. */
  anyway: boolean
}

/**
 * The tasks nobody knows whether they moved: the last line about moving one
 * says `unsure`. Asked for again, moved or removed, it is the later line's
 * answer. A line that says somebody was told of it (`warned`), or started it
 * anyway (`anyway`), is about the same move and not another one.
 */
export function movesUnsure(lines: readonly TadeEvent[]): Map<string, MoveUnsure> {
  const open = new Map<string, MoveUnsure>()
  for (const line of lines) {
    if (line.task === null) continue
    const was = open.get(line.task)
    open.delete(line.task)
    const { to, unsure, warned, anyway } = line.detail
    if (line.type !== 'task_handing' || typeof to !== 'string' || typeof unsure !== 'string') {
      continue
    }
    const about = typeof warned === 'string' || typeof anyway === 'string'
    const same = about && was?.machine === to && was.id === unsure ? was : null
    open.set(line.task, {
      machine: to,
      id: unsure,
      seq: same?.seq ?? line.seq,
      warned: {
        ...same?.warned,
        ...(typeof warned === 'string' ? { [warned]: Date.parse(line.ts) } : {}),
      },
      anyway: same?.anyway === true || typeof anyway === 'string',
    })
  }
  return open
}

/** Whether work is set aside by that move alone: nobody has parked it or picked it up since. */
export function asideByMove(lines: readonly TadeEvent[], task: string, last: MoveUnsure): boolean {
  return !lines.some(
    (line) => line.type === 'state_change' && line.task === task && line.seq > last.seq,
  )
}
