import {
  channelOf,
  DEFAULT_PLACE,
  type PlaceView,
  printable,
  type Thread,
  type ThreadBy,
  type ThreadLine,
  type Waiting,
  type WaitingInThread,
} from '@tade/core/pure'
import type { AgentWord, Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, rowHit, type Target } from '../hits.ts'
import { type AppState, offsetOf } from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { blank, type Drawn, fit, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { AUTOMATIONS_ACTIONS, automationsShown } from './automations.ts'
import {
  barBeside,
  type ListItem,
  paged,
  type Section,
  secondRow,
  TAB_EDGES,
  tabbed,
  tabList,
} from './rows.ts'
import { clockOf, shortened, wrapWords } from './text.ts'

// The Threads place, drawn as the mockup draws it (THREADS.md §5, `tui.png`):
// three columns. Down the side, THREADS and its count, PINNED, then CHANNELS
// with `+` — channels only (Amir, 28 Dec 2026: "Channels only, one default
// #general"), so no section per project, and no project filter either: threads
// are project-agnostic (Amir, 28 Dec: "Threads shouldn't be selectable per project"). In the middle, the open channel's threads, two or three rows each —
// mark, title, age; kind and where it lives; who spoke last — with Threads |
// Autos, the channel's follow rule and the keys under them. On the right, the
// open thread's whole conversation as one scrolling list, a question drawn
// there once as a card that is the Inbox's own.
//
// The threads are `@tade/core`'s fold, handed in the frame: this file decides
// nothing about where anything lands, only how it looks — so the window, the
// away view and a phone cannot come to disagree about which thread a line is in.
//
// Words in a thread are somebody's — an agent's, a finding's title from
// GitHub, the person's own — and are drawn through `printable`, as material.
//
// Pure, like every region: no `node:` import, no clock read (the frame's `now`).

/** The actions the place's controls press. */
export const THREADS_ACTIONS = {
  /** The rail's tile and `/threads`: the place, as it was left. */
  side: 'side:threads',
  /** Followed by a place's key, or nothing for every place: the list on that place. */
  place: 'threads-place:',
  /** Followed by a thread's key: open it in the pane. */
  thread: 'threads-open:',
  /** Back from a thread to its place's list. */
  back: 'threads-back',
  /** Followed by an Inbox item's key: the thread its card is in (`↳`). */
  fromItem: 'threads-item:',
  /** Followed by a key, or nothing for what is open: pin or unpin it. */
  pin: 'threads-pin:',
  mute: 'threads-mute:',
  follow: 'threads-follow:',
  archive: 'threads-archive:',
  newChannel: 'threads-new-channel',
  newThread: 'threads-new-thread',
  rename: 'threads-rename',
  link: 'threads-link',
  /** Followed by a topic's key, or nothing for what is open: ask where it moves to. */
  move: 'threads-move:',
  followRule: 'threads-follow-rule',
} as const

/** A place's name as the list says it: `# releases`, as the mockup draws a channel. */
export function placeName(place: Pick<PlaceView, 'kind' | 'name'>): string {
  return `# ${printable(place.name)}`
}

/** A place's name from its key alone, where the area has no view of it: always a channel's. */
export function placeLabel(key: string, area: ThreadsFacts['area'] | null): string {
  const channel = channelOf(key as PlaceView['key'])
  const all = area === null ? [] : [...area.channels, ...area.archived]
  const known = all.find((one) => one.key === channel)
  if (known) return placeName(known)
  return `# ${channel.slice(channel.indexOf(':') + 1)}`
}

/**
 * Where an Inbox item's card is in the threads, said under its row: `↳ # releases ›
 * apns-push-sender` — the channel it was filed in, and its thread.
 */
export function threadLinkWords(link: WaitingInThread, facts: ThreadsFacts): string {
  const thread = facts.fold.byKey.get(link.thread)
  const channels = thread?.channels ?? []
  const home = channels.length > 0 ? placeLabel(channels[0] as string, facts.area) : ''
  const title = thread ? printable(thread.title) : link.thread
  const elsewhere = channels.slice(1).map((one) => placeLabel(one, facts.area))
  return `↳ ${home}${title ? ` › ${title}` : ''}${elsewhere.length > 0 ? ` · ${elsewhere.join(' · ')}` : ''}`
}

/**
 * A thread's mark, as the mockup draws it: `?` asks you, `★` pinned, `✓` its
 * work is done, `◆` a finding, `○` an automation's run, `#` the default
 * conversation, and `·` anything else.
 */
export function markOfThread(thread: Thread): string {
  if (thread.waiting > 0) return '?'
  if (thread.pinned) return '★'
  if (thread.lines.at(-1)?.type === 'task_done') return '✓'
  if (thread.kind === 'finding') return '◆'
  if (thread.kind === 'run') return '○'
  if (thread.kind === 'general') return '#'
  if (thread.kind === 'topic') return '★'
  return '·'
}

/** How long ago, in the fewest characters. */
function ago(at: number, now: number): string {
  if (at <= 0 || now <= 0) return ''
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/**
 * A thread's second line, as the mockup draws it: its kind and where it is
 * from — `task · tade · linked`, `mcp.poll · github · quiet`, `topic · pinned
 * · 1 asks you`.
 */
export function threadUnder(thread: Thread, place: string | null): string {
  const parts: string[] = []
  if (thread.chat) parts.push('chat')
  else if (thread.via !== undefined) parts.push(thread.via)
  else if (thread.kind === 'finding' || thread.kind === 'run') {
    parts.push(thread.kind === 'run' ? 'automation' : 'finding')
  } else if (thread.kind === 'general') parts.push('conversation')
  else parts.push(thread.kind)
  if (thread.project !== null) parts.push(thread.project)
  if (place !== null && thread.home !== place) parts.push('linked')
  if (thread.pinned) parts.push('pinned')
  if (thread.muted) parts.push('quiet')
  if (thread.waiting > 0) parts.push(`${thread.waiting} asks you`)
  return parts.join(' · ')
}

/** Who spoke last in a thread and what they said, in a line: `Tade: Yes, build 14 is in TestFlight.` */
export function lastSaid(thread: Thread): string {
  for (let i = thread.lines.length - 1; i >= 0; i--) {
    const line = thread.lines[i] as ThreadLine
    if (line.kind !== 'said') continue
    return `${BY_WORDS[line.by]}: ${printable(line.says)}`
  }
  return ''
}

/**
 * One thread as a row of the middle list, as wide as an agent's line and as
 * present: its mark, title and age, an unread count where something was said
 * since you looked and a `◆` where an agent is in it; then its kind and where
 * it lives; then who spoke last.
 */
function threadRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  thread: Thread,
  state: AppState,
  now: number,
): ListItem {
  const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.thread}${thread.key}` }
  const chosen = state.threads.thread === thread.key
  const band: Band | null = chosen
    ? 'selected'
    : pointingIn(pointer.hover, [target])
      ? 'hovered'
      : null
  const inner = new Row(Math.max(0, width - TAB_EDGES), skin, pointer)
  const loud = thread.unread > 0 && !thread.muted
  const mark = markOfThread(thread)
  inner.text(mark, thread.waiting > 0 ? skin.waiting : skin.signal, target).space()
  const age = ago(thread.last, now)
  const agent = thread.task !== null || thread.key.startsWith('topic:') ? '' : ''
  const count = loud ? String(Math.min(thread.unread, 99)) : ''
  const right = widthOf(age) + (count ? widthOf(count) + 1 : 0) + 2 + widthOf(agent)
  const room = Math.max(1, inner.width - inner.used - right)
  inner.text(
    shortened(printable(thread.title), room),
    chosen ? skin.you : loud ? skin.you : (t) => t,
    target,
  )
  inner.right((r) => {
    if (count) r.text(count, skin.signal, target).space()
    if (age) r.text(age, skin.hint, target).space()
  })
  const rows = [tabbed(width, skin, band, inner.build(), target)]
  rows.push(
    secondRow(width, skin, pointer, band, threadUnder(thread, state.threads.place), target, 2),
  )
  const said = lastSaid(thread)
  if (said !== '') rows.push(secondRow(width, skin, pointer, band, said, target, 2))
  return { rows, band }
}

/** One place as a row of the rail: its name, and its unread on its right; the one open lit. */
function placeRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  place: PlaceView,
  state: AppState,
): { text: string; hits: Hit[] } {
  const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.place}${place.key}` }
  const on = placeOpen(state) === place.key
  const row = new Row(width, skin, pointer).space(2)
  const lit = pointingIn(pointer.hover, [target])
  row.text(
    shortened(placeName(place), Math.max(4, width - 8)),
    on ? skin.you : lit ? skin.link : place.muted ? skin.hint : skin.tab,
    target,
  )
  row.right((r) => {
    // Small numbers only: threads with something said since you looked, never lines.
    if (place.unread > 0) r.text(String(Math.min(place.unread, 99)), skin.signal, target).space()
    if (place.muted) r.text('muted', skin.hint, target).space()
  })
  const built = row.build()
  return on ? { ...built, text: skin.selected(built.text) } : built
}

