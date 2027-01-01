// The presses beside an Inbox row (`rowPressOf`), and what pressing them does:
// Allow a command the row shows whole; answer a question
// by the row's own presses (`choices`); open the box under a question;
// hand a harness's own yes/no to Tade; open a project's checks; or open the row.

import { actsOf, shownWhole } from '../acts.js'
import { keyOf } from '../controls.js'

import { deliver, press, standing } from './acts.js'
import { startsOf } from './docs.js'
import { handing, handSaid, handTo } from './hand.js'
import {
  inboxGroupOf,
  isDismissable,
  isLeftovers,
  itemIdOf,
  itemRev,
  LEFTOVERS_KEY,
  questionOf,
  rowPressOf,
} from './inbox.js'
import { HOME, pathOf, treePlace } from './place.js'
import { bodyThere, placePath } from './rail.js'
import { hostsOf } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** `{ word, does }` for a row, or null where nothing answers it from here. `type` puts the focus in its box. */
export function rowPress(ctx, row, type) {
  // Another machine's: answered on its card, or looked at on its own screen,
  // with the machine, project and agent all selected.
  if (row.kind === 'there')
    return {
      word: 'Look',
      does: () =>
        ctx.choose(row.there.place.id, { project: row.project, task: row.there.agent.task }),
    }
  const one = rowPressOf(row)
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
  // Said to this machine: a question put with `tade_ask`.
  const mayAnswer = actsOf(ctx.session()).steer === true
  if (one.kind === 'question') {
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
      does: () => said(handTo(handSaid({ project: row.project, want }), row.project).said),
    }
  }
  if (one.kind === 'leftovers') {
    if (actsOf(ctx.session()).steer !== true) return { word: 'Look', does: open }
    const go = (decision) => () =>
      void leftoversOn(ctx, row, decision).then((came) => said(came.said))
    return {
      word: one.word,
      does: go('start'),
      choices: [
        { word: 'Start each', main: true, does: go('start') },
        { word: 'Leave all', main: false, does: go('leave') },
      ],
    }
  }
  if (one.kind === 'tick') {
    if (actsOf(ctx.session()).steer !== true) return { word: 'Look', does: open }
    return {
      word: one.word,
      does: () => void dismissOn(ctx, row).then((came) => said(came.said)),
    }
  }
  if (one.kind === 'propose') {
    if (actsOf(ctx.session()).steer !== true) return { word: 'Look', does: open }
    const go = (decision) => () => void propose(ctx, row, decision).then((came) => said(came.said))
    return {
      word: one.word,
      does: go('start'),
      choices: [
        { word: 'Start', main: true, does: go('start') },
        { word: 'Leave', main: false, does: go('leave') },
      ],
    }
  }
  if (one.kind === 'checks') {
    const tree = { project: row.project, of: row.id }
    return { word: one.word, does: () => ctx.go(treePlace(HOME, tree, 'checks'), 'push') }
  }
  return { word: one.word, does: open }
}

/**
 * What the card in front offers for one item (`inbox-card.js`), the way the
 * window's card does (`waitingAnswers`): `answers`, numbered, each `{ word,
 * main, go }` where `go()` answers `{ ok, said }`; `words`, a box for an
 * answer in the person's own words, or null; `main`, the one door that answers
 * it where nothing on the card can (Checks, Review, Decide); and `open`, the
 * address of the item itself. Every press is the verb its row's would be, and
 * asked of the same standing, so nothing here can do what the row could not.
 */
