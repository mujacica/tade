// The presses beside an Inbox row (`rowPressOf`), and what pressing them does:
// Allow a command the row shows whole; answer a question, a form or a proposed
// persona by the row's own presses (`choices`); open the box under a question;
// hand a harness's own yes/no to Tade; open a project's checks; or open the row.

import { actsOf, shownWhole } from '../acts.js'
import { keyOf } from '../controls.js'

import { deliver, press, standing } from './acts.js'
import { startsOf } from './docs.js'
import { handing, handSaid, handTo } from './hand.js'
import {
  agentOf,
  askedOf,
  deadlineOf,
  inboxGroupOf,
  kindOf,
  questionOf,
  rowPressOf,
} from './inbox.js'
import { HOME, pathOf, treePlace } from './place.js'
import { bodyThere, placePath } from './rail.js'
import { hostsOf } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** `{ word, does }` for a row, or null where nothing answers it from here. `type` puts the focus in its box. */
export function rowPress(ctx, row, type, now = null) {
  // Another machine's: answered on its card, or looked at on its own screen.
  if (row.kind === 'there') return { word: 'Look', does: () => ctx.choose(row.there.place.id) }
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

/** What closes a document with nothing to do, as the window's card says it. */
export const NOTHING_FOLLOWS = 'Nothing follows'

/**
 * What the card in front offers for one item (`inbox-card.js`), the way the
 * window's card does (`waitingAnswers`): `answers`, numbered, each `{ word,
 * main, go }` where `go()` answers `{ ok, said }`; `words`, a box for an
 * answer in the person's own words, or null; `main`, the one door that answers
 * it where nothing on the card can (Checks, Review, Decide); and `open`, the
 * address of the item itself. Every press is the verb its row's would be, and
 * asked of the same standing, so nothing here can do what the row could not.
 */
export function cardActsOf(ctx, row, now) {
  if (row.kind === 'there') return thereActs(ctx, row)
  const session = ctx.session()
  const group = row.inbox ?? inboxGroupOf(row)
  const answers = []
  let words = null
  const add = (word, go, main = false) => answers.push({ word, go, main })
  const lapsed = now !== null && deadlineOf(row, now)?.lapsed === true
  const question = questionOf(row)
  const steers = actsOf(session).steer === true
  if (lapsed) {
    // Its harness gave up waiting: there is nothing left to answer, only to look at.
  } else if (row.kind === 'persona') {
    if (steers) {
      add('Use it', () => answerOn(ctx, 'persona', row, { decision: 'use' }), true)
      add('Leave', () => answerOn(ctx, 'persona', row, { decision: 'leave' }))
    }
  } else if (question !== null) {
    if (steers) {
      const main = question.recommended ?? 0
      for (const [at, word] of question.options.entries())
        add(
          word,
          () => answerOn(ctx, 'question', row, { id: question.id, picked: at }),
          at === main,
        )
      words = {
        word: question.options.length === 0 ? 'Your answer' : 'Or answer in your own words',
        go: (said) => answerOn(ctx, 'question', row, { id: question.id, words: said }),
      }
    }
  } else if (row.kind === 'doc') {
    words = docActs(ctx, row, add, () => answers.length)
  } else if (row.task?.approval) {
    if (standing(row, 'answer', session).kind === 'yes') {
      if (shownWhole(row.task))
        add('Allow once', () => press(ctx, row, 'answer', { allow: true }), true)
      add('Deny', () => press(ctx, row, 'answer', { allow: false }))
    }
  } else if (laneOptions(row) !== null) {
    if (standing(row, 'reply', session).kind === 'yes') {
      const up = row.task.inLane
      for (const [at, word] of laneOptions(row).entries())
        add(word, () => press(ctx, row, 'reply', { asked: up.id, picks: [[at]] }), at === 0)
    }
  }
  // An agent that asked, failed or went quiet is told in words, as its own box would.
  const told = row.kind === 'task' && !row.task?.approval && (row.task?.inLane ?? null) === null
  if (words === null && told && ['asks', 'stuck'].includes(group)) {
    if (standing(row, 'steer', session).kind === 'yes')
      words = {
        word: group === 'asks' ? 'Answer in your own words' : 'Tell it what to do',
        go: (said) => press(ctx, row, 'steer', { said }),
      }
  }
  // Nothing on the card answers it: the press its row has, unless that only opens it.
  const asks = answers.length === 0 && words === null ? rowPressOf(row, now) : null
  const opens = asks === null || ['open', 'answer', 'decide', 'ask'].includes(asks.kind)
  const door = opens ? null : rowPress(ctx, row, () => {}, now)
  // A question Tade put about nobody's task has no place of its own: null, and no door.
  const open =
    row.tree !== undefined
      ? pathOf({ ...HOME, ...row.tree, task: null })
      : row.id === null || row.id === undefined
        ? null
        : pathOf({ ...HOME, task: row.id })
  const agent = row.kind === 'task' || (row.kind === 'asked' && row.id !== null)
  const where = row.kind === 'doc' ? 'Read it' : agent ? 'Open agent' : 'Open'
  // Where opening it is how it is answered, the open door is the main one and says so.
  const openWord = asks !== null && opens ? asks.word : where
  return { answers, words, main: door, open, openWord, opens: asks !== null && opens }
}

/**
 * The card's presses for an item at another place (`thereRows`): each the
 * verb its own card would press, carried there with `place` on the body
 * (`bodyThere`) and offered only where that place said it may be asked —
 * a command it showed whole allowed or denied, a yes/no or a one-question
 * form up in its lane picked, and the agent told in words. That place runs
 * its own verb table, `was` check and receipts (`acted.ts`).
 */
export function thereActs(ctx, row) {
  const { place, agent } = row.there
  // What this device may ask at all comes first, as on this machine's card.
  const can = new Set(actsOf(ctx.session()).agents === true ? agent.can : [])
  const answers = []
  const go = (verb, typed) => () => {
    const body = bodyThere(verb, place, agent, keyOf())
    if (body === null)
      return Promise.resolve({
        ok: false,
        said: `${place.name} has not said enough about ${row.name} to act on it yet.`,
      })
    return deliver(ctx, verb, { ...body, ...typed })
  }
  const approval = agent.approval ?? null
  const asked = agent.asked ?? null
  if (approval !== null) {
    if (can.has('answer')) {
      // A command not shown whole is never allowed from here: that place cut it.
      if (approval.command !== null && approval.notShown === 0)
        answers.push({
          word: 'Allow once',
          go: go('answer', { approval: approval.id, allow: true }),
          main: true,
        })
      answers.push({
        word: 'Deny',
        go: go('answer', { approval: approval.id, allow: false }),
        main: false,
      })
    }
  } else if (asked !== null && asked.pressable && can.has('reply')) {
    const only = asked.questions.length === 1 ? asked.questions[0] : null
    if (only !== null && !only.many)
      for (const [at, one] of only.options.entries())
        answers.push({
          word: one.label,
          go: go('reply', { asked: asked.id, picks: [[at]] }),
          main: at === 0,
        })
  }
  const told = approval === null && asked === null && can.has('steer')
  const words = told
    ? {
        word: agent.mark === 'needs-you' ? 'Answer in your own words' : 'Tell it what to do',
        go: (said) => go('steer', { said })(),
      }
    : null
  const nothing = answers.length === 0 && words === null
  return {
    answers,
    words,
    main: null,
    open: placePath(place.id),
    openWord: nothing ? 'Look' : `Open ${place.name}`,
    opens: nothing,
  }
}

/** A yes/no or a one-question form up in its lane, pressable here: its options' words, or null. */
function laneOptions(row) {
  const up = row.task?.inLane ?? null
  if (up === null || up.pressable !== true || up.questions.length !== 1) return null
  if (up.questions[0].many) return null
  const words = up.questions[0].options.map((one) => one.label)
  return words.length > 0 ? words : null
}

/**
 * A document's answers, as the window's card offers them: go ahead where work
 * waits for it, each option its agent offered, and nothing follows; the box
 * is an answer in the person's own words (`document_answered`).
 */
function docActs(ctx, row, add, count) {
  const doc = row.doc
  const host = hostsOf(ctx.store(), HOME).find((one) => one.project === row.project) ?? null
  if (host === null || doc.decided !== null) return null
  if (standingOn(host, 'decide', ctx.session()).kind !== 'yes') return null
  const decide =
    (decision, said = '') =>
    () =>
      pressOn(ctx, host, 'decide', {
        doc,
        decision,
        said,
        starts: startsOf(ctx.rows(), doc).join(', '),
      })
  const written = doc.state === 'written'
  if (written && startsOf(ctx.rows(), doc).length > 0) add('Go ahead', decide('approve'), true)
  if (written)
    for (const word of row.waiting?.options ?? []) add(word, decide('answer', word), count() === 0)
  add(NOTHING_FOLLOWS, decide('nothing'))
  if (!written) return null
  return { word: 'Answer in your own words', go: (said) => decide('answer', said)() }
}

/**
 * What is put on the line to Tade when an item is handed over: where it came
 * from and what it asks, for the person to finish in their own words. Nothing
 * is sent until they send it (`draftToTade`).
 */
export function handDraft(row) {
  const asked = askedOf(row).replace(/\s+/g, ' ').trim()
  const from = `${row.project || 'Tade'} › ${agentOf(row)}`
  return `About ${from} (${kindOf(row).said})${asked === '' ? '' : `: “${asked}”`}. `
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