/** A pinned thread as a row of the rail: `★ Release 0.6.0`, and its unread. */
function pinnedThreadRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  thread: Thread,
  state: AppState,
): { text: string; hits: Hit[] } {
  const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.thread}${thread.key}` }
  const on = state.threads.thread === thread.key
  const row = new Row(width, skin, pointer).space(2)
  row.text('★ ', skin.signal, target)
  row.text(
    shortened(printable(thread.title), Math.max(4, width - 10)),
    on ? skin.you : pointingIn(pointer.hover, [target]) ? skin.link : skin.tab,
    target,
  )
  row.right((r) => {
    if (thread.unread > 0 && !thread.muted)
      r.text(String(Math.min(thread.unread, 99)), skin.signal, target).space()
  })
  const built = row.build()
  return on ? { ...built, text: skin.selected(built.text) } : built
}

/** The channel open: the one chosen, else `#general` — the list is never of nothing. */
export function placeOpen(state: Pick<AppState, 'threads'>): string {
  return state.threads.place === null
    ? DEFAULT_PLACE
    : channelOf(state.threads.place as PlaceView['key'])
}

/**
 * A channel's list of threads, as the middle column draws it: what asks you
 * first, then newest first, Older counted — every project's, whichever is chosen.
 */
export function placeThreads(place: PlaceView): { shown: Thread[]; older: number } {
  const all = place.threads
  const live = all.filter((one) => !one.older)
  const shown = [
    ...live.filter((one) => one.waiting > 0),
    ...live.filter((one) => one.waiting === 0),
  ]
  return { shown, older: all.length - live.length }
}

