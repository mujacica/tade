import {
  type PlaceView,
  printable,
  projectOfPlace,
  type Thread,
  type ThreadBy,
  type ThreadLine,
  type Waiting,
  type WaitingInThread,
} from '@tade/core/pure'
import type { AgentWord, Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, type Target } from '../hits.ts'
import type { AppState } from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { AUTOMATIONS_ACTIONS, automationsLabel, automationsShown } from './automations.ts'
import { type ListItem, paged, type Section, TAB_EDGES, tabbed, tabList } from './rows.ts'
import { clockOf, shortened, wrapWords } from './text.ts'

// The Threads place (THREADS.md §3.1): down the side, Pinned, Channels, then a
// section per open project opening on its default thread, then Closed and
// Archived; in the pane, the thread that is open, its lines oldest first and
// its question cards drawn where they were asked.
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

/** A place's name as the list says it: `#releases`, or a section's project. */
export function placeName(place: Pick<PlaceView, 'kind' | 'name'>): string {
  return place.kind === 'channel' ? `#${printable(place.name)}` : printable(place.name)
}

/** A place's name from its key alone, where the area has no view of it. */
export function placeLabel(key: string, area: ThreadsFacts['area'] | null): string {
  const all =
    area === null ? [] : [...area.channels, ...area.sections, ...area.closed, ...area.archived]
  const known = all.find((one) => one.key === key)
  if (known) return placeName(known)
  const project = projectOfPlace(key as PlaceView['key'])
  return project ?? `#${key.slice(key.indexOf(':') + 1)}`
}

/**
 * Where an Inbox item's card is in the threads, said under its row: `↳ tade ›
 * apns-push-sender · #releases` — its thread, its home, and where it is linked.
 */
export function threadLinkWords(link: WaitingInThread, facts: ThreadsFacts): string {
  const thread = facts.fold.byKey.get(link.thread)
  const home = placeLabel(link.home, facts.area)
  const title = thread ? printable(thread.title) : link.thread
  // The thread's name after its home — the agent's, a topic's, a finding's — but never the home twice.
  const named = title === home || title === '' ? '' : ` › ${title}`
  const elsewhere = link.linkedInto.map((one) => placeLabel(one, facts.area))
  return `↳ ${home}${named}${elsewhere.length > 0 ? ` · ${elsewhere.join(' · ')}` : ''}`
}

/** The glyph a thread wears: what waits in it, what is new, or what it is. */
function glyphOf(thread: Thread): string {
  if (thread.waiting > 0) return '?'
  if (thread.kind === 'topic') return '★'
  if (thread.kind === 'finding') return '◆'
  if (thread.kind === 'general') return '#'
  if (thread.kind === 'effort') return '⧉'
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

/** What a thread is, said quietly under its title: its kind, where it is from, and what it is. */
function threadUnder(thread: Thread, place: string | null, area: ThreadsFacts['area']): string {
  // A chat from before threads is marked as one: its thread is a task's by key, and no task.
  const parts: string[] = [
    thread.chat ? 'chat' : thread.kind === 'general' ? 'default' : thread.kind,
  ]
  if (place !== null && thread.home !== place) parts.push(`from ${placeLabel(thread.home, area)}`)
  else if (thread.project !== null && place === null) parts.push(thread.project)
  if (thread.linkedInto.length > 0 && place === thread.home) parts.push('linked')
  if (thread.pinned) parts.push('pinned')
  if (thread.muted) parts.push('muted')
  if (thread.waiting > 0) parts.push(`${thread.waiting} waiting on you`)
  return parts.join(' · ')
}

/** One thread as a tab down the side, two rows: its glyph, title and age; then what it is. */
function threadRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  thread: Thread,
  state: AppState,
  area: ThreadsFacts['area'],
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
  inner.text(loud ? '●' : ' ', skin.signal, target)
  inner.text(glyphOf(thread), thread.waiting > 0 ? skin.waiting : skin.hint, target).space()
  const age = ago(thread.last, now)
  const room = Math.max(1, inner.width - inner.used - widthOf(age) - 2)
  inner.text(
    shortened(printable(thread.title), room),
    chosen ? skin.you : loud || thread.followed ? skin.tab : skin.hint,
    target,
  )
  inner.right((r) => {
    if (age) r.text(age, skin.hint, target).space()
  })
  const rows = [tabbed(width, skin, band, inner.build(), target)]
  const under = threadUnder(thread, state.threads.place, area)
  const from = new Row(Math.max(0, width - TAB_EDGES), skin, pointer).space(3)
  from.text(shortened(under, Math.max(1, from.width - from.used - 1)), skin.where, target)
  rows.push(tabbed(width, skin, band, from.build(), target))
  return { rows, band }
}

