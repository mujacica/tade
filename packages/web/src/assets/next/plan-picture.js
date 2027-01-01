// What waits on what, drawn: each chain of work is a card, its tasks one under another in the order
// they run, and a rail beside them that forks where one thing lets several go and joins where one
// thing waits for several. So nothing ever goes sideways, and a wait is a line, never a sentence.
// A task pressed says why it waits and by whose name, with its own chain lit.
//
// The one drawing of it here: a project's whole plan (`plan-screen.js`), its page (`queue-part.js`)
// and the chain a queued task is in (`queued-page.js`). Which tasks are in a plan, their steps and
// their waits are the window's own (`@tade/core`'s `plan-layout.ts`); how it looks is this page's.
//
// All but `pictureOf` is pure, held by `test/desk-plan.test.ts` and, with the window's own plan,
// by `packages/app/test/plan-page.test.ts`. That nothing is over anything at any size is asked of
// a browser (`scripts/plan-overlap.ts`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { agentCost } from '../figures.js'
import { inPlan, layoutPlan, onPath } from '../plan-layout.js'
import { finishedAgent, isOver } from './agent-lifecycle.js'
import { agentSays } from './agents.js'
import { clashOf } from './clash.js'
import { rowMark, titleOf } from './folds.js'
import { markIn, markOf } from './make.js'
import { pathOf } from './place.js'
import { waitsIn, worksIn } from './queue-tree.js'
import { momentSaid } from './work.js'

/** The most rows a card shows whole, and how many it keeps when it has more. */
export const CARD_MOST = 7
export const CARD_KEEP = 5
/** How many rails a card may have side by side: what does not fit is counted, never squeezed. */
export const LANES = 6
/** A rail's width, where the first one stands, how round a turn is, and the room before the words. */
export const RAIL = { wide: 18, first: 20, turn: 9, after: 16 }

const projectOf = (id) => id.slice(0, id.indexOf('/'))

const AGENT_WORDS = {
  need: 'Needs you',
  fail: 'Failed',
  review: 'In review',
  work: 'Working',
  stall: 'Quiet',
  idle: 'Idle',
  done: 'Done',
  off: 'Stopped',
  parked: 'Parked',
}

/**
 * A project's plan out of every row: a box each for what is in it (`planOf`), and its waits. With
 * `path`, only the chain that task is on (`chainOf`). With `all`, every task in the project
 * that is not over is in it too, waiting on something or not: its page's.
 */
export function planIn(rows, project, now, path = null, all = false) {
  const byId = new Map(rows.filter((row) => worksIn(row, row.project)).map((row) => [row.id, row]))
  const at = (row) => row.queued?.place ?? row.queued?.order ?? 1e9
  const mine = [...byId.values()]
    .filter((row) => row.project === project)
    .sort((a, b) => at(a) - at(b))
  const waits = waitsIn(rows, project)
  const away = [...new Set(waits.map((one) => one.from))].filter((id) => projectOf(id) !== project)
  const kept = path === null ? null : onPath(path, waits)
  const known = new Set([...mine.map((row) => row.id), ...away])
  const planned = new Set(inPlan([...known], waits))
  const going = (row) => row && (row.queued || !isOver(row))
  const tasks = [...known].filter(
    (id) => (planned.has(id) || (all && going(byId.get(id)))) && (kept === null || kept.has(id)),
  )
  const inside = new Set(tasks)
  const held = waits.filter((one) => inside.has(one.from) && inside.has(one.to))
  return {
    boxes: tasks.map((id) => boxOf(id, byId.get(id) ?? null, project, now, path, waits, byId)),
    waits: held,
  }
}

/** What a plan comes to, in the words its rows use, each task counted once. */
export function countsOf(plan) {
  const mine = plan.boxes.filter((box) => box.other === '')
  const count = (is) => mine.filter(is).length
  const you = count((box) => box.word === 'Needs you')
  const all = [
    [you, you === 1 ? 'needs you' : 'need you'],
    [count((box) => box.mark === 'fail'), 'failed'],
    [count((box) => box.work), 'working'],
    [count((box) => box.queued && box.word !== 'Needs you'), 'queued'],
  ]
  return (
    all
      .filter(([n]) => n > 0)
      // A number and its word are never on two lines.
      .map(([n, word]) => `${n} ${word}`.replaceAll(' ', '\u00a0'))
      .join(' · ')
  )
}