/** The channel open, as the area has it, or undefined while the threads are read. */
function openPlace(state: AppState, facts: Frame['threads']): PlaceView | undefined {
  if (facts === undefined || 'loading' in facts) return undefined
  const key = placeOpen(state)
  return [...facts.area.channels, ...facts.area.archived].find((one) => one.key === key)
}

/**
 * What `j`, `k` and enter in the Threads place open (`THREADS_KEYS`), as the
 * action its row's click runs, or null where there is nothing to open: the
 * next thread of the open channel's list (`by` 1), the one before (-1), or the
 * first where none is open (0). From nothing, `k` is the last.
 */
export function threadsStep(
  state: AppState,
  facts: Frame['threads'],
  by: -1 | 0 | 1,
): string | null {
  const open = openPlace(state, facts)
  if (open === undefined) return null
  const rows = placeThreads(open).shown.map((one) => ({
    key: one.key,
    action: `${THREADS_ACTIONS.thread}${one.key}`,
  }))
  if (rows.length === 0) return null
  const at =
    state.threads.thread === null ? -1 : rows.findIndex((one) => one.key === state.threads.thread)
  if (by === 0) return at === -1 ? (rows[0]?.action ?? null) : null
  const to = at === -1 ? (by === 1 ? 0 : rows.length - 1) : at + by
  return rows[to]?.action ?? null
}

