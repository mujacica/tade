// What waits on what, drawn: the window's plan (`view/queue.ts`'s `renderPlan`) for a page, and
// the one drawing of it here — a project's whole plan (`plan-screen.js`) and the chain a queued
// task is in (`queued-page.js`). Which tasks, which step each is in and what each reason hangs
// from are `@tade/core`'s `plan-layout.ts`, which the window draws from too; the words are the
// queue's and the agent rows' own (`queue-tree.js`, `agents.js`).
//
// Two things are this page's alone: a task of another project that something here waits on has a
// box naming its project, and a step of more than `STEP_MOST` boxes ends in `N more`.
//
// All but `pictureOf` is pure, held by `test/desk-plan.test.ts` and, with the window's own plan,
// by `packages/app/test/plan-page.test.ts`.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { agentCost } from '../figures.js'
import { inPlan, layoutPlan, onPath } from '../plan-layout.js'
import { finishedAgent } from './agent-lifecycle.js'
import { agentSays } from './agents.js'
import { CLASH, clashOf } from './clash.js'
import { nameOf, rowMark } from './folds.js'
import { markIn, markOf } from './make.js'
import { pathOf } from './place.js'
import { queueLook, queueSays, waitsIn, worksIn } from './queue-tree.js'
import { momentSaid } from './work.js'

/** The boxes a step shows before the rest are one line that opens. */
export const STEP_MOST = 8

const projectOf = (id) => id.slice(0, id.indexOf('/'))

/**
 * A project's plan out of every row: a box each for what is in it (`planOf`), and its waits. With
 * `path`, only the chain that task is on (`chainOf`).
 */
export function planIn(rows, project, now, path = null) {
  const byId = new Map(rows.filter((row) => worksIn(row, row.project)).map((row) => [row.id, row]))
  const here = [...byId.values()].filter((row) => row.project === project).map((row) => row.id)
  const all = waitsIn(rows, project)
  const away = [...new Set(all.map((one) => one.from))].filter((id) => projectOf(id) !== project)
  const kept = path === null ? null : onPath(path, all)
  const known = new Set([...here, ...away])
  const tasks = inPlan([...here, ...away], all).filter((id) => kept === null || kept.has(id))
  const inside = new Set(tasks)
  return {
    boxes: tasks.map((id) => boxOf(id, byId.get(id) ?? null, project, now, path)),
    waits: all.filter((one) => known.has(one.from) && inside.has(one.from) && inside.has(one.to)),
  }
}

/** One box (`planBoxes`): its mark, its name, its cost or when it starts, and what it is doing. */
function boxOf(id, row, project, now, path) {
  const other = projectOf(id) === project ? '' : projectOf(id)
  const from = (says) => (other === '' ? says : [other, says].filter(Boolean).join(' · '))
  const box = { id, row, other, name: row?.name ?? nameOf(id), here: id === path, work: false }
  if (row === null)
    return {
      ...box,
      mark: '·',
      tone: 'off',
      right: '',
      says: from(''),
      queued: false,
      calls: false,
    }
  const mine = projectOf(id)
  if (row.queued) {
    const look = queueLook(row, false, (at) => momentSaid(at, now))
    const held = row.queued.state.kind === 'held'
    return {
      ...box,
      mark: look.glyph,
      tone: look.tone,
      right: look.when,
      says: from(queueSays(row, mine)),
      queued: true,
      calls: held || row.task?.mark === 'needs-you',
    }
  }
  const group = finishedAgent(row) ? 'done' : rowMark(row)
  const clash = clashOf(row.task)
  const cost = agentCost(row.task?.vitals?.row?.spend)
  return {
    ...box,
    mark: null,
    tone: group,
    right: [clash === '' ? '' : CLASH, cost].filter(Boolean).join(' '),
    says: from(clash || agentSays(row, group)),
    queued: false,
    calls: group === 'need' || group === 'fail',
    work: row.task?.mark === 'working',
  }
}

/**
 * The steps drawn: each column's boxes and the lines passing through it, a step past `STEP_MOST`
 * ending in the rest as one. What calls for somebody is always drawn, as is what is looked at.
 */
