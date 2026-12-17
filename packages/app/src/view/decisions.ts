import {
  type Answered,
  PERSONA_KEY,
  printable,
  WAITING_GROUP_WORDS,
  WAITING_GROUPS,
  type Waiting,
  waitingCounts,
} from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, pointingIn, type Target } from '../hits.ts'
import type { AppState } from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { type ListItem, type Section, secondRow, TAB_EDGES, tabbed, tabList } from './rows.ts'
import { shortened, wrapWords } from './text.ts'

// DECISIONS: what waits on somebody, down the side in place of the agents, and
// the one chosen drawn in the main pane with its answers on it.
//
// The list is `@tade/core`'s `waitingItems`, handed in the frame: this file
// decides nothing about what waits, only how it looks — so the window, the
// away view and a place's badge cannot disagree about it.
//
// Pure, like every region: no `node:` import, no clock read (the frame's `now`).

/** The actions this drawing's controls name: `wire/decisions.ts` answers them. */
export const DECISIONS_ACTIONS = {
  agents: 'side:agents',
  decisions: 'side:decisions',
  /** Followed by the item's key: choose it. */
  choose: 'decision:',
  /** Followed by the item's key: tick or untick it. */
  tick: 'decision-tick:',
  /** Followed by `<n> <key>`: the nth answer it offers. */
  pick: 'decision-pick:',
  /** Followed by the item's key: its agent, in front. */
  open: 'decision-open:',
  /** Every ticked item, or the chosen one, onto the orchestrator's line. */
  hand: 'decisions-hand',
  /** Untick everything. */
  untick: 'decisions-untick',
} as const

/** The glyph a kind is known by, the same on every surface. */
export function waitingGlyph(item: Pick<Waiting, 'kind' | 'owner'>): string {
  if (item.owner === 'orchestrator') return '◆'
  switch (item.kind) {
    case 'asked':
    case 'lane':
      return '?'
    case 'document':
      return '¶'
    case 'proposal':
    case 'request':
      return '◇'
    case 'red':
    case 'stuck':
      return '✗'
    default:
      return '!'
  }
}