/** The rail: PINNED, then CHANNELS with `+` — nothing else (channels only). */
export function threadSections(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): Section[] {
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) {
    const says = facts && 'loading' in facts ? facts.loading : 'reading the threads…'
    return [
      {
        id: 'threads-loading',
        label: 'CHANNELS',
        count: null,
        rows: (row) => [row().space(3).text(says, skin.hint).build()],
      },
    ]
  }
  const { area } = facts
  const sections: Section[] = []
  if (area.pinned.length > 0) {
    sections.push({
      id: 'threads-pinned',
      label: 'PINNED',
      count: null,
      rows: () =>
        area.pinned.map((one) =>
          one.kind === 'thread'
            ? pinnedThreadRow(width, skin, pointer, one.thread, state)
            : placeRow(width, skin, pointer, one.place, state),
        ),
    })
  }
  const newChannel: Target = { kind: 'action', name: THREADS_ACTIONS.newChannel }
  sections.push({
    id: 'threads-channels',
    label: 'CHANNELS',
    count: null,
    actions: [{ label: '+', target: newChannel, look: 'add' }],
    rows: () => area.channels.map((one) => placeRow(width, skin, pointer, one, state)),
  })
  if (area.archived.length > 0) {
    sections.push({
      id: 'threads-archived',
      label: 'ARCHIVED',
      count: area.archived.length,
      quiet: true,
      rows: () => area.archived.map((one) => placeRow(width, skin, pointer, one, state)),
    })
  }
  return sections
}

/** The rail's head: THREADS and its count, the threads with something said since you looked. */
export function threadsHead(
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const facts = frame.threads
  const row = new Row(width, skin, pointer).space()
  if (facts !== undefined && !('loading' in facts)) {
    const unread = facts.area.channels.reduce((sum, one) => sum + one.unread, 0)
    if (unread > 0) row.badge(String(Math.min(unread, 99))).space()
  }
  row.text('THREADS', skin.label)
  return [row.build(), blank(width)]
}

/** Who a line is by, as the thread says it. */
const BY_WORDS: Readonly<Record<ThreadBy, string>> = {
  you: 'you',
  orchestrator: 'Tade',
  agent: 'agent',
  tade: 'Tade',
  watch: 'watch',
  device: 'phone',
}

/** The tone a line's author is said in. */
function byTone(by: ThreadBy, skin: Skin): (text: string) => string {
  if (by === 'you' || by === 'device') return skin.you
  if (by === 'orchestrator' || by === 'tade') return skin.busy
  if (by === 'watch') return skin.waiting
  return skin.tab
}

/**
 * One line of a thread, wrapped to the width, as a chat client draws a
 * message: who and when, then the words, carried on under the words and never
 * under the name. A line answering another (`asked`, a reply) is indented
 * under it. A question still open is drawn **once**, as a bordered card with
 * its numbered answers and `also in Inbox ›` — the Inbox's own item, answered
 * here with the Inbox's own pick, never a second count or notification.
 */
