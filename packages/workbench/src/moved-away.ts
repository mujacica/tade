import { type MoveUnsure, movesUnsure } from '@tade/core'
import { theirLine } from './documents.ts'
import type { EventStore } from './events.ts'
import { aloneOn, readTaskFile } from './tasks.ts'

// Whether queued work that was sent to another machine, and never answered
// for, may start here.
//
// **One rule, and every door asks it**: picking work up (`park`), a start asked
// for (`changeQueued`) and the start itself (`startQueued`). So the window, a
// device, the command line, `tade_queue_change` and the queue have one answer.
//
// **That machine is asked first, every time it can be**, by the id the work was
// sent under. It has it: the move is finished, and nothing starts here. It never
// came: it is ordinary work again. Nobody can say: whoever asked is told that
// the other machine may have it, and it starts only on a press of theirs made
// after that. The orchestrator's is a line of the person's said after it. The
// queue has no press, so it starts one only where somebody's stands.

/** How long after being told a press counts: the second half of a double press has read nothing. */
export const WARNED_MS = 1_500

/** How long being told lasts: a press a day later is told again first. */
export const WARNED_FOR_MS = 10 * 60_000

/** What the other machine answered: it has it, it never came, or nobody can say. */
export interface MovedAnswer {
  kind: 'there' | 'absent' | 'unknown'
  said: string
}

/** Asks that machine, and settles here what it answers; set by the window, which holds the links. */
export type MovedAsk = (task: string, last: MoveUnsure, by: string) => Promise<MovedAnswer>

/** That work may be on another machine, or is (`there`), so it was not started or picked up here. */
export class MayBeElsewhere extends Error {
  readonly there: boolean
  constructor(said: string, there: boolean) {
    super(said)
    this.name = 'MayBeElsewhere'
    this.there = there
  }
}

/** What the rule needs of the workbench. */
export interface MovedDoors {
  home: string
  log: Pick<EventStore, 'append' | 'read'>
  movedAsk?: MovedAsk | null
}

/** Who wants it here, and the line of the person's the orchestrator passes. */
export interface MovedPress {
  by: string
  said?: string
}

/** Throws where queued work may not start here, because another machine may have it. */
export async function startsHere(
  tade: MovedDoors,
  task: string,
  press: MovedPress | null,
): Promise<void> {
  // Before anything is waited for: a press made while that machine was being
  // asked was made before anybody was told.
  const at = Date.now()
  if ((await openMove(tade, task)) === null) return
  return aloneOn(`${tade.home}#moved:${task}`, async () => {
    const last = await openMove(tade, task)
    if (last === null) return
    const by = press?.by ?? 'queue'
    const answer = await askedOf(tade, task, last, by)
    if (answer.kind === 'absent') return
    if (answer.kind === 'there') throw new MayBeElsewhere(answer.said, true)
    const file = await readTaskFile(tade.home, task)
    if (last.anyway && file?.parked !== true) return
    const says = `${task} was sent to ${last.machine} and no answer came, so ${last.machine} may have it, and started here as well it may run on both: ${answer.said}.`
    const told = last.warned[by]
    const since = told === undefined ? Number.POSITIVE_INFINITY : at - told
    if (press !== null && told !== undefined && since < WARNED_FOR_MS) {
      if (by === 'orchestrator' && press.said?.trim()) {
        await theirLine(tade, press.said, 'start', undefined, told)
        return write(tade, task, last, { anyway: by })
      }
      if (isPerson(by) && since >= WARNED_MS) return write(tade, task, last, { anyway: by })
    }
    if (press !== null && since >= WARNED_FOR_MS) await write(tade, task, last, { warned: by })
    throw new MayBeElsewhere(`${says} ${whatThen(by, last.machine)}`, false)
  })
}

/** The move nobody answered for, of queued work that has not started; null where there is none. */
async function openMove(tade: MovedDoors, task: string): Promise<MoveUnsure | null> {
  const types = ['task_handing', 'task_moved', 'task_removed', 'queue_started'] as const
  const lines = await tade.log.read({ task, types })
  if (lines.some((line) => line.type === 'queue_started')) return null
  const last = movesUnsure(lines).get(task)
  if (last === undefined) return null
  // A running task's hand-over goes on here by its own rule (`hand-over.ts`).
  return (await readTaskFile(tade.home, task))?.start ? last : null
}

async function askedOf(
  tade: MovedDoors,
  task: string,
  last: MoveUnsure,
  by: string,
): Promise<MovedAnswer> {
  if (!tade.movedAsk) {
    return { kind: 'unknown', said: `${last.machine} cannot be asked with no window open` }
  }
  try {
    return await tade.movedAsk(task, last, by)
  } catch (err) {
    return { kind: 'unknown', said: err instanceof Error ? err.message : String(err) }
  }
}

/** Written beside the move it is about, so nothing else that reads moves has to know of it. */
async function write(
  tade: MovedDoors,
  task: string,
  last: MoveUnsure,
  what: { warned: string } | { anyway: string },
): Promise<void> {
  const ended =
    'anyway' in what
      ? `It was started here although ${last.machine} may have it.`
      : `${last.machine} was asked to take it and no answer came, so whether it is there is not known.`
  const detail = { to: last.machine, ended, unsure: last.id, ...what }
  await tade.log.append({ type: 'task_handing', task, detail })
}

/** Who may say it starts here anyway: the keyboard, and a device that is theirs. */
function isPerson(by: string): boolean {
  return by === 'you' || by.startsWith('device ')
}

function whatThen(by: string, machine: string): string {
  if (by === 'orchestrator') {
    return 'Starting it here anyway is theirs to say: tell them this, and once they have said so pass their own words, said after this, as said with tade_queue_change start.'
  }
  if (isPerson(by)) return 'To start it here anyway, do that again.'
  return `Only a person starts it here anyway, or sends it again with Start on ${machine}.`
}
