// Pairing a device, at `/pair`: four steps, and the page always says which one
// you are on. Open Tade at the machine, scan the code it draws (or open its link
// on a computer), name this device, approve it at the machine.
//
// **The code is in the address after `#` and leaves it as it is read**
// (`ticketIn`). It is used once: a refusal or a deadline means a new code, never
// another try. The person at the machine decides, and what letting a device in
// means is said beside the button.

import { el, into, textIn } from '../dom.js'
import { startInstall } from '../install.js'
import { outsideOf } from '../live.js'
import { TROUBLES, troubleOf } from '../trouble.js'
import { forgetUnsent } from '../unsent.js'
import { asker } from './ask.js'
import { button } from './make.js'
import { themeKept, themeOn } from './theme.js'

const OPEN = { title: 'Open Tade on the machine', sub: 'Settings › Away view' }
const NAME = { title: 'Name this device', sub: 'so you can tell it apart and remove it' }
const APPROVE = { title: 'Approve it there', sub: "one key in Tade's window" }

/** The four steps on each kind of device: only how the code gets here differs. */
export const FLOWS = {
  handheld: [OPEN, { title: 'Scan its code', sub: 'with the camera' }, NAME, APPROVE],
  computer: [
    OPEN,
    { title: 'Open its link here', sub: 'the address under the code' },
    NAME,
    APPROVE,
  ],
}

/** How many steps a flow has: the same for both, so where you are is one number. */
export const STEP_COUNT = 4

/** What switching says, on each: the other kind of device. */
const OTHER = {
  handheld: { form: 'computer', word: 'On a computer?' },
  computer: { form: 'handheld', word: 'On a phone?' },
}

/** What letting a device in means, said where somebody presses. */
export const MEANS =
  'Tade asks at the machine first. Then this device is yours: it reads every project, task, note, check and figure, what you typed into Tade included, and may do what you can at the machine.'

/** How long a paired page says so before it opens the Desk. */
export const IN_AFTER_MS = 1200

/** The code out of an address's fragment, or null for anything else. */
export function ticketOf(hash) {
  const found = /^#t=([A-Za-z0-9_-]{27})$/.exec(hash)
  return found === null ? null : found[1]
}

/** The same, taken out of the address bar as it is read, whatever it was. */
function ticketIn() {
  const hash = location.hash
  if (hash !== '') history.replaceState(null, '', `${location.pathname}${location.search}`)
  return ticketOf(hash)
}

/**
 * Whether this is a device held up to a screen or a computer, out of the
 * browser's own description and whether its pointer is a finger.
 */
export function formOf(agent, coarse) {
  if (/iPhone|iPod|iPad|Android|Mobile/.test(String(agent ?? ''))) return 'handheld'
  // An iPad asking for the desktop site says it is a Mac; its finger does not.
  return coarse === true ? 'handheld' : 'computer'
}

/**
 * The step a person is on: the first one not done. `ticket` is whether a code
 * arrived in the address, and `phase` what pressing Pair has come to: `idle`,
 * `asking` while the machine decides, `done`, or `refused`.
 */
export function stepOf(ticket, phase) {
  if (phase === 'done') return STEP_COUNT
  if (phase === 'asking') return 3
  // Refused, a code was in hand, so Tade is open: the way on is a new one.
  if (phase === 'refused') return 1
  return ticket ? 2 : 0
}

/** A name offered for this device: what it is, and nothing more particular. */
export function deviceWord(agent) {
  const said = String(agent ?? '')
  if (/iPhone/.test(said)) return 'iPhone'
  if (/iPad/.test(said)) return 'iPad'
  if (/Android/.test(said)) return /Mobile/.test(said) ? 'Android phone' : 'Android tablet'
  if (/Macintosh|Mac OS X/.test(said)) return 'Mac'
  if (/Windows/.test(said)) return 'Windows PC'
  if (/CrOS/.test(said)) return 'Chromebook'
  if (/Linux/.test(said)) return 'Linux'
  return ''
}

/**
 * The page. `ask` is how the machine is asked, `ticket` the code that came with
 * the address or null, `agent` and `coarse` what `formOf` reads, and `enter` and
 * `again` where it goes next: into the Desk, and back to the start.
 */
