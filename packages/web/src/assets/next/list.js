// The middle column: rows in sections, each row a real link to its own place,
// so it opens in a new tab and a screen reader reads a list. Patched in place,
// never rebuilt, so a row under a thumb or with the focus stays the same row.
//
// A section that starts closed draws its rows only once it is opened, so a
// hundred finished tasks cost nothing until somebody asks for them.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { cardQueue, deadlineOf, deadlineSaid, itemIdOf } from './inbox.js'
import { markIn, markOf } from './make.js'
import { pathOf } from './place.js'
import { agoSaid } from './words.js'

/**
 * The list, drawn into `node`. `go` opens a place; `more` is a section's own link.
 * With `card`, it is the Inbox's: a row that waits on you puts it on the card
 * (`inbox-card.js`), where its answers are, rather than beside the row.
 */
export function listOf(ctx, opts = {}) {
  const carded = opts.card === true
  const node = el('div', { class: 'rows', attrs: { tabindex: '-1' } })
  const held = el('div', { class: 'secs' })
  const none = el('p', { class: 'empty' })
  // Said above the folded Running group: nothing needing you is the news.
  into(node, none, held)
  /** Which sections were opened or closed by a press, by their keys. */
  const pressed = new Map()
  let drawn = null

  function sectionNode() {
    const one = el('section', { class: 'sec' })
    const head = el('div', { class: 'grp' })
    const fold = el('button', { class: 'grp-fold', attrs: { type: 'button' } })
    into(
      fold,
      icon('chevron'),
      el('span', { class: 'grp-word' }),
      el('span', { class: 'grp-n' }),
      el('span', { class: 'grp-new' }),
    )
    fold.addEventListener('click', () => {
      const key = one.getAttribute('data-key')
      pressed.set(key, fold.getAttribute('aria-expanded') !== 'true')
      draw()
    })
    into(head, fold)
    const list = el('ol', { class: 'grp-rows' })
    const rest = el('button', { class: 'more grp-rest', attrs: { type: 'button' } })
    rest.addEventListener('click', () => {
      const key = `${one.getAttribute('data-key')}:rest`
      pressed.set(key, pressed.get(key) !== true)
      draw()
    })
    into(one, head, list, rest)
    return one
  }

  function sectionIn(one, section) {
    const [head, list, rest] = one.children
    const fold = head.firstChild
    const open = pressed.get(section.key) ?? section.open
    const restOpen = pressed.get(`${section.key}:rest`) === true
    const over = section.rest ?? []
    classOn(one, 'is-closed', !open)
    classOn(one, 'is-project', section.project === true)
    textIn(fold.children[1], section.word)
    textIn(fold.children[2], String(section.rows.length + over.length))
    // What came since: counted here, at the foot of the group, never pushed in above.
    const fresh = section.fresh ?? 0
    textIn(fold.children[3], fresh === 0 ? '' : `${fresh} new`)
    fold.setAttribute('aria-expanded', open ? 'true' : 'false')
    rest.hidden = !open || over.length === 0
    textIn(rest, restOpen ? 'Hide what is running' : `Show ${over.length} running`)
    const shown = open ? [...section.rows, ...(restOpen ? over : [])] : []
    keyed(
      list,
      shown,
      (row) => row.key,
      rowNode,
      (item, row) => rowIn(item, row, section),
    )
  }

  function rowNode() {
    const item = el('li')
    const link = el('a', { class: 'row' })
    const first = el('span', { class: 'row-1' })
    // Another machine's item wears its tile (`thereRows`); this machine's wears none.
    const tile = el('span', { class: 'row-machine', attrs: { 'aria-hidden': 'true' } })
    tile.hidden = true
    into(first, tile, el('b'), el('span', { class: 'pj' }))
    into(
      link,
      markOf('off'),
      first,
      el('span', { class: 't' }),
      el('span', { class: 's' }),
      // How long is left to answer, where its harness gives up by itself.
      el('span', { class: 'dl' }),
    )
    // Beside the link, never in it: one press that answers the row (`rowPressOf`).
    const press = el('button', { class: 'row-press', attrs: { type: 'button' } })
    press.addEventListener('click', () => item.tadePress?.())
    // Or its answers, each a press of its own, under its line (`choices`).
    const choices = el('div', { class: 'row-choices', attrs: { role: 'group' } })
    choices.hidden = true
    item.append(link, press, choices)
    return item
  }

  function choicesIn(node, row, list) {
    node.hidden = list === null
    if (list === null) return
    node.setAttribute('aria-label', `Answers: ${row.name}`)
    keyed(
      node,
      list.map((one, at) => ({ ...one, at })),
      (one) => `${one.at}:${one.word}`,
      () => {
        const one = el('button', { class: 'btn', attrs: { type: 'button' } })
        one.addEventListener('click', () => one.tadePress?.())
        return one
      },
      (one, choice) => {
        one.tadePress = choice.does
        classOn(one, 'main', choice.main === true)
        textIn(one, choice.word)
      },
    )
  }

  function rowIn(item, row, section) {
    const [link, press, choices] = item.children
    const [mark, first, time, said, deadline] = link.children
    // Filed under stuck, so it holds still rather than spinning (`inboxGroupOf`).
    markIn(mark, row.group === 'work' && row.task?.stalled === true ? 'stall' : row.group)
    const [tile, name, pj] = first.children
    textIn(tile, row.mono ?? '')
    tile.hidden = !row.mono
    textIn(name, row.name)
    // Under a project's own heading the project is said already. The persona
    // it was told as is a quiet word beside it (`TaskFile.persona`).
    const persona = row.task?.persona ?? ''
    // Another machine's item wears its machine: the Inbox is every machine's.
    const project = section.project ? '' : row.project
    const where = row.machine ? (project ? `${project} · ${row.machine}` : row.machine) : project
    textIn(pj, where && persona ? `${where} · ${persona}` : where || persona)
    textIn(time, agoSaid(row.at, drawn.now))
    textIn(said, row.what)
    const due = deadlineOf(row, drawn.now)
    textIn(deadline, deadlineSaid(due))
    deadline.hidden = due === null
    classOn(deadline, 'is-gone', due?.lapsed === true)
    classOn(link, 'is-need', row.group === 'need')
    const onCard = drawn.card.has(row.key)
    const one = onCard ? null : (ctx.rowPress?.(row, drawn.now) ?? null)
    // Said whole only where its row allows it; any other command is a line of it, cut.
    classOn(link, 'is-command', one?.word === 'Allow')
    classOn(link, 'is-new', row.fresh === true)
    const answers = one?.choices ?? null
    press.hidden = one === null || answers !== null
    item.tadePress = one?.does
    textIn(press, one?.word ?? '')
    if (one !== null) press.setAttribute('aria-label', `${one.word}: ${row.name}`)
    classOn(item, 'has-press', one !== null && answers === null)
    classOn(item, 'has-choices', answers !== null)
    choicesIn(choices, row, answers)
    const on = row.key === drawn.open
    classOn(link, 'on', on)
    if (on) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
    const href = pathOf(
      onCard
        ? { ...drawn.place, task: null, item: itemIdOf(row) }
        : row.tree === undefined
          ? { ...drawn.place, task: row.id }
          : { ...drawn.place, ...row.tree },
    )
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
  }

  function draw() {
    if (drawn === null) return
    keyed(held, drawn.sections, (one) => one.key, sectionNode, sectionIn)
    none.hidden = drawn.sections.some((one) => one.key !== 'running')
    textIn(none, drawn.none)
  }

  return {
    node,
    /** `{ sections, place, open, now, none }`: what to draw and how the empty list reads. */
    update(view) {
      const card = new Set(carded ? cardQueue(view.sections).map((row) => row.key) : [])
      drawn = { ...view, card }
      draw()
    },
    /** Move the focus a row up or down, from the one that has it or the one open. */
    move(by) {
      const links = [...node.querySelectorAll('a.row[href]')]
      if (links.length === 0) return
      const at = links.indexOf(document.activeElement)
      const from = at !== -1 ? at : links.findIndex((one) => one.classList.contains('on'))
      const to = links[Math.max(0, Math.min(links.length - 1, from === -1 ? 0 : from + by))]
      to.focus({ preventScroll: true })
      to.scrollIntoView({ block: 'nearest' })
      ctx.peek(to)
    },
  }
}
