// The page of one piece of queued work: where it stands in one line, what it waits for and how
// each of those is going, what its agent will be told, what waits on it, and the facts that mean
// something before a start. Its name and its presses are the pane's head (`pane.js`).
//
// `queuedView` is pure — a row and every other row in, words and lists out — and held by
// `test/desk-queued-page.test.ts`. `queuedPart` draws it, patched in place on every paint, so a
// task it waits for is seen to work and to finish while the page is open.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { originSaid, queueSaid } from '../glyphs.js'
import { markdownIn } from '../markdown.js'
import { standing } from './acts.js'
import { nameOf, rowMark } from './folds.js'
import { askInTime } from './in-time.js'
import { button, markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'
import { plainPath } from './plain.js'
import { agoSaid, capital } from './words.js'
import { hostsOf, momentSaid, queueView } from './work.js'

const timeOf = (at) => (typeof at === 'string' ? Date.parse(at) : Number.NaN)
const tasks = (n) => `${n} task${n === 1 ? '' : 's'}`

/** The rows of a list before its finished ones are one line that opens. */
export const WAITS_SHOWN = 4
/** What it will be told is folded past this many characters, or lines. */
const TOLD_LONG = 420
const TOLD_LINES = 8

/** The labels a machine is given by itself, in words; any other is somebody's own, as written. */
const LABELS = {
  'os-macos': 'macOS',
  'os-linux': 'Linux',
  'os-windows': 'Windows',
  xcode: 'Xcode',
}
const labelSaid = (label) => LABELS[label] ?? label

/** Whether a wait is over: what the queue says first, then when it finished, then its own row. */
function isMet(one, state, row) {
  if (state.kind === 'waiting') return !state.on.includes(one.task)
  if (state.kind === 'held' && state.on === one.task) return false
  if (one.finishedAt !== undefined) return one.finishedAt !== null
  return row?.group === 'done'
}

/** Every wait of a queued row, those the queue says and nobody wrote down included. */
function waitsOf(queued) {
  const written = queued.waitsOn ?? []
  const on = queued.state.kind === 'waiting' ? queued.state.on : []
  const more = on.filter((task) => !written.some((one) => one.task === task))
  return [...written, ...more.map((task) => ({ task, why: null }))]
}

/**
 * Where a queued row stands, in one line that is true of all of it: how many it still waits for,
 * out of how many, never `next` while anything holds it. `stands` is the queue's own sentence for
 * work that is ready (`queueView`).
 */
export function standsSaid(row, now, stands = '', byId = new Map()) {
  const { state } = row.queued
  if (row.starting) return row.what
  switch (state.kind) {
    case 'waiting': {
      const all = waitsOf(row.queued).length
      const open = state.on.length
      if ((state.approval ?? []).length === open && open > 0)
        return open === 1 ? 'Waits for your approval' : `Waits for your approval of ${open}`
      return open < all ? `Waits for ${open} of ${all}` : `Waits for ${tasks(open)}`
    }
    case 'held': {
      // The name of a tool for agents is no use to a person reading why.
      const because = state.because.replace(/\s*\(tade_\w+ [^)]*\)$/, '')
      // What failed by the name its row under this has, not the name it is filed under.
      const name = byId.get(state.on)?.name
      const said = name === undefined ? because : because.replaceAll(state.on, name)
      return `Held: ${said.replaceAll(`${row.project}/`, '')}`
    }
    case 'scheduled':
      return `Starts at ${momentSaid(state.at, now)}`
    case 'paused':
      if (state.parked) return 'Parked: it starts only once you put it back'
      return state.all === true
        ? 'Paused with the whole queue'
        : 'Paused: it starts only once you resume it'
    case 'ready':
      return stands === '' ? 'Ready to start' : stands
    default:
      return capital(queueSaid(state, (at) => momentSaid(at, now)))
  }
}

