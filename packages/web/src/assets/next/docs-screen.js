// Every document on every machine, the undecided first: what waits on a person
// is live, and what was decided is read when the screen is opened. Old ones
// that nothing follows from are closed several at a time, with one press.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { machinesOf, storesDrawn } from '../machines.js'
import { docPath, docSections } from './docs.js'
import { CLOSE_WORD } from './docs-pane.js'
import { handedFrom, handSaid, handTo } from './hand.js'
import { handLineOf } from './hand-line.js'
import { askInTime, LATE } from './in-time.js'
import { listOf } from './list.js'
import { button } from './make.js'
import { HOME, machineNamed } from './place.js'
import { whySaid } from './words.js'
import { hostsOf, momentSaid } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** Where what is handed to Tade from this list is remembered. */
const HANDED = 'docs:several'

const empty = () => ({ documents: [], all: 0, waiting: 0, why: null, reading: false, read: false })

export function docsScreen(ctx, shell, bar) {
  into(shell.acts, bar.node)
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
  /** What each machine's list said, by machine. */
  const held = new Map()
  let was = null
  let view = null

  /** Ask one machine: from the start, or past what it said already. */
  async function read(machine, from) {
    const mine = held.get(machine) ?? empty()
    if (mine.reading) return
    held.set(machine, mine)
    mine.reading = true
    const answer = await askInTime(ctx.ask, docPath(machine, 'list', { from: String(from) }))
    mine.reading = false
    mine.read = true
    const body = answer.status === 200 ? answer.body : null
    mine.why = answer.late === true ? 'late' : body === null ? 'unread' : body.why
    if (mine.why === null) {
      mine.documents = from === 0 ? body.documents : [...mine.documents, ...body.documents]
      mine.all = body.all
      mine.waiting = body.waiting
    }
    ctx.paint()
  }

  const left = () =>
    [...held].filter(([, one]) => one.why === null && one.documents.length < one.all)

  function readOn() {
    for (const [machine, one] of left()) void read(machine, one.documents.length)
  }

  /** Read again where a machine came or went, or what waits on a person moved. */
  function due(rows) {
    const up = storesDrawn(ctx.store(), null)
      .filter((one) => one.up)
      .map((one) => one.machine)
    const waits = rows.filter((row) => row.kind === 'doc').map((row) => `${row.key}${row.doc.rev}`)
    const is = JSON.stringify([up, waits])
    if (is === was) return
    was = is
    for (const machine of [...held.keys()]) if (!up.includes(machine)) held.delete(machine)
    for (const machine of up) void read(machine, 0)
  }

  /**
   * Choosing several undecided ones and closing them at once: those here by the
   * same press one at a time, those another machine holds in one message to Tade.
   */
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
    const handed = handLineOf(ctx)
    into(node, group, line, came, handed.node)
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

    /** Close every ticked one: here by its own press, elsewhere by asking Tade once. */
    async function closeTicked() {
      const chosen = rows.filter((row) => ticked.has(row.key))
      if (chosen.length === 0 || sending) return
      sending = true
      say(`Closing ${chosen.length}…`, true)
      ctx.paint()
      const hosts = hostsOf(ctx.store(), HOME)
      const hostOf = (row) =>
        hosts.find((one) => one.machine === row.machine && one.project === row.project) ?? null
      let closed = 0
      const not = []
      const there = new Map()
      for (const row of chosen) {
        const host = hostOf(row)
        if (host === null) {
          not.push(`${row.name}: ${row.project} is not open there now`)
          continue
        }
        if (row.machine !== '') {
          there.set(row.machine, [...(there.get(row.machine) ?? []), row])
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
      const asked = []
      for (const [machine, mine] of there) {
        const names = mine.map((row) => `${row.name} by ${row.doc.task}`).join(', ')
        const want = `close these documents, as nothing is to be done about them: ${names}`
        const got = handTo(handSaid({ machine, want }))
        if (got.key === null) not.push(`those on ${machine}: ${got.said.replace(/\.$/, '')}`)
        else {
          handedFrom(HANDED, got.key)
          asked.push(`${mine.length} on ${machine}`)
          for (const row of mine) ticked.delete(row.key)
        }
      }
      sending = false
      const parts = []
      if (closed > 0) parts.push(`Closed ${closed}.`)
      if (asked.length > 0) parts.push(`Asked Tade to close ${asked.join(' and ')}.`)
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
        node.hidden = !isOpen && came.hidden && handed.node.hidden
        group.hidden = !isOpen
        line.hidden = !isOpen
        handed.update(HANDED)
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
            const on = row.machine === '' ? '' : ` on ${machineNamed(row.machine)}`
            textIn(said, `${row.project}${on}, ${momentSaid(row.doc.at, now)}`)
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

  return {
    node: shell.node,
    title: shell.title,
    update(next) {
      view = next
      const { store, rows, place, now } = view
      if (store.had) due(rows)
      bar.update(place)
      const sections = docSections(held, rows, place, now)
      const open = sections.find((one) => one.key === 'open')?.rows.length ?? 0
      const lists = [...held.values()]
      const reading = !store.had || lists.some((one) => !one.read)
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
        none: reading ? 'Reading…' : 'No agent has written a document yet.',
      })
      const rest = left().reduce((sum, [, one]) => sum + one.all - one.documents.length, 0)
      more.hidden = rest === 0
      textIn(more.querySelector('.btn-words'), `Show ${rest} more`)
      const down = machinesOf(store)
        .filter((one) => one.state !== 'up')
        .map((one) => `${one.name} is not answering, so its documents are not here.`)
      const bad = [...held]
        .filter(([, one]) => one.why !== null)
        .map(([machine, one]) => {
          const said = `The documents on ${machineNamed(machine)} could not be read`
          return one.why === 'late' ? `${said}: ${LATE}` : `${said}: ${whySaid(one.why)}.`
        })
      textIn(quiet, [...bad, ...down].join(' '))
      quiet.hidden = bad.length + down.length === 0
      again.hidden = bad.length === 0
    },
  }
}
