// Every document on every machine, the undecided first: what waits on a person
// is live, and what was decided is read when the screen is opened.

import { el, into, textIn } from '../dom.js'
import { machinesOf, storesDrawn } from '../machines.js'
import { docPath, docSections } from './docs.js'
import { listOf } from './list.js'
import { button } from './make.js'
import { machineNamed } from './place.js'
import { whySaid } from './words.js'

const empty = () => ({ documents: [], all: 0, waiting: 0, why: null, reading: false, read: false })

export function docsScreen(ctx, shell, bar) {
  into(shell.acts, bar.node)
  const list = listOf(ctx)
  list.node.classList.add('in-work')
  const more = button('', { does: () => readOn() })
  const quiet = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(shell.col, list.node, more, quiet)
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
    const answer = await ctx.ask('GET', docPath(machine, 'list', { from: String(from) }))
    mine.reading = false
    mine.read = true
    const body = answer.status === 200 ? answer.body : null
    mine.why = body === null ? 'unread' : body.why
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
          return `${said}: ${whySaid(one.why)}.`
        })
      textIn(quiet, [...bad, ...down].join(' '))
      quiet.hidden = bad.length + down.length === 0
    },
  }
}
