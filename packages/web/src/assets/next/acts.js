// What can be pressed about one row, and the pressing. A verb (`../acts.js`) is
// offered only where the row says so, and the machine asks again at the act.

import { actsOf, afterAnswer, bodyFor, NOT_WHOLE, shownWhole, standingOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { felt } from '../dom.js'
import { unheard } from '../trouble.js'

/** The presses on a row's head, in order. `answer` and `steer` have places of their own. */
const HEAD = ['start', 'done', 'park', 'stop', 'remove']

/** Whether one verb can be pressed on a row from here: yes, or why not. */
export function standing(row, verb, session) {
  if (row?.task === null || row?.task === undefined) return { kind: 'no', why: '' }
  return standingOf(verb, row.task, actsOf(session))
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
    const state = row.queued?.state
    const paused = state?.kind === 'paused'
    said.unshift({ verb: 'queue', word: 'Start now', typed: { change: 'start' } })
    if (!paused || !(state.all || state.parked))
      said.push({
        verb: 'queue',
        word: paused ? 'Resume in queue' : 'Pause in queue',
        typed: { change: paused ? 'resume' : 'pause' },
      })
  }
  return said
}

// The window stops an agent and marks it finished in one keypress, so the page
// does in one press; Remove asks by the window's own rule (`agent-menu.js`).
const SURE = new Set(['remove'])

/**
 * What a press that asks twice says the first time. Removing an agent nothing
 * has said is finished (`task.finished`, the journal's `task_done`) says so, as
 * the window's `×` does: one that stopped before it was done is not done, and
 * "Remove agent…? Press again" read as though it were.
 */
export function sureOf(verb, word, task) {
  if (verb === 'remove' && task?.finished !== true)
    return 'Nothing has said it is finished. Remove it anyway? Press again'
  return `${word}? Press again`
}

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
  // `did: false` for a steer, removal or server deletion is a failure, not a successful no-op.
  const ok =
    came.ok &&
    !((verb === 'steer' || verb === 'remove' || verb === 'delete') && answer.body.did === false)
  // What it came to, as the machine names it: a thread started is its key.
  return ok && typeof answer.body.rev === 'string'
    ? { ok, said, rev: answer.body.rev }
    : { ok, said }
}

/** Send one about a row, with the key of the same press before it where that got no answer. */
export async function act(ctx, row, verb, typed, key) {
  const body = bodyFor(verb, row, '', 0, typed)
  const is = JSON.stringify([verb, body])
  const was = keys.get(is)
  body.key = key ?? (maybes.has(was) ? was : keyOf())
  body.rev = ctx.revOf()
  const came = await deliver(ctx, verb, body)
  if (came.lost === true) keys.set(is, body.key)
  else keys.delete(is)
  return came
}

/** Rows hidden for a removal, and successful ones waiting for a row list without them. */
export const leaving = new Set()
const gone = new Set()
/** Removals still waiting for their answer, per page, said quietly while they go. */
const removing = new WeakMap()

function removalProgress(ctx, more) {
  const count = Math.max(0, (removing.get(ctx) ?? 0) + more)
  removing.set(ctx, count)
  if (count > 0) ctx.announce?.(`Removing ${count}…`)
}

/** Settle a removal: success stays hidden until the machine's list catches up; failure returns. */
export function removalSettled(key, ok) {
  if (!ok) {
    gone.delete(key)
    leaving.delete(key)
  } else if (leaving.has(key)) gone.add(key)
}

/** Let go of a successful removal once an update no longer lists its row. */
export function reconcileRemovals(rows) {
  if (gone.size === 0) return
  const listed = new Set(rows.map((row) => row.key))
  for (const key of gone) {
    if (listed.has(key)) continue
    gone.delete(key)
    leaving.delete(key)
  }
}

/**
 * Press one, and say what came of it (`deliver`). Every button and key that
 * allows a command comes through here, and one not shown whole is never allowed.
 */
export async function press(ctx, row, verb, typed = {}, key = undefined) {
  if (verb === 'answer' && typed.allow === true && !shownWhole(row.task))
    return { ok: false, said: NOT_WHOLE }
  const queued = verb === 'queue' && typed.change === 'start'
  const first = verb === 'start' && row.task?.lane !== 'stopped' && typed.fresh !== 'true'
  if ((queued || first) && typed.size === undefined) {
    const { sizeForStart } = await import('./start-size.js')
    const picked = await sizeForStart(ctx, row, queued)
    if (picked.cancelled) return { ok: false, said: '', cancelled: true }
    if (picked.why) return { ok: false, said: picked.why }
    if (picked.size) typed = { ...typed, size: picked.size }
  }
  if (verb !== 'remove') return act(ctx, row.task, verb, typed, key)
  // The act can take seconds, and its answer can precede the next projection.
  // Keep the row off through both, not only while the request is in flight.
  reconcileRemovals(ctx.rows?.() ?? [])
  leaving.add(row.key)
  removalProgress(ctx, 1)
  try {
    ctx.paint?.()
    const came = await act(ctx, row.task, verb, typed, key)
    removalSettled(row.key, came.ok)
    reconcileRemovals(ctx.rows?.() ?? [])
    ctx.paint?.()
    return came
  } catch (err) {
    removalSettled(row.key, false)
    ctx.paint?.()
    throw err
  } finally {
    removalProgress(ctx, -1)
  }
}
