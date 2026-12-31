// Who works for one orchestrator, over its conversation (`team-graph.js`) and in full from the top
// bar (`team-screen.js`): where each agent stands under it, what each was last told, and what has just been said between them. Pure: rows and lines in, boxes
// and flights out (`test/desk-team.test.ts`). What state work is in is the machine's (`folds.js`).

import { agentCost, agentTokens, workedElapsed } from '../figures.js'
import { toolNamed } from '../glyphs.js'
import { rowMark } from './folds.js'
import { briefSaid, callSaid } from './talk-items.js'

/** How long a finished agent stays, in minutes, once it was seen; null is for good. */
export const LEAVES = [5, 10, 30, 60, null]
export const LEAVE = 10

/** One that finished this long ago has gone whether or not anybody saw it. */
const STALE_MS = 72 * 3_600_000

/** What is active comes first, then what rests, then what is over; within each, oldest first. */
const TIERS = { need: 0, fail: 0, work: 0, review: 1, idle: 1, done: 2 }

/** The calls that say something to an agent, by what each is called (`toolNamed`). */
const TELLS = /^(tade · tade )?(steer|task create|run start)$/

const timeOf = (at) => {
  const was = typeof at === 'string' ? Date.parse(at) : Number.NaN
  return Number.isNaN(was) ? 0 : was
}

/**
 * The agent a call told something, and the words: `task · "words"`, or `project · name · "words"`
 * where it made one. Null for any other call, and for an agent that is not here.
 */
export function toldBy(line, byId) {
  if (line.kind !== 'tool' || !TELLS.test(toolNamed(line.tool ?? ''))) return null
  const parts = briefSaid(line.call?.brief).split(' · ')
  for (let at = 0; at < parts.length; at++) {
    const alone = byId.get(parts[at])
    const row = alone ?? byId.get(`${parts[at]}/${parts[at + 1]}`)
    if (row === undefined) continue
    const rest = parts.filter(
      (part, n) => n !== at && (alone || n !== at + 1) && part !== 'now true',
    )
    return { row, words: rest.join(' · ') }
  }
  return null
}

/** The agents of a list of rows that have a place here: neither queued work nor a stopped one. */
const agentsIn = (rows) => rows.filter((row) => row.kind === 'task' && row.group in TIERS)

/**
 * When a finished agent leaves: so long after it finished, or was first seen finished here, whichever
 * is later. Never one that asks, failed or waits for review, which is in another group. Null stays.
 */
export function leavesAt(row, seen, minutes) {
  if (row.group !== 'done') return null
  const ended = row.at ?? 0
  const looked = seen.get(row.key)
  if (looked !== undefined && looked - ended > STALE_MS) return ended
  if (minutes === null) return null
  return looked === undefined ? null : Math.max(ended, looked) + minutes * 60_000
}

/**
 * The boxes in their order, those that have left, and how many there are of each. `open` is the one
 * somebody has open, which never leaves from under them.
 */
export function teamIn(rows, { seen, minutes, now, open = null }) {
  const boxes = []
  const gone = []
  for (const row of agentsIn(rows)) {
    const at = leavesAt(row, seen, minutes)
    if (at !== null && at <= now && row.key !== open) gone.push(row)
    else boxes.push(row)
  }
  boxes.sort(
    (a, b) =>
      TIERS[a.group] - TIERS[b.group] ||
      timeOf(a.task.createdAt) - timeOf(b.task.createdAt) ||
      (a.key < b.key ? -1 : 1),
  )
  gone.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  const n = (group) => boxes.filter((row) => row.group === group).length
  return { boxes, gone, running: n('work'), need: n('need'), failed: n('fail'), done: n('done') }
}

/** Its counts, each with the tone it is painted in; none of nought but how many run. */
export function countsSaid(team) {
  return [
    { key: 'work', said: `${team.running} running` },
    { key: 'need', n: team.need, said: `${team.need} ${team.need === 1 ? 'needs' : 'need'} you` },
    { key: 'fail', n: team.failed, said: `${team.failed} failed` },
    { key: 'done', n: team.done, said: `${team.done} done` },
  ].filter((one) => one.n !== 0)
}

/** The panel's one-line head: a mark and a figure for each kind there is any of, never a 0. */
export function headMarks(team) {
  return [
    { key: 'work', n: team.running },
    { key: 'need', n: team.need },
    { key: 'fail', n: team.failed },
    { key: 'done', n: team.done },
  ].filter((one) => one.n > 0)
}

/** The groups a graph is drawn for: work that runs, asks or failed, and what has just finished. */
const DRAWN = new Set(['need', 'fail', 'work', 'done'])

/** Whether there is anything to draw it for. Agents that only rest leave it one line. */
export const isActive = (team) => team.boxes.some((row) => DRAWN.has(row.group))

