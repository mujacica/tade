import type { Frame } from '../frame.ts'
import { type Hit, sameTarget, type Target } from '../hits.ts'
import { RAIL } from '../layout.ts'
import { linkLine } from '../machines.ts'
import { type AppState, markGlyph } from '../model.ts'
import { MACHINE_TONES, type Skin } from '../skin.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { chosenView, type MachineView, machineViews } from './machine-view.ts'
import { paged } from './rows.ts'
import { noneYet, type ProjectMark } from './standing.ts'
import { clockOf, shortened } from './text.ts'

// The machine rail: every machine the window draws, down the left, one box
// each — this one first, then each linked server — and the one you stand on
// marked. Drawn only while a server is linked (`resolveLayout`'s `rail`):
// with one machine there is nothing to choose between, and the window is as
// it always was.
//
// **The boxes never move.** Column 0 is the bar of the machine you stand on,
// columns 1–3 its box, a letter on the machine's own tone, and column 4 the
// gap before the edge, at every width; every machine takes the same rows, the
// first on the row of the side's first heading. Widening the rail only draws
// what is to the right of the boxes: from `RAIL.named` the name and a line
// under it, from `RAIL.counted` the counted marks on the name's row. So the
// eye that found vps's box at the narrowest finds it in the same cell all the
// way out, which is the alignment the first mockups did not have.
//
// **Under each box, one glyph, centred under the letter**: the most urgent
// thing on that machine, read off the same standings its tabs are drawn from
// (`MachineView`), and its orchestrator's turn or unread words — so a machine
// you are not standing on never goes quiet about what wants you.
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

/**
 * The one glyph under a machine's box: its link's mark where the link is not
 * up (`○` down, `◌` linking, `✕` signed out); otherwise the most urgent of
 * what its agents are doing, then its orchestrator on a turn or with
 * something unread, then `✓` where everything asked there is done.
 */
function glyphOf(
  view: MachineView,
  tally: ReturnType<typeof tallyOf>,
  now: number,
  skin: Skin,
): { glyph: string; paint: (text: string) => string } | null {
  if (!view.here && view.link !== 'live') return { glyph: view.mark, paint: skin.hint }
  const mark = SAID.find((one) => tally.counts[one] > 0)
  if (mark !== undefined) return { glyph: markGlyph(mark, now), paint: toneOf(mark, skin) }
  const talk = view.talk?.mark ?? ''
  if (talk !== '') return { glyph: talk, paint: skin.busy }
  if (tally.settled) return { glyph: markGlyph('done', now), paint: skin.done }
  return null
}

/** The line under a machine's name: how its link stands, or what is on it. */
function lineOf(view: MachineView, clock: (at: number) => string): string {
  const link = view.remote === null ? null : linkLine(view.remote, clock)
  if (link !== null) return link
  const count = view.projects.length
  return count === 0 ? 'no projects' : count === 1 ? '1 project' : `${count} projects`
}

/**
 * The rail, `width` columns by `height` rows: nothing at all where `width` is
 * none, which is every window with no server linked.
 *
 * More machines than the rows hold at two rows each, and it scrolls as every
 * other list does (`paged`, the `rail` area): the wheel anywhere on it, a bar
 * in the column the gap before the edge was — never a machine cut off the
 * bottom with no way to it.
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
  const chosen = chosenView(views, state.machine)
  const badges = badgesOf(views)
  // Three rows a machine, the third a gap, where the window has them; two
  // where it does not, so every machine keeps its box before any loses it.
  const pitch = views.length * 3 <= height ? 3 : 2
  const named = width >= RAIL.named
  const counted = width >= RAIL.counted
  // Laid at the width it is given: the whole rail, or a column narrower with
  // the bar beside it where it does not fit in its rows.
  const lay = (wide: number): { text: string; hits: Hit[] }[] => {
    // The words start right after the gap, and stop a column short of the edge.
    const room = Math.max(0, wide - 6)
    const rows: { text: string; hits: Hit[] }[] = []
    views.forEach((view, i) => {
      const badge = badges[i] ?? { letter: '?', tone: MACHINE_TONES[0] ?? 0 }
      const target: Target = { kind: 'machine', machine: view.here ? null : view.name }
      const on = view === chosen
      const lit = sameTarget(pointer.hover, target)
      // The bar of the machine you stand on; a quiet one under the pointer.
      const bar = (r: Row) =>
        on ? r.text('▌', skin.signal, target) : r.text(lit ? '▌' : ' ', skin.hint, target)
      const tally = tallyOf(view)
      const up = view.here || view.link === 'live' || view.link === 'linking'

      const top = new Row(wide, skin, pointer)
      bar(top)
      top.text(
        ` ${badge.letter} `,
        () => skin.machine(badge.letter, up ? badge.tone : null),
        target,
      )
      top.space()
      if (named) {
        const marks = counted ? SAID.filter((mark) => tally.counts[mark] > 0) : []
        const done = counted && marks.length === 0 && tally.settled
        const said = marks.map((mark) => `${markGlyph(mark, now)}${tally.counts[mark]}`)
        // Its orchestrator beside what its agents add up to: on a turn, or with
        // something unread, even where an agent outranks it under the box.
        const talk = counted && up ? (view.talk?.mark ?? '') : ''
        const wideMarks =
          [...said, ...(talk === '' ? [] : [talk])].join(' ').length + (done ? 1 : 0)
        const name = shortened(view.name, Math.max(1, room - (wideMarks > 0 ? wideMarks + 1 : 0)))
        top.text(name, on ? skin.you : lit ? skin.link : skin.tab, target)
        if (wideMarks > 0)
          top.right((r) => {
            marks.forEach((mark, at) => {
              if (at > 0) r.space()
              r.text(said[at] ?? '', toneOf(mark, skin))
            })
            if (talk !== '') r.space(marks.length > 0 ? 1 : 0).text(talk, skin.busy)
            if (done) r.space(talk === '' ? 0 : 1).text(markGlyph('done', now), skin.done)
            r.space()
          })
      }

      // Pressed where it says something — the glyph, the line — and nowhere it
      // draws nothing, which would be a control nobody can see.
      const glyph = glyphOf(view, tally, now, skin)
      const under = new Row(wide, skin, pointer)
      if (on || lit) bar(under)
      else under.space()
      under.space()
      if (glyph === null) under.space()
      else under.text(glyph.glyph, glyph.paint, target)
      under.space(2)
      if (named) under.text(shortened(lineOf(view, clock), Math.max(1, room)), skin.hint, target)

      rows.push(top.build(), under.build())
      if (pitch === 3) rows.push(blank(wide))
    })
    return rows
  }
  return stack(paged(lay, height, width, 'rail', state, skin))
}
