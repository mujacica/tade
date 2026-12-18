// The passkey login, in place of the Desk: off this machine's door the machine
// answers nothing more until a passkey is used (`proven`), so this is the whole
// page until it is, and a login that holds opens the Desk.

import { el, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { icon } from '../icons.js'
import { mustLogIn, passkeys } from '../passkey.js'

/**
 * Off this machine's door with no login that holds: the passkey and nothing
 * else, because the machine answers nothing more until it is used
 * (`proven`). A login that holds opens the Desk.
 */
export function loginScreen({ ask, held, devices, took, signedOut }) {
  took(devices)
  held.ended = () => void signedOut()
  const lead = el('h1')
  const where = el('p', { class: 'quiet', text: location.host })
  const who = el('span')
  const until = el('span', { class: 'quiet' })
  const under = el('span', { class: 'quiet' })
  const what = el('div', { class: 'confirm-what' })
  what.append(who, until, under)
  const press = el('button', { class: 'btn main wide login-press', attrs: { type: 'button' } })
  press.append(icon('lock'), el('span', { class: 'btn-words' }))
  const not = el('p', {
    class: 'quiet login-not',
    text: 'Not this device? Sign out, then pair it again from the terminal or from a device that is logged in.',
  })
  const leave = el('button', {
    class: 'btn quiet wide',
    text: 'Sign out',
    attrs: { type: 'button' },
  })
  const brand = el('i', { class: 'login-brand', attrs: { 'aria-hidden': 'true' } })
  const node = el('main', { class: 'outside login' })
  node.append(brand, el('div', {}), what, press, not, leave)
  node.children[1].append(lead, where)
  const keys = passkeys({
    ask,
    freshen: async () => {
      const mine = await ask('GET', '/api/devices')
      if (mine.status === 200 && mine.body !== null) took(mine.body)
      draw()
    },
    paint: () => draw(),
  })
  press.addEventListener('click', () => void keys.press())
  leave.addEventListener('click', async () => {
    // With a body, as the machine takes nothing that changes anything but as JSON.
    await ask('DELETE', `/api/devices/${encodeURIComponent(held.session?.device ?? '')}`, {})
    await signedOut()
  })
  function draw() {
    if (!mustLogIn(held.session)) {
      location.reload()
      return
    }
    const bar = keys.bars(held.session)[0] ?? null
    keys.ready()
    textIn(lead, bar?.lead ?? '')
    const label = held.session?.label ?? ''
    textIn(who, label === '' ? 'This device is paired.' : `This device is paired as ${label}.`)
    // What a login buys, and for how long: the terminal's reach, until the machine's hours run out.
    const hours = held.session?.passkey?.hours
    const lasts =
      typeof hours === 'number' && bar?.press !== undefined
        ? `Log in with its passkey. Then it can do everything the terminal can, until ${shortClockOf(Date.now() + hours * 3_600_000)}.`
        : ''
    textIn(until, lasts)
    until.hidden = lasts === ''
    textIn(under, bar?.under ?? '')
    press.hidden = bar?.press === undefined
    textIn(press.lastChild, bar?.press?.said ?? '')
  }
  // The icons stay: the press draws one.
  const sprite = document.querySelector('svg.sprite')
  document.body.replaceChildren(...(sprite === null ? [] : [sprite]), node)
  draw()
  setInterval(draw, 5_000)
}
