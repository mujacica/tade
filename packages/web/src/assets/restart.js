// Reload Tade from Settings or the reload bar. The first press asks what would
// close; the confirmed press sends that count through the owner-only verb.
import { reloadAllowed } from './acts.js'
import { keyOf as mintKey } from './controls.js'
import { theirsTrouble, troubleSaid, UNKNOWN_TROUBLE } from './trouble.js'

export const RELOAD_PATH = '/api/act/reload'
/** The original module's name, for an older caller. */
export const RESTART_PATH = RELOAD_PATH

const FRESH = {
  stops: 0,
  armed: false,
  busy: false,
  going: false,
  returned: false,
  failed: false,
  said: null,
  cannot: false,
}

/** A stream still open this long after *Reloading…* means the reload did not go. */
export const GONE_BY_MS = 30_000
export const DID_NOT_GO =
  'Tade said it would reload and has not: what went wrong is said at the machine.'

/** The press, its answer, and the stream's reconnection. `later` is a test's clock. */
export function restarter(ctx, paint, later = (fn, ms) => setTimeout(fn, ms)) {
  let asked = FRESH
  let ended = false
  // A lost answer retries the same act and key, never a second reload.
  let key = null
  let keyed = ''

  async function press() {
    if (asked.busy || asked.going) return
    const signature = JSON.stringify([asked.stops, asked.armed])
    if (key === null || keyed !== signature) {
      key = mintKey()
      keyed = signature
    }
    const body = {
      machine: 'here',
      was: String(asked.stops),
      key,
      rev: ctx.revOf?.() ?? 0,
      confirm: asked.armed,
      stops: asked.stops,
    }
    asked = { ...asked, busy: true, said: null, failed: false, returned: false }
    paint()
    const got = await ctx.ask('POST', RELOAD_PATH, body)
    asked = { ...asked, busy: false, ...answered(got) }
    paint()
    if (!asked.going) return
    ended = false
    const was = asked
    later(() => {
      if (asked !== was || ended) return
      asked = { ...FRESH, said: DID_NOT_GO, failed: true }
      key = null
      keyed = ''
      paint()
    }, GONE_BY_MS)
  }

  return {
    standing: () => ({ ...asked, theirs: reloadAllowed(ctx.session()) }),
    press: () => press(),
    going: () => asked.going,
    ended() {
      ended = true
    },
    /** Back after a reload gets one *Tade is back* bar; the next open is fresh. */
    back() {
      const wasGoing = asked.going
      asked = wasGoing ? { ...FRESH, returned: true } : FRESH
      key = null
      keyed = ''
      ended = false
      return wasGoing
    },
  }
}

/** The verb's Outcome, and the original restart answer while an old page is open. */
function answered(got) {
  const body = got.status === 200 ? got.body : null
  if (body?.did === true || body?.restarting === true) {
    return { going: true, said: typeof body.said === 'string' ? body.said : null }
  }
  if (body?.did === false && /^\d+$/.test(body.rev)) {
    return {
      armed: true,
      stops: Number(body.rev),
      said: typeof body.said === 'string' ? body.said : null,
    }
  }
  if (typeof body?.stops === 'number') return { armed: true, stops: body.stops, said: null }
  if (typeof body?.said === 'string' && (body.rev === 'cannot' || body.restarting === false)) {
    return { said: body.said, cannot: true, armed: false }
  }
  // Keep the count, confirmation and key when no answer came.
  return { said: troubleSaid(theirsTrouble(got) ?? UNKNOWN_TROUBLE), failed: true }
}
