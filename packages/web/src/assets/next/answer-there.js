// A command an agent on another machine waits on, answered from this page. This
// machine carries the answer over the link it holds there (`answer-there.ts`).
//
// **One press, one key.** Where that machine has not said yet what came of it,
// the same press is asked about again with the same key, which never sends it
// again. Until it is known, and once it is done, the presses are off: an answer
// that may have arrived is never followed by another.

import { afterAnswer, bodyFor } from '../acts.js'
import { keyOf } from '../controls.js'
import { felt } from '../dom.js'
import { unheard } from '../trouble.js'

/** How often, and for how long, one that is still being asked is asked about. */
export const AGAIN_MS = 5_000
const AGAIN_MOST = 24

/** What came of each approval answered from this page, until it is known not to be done. */
const held = new Map()

const idOf = (row) => `${row.machine}\u001f${row.task?.approval?.id ?? ''}`

/** What was said of the answer to what this row waits on, or null where it may be answered. */
export function answeredThere(row) {
  return row?.machine && row.task?.approval ? (held.get(idOf(row)) ?? null) : null
}

/** Whether this page may answer what an agent on another machine waits on: yes, or why not. */
export function answersThere(row) {
  if (row.linked?.answers === true) return { kind: 'yes', why: '' }
  const why =
    row.linked?.way === 'from'
      ? `${row.machine} links to this machine, so its commands are answered only there`
      : `${row.machine} takes that at its own screen, or ask Tade`
  return { kind: 'no', why }
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * Answer it, and say what came of it: `{ ok, said }`. `told` hears each thing
 * said before it is known. The caller has asked that it is shown whole.
 */
export async function answerThere(ctx, row, allow, told = () => {}, pause = wait) {
  const id = idOf(row)
  const was = held.get(id)
  if (was !== undefined) return was
  const say = (ok, said) => {
    const now = { ok, said }
    held.set(id, now)
    told(now)
    return now
  }
  say(true, `Asking ${row.machine}…`)
  const answer = bodyFor('answer', row.task, keyOf(), ctx.revOf(), { allow })
  const body = { machine: row.machine, answer }
  for (let tries = 0; ; tries += 1) {
    const got = await ctx.ask('POST', '/api/there/answer', body)
    const came = got.body?.came
    if (got.status === 200 && came === 'done') {
      felt()
      return say(true, got.body.said)
    }
    // Another press, on another device or before this page opened, was already sent.
    if (got.status === 200 && got.body?.already === true) return say(false, got.body.said)
    // Not done: nothing was sent, or that machine said no. It may be answered again.
    if (got.status === 200 && came === 'not') {
      held.delete(id)
      return { ok: false, said: got.body.said }
    }
    // Refused at this machine's door, before anything was sent.
    const atDoor = got.status >= 400 && got.status < 500 && got.body?.error !== 'unsure'
    if (tries === 0 && atDoor && !unheard(got)) {
      held.delete(id)
      const no = afterAnswer(got, ctx.sentence(got))
      const fix = no.trouble?.fix
      return { ok: false, said: fix === undefined ? no.said : `${no.said} ${fix}.` }
    }
    const asking = got.body?.asking === true || (tries > 0 && got.status === 0)
    const said =
      typeof got.body?.said === 'string' && came === 'unknown'
        ? got.body.said
        : `It may have been sent to ${row.machine}, so it is not sent again.`
    if (!asking || tries >= AGAIN_MOST) return say(false, said)
    say(true, said)
    await pause(AGAIN_MS)
  }
}