export function cardActsOf(ctx, row) {
  if (row.kind === 'there') return thereActs(ctx, row)
  const session = ctx.session()
  const group = row.inbox ?? inboxGroupOf(row)
  const answers = []
  let words = null
  const add = (word, go, main = false) => answers.push({ word, go, main })
  const question = questionOf(row)
  const steers = actsOf(session).steer === true
  // A document question without options still gets Tade's Accept/Reject
  // buttons; docActs answers that question with the same press.
  const documentButtons = row.kind === 'doc' && question !== null && question.options.length === 0
  if (row.kind === 'guest') {
    // Send to agent, Dismiss: the machine's own press (`shares.js`).
    for (const [at, word] of row.waiting.options.entries())
      add(word, () => import('./shares.js').then((m) => m.guestPress(ctx, row, at)), !at)
  } else if (row.kind === 'reminder') {
    if (steers) add('Tick it off', () => dismissOn(ctx, row), true)
  } else if (question !== null && !documentButtons) {
    if (steers) {
      // Starred only where one is recommended: a guess of the page's is nobody's advice.
      const main = question.recommended ?? (question.options.length === 1 ? 0 : -1)
      for (const [at, word] of question.options.entries()) {
        const sets = question.sets?.[at]
        add(
          word,
          () =>
            answerOn(ctx, 'question', row, {
              id: question.id,
              picked: at,
              ...(sets ? { was: sets.was } : {}),
            }),
          at === main,
        )
        // What pressing it changes, drawn under it (`inbox-card.js`).
        if (sets && sets.changes.length > 0) answers.at(-1).sets = sets.changes
      }
      words = {
        word: question.options.length === 0 ? 'Your answer' : 'Or answer in your own words',
        go: (said) => answerOn(ctx, 'question', row, { id: question.id, words: said }),
      }
    }
  } else if (row.kind === 'doc') {
    words = docActs(ctx, row, add, () => answers.length, documentButtons ? question : null)
  } else if (isLeftovers(row)) {
    // Start each or Leave all, as the window's Inbox decides an agent's leftovers (`waitingAnswers`).
    if (steers) {
      add('Start each', () => leftoversOn(ctx, row, 'start'), true)
      add('Leave all', () => leftoversOn(ctx, row, 'leave'))
    }
  } else if (row.waiting?.kind === 'proposal') {
    // Start or Leave, as the window's Inbox decides a proposal (`waitingAnswers`).
    if (steers) {
      add('Start', () => propose(ctx, row, 'start'), true)
      add('Leave', () => propose(ctx, row, 'leave'))
    }
  } else if (row.task?.approval) {
    if (standing(row, 'answer', session).kind === 'yes') {
      if (shownWhole(row.task))
        add('Allow once', () => press(ctx, row, 'answer', { allow: true }), true)
      add('Deny', () => press(ctx, row, 'answer', { allow: false }))
      // The machine's one standing yes, `approvals.auto_allow`, where it offers it: shown, then pressed.
      const always = row.waiting?.always ?? null
      if (always !== null && shownWhole(row.task)) {
        add(`Always allow ${always.tool}`, () =>
          press(ctx, row, 'answer', { allow: true, keep: always.was }),
        )
        answers.at(-1).sets = [always.change]
      }
    }
  }
  // Failed, stuck or blocked, with nothing on it to answer: put away, as the window's Dismiss does.
  if (steers && isDismissable(row)) add('Dismiss', () => dismissOn(ctx, row))
  // An agent that asked, failed or went quiet is told in words, as its own box would.
  const told = row.kind === 'task' && !row.task?.approval
  if (words === null && told && ['asks', 'stuck'].includes(group)) {
    if (standing(row, 'steer', session).kind === 'yes')
      words = {
        word: group === 'asks' ? 'Answer in your own words' : 'Tell it what to do',
        go: (said) => press(ctx, row, 'steer', { said }),
      }
  }
  // Nothing on the card answers it: the press its row has, unless that only opens it.
  const asks = answers.length === 0 && words === null ? rowPressOf(row) : null
  const opens = asks === null || ['open', 'answer', 'decide', 'ask', 'tick'].includes(asks.kind)
  const door = opens ? null : rowPress(ctx, row, () => {})
  // A question Tade put about nobody's task has no place of its own: null, and no door.
  const open =
    row.tree !== undefined
      ? pathOf({ ...HOME, ...row.tree, task: null })
      : row.id === null || row.id === undefined
        ? null
        : pathOf({ ...HOME, task: row.id, item: row.kind === 'doc' ? itemIdOf(row) : null })
  const agent = row.kind === 'task' || (row.kind === 'asked' && row.id !== null)
  const where =
    row.kind === 'doc'
      ? 'Read it'
      : row.kind === 'reminder'
        ? 'Open the to-do'
        : agent
          ? 'Open agent'
          : 'Open'
  // Where opening it is how it is answered, the open door is the main one and says so.
  const openWord = asks !== null && opens ? asks.word : where
  return { answers, words, main: door, open, openWord, opens: asks !== null && opens }
}

/**
 * The card's presses for an item at another place (`thereRows`): each the
 * verb its own card would press, carried there with `place` on the body
 * (`bodyThere`) and offered only where that place said it may be asked —
 * a command it showed whole allowed or denied, and the agent told in words. That place runs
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
  }
  const told = approval === null && can.has('steer')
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
    open: placePath(place.id, { project: row.project, task: agent.task }),
    openWord: nothing ? 'Look' : 'Open agent',
    opens: nothing,
  }
}

/**
 * A document's answers, as the window's card offers them: Accept and Reject
 * where there are no agent options, or the agent's options instead. The box
 * is an answer in the person's own words through the same document/question
 * doors as every other answer.
 */
function docActs(ctx, row, add, count, question = null) {
  const doc = row.doc
  const host = hostsOf(ctx.store(), HOME).find((one) => one.project === row.project) ?? null
  if (host === null || doc.decided !== null) return null
  if (standingOn(host, 'decide', ctx.session()).kind !== 'yes') return null
  const decide =
    (decision, said = '') =>
    async () => {
      const got = await pressOn(ctx, host, 'decide', {
        doc,
        decision,
        said,
        starts: startsOf(ctx.rows(), doc).join(', '),
      })
      // A question without options has no option button of its own. Accept
      // or Reject answers it too, after the document's own decision went
      // through the ordinary decide door.
      if (question !== null && got.ok) {
        const answered = await answerOn(ctx, 'question', row, {
          id: question.id,
          words: decision === 'approve' ? 'Accept' : 'Reject',
        })
        if (!answered.ok) return answered
      }
      return got
    }
  const written = doc.state === 'written'
  const options = row.waiting?.options ?? []
  if (written && options.length === 0) add('Accept', decide('approve'), true)
  if (written) for (const word of options) add(word, decide('answer', word), count() === 0)
  if (options.length === 0 || !written) add('Reject', decide('nothing'))
  if (!written) return null
  return {
    word: 'Answer in your own words',
    go: (said) =>
      question === null
        ? decide('answer', said)()
        : answerOn(ctx, 'question', row, { id: question.id, words: said }),
  }
}