export function lineRows(
  line: ThreadLine,
  thread: Thread,
  width: number,
  skin: Skin,
  pointer: Pointer,
  clock: (at: number) => string,
  cards: ReadonlyMap<string, Waiting>,
  reply = false,
): { text: string; hits: Hit[] }[] {
  const by = BY_WORDS[line.by]
  const indent = reply ? 4 : 0
  const lead = `${by.padEnd(6)} ${clock(line.at)}  `
  const room = Math.max(8, width - indent - widthOf(lead) - 2)
  // A reply whose words are in its thread's file and not read here says so, never its line's type.
  const says =
    printable(line.says) || (line.type === 'said_back' ? '…' : line.type.replace(/_/g, ' '))
  const card =
    line.kind === 'card' ? (line.asked ? cards.get(`asked:${line.asked}`) : undefined) : undefined
  const out: { text: string; hits: Hit[] }[] = []
  // Under the conversation's words, as the mockup sets it: in from the names, not past the times.
  if (card !== undefined) return cardRows(card, width, skin, pointer, indent + 3)
  // A question no longer open, or one this window does not hold: a pointer, never a second card.
  const words = line.kind === 'card' ? `asked you in the Inbox: ${says}` : says
  const tone = line.kind === 'said' ? (t: string) => t : skin.hint
  wrapWords(words, room).forEach((text, i) => {
    const row = new Row(width, skin, pointer).space(1 + indent)
    if (i === 0)
      row.text(by.padEnd(6), byTone(line.by, skin)).space().text(clock(line.at), skin.hint).space(2)
    else row.space(widthOf(lead))
    row.text(text, tone)
    out.push(row.build())
  })
  // A line about another task than the thread's own: which.
  if (line.task && line.task !== thread.task && line.kind === 'notice') {
    out.push(
      new Row(width, skin, pointer)
        .space(1 + indent + widthOf(lead))
        .text(shortened(printable(line.task), width - widthOf(lead) - 2), skin.where)
        .build(),
    )
  }
  return out
}

/**
 * A question still open, drawn once in its thread as the mockup draws it: a
 * bordered card, the question, its numbered answers — the recommended one lit
 * — and `also in Inbox ›`. Each answer is the Inbox's own pick
 * (`DECISIONS_ACTIONS.pick`, spelled out because `decisions.ts` imports this
 * file), so answering here or there writes the one act line and settles both.
 */
function cardRows(
  card: Waiting,
  width: number,
  skin: Skin,
  pointer: Pointer,
  indent: number,
): { text: string; hits: Hit[] }[] {
  const inner = Math.max(20, width - indent - 4)
  const line = (glyph: string) =>
    new Row(width, skin, pointer).space(indent).text(glyph, skin.chrome)
  const what = card.kind === 'approval' ? 'approval' : 'asks you'
  const out = [
    line('╭─ ')
      .text(what, skin.hint)
      .text(` ${'─'.repeat(Math.max(0, inner - widthOf(what) - 4))}`, skin.chrome)
      .build(),
  ]
  wrapWords(printable(card.says), inner - 2).forEach((text, i) => {
    out.push(
      line('│ ')
        .text(i === 0 ? '? ' : '  ', skin.waiting)
        .text(text, skin.you)
        .build(),
    )
  })
  // The answers across, a row each where they do not fit.
  let row = line('│ ')
  let any = false
  card.options.forEach((said, n) => {
    const one = printable(said)
    if (any && row.used + widthOf(one) + 9 > width) {
      out.push(row.build())
      row = line('│ ')
      any = false
    }
    const pick: Target = { kind: 'action', name: `decision-pick:${n} ${card.key}` }
    row.text(`${n + 1}`, skin.signal, pick).space()
    row.button(
      shortened(one, Math.max(4, width - row.used - 6)),
      pick,
      card.recommended === n ? 'primary' : 'rest',
    )
    row.text(card.recommended === n ? ' ★' : '', skin.signal, pick).space(2)
    any = true
  })
  if (any) out.push(row.build())
  // The Inbox is the item's one home: this is a door to it, never a second count.
  const go: Target = { kind: 'action', name: `decision:${card.key}` }
  out.push(
    line('╰ ')
      .text(card.options.length > 0 ? 'also in ' : 'answer in ', skin.hint)
      .text('Inbox ›', skin.link, go)
      .build(),
  )
  return out
}

/**
 * A thread's lines with what its agent said put in among them by time (THREADS-FLOW.md §4.5):
 * the journal's line first where two fall on the same moment. Where the thread's earlier lines
 * were cut (`cut`), nothing older than the first kept is put in, so a reply never lands above
 * "N earlier lines".
 */