/**
 * The agent another came from, where the machine recorded one and it is here too: `origin` names
 * the task whose agent found the work. Null is the orchestrator's own; nothing is ever guessed.
 */
export function parentOf(row, byId) {
  const from = row.task?.origin
  if (from?.kind !== 'agent') return null
  const parent = byId.get(from.name)
  return parent === undefined || parent.key === row.key ? null : parent
}

/** One agent's place in the graph: its circle and its name under it, and the room between rows. */
export const CELL = { circle: 30, high: 50, gap: 20, bus: 9, gutter: 12, least: 84, most: 136 }

/**
 * The graph under an orchestrator, laid out in `room` pixels: `cells` (`{ row, x, y }`, the middle of
 * a circle's top), the `lines` between them as rectangles (`{ x, y, w, h }`), the way a message goes
 * down to each (`ways`, by key) and how `high` it all is. Rows wrap where the room runs out: the
 * later ones hang from a line down the left, so no line crosses a name.
 */
export function graphOf(rows, room) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const kids = new Map()
  const tops = []
  for (const row of rows) {
    // Two that name each other would hang from nowhere: walked up, each has to reach the top.
    const met = new Set([row.key])
    let above = parentOf(row, byId)
    while (above !== null && !met.has(above.key)) {
      met.add(above.key)
      above = parentOf(above, byId)
    }
    const parent = above === null ? parentOf(row, byId) : null
    if (parent === null) tops.push(row)
    else kids.set(parent.key, [...(kids.get(parent.key) ?? []), row])
  }
  const across = Math.max(1, Math.floor((room - CELL.gutter) / CELL.least))
  const wide = Math.min(CELL.most, Math.floor((room - CELL.gutter) / Math.min(across, 4)))

  function sized(some, within) {
    const blocks = some.map((row) => {
      const its = kids.get(row.key)
      const under = its === undefined ? null : sized(its, Math.max(wide, within - CELL.gutter))
      return {
        row,
        under,
        w: Math.max(wide, under?.w ?? 0),
        h: CELL.high + (under?.h ?? 0),
      }
    })
    const all = blocks.reduce((sum, one) => sum + one.w, 0)
    const most = all <= within ? within : within - CELL.gutter
    const lines = []
    for (const one of blocks) {
      const last = lines.at(-1)
      if (last !== undefined && last.w + one.w <= most) {
        last.blocks.push(one)
        last.w += one.w
        last.h = Math.max(last.h, one.h)
      } else lines.push({ blocks: [one], w: one.w, h: one.h })
    }
    const gutter = lines.length > 1 ? CELL.gutter : 0
    return {
      lines,
      gutter,
      w: Math.max(...lines.map((one) => one.w)) + gutter,
      h: lines.reduce((sum, one) => sum + CELL.gap + one.h, 0),
    }
  }

  const out = { cells: [], lines: [], ways: new Map(), high: 0, wide }
  const flat = (from, to, y) =>
    out.lines.push({ x: Math.min(from, to) - 1, y: y - 1, w: Math.abs(to - from) + 2, h: 2 })
  const down = (x, from, to) => out.lines.push({ x: x - 1, y: from, w: 2, h: to - from })

  function placed(block, left, top, way) {
    const stem = left + block.w / 2
    const side = left + block.gutter / 2
    const first = top + CELL.bus
    let y = top
    down(stem, top, first)
    for (const [n, line] of block.lines.entries()) {
      const bus = y + CELL.bus
      const inner = left + block.gutter + (block.w - block.gutter - line.w) / 2
      const mids = []
      let x = inner
      for (const one of line.blocks) {
        const mid = x + one.w / 2
        const at = y + CELL.gap
        const turn = [
          [stem, first],
          ...(n === 0
            ? []
            : [
                [side, first],
                [side, bus],
              ]),
          [mid, bus],
          [mid, at],
        ]
        const its = [...way, [stem, top], ...turn]
        mids.push(mid)
        down(mid, bus, at)
        out.cells.push({ row: one.row, x: mid, y: at })
        out.ways.set(one.row.key, its)
        if (one.under !== null) {
          placed(one.under, mid - one.under.w / 2, at + CELL.high, its)
        }
        x += one.w
      }
      const ends = n === 0 ? [stem, ...(block.gutter > 0 ? [side] : [])] : [side]
      flat(Math.min(...mids, ...ends), Math.max(...mids, ...ends), bus)
      if (n > 0) down(side, y - block.lines[n - 1].h - CELL.gap + CELL.bus, bus)
      y += CELL.gap + line.h
    }
  }

  if (tops.length === 0) return out
  const whole = sized(tops, room)
  placed(whole, (room - whole.w) / 2, 0, [])
  out.high = whole.h
  return out
}

const momentIn = (at) => {
  if (at === null || at === undefined) return null
  const was = typeof at === 'number' ? at : Date.parse(at)
  return Number.isFinite(was) ? was : null
}

