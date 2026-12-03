// The passkey used for one press: turning a tool on or off, or publishing.
//
// The machine's challenge is for exactly what the press will send, so it is
// asked for by the first press ("Press again…") and the second goes straight to
// the authenticator with nothing awaited before it, which is the only way
// Safari gives one (`passkey.js`). Each is used once, whatever came of it.

import { answerOf, FRESH_MS, GIVE_UP_MS, refusedBy, requestIn } from '../passkey.js'

/** Where no passkey can be used from this page, so the press is the machine's. */
export const NO_PASSKEY = 'It needs your passkey, which does not work here. Do it at the machine.'

/** Whether this device has a passkey that works at this address. */
export const worksHere = (you) => you?.passkey?.asks === true && you.passkey.made === true

/**
 * Whether a press uses the passkey: `yes`, `no`, or `off` where it must and
 * cannot. A drawing hint: the machine decides it again at the press.
 */
export function proofNeed(press, you) {
  const asked =
    press.proof === 'always' || (press.proof === 'public' && you?.passkey?.asks === true)
  if (!asked) return 'no'
  return worksHere(you) ? 'yes' : 'off'
}

export function prover({ ask, credentials = () => navigator.credentials, now = () => Date.now() }) {
  let held = null
  let asking = 0
  return {
    /** Get ready for this press: `{ body }` is what it will send. Null, or why it could not. */
    async ready(is, verb, body) {
      const mine = ++asking
      held = null
      const got = await ask('POST', '/api/passkey/challenge', { act: { verb, body } })
      if (mine !== asking) return null
      if (got.status !== 200 || got.body?.ceremony !== 'get') return got
      held = { is, body, options: got.body.options, at: now() }
      return null
    },
    /** The body to send with the passkey's answer in it, or why there is none. */
    async use(is) {
      const using = held
      if (using === null || using.is !== is || now() - using.at > FRESH_MS) {
        return { said: 'Getting ready. Press again in a moment.', again: true }
      }
      held = null
      const stop = new AbortController()
      const timer = setTimeout(() => stop.abort(), GIVE_UP_MS)
      try {
        // Nothing awaited before this line.
        const made = await credentials().get({
          publicKey: requestIn(using.options),
          signal: stop.signal,
        })
        if (made === null || made === undefined) return { said: 'No passkey was used.' }
        return { body: { ...using.body, proof: answerOf(made, 'get') } }
      } catch (error) {
        return { said: refusedBy(error) }
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