/** One place as a row: its name, what is unread in it and what waits; the one open lit. */
function placeRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  place: PlaceView,
  state: AppState,
): { text: string; hits: Hit[] } {
  const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.place}${place.key}` }
  const on = state.threads.place === place.key
  const row = new Row(width, skin, pointer).space(2)
  const lit = pointingIn(pointer.hover, [target])
  row.text(
    shortened(placeName(place), Math.max(4, width - 12)),
    on ? skin.you : lit ? skin.link : place.muted ? skin.hint : skin.tab,
    target,
  )
  row.right((r) => {
    if (place.waiting > 0) r.text(`?${place.waiting}`, skin.waiting, target).space()
    if (place.unread > 0) r.text(String(place.unread), skin.signal, target).space()
    if (place.muted) r.text('muted', skin.hint, target).space()
  })
  const built = row.build()
  return on ? { ...built, text: skin.selected(built.text) } : built
}

/** A place's list of threads: the default thread first in a section, the rest newest first, Older counted. */
function placeThreads(place: PlaceView): { shown: Thread[]; older: number } {
  const general = place.threads.filter((one) => one.kind === 'general')
  const rest = place.threads.filter((one) => one.kind !== 'general')
  const shown = [...general, ...rest.filter((one) => !one.older)]
  return { shown, older: rest.filter((one) => one.older).length }
}

/**
 * What `j`, `k` and enter in the Threads place open (`THREADS_KEYS`), as the
 * action its row's click runs, or null where there is nothing to open: in a
 * place, the next thread of its list (`by` 1), the one before (-1), or the
 * first where none is open (0); on the list of every place, the same over the
 * rows it draws, a pinned thread or a place. From nothing, `k` is the last.
 */
export function threadsStep(
  state: AppState,
  facts: Frame['threads'],
  by: -1 | 0 | 1,
): string | null {
  if (facts === undefined || 'loading' in facts) return null
  const { area } = facts
  const all = [...area.channels, ...area.sections, ...area.closed, ...area.archived]
  const open =
    state.threads.place === null ? undefined : all.find((one) => one.key === state.threads.place)
  const rows: { key: string; action: string }[] =
    open !== undefined
      ? placeThreads(open).shown.map((one) => ({
          key: one.key,
          action: `${THREADS_ACTIONS.thread}${one.key}`,
        }))
      : [
          ...area.pinned.map((one) =>
            one.kind === 'thread'
              ? { key: one.thread.key, action: `${THREADS_ACTIONS.thread}${one.thread.key}` }
              : { key: one.place.key, action: `${THREADS_ACTIONS.place}${one.place.key}` },
          ),
          ...all.map((one) => ({ key: one.key, action: `${THREADS_ACTIONS.place}${one.key}` })),
        ]
  if (rows.length === 0) return null
  const at =
    state.threads.thread === null ? -1 : rows.findIndex((one) => one.key === state.threads.thread)
  if (by === 0) return at === -1 ? (rows[0]?.action ?? null) : null
  const to = at === -1 ? (by === 1 ? 0 : rows.length - 1) : at + by
  return rows[to]?.action ?? null
}

/** The places down the side, and the threads of the one open, as sections. */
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
        label: 'THREADS',
        count: null,
        rows: (row) => [row().space(3).text(says, skin.hint).build()],
      },
    ]
  }
  const { area } = facts
  const now = frame.now ?? 0
  const sections: Section[] = []
  const chosen = state.threads.place
  const all = [...area.channels, ...area.sections, ...area.closed, ...area.archived]
  const open = chosen === null ? undefined : all.find((one) => one.key === chosen)
  if (open !== undefined) {
    const { shown, older } = placeThreads(open)
    const back: Target = { kind: 'action', name: `${THREADS_ACTIONS.place}` }
    sections.push({
      id: `threads-in-${open.key}`,
      label: placeName(open).toUpperCase(),
      count: shown.length,
      banded: true,
      ...(older > 0 ? { note: `${older} older`, brief: `+${older}` } : {}),
      actions: [
        { label: '‹', target: back, small: true },
        // Its Automations (`a`): the schedules that post here (THREADS.md §3.7).
        {
          label: automationsLabel(
            automationsShown({ threads: { place: open.key, thread: null } }, frame).length,
          ),
          target: { kind: 'action', name: AUTOMATIONS_ACTIONS.toggle },
          small: true,
        },
        { label: '+', target: { kind: 'action', name: THREADS_ACTIONS.newThread }, look: 'add' },
      ],
      rows: () =>
        shown.length === 0
          ? [
              blank(width),
              new Row(width, skin, pointer).space(3).text('nothing here yet', skin.hint).build(),
            ]
          : tabList(
              shown.map((thread) => threadRow(width, skin, pointer, thread, state, area, now)),
              width,
            ),
    })
    // A channel says what it follows, as it was told: the rule is the reason a thread is here.
    if (open.kind === 'channel' && open.follows.length > 0) {
      sections.push({
        id: `threads-follows-${open.key}`,
        label: 'FOLLOWS',
        count: open.follows.length,
        quiet: true,
        rows: (row) =>
          open.follows.map((rule) =>
            row()
              .space(3)
              .text(
                shortened(
                  `${rule.kind}:${rule.match ?? '*'} in ${rule.projects.length > 0 ? rule.projects.join(', ') : 'every project'}`,
                  width - 4,
                ),
                skin.hint,
              )
              .build(),
          ),
      })
    }
    return sections
  }
  if (area.pinned.length > 0) {
    sections.push({
      id: 'threads-pinned',
      label: 'PINNED',
      count: area.pinned.length,
      banded: true,
      rows: () =>
        tabList(
          area.pinned.map((one) =>
            one.kind === 'thread'
              ? threadRow(width, skin, pointer, one.thread, state, area, now)
              : { rows: [placeRow(width, skin, pointer, one.place, state)], band: null },
          ),
          width,
        ),
    })
  }
  const newChannel: Target = { kind: 'action', name: THREADS_ACTIONS.newChannel }
  sections.push({
    id: 'threads-channels',
    label: 'CHANNELS',
    count: area.channels.length,
    actions: [{ label: '+', target: newChannel, look: 'add' }],
    rows: () => [
      blank(width),
      ...area.channels.map((one) => placeRow(width, skin, pointer, one, state)),
    ],
  })
  sections.push({
    id: 'threads-sections',
    label: 'PROJECTS',
    count: area.sections.length,
    rows: () => [
      blank(width),
      ...area.sections.map((one) => placeRow(width, skin, pointer, one, state)),
    ],
  })
  if (area.closed.length > 0) {
    sections.push({
      id: 'threads-closed',
      label: 'CLOSED',
      count: area.closed.length,
      quiet: true,
      rows: () => area.closed.map((one) => placeRow(width, skin, pointer, one, state)),
    })
  }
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

/** The side's head while it is the Threads place: what it is, and what is unread and waits in it. */
export function threadsHead(
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const facts = frame.threads
  const row = new Row(width, skin, pointer).space().text('THREADS', skin.label)
  if (facts !== undefined && !('loading' in facts)) {
    // What waits is counted once, by home; what is unread is how many places have some.
    const waiting = facts.area.sections.reduce((sum, one) => sum + one.waiting, 0)
    const unread = [...facts.area.channels, ...facts.area.sections].filter((one) => one.unread > 0)
    if (waiting > 0) row.space(2).text(`?${waiting}`, skin.waiting)
    if (unread.length > 0) row.space().text(`●${unread.length}`, skin.signal)
  }
  return [row.build(), { text: skin.chrome('─'.repeat(width)), hits: [] }]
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

/** One line of a thread, wrapped to the width: who and when, then the words; a card boxed. */
export function lineRows(
  line: ThreadLine,
  thread: Thread,
  width: number,
  skin: Skin,
  pointer: Pointer,
  clock: (at: number) => string,
  cards: ReadonlyMap<string, Waiting>,
): { text: string; hits: Hit[] }[] {
  const by = BY_WORDS[line.by]
  const lead = `${by.padEnd(6)} ${clock(line.at)}  `
  const room = Math.max(8, width - widthOf(lead) - 2)
  const says = printable(line.says) || line.type.replace(/_/g, ' ')
  const wrapped = wrapWords(says, room)
  const out: { text: string; hits: Hit[] }[] = []
  const card =
    line.kind === 'card' ? (line.asked ? cards.get(`asked:${line.asked}`) : undefined) : undefined
  const tone = line.kind === 'notice' || line.kind === 'summary' ? skin.hint : (t: string) => t
  wrapped.forEach((text, i) => {
    const row = new Row(width, skin, pointer).space(1)
    if (i === 0)
      row.text(by.padEnd(6), byTone(line.by, skin)).space().text(clock(line.at), skin.hint).space(2)
    else row.space(widthOf(lead))
    if (line.kind === 'card' && i === 0) row.text('? ', skin.waiting)
    row.text(text, tone)
    out.push(row.build())
  })
  // A question still open: the same card the Inbox draws, answered here by
  // its options — the Inbox's own pick (`DECISIONS_ACTIONS.pick`, spelled out
  // because `decisions.ts` imports this file), so answering in either place
  // writes the one act line and settles both — or opened in the Inbox.
  if (card !== undefined) {
    const go: Target = { kind: 'action', name: `decision:${card.key}` }
    const indent = widthOf(lead) + 1
    const door = card.options.length > 0 ? 'In the Inbox' : 'Answer'
    const options = card.options.map((one) => printable(one))
    // Across on one row where they fit, and a row each where they do not.
    const across =
      options.reduce((n, one) => n + widthOf(one) + 8, indent + widthOf(door) + 2) <= width
    let row = new Row(width, skin, pointer).space(indent)
    options.forEach((one, n) => {
      if (!across && n > 0) {
        out.push(row.build())
        row = new Row(width, skin, pointer).space(indent)
      }
      const pick: Target = { kind: 'action', name: `decision-pick:${n} ${card.key}` }
      row
        .text(`${n + 1}`, skin.signal, pick)
        .space()
        .button(
          shortened(one, Math.max(4, width - row.used - 6)),
          pick,
          card.recommended === n ? 'primary' : 'rest',
        )
        .space(2)
    })
    if (!across && options.length > 0) {
      out.push(row.build())
      row = new Row(width, skin, pointer).space(indent)
    }
    row.chip(door, go, card.options.length > 0 ? 'rest' : 'primary')
    out.push(row.build())
  }
  // A line about another task than the thread's own: which.
  if (line.task && line.task !== thread.task && line.kind === 'notice') {
    out.push(
      new Row(width, skin, pointer)
        .space(widthOf(lead) + 1)
        .text(shortened(printable(line.task), width - widthOf(lead) - 2), skin.where)
        .build(),
    )
  }
  return out
}

/**
 * A thread's lines with what its agent said put in among them by time (THREADS-FLOW.md §4.5):
 * the journal's line first where two fall on the same moment. Where the thread's earlier lines
 * were cut (`cut`), nothing older than the first kept is put in, so a reply never lands above
 * "N earlier lines".
 */
export function withAgentWords(
  lines: readonly ThreadLine[],
  words: readonly AgentWord[],
  cut: boolean,
): readonly ThreadLine[] {
  if (words.length === 0) return lines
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

/**
 * The open thread in the main pane: its head — title, where it is homed and
 * linked, what it is about — then its lines, newest at the foot, scrolled
 * like every page (`paged`), and the controls that change it.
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
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = [blank(w)]
    const head = new Row(w, skin, pointer).space(2)
    head.text(shortened(printable(thread.title), Math.max(6, Math.floor(w / 2))), skin.you)
    head.space(2).text(thread.kind === 'general' ? 'default thread' : thread.kind, skin.hint)
    head.space(2).text(`home ${placeLabel(thread.home, facts.area)}`, skin.where)
    rows.push(head.build())
    const about: string[] = []
    if (thread.task) about.push(`task ${thread.task}`)
    if (thread.linkedInto.length > 0)
      about.push(
        `linked into ${thread.linkedInto.map((one) => placeLabel(one, facts.area)).join(', ')}`,
      )
    for (const subject of thread.subjects) about.push(subject)
    if (about.length > 0) {
      rows.push(
        new Row(w, skin, pointer)
          .space(2)
          .text(shortened(printable(about.join(' · ')), w - 4), skin.hint)
          .build(),
      )
    }
    const doors = new Row(w, skin, pointer).space(2)
    const act = (label: string, name: string, on = false) =>
      doors.chip(label, { kind: 'action', name }, on ? 'primary' : 'rest').space()
    act(thread.pinned ? 'Unpin' : 'Pin', `${THREADS_ACTIONS.pin}${thread.key}`, thread.pinned)
    act(thread.muted ? 'Unmute' : 'Mute', `${THREADS_ACTIONS.mute}${thread.key}`, thread.muted)
    act('Link…', THREADS_ACTIONS.link)
    act('Rename…', THREADS_ACTIONS.rename)
    act(automationsLabel(automationsShown(state, frame).length), AUTOMATIONS_ACTIONS.toggle)
    if (thread.kind !== 'general') act('Archive', `${THREADS_ACTIONS.archive}${thread.key}`)
    rows.push(blank(w), doors.build(), { text: skin.chrome('─'.repeat(w)), hits: [] })
    if (thread.left > 0)
      rows.push(
        new Row(w, skin, pointer).space(2).text(`${thread.left} earlier lines`, skin.hint).build(),
      )
    const said = facts.said?.thread === thread.key ? facts.said : null
    const lines = withAgentWords(thread.lines, said?.words ?? [], thread.left > 0)
    if (lines.length === 0) {
      rows.push(
        blank(w),
        new Row(w, skin, pointer).space(2).text('Nothing said here yet.', skin.hint).build(),
      )
    }
    for (const line of lines) rows.push(...lineRows(line, thread, w, skin, pointer, clock, cards))
    // Its record not read yet: not known, which is not an agent that said nothing.
    if (said !== null && said.words === null)
      rows.push(
        new Row(w, skin, pointer).space(2).text('reading what its agent said…', skin.hint).build(),
      )
    return rows
  }
  // Read from the foot, as a conversation is: the newest line is the point.
  const rows = paged(lay, height, width, 'page', state, skin)
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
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
  row.text('Choose a thread, or start one: ', skin.hint)
  row.chip('New thread', { kind: 'action', name: THREADS_ACTIONS.newThread }).space(2)
  row.chip('New channel', { kind: 'action', name: THREADS_ACTIONS.newChannel })
  rows.push(row.build())
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
