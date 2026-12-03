// One line of a file or of a change, told to the agent whose work it is: which
// lines can be pressed, and what is written before it goes in that agent's box.
// Nothing is sent from here: the words wait in the box until Send is pressed.
// Read once there is a line to press (`tree-screen.js`), not with the page.

import { classOn, el, into, textIn } from '../dom.js'
import { NOT_KEPT } from './composer.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { boxesOf, boxName } from './unsent.js'

/** What goes in the box: where the line is, and what the person says of it. */
export function lineSaid({ path, line, removed = false, sha = '' }, words) {
  const at = `${path.replace(/\s+/g, ' ')}:${line}`
  const of = `${removed ? ' (removed)' : ''}${sha === '' ? '' : ` in ${sha.slice(0, 7)}`}`
  return `${at}${of}: ${words.trim()}`
}

/**
 * The lines in `node` as something to press, by a tap, a click or the keyboard.
 * A line is a child with a `tadeLine` (`{ line, removed, words }`), and `pick`
 * is told the one that was pressed, with `beside(by)` for the line that many
 * under it or null: a thumb is wider than a line. `update(on, label)` says
 * whether they are. A long change has thousands of lines, so they are gone over
 * only where `tadeDrawn` says more were drawn.
 */
function pickLines(node, pick) {
  let on = false
  let drawn = null
  const lines = () => [...node.querySelectorAll('.dl')].filter((one) => one.tadeLine !== undefined)
  const lineAt = (target) => {
    const one = target?.closest?.('.dl')
    return on && one?.tadeLine !== undefined ? one : null
  }
  /** One of them is what the tab key reaches, and the arrows move from it. */
  function reach(one) {
    for (const each of node.querySelectorAll('.dl[tabindex="0"]'))
      each.setAttribute('tabindex', '-1')
    one.setAttribute('tabindex', '0')
  }
  /** A line as `pick` is told it, reached by the tab key from then on. */
  function picked(one) {
    reach(one)
    return {
      ...one.tadeLine,
      beside(by) {
        const all = lines()
        const next = all[all.indexOf(one) + by]
        return next === undefined ? null : picked(next)
      },
    }
  }
  node.addEventListener('click', (event) => {
    const one = lineAt(event.target)
    // Words being picked out to copy are not a press.
    if (one === null || globalThis.getSelection?.()?.isCollapsed === false) return
    pick(picked(one))
  })
  node.addEventListener('keydown', (event) => {
    const one = lineAt(event.target)
    if (one === null || event.ctrlKey || event.metaKey || event.altKey) return
    const all = lines()
    const at = all.indexOf(one)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
    if (event.key === 'Enter' || event.key === ' ') pick(picked(one))
    else if (to === undefined) return
    else if (all[to] !== undefined) {
      reach(all[to])
      all[to].focus()
    }
    // The page's own arrows move through its lists.
    event.preventDefault()
    event.stopPropagation()
  })
  return {
    update(is, label) {
      if (is) node.setAttribute('aria-label', label)
      if (is === on && drawn === node.tadeDrawn) return
      on = is
      drawn = node.tadeDrawn
      classOn(node, 'is-pick', is)
      if (!is) {
        for (const name of ['role', 'aria-label']) node.removeAttribute(name)
        for (const one of lines())
          for (const name of ['role', 'tabindex', 'aria-selected']) one.removeAttribute(name)
        return
      }
      node.setAttribute('role', 'listbox')
      const all = lines()
      for (const one of all) {
        if (one.getAttribute('role') === 'option') continue
        one.setAttribute('role', 'option')
        one.setAttribute('aria-selected', 'false')
        one.setAttribute('tabindex', '-1')
      }
      if (all.length > 0 && node.querySelector('.dl[tabindex="0"]') === null) reach(all[0])
    },
  }
}

/** Where the words are written, kept for that line until they are in its agent's box. */
function lineDialog(ctx) {
  const node = dialogOf('wline', 'Say something about this line')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  const close = button('Close', { does: () => node.close() })
  into(head, title, close)
  const form = el('form', { class: 'wline-in' })
  const where = el('code', { class: 'wline-at' })
  const line = el('pre', { class: 'wline-line' })
  const input = el('textarea', { attrs: { rows: '3', 'aria-label': 'What to say about it' } })
  const put = button('Put it in its message', { kind: 'main' })
  put.setAttribute('type', 'submit')
  const said = el('p', { class: 'quiet', text: 'It is sent when you press Send there.' })
  const above = button('Line above', { does: () => move(-1) })
  const below = button('Line below', { does: () => move(1) })
  const top = into(el('div', { class: 'wline-foot' }), where, above, below)
  const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
  into(form, top, line, input, loosely, into(el('div', { class: 'wline-foot' }), put, said))
  into(node, head, form)
  let open = null

  const boxes = boxesOf(ctx, () => {
    if (node.open) wrote()
  })
  const name = () => boxName(open.row.key, 'line', lineSaid(open.of, ''))
  function wrote() {
    const words = boxes.words(name())
    if (input.value !== words) input.value = words
    loosely.hidden = !boxes.isLoose(name())
  }
  input.addEventListener('input', () => {
    boxes.keep(name(), input.value)
    wrote()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (open === null) return
    const { row, of } = open
    boxes.keep(name(), '')
    node.close()
    ctx.tell(row, lineSaid(of, input.value))
  })
  function show() {
    const { of } = open
    textIn(where, lineSaid(of, '').slice(0, -2))
    textIn(line, of.words === '' ? ' ' : of.words)
    wrote()
  }
  /** The line beside it instead, with what is written, unless that has words of its own. */
  function move(by) {
    const next = open.of.beside(by)
    if (next === null) return
    const was = name()
    open.of = { ...open.of, ...next }
    if (boxes.words(name()) === '') {
      boxes.keep(was, '')
      boxes.keep(name(), input.value)
    }
    show()
  }
  return {
    node,
    /** `of`: `{ path, line, removed, sha, words, beside }`; `row` the agent whose work it is. */
    open(row, of) {
      open = { row, of }
      textIn(title, `Tell ${row.name}`)
      show()
      if (!node.open) node.showModal()
      input.focus()
    },
    close() {
      if (node.open) node.close()
    },
  }
}

/** The lines of one screen. `ctx.tell(row, words)` puts words in that agent's box. */
export function linesOf(ctx) {
  const dialog = lineDialog(ctx)
  const held = new WeakMap()
  return {
    node: dialog.node,
    close: dialog.close,
    /** Lines were drawn in `node`, of the file at `path`: to be told to `who.row`, or to nobody. */
    see(node, path, who) {
      let one = held.get(node)
      if (one === undefined) {
        const lines = pickLines(node, (of) =>
          dialog.open(one.who.row, { ...of, path: one.path, sha: one.who.sha }),
        )
        one = { lines }
        held.set(node, one)
      }
      one.path = path
      one.who = who
      const label = `Lines of ${path}. Press one to tell ${who?.row.name ?? ''} about it`
      one.lines.update(who !== null, label)
    },
  }
}