export function pairPage({ ask, ticket, agent, coarse, enter, again }) {
  let form = formOf(agent, coarse)
  let phase = 'idle'

  const steps = el('ol', { class: 'steps' })
  const drawn = FLOWS[form].map((_, at) => {
    const item = el('li', { class: 'step' })
    const dot = el('span', { class: 'step-dot', attrs: { 'aria-hidden': 'true' } })
    const title = el('span', { class: 'step-title' })
    const sub = el('span', { class: 'step-sub' })
    const state = el('span', { class: 'sr-only' })
    const words = el('span', { class: 'step-words' })
    into(words, title, sub, state)
    into(item, dot, words)
    steps.append(item)
    return { item, dot, title, sub, state, at }
  })

  const trouble = el('div', { class: 'pair-trouble', attrs: { role: 'alert' } })
  trouble.hidden = true
  const troubled = (what) => {
    trouble.hidden = what === null
    if (what === null) return
    const how = el('ol')
    for (const one of what.steps) into(how, el('li', { text: one.replaceAll('`', '') }))
    trouble.replaceChildren(
      el('h2', { text: what.title }),
      el('p', { text: what.why }),
      how,
      button('Start over', { does: again }),
    )
  }

  const field = el('input', {
    attrs: {
      id: 'label',
      type: 'text',
      maxlength: '40',
      autocomplete: 'off',
      placeholder: 'My phone',
      enterkeyhint: 'go',
    },
  })
  field.value = deviceWord(agent)
  const label = el('label')
  into(label, el('span', { text: 'This device' }), field)
  const press = button('Pair', { kind: 'main pair-press', does: () => void pair() })
  const controls = el('div', { class: 'pair-form' })
  into(controls, label, press, el('p', { class: 'quiet', text: MEANS }))

  const said = el('p', { class: 'pair-said', attrs: { role: 'status' } })
  const other = button('', {
    kind: 'bare pair-other',
    does: () => {
      form = OTHER[form].form
      draw()
    },
  })

  function draw() {
    const now = stepOf(ticket !== null, phase)
    for (const one of drawn) {
      const step = FLOWS[form][one.at]
      const state = one.at < now ? 'done' : one.at === now ? 'now' : 'next'
      one.item.setAttribute('data-state', state)
      if (state === 'now') one.item.setAttribute('aria-current', 'step')
      else one.item.removeAttribute('aria-current')
      textIn(one.dot, state === 'done' ? '✓' : String(one.at + 1))
      textIn(one.title, step.title)
      textIn(one.sub, step.sub)
      textIn(one.state, state === 'done' ? ', done' : state === 'now' ? ', this step' : '')
    }
    controls.hidden = ticket === null || phase !== 'idle'
    // Once a code is here, how it came is past: nothing left to switch.
    other.hidden = ticket !== null
    textIn(other.firstChild, OTHER[form].word)
    textIn(said, phase === 'asking' ? 'Waiting for the machine…' : phase === 'done' ? 'Paired' : '')
  }

  async function pair() {
    if (ticket === null || phase !== 'idle') return
    phase = 'asking'
    troubled(null)
    draw()
    const answer = await ask('POST', '/api/pair', { ticket, label: field.value })
    if (answer.status === 201) {
      phase = 'done'
      draw()
      setTimeout(enter, IN_AFTER_MS)
      return
    }
    // One try per code, whatever the answer: the way on is a new one.
    phase = 'refused'
    draw()
    troubled(troubleOf(answer, 'pair'))
  }
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    void pair()
  })

  const node = el('main', { class: 'outside pair' })
  into(node, el('h1', { text: 'Pair this device' }), trouble, steps, controls, said, other)
  draw()
  return {
    node,
    /** How `/api/devices` answered: not at all is said, and a device already let in may go on. */
    standing(status) {
      if (status === 200 && ticket === null) {
        into(
          node,
          el('p', { text: 'This device is already paired.' }),
          el('a', { class: 'btn main', text: 'Open Tade', attrs: { href: '/' } }),
        )
      } else if (status !== 200 && outsideOf(status) === 'unreachable' && phase === 'idle') {
        troubled(TROUBLES.offline)
      }
    },
  }
}

/**
 * A browser on the machine itself is let in with no code and nobody asked: its
 * door is the terminal's (`thisMachine`), so the machine answers `here` with
 * `201` there and refuses it everywhere else. True where it was let in.
 */
export async function inHere(ask, agent) {
  const answer = await ask('POST', '/api/pair', { here: true, label: deviceWord(agent) })
  return answer.status === 201
}

/**
 * The Desk at the place the address asked for before pairing was (`boot.js`'s
 * `unpaired` carries its query here), so a link opened by a browser that was
 * not in yet lands where it pointed. Always this page's own origin.
 */
const desk = () => `/${location.search}`

/** The page at `/pair`, started. */
export async function startPairing() {
  const ask = asker({ session: null })
  const ticket = ticketIn()
  const standing = await ask('GET', '/api/devices')
  // **On this machine nothing is asked** (decided 16 Dec): no code, no yes at
  // the machine, no passkey. Only where this browser has no session, and
  // before any step is drawn.
  if (
    ticket === null &&
    outsideOf(standing.status) === 'unpaired' &&
    (await inHere(ask, globalThis.navigator?.userAgent))
  ) {
    location.replace(desk())
    return
  }
  const page = pairPage({
    ask,
    ticket,
    agent: globalThis.navigator?.userAgent,
    coarse: globalThis.matchMedia?.('(pointer: coarse)').matches,
    enter: () => location.replace(desk()),
    again: () => location.replace('/pair'),
  })
  document.body.replaceChildren(page.node)
  // What the Desk kept for a pairing that is over goes with it.
  if (outsideOf(standing.status) === 'unpaired') forgetUnsent()
  page.standing(standing.status)
  // A copy this device already keeps is brought up to date here too.
  void startInstall(null, () => {})
}

// A test brings no address to start at.
if (globalThis.location?.pathname === '/pair') {
  // In the theme this device chose, where it chose one before (`theme.js`).
  themeOn(document.documentElement, themeKept())
  void startPairing()
}