/** One task: its title, its one state by mark and word, and what it says once it is pressed. */
function boxOf(id, row, project, now, path, waits, byId) {
  const other = projectOf(id) === project ? '' : projectOf(id)
  const box = {
    id,
    row,
    other,
    name: titleOf(row, id),
    here: id === path,
    work: row?.task?.mark === 'working',
    queued: false,
    next: false,
    calls: false,
    says: '',
    cost: '',
  }
  if (row === null) return { ...box, mark: 'off', word: 'Not here' }
  // Another project's queued work has a task and no row of a queue: it is queued all the same.
  if (row.queued || (row.task?.state === 'queued' && !box.work)) {
    const is = queuedIs(row, now, () =>
      waits
        .filter((one) => one.to === id)
        .every((one) => byId.has(one.from) && !waitsToStart(byId.get(one.from))),
    )
    const calls = is.calls === true || row.task?.mark === 'needs-you'
    return { ...box, queued: true, next: false, says: '', ...is, calls }
  }
  const mark = finishedAgent(row) ? 'done' : rowMark(row)
  const word = AGENT_WORDS[mark] ?? 'Stopped'
  const does = agentSays(row, mark)
  const says = [clashOf(row.task), does === word ? '' : does].filter(Boolean).join('. ')
  const calls = mark === 'need' || mark === 'fail'
  return { ...box, mark, word, says, calls, cost: agentCost(row.task?.vitals?.row?.spend) }
}

const waitsToStart = (row) => Boolean(row.queued) || row.task?.state === 'queued'

/** Where queued work stands, in a word or two. `front` is whether all it waits for has started. */
function queuedIs(row, now, front) {
  const state = row.queued?.state ?? { kind: '' }
  if ((state.approval ?? []).length > 0)
    return { mark: 'need', word: 'Needs you', says: 'Waits for you to approve a plan', calls: true }
  switch (state.kind) {
    case 'held':
      return { mark: 'need', word: 'Held', says: state.because, calls: true }
    case 'scheduled':
      return { mark: 'queue', word: momentSaid(state.at, now) }
    case 'paused':
      return { mark: 'parked', word: state.parked ? 'Parked' : 'Paused' }
    case 'ready':
      return { mark: 'queue', word: 'Next', next: true }
    case 'waiting':
      return front()
        ? { mark: 'queue', word: 'Next', next: true }
        : { mark: 'queue', word: 'Queued' }
    default:
      return { mark: 'queue', word: 'Queued' }
  }
}

/** What is looked at first: what needs somebody, what works, what is next, what waits, the rest. */
const rankOf = (box) => (box.calls ? 0 : box.work ? 1 : box.next ? 2 : box.queued ? 3 : 4)

/** The steps a plan runs in, the same as the window's: each with the tasks in it. */
export function stepsOf(plan) {
  const ids = new Set(plan.boxes.map((box) => box.id))
  return layoutPlan([...ids], plan.waits).columns.map((column) =>
    column.filter((id) => ids.has(id)),
  )
}

/**
 * The cards: a chain each, and whatever is in no chain together in one. Every row has its rail, and
 * the lines are the waits drawn on them. A card of more than `CARD_MOST` rows folds what is between
 * the ones worth seeing into a count each, which opens the card (`opened`, by its key).
 */
export function cardsOf(plan, opened = new Set()) {
  const by = new Map(plan.boxes.map((box) => [box.id, box]))
  const place = new Map([...by.keys()].map((id, at) => [id, at]))
  const step = new Map(stepsOf(plan).flatMap((ids, at) => ids.map((id) => [id, at])))
  const before = new Map([...by.keys()].map((id) => [id, new Set()]))
  const after = new Map([...by.keys()].map((id) => [id, new Set()]))
  for (const { from, to } of plan.waits) {
    if (from === to) continue
    before.get(to).add(from)
    after.get(from).add(to)
  }
  const first = (a, b) => rankOf(by.get(a)) - rankOf(by.get(b)) || place.get(a) - place.get(b)

  // Which tasks hang together, and those that hang from nothing.
  const chains = []
  const alone = []
  const found = new Set()
  for (const id of by.keys()) {
    if (found.has(id)) continue
    found.add(id)
    const chain = [id]
    for (const one of chain)
      for (const next of [...before.get(one), ...after.get(one)])
        if (!found.has(next)) {
          found.add(next)
          chain.push(next)
        }
    if (chain.length === 1) alone.push(id)
    else chains.push(chain)
  }

  /** Each task right after the last thing it waits for, so a line is as short as it can be. */
  const inOrder = (ids) => {
    const out = []
    const put = new Set()
    const walk = (id) => {
      if (put.has(id)) return
      put.add(id)
      const on = [...before.get(id)]
      on.sort((a, b) => step.get(b) - step.get(a) || place.get(a) - place.get(b))
      for (const one of on) walk(one)
      out.push(id)
    }
    for (const id of ids.filter((one) => after.get(one).size === 0).sort(first)) walk(id)
    // A ring of waits has no end to start from: its tasks are still work.
    for (const id of ids) walk(id)
    return out
  }
  const cards = chains.map((ids) => ({ key: [...ids].sort()[0], ids: inOrder(ids) }))
  if (alone.length > 0) cards.push({ key: 'alone', ids: alone.sort(first) })
  const best = (card) => Math.min(...card.ids.map((id) => rankOf(by.get(id))))
  return cards
    .map((card) => ({ ...card, best: best(card) }))
    .sort((a, b) => a.best - b.best)
    .map(({ key, ids }) => {
      const rows = foldedIn(key, ids, by, opened.has(key), first)
      const at = new Map(rows.flatMap((row, i) => row.of.map((id) => [id, i])))
      const edges = new Map()
      for (const to of ids)
        for (const from of before.get(to)) {
          const [a, b] = [at.get(from), at.get(to)]
          // A ring's line back up is not drawn: nobody could say which of them is first.
          if (a < b) edges.set(`${a} ${b}`, [a, b])
        }
      return {
        key,
        rows,
        folds: ids.length > CARD_MOST,
        ...laned(rows.length, [...edges.values()]),
      }
    })
}