/** One other task as a line of a list: how it is going, in its mark and in words. */
function lineOf(id, row, about) {
  const { met, project, now, byId, wait, approval, there } = about
  const far = id.includes(':')
  const own = far ? id.slice(id.indexOf(':') + 1) : id
  const from = own.slice(0, own.indexOf('/'))
  const base = {
    key: id,
    name: row?.name ?? nameOf(own),
    project: from === project ? '' : from,
    why: wait?.why?.words ?? '',
    met,
    task: row !== undefined && !far ? id : null,
  }
  if (met) {
    const at = Number.isNaN(timeOf(wait?.finishedAt)) ? null : timeOf(wait.finishedAt)
    const ago = agoSaid(at, now)
    return {
      ...base,
      mark: 'done',
      now: ago === '' ? 'Finished' : ago === 'now' ? 'Finished just now' : `Finished ${ago} ago`,
    }
  }
  if (approval) return { ...base, mark: 'need', now: 'Finished, and waits for you to approve it' }
  if (far) {
    const on = id.slice(0, id.indexOf(':'))
    const heard = there.find((one) => one.machine === on)
    const last =
      heard === undefined
        ? ''
        : heard.silentDays !== null
          ? `, not heard from in ${heard.silentDays} days`
          : heard.heardAt === null
            ? ', not heard from yet'
            : `, last heard ${shortClockOf(heard.heardAt)}`
    return { ...base, mark: 'queue', now: `On ${on}${last}` }
  }
  if (row === undefined) return { ...base, mark: 'off', now: 'Not here: it may not be made yet' }
  const mark = rowMark(row)
  if (row.queued) return { ...base, mark, now: standsSaid(row, now, '', byId) }
  if (row.group === 'fail') return { ...base, mark, now: `Failed: ${row.what}` }
  return { ...base, mark, now: row.what }
}

/** The facts that mean something before a start, each only where it is known. */
function factsOf(row, now) {
  const { task, queued } = row
  const list = []
  const add = (name, said) => {
    if (said) list.push({ name, said })
  }
  if (task?.origin) {
    const ago = agoSaid(Number.isNaN(timeOf(task.createdAt)) ? null : timeOf(task.createdAt), now)
    const when = ago === '' ? '' : ago === 'now' ? ', just now' : `, ${ago} ago`
    add('Asked by', `${originSaid(task.origin)}${when}`)
  }
  if (queued.runs) {
    // The route's name for where it comes from says nothing a person picks a model by.
    const model = queued.runs.model.slice(queued.runs.model.lastIndexOf('/') + 1)
    add('Model', model)
    add('Size', capital(queued.runs.size ?? ''))
  }
  add('Needs', (queued.needs ?? []).map(labelSaid).join(', '))
  if (queued.notBefore && queued.state.kind !== 'scheduled')
    add('Not before', momentSaid(queued.notBefore, now))
  add('Told as', task?.persona ?? '')
  return list
}

/** Everything the page says about one queued row. `rows` is every row there is (`everyRow`). */
export function queuedView(row, rows, now, stands = '') {
  const { state } = row.queued
  const byId = new Map(
    rows.filter((one) => one.kind === 'task' || one.kind === 'queue').map((one) => [one.id, one]),
  )
  const approval = state.approval ?? []
  const waits = waitsOf(row.queued).flatMap((wait) => {
    const other = byId.get(wait.task)
    const line = lineOf(wait.task, other, {
      met: isMet(wait, state, other),
      project: row.project,
      now,
      byId,
      wait,
      approval: approval.includes(wait.task),
      there: state.there ?? [],
    })
    // What is to be approved is a document: a way to it, under the task that wrote it.
    const docs = approval.includes(wait.task)
      ? rows.filter((one) => one.kind === 'doc' && one.doc.task === wait.task)
      : []
    return [
      line,
      ...docs.map((doc) => ({
        key: doc.id,
        name: doc.name,
        project: '',
        why: '',
        met: false,
        task: doc.id,
        mark: 'need',
        now: 'Read it, and approve it there',
      })),
    ]
  })
  const next = rows
    .filter((one) => one.queued && one.id !== row.id)
    .sort((a, b) => a.queued.place - b.queued.place)
    .flatMap((one) => {
      const wait = waitsOf(one.queued).find((each) => each.task === row.id)
      if (wait === undefined) return []
      const about = { met: false, project: row.project, now, byId, wait, there: [] }
      return [lineOf(one.id, one, about)]
    })
  return {
    mark: state.kind === 'held' ? 'need' : rowMark(row),
    stands: standsSaid(row, now, stands, byId),
    open: waits.filter((one) => !one.met),
    done: waits.filter((one) => one.met),
    next,
    facts: factsOf(row, now),
  }
}

/**
 * The chain a row is in, for the drawing over the list: what it waits on however far back, and
 * what waits on it. Null where that is one step each way, which the lists say already.
 */
