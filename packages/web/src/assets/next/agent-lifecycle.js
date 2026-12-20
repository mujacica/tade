// The terminal Agents list's one filter. Like window.json's hidingDone it is
// one preference for the view, saved at the press, and defaults to showing all.

import { el, into } from '../dom.js'
import { headActs, press, standing } from './acts.js'
import { button, confirmAct } from './make.js'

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

/** The mark from the window, not a guess from the lane or review. */
export const finishedAgent = (row) => row.task?.mark === 'done'

/** As in the terminal, hiding finished work never hides the agent you have open. */
export const showsAgent = (row, focused, hide = false) =>
  !hide || !finishedAgent(row) || row.id === focused

/** An old agent's work is still readable without opening its live lane. */
export const historyOnly = (row) =>
  row.task?.lane !== 'running' && ['done', 'stopped', 'failed', 'parked'].includes(row.task?.mark)

/** Remove is in the machine menu; queued work cannot be marked finished from its header. */
export const paneActs = (row, session) =>
  headActs(row, session).filter(
    (one) =>
      !(row?.kind === 'task' && one.verb === 'remove') && !(row?.queued && one.verb === 'done'),
  )

/** The terminal's Remove panel, or the consequences for one piece of its queue. */
export function removeQuestion(ctx, row, item, keep, answer) {
  const queued = row.queued != null
  const waiters = queued
    ? (ctx.rows?.() ?? []).filter((one) =>
        one.queued?.waitsOn?.some((wait) => wait.task === row.id),
      )
    : []
  const lines = item.remove?.lines ?? [
    ...(!queued && row.task?.finished !== true ? ['Nothing has said it is finished.'] : []),
    ...(waiters.length ? [`Removing it holds ${waiters.map((one) => one.name).join(', ')}.`] : []),
    row.task?.shared === true
      ? 'Takes it off the list; the checkout and the conversation stay.'
      : 'Deletes the worktree and branch; the conversation stays.',
  ]
  const cancel = button('Keep it', { does: keep })
  const picks = [cancel]
  const offer = (verb, words, kind = 'wide') => {
    picks.push(button(words, { kind, does: () => void answer(verb, {}, picks) }))
  }
  if (item.remove?.resume && standing(row, 'start', ctx.session()).kind === 'yes')
    offer('start', 'Resume')
  if (item.remove?.finish && standing(row, 'done', ctx.session()).kind === 'yes')
    offer('done', 'Mark finished')
  offer('remove', item.remove?.anyway ? 'Remove anyway' : 'Remove', 'wide is-danger')
  return {
    cancel,
    nodes: [
      ...lines.map((words) => el('p', { class: 'wmenu-line', text: words })),
      into(el('div', { class: 'wmenu-item' }), ...picks),
    ],
  }
}

/** Freeze the names and revisions shown. Remove only those, one at a time. */
export function cleanupAgents(ctx, listed, forgot) {
  const chosen = listed.filter((one) => standing(one.row, 'remove', ctx.session()).kind === 'yes')
  if (chosen.length === 0) return
  const count = chosen.length
  const unread = chosen.filter((one) => one.row.docs?.length > 0).length
  const words = `Close ${count} finished agent${count === 1 ? '' : 's'}`
  confirmAct(
    words,
    async () => {
      const refused = []
      for (const { row } of chosen) {
        const fresh = ctx.rows().find((one) => one.key === row.key)
        if (!finishedAgent(fresh ?? {}) || fresh.task.rev !== row.task.rev) {
          refused.push(`${row.name}: it has moved on`)
          continue
        }
        const got = await press(ctx, row, 'remove')
        if (got.ok) forgot(row.key)
        else refused.push(`${row.name}: ${got.said}`)
      }
      ctx.announce(
        refused.length === 0
          ? `Closed ${count}.`
          : `Closed ${count - refused.length} of ${count} — ${refused.join('; ')}`,
      )
    },
    {
      what: [
        `${chosen.map((one) => one.name).join(', ')}.`,
        ...(unread ? [`${unread} produced an unread document, which stays.`] : []),
        'Each stops. Its own worktree and branch are removed; shared checkouts and conversations stay.',
      ].join(' '),
    },
  )
}