export function stepsOf(plan, opened = new Set()) {
  const by = new Map(plan.boxes.map((box) => [box.id, box]))
  const { columns, through } = layoutPlan([...by.keys()], plan.waits)
  const shownAs = new Map()
  const more = new Map()
  for (const [step, column] of columns.entries()) {
    const boxes = column.filter((id) => by.has(id))
    const rest =
      boxes.length <= STEP_MOST || opened.has(step)
        ? []
        : boxes.slice(STEP_MOST).filter((id) => !by.get(id).calls && !by.get(id).here)
    for (const id of boxes) shownAs.set(id, id)
    for (const id of rest) shownAs.set(id, `more:${step}`)
    if (rest.length > 0) more.set(step, rest.length)
  }
  // The waits of what is folded run to the line it is folded into, one for all of them.
  const lines = new Map()
  for (const wait of plan.waits) {
    const from = shownAs.get(wait.from)
    const to = shownAs.get(wait.to)
    if (from !== to) lines.set(`${from}\u001f${to}`, { from, to, via: [] })
  }
  const steps = columns.map((column, step) => {
    const slots = []
    const seen = new Set()
    for (const id of column) {
      if (by.has(id)) {
        if (shownAs.get(id) === id) slots.push({ id, box: by.get(id) })
        continue
      }
      const wait = through.get(id)
      const key = `${shownAs.get(wait.from)}\u001f${shownAs.get(wait.to)}`
      if (seen.has(key)) continue
      seen.add(key)
      lines.get(key)?.via.push(`${key}@${step}`)
      slots.push({ id: `${key}@${step}`, box: null })
    }
    if (more.has(step)) slots.push({ id: `more:${step}`, box: null, more: more.get(step), step })
    return slots
  })
  return { steps, lines: [...lines.values()] }
}

/**
 * A box's width across and down (two to a phone's width), the room between steps and boxes, a
 * passing line's, and where a line meets one.
 */
export const SIZE = {
  box: 220,
  down: 173,
  high: 64,
  step: 40,
  gap: 12,
  pass: 14,
  head: 24,
  port: 20,
}

/**
 * Where each box and line goes, in pixels: across, each step a column; down, each step a row.
 * `highOf` says how tall a box came out, since its name is never cut.
 */
export function placed({ steps, lines }, how, highOf = () => SIZE.high) {
  const across = how === 'across'
  const box = across ? SIZE.box : SIZE.down
  const at = new Map()
  const heads = []
  let main = 0
  let widest = 0
  for (const slots of steps) {
    heads.push(across ? { x: main, y: 0 } : { x: 0, y: main })
    const tall = Math.max(0, ...slots.map((slot) => (passes(slot) ? 0 : highOf(slot.id))))
    let cross = across ? SIZE.head : 0
    for (const slot of slots) {
      const high = passes(slot) ? SIZE.pass : highOf(slot.id)
      const wide = passes(slot) ? SIZE.pass : box
      at.set(
        slot.id,
        across
          ? { x: main, y: cross, wide: box, high }
          : { x: cross, y: main + SIZE.head, wide, high: passes(slot) ? tall : high },
      )
      cross += (across ? high : wide) + SIZE.gap
    }
    widest = Math.max(widest, cross - SIZE.gap)
    main += (across ? box : SIZE.head + tall) + SIZE.step
  }
  main = Math.max(0, main - SIZE.step)
  const port = (one) => (one.high === SIZE.pass ? SIZE.pass / 2 : SIZE.port)
  const out = (one) =>
    across ? [one.x + one.wide, one.y + port(one)] : [one.x + one.wide / 2, one.y + one.high]
  const inn = (one) => (across ? [one.x, one.y + port(one)] : [one.x + one.wide / 2, one.y])
  const bend = (from, to) => {
    const half = (across ? to[0] - from[0] : to[1] - from[1]) / 2
    const [c1, c2] = across
      ? [
          [from[0] + half, from[1]],
          [to[0] - half, to[1]],
        ]
      : [
          [from[0], from[1] + half],
          [to[0], to[1] - half],
        ]
    return `C${c1.join(' ')} ${c2.join(' ')} ${to.join(' ')}`
  }
  const paths = lines.map((line) => {
    const hops = [line.from, ...line.via, line.to].map((id) => at.get(id))
    let d = `M${out(hops[0]).join(' ')}`
    for (let i = 1; i < hops.length; i++) {
      d += ` ${bend(out(hops[i - 1]), inn(hops[i]))}`
      // Through the slot kept for it, straight across.
      if (i < hops.length - 1) d += ` L${out(hops[i]).join(' ')}`
    }
    return { from: line.from, to: line.to, d }
  })
  return { at, heads, paths, width: across ? main : widest, height: across ? widest : main }
}

const passes = (slot) => slot.box === null && slot.more === undefined

/* ── the page ─────────────────────────────────────────────────────────────── */

/**
 * One element of the lines' drawing, in the namespace the parser put the page's sprite in
 * (`icons.js`): no file here spells a URL. Without the sprite, an inert element.
 */
