// The presses beside an Inbox row (`rowPressOf`), and what pressing them does:
// Allow a command the row shows whole; answer a question, a form or a proposed
// persona by the row's own presses (`choices`); open the box under a question;
// hand a harness's own yes/no to Tade; open a project's checks; or open the row.

import { actsOf, shownWhole } from '../acts.js'
import { keyOf } from '../controls.js'

import { deliver, press, standing } from './acts.js'
import { handing, handSaid, handTo } from './hand.js'
import { rowPressOf } from './inbox.js'
import { HOME, treePlace } from './place.js'

/** `{ word, does }` for a row, or null where nothing answers it from here. `type` puts the focus in its box. */
export function rowPress(ctx, row, type, now = null) {
  const one = rowPressOf(row, now)
  if (one === null) return null
  const open = () =>
    ctx.go(row.tree === undefined ? { ...HOME, task: row.id } : { ...HOME, ...row.tree }, 'push')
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
    if (standing(row, 'reply', ctx.session()).kind !== 'yes') return { word: 'Review', does: open }
    const typed = { asked: one.asked, picks: one.picks }
    const sent = (picks) => () =>
      void press(ctx, row, 'reply', { asked: one.asked, picks }).then((came) => said(came.said))
    return {
      word: one.word,
      does: sent(typed.picks),
      choices: one.choices?.map((choice) => ({ ...choice, does: sent(choice.typed.picks) })),
    }
  }
  // Said to this machine: a question put with `tade_ask`, or a proposed persona.
  const mayAnswer = actsOf(ctx.session()).steer === true
  if (one.kind === 'question' || one.kind === 'persona') {
    if (!mayAnswer) return { word: 'Look', does: open }
    const verb = one.kind
    const sent = (typed) => () =>
      void answerOn(ctx, verb, row, typed).then((came) => said(came.said))
    return {
      word: one.word,
      does: sent(one.choices.find((choice) => choice.main)?.typed ?? one.choices[0].typed),
      choices: one.choices.map((choice) => ({ ...choice, does: sent(choice.typed) })),
    }
  }
  if (one.kind === 'ask') {
    if (!mayAnswer || ctx.askQuestion === undefined) return { word: 'Look', does: open }
    const says = row.waiting?.says?.words ?? row.what
    return { word: one.word, does: () => ctx.askQuestion(row, one.question, says) }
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
      does: () => said(handTo(handSaid({ project: row.project, want })).said),
    }
  }
  if (one.kind === 'checks') {
    const tree = { project: row.project, of: row.id }
    return { word: one.word, does: () => ctx.go(treePlace(HOME, tree, 'checks'), 'push') }
  }
  return { word: one.word, does: open }
}

/**
 * One press of a question's or a persona's answers, to this machine: the
 * `question` verb names the question and the option by its number (read again
 * at the machine), `persona` the persona; `was` is what the row showed.
 */
export function answerOn(ctx, verb, row, typed) {
  const body =
    verb === 'persona'
      ? { name: row.persona, decision: typed.decision, was: String(row.waiting?.since ?? 0) }
      : { id: typed.id, picked: typed.picked ?? null, words: typed.words ?? '', was: 'open' }
  return deliver(ctx, verb, { machine: 'here', ...body, key: keyOf(), rev: ctx.revOf() })
}
