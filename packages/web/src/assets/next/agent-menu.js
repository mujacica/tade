// The rest of what can be done about an agent: the window's own menu for its
// row (`agent-menu.ts`), asked for when it is opened and drawn as it came. What
// the machine turns off says why, and nothing is offered that it did not.

import { confirms } from '../acts.js'
import { el, into, textIn } from '../dom.js'
import { agentPath } from '../routes.js'
import { press } from './acts.js'
import { button, sureButton } from './make.js'
import { dialogOf } from './over.js'
import { HOME, pathOf, treePlace } from './place.js'

/** `on`: `done(said, verb, row)` once something was done. */
export function agentMenuOf(ctx, on) {
  const node = dialogOf('wmenu', 'More about this agent')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  const back = button('Back', { does: () => void list() })
  const close = button('Close', { does: () => node.close() })
  into(head, title, back, close)
  const body = el('div', { class: 'over-body' })
  const came = el('p', { class: 'came wmenu-came', attrs: { role: 'status' } })
  into(node, head, body, came)
  let row = null

  const say = (words, bad = false) => {
    textIn(came, words)
    came.hidden = words === ''
    came.classList.toggle('is-bad', bad)
  }

  async function does(verb, typed, where) {
    say('Sending…')
    for (const one of where) one.disabled = true
    const of = row
    const got = await press(ctx, of, verb, typed)
    for (const one of where) one.disabled = false
    say(got.said, !got.ok)
    if (!got.ok) return
    on.done(got.said, verb, of)
    node.close()
  }

  async function list() {
    back.hidden = true
    textIn(title, row.name)
    body.replaceChildren(el('p', { class: 'quiet wmenu-line', text: 'Asking the machine…' }))
    say('')
    const mine = row
    const path = row.id.split('/').map(encodeURIComponent).join('/')
    const got = await ctx.ask('GET', `/api/agent/${path}/menu`)
    if (row !== mine || !node.open) return
    if (got.status !== 200 || got.body === null) {
      body.replaceChildren(
        el('p', { class: 'quiet wmenu-line', text: ctx.sentence(got) }),
        button('Try again', { does: () => void list() }),
      )
      return
    }
    if (got.body.items.length === 0)
      body.replaceChildren(
        el('p', {
          class: 'quiet wmenu-line',
          text: `${got.body.why ?? 'There is nothing to do here'}.`,
        }),
      )
    else body.replaceChildren(...got.body.items.map(itemOf))
  }

  function itemOf(item) {
    const line = el('div', { class: item.divider ? 'wmenu-item is-first' : 'wmenu-item' })
    const { act } = item
    const off = item.off ?? (act.kind === 'here' ? 'only at the machine' : null)
    const thing = thingOf(item)
    if (thing.tagName === 'BUTTON') thing.disabled = off !== null
    into(line, off !== null && thing.tagName === 'A' ? button(item.label, { kind: 'wide' }) : thing)
    if (off !== null && thing.tagName === 'A') line.firstElementChild.disabled = true
    const said = [off, item.note].filter((one) => one !== null && one !== '').join('. ')
    if (said !== '') into(line, el('p', { class: 'quiet', text: said }))
    return line
  }

  function thingOf(item) {
    const { act } = item
    const kind = item.danger ? 'wide is-danger' : 'wide'
    switch (act.kind) {
      case 'verb': {
        const opts = { kind, sure: `${item.label}? Press again` }
        const go = () => void does(act.verb, act.with ?? {}, [made])
        const made = confirms(act.verb)
          ? sureButton(item.label, go, opts)
          : button(item.label, { ...opts, does: go })
        return made
      }
      case 'type':
        return button(item.label, { kind, does: () => typing(item) })
      case 'choose':
        return button(item.label, { kind, does: () => choosing(item) })
      case 'page':
        if (act.does === 'copy-branch') {
          return button(item.label, {
            kind,
            does: () => void copied(row.task?.branch ?? ''),
          })
        }
        if (act.does === 'move') {
          const href = pathOf({ ...HOME, view: 'move', at: `to/${act.to}/${row.id}` })
          return el('a', { class: `btn ${kind}`, text: item.label, attrs: { href } })
        }
        return act.does === 'changes'
          ? el('a', {
              class: `btn ${kind}`,
              text: item.label,
              attrs: {
                href: pathOf(
                  treePlace(HOME, { project: row.project, of: row.id, on: row.machine }, 'changes'),
                ),
              },
            })
          : el('a', {
              class: `btn ${kind}`,
              text: 'Open its whole screen',
              attrs: { href: agentPath(row.id, row.machine) },
            })
      default:
        return button(item.label, { kind })
    }
  }

  /** A page that is not over https has no clipboard at all. */
  async function copied(branch) {
    try {
      await navigator.clipboard.writeText(branch)
      say('Copied.')
    } catch (refused) {
      say(`This browser did not let it be copied: ${refused.message}. It is ${branch}.`, true)
    }
  }

  /** One act whose body carries what is typed. */
  function typing(item) {
    back.hidden = false
    textIn(title, item.label)
    say('')
    const form = el('form', { class: 'wmenu-type' })
    const input = el('input', {
      class: 'find-in',
      attrs: { type: 'text', 'aria-label': item.label, autocomplete: 'off' },
    })
    input.value = item.act.value
    const save = button('Save', { kind: 'main' })
    save.setAttribute('type', 'submit')
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const title = input.value.trim()
      if (title !== '') void does(item.act.verb, { title }, [save])
    })
    body.replaceChildren(into(form, input, save))
    input.focus()
    input.select()
  }

  /** One act that carries the choice that was pressed. */
  function choosing(item) {
    back.hidden = false
    textIn(title, item.label)
    say('')
    const { choices, why } = item.act
    if (choices.length === 0) {
      body.replaceChildren(
        el('p', { class: 'quiet wmenu-line', text: `${why ?? 'Its harness offers none'}.` }),
      )
      return
    }
    body.replaceChildren(
      ...choices.map((one) => {
        const line = el('div', { class: 'wmenu-item' })
        const made = button(one.label, {
          kind: one.current ? 'wide is-on' : 'wide',
          icon: one.current ? 'check' : undefined,
          does: () => void does(item.act.verb, { choice: one.id }, [made]),
        })
        if (one.current) made.setAttribute('aria-current', 'true')
        made.disabled = one.off !== null
        const said = [one.current ? 'The one it is on' : null, one.off, one.note]
          .filter((part) => part !== null && part !== '')
          .join('. ')
        into(line, made)
        if (said !== '') into(line, el('p', { class: 'quiet', text: said }))
        return line
      }),
    )
  }

  return {
    node,
    open(next) {
      row = next
      if (!node.open) node.showModal()
      void list()
    },
    /** The agent that is open now: another one's menu is closed. */
    update(next) {
      if (!node.open) return
      if (next === null || next.key !== row.key) node.close()
      // Pressed against what the machine says now, not what it said when this opened.
      else row = next
    },
  }
}
