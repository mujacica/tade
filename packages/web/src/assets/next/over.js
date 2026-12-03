// What opens over the page: the filter and Find, each a real `<dialog>`, so the
// browser keeps the focus inside, Escape closes it and what is under is inert.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { button, kbd } from './make.js'
import { toggled } from './place.js'

/** A dialog closed by Escape, by its own press, or by a press outside it. */
export function dialogOf(klass, label) {
  const node = el('dialog', { class: `over ${klass}`, attrs: { 'aria-label': label } })
  node.addEventListener('click', (event) => {
    if (event.target === node) node.close()
  })
  return node
}

/**
 * The filter: every project and every machine, each with what needs you there.
 * One, several or all; a tick is in the address as soon as it is made.
 */
export function filterOf(ctx) {
  const node = dialogOf('filter', 'Filter by project and machine')
  const head = el('div', { class: 'over-head' })
  const close = button('Done', { kind: 'main', does: () => node.close() })
  const all = button('Show all', {
    does: () => ctx.filter({ projects: [], machines: [] }),
  })
  into(head, el('h2', { text: 'Filter' }), all, close)
  const body = el('div', { class: 'over-body' })
  const projects = groupOf('Projects', (name) => {
    const place = ctx.place()
    ctx.filter({ projects: toggled(place.projects, name) })
  })
  const machines = groupOf('Machines', (name) => {
    const place = ctx.place()
    ctx.filter({ machines: toggled(place.machines, name) })
  })
  into(body, projects.node, machines.node)
  into(node, head, body)

  function groupOf(word, does) {
    const group = el('fieldset', { class: 'picks' })
    const list = el('div')
    into(group, el('legend', { text: word }), list)
    return {
      node: group,
      in(rows, picked) {
        keyed(
          list,
          rows,
          (one) => one.key,
          () => {
            const label = el('label', { class: 'pick' })
            const box = el('input', { attrs: { type: 'checkbox' } })
            box.addEventListener('change', () => does(label.getAttribute('data-key')))
            into(label, box, el('span', { class: 'pick-name' }), el('span', { class: 'pick-said' }))
            return label
          },
          (label, one) => {
            const [box, name, said] = label.children
            box.checked = picked.includes(one.key)
            textIn(name, one.name)
            textIn(said, one.said)
          },
        )
      },
    }
  }

  return {
    node,
    open() {
      if (!node.open) node.showModal()
    },
    update({ place, projects: names, machines: rows }) {
      if (!node.open) return
      const said = (one) =>
        [
          one.need > 0 ? `${one.need} need${one.need === 1 ? 's' : ''} you` : '',
          one.work > 0 ? `${one.work} working` : '',
          one.queue > 0 ? `${one.queue} queued` : '',
        ]
          .filter((part) => part !== '')
          .join(', ')
      projects.in(
        names.map((one) => ({ key: one.name, name: one.name, said: said(one) })),
        place.projects,
      )
      machines.in(
        rows.map((one) => ({
          key: one.machine,
          name: one.name,
          said: [one.up && one.said === 'up' ? '' : one.said, said(one)]
            .filter((part) => part !== '')
            .join(', '),
        })),
        place.machines,
      )
      all.disabled = place.projects.length === 0 && place.machines.length === 0
    },
  }
}

/** How many results Find draws before it is asked for more. */
export const FIND_PAGE = 40

/**
 * The results for what was typed, best first: every word somewhere in it, a
 * name that starts with the first word before one that only holds it. An item
 * with `words` is something said: found by all of them, after everything that
 * has a name, shown by the passage that was found, and only once something is
 * typed.
 */
export function findIn(items, typed) {
  const words = typed
    .toLowerCase()
    .split(/\s+/)
    .filter((one) => one !== '')
  if (words.length === 0) return items.filter((item) => item.words === undefined)
  const scored = []
  for (const [at, item] of items.entries()) {
    if (item.words !== undefined) {
      const low = item.words.toLowerCase()
      if (!words.every((word) => low.includes(word))) continue
      scored.push({ item: { ...item, said: passageOf(item.words, words[0]) }, at, score: 3 })
      continue
    }
    const name = item.name.toLowerCase()
    const all = `${name} ${item.said.toLowerCase()} ${item.group.toLowerCase()}`
    if (!words.every((word) => all.includes(word))) continue
    const score = name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2
    scored.push({ item, at, score })
  }
  return scored.sort((a, b) => a.score - b.score || a.at - b.at).map((one) => one.item)
}

/** How much of something said a result shows, around what was found. */
const PASSAGE = 160

/** Whole words around the first place one was said, on one line. The press opens all of it. */
export function passageOf(words, found) {
  const line = words.replace(/\s+/g, ' ').trim()
  if (line.length <= PASSAGE) return line
  const at = Math.max(0, line.toLowerCase().indexOf(found))
  const start = at < PASSAGE / 2 ? 0 : line.indexOf(' ', Math.floor(at - PASSAGE / 2)) + 1
  const end = line.lastIndexOf(' ', start + PASSAGE)
  return line.slice(Math.min(start, at), Math.max(end, at + found.length))
}

/** How long after the last letter the whole conversation is looked through. */
const DEEP_MS = 300

