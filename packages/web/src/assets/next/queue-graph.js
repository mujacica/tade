// One project's queue as a picture of what waits on what: the window's plan
// (`packages/app/src/plan-graph.ts`) drawn for a page. Each step is everything
// that can run once the steps before it have finished; an arrow is a wait, and
// the reason somebody gave for it is said under the picture. The work a chain
// waits on that is not queued — an agent at work, one that finished — is a box
// of its own, so a chain reads from where it starts.
//
// Laid out the way layered graphs are: each task one step after the last thing
// it waits on, a wait that skips steps carried through them as a line of its
// own so no line crosses a box, and each step ordered to sit near what it
// waits on. Across on a wide screen, as the window draws it; down on a phone,
// where the room is.
//
// The layout is pure — a queue's rows in, boxes and lines out — and held by
// `test/desk-queue-graph.test.ts`. Only `graphPart` touches the page.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { nameOf } from './folds.js'
import { pathOf } from './place.js'

/** How each kind of box reads, in a word: a colour is never the only statement of a state. */
const TONE_WORDS = {
  next: 'Starts next',
  ready: 'Ready',
  wait: 'Waits',
  held: 'Held',
  off: 'Parked',
  time: 'Scheduled',
  busy: 'Working',
  need: 'Needs you',
  idle: 'Idle',
  done: 'Finished',
  review: 'Open for review',
  fail: 'Failed',
  there: 'Another machine',
  gone: 'Not here',
}

/** A row's group, as a box's tone, for work in a chain that is not queued. */
const GROUP_TONES = {
  work: 'busy',
  need: 'need',
  idle: 'idle',
  done: 'done',
  review: 'review',
  fail: 'fail',
  off: 'off',
  away: 'gone',
}

/** A queued piece's tone, out of where its queue says it stands. */
function queuedTone(item) {
  if (item.next) return 'next'
  const kind = item.row.queued.state.kind
  if (kind === 'ready') return 'ready'
  if (kind === 'held') return 'held'
  if (kind === 'paused') return 'off'
  if (kind === 'scheduled') return 'time'
  if (kind === 'there') return 'there'
  return 'wait'
}

/**
 * Every chain in one project's queue (`queueView`), and the
 * queued work that waits on nothing and that nothing waits on.
 *
 * A chain is the work joined by waits — queued, and what it waits on — with its
 * boxes in steps and its waits as lines. `loose` is what the picture would
 * draw as a lone box; it stays a row of the list instead.
 */
export function chainsOf(view, rows) {
  const items = [...view.items, ...view.aside]
  const queued = new Map(items.map((item) => [item.row.id, item]))
  const nodes = new Map()
  const waits = []
  const seen = new Set()
  for (const item of items) {
    const { queued: row } = item.row
    const open = new Set(row.state.kind === 'waiting' ? row.state.on : [])
    const written = (row.waitsOn ?? []).map((one) => ({
      task: one.task,
      why: one.why?.words ?? '',
    }))
    // A wait the queue says is open is a line even where none was written down.
    for (const task of open) {
      if (!written.some((one) => one.task === task)) written.push({ task, why: '' })
    }
    for (const one of written) {
      const key = `${one.task}\u001f${item.row.id}`
      if (seen.has(key) || one.task === item.row.id) continue
      seen.add(key)
      waits.push({ from: one.task, to: item.row.id, open: open.has(one.task), why: one.why })
    }
  }
  const touched = new Set(waits.flatMap((one) => [one.from, one.to]))
  for (const id of touched) {
    const item = queued.get(id)
    if (item !== undefined) {
      nodes.set(id, boxOfQueued(item))
      continue
    }
    nodes.set(id, boxOfOther(id, rows, waits))
  }
  const chains = componentsOf([...nodes.keys()], waits).map((ids) => {
    const own = new Set(ids)
    const lines = waits.filter((one) => own.has(one.from))
    return {
      key: `${view.key}\u001f${ids[0]}`,
      boxes: ids.map((id) => nodes.get(id)),
      waits: lines,
      steps: stepsOf(ids, lines, (id) => nodes.get(id).order),
    }
  })
  const firsts = (chain) => Math.min(...chain.boxes.map((box) => box.order))
  chains.sort((a, b) => firsts(a) - firsts(b))
  return {
    chains,
    loose: items.filter((item) => !touched.has(item.row.id)),
    because: waits.filter((one) => one.why !== ''),
  }
}

