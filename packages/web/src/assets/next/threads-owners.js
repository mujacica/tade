// Whose a channel is, in the Threads place: an orchestrator's mark, the form a channel is made
// with, and the line under an open one's name. Read with the place (`threads-screen.js`); with
// one orchestrator there is no mark, the form asks a name alone and the line is what it was.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { deliver } from './acts.js'
import { button } from './make.js'
import { ownerNamed } from './threads.js'
import { markIn } from './threads-rows.js'

/** An act on a channel, against its `rev` as drawn (`new` for one being made). */
export const channelAct = (ctx, was, body) =>
  deliver(ctx, 'channel', { machine: 'here', was, key: keyOf(), rev: ctx.revOf(), ...body })

/** A channel made here. `owners` says those there are now, or null; `made` hears each answer. */
export function makingForm({ ctx, owners, made }) {
  /** Whose it is, where somebody chose: else as its name says (`ownerNamed`). */
  let chosen = null
  const node = el('form', { class: 'th-make' })
  const name = el('input', { attrs: { 'aria-label': 'Channel name', placeholder: 'Channel name' } })
  const send = button('Make', { kind: 'main' })
  send.setAttribute('type', 'submit')
  const cancel = button('Cancel', { kind: 'quiet', does: () => (node.hidden = true) })
  const head = el('b', { text: 'New channel' })
  const said = el('span', { class: 'quiet', text: 'Belongs to' })
  const belongs = el('div', {
    class: 'th-owners',
    attrs: { role: 'radiogroup', 'aria-label': 'Belongs to' },
  })
  into(node, head, name, said, belongs, into(el('div', { class: 'th-make-go' }), cancel, send))
  node.hidden = true

  const picked = () => chosen ?? ownerNamed(owners(), name.value)
  const choose = (id) => {
    chosen = id
    draw()
  }
  /** A row an orchestrator, the one its name says picked until one is pressed. */
  function draw() {
    const all = owners()
    head.hidden = said.hidden = belongs.hidden = all === null
    if (all === null || node.hidden) return
    const now = picked()
    keyed(
      belongs,
      [...all.values()].filter((one) => !one.gone),
      (one) => one.id,
      (one) => {
        const row = button('', { kind: 'bare', does: () => choose(one.id) })
        row.setAttribute('role', 'radio')
        return row
      },
      (row, one) => {
        markIn(row, one)
        textIn(row.querySelector('.btn-words'), one.name)
        row.setAttribute('aria-checked', String(one.id === now))
      },
    )
  }
  name.addEventListener('input', draw)
  node.addEventListener('submit', async (event) => {
    event.preventDefault()
    const typed = name.value.trim()
    if (typed === '') return
    const owner = owners() === null ? {} : { owner: picked() }
    const body = { change: 'make', channel: '', name: typed.replace(/^#/, ''), ...owner }
    const came = await channelAct(ctx, 'new', body)
    ctx.announce(came.said)
    node.hidden = came.ok
    made()
  })
  return {
    node,
    draw,
    open(owner = null) {
      chosen = owner
      node.hidden = false
      name.value = ''
      draw()
      name.focus()
    },
  }
}

/** The line under an open channel's or thread's name: whose it is, pressed to change it, then `sub`. */
export function ownerLine({ sub, change }) {
  const press = button('', { kind: 'bare th-owner', does: change })
  const node = into(el('div', { class: 'th-under' }), press, sub)
  return {
    node,
    press,
    /** `owned` as `answersIn` says it; `fixed` for the one channel nobody gives away. */
    draw(owned, showing, fixed) {
      classOn(node, 'is-owned', owned !== null)
      press.hidden = owned === null
      if (owned === null) return
      const page = showing === 'page'
      markIn(press, owned.owner)
      const gone = owned.owner.gone ? ' · nobody answers' : ''
      const more = page && !fixed ? ' ▾' : ''
      const said_ = page ? owned.owner.name : owned.said
      textIn(press.querySelector('.btn-words'), said_ + gone + more)
      press.disabled = page ? fixed : showing === 'draft'
      press.title = page ? 'Whose this channel is, and who answers in it' : 'Open its channel'
    },
  }
}

/** An open channel given to another orchestrator, chosen in a menu at the line's own press. */
export function giveChannel({ ctx, channel, owners, press }, menus) {
  const there = [...(owners?.values() ?? [])].filter((one) => !one.gone)
  return new Promise((done) =>
    menus.ownerMenu(press, channel.owner, there, async (owner) => {
      const body = { change: 'owner', channel: channel.key, name: '', owner }
      ctx.announce((await channelAct(ctx, channel.rev, body)).said)
      done()
    }),
  )
}