export function withAgentWords(
  given: readonly ThreadLine[],
  words: readonly AgentWord[],
  cut: boolean,
): readonly ThreadLine[] {
  if (words.length === 0) return given
  // Its replies filed as thread lines (design §4.3) carry no words in the fold: the record's are
  // those same replies, so the filed ones are not drawn twice beside them.
  const lines = given.filter((line) => !filedReply(line))
  const from = cut ? (lines[0]?.at ?? Number.NEGATIVE_INFINITY) : Number.NEGATIVE_INFINITY
  const out: ThreadLine[] = []
  let at = 0
  for (const word of words) {
    if (word.at < from) continue
    while (at < lines.length && (lines[at] as ThreadLine).at <= word.at)
      out.push(lines[at++] as ThreadLine)
    out.push({
      seq: -1,
      at: word.at,
      type: 'agent_said',
      by: 'agent',
      kind: 'said',
      says: word.says,
    })
  }
  while (at < lines.length) out.push(lines[at++] as ThreadLine)
  return out
}

/** A thread agent's reply as its thread files it (`said_back`, `author: agent`), whose words are in its file. */
export function filedReply(line: Pick<ThreadLine, 'type' | 'by' | 'says'>): boolean {
  return line.type === 'said_back' && line.by === 'agent' && line.says === ''
}

/** How wide the middle list is, out of the pane: as the mockup gives it, about a third. */
export function listWidth(width: number): number {
  return Math.max(28, Math.min(48, Math.floor(width * 0.36)))
}

/** The keys under the middle list, as the mockup says them. */
const LIST_KEYS = ['n new · T talk about this · / cmds', 'p pin · m mute · a autos · ⌫ archive']

/** The keys under the conversation, as the mockup says them. */
const THREAD_KEYS = '1–3 pick · y recommended · @tade asks Tade · @<task> steers it · / commands'

/**
 * The Threads place's pane, as the mockup draws it: the open channel's threads
 * down a middle column — Threads | Autos, each thread two or three rows, the
 * channel's follow rule under them and the keys at the foot — and the open
 * thread's whole conversation on the right, scrolling like a chat.
 */
export function renderThreadsPane(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  right: (width: number, height: number) => Drawn,
): Drawn {
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) return right(width, height)
  const left = Math.min(listWidth(width), Math.max(0, width - 30))
  if (left < 24) return right(width, height)
  const list = renderList(state, frame, left, height, skin, pointer)
  const other = right(width - left - 1, height)
  const rows: string[] = []
  const hits: Hit[] = []
  for (let i = 0; i < height; i++) {
    rows.push(`${fit(list.rows[i] ?? '', left)}${skin.chrome('│')}${other.rows[i] ?? ''}`)
  }
  hits.push(...list.hits)
  for (const hit of other.hits)
    hits.push({ ...hit, from: hit.from + left + 1, to: hit.to + left + 1 })
  const regions = other.regions ? Object.fromEntries(Object.entries(other.regions)) : undefined
  return { rows, hits, ...(regions ? { regions } : {}) }
}

