import { took } from '@tade/core/call-words'
import {
  type ChannelOwner,
  channelOf,
  DEFAULT_PLACE,
  fromSlack,
  type PlaceView,
  printable,
  printableLines,
  TADE,
  type Thread,
  type ThreadBy,
  type ThreadLine,
  type Waiting,
  type WaitingInThread,
} from '@tade/core/pure'
import type { AgentWord, Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, rowHit, shift, type Target } from '../hits.ts'
import { type AppState, offsetOf, sectionOpen, spinner, type ThreadSort } from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { WORTH_MS } from '../talk-times.ts'
import { blank, type Drawn, fit, type Pointer, Row, stack } from '../ui.ts'
import { markdownLines, markdownTints } from '../viewer.ts'
import { widthOf } from '../width.ts'
import { AUTOMATIONS_ACTIONS, automationsShown } from './automations.ts'
import { markOwner, type OwnerShown, ownerName, ownerShown, ownersShown } from './owner-marks.ts'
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
import { threadInfoRows } from './thread-info.ts'
import {
  agentWordOf,
  ageOf,
  archivedIn,
  factsOf,
  lastWords,
  SORT_WORDS,
  sortThreads,
  type ThreadAgentWord,
} from './thread-list.ts'

// The Threads place, drawn as Slack draws a workspace (Amir, 31 Dec 2026: "I didn't know what
// to click here, what is thread and what not… we want proper slack-like experience"). Down the
// side the channels and nothing else: `# name`, its unread only above nought, `+ Add channel`,
// archived channels folded into one entry — no RECENT, no thread listed twice. The main area is
// the open channel: its name and the one ✎ New thread, who answers there, then its threads as one
// list, two lines each (title, new and when; who said the last line, how its agent stands), the
// pinned first and Archived one entry at its foot. Sorting (`s`) and the channel's automations
// (`a`) are keys, said once at the foot. Opening a thread puts its whole conversation in the main
// area, its words laid out as Slack's (`fromSlack`), each line said by who said it, and `‹ #
// channel` in its head goes back. Channels only (Amir, 28 Dec: "Channels only, one default
// #general"): threads are project-agnostic, so no section per project and no project filter.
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
  /** Followed by an orchestrator's id: a channel of its own (its section's `+`). */
  newChannelFor: 'threads-new-channel-for:',
  /** Followed by a channel's key, or nothing for the one open: the menu that gives it to another. */
  owner: 'threads-owner:',
  newThread: 'threads-new-thread',
  rename: 'threads-rename',
  link: 'threads-link',
  /** Followed by a topic's key, or nothing for what is open: ask where it moves to. */
  move: 'threads-move:',
  followRule: 'threads-follow-rule',
  /** Followed by a channel's key: a draft in that channel (its group's `+`, `N`). */
  newIn: 'threads-new-in:',
  /** Followed by a channel's key, or nothing for the one open: its next order (`s`). */
  sort: 'threads-sort:',
  /** `/`: Find, narrowed to threads — titles and words, archived ones too. */
  search: 'threads-search',
  /** Followed by a thread's key, or `draft`: the model chip's menu (`M`). */
  model: 'threads-model:',
  /** The open thread's info, shown or put away (`i`): whose it is and the agents it called. */
  info: 'threads-info',
  /** The open thread across the whole pane, or beside its channel again (`w`). */
  wide: 'threads-wide',
  /** The middle of a long thread, opened out or folded (`o`). */
  unfold: 'threads-unfold',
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

/** How a thread's own agent stands, in the tone its word is drawn in. */
function agentTone(word: ThreadAgentWord, skin: Skin): (text: string) => string {
  if (word === 'working') return skin.busy
  if (word === 'asks you') return skin.waiting
  return skin.hint
}

/**
 * The mark before a title down the side and on the channel page: `?` where it
 * asks you, an amber `●` where something was said since you looked, the
 * turning spinner where its agent is working, and nothing otherwise — a
 * muted thread never lights.
 */
function dotOf(
  thread: Thread,
  agent: ThreadAgentWord,
  now: number,
  skin: Skin,
): [string, (t: string) => string] {
  if (thread.waiting > 0) return ['?', skin.waiting]
  if (thread.unread > 0 && !thread.muted) return ['●', skin.signal]
  if (agent === 'working') return [spinner(now), skin.busy]
  return [' ', skin.hint]
}

/**
 * One thread as a row of the channel's list (Amir, 31 Dec: "proper slack-like experience"):
 * two lines. First its dot, its title — `★` where pinned, lit where unread — how many lines
 * came since you looked and when it was last active. Under it who said the last line and what
 * they said, and how its agent stands. A row, never a second copy of it anywhere else.
 */
function threadRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  thread: Thread,
  state: AppState,
  facts: ThreadsFacts,
  now: number,
  date: (at: number) => string,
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
  const agent = agentWordOf(thread, facts.agents)
  const [dot, tone] = dotOf(thread, agent, now, skin)
  inner.text(dot, tone, target).space()
  if (thread.pinned) inner.text('★ ', skin.hint, target)
  const age = ageOf(thread.last, now, date)
  // Never a nought: only a thread with something new says how much.
  const fresh = loud ? `${Math.min(thread.unread, 99)} new` : ''
  const right = [fresh, age].filter(Boolean)
  const room = Math.max(1, inner.width - inner.used - widthOf(right.join('  ')) - 2)
  inner.text(
    shortened(printable(thread.title) || thread.key, room),
    chosen || loud ? skin.you : thread.archived || thread.muted ? skin.hint : skin.tab,
    target,
  )
  inner.right((r) => {
    if (fresh) r.text(fresh, skin.signal, target).space(2)
    if (age) r.text(age, skin.hint, target).space()
  })
  const rows = [tabbed(width, skin, band, inner.build(), target)]
  const said = lastWords(thread, facts.owners?.all) || 'nothing said yet'
  const standing = agent === null || agent === 'idle' ? '' : agentShort(agent)
  rows.push(secondRow(width, skin, pointer, band, said, target, 2, standing))
  return { rows, band }
}

/** How a thread's agent stands, in the few columns the end of its row has. */
function agentShort(agent: Exclude<ThreadAgentWord, null>): string {
  if (agent === 'asks you') return '? asks you'
  if (agent === 'stopped') return '◇ stopped'
  return `◆ ${agent}`
}

/**
 * One channel down the side, as Slack lists them: `# name`, lit while it is open (a thread in
 * it open too), its unread threads counted only above nought, dimmed where muted.
 */
function channelRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  place: PlaceView,
  state: AppState,
): { text: string; hits: Hit[] } {
  const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.place}${place.key}` }
  const on = placeOpen(state) === place.key && state.threads.automations !== true
  const loud = place.unread > 0
  const lit = pointingIn(pointer.hover, [target])
  const row = new Row(width, skin, pointer).space(2)
  row.text('#', on ? skin.you : skin.hint, target).space()
  row.text(
    shortened(printable(place.name), Math.max(4, width - 10)),
    on || loud ? skin.you : lit ? skin.link : place.muted ? skin.hint : skin.tab,
    target,
  )
  row.right((r) => {
    // Threads with something said since you looked, never lines, and never a 0.
    if (loud) r.text(String(Math.min(place.unread, 99)), skin.signal, target).space()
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

/** How a channel is sorted on this face: recent activity unless somebody chose otherwise. */
export function sortOf(state: Pick<AppState, 'threads'>, channel: string): ThreadSort {
  return state.threads.sorts?.[channel] ?? 'recent'
}

/**
 * A channel's threads as its list draws them: every live one in its order, the pinned first,
 * the quiet ones too — they sort to the foot of `recent` rather than being counted away.
 */
export function placeThreads(place: PlaceView, sort: ThreadSort = 'recent'): Thread[] {
  const sorted = sortThreads(place.threads, sort)
  return [...sorted.filter((one) => one.pinned), ...sorted.filter((one) => !one.pinned)]
}

/** The channel open, as the area has it, or undefined while the threads are read. */
function openPlace(state: AppState, facts: Frame['threads']): PlaceView | undefined {
  if (facts === undefined || 'loading' in facts) return undefined
  const key = placeOpen(state)
  return [...facts.area.channels, ...facts.area.archived].find((one) => one.key === key)
}

/** The fold of a channel's Archived entry, at the foot of its list: closed until opened. */
export const archivedId = (channel: string): string => `threads-archived:${channel}`

/** The live channels in the order they are drawn: each orchestrator's own together, where there are several. */
export function channelsInOrder(facts: ThreadsFacts): readonly PlaceView[] {
  const { channels } = facts.area
  const all = facts.owners?.all
  if (all === undefined) return channels
  return all.flatMap(({ id }) => channels.filter((one) => (one.owner ?? TADE) === id))
}

/**
 * Every thread of every live channel, in the order each channel lists it, a thread linked into
 * two counted once, where it is first: what Find and the owners' order are checked against.
 */
export function sideOrder(state: AppState, facts: ThreadsFacts): Thread[] {
  const seen = new Set<string>()
  const out: Thread[] = []
  for (const place of channelsInOrder(facts)) {
    for (const one of placeThreads(place, sortOf(state, place.key))) {
      if (seen.has(one.key)) continue
      seen.add(one.key)
      out.push(one)
    }
  }
  return out
}

/**
 * What `j`, `k` and enter in the Threads place open (`THREADS_KEYS`), as the action its row's
 * click runs, or null where there is nothing to open: the next thread in the open channel's
 * list (`by` 1), the one before (-1), or the first where none is open (0); from nothing, `k` is
 * the last. `unread` steps only between threads with something unread (`J`, `K`), across every
 * channel, as Slack's next-unread does.
 */
export function threadsStep(
  state: AppState,
  facts: Frame['threads'],
  by: -1 | 0 | 1,
  unread = false,
): string | null {
  if (facts === undefined || 'loading' in facts) return null
  const place = openPlace(state, facts)
  const all = unread
    ? sideOrder(state, facts)
    : place === undefined
      ? []
      : placeThreads(place, sortOf(state, place.key))
  const at =
    state.threads.thread === null ? -1 : all.findIndex((one) => one.key === state.threads.thread)
  const action = (one: Thread | undefined) => (one ? `${THREADS_ACTIONS.thread}${one.key}` : null)
  if (by === 0) return at === -1 ? action(all[0]) : null
  if (unread) {
    const start = at === -1 ? (by === 1 ? -1 : all.length) : at
    for (let i = start + by; i >= 0 && i < all.length; i += by) {
      const one = all[i] as Thread
      if (one.unread > 0 && !one.muted) return action(one)
    }
    return null
  }
  return action(at === -1 ? (by === 1 ? all[0] : all.at(-1)) : all[at + by])
}

/** The channel after the open one down the side (`]`, 1) or before it (`[`, -1), as its row's click. */
export function channelStep(state: AppState, facts: Frame['threads'], by: -1 | 1): string | null {
  if (facts === undefined || 'loading' in facts) return null
  const all = channelsInOrder(facts)
  const at = all.findIndex((one) => one.key === placeOpen(state))
  const next = all[at === -1 ? 0 : at + by]
  return next ? `${THREADS_ACTIONS.place}${next.key}` : null
}

/**
 * Down the side, as Slack's: the channels and nothing else — no RECENT, no threads repeated
 * under their channel (Amir, 31 Dec: "I don't want list of recents… I didn't know what to click
 * here, what is thread and what not"). Each channel one row, `# name` and its unread; `+ Add
 * channel` under them; archived channels folded into one entry last. Where there are several
 * orchestrators each heads the channels that are its, its `+` making one there.
 */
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
  const rowsOf = (places: readonly PlaceView[]) => () =>
    places.map((one) => channelRow(width, skin, pointer, one, state))
  const heads = ownersShown(facts)
  if (heads.length === 0) {
    sections.push({
      id: 'threads-channels',
      label: 'CHANNELS',
      count: null,
      bare: true,
      rows: rowsOf(area.channels),
    })
  } else {
    const ordered = channelsInOrder(facts)
    for (const one of heads) {
      const theirs = ordered.filter((place) => (place.owner ?? TADE) === one.id)
      // One that is gone is there only for the channels still naming it.
      if (one.gone && theirs.length === 0) continue
      sections.push({
        id: `threads-owner:${one.id}`,
        label: ownerName(one),
        count: null,
        owner: one,
        rows: () => [],
        ...(one.gone
          ? {}
          : {
              actions: [
                {
                  label: '+',
                  target: { kind: 'action', name: `${THREADS_ACTIONS.newChannelFor}${one.id}` },
                  look: 'add' as const,
                },
              ],
            }),
      })
      if (theirs.length > 0)
        sections.push({
          id: `threads-channels:${one.id}`,
          label: '',
          count: null,
          bare: true,
          rows: rowsOf(theirs),
        })
    }
  }
  // One way to make a channel, said in words — never a `+` that reads as a thread.
  if (facts.owners === undefined) {
    const add: Target = { kind: 'action', name: THREADS_ACTIONS.newChannel }
    sections.push({
      id: 'threads-add-channel',
      label: '',
      count: null,
      bare: true,
      rows: (row) => [
        row()
          .space(2)
          .text('+ Add channel', pointingIn(pointer.hover, [add]) ? skin.link : skin.hint, add)
          .build(),
      ],
    })
  }
  if (area.archived.length === 0) return sections
  sections.push({
    id: 'threads-archived',
    label: 'ARCHIVED CHANNELS',
    count: area.archived.length,
    quiet: true,
    rows: () => area.archived.map((one) => channelRow(width, skin, pointer, one, state)),
  })
  return sections
}

/** The side's head: THREADS, and `/` to search every thread's titles and words, archived ones too. */
export function threadsHead(
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const facts = frame.threads
  const row = new Row(width, skin, pointer).space()
  row.text('THREADS', skin.label)
  if (facts !== undefined && !('loading' in facts)) {
    const unread = facts.area.channels.reduce((sum, one) => sum + one.unread, 0)
    if (unread > 0) row.space().badge(String(Math.min(unread, 99)))
  }
  row.right((r) => {
    r.chip('/ search', { kind: 'action', name: THREADS_ACTIONS.search }).space()
  })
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

/**
 * Who said a line, in a few columns: the orchestrator or Tade, the person, or an agent by its
 * name where one is known — `c10dd852`, `fix-login` — never a bare `agent` beside another's.
 */
function byWords(line: ThreadLine, thread: Pick<Thread, 'task' | 'key'>): string {
  if (line.by !== 'agent') return BY_WORDS[line.by]
  const task = line.task ?? thread.task ?? ownAgentOf(thread.key)
  if (!task) return BY_WORDS.agent
  return shortened(printable(task.slice(task.indexOf('/') + 1)), 10)
}

/** A topic's own agent, `here/<id>`, read off its key. */
const ownAgentOf = (key: string): string | null =>
  key.startsWith('topic:') ? `here/${key.slice('topic:'.length)}` : null

/** The tone a line's author is said in. */
function byTone(by: ThreadBy, skin: Skin): (text: string) => string {
  if (by === 'you' || by === 'device') return skin.you
  if (by === 'orchestrator' || by === 'tade') return skin.busy
  if (by === 'watch') return skin.waiting
  return skin.tab
}

/** How long one author's messages may run on under one head, as a chat client groups them. */
export const GROUPED_MS = 5 * 60_000

/** Laying out the same reply at the same width again, every frame, is wasted work. */
const laidOut = new Map<string, string[]>()

/** An agent's or Tade's words as markdown at a width: paragraphs, lists and their gaps kept. */
function markdownRows(text: string, width: number, skin: Skin): string[] {
  const key = `${width}\0${markdownTints(skin)}\0${text}`
  const hit = laidOut.get(key)
  if (hit !== undefined) return hit
  const lines = markdownLines(text, width, skin)
  while (lines.length > 0 && stripped(lines[0] ?? '') === '') lines.shift()
  while (lines.length > 0 && stripped(lines.at(-1) ?? '') === '') lines.pop()
  if (laidOut.size > 400) laidOut.clear()
  laidOut.set(key, lines)
  return lines
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: colour codes are what it steps past.
const stripped = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '').trim()

/**
 * A line's words: its own, else — a reply the journal keeps only by number (`said_back`, design
 * §4.3) — its thread file's (`ThreadsFacts.replies`), and never a bare `…` in their place: that was
 * a reply drawn as cut to nothing.
 */
export function wordsOfLine(
  line: Pick<ThreadLine, 'says' | 'n' | 'type'>,
  replies: ReadonlyMap<number, string> | null | undefined,
): string {
  if (line.says !== '' || line.n === undefined) return line.says
  if (replies === undefined) return ''
  if (replies === null) return 'reading what was said…'
  return replies.get(line.n) ?? ''
}

/**
 * Whether a line goes on under the one before's head (`GROUPED_MS`): the same author's words,
 * neither a card nor a notice, said within five minutes, as away and the app group them.
 */
export function continues(line: ThreadLine, before: ThreadLine | null): boolean {
  return (
    before !== null &&
    before.by === line.by &&
    before.owner === line.owner &&
    line.kind === 'said' &&
    before.kind === 'said' &&
    line.asked === undefined &&
    line.at - before.at < GROUPED_MS
  )
}

/**
 * One line of a thread, as a chat client draws a message (Kenan, 30 Dec: "fali i separacija
 * poruka"): its author's mark, name and time on a head row of its own, then its words under it —
 * an agent's or Tade's as markdown, its paragraphs and lists with their gaps; the person's as they
 * typed them, line breaks kept — and **all** of them, never cut. A line that `continues` the one
 * before goes on under that head. A notice is one quiet row. A line answering another (`asked`, a
 * reply) is indented under it. A question still open is drawn **once**, as a bordered card with
 * its numbered answers and `also in Inbox ›` — the Inbox's own item, answered here with the
 * Inbox's own pick, never a second count or notification.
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
  owners: readonly ChannelOwner[] = [],
  more: {
    /** The thread file's words by line, for a reply the journal keeps only by number. */
    replies?: ReadonlyMap<number, string> | null
    /** It goes on under the line before's head (`continues`). */
    continued?: boolean
  } = {},
): { text: string; hits: Hit[] }[] {
  const theirs = line.owner ? owners.find((one) => one.id === line.owner) : undefined
  const by = theirs ? shortened(printable(theirs.name), 16) : byWords(line, thread)
  const indent = reply ? 4 : 0
  const said = wordsOfLine(line, more.replies)
  const read =
    said.trim() !== ''
      ? said
      : line.type === 'said_back'
        ? '(what was said here could not be read)'
        : line.type.replace(/_/g, ' ')
  // A wait on CI says how long it was: `CI passed · waited 6m 40s` (`ThreadLine.waited`).
  const says =
    line.waited !== undefined && line.waited >= WORTH_MS
      ? `${read} · waited ${took(line.waited)}`
      : read
  const card =
    line.kind === 'card' ? (line.asked ? cards.get(`asked:${line.asked}`) : undefined) : undefined
  const out: { text: string; hits: Hit[] }[] = []
  // Under the conversation's words, as the mockup sets it: in from the names, not past the times.
  if (card !== undefined) return cardRows(card, width, skin, pointer, indent + 3)
  const tone = byTone(line.by, skin)
  if (line.kind !== 'said') {
    // A notice, or a question no longer open: one quiet row after its author, never a second card.
    const words = printable(line.kind === 'card' ? `asked you in the Inbox: ${says}` : says)
    const lead = `${by} ${clock(line.at)}  `
    const room = Math.max(8, width - indent - widthOf(lead) - 3)
    wrapWords(words, room).forEach((text, i) => {
      const row = new Row(width, skin, pointer).space(1 + indent)
      if (i === 0) row.text(by, tone).space().text(clock(line.at), skin.hint).space(2)
      else row.space(widthOf(lead))
      out.push(row.text(text, skin.hint).build())
    })
  } else {
    if (more.continued !== true)
      out.push(
        new Row(width, skin, pointer)
          .space(1 + indent)
          .text('▌', tone)
          .space()
          .text(by, tone)
          .space(2)
          .text(clock(line.at), skin.hint)
          .build(),
      )
    // Under the name, in from its mark: the words are the message's own block.
    const room = Math.max(8, width - indent - 4)
    const theirsTyped = line.by === 'you' || line.by === 'device'
    const rows = theirsTyped
      ? wrapWords(printableLines(says), room)
      : markdownRows(fromSlack(says), room, skin)
    for (const text of rows)
      out.push(
        new Row(width, skin, pointer)
          .space(3 + indent)
          .text(text)
          .build(),
      )
  }
  // A line about another task than the thread's own: which.
  if (line.task && line.task !== thread.task && line.kind === 'notice') {
    out.push(
      new Row(width, skin, pointer)
        .space(3 + indent)
        .text(shortened(printable(line.task), width - indent - 5), skin.where)
        .build(),
    )
  }
  return out
}

/**
 * A thread's lines as rows (the Threads place and the lower pane's tab alike): each by
 * `lineRows`, with a row of room between one message and the next, and the same author's run
 * under one head. `before` is said before a line — the New rule — and stands for the gap.
 */
export function messageRows(
  lines: readonly ThreadLine[],
  thread: Thread,
  width: number,
  skin: Skin,
  pointer: Pointer,
  clock: (at: number) => string,
  cards: ReadonlyMap<string, Waiting>,
  owners: readonly ChannelOwner[] | undefined,
  replies: ReadonlyMap<number, string> | null | undefined,
  reply: (line: ThreadLine) => boolean,
  before: (line: ThreadLine) => { text: string; hits: Hit[] } | null = () => null,
): { text: string; hits: Hit[] }[] {
  const rows: { text: string; hits: Hit[] }[] = []
  let previous: ThreadLine | null = null
  for (const line of lines) {
    const rule = before(line)
    const continued = rule === null && continues(line, previous)
    if (rule !== null) rows.push(rule)
    else if (previous !== null && !continued) rows.push(blank(width))
    rows.push(
      ...lineRows(line, thread, width, skin, pointer, clock, cards, reply(line), owners, {
        replies,
        continued,
      }),
    )
    previous = line
  }
  return rows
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

/** The keys under the channel page and a thread, as §10 says them. */
const LIST_KEYS =
  'j/k move · enter open · J/K unread · [ ] channel · n new thread · s sort · a automations · / search'
const THREAD_KEYS =
  'b back · w wide · i who · M model · p pin · m mute · f follow · r rename · ⌫ archive · @tade asks '

/** The narrowest pane that has a thread beside its channel, and the columns the channel gets. */
export const BESIDE = { from: 96, channel: 0.4 } as const

/** Whether the open thread is drawn beside its channel rather than on the whole pane. */
const besideChannel = (state: AppState, width: number): boolean =>
  state.threads.thread !== null &&
  state.threads.automations !== true &&
  state.threads.wide !== true &&
  width >= BESIDE.from

/** A thread of more lines than this opens with its middle folded: its first, then its newest few. */
export const FOLD_OVER = 12
export const FOLD_KEEPS = 5

/**
 * How many of a thread's lines, after its first, are folded: none of a short one, and never a
 * line not yet seen, a question still open, or anything said since it was opened.
 */
export function foldedLines(
  lines: readonly ThreadLine[],
  threads: Pick<AppState['threads'], 'since' | 'opened'>,
  cards: ReadonlyMap<string, Waiting>,
): number {
  const { since, opened } = threads
  const there = opened === undefined ? lines : lines.filter((line) => line.at <= opened)
  if (there.length <= FOLD_OVER) return 0
  const kept = lines.findIndex(
    (line, n) =>
      n > 0 &&
      ((since !== undefined && line.at >= since) ||
        (line.kind === 'card' && cards.has(`asked:${line.asked}`))),
  )
  const to = Math.min(there.length - FOLD_KEEPS, kept === -1 ? lines.length : kept)
  return to > 2 ? to - 1 : 0
}

/**
 * The Threads place's pane (design §10): the side, then this. With a thread
 * open, its conversation (`right`) beside its channel's page as Slack has it,
 * or on the whole width where it was widened or there is no room; with
 * a draft, the empty page a new thread starts on; with neither, the channel
 * open — its threads with their three lines of facts, its order, its Older
 * and Archived — or its Autos (`a`).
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
  if (besideChannel(state, width)) {
    // The channel it was opened from where it is in that one, else its own home.
    const home = facts.fold.byKey.get(state.threads.thread ?? '')?.channels ?? []
    const place = home.includes(placeOpen(state) as PlaceView['key'])
      ? placeOpen(state)
      : (home[0] ?? placeOpen(state))
    const of = Math.round(width * BESIDE.channel)
    const list = renderChannel(
      { ...state, threads: { ...state.threads, place } },
      frame,
      of,
      height,
      skin,
      pointer,
    )
    const thread = right(width - of - 1, height)
    const edge = skin.chrome('│')
    return {
      rows: Array.from(
        { length: height },
        (_, i) =>
          `${fit(list.rows[i] ?? '', of)}${edge}${fit(thread.rows[i] ?? '', width - of - 1)}`,
      ),
      hits: [...list.hits, ...shift(thread.hits, 0, of + 1)],
    }
  }
  if (state.threads.thread !== null || state.threads.automations === true)
    return right(width, height)
  if (state.threads.draft !== undefined)
    return renderDraft(state, frame, width, height, skin, pointer)
  return renderChannel(state, frame, width, height, skin, pointer)
}

/**
 * A new thread before anything is sent in it (design §3.1): an empty page, and
 * above the line where it goes and what it will run on. Nothing is written
 * until the first send; leaving it drops it.
 */
function renderDraft(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const facts = frame.threads as ThreadsFacts
  const draft = state.threads.draft as NonNullable<AppState['threads']['draft']>
  const model = facts.models?.get(DRAFT_MODEL)
  const head = new Row(width, skin, pointer).space()
  head.text('✎ New thread', skin.you).space(2).text(placeLabel(draft.place, facts.area), skin.where)
  head.right((r) => {
    r.chip(`${model?.label ?? 'model'} ▾`, {
      kind: 'action',
      name: `${THREADS_ACTIONS.model}${DRAFT_MODEL}`,
    }).space()
  })
  const rows = [head.build(), rule(width, skin), blank(width), blank(width)]
  for (const said of [
    'Say what it is about on the line below: the first thing you send starts it,',
    'with an agent of its own on this model, and names it from your words.',
    'Nothing is kept until then — leave it and it is gone.',
  ])
    rows.push(
      new Row(width, skin, pointer)
        .space(2)
        .text(shortened(said, width - 3), skin.hint)
        .build(),
    )
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}

/** A rule across, under a head. */
function rule(width: number, skin: Skin): { text: string; hits: Hit[] } {
  return { text: skin.chrome('─'.repeat(Math.max(0, width))), hits: [] }
}

/**
 * The open channel, as Slack's: its name and the one New thread, who answers in it and what a
 * new thread runs on; then its threads as one list, two lines each, the pinned first; Archived
 * as one entry at the list's foot, opened in place; and the keys — sort and automations among
 * them, out of the way.
 */
function renderChannel(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const facts = frame.threads as ThreadsFacts
  const place = openPlace(state, facts)
  const key = placeOpen(state)
  const now = frame.now ?? 0
  const date = frame.date ?? clockOf(frame)
  const sort = sortOf(state, key)
  const top: { text: string; hits: Hit[] }[] = []
  const head = new Row(width, skin, pointer).space()
  head.text(place ? placeName(place) : placeLabel(key, facts.area), skin.you)
  head.right((r) => {
    r.chip(
      '✎ New thread',
      { kind: 'action', name: `${THREADS_ACTIONS.newIn}${key}` },
      'primary',
    ).space()
  })
  top.push(head.build())
  const autos = automationsShown({ threads: { place: key, thread: null } }, frame)
  const model = facts.models?.get(key)
  const owner = ownerShown(facts, place?.owner)
  const about = [
    ...(owner === null ? ['Tade answers'] : []),
    ...(model
      ? [`new threads on ${model.label}${model.account ? ` · ${model.account}` : ''}`]
      : []),
    ...(place && place.projects.length > 0 ? [`links ${place.projects.join(', ')}`] : []),
    ...(autos.length > 0 ? [`${autos.length} automation${autos.length === 1 ? '' : 's'} · a`] : []),
    ...(sort === 'recent' ? [] : [`sorted ${SORT_WORDS[sort]}`]),
    ...(place?.muted ? ['muted'] : []),
  ].join(' · ')
  const second = new Row(width, skin, pointer).space()
  if (owner !== null) {
    // Whose it is, and so who answers in it: pressed to give it to another, but #general never is.
    markOwner(second, owner).space()
    const change: Target = { kind: 'action', name: `${THREADS_ACTIONS.owner}${key}` }
    const said = `${ownerName(owner)} answers`
    if (key === DEFAULT_PLACE) second.text(said, skin.where)
    else
      second.text(`${said} ▾`, pointingIn(pointer.hover, [change]) ? skin.link : skin.where, change)
    if (about !== '') second.text(' · ', skin.hint)
  }
  second.text(shortened(about, Math.max(0, width - second.used - 1)), skin.hint)
  top.push(second.build(), rule(width, skin))
  const foot: { text: string; hits: Hit[] }[] = []
  for (const follow of place?.follows ?? [])
    foot.push(
      new Row(width, skin, pointer)
        .space()
        .text(
          shortened(
            `follows: ${follow.kind}:${follow.match ?? '*'} in ${follow.projects.length > 0 ? follow.projects.join(', ') : 'every project'}`,
            width - 2,
          ),
          skin.hint,
        )
        .build(),
    )
  foot.push(
    new Row(width, skin, pointer)
      .space()
      .text(shortened(LIST_KEYS, width - 2), skin.hint)
      .build(),
  )
  const shown = place === undefined ? [] : placeThreads(place, sort)
  const archived = archivedIn(facts, key)
  const row = (thread: Thread) => threadRow(width, skin, pointer, thread, state, facts, now, date)
  const body: { text: string; hits: Hit[] }[] =
    shown.length === 0
      ? [
          blank(width),
          new Row(width, skin, pointer)
            .space(2)
            .text(
              'No threads here yet. ✎ New thread, or n, starts one: what you send first names it.',
              skin.hint,
            )
            .build(),
        ]
      : tabList(shown.map(row), width)
  if (archived.length > 0) {
    // Archived, one entry at the foot of the list: opened in place, never a second count elsewhere.
    const open = sectionOpen(state, archivedId(key), true)
    const fold: Target = { kind: 'section', section: archivedId(key), quiet: true }
    if (shown.length === 0) body.push(blank(width))
    body.push(
      new Row(width, skin, pointer)
        .space(2)
        .text(
          `${open ? '▾' : '▸'} Archived · ${archived.length}`,
          pointingIn(pointer.hover, [fold]) ? skin.link : skin.hint,
          fold,
        )
        .build(),
    )
    if (open) body.push(...tabList(archived.map(row), width))
  }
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
  const middle = scrolled.map((one) => ({
    text: one.text,
    hits: [rowHit(0, width, wheel), ...one.hits],
  }))
  while (middle.length < room)
    middle.push({ text: ' '.repeat(width), hits: [rowHit(0, width, wheel)] })
  return stack([...top, ...middle, ...foot].slice(0, height))
}

/** The key a draft's model is said under in `ThreadsFacts.models`. */
export const DRAFT_MODEL = 'draft'

/**
 * The open thread (design §10): row 1 its dot, title, channel, how its agent
 * stands and the model chip; row 2 its messages, when it began and where its
 * agent stands; a rule; then the whole conversation read from the foot — a
 * question drawn once as a card, a `─ New ─` rule above what was said since
 * you last looked, and its state word (`◆ running the tests…`) while its agent is in a turn — and the
 * keys under it.
 */
export function renderThread(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  /** Whether the pane has room for the thread's channel beside it. */
  roomy = false,
): Drawn | null {
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) return null
  const key = state.threads.thread
  const thread = key === null ? null : (facts.fold.byKey.get(key) ?? null)
  if (thread === null) return null
  const now = frame.now ?? 0
  const clock = clockOf(frame)
  const cards = new Map((frame.waiting ?? []).map((one) => [one.key, one]))
  const agent = agentWordOf(thread, facts.agents)
  const model = facts.models?.get(thread.key)
  const head = new Row(width, skin, pointer).space()
  const chip = (r: Row) => {
    if (model)
      r.chip(`${model.label}${model.from === 'thread' ? ' •' : ''} ▾`, {
        kind: 'action',
        name: `${THREADS_ACTIONS.model}${thread.key}`,
      }).space()
    r.icon(thread.pinned ? '★' : '☆', {
      kind: 'action',
      name: `${THREADS_ACTIONS.pin}${thread.key}`,
    }).space()
    // A word: no font Tade can count on has `⤢` (`foot.ts`).
    if (roomy)
      r.chip(state.threads.wide === true ? 'beside' : 'wide', {
        kind: 'action',
        name: THREADS_ACTIONS.wide,
      }).space()
  }
  const probe = new Row(width, skin)
  chip(probe)
  const room = () => Math.max(0, width - head.used - probe.used - 2)
  // The way back to its channel, first, as Slack's thread pane says where it is: `‹ # releases`.
  const home = thread.channels[0]
  const back: Target = { kind: 'action', name: THREADS_ACTIONS.back }
  if (home) {
    const where = `‹ ${placeLabel(home, facts.area)}`
    head.text(
      shortened(where, Math.max(6, Math.floor(width / 4))),
      pointingIn(pointer.hover, [back]) ? skin.link : skin.where,
      back,
    )
    head.space(2)
  }
  head.text(
    shortened(printable(thread.title) || thread.key, Math.max(8, Math.floor(width / 2))),
    skin.you,
  )
  const owners = facts.owners?.all
  const owner = ownerShown(facts, facts.owners?.of.get(thread.key))
  if (owner !== null && room() > 6) markOwner(head.space(2), owner)
  if (agent !== null && room() > 6) {
    const word =
      agent === 'working'
        ? `${spinner(now)} working`
        : `${agent === 'stopped' ? '◇' : agent === 'asks you' ? '?' : '◆'} ${agent}`
    head.space(2).text(shortened(word, room()), agentTone(agent, skin))
  }
  head.right(chip)
  // Who answers here, said every time rather than left behind `i` (#108).
  const about: string[] =
    state.threads.info === true ? [] : [`${owner === null ? 'Tade' : ownerName(owner)} answers`]
  if (thread.messages !== null && thread.messages > 0)
    about.push(`${thread.messages} msg${thread.messages === 1 ? '' : 's'}`)
  if (thread.first > 0) about.push(`started ${(frame.date ?? clock)(thread.first)}`)
  if (model?.account) about.push(model.account)
  if (model?.pending) about.push('switches after this turn')
  // The bell, where it is not every reply (`/notify`).
  if (thread.muted) about.push('muted')
  else if (thread.notify === 'asks') about.push('tells you only when it asks')
  if (thread.task) about.push(`task ${thread.task}`)
  for (const subject of thread.subjects) about.push(printable(subject))
  if (thread.channels.length > 1)
    about.push(
      `also in ${thread.channels
        .slice(1)
        .map((one) => placeLabel(one, facts.area))
        .join(', ')}`,
    )
  if (thread.automations > 0) about.push(`⏱ ${thread.automations}`)
  if (thread.autoArchived) about.push('archived for going quiet: anything said brings it back')
  else if (thread.archived) about.push('archived')
  // Who was called here, folded to a count until `i` opens it (`thread-info.ts`).
  const called = thread.agents.length
  if (called > 0 && state.threads.info !== true)
    about.push(`${called} agent${called === 1 ? '' : 's'} · i who`)
  const top = [head.build()]
  if (about.length > 0)
    top.push(
      new Row(width, skin, pointer)
        .space()
        .text(shortened(about.join(' · '), width - 2), skin.hint)
        .build(),
    )
  if (state.threads.info === true)
    top.push(...threadInfoRows(thread, facts, owner, width, skin, pointer))
  top.push(rule(width, skin))
  const keys = [
    new Row(width, skin, pointer)
      .space()
      .text(
        shortened(`${THREAD_KEYS}${owner === null ? 'Tade' : ownerName(owner)}`, width - 2),
        skin.hint,
      )
      .build(),
  ]
  const said = facts.said?.thread === thread.key ? facts.said : null
  const lines = withAgentWords(thread.lines, said?.words ?? [], thread.left > 0)
  const replies = facts.replies?.thread === thread.key ? facts.replies.words : undefined
  const since = state.threads.since
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = []
    if (thread.left > 0)
      rows.push(
        new Row(w, skin, pointer).space().text(`${thread.left} earlier lines`, skin.hint).build(),
      )
    if (lines.length === 0)
      rows.push(new Row(w, skin, pointer).space().text('Nothing said here yet.', skin.hint).build())
    let ruled = false
    const messages = (some: readonly ThreadLine[]) =>
      messageRows(
        some,
        thread,
        w,
        skin,
        pointer,
        clock,
        cards,
        owners,
        replies,
        (line) => isReply(line, thread),
        (line) => {
          // The first thing said since you last looked, under a rule that stays until you leave.
          if (ruled || since === undefined || line.at < since || line.by === 'you') return null
          ruled = true
          const label = '─ New '
          return {
            text: skin.signal(`${label}${'─'.repeat(Math.max(0, w - widthOf(label)))}`),
            hits: [],
          }
        },
      )
    // A long one's middle is a row, pressed or `o`: every line of it, and folded again.
    const folds = foldedLines(lines, state.threads, cards)
    if (folds === 0) rows.push(...messages(lines))
    else {
      const open = state.threads.unfolded === true
      const press: Target = { kind: 'action', name: THREADS_ACTIONS.unfold }
      rows.push(...messages(lines.slice(0, 1)), blank(w))
      rows.push(
        new Row(w, skin, pointer)
          .space()
          .text(
            `${open ? '▾ fold' : '▸'} ${folds} ${open ? '' : 'more '}messages`,
            skin.link,
            press,
          )
          .text('  o', skin.hint)
          .build(),
        blank(w),
        ...messages(lines.slice(open ? 1 : folds + 1)),
      )
    }
    if (said !== null && said.words === null)
      rows.push(
        new Row(w, skin, pointer).space().text('reading what its agent said…', skin.hint).build(),
      )
    // Its state word, as the agent rows say it (`threadDoingOf`): `Running the tests…`.
    if (agent === 'working') {
      const word = facts.doing?.get(thread.key)
      const said =
        word && word !== 'Idle' ? word.charAt(0).toLowerCase() + word.slice(1) : 'working'
      rows.push(
        new Row(w, skin, pointer)
          .space()
          .text(shortened(`${spinner(now)} ${printable(said)}…`, w - 2), skin.busy)
          .build(),
      )
    }
    return rows
  }
  const body = Math.max(1, height - top.length - keys.length)
  // Read from the foot, as a conversation is: the newest line is the point.
  const paged_ = paged(lay, body, width, 'page', state, skin)
  const fill: { text: string; hits: Hit[] }[] = []
  for (let gap = body - paged_.length; gap > 0; gap--) fill.push(blank(width))
  return stack([...top, ...fill, ...paged_, ...keys].slice(0, height))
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

/** The Threads place's pane with a thread open that is no longer there: what to do, in a line. */
export function renderNoThread(width: number, height: number, skin: Skin, pointer: Pointer): Drawn {
  const rows: { text: string; hits: Hit[] }[] = [blank(width), blank(width)]
  const row = new Row(width, skin, pointer).space(2)
  row.text('Choose a thread down the side, or start one: ', skin.hint)
  row.chip('New thread', { kind: 'action', name: THREADS_ACTIONS.newThread }).space(2)
  row.chip('New channel', { kind: 'action', name: THREADS_ACTIONS.newChannel })
  rows.push(row.build())
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