export function chainIn(row, view, chainsOf) {
  const items = [...view.items, ...view.aside]
  const byId = new Map(items.map((one) => [one.row.id, one]))
  const waits = items.flatMap((one) =>
    waitsOf(one.row.queued).map((wait) => ({ from: wait.task, to: one.row.id })),
  )
  const reach = (from, to) => {
    const seen = new Set([row.id])
    const left = [row.id]
    while (left.length > 0) {
      const at = left.pop()
      for (const one of waits)
        if (one[from] === at && !seen.has(one[to])) {
          seen.add(one[to])
          left.push(one[to])
        }
    }
    return seen
  }
  const kept = new Set([...reach('to', 'from'), ...reach('from', 'to')])
  // Only this chain's own waits: what else its neighbours wait for is on their pages.
  const mine = [...kept].flatMap((id) => {
    const item = byId.get(id)
    if (item === undefined) return []
    const { queued } = item.row
    const state =
      queued.state.kind === 'waiting'
        ? { ...queued.state, on: queued.state.on.filter((one) => kept.has(one)) }
        : queued.state
    const waitsOn = (queued.waitsOn ?? []).filter((one) => kept.has(one.task))
    return [{ ...item, row: { ...item.row, queued: { ...queued, state, waitsOn } } }]
  })
  const drawn = chainsOf({ ...view, items: mine, aside: [] }, view.rows)
  const chain = drawn.chains.find((one) => one.boxes.some((box) => box.id === row.id))
  if (chain === undefined || chain.steps.columns.length < 3) return null
  return {
    chains: [{ ...chain, boxes: chain.boxes.map((box) => ({ ...box, here: box.id === row.id })) }],
    loose: [],
    because: [],
  }
}

/* ── the page ─────────────────────────────────────────────────────────────── */

const isLong = (words) => words.length > TOLD_LONG || words.split('\n').length > TOLD_LINES

/** A titled card of rows, as a group of Settings is. */
function section(title, ...inside) {
  const node = el('section', { class: 'set-sec' })
  return into(node, el('h3', { class: 'set-sec-title', text: title }), ...inside)
}