/** A card's rows: every task, or the ones worth seeing with a count for each run between them. */
function foldedIn(key, ids, by, open, first) {
  if (open || ids.length <= CARD_MOST) return ids.map((id) => ({ id, box: by.get(id), of: [id] }))
  const kept = new Set(ids.filter((id) => by.get(id).calls || by.get(id).here))
  for (const id of [...ids].sort(first)) {
    if (kept.size >= CARD_KEEP) break
    kept.add(id)
  }
  const rows = []
  for (const id of ids) {
    const last = rows.at(-1)
    if (kept.has(id)) rows.push({ id, box: by.get(id), of: [id] })
    else if (last !== undefined && last.box === null) last.of.push(id)
    else rows.push({ id: `more:${key}:${id}`, box: null, of: [id] })
  }
  // A count of one takes the room of the task itself.
  return rows.map((row) =>
    row.box === null && row.of.length === 1
      ? { ...row, id: row.of[0], box: by.get(row.of[0]) }
      : row,
  )
}

/**
 * Which rail each row stands on, and which each line runs down. What leads to the same place shares
 * a rail, so twenty things one task waits for are two rails wide and not twenty; a wait the chain
 * already says (a before b before c, and a before c) is not drawn a second time.
 */
function laned(n, edges) {
  const ins = Array.from({ length: n }, () => [])
  for (const [a, b] of edges) ins[b].push(a)
  for (const [b, on] of ins.entries()) if (on.length > 1) ins[b] = direct(on, ins)
  const outs = Array.from({ length: n }, () => [])
  for (const [b, on] of ins.entries()) for (const a of on) outs[a].push(b)

  /** For each rail in use, the rows it still leads to, in order. */
  const open = []
  const lanes = []
  const lines = []
  /** How many waits of a row are not drawn, for want of a rail. */
  const undrawn = Array(n).fill(0)
  const free = (near) => {
    const made = [...Array(open.length + 1).keys()].filter((lane) => (open[lane] ?? null) === null)
    const crossed = (lane) => {
      const [a, b] = lane < near ? [lane, near] : [near, lane]
      return open.slice(a + 1, b).filter((one) => one !== null && one !== undefined).length
    }
    return made.sort((a, b) => crossed(a) - crossed(b) || a - b)[0]
  }
  for (let i = 0; i < n; i++) {
    const coming = []
    for (const [lane, to] of open.entries()) if (to?.[0] === i) coming.push(lane)
    const mine = coming.find((lane) => open[lane].length === 1) ?? free(coming[0] ?? 0)
    lanes[i] = mine
    for (const lane of coming) open[lane] = open[lane].length === 1 ? null : open[lane].slice(1)
    const to = outs[i].sort((a, b) => a - b)
    if (to.length === 0) continue
    const same = open.findIndex((one) => one?.join() === to.join())
    // The last rail is only ever stood on, so there is always somewhere to stand.
    if (same === -1 && mine >= LANES - 1) {
      for (const b of to) undrawn[b] += 1
      continue
    }
    if (same === -1) open[mine] = to
    for (const b of to) lines.push({ from: i, to: b, lane: same === -1 ? mine : same })
  }
  return { lanes, lines, undrawn, wide: Math.max(0, ...lanes) + 1 }
}

