// What can be pressed about one row, and the pressing. A verb (`../acts.js`) is
// offered only where the row says so, and the machine asks again at the act.
// Another machine's row is pressed through its outbox (`../there.js`); a command
// there is answered over a link of its own (`answer-there.js`).

import { actsOf, afterAnswer, bodyFor, NOT_WHOLE, shownWhole, standingOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { felt } from '../dom.js'
import { carriedThere, thereCtx } from '../there.js'
import { unheard } from '../trouble.js'
import { answersThere, answerThere } from './answer-there.js'
import { handing, handSaid, handTo, TADE_OFF, wantSaid } from './hand.js'

/** The presses on a row's head, in order. `answer` and `steer` have places of their own. */
const HEAD = ['start', 'done', 'park', 'stop', 'remove']

/**
 * Whether one verb can be pressed on a row from here: yes, or why not. `typed`
 * is what the press would send, for another machine that takes some changes to
 * queued work and not others. A press another machine takes only at its own
 * screen is a yes `via: 'tade'`: it goes to Tade in words (`hand.js`), which
 * carries it there, rather than a sentence saying it cannot.
 */
export function standing(row, verb, session, typed = {}) {
  if (row?.task === null || row?.task === undefined) return { kind: 'no', why: '' }
  const said = standingOf(verb, row.task, actsOf(session))
  if (row.machine === '' || said.kind !== 'yes') return said
  if (!row.up) return { kind: 'no', why: `${row.machine} is not answering` }
  if (carriedThere(verb, typed)) return said
  if (verb === 'answer' && answersThere(row).kind === 'yes') return said
  return viaTade(said, row.machine)
}

/** A press that goes to Tade, or why it cannot where talking to it is off. */
export function viaTade(said, machine) {
  if (!handing()) return { kind: 'no', why: TADE_OFF.replace(/\.$/, '') }
  return { ...said, via: 'tade', why: `${machine} takes it at its own screen, so it goes to Tade` }
}

/**
 * Hand one press to Tade: `{ ok, said, handed }`, `handed` the key its message
 * is known by in the conversation.
 */
export function handPress(row, verb, typed = {}) {
  const want = wantSaid(verb, typed, { task: row.id, project: row.project })
  const got = handTo(handSaid({ machine: row.machine, project: row.project, want }))
  return { ok: got.ok, said: got.said, handed: got.key }
}

/** The presses a row's head offers, each with its words. */
export function headActs(row, session) {
  const said = HEAD.filter((verb) => standing(row, verb, session).kind === 'yes').map((verb) => ({
    verb,
    word: wordOf(verb, row.task),
    sure: SURE.has(verb),
    typed: {},
  }))
  // Queued work is let go through the queue's own door, which keeps the queue's rules.
  if (standing(row, 'queue', session, { change: 'start' }).kind === 'yes') {
    const paused = row.queued?.state?.kind === 'paused' && row.queued.state.all !== true
    if (!paused)
      said.unshift({ verb: 'queue', word: 'Start when there is room', typed: { change: 'start' } })
    said.push({
      verb: 'queue',
      word: paused ? 'Resume in queue' : 'Pause in queue',
      typed: { change: paused ? 'resume' : 'pause' },
    })
  }
  return said
}

const SURE = new Set(['done', 'stop', 'remove'])

function wordOf(verb, task) {
  switch (verb) {
    case 'start':
      return 'Start'
    case 'done':
      return 'Done'
    case 'park':
      return task.parked === true ? 'Pick up again' : 'Set aside'
    case 'stop':
      return 'Stop'
    default:
      return 'Close'
  }
}

/** Answers that mean the machine cannot say whether it did it. */
const UNSURE = new Set(['unsure', 'broke'])

/** The keys of acts that got no answer, until the machine says what came of them. */
export const maybes = new Set()
/** And the key of each such press, so the same one again by hand is never done twice. */
const keys = new Map()

export const maybeSaid = (did = 'done') =>
  `No answer came from Tade, so this may have been ${did} already. Look before you press again.`

/**
 * Send one act, and say what came of it: `{ ok, said }`. `lost` is no answer of
 * Tade's own, or a no to one that had none before: the same key again is never
 * done twice. `unsure` is an answer that does not know, where that key never is.
 */
export async function deliver(ctx, verb, body) {
  const answer = await ctx.ask('POST', `/api/act/${verb}`, body)
  const yes = answer.status === 200
  if (unheard(answer) || (yes && typeof answer.body.said !== 'string')) {
    maybes.add(body.key)
    return { ok: false, said: maybeSaid(verb === 'steer' ? 'sent' : 'done'), lost: true }
  }
  const unsure = UNSURE.has(answer.body.error)
  if (yes || unsure) maybes.delete(body.key)
  if (yes) felt()
  const came = afterAnswer(answer, ctx.sentence(answer))
  const fix = came.trouble?.fix
  const said = fix === undefined ? came.said : `${came.said} ${fix}.`
  if (unsure) return { ok: false, said, unsure }
  if (maybes.has(body.key))
    return { ok: false, said: `${said} It may have been done before.`, lost: true }
  // Words the machine did not take were not sent, whatever it was answered with.
  return { ok: came.ok && !(verb === 'steer' && answer.body.did === false), said }
}

/** Send one about a row, with the key of the same press before it where that got no answer. */
export async function act(ctx, row, verb, typed, key) {
  const body = bodyFor(verb, row, '', 0, typed)
  const is = JSON.stringify([ctx.machine, verb, body])
  const was = keys.get(is)
  body.key = key ?? (maybes.has(was) ? was : keyOf())
  body.rev = ctx.revOf()
  const came = await deliver(ctx, verb, body)
  if (came.lost === true) keys.set(is, body.key)
  else keys.delete(is)
  return came
}

/**
 * Press one, and say what came of it (`deliver`). Every button and key that
 * allows a command comes through here, and one not shown whole is never allowed.
 * `told` hears what is said of an answer to another machine before it is known.
 */
export async function press(ctx, row, verb, typed = {}, told = () => {}, key = undefined) {
  if (verb === 'answer' && typed.allow === true && !shownWhole(row.task))
    return { ok: false, said: NOT_WHOLE }
  if (row.machine !== '' && !row.up) return { ok: false, said: `${row.machine} is not answering.` }
  if (verb === 'answer' && row.machine !== '' && answersThere(row).kind === 'yes')
    return answerThere(ctx, row, typed.allow === true, told)
  // What that machine takes only at its own screen is asked of Tade, which carries it there.
  if (row.machine !== '' && !carriedThere(verb, typed)) {
    const command = row.task?.approval?.command?.text ?? ''
    return handPress(row, verb, verb === 'answer' ? { ...typed, command } : typed)
  }
  return act(row.machine === '' ? ctx : thereCtx(ctx, row.machine), row.task, verb, typed, key)
}
