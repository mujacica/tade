import { waitingCounts } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, sameTarget, type Target } from '../hits.ts'
import { RAIL } from '../layout.ts'
import { linkLine } from '../machines.ts'
import { type AppState, markGlyph, offsetOf, SPIN_MS } from '../model.ts'
import { MACHINE_TONES, type Skin } from '../skin.ts'
import { type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { inboxWhose } from './decisions.ts'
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
// at every width; every tile takes `TILE.rows` rows and a blank one under it.
// Widening the rail only draws what is to the right: from `RAIL.named` the name
// on the box's first row and a line on its second, from `RAIL.counted` the
// counted marks beside the name.
//
// **The edge says what is happening there, in one cell**: the most severe of
// what is on that machine, in the tones the agents' own marks are drawn in —
// violet waits on you, red failed, amber is going and breathes, green is
// settled (`edgeOf`). The agents' marks themselves are the side's and the
// tabs', and are not drawn here: a column of glyphs under the boxes read as
// noise beside the ones in the list.
//
// **The one shown is open, never barred**: laid on the selected row's ground,
// which the divider beside it takes too (`openRows`), so it is the tab of the
// page next to it.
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

/**
 * The marks the rail counts and says, most urgent first: what is waiting on
 * you, what went wrong, what is going. What is only sitting there — idle at
 * its prompt, queued, stopped, parked — says nothing from here; the side says
 * it once you stand there, and a `○` for a stopped agent would read as the
 * machine being down.
 */
const SAID: readonly ProjectMark[] = ['needs-you', 'failed', 'working']

/** What a machine's agents add up to, across its projects. */
function tallyOf(view: MachineView): { counts: Record<ProjectMark, number>; settled: boolean } {
  const counts = noneYet()
  let settled = false
  let outstanding = 0
  for (const { standing } of view.projects) {
    if (standing === undefined) continue
    for (const mark of Object.keys(counts) as ProjectMark[]) counts[mark] += standing.counts[mark]
    outstanding += standing.outstanding
    if (standing.settled) settled = true
  }
  return { counts, settled: settled && outstanding === 0 }
}

/** The tone each said mark is drawn in, as it is down the side. */
function toneOf(mark: ProjectMark, skin: Skin): (text: string) => string {
  if (mark === 'needs-you') return skin.waiting
  if (mark === 'failed') return skin.bad
  return skin.busy
}

/** The line under a machine's name: how its link stands, or what is on it. */
function lineOf(view: MachineView, clock: (at: number) => string): string {
  const link = view.remote === null ? null : linkLine(view.remote, clock)
  if (link !== null) return link
  const count = view.projects.length
  return count === 0 ? 'no projects' : count === 1 ? '1 project' : `${count} projects`
}

/** The Inbox's tile: what it is pressed as, and its tone. */
export const INBOX_TILE: Target = { kind: 'action', name: 'side:decisions' }
/** The violet waiting is said in, as a ground: the Inbox's tile is always it. */
const INBOX_TONE = 176

/** The columns a tile's box takes, and the room after it before the divider. */
export const TILE = { box: 5, rows: 3, after: 2 } as const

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
 * steady: something you are asked must never flicker.
 */
export function breathesOut(now: number): boolean {
  return Math.floor(now / (SPIN_MS * 5)) % 2 === 1
}

/** One tile as the rail lays it: what it is, and what it says beside its box. */
interface TileOf {
  label: string
  tone: number | null
  edge: Edge
  target: Target
  on: boolean
  name: string
  line: string
  marks: { text: string; paint: (text: string) => string }[]
}

/**
 * The rail, `width` columns by `height` rows: nothing at all where `width` is
 * none, which is every window with no server linked and nothing waiting.
 *
 * Its first tile is the **Inbox**, violet with the count of what waits on you
 * on every machine, and under a rule each machine. A tile is three rows: its
 * edge down the left in the most severe tone of what is there (`edgeOf`), a
 * gap, its box (`TILE.box` wide, the letter in the middle row) and two columns
 * of room. The one shown — the Inbox while DECISIONS is open, else the machine
 * you stand on — is **open**: laid on the row ground of the selected row, which
 * runs on into the divider beside it (`view.ts`), so it reads as the tab of the
 * page beside it rather than as one more box with a second bar on it.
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
): Drawn {
  if (width <= 0) return { rows: [], hits: [] }
  const now = frame.now ?? 0
  const clock = clockOf(frame)
  const views = machineViews(state, frame)
  const inbox = state.side === 'decisions'
  const chosen = inbox ? undefined : chosenView(views, state.machine)
  const badges = badgesOf(views)
  const named = width >= RAIL.named
  const counted = width >= RAIL.counted
  const counts = waitingCounts(frame.waiting ?? [])
  const tiles: TileOf[] = []
  tiles.push({
    label: counts.total > 99 ? '99' : String(counts.total),
    tone: INBOX_TONE,
    edge: counts.total > 0 ? 'waiting' : null,
    target: INBOX_TILE,
    on: inbox,
    name: 'Inbox',
    line:
      counts.total === 0
        ? 'nothing waits'
        : counts.unseen > 0
          ? `${counts.unseen} new`
          : inboxWhose(frame, true),
    marks: [],
  })
  views.forEach((view, i) => {
    const badge = badges[i] ?? { letter: '?', tone: MACHINE_TONES[0] ?? 0 }
    const tally = tallyOf(view)
    const up = view.here || view.link === 'live' || view.link === 'linking'
    const said = counted ? SAID.filter((mark) => tally.counts[mark] > 0) : []
    const talk = counted && up ? (view.talk?.mark ?? '') : ''
    tiles.push({
      label: badge.letter,
      tone: up ? badge.tone : null,
      edge: edgeOf(view, tally),
      target: { kind: 'machine', machine: view.here ? null : view.name },
      on: view === chosen,
      name: view.here || up ? view.name : `${view.name} ${view.mark}`,
      line: lineOf(view, clock),
      marks: [
        ...said.map((mark) => ({
          text: `${markGlyph(mark, now)}${tally.counts[mark]}`,
          paint: toneOf(mark, skin),
        })),
        ...(talk === '' ? [] : [{ text: talk, paint: skin.busy }]),
      ],
    })
  })
  const dim = breathesOut(now)
  const lay = (wide: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = []
    // The words start after the box and its room, and stop a column short of the edge.
    const room = Math.max(0, wide - (2 + TILE.box + TILE.after) - 1)
    tiles.forEach((tile, i) => {
      if (i === 1) rows.push({ text: skin.chrome('─'.repeat(wide)), hits: [] })
      const lit = sameTarget(pointer.hover, tile.target)
      const ground = (row: { text: string; hits: Hit[] }) =>
        tile.on
          ? { ...row, text: skin.selected(row.text) }
          : lit
            ? { ...row, text: skin.hovered(row.text) }
            : row
      for (let at = 0; at < TILE.rows; at++) {
        const row = new Row(wide, skin, pointer)
        if (tile.edge === null) row.space()
        else {
          const edge = tile.edge
          row.text('▌', () => skin.railEdge(edge, edge === 'busy' && dim), tile.target)
        }
        row.space()
        const middle = at === 1
        // The label in the middle of the box: a letter, or a count of one or two.
        const label = skin.colour ? tile.label : `[${tile.label}]`
        const left = Math.floor((TILE.box - label.length) / 2)
        const face = middle ? `${' '.repeat(left)}${label}`.padEnd(TILE.box) : ' '.repeat(TILE.box)
        row.text(face, () => skin.tile(face, tile.tone), tile.target)
        row.space(TILE.after)
        if (named && at === 0) {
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
        if (named && at === 1)
          row.text(shortened(tile.line, Math.max(1, room)), skin.hint, tile.target)
        rows.push(ground(row.build()))
      }
      rows.push({ text: ' '.repeat(wide), hits: [] })
    })
    return rows
  }
  return stack(paged(lay, height, width, 'rail', state, skin))
}

/** The rows the open tile takes, from the rail's top, for the divider beside it to open onto: none where it is scrolled out. */
export function openRows(state: AppState, frame: Frame, height: number): readonly number[] {
  const views = machineViews(state, frame)
  const inbox = state.side === 'decisions'
  const chosen = inbox ? undefined : chosenView(views, state.machine)
  const at = inbox ? 0 : views.indexOf(chosen as MachineView) + 1
  if (at < 0 || (!inbox && chosen === undefined)) return []
  const total = (views.length + 1) * (TILE.rows + 1) + (views.length > 0 ? 1 : 0)
  // Where it scrolls, it is drawn a column narrower and offset as `paged` does.
  const offset = total > height ? offsetOf(state, 'rail', total, height) : 0
  const first = at * (TILE.rows + 1) + (at > 0 ? 1 : 0) - offset
  return Array.from({ length: TILE.rows }, (_, n) => first + n).filter((n) => n >= 0 && n < height)
}
