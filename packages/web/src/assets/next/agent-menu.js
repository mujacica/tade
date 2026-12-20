// The rest of what can be done about an agent: the window's own menu for its
// row (`agent-menu.ts`), asked for when it is opened and drawn as it came. What
// the machine turns off says why, and nothing is offered that it did not.

import { el, into, textIn } from '../dom.js'
import { press, sureOf } from './acts.js'
import { removeQuestion } from './agent-lifecycle.js'
import { handedFrom, handing, handSaid, handTo, wantSaid } from './hand.js'
import { askInTime, readSaid } from './in-time.js'
import { button, sureButton } from './make.js'
import { dialogOf } from './over.js'
import { HOME, pathOf, treePlace } from './place.js'

/** `on`: `done(said, verb, row)` once something was done. */
export function agentMenuOf(ctx, on) {
  const node = dialogOf('wmenu', 'More about this agent')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  const back = button('Back', { does: () => void list() })
  const close = button('Close', { kind: 'sheet-close', does: () => node.close() })
  into(head, title, back, close)
  const body = el('div', { class: 'over-body' })
  const came = el('p', { class: 'came wmenu-came', attrs: { role: 'status' } })
  into(node, head, body, came)
  let row = null
  let own = []
  let href = null
  let reading = 0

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
    if (got.handed !== undefined) handedFrom(of.key, got.handed)
    for (const one of where) one.disabled = false
    if (row === of && node.open) {
      say(got.said, !got.ok)
      if (got.ok) node.close()
    }
    if (got.ok) on.done(got.said, verb, of)
  }

  let wanted = null

  async function list() {
    back.hidden = true
    textIn(title, row.name)
    const read = ++reading
    const head = own.map(ownOf)
    body.replaceChildren(...head)
    say('')
    into(body, el('p', { class: 'quiet wmenu-line', text: 'Asking the machine…' }))
    const path = row.id.split('/').map(encodeURIComponent).join('/')
    const got = await askInTime(ctx.ask, `/api/agent/${path}/menu`)
    if (read !== reading || !node.open) return
    if (got.status !== 200 || got.body === null) {
      body.replaceChildren(
        ...head,
        el('p', { class: 'quiet wmenu-line', text: readSaid(got, ctx.sentence) }),
        button('Try again', { does: () => void list() }),
      )
      return
    }
    // The header is already on its page; the sidebar row isn't.
    const items = got.body.items.filter(
      ({ act }) => href !== null || act.kind !== 'page' || act.does !== 'open',
    )
    const at = wanted === null ? undefined : items.find((one) => one.id === wanted)
    wanted = null
    if (at !== undefined && at.act.kind === 'choose' && at.off === null) {
      choosing(at)
      return
    }
    // Prefer the terminal's own Mark finished to the generic header button
    // when the machine supplies it. Older menus can still fall back to it.
    const nativeDone = items.some((one) => one.id === 'mark-done' && one.off === null)
    const controls = nativeDone ? own.filter((one) => one.verb !== 'done') : own
    if (items.length === 0)
      body.replaceChildren(
        ...head,
        el('p', {
          class: 'quiet wmenu-line',
          text: `${got.body.why ?? 'There is nothing to do here'}.`,
        }),
      )
    else
      body.replaceChildren(
        ...controls.map(ownOf),
        ...items.filter((one) => isNew(one, controls)).map(itemOf),
      )
  }

  /** What the line over the work had no room for, done as it is done there. */
  function ownOf(one) {
    const line = el('div', { class: 'wmenu-item' })
    if (one.href !== undefined)
      return into(line, el('a', { class: 'btn wide', text: one.word, attrs: { href: one.href } }))
    if (one.does !== undefined)
      return into(
        line,
        button(one.word, {
          kind: 'wide',
          does() {
            node.close()
            one.does()
          },
        }),
      )
    const go = () => void does(one.verb, one.typed, [made])
    const made = one.sure
      ? sureButton(one.word, go, { kind: 'wide', sure: sureOf(one.verb, one.word, row.task) })
      : button(one.word, { kind: 'wide', does: go })
    return into(line, made)
  }
  /** Not one of those already: each queue change is a different press. */
  const isNew = ({ act }, controls) =>
    act.does === 'changes'
      ? !controls.some((one) => one.word === 'Changes')
      : !controls.some(
          (one) =>
            one.verb !== undefined &&
            one.verb === act.verb &&
            (act.verb !== 'queue' || one.typed?.change === act.with?.change),
        )

  function itemOf(item) {
    const line = el('div', { class: item.divider ? 'wmenu-item is-first' : 'wmenu-item' })
    const { act } = item
    // What stays at the machine and Tade can do, asked of Tade in words.
    if (act.kind === 'here' && act.asks === true && handing()) return askedOf(item, line)
    const off = item.off ?? (act.kind === 'here' ? 'only at the machine' : null)
    const thing = thingOf(item)
    if (thing.tagName === 'BUTTON') thing.disabled = off !== null
    into(line, off !== null && thing.tagName === 'A' ? button(item.label, { kind: 'wide' }) : thing)
    if (off !== null && thing.tagName === 'A') line.firstElementChild.disabled = true
    const said = [off, item.note].filter((one) => one !== null && one !== '').join('. ')
    if (said !== '') into(line, el('p', { class: 'quiet', text: said }))
    return line
  }

  /** One the window keeps for itself, pressed as a message to Tade. */
  function askedOf(item, line) {
    const of = row
    const made = button(`Ask Tade: ${item.label}`, {
      kind: 'wide',
      does() {
        const want = wantSaid('item', { label: item.label }, { task: of.id })
        const got = handTo(handSaid({ project: of.project, want }))
        handedFrom(of.key, got.key)
        say(got.said, !got.ok)
        if (got.ok) on.done(got.said, 'item', of)
        node.close()
      },
    })
    const why = item.off ?? 'only at the machine'
    const said = `${why[0].toUpperCase()}${why.slice(1)}, so this asks Tade to do it.`
    into(line, made, el('p', { class: 'quiet', text: said }))
    return line
  }

  function thingOf(item) {
    const { act } = item
    const kind = item.danger ? 'wide is-danger' : 'wide'
    switch (act.kind) {
      case 'verb': {
        if (act.verb === 'remove') {
          if (item.remove !== undefined || row.queued) {
            return button(item.label, { kind, does: () => removing(item) })
          }
          // Older machines do not send the terminal's Remove panel yet.
          const made = sureButton(item.label, () => void does('remove', {}, [made]), {
            kind,
            sure: sureOf('remove', item.label, row.task),
          })
          return made
        }
        const made = button(item.label, {
          kind,
          does: () => void does(act.verb, act.with ?? {}, [made]),
        })
        return made
      }
      case 'type':
        return button(item.label, { kind, does: () => typing(item) })
      case 'choose':
        return button(item.label, { kind, does: () => choosing(item) })
      case 'page': {
        if (act.does === 'copy-branch') {
          return button(item.label, {
            kind,
            does: () => void copied(row.task?.branch ?? ''),
          })
        }
        const link = el('a', {
          class: `btn ${kind}`,
          text: item.label,
          attrs: {
            href:
              act.does === 'open'
                ? href
                : pathOf(
                    treePlace(
                      HOME,
                      { project: row.project, of: row.id },
                      act.does === 'files' ? 'files' : 'changes',
                    ),
                  ),
          },
        })
        link.addEventListener('click', () => node.close())
        return link
      }
      default:
        return button(item.label, { kind })
    }
  }

  function removing(item) {
    back.hidden = false
    textIn(title, `Remove ${row.name}?`)
    say('')
    const { cancel, nodes } = removeQuestion(ctx, row, item, () => node.close(), does)
    body.replaceChildren(...nodes)
    cancel.focus()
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

  /**
   * One act whose body carries what is typed: one line as `title`, or several
   * (`lines`) as `words`, beside the fields the item carries (`with`).
   */
  function typing(item) {
    const { act } = item
    back.hidden = false
    textIn(title, item.label)
    say('')
    const form = el('form', { class: act.lines ? 'wmenu-type is-lines' : 'wmenu-type' })
    const input = act.lines
      ? el('textarea', { class: 'find-in', attrs: { rows: '5', 'aria-label': item.label } })
      : el('input', {
          class: 'find-in',
          attrs: { type: 'text', 'aria-label': item.label, autocomplete: 'off' },
        })
    input.value = act.value
    const save = button('Save', { kind: 'main' })
    save.setAttribute('type', 'submit')
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const text = act.lines ? input.value : input.value.trim()
      if (text.trim() === '' && act.empty !== true) return
      const typed = act.lines ? { words: text } : { title: text }
      void does(act.verb, { ...(act.with ?? {}), ...typed }, [save])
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
    // A list with headings (what pays for each provider's models) says each
    // once, above the choices under it, rather than on every row.
    let group = null
    body.replaceChildren(
      ...choices.flatMap((one) => {
        const heading =
          one.group !== undefined && one.group !== group
            ? [el('h3', { class: 'wmenu-group', text: one.group })]
            : []
        if (one.group !== undefined) group = one.group
        const line = el('div', { class: 'wmenu-item' })
        const made = button(one.label, {
          kind: one.current ? 'wide is-on' : 'wide',
          icon: one.current ? 'check' : undefined,
          does: () => void does(item.act.verb, { choice: one.id, label: one.label }, [made]),
        })
        if (one.current) made.setAttribute('aria-current', 'true')
        made.disabled = one.off !== null
        const said = [one.current ? 'The one it is on' : null, one.off, one.note]
          .filter((part) => part !== null && part !== '')
          .join('. ')
        into(line, made)
        if (said !== '') into(line, el('p', { class: 'quiet', text: said }))
        return [...heading, line]
      }),
    )
  }

  return {
    node,
    /** `at`: an item to open onto, `model` or `thinking`. */
    open(next, acts = [], at = null, from = null) {
      row = next
      own = acts
      wanted = at
      href = from
      // A row may open the menu while the conversation pane is hidden.
      if (from !== null && node.parentNode !== document.body) document.body.append(node)
      if (!node.open) node.showModal()
      void list()
    },
    /** Keep the revision shown when the menu opened, including across a confirmation. */
    update(next) {
      if (node.open && href === null && next?.key !== row.key) node.close()
    },
  }
}