/** Of what a row waits for, what nothing else it waits for is already behind. */
function direct(on, ins) {
  const implied = new Set()
  const seen = new Set()
  const edge = [...on]
  while (edge.length > 0) {
    for (const back of ins[edge.pop()]) {
      implied.add(back)
      if (seen.has(back)) continue
      seen.add(back)
      edge.push(back)
    }
  }
  return on.filter((one) => !implied.has(one))
}

const railAt = (lane) => RAIL.first + lane * RAIL.wide

/** One line as a path, from the middle of one row's mark to another's. `ys` is where each is. */
export function lineIn({ lanes }, { from, to, lane }, ys) {
  const [xa, xb, x] = [railAt(lanes[from]), railAt(lanes[to]), railAt(lane)]
  const [ya, yb] = [ys[from], ys[to]]
  const r = RAIL.turn
  const out = xa === x ? '' : `H${x + (xa > x ? r : -r)}Q${x} ${ya} ${x} ${ya + r}`
  const turn = xb === x ? `V${yb}` : `V${yb - r}Q${x} ${yb} ${x + (xb > x ? r : -r)} ${yb}H${xb}`
  return `M${xa} ${ya}${out}${turn}`
}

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

/** Why one thing waits for another, where somebody wrote more than that it does. */
const reasonOf = (wait, name) => {
  const why = wait.why.trim()
  const bare = why.toLowerCase().replace(/^after\s+/, '')
  const said = [name, wait.from, wait.from.slice(wait.from.indexOf('/') + 1)]
  return said.some((one) => one.toLowerCase() === bare) ? '' : why
}

/**
 * The drawing: `update(plan)`. `acts(box)` is the presses a pressed task has besides opening it, as
 * nodes with a key that says when they changed, and `says`, what they know of when it starts.
 */