/**
 * The person's complete line when an item is handed over. Its key names the
 * item; the question and any outside material travel separately as Tade's
 * news, never as instructions attributed to the person. It is sent at once,
 * with no second Send and no composer draft read.
 */
export function handDraft(row) {
  const key = row.waiting?.key
  return `Please settle this Inbox item${key ? ` (${key})` : ''} now, and tell me what you settled and what you could not.`
}

/**
 * One press of a question's answers, to this machine: the `question` verb
 * names the question and the option by its number (read again at the
 * machine); `was` is what the row showed.
 */
export function answerOn(ctx, verb, row, typed) {
  // An option that changes settings is answered at what it changes (`setsRev`).
  const body = {
    id: typed.id,
    picked: typed.picked ?? null,
    words: typed.words ?? '',
    was: typed.was ?? 'open',
  }
  return deliver(ctx, verb, { machine: 'here', ...body, key: keyOf(), rev: ctx.revOf() })
}

/**
 * The rows of this machine's that wait on the person and read as new, as the
 * `seen` verb names them: `{ item, was }` each, and none already sent from
 * this page (`sent`, `item@was`). Pure.
 */
export function unseenOf(rows, sent) {
  const out = []
  for (const row of rows) {
    const one = row.waiting ?? null
    if (row.kind === 'there' || one === null || one.seen !== false || one.owner !== 'person')
      continue
    if (typeof one.rev !== 'string') continue
    const was = itemRev(one.rev)
    if (!sent.has(`${one.key}@${was}`)) out.push({ item: one.key, was })
  }
  return out.slice(0, 50)
}

/**
 * Say what is on the Inbox in front of somebody was looked at (`seen`), so it
 * is not new in the window either. Only where this device may answer it; what
 * could not be said is said again at the next look.
 */
export async function sayLooked(ctx, rows, sent) {
  if (actsOf(ctx.session()).steer !== true) return
  const items = unseenOf(rows, sent)
  if (items.length === 0) return
  for (const one of items) sent.add(`${one.item}@${one.was}`)
  const got = await deliver(ctx, 'seen', {
    machine: 'here',
    items,
    was: itemRev(items.map((one) => `${one.item}@${one.was}`).join(' ')),
    key: keyOf(),
    rev: ctx.revOf(),
  })
  if (!got.ok) for (const one of items) sent.delete(`${one.item}@${one.was}`)
}

/**
 * Leave an item for later by one of `LATER_CHOICES`' `when`s, or bring it back
 * now (`back`): the `later` verb, the item named by its key and the rev it was
 * drawn at. Null for what cannot be: another machine's, or one not this
 * machine's fold's, or where this device may not answer.
 */
export function laterOf(ctx, row) {
  const one = row.waiting ?? null
  if (one === null || row.kind === 'there' || actsOf(ctx.session()).steer !== true) return null
  return (when) =>
    deliver(ctx, 'later', {
      machine: 'here',
      item: one.key,
      when,
      was: itemRev(one.rev),
      key: keyOf(),
      rev: ctx.revOf(),
    })
}

/**
 * Put a failed, stuck or blocked item away, or tick off a reminder: the `dismiss` verb, at when its agent began the state it is in
 * (`@tade/web`'s `dismissRev`), so one that moved since is refused at the machine.
 */
export function dismissOn(ctx, row) {
  const one = row.waiting
  return deliver(ctx, 'dismiss', {
    machine: 'here',
    item: one.key,
    was: itemRev(typeof one.since === 'number' ? `since:${one.since}` : one.rev),
    key: keyOf(),
    rev: ctx.revOf(),
  })
}

/**
 * Decide one agent's leftovers from where they wait, as DECISIONS' Start each and Leave all do:
 * the task its key names, at the row's own revision (`itemRev`), so a list that grew or was
 * decided since is refused at the machine.
 */
export function leftoversOn(ctx, row, decision) {
  const one = row.waiting
  return deliver(ctx, 'leftovers', {
    machine: 'here',
    task: one.key.slice(LEFTOVERS_KEY.length),
    decision,
    was: itemRev(one.rev),
    key: keyOf(),
    rev: ctx.revOf(),
  })
}

/**
 * Decide proposed work from where it waits, with the window's own reason
 * (`decisions.ts`): `was` is the row's own revision, which the machine names it at.
 */
export function propose(ctx, row, decision) {
  const task = row.waiting.task ?? row.id
  const because = decision === 'start' ? 'started from the Inbox' : 'left from the Inbox'
  const typed = { project: row.project, task, decision, because, on: '', message: '' }
  return deliver(ctx, 'proposal', {
    ...typed,
    was: row.waiting.rev,
    key: keyOf(),
    rev: ctx.revOf(),
  })
}
