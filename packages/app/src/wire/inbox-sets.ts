import {
  changeReach,
  credentialAt,
  type DeclaredReaches,
  type SetChange,
  setChangeSays,
  watchOf,
} from '@tade/core'
import { Moved, NotOffered } from '@tade/web'

// An Inbox option that changes settings (`tade_ask`'s `sets`), pressed: the
// exact changes the card drew, applied as the person's own act — theirs in the
// journal (`by`), pressed in the Inbox on that question (`said`) — through the
// page's one write and the queue's one way of turning a watch.
//
// **Checked again at the press, all before any.** What the orchestrator
// resolved when it asked may not hold by the time somebody presses: a setting
// changed since is refused as stale (the card showed what it was), and one no
// words reach now is refused whatever it was then. Nothing is written until
// every change has passed, so a press is all of what it showed or none of it —
// short of a write that fails on the way, which is said, with what was done.
//
// **Only the person reaches here.** `by` is `you` or a paired device of theirs
// (`byOf`); the orchestrator's own answer goes through `inbox/answer`, which
// writes no setting.

/** What applying a press needs of the window. */
export interface PressedDoors {
  /** What the loaded extensions say about their own settings (`settingReach`), asked now. */
  reaches(): DeclaredReaches
  /** What a setting is now, or undefined where Tade offers no such row. */
  valueOf(path: string): string | undefined
  /** The page's one write (`Settings.write`), as `by`, with `said` written beside it. */
  write(path: string, value: string, by: string, said: string): Promise<string>
  /** Whether a watch is on in a project now. */
  watching(watch: string, project: string): boolean
  /** The queue's one way of turning a watch (`Schedules.turnWatch`). */
  turnWatch(watch: string, project: string, on: boolean, by: string, said: string): Promise<string>
}

/** What a change is now, as the card said it: a setting's value, or a watch `on` or `off`. */
function nowOf(doors: PressedDoors, change: SetChange): string | undefined {
  const watch = watchOf(change.path)
  if (watch) return doors.watching(watch.watch, watch.project) ? 'on' : 'off'
  return doors.valueOf(change.path)
}

/**
 * Apply the changes on the option the person pressed, or refuse every one.
 * Says what was done, a sentence per change.
 */
export async function applyPressed(
  doors: PressedDoors,
  question: { id: string; option: string },
  changes: readonly SetChange[],
  by: string,
): Promise<string> {
  if (by !== 'you' && !by.startsWith('device '))
    throw new NotOffered('Only the person changes a setting by pressing an option.')
  const declared = doors.reaches()
  for (const change of changes) {
    if (watchOf(change.path)) continue
    if (credentialAt(change.path))
      throw new NotOffered(`${change.title} is a key's value: no press of an option writes one.`)
    const { reach, because } = changeReach(change.path, change.was, change.value, declared)
    if (reach === 'never')
      throw new NotOffered(`${change.title} is not changed by an Inbox press: ${because}.`)
  }
  for (const change of changes) {
    const now = nowOf(doors, change)
    if (now === undefined)
      throw new NotOffered(`${change.title} is not a setting here any more: nothing was changed.`)
    if (now !== change.was && now !== change.value)
      throw new Moved(
        `${change.title} has changed since this was asked (it is ${now || 'unset'} now, not ${change.was || 'unset'}): nothing was changed. Ask again.`,
        'stale',
      )
  }
  const said = `pressed “${question.option}” in the Inbox, on question ${question.id}`
  const done: string[] = []
  for (const change of changes) {
    const shown = setChangeSays(change)
    try {
      if (nowOf(doors, change) === change.value) {
        done.push(`${shown} (already so).`)
        continue
      }
      const watch = watchOf(change.path)
      if (watch) {
        await doors.turnWatch(watch.watch, watch.project, change.value === 'on', by, said)
      } else {
        await doors.write(change.path, change.value, by, said)
      }
      done.push(`${shown}.`)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      const before = done.length > 0 ? ` Already done: ${done.join(' ')}` : ' Nothing was changed.'
      throw new Error(`${change.title} could not be changed: ${why}.${before}`)
    }
  }
  return done.join(' ')
}