export function pictureOf(ctx, { acts = () => null } = {}) {
  const node = el('div', { class: 'pl' })
  const opened = new Set()
  /** The task pressed, whose reasons are said and whose chain is lit. */
  let chosen = null
  let last = null

  const redraw = () => {
    if (last !== null) draw(last)
  }
  const size = globalThis.ResizeObserver ? new ResizeObserver(() => redraw()) : null
  size?.observe(node)

  function rowNode(row) {
    const press = el('button', { class: 'pl-p', attrs: { type: 'button' } })
    const mark = markOf('off')
    if (row.box === null) {
      press.addEventListener('click', () => {
        const item = press.parentNode
        const at = [...item.parentNode.children].indexOf(item)
        const list = item.parentNode
        opened.add(item.tadeCard)
        redraw()
        list.children[at]?.querySelector('button')?.focus({ preventScroll: true })
      })
      return into(
        el('li', { class: 'pl-row is-more' }),
        into(press, mark, el('b', { class: 'pl-t' })),
      )
    }
    press.addEventListener('click', () => {
      const id = press.parentNode.getAttribute('data-key')
      chosen = chosen === id ? null : id
      redraw()
    })
    into(
      press,
      mark,
      into(
        el('span', { class: 'pl-n' }),
        el('b', { class: 'pl-t' }),
        el('span', { class: 'pl-o' }),
      ),
      el('span', { class: 'sr-only' }),
      el('span', { class: 'pl-st' }),
    )
    return into(el('li', { class: 'pl-row' }), press, el('div', { class: 'pl-d' }))
  }

  function rowIn(item, row, card, plan, lit, names) {
    const [press, detail] = item.children
    const mark = press.firstChild
    item.tadeCard = card.key
    const at = card.rows.indexOf(row)
    const x = railAt(card.lanes[at])
    if (mark.style.left !== `${x - 9}px`) mark.style.left = `${x - 9}px`
    classOn(item, 'is-dim', lit !== null && !row.of.some((id) => lit.has(id)))
    if (row.box === null) {
      textIn(press.lastChild, `${row.of.length} more`)
      textIn(mark.firstChild, '⋮')
      return
    }
    const { box } = row
    const [name, other] = press.children[1].children
    markIn(mark, box.mark)
    textIn(name, box.name)
    textIn(other, box.other)
    other.hidden = box.other === ''
    const on = plan.waits.filter((one) => one.to === box.id)
    const after = on.map((one) => names.get(one.from)).join(', ')
    textIn(press.children[2], after === '' ? '' : `after ${after}`)
    const left = card.undrawn[at]
    textIn(press.children[3], left === 0 ? box.word : `${box.word}, ${left} ahead`)
    const open = chosen === box.id
    for (const [klass, is] of [
      ['is-work', box.work],
      ['is-calls', box.calls],
      ['is-next', box.next],
      ['is-here', box.here],
      ['is-open', open],
    ])
      classOn(item, klass, is)
    if (box.here) press.setAttribute('aria-current', 'true')
    else press.removeAttribute('aria-current')
    press.setAttribute('aria-expanded', open ? 'true' : 'false')
    detail.hidden = !open
    if (open) detailIn(detail, box, on, names)
  }

  /** What a pressed task says: what it is at, what it waits for and why, and where to go. */
  function detailIn(detail, box, on, names) {
    const more = acts(box)
    const is = JSON.stringify([
      box.says,
      box.cost,
      on,
      [...on].map((one) => names.get(one.from)),
      more?.key,
      more?.says,
    ])
    if (detail.tadeIs === is) return
    detail.tadeIs = is
    const to = (id) =>
      pathOf({
        ...ctx.place(),
        view: 'agents',
        project: projectOf(id),
        of: '',
        at: '',
        item: null,
        task: id,
      })
    const lines = [[box.says, more?.says, box.cost].filter(Boolean).join(' · ')]
      .filter(Boolean)
      .map((text) => el('p', { text }))
    for (const [at, wait] of on.entries()) {
      const name = names.get(wait.from)
      const why = reasonOf(wait, name)
      lines.push(
        into(
          el('p', { class: 'pl-why' }),
          el('span', { text: at === 0 ? 'Waits for ' : 'and ' }),
          el('b', { text: name }),
          why === '' ? null : el('span', { text: `: ${why}` }),
        ),
      )
    }
    const row = el('div', { class: 'pl-acts' })
    if (box.row !== null && !box.here)
      into(row, el('a', { class: 'btn', text: 'Open', attrs: { href: to(box.id) } }))
    into(row, ...(more?.nodes ?? []))
    detail.replaceChildren(...lines, row)
  }

  function cardNode() {
    const lines = svg('svg', { class: 'pl-lines', 'aria-hidden': 'true', focusable: 'false' })
    const fewer = el('button', { class: 'pl-fewer', text: 'Show fewer', attrs: { type: 'button' } })
    const card = into(el('div', { class: 'pl-card' }), lines, el('ol'), fewer)
    fewer.addEventListener('click', () => {
      opened.delete(card.getAttribute('data-key'))
      redraw()
      card.querySelector('.is-more button')?.focus({ preventScroll: true })
      card.scrollIntoView?.({ block: 'nearest' })
    })
    return card
  }

  function draw(plan) {
    last = plan
    if (!plan.boxes.some((box) => box.id === chosen)) chosen = null
    const lit = chosen === null ? null : onPath(chosen, plan.waits)
    const names = new Map(plan.boxes.map((box) => [box.id, box.name]))
    const cards = cardsOf(plan, opened)
    keyed(
      node,
      cards,
      (card) => card.key,
      cardNode,
      (item, card) => {
        const [, list, fewer] = item.children
        list.style.setProperty('--rail', `${railAt(card.wide - 1) + RAIL.after}px`)
        keyed(
          list,
          card.rows,
          (row) => row.id,
          rowNode,
          (one, row) => rowIn(one, row, card, plan, lit, names),
        )
        fewer.hidden = !(card.folds && opened.has(card.key))
      },
    )
    // Read once every word is in and no sooner: a name of two lines moves only what is under it.
    const spots = cards.map((_, c) =>
      [...node.children[c].children[1].children].map(
        (row) => row.offsetTop + (row.firstChild.offsetHeight || 0) / 2,
      ),
    )
    for (const [c, card] of cards.entries())
      linesIn(node.children[c].firstChild, card, spots[c], lit)
  }

  function linesIn(lines, card, ys, lit) {
    const on = (row) => lit !== null && card.rows[row].of.some((id) => lit.has(id))
    const drawn = card.lines.map((line) => ({
      d: lineIn(card, line, ys),
      from: card.rows[line.from].id,
      to: card.rows[line.to].id,
      lit: on(line.from) && on(line.to),
    }))
    const is = JSON.stringify(drawn)
    if (lines.tadeIs === is) return
    lines.tadeIs = is
    lines.replaceChildren(
      // What is lit is drawn last, over what it shares a rail with.
      ...drawn
        .sort((a, b) => Number(a.lit) - Number(b.lit))
        .map((one) =>
          svg('path', {
            d: one.d,
            'data-from': one.from,
            'data-to': one.to,
            class: one.lit ? 'is-lit' : '',
          }),
        ),
    )
  }

  return {
    node,
    update: draw,
    /** Another plan: what was opened or pressed in the one before is not in it. */
    reset() {
      opened.clear()
      chosen = null
    },
  }
}