function boxOfQueued(item) {
  const tone = queuedTone(item)
  return {
    id: item.row.id,
    name: item.row.name,
    tone,
    word: TONE_WORDS[tone],
    said: item.why,
    queued: true,
    next: item.next,
    you: item.you,
    order: item.n ?? 10_000 + (item.row.queued.order ?? 0),
    row: item.row,
  }
}

/** Work a chain waits on that is not in this queue: an agent, one that finished, one gone. */
function boxOfOther(id, rows, waits) {
  const row = rows.find((one) => one.id === id && one.kind === 'task')
  if (row !== undefined) {
    const tone = GROUP_TONES[row.group] ?? 'idle'
    return {
      id,
      name: row.name,
      tone,
      word: TONE_WORDS[tone],
      said: row.what,
      queued: false,
      next: false,
      you: row.group === 'need',
      order: -1,
      row,
    }
  }
  // Another machine's (`vps:api/migrate`), or nowhere on this page: what is
  // known is whether anything still waits on it.
  const there = id.includes(':')
  const open = waits.some((one) => one.from === id && one.open)
  const tone = there ? 'there' : open ? 'gone' : 'done'
  const on = there ? id.slice(0, id.indexOf(':')) : ''
  return {
    id,
    name: nameOf(there ? id.slice(id.indexOf(':') + 1) : id),
    tone,
    word: there ? `On ${on}` : TONE_WORDS[tone],
    said: there
      ? `On ${on}: only ${on} starts it`
      : open
        ? 'Not on this page: it may not have been made yet'
        : 'Finished, and not here any more',
    queued: false,
    next: false,
    you: false,
    order: -1,
    row: null,
  }
}

/** The groups of ids joined by any wait, each in the order its ids came. */
function componentsOf(ids, waits) {
  const up = new Map(ids.map((id) => [id, id]))
  const find = (id) => {
    let root = id
    while (up.get(root) !== root) root = up.get(root)
    // Every step on the way now points at the root, so the next look is one hop.
    for (let at = id; at !== root; ) {
      const next = up.get(at)
      up.set(at, root)
      at = next
    }
    return root
  }
  for (const one of waits) up.set(find(one.from), find(one.to))
  const groups = new Map()
  for (const id of ids) {
    const root = find(id)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(id)
  }
  return [...groups.values()]
}

/**
 * The steps of one chain: each id one step after the last thing it waits on,
 * and a wait that skips steps given a stand-in in each step between, which is
 * drawn as a line. Within a step, near what it waits on, then in queue order.
 *
 * A wait that would make a loop is not followed: the window refuses to write
 * one, and a picture that went round for ever would be no picture.
 */
