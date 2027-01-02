// Every document on the machine by the day it was written, each a small preview (`doc-tile.js`): a
// project's, an orchestrator's or all of them. What waits on a person is marked, and live. Old ones
// that nothing follows from are closed several at a time, with one press.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { projectsOf } from '../store.js'
import { byDay, tilesOf } from './doc-tile.js'
import { CLOSE_WORD, docSections, projectsUnder } from './docs.js'
import { docsHeld, docsLeft, readDocsList } from './docs-list.js'
import { LATE } from './in-time.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { docIdOf, HOME, machineOf } from './place.js'
import { whySaid } from './words.js'
import { hostsOf, momentSaid } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** How long after the last key a search is asked for. */
const TYPED_MS = 250

/** What the list is narrowed to, a press each (`src/documents.ts`'s `DOCUMENT_ONLY`). */
const ONLY = [
  ['all', 'All'],
  ['decide', 'To decide'],
  ['text', 'Text'],
  ['pictures', 'Pictures'],
  ['tables', 'Tables'],
  ['pages', 'Pages'],
  ['videos', 'Videos'],
]

export function docsScreen(ctx, shell) {
  void sheetRead('docs-view-sheet', 'docs-view.css')
  // A document's small preview is its own page, made small.
  void sheetRead('doc-page-sheet', 'doc-page.css')
  // Whose: every project's, one orchestrator's or group's, or one project's, kept in the address.
  const whose = el('select', { class: 'doc-whose', attrs: { 'aria-label': 'Whose documents' } })
  whose.addEventListener('change', () =>
    ctx.go({ ...ctx.place(), view: 'docs', task: null, at: whose.value }, 'push'),
  )
  into(shell.acts, whose)
  let only = 'all'
  const chips = el('div', {
    class: 'doc-only',
    attrs: { role: 'group', 'aria-label': 'Which documents' },
  })
  for (const [key, word] of ONLY) {
    const chip = button(word, {
      does: () => {
        only = key
        was = null
        ctx.paint()
      },
    })
    chip.tadeOnly = key
    chips.append(chip)
  }
  // By title, name, task and what was said of it, over every one the machine has (`web-documents.ts`).
  const find = el('input', {
    class: 'doc-find',
    attrs: {
      type: 'search',
      maxlength: '200',
      'aria-label': 'Search documents',
      placeholder: 'Search documents',
    },
  })
  let q = ''
  let typing
  find.addEventListener('input', () => {
    clearTimeout(typing)
    typing = setTimeout(() => {
      if (find.value.trim() === q) return
      q = find.value.trim()
      ctx.paint()
    }, TYPED_MS)
  })
  const days = el('div', { class: 'doc-days' })
  const tiles = tilesOf(ctx, shell.scroll)
  shell.col.classList.add('is-wide')
  const more = button('', {
    does: () => void readDocsList(ctx, { of: list().of, only, q, on: true }),
  })
  const quiet = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const several = severalOf()
  into(shell.acts, several.toggle)
  // A list that could not be read is asked again on a press, never waited on for ever.
  const again = button('Try again', {
    does: () => {
      was = null
      ctx.paint()
    },
  })
  into(
    shell.col,
    into(el('div', { class: 'doc-narrow' }), chips, find),
    several.node,
    days,
    more,
    quiet,
    again,
  )
  let was = null
  const list = () => docsHeld()

  /** Read again where what waits on a person moved. */
  function due(rows, of) {
    const waits = rows.filter((row) => row.kind === 'doc').map((row) => `${row.key}${row.doc.rev}`)
    const is = JSON.stringify([machineOf(ctx), waits, of, only, q])
    if (is === was) return
    was = is
    void readDocsList(ctx, { of, only, q })
  }

  /** Choosing several undecided ones and closing them at once, by the same press one at a time. */
  function severalOf() {
    const toggle = button('Close several', { does: () => opens(!isOpen) })
    const node = el('section', { class: 'doc-several', attrs: { 'aria-label': 'Close several' } })
    const group = el('fieldset', { class: 'picks' })
    const legend = el('legend', { text: 'Nothing follows from the ones you tick' })
    const boxes = el('div')
    into(group, legend, boxes)
    const line = el('div', { class: 'row-btn' })
    const all = button('Tick all', { does: () => tickAll() })
    const close = button(CLOSE_WORD, { kind: 'main', does: () => void closeTicked() })
    const cancel = button('Cancel', { does: () => opens(false) })
    into(line, close, all, cancel)
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    into(node, group, line, came)
    let isOpen = false
    let rows = []
    let sending = false
    const ticked = new Set()

    function opens(to) {
      isOpen = to
      toggle.setAttribute('aria-expanded', to ? 'true' : 'false')
      if (!to) ticked.clear()
      ctx.paint()
    }

    function tickAll() {
      const every = rows.every((row) => ticked.has(row.key))
      for (const row of rows) {
        if (every) ticked.delete(row.key)
        else ticked.add(row.key)
      }
      ctx.paint()
    }

    const say = (words, ok) => {
      textIn(came, words)
      classOn(came, 'is-bad', !ok)
      came.hidden = words === ''
    }

    /** Close every ticked one by its own press. */
    async function closeTicked() {
      const chosen = rows.filter((row) => ticked.has(row.key))
      if (chosen.length === 0 || sending) return
      sending = true
      say(`Closing ${chosen.length}…`, true)
      ctx.paint()
      const hosts = hostsOf(ctx.store(), HOME)
      const hostOf = (row) => hosts.find((one) => one.project === row.project) ?? null
      let closed = 0
      const not = []
      for (const row of chosen) {
        const host = hostOf(row)
        if (host === null) {
          not.push(`${row.name}: ${row.project} is not open now`)
          continue
        }
        const can = standingOn(host, 'decide', ctx.session())
        if (can.kind !== 'yes') {
          not.push(`${row.name}: ${can.why}`)
          continue
        }
        const decision = { doc: row.doc, decision: 'nothing', said: '' }
        const got = await pressOn(ctx, host, 'decide', decision, keyOf())
        if (got.ok) closed += 1
        else not.push(`${row.name}: ${got.said.replace(/\.$/, '')}`)
        ticked.delete(row.key)
      }
      sending = false
      const parts = []
      if (closed > 0) parts.push(`Closed ${closed}.`)
      if (not.length > 0) parts.push(`Not closed: ${not.join('; ')}.`)
      say(parts.join(' '), not.length === 0)
      // What was closed here is read again, so it moves to what was decided.
      was = null
      if (not.length === 0 && ticked.size === 0) isOpen = false
      ctx.paint()
    }

    return {
      toggle,
      node,
      update(open, now) {
        rows = open
        for (const key of [...ticked]) if (!rows.some((row) => row.key === key)) ticked.delete(key)
        toggle.hidden = rows.length < 2 && !isOpen
        classOn(toggle, 'is-on', isOpen)
        node.hidden = !isOpen && came.hidden
        group.hidden = !isOpen
        line.hidden = !isOpen
        keyed(
          boxes,
          rows,
          (row) => row.key,
          () => {
            const label = el('label', { class: 'pick' })
            const box = el('input', { attrs: { type: 'checkbox' } })
            box.addEventListener('change', () => {
              const key = label.getAttribute('data-key')
              if (box.checked) ticked.add(key)
              else ticked.delete(key)
              ctx.paint()
            })
            into(label, box, el('span', { class: 'pick-name' }), el('span', { class: 'pick-said' }))
            return label
          },
          (label, row) => {
            const [box, name, said] = label.children
            label.setAttribute('data-key', row.key)
            box.checked = ticked.has(row.key)
            textIn(name, row.name)
            textIn(said, `${row.project}, ${momentSaid(row.doc.at, now)}`)
          },
        )
        const n = rows.filter((row) => ticked.has(row.key)).length
        textIn(
          close.querySelector('.btn-words'),
          n === 0 ? CLOSE_WORD : `Close ${n}, nothing to do`,
        )
        close.disabled = n === 0 || sending
        textIn(
          all.querySelector('.btn-words'),
          rows.length > 0 && rows.every((row) => ticked.has(row.key)) ? 'Untick all' : 'Tick all',
        )
      },
    }
  }

  /** The choice of whose: all, each orchestrator's and group's, then each project's. */
  function whoseIn(at, scopes, store) {
    const names = projectsOf(store).map((one) => one.name)
    // One that was closed meanwhile is still the one that is open.
    if (at.startsWith('p:') && !names.includes(at.slice(2))) names.push(at.slice(2))
    const options = [
      { id: '', name: 'All projects' },
      ...scopes,
      ...names.map((name) => ({ id: `p:${name}`, name })),
    ]
    keyed(
      whose,
      options,
      (one) => one.id,
      () => el('option'),
      (option, one) => {
        option.setAttribute('value', one.id)
        textIn(option, one.name)
      },
    )
    whose.value = at
    whose.hidden = options.length < 2
  }

  return {
    node: shell.node,
    title: shell.title,
    update({ store, rows, place, now }) {
      if (store.had) due(rows, place.at)
      const held = list()
      const mine =
        held.on === machineOf(ctx) && held.of === place.at && held.only === only && held.q === q
          ? held
          : { ...held, documents: [], all: 0, waiting: 0, why: null, read: false }
      whoseIn(place.at, held.scopes, store)
      const projects = projectsUnder(held.scopes, place.at)
      const open =
        docSections(mine.documents, rows, HOME, now, projects).find((one) => one.key === 'open')
          ?.rows ?? []
      const waits = new Set(rows.filter((row) => row.kind === 'doc').map((row) => row.id))
      const reading = !store.had || !mine.read
      const shown = mine.documents
      const asks = mine.read ? mine.waiting : 0
      textIn(shell.sub, reading ? '' : asks === 0 ? 'Nothing to decide' : `${asks} to decide`)
      for (const chip of chips.children) {
        const on = chip.tadeOnly === only
        classOn(chip, 'is-on', on)
        chip.setAttribute('aria-pressed', String(on))
        if (chip.tadeOnly === 'decide')
          textIn(chip.querySelector('.btn-words'), asks === 0 ? 'To decide' : `To decide ${asks}`)
      }
      several.update(open, now)
      const rest = mine.read ? docsLeft() : 0
      const groups = byDay(shown, now)
      keyed(
        days,
        groups,
        (day) => day.key,
        () =>
          into(
            el('section', { class: 'doc-day' }),
            into(el('h3'), el('span'), el('span', { class: 'td-n' })),
            el('div', { class: 'doc-tiles' }),
          ),
        (node, day) => {
          const [head, grid] = node.children
          textIn(head.firstChild, day.key)
          // The last day may go on in what is not read yet: it has no count until it is.
          textIn(head.lastChild, rest > 0 && day === groups.at(-1) ? '' : day.documents.length)
          keyed(
            grid,
            day.documents,
            (doc) => docIdOf(doc.task, doc.name),
            tiles.make,
            (tile, doc) =>
              tiles.fill(tile, doc, {
                at: place.at,
                waits: waits.has(docIdOf(doc.task, doc.name)),
              }),
          )
        },
      )
      more.hidden = rest === 0
      textIn(more.querySelector('.btn-words'), `Show more, ${rest} left`)
      const said = 'The documents could not be read'
      const bad =
        mine.why === null ? '' : `${said}: ${mine.why === 'late' ? LATE : `${whySaid(mine.why)}.`}`
      const none =
        q !== ''
          ? `Nothing matches “${q}”.`
          : only === 'all'
            ? 'No document has been written yet.'
            : 'None of this kind.'
      textIn(quiet, bad || (shown.length > 0 ? '' : reading ? 'Loading documents…' : none))
      quiet.hidden = quiet.textContent === ''
      again.hidden = bad === ''
    },
  }
}
