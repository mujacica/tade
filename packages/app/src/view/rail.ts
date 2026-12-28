import {
  type MachineCount,
  machineCountsOf,
  machineParts,
  type RailLine,
  railText,
} from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, sameTarget, type Target } from '../hits.ts'
import { keyCaps } from '../keys.ts'
import { RAIL, RAIL_FOOT } from '../layout.ts'
import { linkLine } from '../machines.ts'
import { type AppState, SPIN_MS } from '../model.ts'
import { MACHINE_TONES, type Skin } from '../skin.ts'
import { blank, box, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { BUTTONS, glyphed } from './foot.ts'
import { inboxFace, inboxLine, inboxPaint } from './inbox-tile.ts'
import { chosenView, type MachineView, machineViews } from './machine-view.ts'
import { paged } from './rows.ts'
import { noneYet, type ProjectMark } from './standing.ts'
import { clockOf, shortened } from './text.ts'

// The rail: down the left, the Inbox first — what waits on you on every
// machine, which is no one project's — then, under a rule, every machine the
// window draws, this one first. Drawn while a server is linked or anything
// waits on you (`resolveLayout`'s `rail`): with one machine and nothing
// waiting there is nothing to choose between, and the window is as it always
// was.
//
// **The tiles never move.** Column 0 is a tile's edge, column 1 a gap, the box
// the next `TILE.box` and then `TILE.after` columns of room before the divider,
// at every width. The box is two rows tall: a whole letter cell between two
// half rows. The edge follows the same shape. The unpainted halves leave a
// row's worth of space between boxes without adding a spacer row. Widening
// only draws what is to the right: from `RAIL.named` the name and status, from
// `RAIL.counted` the orchestrator's mark beside the name. The rail is a column
// of letters to choose between, and every column it takes is the sidebar's.
//
// **The edge says what is happening there, in one cell**: the most severe of
// what is on that machine, in the tones the agents' own marks are drawn in —
// violet waits on you, red failed, amber is going and breathes, green is
// settled (`edgeOf`). The agents' marks themselves are the side's and the
// tabs', and are not drawn here: a column of glyphs under the boxes read as
// noise beside the ones in the list.
//
// **The line under a name says what is going on there**, counted in words and
// in the same tones (`@tade/core`'s `rail-said.ts`, which the away view's rail
// reads too): `2 running · 1 waiting`, or `idle`, and the Inbox's what is in it,
// `2 questions · 1 document`, or `clear` — never `3 projects`, which said
// nothing about now. A server that is not answering says what it last said,
// quietly, with when (`lineOf`).
//
// **The one shown is laid on the selected ground across its whole tile, and
// only inside the rail**: both caps, the name and status rows, and the edge are
// inside it; the divider beside it stays a line, so nothing reaches into the
// sidebar's columns.
//
// Pure, like every region.

/** A machine's box: the letter it is told apart by, and the tone it is painted. */
export interface Badge {
  letter: string
  tone: number
}

/**
 * Each machine's letter and tone, in the order the machines are drawn.
 *
 * The letter is the name's first (this machine's, its last word's: `this Mac`
 * is `M`), or the next one no machine before it has — `lab` and `lambda` are
 * `L` and `A`. The tone is this machine's the first of `MACHINE_TONES`, and a
 * server's the one its name falls on, or the next free one where a machine
 * before it took that: stable from one day to the next, and unlinking one
 * server repaints none of the others but one whose name fell on the same tone.
 */
export function badgesOf(views: readonly Pick<MachineView, 'name' | 'here'>[]): Badge[] {
  const letters = new Set<string>()
  const taken = new Set<number>()
  const count = MACHINE_TONES.length
  return views.map((view) => {
    const word = view.here ? (view.name.split(' ').at(-1) ?? view.name) : view.name
    const candidates = [...word.toUpperCase()].filter((ch) => /[A-Z0-9]/.test(ch))
    const letter = candidates.find((ch) => !letters.has(ch)) ?? candidates[0] ?? '?'
    letters.add(letter)
    const first = view.here ? 0 : hashOf(view.name) % count
    let at = first
    for (let step = 0; step < count; step++) {
      const next = (first + step) % count
      if (!taken.has(next)) {
        at = next
        break
      }
    }
    taken.add(at)
    return { letter, tone: MACHINE_TONES[at] ?? 0 }
  })
}

/** A name's place on the wheel of tones: the same name, the same place, every day. */
function hashOf(name: string): number {
  let hash = 0
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return hash
}

/** What a machine's agents add up to, across its projects. */
function tallyOf(view: MachineView): {
  counts: Record<ProjectMark, number>
  stalled: number
  settled: boolean
} {
  const counts = noneYet()
  let settled = false
  let outstanding = 0
  let stalled = 0
  for (const { standing } of view.projects) {
    if (standing === undefined) continue
    for (const mark of Object.keys(counts) as ProjectMark[]) counts[mark] += standing.counts[mark]
    outstanding += standing.outstanding
    stalled += standing.stalled
    if (standing.settled) settled = true
  }
  return { counts, stalled, settled: settled && outstanding === 0 }
}

/** The tone each count is drawn in, as its mark is down the side. */
function toneOf(key: MachineCount | null, skin: Skin): (text: string) => string {
  if (key === 'waiting') return skin.waiting
  if (key === 'failing') return skin.bad
  if (key === 'running') return skin.busy
  if (key === 'done') return skin.done
  return skin.hint
}

/** A line as a tile draws it: each part in its tone, what goes between them quiet. */
interface Said {
  parts: { text: string; paint: (text: string) => string }[]
  sep: string
}

const quietly = (text: string, skin: Skin): Said => ({
  parts: [{ text, paint: skin.hint }],
  sep: '',
})

/**
 * The line under a machine's name, in `room` columns: what is going on there
 * (`machineParts`). A server that is not answering says what it last said,
 * all of it quiet and with when it said it, beside the mark its name wears —
 * or how its link stands where it never said anything, or nothing that fits.
 */
function lineOf(
  view: MachineView,
  tally: ReturnType<typeof tallyOf>,
  room: number,
  clock: (at: number) => string,
  skin: Skin,
): Said {
  const counts = machineCountsOf(tally.counts, tally.stalled)
  const link = view.remote === null ? null : linkLine(view.remote, clock)
  if (link === null) {
    const line = machineParts(counts, room)
    return {
      parts: line.parts.map((one) => ({ text: one.text, paint: toneOf(one.key, skin) })),
      sep: line.sep,
    }
  }
  const remote = view.remote
  if (remote?.heard && remote.asOf !== null && remote.link !== 'ended') {
    const at = clock(remote.asOf)
    for (const after of [` · as of ${at}`, ` · ${at}`]) {
      const line: RailLine = machineParts(counts, room - after.length)
      const text = `${railText(line)}${after}`
      if (text.length <= room) return quietly(text, skin)
    }
  }
  return quietly(link, skin)
}

/** The Inbox's tile: what it is pressed as. Its colour is its mood's (`inboxFace`). */
export const INBOX_TILE: Target = { kind: 'action', name: 'side:decisions' }

/** The Threads place's tile, under the Inbox's (THREADS.md §4): what it is pressed as. */
export const THREADS_TILE: Target = { kind: 'action', name: 'side:threads' }

/** The Threads tile's ground: Tade's own amber dimmed, so it is never a machine's or the Inbox's. */
const THREADS_TONE = 179

/**
 * The Threads tile's face: always `#`, so it is never read as a count of
 * what waits — that is the Inbox's, and a question is counted there once —
 * and the line under its name saying how many threads have words new since
 * you looked, or `quiet`.
 */
function threadsTile(frame: Frame, skin: Skin): Pick<TileOf, 'label' | 'tone' | 'edge' | 'line'> {
  const facts = frame.threads
  const area = facts === undefined || 'loading' in facts ? null : facts.area
  // Threads with words new since you looked, never lines; what waits on you is the Inbox's count, never here.
  const unread = area === null ? 0 : area.channels.reduce((sum, one) => sum + one.unread, 0)
  return {
    label: '#',
    tone: THREADS_TONE,
    edge: null,
    line: (room) => {
      const parts: Said['parts'] = []
      if (unread > 0) parts.push({ text: `${unread} unread`, paint: skin.signal })
      if (parts.length === 0)
        parts.push({ text: area === null ? 'channels' : 'quiet', paint: skin.hint })
      const fits = parts.map((one) => one.text).join(' · ').length <= room
      return { parts: fits ? parts : parts.slice(0, 1), sep: ' · ' }
    },
  }
}

/** The columns a tile's box takes, and the room after it before the divider. */
const TILE = { box: 3, after: 1 } as const

/**
 * The edge a tile wears: the most severe of what is on that machine, in the
 * tones the marks are said in — what waits on you, what failed, what is going,
 * or everything settled — and nothing where nothing is happening there.
 */
type Edge = 'waiting' | 'bad' | 'busy' | 'done' | null

function edgeOf(view: MachineView, tally: ReturnType<typeof tallyOf>): Edge {
  if (!view.here && view.link !== 'live') return null
  if (tally.counts['needs-you'] > 0) return 'waiting'
  if (tally.counts.failed > 0) return 'bad'
  if (tally.counts.working > 0 || (view.talk?.mark ?? '') !== '') return 'busy'
  return tally.settled ? 'done' : null
}

/**
 * Whether a working edge is at the dim end of its breath at `now`: a step down
 * the same hue and back, on the spinner's own clock, so it costs no frame the
 * spinner does not already ask for. What waits on you and what failed are
 * steady: something you are asked must never flicker — but for the Inbox's
 * own brief pulse when something arrives or goes long unseen (`inboxFace`).
 */
export function breathesOut(now: number): boolean {
  return Math.floor(now / (SPIN_MS * 5)) % 2 === 1
}

/** What pressing one of the window's buttons at the rail's foot is. */
export const footTarget = (action: string): Target => ({ kind: 'action', name: action })

/**
 * The window's own buttons at the rail's foot, under a rule: Settings,
 * Extensions and the awake hold, the three that are no machine's and no
 * project's, glued to the bottom so the row along the window's foot is the
 * figures' alone. Each is one row laid as a tile's name row is — the edge
 * column, a box the width of a machine's letter with a glyph in it
 * (`glyphed`), and from `RAIL.named` its name — so the column of boxes runs on
 * down past the machines. Lit under the pointer across the rail like a tile,
 * and what each does is said beside it then (`railTip`).
 *
 * The edge says what wants somebody, as a tile's does: violet beside
 * Extensions while some need setting up or are broken — the count is said
 * beside the name where the rail is open — and red beside the hold while it is
 * held, the state worth seeing from across the room.
 */
export function railFoot(
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const rows: { text: string; hits: Hit[] }[] = [{ text: skin.chrome('─'.repeat(width)), hits: [] }]
  const named = width >= RAIL.named
  const room = Math.max(0, width - (2 + TILE.box + TILE.after) - 1)
  for (const button of BUTTONS) {
    const target = footTarget(button.action)
    const { glyph, name, look } = glyphed(button, frame)
    const needed = button.action === 'extensions' ? (frame.extensionsNeedYou ?? 0) : 0
    const held = button.action === 'awake' && frame.awake?.held === true
    const edge: Edge = needed > 0 ? 'waiting' : held ? 'bad' : null
    const lit = sameTarget(pointer.hover, target)
    const row = new Row(width, skin, pointer)
    if (edge === null) row.space()
    else row.text('▌', (text) => skin.railEdge(edge, false, text), target)
    row.space().chip(glyph, target, look).space(TILE.after)
    if (named) {
      const badge = needed > 0 ? ` ${needed} ` : ''
      row.text(
        shortened(name, Math.max(1, room - (badge === '' ? 0 : badge.length + 1))),
        lit ? skin.link : skin.tab,
        target,
      )
      if (badge !== '') row.space().text(badge, skin.badge, target)
    }
    // The whole row is the button, and lit under the pointer as a tile is.
    const built = row.build()
    const hits = [{ row: 0, from: 0, to: width - 1, target }, ...built.hits]
    rows.push({ text: lit ? skin.hovered(built.text) : built.text, hits })
  }
  return rows
}

/**
 * What one of the buttons at the rail's foot does, said beside it while the
 * pointer is on it: a small card over the side's edge, its name, a line on what
 * it does and the key that does the same — since the box alone is a glyph, and
 * a glyph is learnt, not read. Null while the pointer is on none of them.
 */
export function railTip(
  hover: Target | null,
  frame: Frame,
  skin: Skin,
): { drawn: Drawn; index: number } | null {
  if (hover === null || hover.kind !== 'action') return null
  const index = BUTTONS.findIndex((one) => one.action === hover.name)
  const button = BUTTONS[index]
  if (button === undefined) return null
  const { name, says, key } = glyphed(button, frame)
  const lines = [says, ...(key === null ? [] : [key])]
  const inner = Math.min(44, Math.max(widthOf(name) + 4, ...lines.map((one) => widthOf(one) + 2)))
  const rows = [
    new Row(inner, skin)
      .space()
      .text(shortened(says, inner - 2), skin.hint)
      .build(),
    ...(key === null
      ? []
      : [
          /\+/.test(key) || key.length <= 3
            ? new Row(inner, skin).keys(keyCaps(key)).build()
            : new Row(inner, skin)
                .space()
                .text(shortened(key, inner - 2), skin.where)
                .build(),
        ]),
  ]
  return { drawn: box(name, rows, inner + 2, skin), index }
}

/** One tile as the rail lays it: what it is, and what it says beside its box. */
interface TileOf {
  label: string
  tone: number | null
  edge: Edge
  /** Its edge at the dim half of a pulse, whatever its tone (the Inbox's). */
  dim?: boolean
  target: Target
  on: boolean
  name: string
  /** The line under its name, fitted to the columns it has. */
  line: (room: number) => Said
  marks: { text: string; paint: (text: string) => string }[]
}

/**
 * The rail, `width` columns by `height` rows: nothing at all where `width` is
 * none, which is every window with no server linked and nothing waiting.
 *
 * Its first tile is the **Inbox**: amber while nothing waits on you, violet
 * with the count of what does on every machine (`inboxFace`) — and under a
 * rule each machine. The tile that is shown — the Inbox while DECISIONS is
 * open, else the machine you stand on — highlights its whole tile within the
 * rail's own width.
 *
 * More tiles than the rows hold, and it scrolls as every other list does
 * (`paged`, the `rail` area).
 */
export function renderRail(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  /** The window's own buttons glued to the foot (`railHoldsButtons`), under the tiles. */
  buttons = false,
): Drawn {
  if (width <= 0) return { rows: [], hits: [] }
  if (buttons) {
    const room = Math.max(1, height - RAIL_FOOT)
    const tiles = renderRail(state, frame, width, room, skin, pointer)
    const rows = [...tiles.rows]
    while (rows.length < room) rows.push(blank(width).text)
    const foot = stack(railFoot(frame, width, skin, pointer))
    return {
      rows: [...rows, ...foot.rows],
      hits: [...tiles.hits, ...foot.hits.map((hit) => ({ ...hit, row: hit.row + room }))],
    }
  }
  const now = frame.now ?? 0
  const clock = clockOf(frame)
  const views = machineViews(state, frame)
  const inbox = state.side === 'decisions'
  const threads = state.side === 'threads'
  const chosen = inbox || threads ? undefined : chosenView(views, state.machine)
  const badges = badgesOf(views)
  const named = width >= RAIL.named
  const counted = width >= RAIL.counted
  const inboxed = inboxFace(frame)
  const tiles: TileOf[] = []
  tiles.push({
    label: inboxed.label,
    tone: inboxed.tone,
    edge: inboxed.edge,
    dim: inboxed.dim,
    target: INBOX_TILE,
    on: inbox,
    name: 'Inbox',
    line: (room) => {
      const line = inboxLine(frame, room)
      return {
        parts: line.parts.map((one) => ({ text: one.text, paint: inboxPaint(one.key, skin) })),
        sep: line.sep,
      }
    },
    marks: [],
  })
  tiles.push({
    ...threadsTile(frame, skin),
    target: THREADS_TILE,
    on: threads,
    name: 'Threads',
    marks: [],
  })
  views.forEach((view, i) => {
    const badge = badges[i] ?? { letter: '?', tone: MACHINE_TONES[0] ?? 0 }
    const tally = tallyOf(view)
    const up = view.here || view.link === 'live' || view.link === 'linking'
    const talk = counted && up ? (view.talk?.mark ?? '') : ''
    tiles.push({
      label: badge.letter,
      tone: up ? badge.tone : null,
      edge: edgeOf(view, tally),
      target: { kind: 'machine', machine: view.here ? null : view.name },
      on: view === chosen,
      name: view.here || up ? view.name : `${view.name} ${view.mark}`,
      line: (room) => lineOf(view, tally, room, clock, skin),
      marks: talk === '' ? [] : [{ text: talk, paint: skin.busy }],
    })
  })
  const dim = breathesOut(now)
  const lay = (wide: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = []
    // The words start after the box and its room, and stop a column short of the edge.
    const room = Math.max(0, wide - (2 + TILE.box + TILE.after) - 1)
    tiles.forEach((tile, i) => {
      // The rule falls under the Inbox and Threads, which are every machine's, above the machines.
      if (i === 2) rows.push({ text: skin.chrome('─'.repeat(wide)), hits: [] })
      const lit = sameTarget(pointer.hover, tile.target)
      const ground = (row: { text: string; hits: Hit[] }) =>
        tile.on
          ? { ...row, text: skin.selected(row.text) }
          : lit
            ? { ...row, text: skin.hovered(row.text) }
            : row
      const edgeOn = (row: Row, glyph: string): void => {
        const edge = tile.edge
        if (edge === null) row.space()
        else {
          row.text(
            glyph,
            (text) => skin.railEdge(edge, tile.dim === true || (edge === 'busy' && dim), text),
            tile.target,
          )
        }
      }
      // The label on the box's name row: a letter, or a count of one or two,
      // bracketed with no colour where the brackets fit.
      const bracketed = `[${tile.label}]`
      const label = skin.colour || bracketed.length > TILE.box ? tile.label : bracketed
      const left = Math.floor((TILE.box - label.length) / 2)
      const face = `${' '.repeat(Math.max(0, left))}${label}`.padEnd(TILE.box)
      const boxRow = (edge: string, half?: '▄' | '▀'): Row => {
        const row = new Row(wide, skin, pointer)
        edgeOn(row, edge)
        row.space()
        if (half === undefined) row.text(face, (text) => skin.tile(text, tile.tone), tile.target)
        else if (skin.colour)
          row.text(half.repeat(TILE.box), (text) => skin.tileHalf(text, tile.tone), tile.target)
        else row.space(TILE.box)
        row.space(TILE.after)
        return row
      }
      // The cap belongs to the row too: the ground covers the tile and its edge,
      // not just the words beside them.
      rows.push(ground(boxRow('▖', '▄').build()))
      const row = boxRow('▌')
      if (named) {
        const wideMarks = tile.marks.map((one) => one.text).join(' ').length
        row.text(
          shortened(tile.name, Math.max(1, room - (wideMarks > 0 ? wideMarks + 1 : 0))),
          tile.on ? skin.you : lit ? skin.link : skin.tab,
          tile.target,
        )
        if (wideMarks > 0)
          row.right((r) => {
            tile.marks.forEach((one, n) => {
              if (n > 0) r.space()
              r.text(one.text, one.paint)
            })
            r.space()
          })
      }
      rows.push(ground(row.build()))
      const under = boxRow('▘', '▀')
      if (named) {
        // Opened, the row under the name says how it stands.
        const { parts, sep } = tile.line(room)
        const whole = parts.map((one) => one.text).join(sep)
        // Fitted where it was made (`rail-said.ts`); cut only where even one count could not be.
        if (whole.length > room || parts.length === 0)
          under.text(shortened(whole, Math.max(1, room)), skin.hint, tile.target)
        else
          parts.forEach((one, n) => {
            if (n > 0) under.text(sep, skin.hint, tile.target)
            under.text(one.text, one.paint, tile.target)
          })
      }
      rows.push(ground(under.build()))
    })
    return rows
  }
  return stack(paged(lay, height, width, 'rail', state, skin))
}