/** How long something has waited, in the fewest characters that say it. */
export function waited(since: number | null, now: number): string {
  if (since === null || now <= 0) return ''
  const minutes = Math.max(0, Math.floor((now - since) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** The name a row goes by: its task's, without the project, or what it is for none. */
export function waitingName(item: Pick<Waiting, 'task' | 'kind' | 'project'>): string {
  if (item.task) return item.task.slice(item.task.indexOf('/') + 1)
  return item.kind === 'request' ? 'a request' : item.project || 'Tade'
}

/**
 * What one item offers to press, in order: the answers of the item itself —
 * its options, or allow and deny — and the doors every item has. What a press
 * does is the wire's; this says what there is to press, so the card and the
 * keys `1`–`9` agree.
 */
export function waitingAnswers(item: Waiting): string[] {
  if (item.options.length > 0) return [...item.options]
  if (item.kind === 'approval' || (item.kind === 'lane' && item.says.startsWith('allow ')))
    return ['Allow', 'Deny']
  if (item.kind === 'document') return ['Nothing follows']
  if (item.kind === 'proposal' && item.key.startsWith(PERSONA_KEY)) return ['Use it', 'Leave']
  if (item.kind === 'proposal') return ['Start', 'Leave']
  return []
}

/**
 * The two tabs at the top of the side, in both lists: which one it is
 * drawing, and the other — while anything waits on the person, or DECISIONS
 * is open. Two rows: the labels, and a strip under them, the brand's amber
 * under the one you are on and the window's quiet rule under the rest, so
 * they read as tabs rather than as two headings side by side.
 */
export function sideToggle(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
  agents: number,
): { text: string; hits: Hit[] }[] | null {
  const counts = waitingCounts(frame.waiting ?? [])
  if (counts.total === 0 && state.side !== 'decisions') return null
  const toAgents: Target = { kind: 'action', name: DECISIONS_ACTIONS.agents }
  const toDecisions: Target = { kind: 'action', name: DECISIONS_ACTIONS.decisions }
  const on = state.side === 'decisions'
  const look = (chosen: boolean, target: Target) =>
    chosen ? skin.label : sameHover(pointer, target) ? skin.link : skin.hint
  const row = new Row(width, skin, pointer).space()
  const agentsFrom = row.used
  row.text(`AGENTS ${agents}`, look(!on, toAgents), toAgents)
  const agentsTo = row.used
  row.space(3)
  const decisionsFrom = row.used
  row.text('DECISIONS', look(on, toDecisions), toDecisions)
  // The two figures every badge draws: what waits on you, and what of it you
  // have not looked at — the second is what must never go quiet.
  if (counts.total > 0) row.space().text(String(counts.total), skin.waiting, toDecisions)
  if (counts.unseen > 0 && widthOf(`●${counts.unseen}`) + row.used + 1 <= width)
    row.space().text(`●${counts.unseen}`, skin.signal, toDecisions)
  const decisionsTo = row.used
  // The strip: each tab's own columns, pressable like its label, and a thin
  // rule everywhere else so the pair sits on one line.
  const strip = new Row(width, skin, pointer)
  const under = (from: number, to: number, chosen: boolean, target: Target) =>
    strip.text(
      chosen ? '━'.repeat(to - from) : '─'.repeat(to - from),
      chosen ? skin.signal : skin.chrome,
      target,
    )
  strip.text('─'.repeat(agentsFrom), skin.chrome)
  under(agentsFrom, agentsTo, !on, toAgents)
  strip.text('─'.repeat(decisionsFrom - agentsTo), skin.chrome)
  under(decisionsFrom, decisionsTo, on, toDecisions)
  strip.text('─'.repeat(Math.max(0, width - decisionsTo)), skin.chrome)
  return [row.build(), strip.build()]
}

const sameHover = (pointer: Pointer, target: Target): boolean => pointingIn(pointer.hover, [target])

/** One item as a tab down the side: its glyph, its name and how long, then what it asks. */
function itemRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  item: Waiting,
  state: AppState,
  now: number,
): ListItem {
  const target: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${item.key}` }
  const tick: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.tick}${item.key}` }
  const chosen = state.decision === item.key
  const ticked = state.ticked.includes(item.key)
  const pointed = pointingIn(pointer.hover, [target, tick])
  const band: Band | null = chosen ? 'selected' : pointed ? 'hovered' : null
  const inner = new Row(Math.max(0, width - TAB_EDGES), skin, pointer)
  // The tick, where something is ticked or the pointer is on the row: a box
  // nobody can see is a trap, and one on every row is noise.
  if (ticked) inner.text('✓', skin.signal, tick)
  else if (pointed || state.ticked.length > 0) inner.text('□', skin.hint, tick)
  else inner.space()
  inner.text(item.seen ? ' ' : '●', skin.signal, target)
  const tone = item.owner === 'orchestrator' ? skin.hint : skin.waiting
  inner.text(waitingGlyph(item), tone, target).space()
  const age = waited(item.since, now)
  const room = Math.max(1, inner.width - inner.used - widthOf(age) - 2)
  inner.text(shortened(waitingName(item), room), chosen ? skin.you : (t) => t, target)
  inner.right((r) => {
    if (age) r.text(age, skin.hint, target).space()
  })
  return {
    rows: [
      tabbed(width, skin, band, inner.build(), target),
      secondRow(width, skin, pointer, band, printable(item.says), target, 4),
    ],
    band,
  }
}

/** One answered item, on one line: what, the answer, and who. */
function answeredRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  one: Answered,
  now: number,
): { text: string; hits: Hit[] } {
  const who =
    one.by === 'person'
      ? one.device
        ? 'a device'
        : 'you'
      : one.by === 'orchestrator'
        ? 'Tade'
        : one.by === 'agent'
          ? 'its agent'
          : one.by === 'rule'
            ? 'a rule'
            : '—'
  const row = new Row(width, skin, pointer).space(2).text('✓', skin.done).space()
  const tail = `${who} ${waited(one.at, now)}`
  const name = one.task ? one.task.slice(one.task.indexOf('/') + 1) : 'Tade'
  const room = Math.max(1, width - row.used - widthOf(tail) - 2)
  row.text(shortened(`${name}: ${printable(one.answer || one.says)}`, room), skin.hint)
  row.right((r) => r.text(tail, skin.hint).space())
  return row.build()
}

/** The side's sections while it draws DECISIONS: a group each, then what was answered. */
export function decisionSections(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): Section[] {
  const items = frame.waiting ?? []
  const now = frame.now ?? 0
  const sections: Section[] = []
  for (const group of WAITING_GROUPS) {
    const mine = items.filter((one) => one.group === group)
    if (mine.length === 0) continue
    sections.push({
      id: `decisions-${group}`,
      label: WAITING_GROUP_WORDS[group].toUpperCase(),
      count: mine.length,
      banded: true,
      // What Tade is deciding first is folded until opened: it is not yours yet.
      ...(group === 'tade' ? { quiet: true } : {}),
      rows: () =>
        tabList(
          mine.map((item) => itemRow(width, skin, pointer, item, state, now)),
          width,
        ),
    })
  }
  if (sections.length === 0) {
    sections.push({
      id: 'decisions-none',
      label: 'NOTHING NEEDS YOU',
      count: null,
      rows: () => [blank(width)],
    })
  }
  const answered = frame.answered ?? []
  if (answered.length > 0) {
    sections.push({
      id: 'decisions-answered',
      label: 'ANSWERED',
      count: answered.length,
      quiet: true,
      rows: () => answered.map((one) => answeredRow(width, skin, pointer, one, now)),
    })
  }
  return sections
}