export function queuedPart(ctx) {
  const mark = markOf('queue')
  const stands = el('b')
  const off = el('p', { class: 'quiet' })
  const top = into(
    el('div', { class: 'qp-top' }),
    into(el('p', { class: 'qp-stands' }), mark, stands),
    off,
  )

  const openList = el('div', { class: 'set-groups' })
  const doneList = el('div', { class: 'set-groups' })
  const doneSaid = el('summary')
  const doneFold = into(el('details', { class: 'qp-done' }), doneSaid)
  const chainOff = el('p', { class: 'quiet' })
  chainOff.hidden = true
  const chain = section('The chain it is in', chainOff)
  chain.classList.add('qp-chain')
  chain.hidden = true
  const waits = section('Waits for', openList, doneFold)

  const told = el('div', { class: 'qp-told ui-md', attrs: { id: 'qp-told' } })
  const toldWhy = el('p', { class: 'quiet' })
  const again = button('Try again', { does: () => void read() })
  const more = el('button', {
    class: 'more',
    attrs: { type: 'button', 'aria-controls': 'qp-told', 'aria-expanded': 'false' },
  })
  const toldCard = into(el('div', { class: 'set-groups qp-card' }), told, more)
  const tells = section('What it will do', toldCard, toldWhy, again)

  const nextList = el('div', { class: 'set-groups' })
  const nexts = section('What waits on it', nextList)

  const factList = el('dl', { class: 'set-groups qp-facts' })
  const facts = section('Before it starts', factList)

  const main = into(el('div', { class: 'qp-main' }), waits, tells, nexts)
  const node = into(el('div', { class: 'qp' }), top, chain, main, facts)

  let row = null
  let opened = false
  /** What each piece is told, by its task: the words, the revision they were read at, and how the read went. */
  let words = { task: '', rev: null, said: '', trouble: '' }
  let graph = null
  let graphAsked = false

  more.addEventListener('click', () => {
    opened = !opened
    toldIn()
  })
  // A link in what is folded away takes the keyboard to words nobody can see.
  told.addEventListener('focusin', () => {
    if (opened) return
    opened = true
    toldIn()
  })

  async function read() {
    const mine = row
    const rev = mine.queued.rev ?? ''
    words = { ...words, task: mine.id, rev, trouble: '' }
    const answer = await askInTime(ctx.ask, plainPath('queued', { at: mine.id }))
    if (words.task !== mine.id || words.rev !== rev) return
    const found = answer.body?.parts
      ?.flatMap((one) => one.rows ?? [])
      .find((one) => one.key === mine.id)
    if (found === undefined)
      words.trouble = 'All of what it will be told could not be read just now.'
    else words.said = found.long
    toldIn()
  }

  function toldIn() {
    if (row === null) return
    // Until all of it is read, what the row itself carries of it.
    const intent = row.task?.intent?.words ?? ''
    const said = words.task === row.id && words.said !== '' ? words.said : intent
    markdownIn(told, said)
    const long = isLong(said)
    classOn(told, 'is-folded', long && !opened)
    more.hidden = !long
    textIn(more, opened ? 'Show less' : 'Show more')
    more.setAttribute('aria-expanded', String(opened))
    toldCard.hidden = said === ''
    textIn(toldWhy, words.trouble)
    toldWhy.hidden = words.trouble === ''
    again.hidden = words.trouble === ''
    tells.hidden = said === '' && words.trouble === ''
  }

  function lineNode() {
    const line = el('a', { class: 'set-group qp-row' })
    const name = into(el('span', { class: 'qp-name' }), el('b'), el('span', { class: 'quiet' }))
    return into(
      line,
      markOf('off'),
      into(
        el('span', { class: 'set-words' }),
        name,
        el('span', { class: 'qp-now' }),
        el('span', { class: 'quiet' }),
      ),
    )
  }

  function lineIn(line, one) {
    markIn(line.firstChild, one.mark)
    const [name, now, why] = line.lastChild.children
    textIn(name.firstChild, one.name)
    textIn(name.lastChild, one.project)
    name.lastChild.hidden = one.project === ''
    textIn(now, one.now)
    textIn(why, one.why)
    why.hidden = one.why === ''
    classOn(line, 'is-met', one.met)
    if (one.task === null) line.removeAttribute('href')
    else
      line.setAttribute('href', pathOf({ ...(ctx.place?.() ?? HOME), item: null, task: one.task }))
  }

  const listIn = (list, lines) => {
    keyed(list, lines, (one) => one.key, lineNode, lineIn)
    list.hidden = lines.length === 0
  }

  /** The chain as a drawing, only in the room for one and where it says more than the lists. */
  function chainDrawn(view, linked) {
    const deep = view !== null && linked && node.clientWidth >= 820
    if (deep && !graphAsked) {
      graphAsked = true
      import('./queue-graph.js').then(
        (made) => {
          graph = { of: made.chainsOf, part: made.graphPart(ctx) }
          chainOff.hidden = true
          chain.append(graph.part.node)
          if (row !== null) part.update(row, Date.now())
        },
        (err) => {
          // Said, and asked for again on the next paint; the lists under it say every wait.
          graphAsked = false
          textIn(
            chainOff,
            `Its drawing did not load (${err?.message ?? err}). The lists below say the same.`,
          )
          chainOff.hidden = false
          chain.hidden = false
        },
      )
    }
    const drawn = deep && graph !== null ? chainIn(row, view, graph.of) : null
    chain.hidden = drawn === null && !(deep && !chainOff.hidden)
    if (drawn !== null) graph.part.update(view, drawn)
  }

  const part = {
    node,
    update(next, now) {
      if (next?.id !== row?.id) {
        opened = false
        doneFold.open = false
      }
      row = next
      if (row === null) return
      const rows = ctx.rows?.() ?? []
      const host = hostsOf(ctx.store(), HOME).find((one) => one.project === row.project)
      const queue = host === undefined ? null : queueView(host, rows, now)
      const mine = queue?.items.find((one) => one.row.id === row.id)
      const view = queuedView(row, rows, now, mine?.stands)
      markIn(mark, view.mark)
      textIn(stands, view.stands)
      const can = standing(row, 'queue', ctx.session())
      const why = can.kind === 'yes' ? '' : can.why
      textIn(off, why === '' ? '' : `It cannot be started from here: ${why}.`)
      off.hidden = why === ''

      const folds = view.done.length > 1 && view.open.length + view.done.length > WAITS_SHOWN
      listIn(openList, folds ? view.open : [...view.open, ...view.done])
      listIn(doneList, folds ? view.done : [])
      if (folds && doneList.parentNode !== doneFold) doneFold.append(doneList)
      doneFold.hidden = !folds
      textIn(doneSaid, `${view.done.length} finished`)
      waits.hidden = view.open.length + view.done.length === 0
      chainDrawn(queue, !waits.hidden || view.next.length > 0)

      if (words.task !== row.id) words = { task: '', rev: null, said: '', trouble: '' }
      if (words.task !== row.id || words.rev !== (row.queued.rev ?? '')) void read()
      toldIn()

      listIn(nextList, view.next)
      nexts.hidden = view.next.length === 0

      keyed(
        factList,
        view.facts,
        (one) => one.name,
        () => into(el('div'), el('dt'), el('dd')),
        (item, one) => {
          textIn(item.firstChild, one.name)
          textIn(item.lastChild, one.said)
        },
      )
      facts.hidden = view.facts.length === 0
    },
  }
  return part
}