/** The middle column: the channel's name and its tabs, its threads, its follow rule, and its keys. */
function renderList(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const facts = frame.threads as ThreadsFacts
  const place = openPlace(state, facts)
  const now = frame.now ?? 0
  const top: { text: string; hits: Hit[] }[] = []
  const head = new Row(width, skin, pointer).space()
  const name = place ? placeName(place) : placeLabel(placeOpen(state), facts.area)
  head.text(shortened(name, Math.max(6, width - 24)), skin.you).space(2)
  const autos = automationsShown({ threads: { place: placeOpen(state), thread: null } }, frame)
  const toggle: Target = { kind: 'action', name: AUTOMATIONS_ACTIONS.toggle }
  const onAutos = state.threads.automations === true && state.threads.thread === null
  head.tab('Threads', toggle, !onAutos).space()
  head.tab(autos.length > 0 ? `Autos ${autos.length}` : 'Autos', toggle, onAutos)
  head.right((r) => {
    r.icon('+', { kind: 'action', name: THREADS_ACTIONS.newThread }).space()
  })
  top.push(head.build())
  // Who made it and what it follows, as the mockup's second line says.
  const about = [
    place === undefined || place.key === DEFAULT_PLACE ? 'everything nobody’s project' : 'yours',
    ...(place && place.projects.length > 0 ? [`links ${place.projects.join(', ')}`] : []),
  ].join(' · ')
  top.push(
    new Row(width, skin, pointer)
      .space()
      .text(shortened(about, width - 2), skin.hint)
      .build(),
  )
  const foot: { text: string; hits: Hit[] }[] = []
  if (place && place.follows.length > 0) {
    for (const rule of place.follows)
      foot.push(
        new Row(width, skin, pointer)
          .space()
          .text(
            shortened(
              `follows: ${rule.kind}:${rule.match ?? '*'} in ${rule.projects.length > 0 ? rule.projects.join(', ') : 'every project'}`,
              width - 2,
            ),
            skin.hint,
          )
          .build(),
      )
    foot.push(blank(width))
  }
  for (const keys of LIST_KEYS)
    foot.push(
      new Row(width, skin, pointer)
        .space()
        .text(shortened(keys, width - 2), skin.hint)
        .build(),
    )
  const { shown, older } = place === undefined ? { shown: [], older: 0 } : placeThreads(place)
  const items = shown.map((thread) => threadRow(width, skin, pointer, thread, state, now))
  const body: { text: string; hits: Hit[] }[] =
    items.length === 0
      ? [
          blank(width),
          new Row(width, skin, pointer).space(2).text('Nothing filed here yet.', skin.hint).build(),
        ]
      : tabList(items, width)
  if (older > 0)
    body.push(new Row(width, skin, pointer).space(2).text(`${older} older`, skin.hint).build())
  const room = Math.max(0, height - top.length - foot.length)
  const offset = offsetOf(state, 'list', body.length, room)
  const seen = body.length > room ? body.slice(offset, offset + room) : body
  const scrolled =
    body.length > room
      ? barBeside(
          seen,
          { total: body.length, shown: room, offset, rows: room },
          'list',
          width - 1,
          state,
          skin,
        )
      : seen
  const wheel: Target = { kind: 'scroll', area: 'list' }
  const middle = scrolled.map((row) => ({
    text: row.text,
    hits: [rowHit(0, width, wheel), ...row.hits],
  }))
  while (middle.length < room)
    middle.push({ text: ' '.repeat(width), hits: [rowHit(0, width, wheel)] })
  return stack([...top, ...middle, ...foot].slice(0, height))
}

/**
 * The open thread on the right, as the mockup draws it: its head — mark,
 * title, kind and home, `N of M ‹ ›` — then its links, then the whole
 * conversation as one list read from the foot, scrolled like every page
 * (`paged`), and the keys under it.
 */
