// Every document on the machine, the undecided first: what waits on a person
// is live, and what was decided is read when the screen is opened. Old ones
// that nothing follows from are closed several at a time, with one press.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { CLOSE_WORD, docPath, docSections, projectsUnder } from './docs.js'
import { askInTime, LATE } from './in-time.js'
import { listOf } from './list.js'
import { button } from './make.js'
import { HOME } from './place.js'
import { whySaid } from './words.js'
import { hostsOf, momentSaid } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

const empty = (of = '') => ({
  of,
  documents: [],
  scopes: [],
  all: 0,
  waiting: 0,
  why: null,
  reading: false,
  read: false,
})

export function docsScreen(ctx, shell, bar) {
  // Whose: every project's, one orchestrator's or one group's, kept in the address.
  const whose = el('select', { class: 'doc-whose', attrs: { 'aria-label': 'Whose documents' } })
  whose.addEventListener('change', () =>
    ctx.go({ ...ctx.place(), view: 'docs', task: null, at: whose.value }, 'push'),
  )
  into(shell.acts, whose, bar.node)
  const list = listOf(ctx)
  list.node.classList.add('in-work')
  const more = button('', { does: () => readOn() })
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
  into(shell.col, several.node, list.node, more, quiet, again)
  /** What the machine's list said. */
  let mine = empty()
  let was = null
  let view = null

  /** Ask the machine: from the start, or past what it said already. */
  async function read(from) {
    if (mine.reading) return
    const asked = mine
    mine.reading = true
    const about = { from: String(from), ...(mine.of === '' ? {} : { of: mine.of }) }
    const answer = await askInTime(ctx.ask, docPath('list', about))
    asked.reading = false
    // Another's was chosen meanwhile: this answer is not its.
    if (asked !== mine) return
    mine.read = true
    const body = answer.status === 200 ? answer.body : null
    mine.why = answer.late === true ? 'late' : body === null ? 'unread' : body.why
    if (mine.why === null) {
      mine.documents = from === 0 ? body.documents : [...mine.documents, ...body.documents]
      mine.all = body.all
      mine.waiting = body.waiting
      mine.scopes = body.scopes ?? []
    }
    ctx.paint()
  }

  /** How many the machine has that are not read yet. */
  const left = () => (mine.why === null ? Math.max(0, mine.all - mine.documents.length) : 0)

  function readOn() {
    if (left() > 0) void read(mine.documents.length)
  }

  /** Read again where what waits on a person moved. */
  function due(rows) {
    const waits = rows.filter((row) => row.kind === 'doc').map((row) => `${row.key}${row.doc.rev}`)
    const is = JSON.stringify(waits)
    if (is === was) return
    was = is
    void read(0)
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

  /** The choice of whose, the one project it was opened from among them where it was. */
  function whoseIn(at) {
    const options = [
      { id: '', name: 'Every project' },
      ...mine.scopes,
      ...(at.startsWith('p:') ? [{ id: at, name: at.slice(2) }] : []),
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
    update(next) {
      view = next
      const { store, rows, place, now } = view
      if (mine.of !== place.at) {
        mine = { ...empty(place.at), scopes: mine.scopes }
        was = null
      }
      if (store.had) due(rows)
      whoseIn(place.at)
      bar.update(place)
      const sections = docSections(
        mine.documents,
        rows,
        place,
        now,
        projectsUnder(mine.scopes, place.at),
      )
      const open = sections.find((one) => one.key === 'open')?.rows.length ?? 0
      const reading = !store.had || !mine.read
      textIn(
        shell.sub,
        open === 0 && reading ? '' : open === 0 ? 'Nothing to decide' : `${open} to decide`,
      )
      several.update(sections.find((one) => one.key === 'open')?.rows ?? [], now)
      list.update({
        sections,
        place,
        open: null,
        now,
        none: reading ? 'Loading documents…' : 'No agent has written a document yet.',
        reading,
      })
      const rest = left()
      more.hidden = rest === 0
      textIn(more.querySelector('.btn-words'), `Show ${rest} more`)
      const said = 'The documents could not be read'
      const bad =
        mine.why === null
          ? ''
          : mine.why === 'late'
            ? `${said}: ${LATE}`
            : `${said}: ${whySaid(mine.why)}.`
      textIn(quiet, bad)
      quiet.hidden = bad === ''
      again.hidden = bad === ''
    },
  }
}