/** What the card says an item is, beside its name. */
function kindWords(item: Waiting): string {
  if (item.owner === 'orchestrator') return 'Tade is deciding'
  switch (item.kind) {
    case 'asked':
      return 'asks you'
    case 'approval':
      return 'wants approval'
    case 'lane':
      return 'asks in its lane'
    case 'held':
      return 'held for you'
    case 'blocked':
      return 'stopped for you'
    case 'document':
      return 'a document to decide'
    case 'proposal':
      return 'a proposal'
    case 'request':
      return 'a request'
    case 'red':
      return 'checks red'
    case 'stuck':
      return 'failed or stuck'
  }
}

/** The chosen item in the main pane: what it asks, its answers, and the doors. */
export function renderDecision(
  frame: Frame,
  item: Waiting,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const now = frame.now ?? 0
  const rows: { text: string; hits: Hit[] }[] = []
  const open: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.open}${item.key}` }
  const hand: Target = { kind: 'action', name: DECISIONS_ACTIONS.hand }
  const head = new Row(width, skin, pointer).space()
  head.text(shortened(waitingName(item), Math.max(8, Math.floor(width / 3))), skin.you).space(3)
  head.text(kindWords(item), item.owner === 'person' ? skin.waiting : skin.hint).space(3)
  const age = waited(item.since, now)
  if (age) head.text(age, skin.hint).space(3)
  if (item.project) head.text(item.project, skin.hint)
  head.right((r) => {
    if (item.task) r.button('Open agent', open).space()
    r.button('Hand to Tade', hand, 'primary').space()
  })
  rows.push(head.build(), { text: skin.chrome('─'.repeat(width)), hits: [] }, blank(width))
  for (const line of wrapWords(printable(item.says), Math.max(10, width - 4))) {
    rows.push(new Row(width, skin, pointer).space(2).text(line).build())
  }
  rows.push(blank(width))
  const answers = waitingAnswers(item)
  answers.forEach((answer, at) => {
    const pick: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.pick}${at} ${item.key}` }
    const row = new Row(width, skin, pointer).space(2)
    row
      .text(`${at + 1}`, skin.signal, pick)
      .space(3)
      .button(shortened(answer, width - 30), pick)
    if (item.recommended === at) row.space(2).text('recommended', skin.hint, pick)
    rows.push(row.build())
  })
  if (answers.length > 0) rows.push(blank(width))
  rows.push(
    new Row(width, skin, pointer)
      .space(2)
      .text('in your own words  ', skin.hint)
      .text('Hand to Tade', skin.link, hand)
      .build(),
  )
  // What comes after it, so answering one is a step through the list.
  const items = frame.waiting ?? []
  const after = items
    .slice(items.findIndex((one) => one.key === item.key) + 1)
    .find((one) => one.owner === 'person')
  if (after) {
    const next: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${after.key}` }
    rows.push(
      blank(width),
      new Row(width, skin, pointer)
        .space(2)
        .text('next  ', skin.hint, next)
        .text(
          shortened(`${waitingName(after)} · ${printable(after.says)}`, width - 10),
          skin.link,
          next,
        )
        .build(),
    )
  }
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}

/** The main pane while several are ticked: what they are, the presses they share, and the line. */
export function renderTicked(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const items = (frame.waiting ?? []).filter((one) => state.ticked.includes(one.key))
  const rows: { text: string; hits: Hit[] }[] = []
  const untick: Target = { kind: 'action', name: DECISIONS_ACTIONS.untick }
  const hand: Target = { kind: 'action', name: DECISIONS_ACTIONS.hand }
  const head = new Row(width, skin, pointer).space().text(`${items.length} ticked`, skin.you)
  head.right((r) => r.button('Untick all', untick).space())
  rows.push(head.build(), { text: skin.chrome('─'.repeat(width)), hits: [] }, blank(width))
  items.forEach((item, at) => {
    const row = new Row(width, skin, pointer)
      .space(2)
      .text(`${at + 1}`, skin.signal)
      .space(2)
    row.text(waitingGlyph(item), skin.waiting).space()
    const name = waitingName(item)
    row.text(shortened(name, 24), skin.you).space(2)
    row.text(shortened(printable(item.says), Math.max(1, width - row.used - 2)), skin.hint)
    rows.push(row.build())
  })
  rows.push(blank(width))
  // The one press several share: allowing or denying every approval ticked.
  const allows = items.filter((one) => waitingAnswers(one)[0] === 'Allow').length
  const shared = new Row(width, skin, pointer).space(2)
  if (allows > 0) {
    shared
      .button(`Allow ${allows}`, { kind: 'action', name: `${DECISIONS_ACTIONS.pick}0 *` })
      .space()
      .button(`Deny ${allows}`, { kind: 'action', name: `${DECISIONS_ACTIONS.pick}1 *` })
      .space()
  }
  shared.button(`Hand all ${items.length} to Tade`, hand, 'primary')
  rows.push(shared.build())
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
