import { Moved, NotThere, NotWhole, type WebActing } from './acting.ts'
import { NOT_WHOLE } from './errors.ts'
import type { Snapshot, TaskRow } from './protocol.ts'

// Allowing a command only where the device was sent the whole of it.
//
// The page offers Allow by this rule (`shownWhole`, `assets/acts.js`), and a
// page is not a gate: so the machine asks it again, of the snapshot it made for
// the device that asks. The page sends nothing for it, and no device may do
// more than before. Denying is never refused for it.

/** Whether a row's approval carries the whole of its command. */
export function sentWhole(row: Pick<TaskRow, 'approval'>): boolean {
  const command = row.approval?.command ?? null
  return command !== null && command.text.trim() !== '' && command.notShown === 0
}

/**
 * `acting`, refusing to allow what was not sent whole. `sent` is this device's
 * own projection as it is now; an approval that is not the one on its row is one
 * it was not sent, and the world has moved.
 */
export function wholeOnly(acting: WebActing, sent: () => Pick<Snapshot, 'tasks'>): WebActing {
  return Object.assign(Object.create(acting) as WebActing, {
    answer: (async (call, from) => {
      if (call.allow) {
        const row = sent().tasks.find((one) => one.id === call.task)
        if (row === undefined) throw new NotThere(`${call.task} is not there`)
        if (row.approval?.id !== call.approval) {
          throw new Moved('that approval is not the one shown', row.rev)
        }
        if (!sentWhole(row)) throw new NotWhole(NOT_WHOLE)
      }
      return acting.answer(call, from)
    }) satisfies WebActing['answer'],
  })
}