export function stepsOf(ids, waits, orderOf = () => 0) {
  const before = new Map(ids.map((id) => [id, []]))
  for (const one of waits) if (before.has(one.to)) before.get(one.to).push(one.from)
  const step = new Map()
  const visiting = new Set()
  const stepOf = (id) => {
    if (step.has(id)) return step.get(id)
    if (visiting.has(id)) return 0
    visiting.add(id)
    const after = (before.get(id) ?? []).map((from) => stepOf(from) + 1)
    visiting.delete(id)
    const at = Math.max(0, ...after)
    step.set(id, at)
    return at
  }
  for (const id of ids) stepOf(id)
  const columns = []
  const put = (at, slot) => {
    while (columns.length <= at) columns.push([])
    columns[at].push(slot)
  }
  for (const id of ids) put(step.get(id), { id, through: null })
  // Each wait as the slots it passes: the stand-ins first, so a line has its own room.
  const lines = []
  for (const one of waits) {
    const from = step.get(one.from)
    const to = step.get(one.to)
    if (from === undefined || to === undefined || to <= from) continue
    const via = []
    for (let at = from + 1; at < to; at++) {
      const slot = { id: `${one.from}\u001f${one.to}\u001f${at}`, through: one }
      put(at, slot)
      via.push(slot.id)
    }
    lines.push({ ...one, via })
  }
  // Ordered by queue order first, then twice by where what each waits on sits.
  const sortKey = new Map()
  for (const column of columns) {
    column.sort((a, b) => orderOf(a.through?.from ?? a.id) - orderOf(b.through?.from ?? b.id))
  }
  const placeOf = () => {
    sortKey.clear()
    for (const column of columns) {
      for (const [at, slot] of column.entries()) sortKey.set(slot.id, at)
    }
  }
  // What feeds each slot, as the slots before it: a stand-in its line's last
  // hop, a box the last hop of every line into it.
  const fed = new Map()
  for (const line of lines) {
    const hops = [line.from, ...line.via, line.to]
    for (let i = 1; i < hops.length; i++) {
      if (!fed.has(hops[i])) fed.set(hops[i], [])
      fed.get(hops[i]).push(hops[i - 1])
    }
  }
  const feeds = (slot) => (fed.get(slot.id) ?? []).filter((id) => sortKey.has(id))
  for (let pass = 0; pass < 2; pass++) {
    placeOf()
    for (let at = 1; at < columns.length; at++) {
      const centre = new Map()
      for (const slot of columns[at]) {
        const from = feeds(slot)
        const mean =
          from.length === 0
            ? sortKey.get(slot.id)
            : from.reduce((sum, id) => sum + sortKey.get(id), 0) / from.length
        centre.set(slot.id, mean)
      }
      columns[at].sort((a, b) => centre.get(a.id) - centre.get(b.id))
      for (const [index, slot] of columns[at].entries()) sortKey.set(slot.id, index)
    }
  }
  return { columns, lines }
}

/** The sizes of a box and the room between them, across and down. */
export const SIZES = {
  across: { box: 150, high: 64, step: 28, gap: 12 },
  down: { box: 150, high: 64, step: 36, gap: 10 },
}

/**
 * Where every box and line of one chain goes, in pixels: across, each step a
 * column; down, each step a row. Lines run out of a box's far side into the
 * next one's near side, and through a stand-in's slot as a straight run.
 */
export function placed(chain, how) {
  const size = SIZES[how]
  const across = how === 'across'
  const deepest = Math.max(1, ...chain.steps.columns.map((column) => column.length))
  const at = new Map()
  chain.steps.columns.forEach((column, step) => {
    column.forEach((slot, index) => {
      const main = step * ((across ? size.box : size.high) + size.step)
      const cross = index * ((across ? size.high : size.box) + size.gap)
      at.set(slot.id, across ? { x: main, y: cross } : { x: cross, y: main })
    })
  })
  const steps = chain.steps.columns.length
  const width = across
    ? steps * size.box + (steps - 1) * size.step
    : deepest * size.box + (deepest - 1) * size.gap
  const height = across
    ? deepest * size.high + (deepest - 1) * size.gap
    : steps * size.high + (steps - 1) * size.step
  const out = (id) => {
    const p = at.get(id)
    return across ? [p.x + size.box, p.y + size.high / 2] : [p.x + size.box / 2, p.y + size.high]
  }
  const inn = (id) => {
    const p = at.get(id)
    return across ? [p.x, p.y + size.high / 2] : [p.x + size.box / 2, p.y]
  }
  const bend = (from, to) => {
    const half = across ? (to[0] - from[0]) / 2 : (to[1] - from[1]) / 2
    const c1 = across ? [from[0] + half, from[1]] : [from[0], from[1] + half]
    const c2 = across ? [to[0] - half, to[1]] : [to[0], to[1] - half]
    return `C${c1.join(' ')} ${c2.join(' ')} ${to.join(' ')}`
  }
  const paths = chain.steps.lines.map((line) => {
    const hops = [line.from, ...line.via, line.to]
    let d = `M${out(line.from).join(' ')}`
    for (let i = 1; i < hops.length; i++) {
      d += ` ${bend(out(hops[i - 1]), inn(hops[i]))}`
      // Through a stand-in's slot, straight across it.
      if (i < hops.length - 1) d += ` L${out(hops[i]).join(' ')}`
    }
    return { key: `${line.from}\u001f${line.to}`, d, open: line.open, from: line.from, to: line.to }
  })
  const boxes = chain.boxes.map((box) => ({ ...box, ...at.get(box.id) }))
  return { width, height, boxes, paths }
}