/** How the look through the conversation is going, in words. */
export function lookedSaid(far) {
  if (far === null) return ''
  const to = far.to === null ? '' : ` Back to ${dateSaid(far.to)}.`
  if (far.failed) return `The conversation could not be read further back.${to}`
  if (far.done) return 'That is the whole conversation.'
  return `${far.going ? 'Looking through the conversation…' : 'There is more of the conversation.'}${to}`
}

/** A day in short: `3 Oct`, with the year where it is not this one. */
export function dateSaid(at, now = Date.now()) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return ''
  const year = when.getFullYear()
  const day = `${when.getDate()} ${MONTHS[when.getMonth()]}`
  return year === new Date(now).getFullYear() ? day : `${day} ${year}`
}
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/** Find: type, and go to an agent, a project, a machine, a screen or an action. */
export function findOf(ctx) {
  const node = dialogOf('find', 'Find')
  const line = el('div', { class: 'find-line' })
  const input = el('input', {
    class: 'find-in',
    attrs: {
      type: 'text',
      placeholder: 'Find anything',
      'aria-label': 'Find',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'found',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'go',
    },
  })
  const close = button('Close', {
    icon: 'close',
    kind: 'bare',
    label: 'Close',
    does: () => node.close(),
  })
  into(line, icon('search'), input, kbd('Esc'), close)
  const list = el('ul', {
    class: 'found',
    attrs: { id: 'found', role: 'listbox', 'aria-label': 'Results' },
  })
  const none = el('p', { class: 'empty', text: 'Nothing here is called that.' })
  const looked = el('p', { class: 'looked', attrs: { role: 'status' } })
  const more = el('button', { class: 'more', attrs: { type: 'button' } })
  // Reached with a key where it is longer than the screen: nothing in it may be.
  const body = el('div', {
    class: 'over-body',
    attrs: { tabindex: '0', role: 'group', 'aria-label': 'What was found' },
  })
  into(body, list, none, looked, more)
  into(node, line, body)

  let items = []
  /** What is on this page, and what was said before it. */
  let here = []
  let found = []
  let at = 0
  let shown = FIND_PAGE
  /** The look back through the conversation, and what it has come to. */
  let deep = null
  let far = null
  let due = 0

  /** What was found further back, under what is here. */
  const heard = (said) => {
    far = said
    const keys = new Set(here.map((one) => one.key))
    found = [...here, ...said.rows.filter((one) => !keys.has(one.key)).map(dated)]
    draw(false)
  }
  const dated = (one) => ({ ...one, group: dateSaid(one.at), does: () => ctx.openSaid(one) })
  const stop = () => {
    clearTimeout(due)
    deep?.stop()
    deep = null
    far = null
  }

  const draw = (scrolls = true) => {
    const rows = found.slice(0, shown)
    keyed(
      list,
      rows,
      (one) => one.key,
      () => {
        const item = el('li', { class: 'hit', attrs: { role: 'option' } })
        into(item, el('b'), el('span', { class: 'hit-said' }), el('span', { class: 'hit-group' }))
        item.addEventListener('click', () => {
          const key = item.getAttribute('data-key')
          choose(found.find((one) => one.key === key))
        })
        return item
      },
      (item, one) => {
        const on = rows[at]?.key === one.key
        item.id = `hit-${rows.indexOf(one)}`
        classOn(item, 'on', on)
        item.setAttribute('aria-selected', on ? 'true' : 'false')
        textIn(item.children[0], one.name)
        textIn(item.children[1], one.said)
        textIn(item.children[2], one.group)
      },
    )
    input.setAttribute('aria-activedescendant', rows.length === 0 ? '' : `hit-${at}`)
    none.hidden = rows.length > 0 || (far !== null && !far.done)
    textIn(looked, lookedSaid(far))
    looked.hidden = far === null
    const rest = found.length - shown
    more.hidden = rest <= 0 && (far === null || far.going || far.done)
    textIn(more, rest > 0 ? `Show ${rest} more` : far?.failed ? 'Try again' : 'Look further back')
    if (scrolls) list.children[at]?.scrollIntoView({ block: 'nearest' })
  }

  const search = () => {
    stop()
    here = findIn(items, input.value)
    found = here
    at = 0
    shown = FIND_PAGE
    const typed = input.value.trim()
    // Once the typing has stopped for a moment: every letter would be a search.
    if (typed !== '') due = setTimeout(() => (deep = ctx.deep(typed, heard)), DEEP_MS)
    draw()
  }

  const choose = (one) => {
    if (one === undefined) return
    node.close()
    one.does()
  }

  input.addEventListener('input', search)
  // Closed is nobody asking any more, however it was closed.
  node.addEventListener('close', stop)
  more.addEventListener('click', () => {
    if (found.length > shown) shown += FIND_PAGE
    else deep?.more()
    draw(false)
    input.focus()
  })
  input.addEventListener('keydown', (event) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (by !== 0) {
      event.preventDefault()
      at = Math.max(0, Math.min(Math.min(found.length, shown) - 1, at + by))
      draw()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(found[at])
    }
  })

  return {
    node,
    /** Open it, over everything there is to find now. */
    open() {
      if (node.open) return
      items = ctx.findable()
      input.value = ''
      node.showModal()
      search()
      input.focus()
    },
  }
}
