// The microphone press beside a box: tap, talk, tap again. The browser's own speech
// recognition makes the words, and they go after what is in the box, to be read before
// anything is sent — nothing is sent by it. The box is never focused, so a phone's
// keyboard stays down while somebody talks.
//
// Where the browser has no speech recognition there is no press: a control nothing
// could carry out is never drawn.

import { classOn } from '../dom.js'
import { button } from './make.js'

/** Said under the box while it listens. */
export const LISTENING = 'Listening. Tap the microphone again when you are done.'

/** What the browser's error means, in words somebody can act on; '' where nothing went wrong. */
export function heardSaid(error) {
  switch (error) {
    case 'aborted':
      return ''
    case 'no-speech':
      return 'Nothing was heard. Tap the microphone and talk.'
    case 'not-allowed':
    case 'service-not-allowed':
      return 'The microphone is not allowed here. Allow it for this page in the browser’s settings.'
    case 'audio-capture':
      return 'This device has no microphone the page can use.'
    case 'network':
      return 'The browser’s speech service could not be reached.'
    default:
      return `Dictation stopped: ${error}.`
  }
}

/** What was in the box, then what was heard after it. */
export function joined(before, heard) {
  const words = heard.trim()
  if (words === '') return before
  return before === '' ? words : `${before} ${words}`
}

/** Every result so far, final and not, as one run of words. */
function heardIn(results) {
  let words = ''
  for (const one of results) words += one[0]?.transcript ?? ''
  return words
}

/**
 * `on`: `input`, the box; `put(words)`, as the box puts words in itself; `say(words, bad)`,
 * under it. `world` is the page's globals, a test's stand-in for them. `node` is null where
 * the browser cannot listen. **It stops by itself once the box is not what it put there** —
 * typed in, sent, or another agent's — so nothing heard after writes over somebody's words.
 */
export function micOf(on, world = globalThis) {
  const Recognition = world.SpeechRecognition ?? world.webkitSpeechRecognition
  if (typeof Recognition !== 'function') return { node: null, stop() {} }
  const node = button('', { kind: 'bare talk-mic', icon: 'mic', label: 'Dictate' })
  node.setAttribute('aria-pressed', 'false')
  let heard = null
  let put = ''

  const to = (one) => {
    heard = one
    classOn(node, 'is-on', one !== null)
    node.setAttribute('aria-pressed', one === null ? 'false' : 'true')
    node.setAttribute('aria-label', one === null ? 'Dictate' : 'Stop dictating')
  }

  function start() {
    // The form is found at the press: when this is made the box is in none yet.
    on.input.closest('form')?.addEventListener('submit', stop)
    const one = new Recognition()
    one.continuous = true
    one.interimResults = true
    one.lang = world.navigator?.language ?? 'en-US'
    const before = on.input.value.trimEnd()
    put = on.input.value
    let bad = ''
    one.onresult = (event) => {
      if (heard !== one) return
      if (on.input.value !== put) return stop()
      put = joined(before, heardIn(event.results))
      on.put(put)
    }
    one.onerror = (event) => {
      bad = heardSaid(event.error)
    }
    one.onend = () => {
      if (heard !== one) return
      to(null)
      on.say(bad, bad !== '')
    }
    try {
      one.start()
    } catch (err) {
      on.say(`Dictation could not start: ${err.message}`, true)
      return
    }
    to(one)
    on.say(LISTENING)
  }

  /** Stops listening and keeps nothing more of it: the box was sent, typed in or changed. */
  function stop() {
    if (heard === null) return
    const one = heard
    to(null)
    on.say('')
    one.abort()
  }

  node.addEventListener('click', () => {
    if (heard === null) start()
    else heard.stop()
  })
  on.input.addEventListener('input', stop)

  return { node, stop }
}
