// The one press beside an Inbox row (`rowPressOf`), and what pressing it does:
// Allow a command the row shows whole, open the box under a question, hand a
// harness's own yes/no to Tade, open a project's checks, or open the row.

import { shownWhole } from '../acts.js'

import { press, standing } from './acts.js'
import { handing, handSaid, handTo } from './hand.js'
import { rowPressOf } from './inbox.js'
import { HOME, treePlace } from './place.js'

/** `{ word, does }` for a row, or null where nothing answers it from here. `type` puts the focus in its box. */
export function rowPress(ctx, row, type, now = null) {
  const one = rowPressOf(row, now)
  if (one === null) return null
  const open = () =>
    ctx.go(
      row.tree === undefined
        ? { ...HOME, task: row.id, machine: row.machine }
        : { ...HOME, ...row.tree },
      'push',
    )
  const said = (words) => ctx.announce(words)
  if (one.kind === 'allow') {
    if (standing(row, 'answer', ctx.session()).kind !== 'yes' || !shownWhole(row.task))
      return { word: 'Review', does: open }
    return {
      word: one.word,
      does: () => void press(ctx, row, 'answer', { allow: true }).then((came) => said(came.said)),
    }
  }
  if (one.kind === 'reply') {
    // Only this machine's agents are answered in their lane from here (`reply`).
    if (row.machine !== '' || standing(row, 'reply', ctx.session()).kind !== 'yes')
      return { word: 'Review', does: open }
    const typed = { asked: one.asked, picks: one.picks }
    return {
      word: one.word,
      does: () => void press(ctx, row, 'reply', typed).then((came) => said(came.said)),
    }
  }
  if (one.kind === 'answer') {
    return {
      word: one.word,
      does: () => {
        open()
        // Once it is drawn: what is hidden takes no focus.
        requestAnimationFrame(() => requestAnimationFrame(type))
      },
    }
  }
  if (one.kind === 'permission') {
    // Only its lane takes a harness's own yes/no: Tade is asked to deal with it.
    if (!handing()) return { word: 'Look', does: open }
    const want =
      `${row.name} has a yes/no up in its own lane (“${one.what}”): answer it there ` +
      'if you can, or tell me exactly what it asks'
    return {
      word: one.word,
      does: () => said(handTo(handSaid({ machine: row.machine, project: row.project, want })).said),
    }
  }
  if (one.kind === 'checks') {
    const tree = { project: row.project, of: row.id, on: row.machine }
    return { word: one.word, does: () => ctx.go(treePlace(HOME, tree, 'checks'), 'push') }
  }
  return { word: one.word, does: open }
}