const svg = (tag, attrs = {}) => {
  const space = document.querySelector('svg.sprite')?.namespaceURI ?? null
  const node =
    space === null ? document.createElement('span') : document.createElementNS(space, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

/** Whether it goes down rather than across: one pane's width. */
const narrow = () => globalThis.matchMedia?.('(max-width: 720px)').matches === true

let marks = 0

/** The drawing: `update(plan, headOf)`, where `headOf(step)` is the word over a step. */
export function pictureOf(ctx) {
  const node = el('figure', { class: 'pl', attrs: { tabindex: '0' } })
  const inner = el('div', { class: 'pl-in' })
  const lines = svg('svg', { class: 'pl-lines', 'aria-hidden': 'true', focusable: 'false' })
  const arrow = `pl-arrow-${++marks}`
  const head = svg('marker', {
    id: arrow,
    viewBox: '0 0 8 8',
    refX: '7',
    refY: '4',
    markerWidth: '7',
    markerHeight: '7',
    orient: 'auto',
  })
  head.append(svg('path', { d: 'M0 0 L8 4 L0 8 z' }))
  const defs = svg('defs')
  defs.append(head)
  const runs = svg('g')
  lines.append(defs, runs)
  const heads = el('div', { class: 'pl-heads' })
  const boxes = el('ol', { class: 'pl-boxes' })
  into(node, into(inner, lines, heads, boxes))
  const opened = new Set()
  let drawn = ''
  let last = null

  function slotNode(slot) {
    if (slot.more !== undefined) {
      const press = el('button', { class: 'pl-more', attrs: { type: 'button' } })
      press.addEventListener('click', () => {
        const first = [...boxes.children].indexOf(press.parentNode)
        opened.add(Number(press.dataset.step))
        if (last !== null) draw(...last)
        boxes.children[first]?.querySelector('a, button')?.focus({ preventScroll: true })
      })
      return into(el('li', { class: 'pl-box is-more' }), press)
    }
    const top = into(
      el('span', { class: 'pl-1' }),
      markOf('off'),
      el('span', { class: 'mk', attrs: { 'aria-hidden': 'true' } }),
      el('b'),
      el('span', { class: 'pl-r' }),
    )
    return into(el('li', { class: 'pl-box' }), into(el('a'), top, el('span', { class: 'pl-s' })))
  }

  function slotIn(item, slot, place) {
    if (slot.more !== undefined) {
      item.firstChild.dataset.step = String(slot.step)
      textIn(item.firstChild, `${slot.more} more`)
      return
    }
    const { box } = slot
    const link = item.firstChild
    const [top, says] = link.children
    const [mark, queue, name, right] = top.children
    mark.hidden = box.mark !== null
    queue.hidden = box.mark === null
    if (box.mark === null) markIn(mark, box.tone)
    else {
      queue.className = `mk mk-${box.tone}`
      textIn(queue, box.mark)
    }
    textIn(name, box.name)
    textIn(right, box.right)
    textIn(says, box.says)
    says.hidden = box.says === ''
    link.setAttribute('title', [box.name, box.says].filter(Boolean).join(': '))
    classOn(item, 'is-work', box.work)
    classOn(item, 'is-done', box.tone === 'done')
    classOn(item, 'is-other', box.other !== '')
    if (box.here) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
    if (box.row === null) link.removeAttribute('href')
    else {
      const to = { ...place, view: 'agents', project: box.row.project, of: '', at: '', item: null }
      link.setAttribute('href', pathOf({ ...to, task: box.id }))
    }
  }

  function draw(plan, headOf) {
    last = [plan, headOf]
    const laid = stepsOf(plan, opened)
    const how = narrow() ? 'down' : 'across'
    const place = ctx.place()
    classOn(node, 'is-down', how === 'down')
    const slots = laid.steps.flat().filter((slot) => !passes(slot))
    keyed(
      boxes,
      slots,
      (slot) => slot.id,
      slotNode,
      (item, slot) => slotIn(item, slot, place),
    )
    // Read after every word is in, so a long name makes its own box taller and no other's.
    const high = new Map(
      slots.map((slot, i) => [slot.id, boxes.children[i].offsetHeight || SIZE.high]),
    )
    const spots = placed(laid, how, (id) => high.get(id))
    const is = JSON.stringify([how, spots.width, spots.height, spots.paths, [...spots.at]])
    keyed(
      heads,
      spots.heads,
      (one) => `${one.x} ${one.y}`,
      () => el('span'),
      (item, one) => {
        item.style.left = `${one.x}px`
        item.style.top = `${one.y}px`
        textIn(item, headOf(spots.heads.indexOf(one), laid.steps))
      },
    )
    if (is === drawn) return
    drawn = is
    inner.style.width = `${spots.width}px`
    inner.style.height = `${spots.height}px`
    for (const [name, value] of Object.entries({
      width: spots.width,
      height: spots.height,
      viewBox: `0 0 ${spots.width} ${spots.height}`,
    }))
      lines.setAttribute(name, String(value))
    slots.forEach((slot, i) => {
      const { x, y } = spots.at.get(slot.id)
      boxes.children[i].style.left = `${x}px`
      boxes.children[i].style.top = `${y}px`
    })
    runs.replaceChildren(
      ...spots.paths.map((one) => svg('path', { d: one.d, 'marker-end': `url(#${arrow})` })),
    )
  }

  return {
    node,
    update: draw,
    /** Another plan: what was opened in the one before is not open in it. */
    reset: () => opened.clear(),
    /** The first box of something at work, or null. */
    working: () => boxes.querySelector('.is-work'),
  }
}