export function renderThread(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn | null {
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) return null
  const key = state.threads.thread
  const thread = key === null ? null : (facts.fold.byKey.get(key) ?? null)
  if (thread === null) return null
  const clock = clockOf(frame)
  const cards = new Map((frame.waiting ?? []).map((one) => [one.key, one]))
  const place = openPlace(state, facts)
  const order = place ? placeThreads(place).shown : []
  const at = order.findIndex((one) => one.key === thread.key)
  const head = new Row(width, skin, pointer).space()
  head.text(`${markOfThread(thread)} `, skin.signal)
  head.text(shortened(printable(thread.title), Math.max(6, Math.floor(width / 2) - 6)), skin.you)
  head.space(2).text(thread.kind === 'general' ? 'conversation' : thread.kind, skin.hint)
  const home = thread.channels[0]
  if (home) head.text(' · home ', skin.hint).text(placeLabel(home, facts.area), skin.where)
  if (at >= 0 && order.length > 1) {
    head.right((r) => {
      r.text(`${at + 1} of ${order.length}`, skin.hint).space()
      const before = order[at - 1]
      const after = order[at + 1]
      r.icon('‹', {
        kind: 'action',
        name: before ? `${THREADS_ACTIONS.thread}${before.key}` : THREADS_ACTIONS.back,
      })
      r.icon('›', {
        kind: 'action',
        name: after ? `${THREADS_ACTIONS.thread}${after.key}` : THREADS_ACTIONS.back,
      })
    })
  }
  const links: string[] = []
  if (thread.task) links.push(`task ${thread.task}`)
  for (const subject of thread.subjects) links.push(printable(subject))
  if (thread.channels.length > 1)
    links.push(
      `also in ${thread.channels
        .slice(1)
        .map((one) => placeLabel(one, facts.area))
        .join(', ')}`,
    )
  const top = [head.build()]
  if (links.length > 0)
    top.push(
      new Row(width, skin, pointer)
        .space()
        .text(shortened(`links: ${links.join(' · ')}`, width - 2), skin.hint)
        .build(),
    )
  top.push(blank(width))
  const keys = [
    blank(width),
    new Row(width, skin, pointer)
      .space()
      .text(shortened(THREAD_KEYS, width - 2), skin.hint)
      .build(),
  ]
  const said = facts.said?.thread === thread.key ? facts.said : null
  const lines = withAgentWords(thread.lines, said?.words ?? [], thread.left > 0)
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = []
    if (thread.left > 0)
      rows.push(
        new Row(w, skin, pointer).space().text(`${thread.left} earlier lines`, skin.hint).build(),
      )
    if (lines.length === 0)
      rows.push(new Row(w, skin, pointer).space().text('Nothing said here yet.', skin.hint).build())
    let previous: ThreadLine | null = null
    for (const line of lines) {
      // A card stands apart, with a row of room either side; a pause of an hour is a new stretch.
      const card = line.kind === 'card' || previous?.kind === 'card'
      if (previous !== null && (card || line.at - previous.at > 60 * 60_000)) rows.push(blank(w))
      rows.push(...lineRows(line, thread, w, skin, pointer, clock, cards, isReply(line, thread)))
      previous = line
    }
    if (said !== null && said.words === null)
      rows.push(
        new Row(w, skin, pointer).space().text('reading what its agent said…', skin.hint).build(),
      )
    return rows
  }
  const room = Math.max(1, height - top.length - keys.length)
  // Read from the foot, as a conversation is: the newest line is the point.
  const body = paged(lay, room, width, 'page', state, skin)
  const fill: { text: string; hits: Hit[] }[] = []
  for (let gap = room - body.length; gap > 0; gap--) fill.push(blank(width))
  return stack([...top, ...fill, ...body, ...keys].slice(0, height))
}

/**
 * A line drawn indented, as a reply under the conversation: an answer to a
 * question, and what an agent working in the thread said — its lines answer
 * the thread rather than start it.
 */
function isReply(line: ThreadLine, thread: Thread): boolean {
  if (line.kind === 'said' && line.asked !== undefined) return true
  return line.by === 'agent' && thread.kind !== 'task'
}

/** What the Automations tab is the automations of, as its head says: the thread's title, or the place's name. */
export function automationsTitle(state: AppState, frame: Frame): string {
  const facts = frame.threads
  const { place, thread } = state.threads
  if (facts === undefined || 'loading' in facts) return thread ?? place ?? ''
  if (thread !== null) return facts.fold.byKey.get(thread)?.title ?? thread
  return place === null ? '' : placeLabel(place, facts.area)
}

/** The Threads place's pane with no thread open: what to do, in a line. */
export function renderNoThread(width: number, height: number, skin: Skin, pointer: Pointer): Drawn {
  const rows: { text: string; hits: Hit[] }[] = [blank(width), blank(width)]
  const row = new Row(width, skin, pointer).space(2)
  row.text('Choose a thread from the list, or start one: ', skin.hint)
  row.chip('New thread', { kind: 'action', name: THREADS_ACTIONS.newThread }).space(2)
  row.chip('New channel', { kind: 'action', name: THREADS_ACTIONS.newChannel })
  rows.push(row.build())
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