/** What a picture of one project's queue says above it, in a line: what starts next, and how many wait. */
export function graphSaid(view, chains) {
  const next = view.items.find((one) => one.next)
  const waiting = view.items.filter((one) => one.row.queued.state.kind === 'waiting').length
  const parts = [
    next === undefined ? '' : `Next: ${next.row.name}`,
    chains.length === 0 ? '' : chains.length === 1 ? '1 chain' : `${chains.length} chains`,
    waiting === 0 ? '' : `${waiting} waiting on other work`,
  ]
  return parts.filter((one) => one !== '').join(' · ')
}

/* ── the page ─────────────────────────────────────────────────────────────── */

/**
 * One element of the lines' drawing, in the namespace the parser put the
 * page's sprite in (`icons.js`): no file here spells a URL. Without the sprite —
 * a page a test built bare — an inert element, so nothing throws.
 */
const svg = (tag, attrs = {}) => {
  const space = document.querySelector('svg.sprite')?.namespaceURI ?? null
  const node =
    space === null ? document.createElement('span') : document.createElementNS(space, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

/** Whether the picture goes down rather than across: a phone's width. */
const narrow = () => globalThis.matchMedia?.('(max-width: 720px)').matches === true

/**
 * One project's chains, drawn: a picture each, then why each wait is there.
 * Patched in place like every screen; a box is a link to its task's page.
 */
export function graphPart(ctx) {
  const node = el('div', { class: 'qg-all' })
  const said = el('p', { class: 'qg-said' })
  const list = el('div', { class: 'qg-chains' })
  const why = el('details', { class: 'qg-why' })
  const whySum = el('summary')
  const whyList = el('ul')
  into(why, whySum, whyList)
  into(node, said, list, why)
  let opened = false
  why.addEventListener('toggle', () => {
    opened = why.open
  })

  function chainNode() {
    const box = el('figure', { class: 'qg' })
    const inner = el('div', { class: 'qg-in' })
    const lines = svg('svg', { class: 'qg-lines', 'aria-hidden': 'true', focusable: 'false' })
    const defs = svg('defs')
    const head = svg('marker', {
      id: '',
      viewBox: '0 0 8 8',
      refX: '7',
      refY: '4',
      markerWidth: '7',
      markerHeight: '7',
      orient: 'auto-start-reverse',
    })
    head.append(svg('path', { d: 'M0 0 L8 4 L0 8 z' }))
    defs.append(head)
    lines.append(defs)
    const boxes = el('ol', { class: 'qg-boxes' })
    into(inner, lines, boxes)
    into(box, inner)
    return box
  }

  function boxNode() {
    const item = el('li', { class: 'qg-box' })
    const link = el('a')
    const name = el('b')
    const word = el('span', { class: 'qg-w' })
    into(link, name, word)
    item.append(link)
    return item
  }

  let marks = 0
  function chainIn(figure, one, how, place) {
    const laid = placed(one, how)
    const inner = figure.firstChild
    const [lines, boxes] = inner.children
    if (figure.tadeMark === undefined) figure.tadeMark = `qg-arrow-${++marks}`
    const marker = lines.firstChild.firstChild
    marker.setAttribute('id', figure.tadeMark)
    classOn(figure, 'is-down', how === 'down')
    inner.style.width = `${laid.width}px`
    inner.style.height = `${laid.height}px`
    lines.setAttribute('width', String(laid.width))
    lines.setAttribute('height', String(laid.height))
    lines.setAttribute('viewBox', `0 0 ${laid.width} ${laid.height}`)
    figure.setAttribute(
      'aria-label',
      `${one.boxes.length} pieces of work, in ${one.steps.columns.length} steps`,
    )
    // The lines: drawn whole each time, being nothing anybody can focus or select.
    for (const old of [...lines.children].slice(1)) old.remove()
    const toNext = new Set(one.boxes.filter((box) => box.next).map((box) => box.id))
    for (const path of laid.paths) {
      const line = svg('path', { d: path.d, 'marker-end': `url(#${figure.tadeMark})` })
      line.setAttribute(
        'class',
        `qg-line${path.open ? ' is-open' : ' is-met'}${toNext.has(path.to) ? ' is-next' : ''}`,
      )
      lines.append(line)
    }
    const order = [...laid.boxes].sort((a, b) =>
      how === 'down' ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y,
    )
    keyed(
      boxes,
      order,
      (box) => box.id,
      boxNode,
      (item, box) => boxIn(item, box, place),
    )
  }

  function boxIn(item, box, place) {
    const link = item.firstChild
    const [name, word] = link.children
    item.style.left = `${box.x}px`
    item.style.top = `${box.y}px`
    item.className = `qg-box t-${box.tone}${box.you ? ' is-you' : ''}${box.queued ? '' : ' is-other'}`
    textIn(name, box.name)
    textIn(word, box.word)
    // The one whose page the picture is on (`queued-page.js`).
    if (box.here === true) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
    // Named by what it draws; what it waits for is its title, read as its description.
    link.setAttribute('title', `${box.name}: ${box.said}`)
    if (box.row === null) link.removeAttribute('href')
    else link.setAttribute('href', pathOf({ ...place, task: box.row.id }))
  }

  return {
    node,
    /** One project's queue (`queueView`) and its chains (`chainsOf`). */
    update(view, drawn) {
      const place = ctx.place()
      const how = narrow() ? 'down' : 'across'
      node.hidden = drawn.chains.length === 0
      textIn(said, graphSaid(view, drawn.chains))
      keyed(
        list,
        drawn.chains,
        (one) => one.key,
        chainNode,
        (figure, one) => chainIn(figure, one, how, place),
      )
      why.hidden = drawn.because.length === 0
      textIn(
        whySum,
        drawn.because.length === 1 ? 'Why it waits' : `Why they wait (${drawn.because.length})`,
      )
      if (why.open !== opened) why.open = opened
      const names = new Map(
        drawn.chains.flatMap((one) => one.boxes.map((box) => [box.id, box.name])),
      )
      keyed(
        whyList,
        drawn.because,
        (one) => `${one.from}\u001f${one.to}`,
        () => {
          const item = el('li')
          into(item, el('b'), el('span', { class: 'qg-on' }), el('span', { class: 'qg-because' }))
          return item
        },
        (item, one) => {
          const [to, on, because] = item.children
          textIn(to, names.get(one.to) ?? nameOf(one.to))
          textIn(
            on,
            ` waits for ${names.get(one.from) ?? nameOf(one.from)}${one.open ? '' : ' (finished)'}: `,
          )
          textIn(because, one.why)
        },
      )
    },
  }
}
