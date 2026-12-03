// What can be pressed about one row, and the pressing. The verbs, what each
// needs and the body it is sent in are the overview's (`../acts.js`): a verb is
// offered only where the row says it can be, and the machine asks again at the
// act. Another machine's row is pressed through its outbox (`../there.js`),
// which carries fewer; a command there is answered over a link of its own
// (`answer-there.js`).

import { actsOf, afterAnswer, bodyFor, NOT_WHOLE, shownWhole, standingOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { felt } from '../dom.js'
import { THERE_VERBS, thereCtx } from '../there.js'
import { answersThere, answerThere } from './answer-there.js'

/** The presses on a row's head, in order. `answer` and `steer` have places of their own. */
const HEAD = ['start', 'done', 'park', 'stop', 'remove']

/** Whether one verb can be pressed on a row from here: yes, or why not. */
export function standing(row, verb, session) {
  if (row?.task === null || row?.task === undefined) return { kind: 'no', why: '' }
  const said = standingOf(verb, row.task, actsOf(session))
  if (row.machine === '' || said.kind !== 'yes') return said
  if (!row.up) return { kind: 'no', why: `${row.machine} is not answering` }
  if (THERE_VERBS.includes(verb)) return said
  if (verb === 'answer') return answersThere(row)
  return { kind: 'no', why: `${row.machine} takes that at its own screen, or ask Tade` }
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
  if (standing(row, 'queue', session).kind === 'yes') {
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

/**
 * Press one, and say what came of it: `{ ok, said }`. Every button and key that
 * allows a command comes through here, and one not shown whole is never allowed.
 * `told` hears what is said of an answer to another machine before it is known.
 * The same `key` again is the same press: it is never done twice. `lost` is no
 * answer at all, and `unsure` one that does not know.
 */
export async function press(ctx, row, verb, typed = {}, told = () => {}, key = keyOf()) {
  if (verb === 'answer' && typed.allow === true && !shownWhole(row.task))
    return { ok: false, said: NOT_WHOLE }
  if (verb === 'answer' && row.machine !== '') {
    const can = answersThere(row)
    if (!row.up || can.kind !== 'yes')
      return { ok: false, said: row.up ? `${can.why}.` : `${row.machine} is not answering.` }
    return answerThere(ctx, row, typed.allow === true, told)
  }
  const asks = row.machine === '' ? ctx : thereCtx(ctx, row.machine)
  const body = bodyFor(verb, row.task, key, ctx.revOf(), typed)
  const answer = await asks.ask('POST', `/api/act/${verb}`, body)
  if (answer.status === 200) felt()
  const came = afterAnswer(answer, ctx.sentence(answer))
  const fix = came.trouble?.fix
  // Words the machine did not take were not sent, whatever it was answered with.
  const ok = came.ok && !(verb === 'steer' && answer.body?.did === false)
  const said = { ok, said: fix === undefined ? came.said : `${came.said} ${fix}.` }
  if (answer.status === 0) return { ...said, lost: true }
  return UNSURE.has(answer.body?.error) ? { ...said, unsure: true } : said
}