/**
 * A row's figures as the Agents side and the TUI draw them: tokens on its first line, worked time
 * and any key-paid money on its second; '' where nothing was said, never a nought.
 */
export function figuresOf(row, now) {
  const facts = row.task?.vitals?.row ?? null
  const worked = row.task?.vitals?.worked ?? null
  const elapsed = workedElapsed(
    worked === null ? null : { ...worked, since: momentIn(worked.since) },
    now,
  )
  return {
    tokens: agentTokens(facts?.spend),
    runtime: agentCost(facts?.spend, elapsed, worked?.unknown === true),
  }
}

/** What the orchestrator is doing: `{ state, tone, now }`. */
export function doingOf(team, lines, busy, byId) {
  if (busy) {
    const call = lines.findLast((line) => line.kind === 'tool' && line.outcome === 'running')
    const to = call === undefined ? null : toldBy(call, byId)
    const now =
      call === undefined
        ? 'Thinking'
        : to === null
          ? callSaid(call.tool, 'running')
          : `Telling ${to.row.name}`
    return { state: 'Working', tone: 'work', now }
  }
  const asks = team.boxes.filter((row) => row.group === 'need')
  if (asks.length > 0) {
    const more = asks.length === 1 ? ' needs you' : ` and ${asks.length - 1} more need you`
    return { state: 'Needs you', tone: 'need', now: `${asks[0].name}${more}` }
  }
  if (team.running > 0) {
    const agents = team.running === 1 ? '1 agent' : `${team.running} agents`
    return { state: 'Waiting', tone: 'idle', now: `Waiting for ${agents}` }
  }
  return { state: 'Quiet', tone: 'idle', now: 'Ready for your next message' }
}

/** What one was told, on a closed box: its start, and all of it once the box is open. */
export const TOLD_MOST = 160
export const toldSaid = (words, open) =>
  open || words.length <= TOLD_MOST ? words : `${words.slice(0, TOLD_MOST - 1).trimEnd()}…`

/** A box's state in a word, by its row's mark. */
const STATES = {
  need: 'Needs you',
  fail: 'Failed',
  work: 'Working',
  stall: 'Quiet for a while',
  review: 'In review',
  idle: 'Idle',
  done: 'Done',
}
export function boxSaid(row) {
  const mark = rowMark(row)
  const what = row.group === 'done' && row.what === 'Not running' ? 'Finished' : row.what
  const state = STATES[mark] ?? ''
  return { mark, state, what: what === state ? '' : what }
}

/** A row's second line: what it does, else its state in a word, so the line is never empty. */
export function lineSaid(row) {
  const { state, what } = boxSaid(row)
  return what || state
}

/** What there was at one paint, for the next to be held against (`flightsIn`). */
export function momentOf(rows, lines) {
  return {
    groups: new Map(agentsIn(rows).map((row) => [row.key, row.group])),
    last: lines.reduce((most, line) => Math.max(most, timeOf(line.at)), 0),
    ids: new Set(lines.map((line) => line.id)),
    open: new Set(lines.filter((line) => line.streaming === true).map((line) => line.id)),
  }
}

/** What an agent's change of state sends back to its orchestrator, by the group it is in now. */
const REPORTS = { need: 'need', fail: 'fail', done: 'done', review: 'done', idle: 'done' }

/**
 * What was said between two moments, oldest first: `{ from, to, tone }`, where `you` is the
 * conversation, `tade` the orchestrator and anything else a row's key. A line is new only where it
 * is later than all there were: a Tade started again numbers the old ones anew.
 */
export function flightsIn(was, rows, lines) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const flights = []
  const told = new Set()
  for (const line of lines) {
    const fresh = !was.ids.has(line.id) && line.read !== true && timeOf(line.at) >= was.last
    if (fresh && line.kind === 'asked') flights.push({ from: 'you', to: 'tade', tone: 'you' })
    const to = fresh ? toldBy(line, byId) : null
    if (to !== null) {
      told.add(to.row.key)
      flights.push({ from: 'tade', to: to.row.key, tone: 'tade' })
    }
    const answer = line.kind === 'reply' || line.kind === 'own'
    if (answer && line.streaming !== true && (fresh || was.open.has(line.id)))
      flights.push({ from: 'tade', to: 'you', tone: 'tade' })
  }
  for (const row of agentsIn(rows)) {
    const before = was.groups.get(row.key)
    if (before === row.group) continue
    const tone = REPORTS[row.group]
    if (before === undefined) {
      if (row.group === 'work' && !told.has(row.key))
        flights.push({ from: 'tade', to: row.key, tone: 'tade' })
    } else if (tone !== undefined && (TIERS[before] === 0 || row.group === 'need'))
      flights.push({ from: row.key, to: 'tade', tone })
  }
  return flights
}
