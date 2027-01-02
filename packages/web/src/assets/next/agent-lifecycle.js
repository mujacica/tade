// The terminal Agents list's one filter. Like window.json's hidingDone it is
// one preference for the view, saved at the press, and defaults to showing all.

import { headActs, leaving, press, removalSettled, standing } from './acts.js'
import { confirmAct } from './make.js'

/** Core's `KEPT_BACK`: how a removal that kept something says where it comes back from. */
const KEPT_BACK = 'bring it back from the to-do list'

const DONE_FILTER = 'tade:agents:hide-finished'

export function hidesFinished(storage) {
  try {
    return (storage ?? globalThis.localStorage)?.getItem(DONE_FILTER) === 'true'
  } catch (err) {
    if (err?.name === 'SecurityError') return false
    throw err
  }
}

export function keepFinishedFilter(hide, storage) {
  try {
    const kept = storage ?? globalThis.localStorage
    if (hide) kept?.setItem(DONE_FILTER, 'true')
    else kept?.removeItem(DONE_FILTER)
  } catch (err) {
    // The preference still holds for this page when browser storage is blocked or full.
    if (err?.name === 'SecurityError' || err?.name === 'QuotaExceededError') return
    throw err
  }
}

/** Agents being removed, behind an Undo or until the next row list (`acts.js`). */
export { leaving }

/** The mark from the window, not a guess from the lane or review. */
export const finishedAgent = (row) => row.task?.mark === 'done'

/** Work that is over: a project's page has it under Finished, and never in its plan as well. */
export const isOver = (row) => finishedAgent(row) || row.group === 'done' || row.group === 'off'

/** As in the terminal, hiding finished work never hides the agent you have open. */
export const showsAgent = (row, focused, hide = false) =>
  !leaving.has(row.key) && (!hide || !finishedAgent(row) || row.id === focused)

/** An old agent's work is still readable without opening its live lane. */
export const historyOnly = (row) =>
  row.task?.lane !== 'running' && ['done', 'stopped', 'failed', 'parked'].includes(row.task?.mark)

/** Remove is in the machine menu; queued work cannot be marked finished from its header. */
export const paneActs = (row, session) =>
  headActs(row, session).filter(
    (one) =>
      !(row?.kind === 'task' && one.verb === 'remove') && !(row?.queued && one.verb === 'done'),
  )

/** Freeze the names and revisions shown, then remove exactly those. */
export function cleanupAgents(ctx, listed, forgot) {
  const chosen = listed.filter((one) => standing(one.row, 'remove', ctx.session()).kind === 'yes')
  if (chosen.length === 0) return
  const count = chosen.length
  const unread = chosen.filter((one) => one.row.docs?.length > 0).length
  const words = `Close ${count} finished agent${count === 1 ? '' : 's'}`
  confirmAct(words, () => removeChosen(ctx, chosen, forgot), {
    what: [
      `${chosen.map((one) => one.name).join(', ')}.`,
      ...(unread ? [`${unread} produced an unread document, which stays.`] : []),
      'Each stops. Its own worktree and branch are removed; shared checkouts and conversations stay.',
      `What main lacks is kept: ${KEPT_BACK}.`,
    ].join(' '),
  })
}

/**
 * Every chosen row goes before any answer waits. Every act is sent now too:
 * the window's one removal pool runs four at a time, and has hidden every row
 * by the time a reload asks for a fresh list. Each answer still waits for its
 * own removal, so one refused comes back with its reason; the window checks
 * the revision again when that removal's turn comes.
 */
export async function removeChosen(ctx, chosen, forgot) {
  for (const { row } of chosen) leaving.add(row.key)
  ctx.paint?.()
  const results = await Promise.all(
    chosen.map(async ({ row }) => {
      try {
        const fresh = ctx.rows().find((one) => one.key === row.key)
        if (!finishedAgent(fresh ?? {}) || fresh.task.rev !== row.task.rev) {
          removalSettled(row.key, false)
          return { refused: `${row.name}: it has moved on`, kept: false }
        }
        const got = await press(ctx, row, 'remove')
        if (!got.ok) return { refused: `${row.name}: ${got.said}`, kept: false }
        forgot(row.key)
        return { refused: null, kept: got.said?.includes(KEPT_BACK) === true }
      } catch (err) {
        removalSettled(row.key, false)
        return {
          refused: `${row.name}: ${err instanceof Error ? err.message : String(err)}`,
          kept: false,
        }
      } finally {
        ctx.paint?.()
      }
    }),
  )
  const refused = results.flatMap((one) => (one.refused === null ? [] : [one.refused]))
  const kept = results.filter((one) => one.kept).length
  const count = chosen.length
  const said =
    refused.length === 0
      ? `Closed ${count}.`
      : `Closed ${count - refused.length} of ${count} — ${refused.join('; ')}`
  ctx.announce(kept === 0 ? said : `${said} ${kept} had work main lacks, kept: ${KEPT_BACK}`)
}
