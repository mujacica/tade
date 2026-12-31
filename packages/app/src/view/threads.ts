import { took } from '@tade/core/call-words'
import {
  type ChannelOwner,
  channelOf,
  DEFAULT_PLACE,
  duration,
  type PlaceView,
  printable,
  TADE,
  type Thread,
  type ThreadAsk,
  type ThreadBy,
  type ThreadLine,
  type Waiting,
  type WaitingInThread,
} from '@tade/core/pure'
import type { AgentWord, CalledState, Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, rowHit, shift, type Target } from '../hits.ts'
import {
  type AgentMark,
  type AppState,
  MARK_TONES,
  newestRead,
  offsetOf,
  sectionOpen,
  spinner,
  type ThreadSort,
} from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { WORTH_MS } from '../talk-times.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { automationsShown } from './automations.ts'
import {
  answererName,
  answersHere,
  calledName,
  happeningIn,
  rootWords,
  saidBy,
  streamRows,
} from './channel-stream.ts'
import {
  dayOf,
  dayRows,
  headOf,
  namesIn,
  resultOf,
  type Speaker,
  speakerOf,
  UNDER_NAME,
  whenOf,
  wordRows,
} from './message.ts'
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
  lastWords,
  SORT_WORDS,
  sortThreads,
  type ThreadAgentWord,
} from './thread-list.ts'

// The Threads place, drawn as Slack draws a workspace. Down the side the channels and nothing
// else: `# name`, a number for the threads you follow with something new and a lit name for the
// rest, `+ Add channel`, archived channels folded into one entry. The main area is the open
// channel as its messages (`channel-stream.ts`), newest at the foot, each with what hangs under
// it, and who answers what you type there. A thread opens beside its channel where the window is
// `BESIDE` columns or wider, and in its place where it is not, `‹ # channel` going back. Sorting
// (`s`) turns the messages into the channel's threads as a list, and automations (`a`) are a key.
// Channels only (Amir, 28 Dec: "Channels only, one default #general"): threads are
// project-agnostic, so no section per project and no project filter.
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
  /** Followed by a thread's key: who answers in it from now on, as a menu. */
  answers: 'threads-answers:',
  /** Followed by a channel's key: who answers the next message there, as a menu. */
  answersNext: 'threads-answers-next:',
  /** Followed by a channel's key: who answers every new thread in it, a setting. */
  answersIn: 'threads-answers-in:',
  /** Followed by a thread's key: ask again what nobody in it could answer. */
  retry: 'threads-retry:',
  /** The open thread's info, shown or put away (`i`): whose it is and the agents it called. */
  info: 'threads-info',
  /** The open thread across the whole pane, or beside its channel again (`w`). */
  wide: 'threads-wide',
  /** The middle of a long thread, opened out or folded (`o`). */
  unfold: 'threads-unfold',
  /** Followed by `thread` or `channel`, or nothing for the one the keys are on: its newest message (`G`). */
  newest: 'threads-newest:',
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
  const said = lastWords(thread, facts.owners?.all)
  const standing = agent === null || agent === 'idle' ? '' : agentShort(agent)
  // One nobody has said anything in is its title alone.
  if (said !== '' || standing !== '')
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
 * it open too) or anything in it is new; numbered only by the threads the person follows with
 * something new, never a 0; dimmed where muted. Before the number, where a thread in it asks you.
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
  const count = place.unreadFollowed > 0 ? String(Math.min(place.unreadFollowed, 99)) : ''
  // The mark alone where the side is too narrow for the words beside a name.
  const asks = place.waiting > 0 ? (width < 26 ? '?' : '? asks you') : ''
  const right = [asks, count].filter(Boolean).join('  ')
  const row = new Row(width, skin, pointer).space(2)
  row.text('#', on ? skin.you : skin.hint, target).space()
  row.text(
    shortened(printable(place.name), Math.max(4, width - Math.max(10, widthOf(right) + 6))),
    on || loud ? skin.you : lit ? skin.link : place.muted ? skin.hint : skin.tab,
    target,
  )
  row.right((r) => {
    // Threads with something said since you looked, never lines, and never a 0.
    if (asks) r.text(asks, skin.waiting, target).space(count ? 2 : 1)
    if (count) r.text(count, skin.signal, target).space()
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

/** How a channel is ordered on this face: its messages as sent unless somebody chose otherwise. */
export function sortOf(state: Pick<AppState, 'threads'>, channel: string): ThreadSort {
  return state.threads.sorts?.[channel] ?? 'sent'
}

/**
 * A channel's threads in the order it draws them: its messages as sent, or every live thread in
 * the order chosen, the pinned first.
 */
export function placeThreads(place: PlaceView, sort: ThreadSort = 'sent'): Thread[] {
  const sorted = sortThreads(place.threads, sort)
  // A pin moves no message: its channel shows them in the order they were sent.
  if (sort === 'sent') return sorted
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
  // Its messages are read from the newest, at the foot; a list from its first.
  const newest = place !== undefined && sortOf(state, place.key) === 'sent'
  if (by === 0) {
    // Lit beside the channel's line, or not drawn at all where the window is narrow: entered.
    if (at !== -1) return state.threads.line === 'channel' ? action(all[at]) : null
    return action(newest ? all.at(-1) : all[0])
  }
  if (unread) {
    const start = at === -1 ? (by === 1 ? -1 : all.length) : at
    for (let i = start + by; i >= 0 && i < all.length; i += by) {
      const one = all[i] as Thread
      if (one.unread > 0 && !one.muted) return action(one)
    }
    return null
  }
  return action(at === -1 ? (by === 1 && !newest ? all[0] : all.at(-1)) : all[at + by])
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
    const unread = facts.area.channels.reduce((sum, one) => sum + one.unreadFollowed, 0)
    if (unread > 0) row.space().badge(String(Math.min(unread, 99)))
  }
  row.right((r) => {
    r.chip('/ search', { kind: 'action', name: THREADS_ACTIONS.search }).space()
  })
  return [row.build(), blank(width)]
}

/** Who a line is by, as the thread says it. */
const BY_WORDS: Readonly<Record<ThreadBy, string>> = {
  you: 'You',
  orchestrator: 'Tade',
  agent: 'agent',
  tade: 'Tade',
  watch: 'watch',
  device: 'You',
}

/**
 * Who said a line, in a few columns: the orchestrator or Tade, the person, or an agent by its
 * name where one is known — `c10dd852`, `fix-login` — never a bare `agent` beside another's.
 */
function byWords(line: ThreadLine, thread: Pick<Thread, 'task' | 'key'>): string {
  if (line.by !== 'agent') return BY_WORDS[line.by]
  const task = line.from ?? line.task ?? thread.task ?? ownAgentOf(thread.key)
  if (!task) return BY_WORDS.agent
  return shortened(printable(task.slice(task.indexOf('/') + 1)), 24)
}

/** A topic's own agent, `here/<id>`, read off its key. */
const ownAgentOf = (key: string): string | null =>
  key.startsWith('topic:') ? `here/${key.slice('topic:'.length)}` : null

/** Who a line in a thread is by, with their mark: an automation by its thread's title. */
function speakerIn(line: ThreadLine, thread: Thread, owners: readonly ChannelOwner[]): Speaker {
  const id = line.owner ?? (line.by === 'orchestrator' ? line.from : undefined)
  const theirs = id === undefined ? undefined : owners.find((one) => one.id === id)
  const name =
    line.by === 'watch' && thread.title
      ? shortened(printable(thread.title), 32)
      : theirs
        ? printable(theirs.name)
        : byWords(line, thread)
  return speakerOf(line, thread, name, owners)
}

/** How long one author's messages may run on under one head, as a chat client groups them. */
export const GROUPED_MS = 5 * 60_000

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

/** Whose a line is, as its head says it: Tade's notices and its orchestrator's words are both Tade's. */
function authorOf(line: ThreadLine): string {
  if (line.by === 'you' || line.by === 'device') return 'you'
  if (line.by === 'tade' || line.by === 'orchestrator') return line.owner ?? line.from ?? TADE
  return `${line.by}:${line.from ?? line.task ?? ''}`
}

/** Work made in a thread is its card (`jobRows`), which is under nobody's head. */
const isJob = (line: ThreadLine): boolean => line.type === 'conversation_attached' && !!line.task

/**
 * Whether a line goes on under the one before's head (`GROUPED_MS`): the same author's, neither
 * of them a card, said within five minutes, as away and the app group them.
 */
export function continues(line: ThreadLine, before: ThreadLine | null): boolean {
  return (
    before !== null &&
    authorOf(before) === authorOf(line) &&
    line.kind !== 'card' &&
    before.kind !== 'card' &&
    !isJob(line) &&
    !isJob(before) &&
    line.asked === undefined &&
    line.at - before.at < GROUPED_MS
  )
}

/**
 * One line of a thread, as a chat client draws a message (Kenan, 30 Dec: "fali i separacija
 * poruka"): its author's mark, name and time on a head row of its own, then its words under it —
 * an agent's or Tade's as markdown, its paragraphs and lists with their gaps; the person's as they
 * typed them, line breaks kept — and **all** of them, never cut. A line that `continues` the one
 * before goes on under that head. A notice is a message too, its words quiet, or behind a bar in
 * its colour where it says how something ended. A question still open is drawn **once**, behind a violet bar with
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
  owners: readonly ChannelOwner[] = [],
  more: {
    /** The thread file's words by line, for a reply the journal keeps only by number. */
    replies?: ReadonlyMap<number, string> | null
    /** It goes on under the line before's head (`continues`). */
    continued?: boolean
    /** What the work made here is doing now, for its card. */
    facts?: ThreadsFacts
    now?: number
  } = {},
): { text: string; hits: Hit[] }[] {
  const who = speakerIn(line, thread, owners)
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
  const head = () => headOf(new Row(width, skin, pointer).space(), who, clock(line.at)).build()
  if (isJob(line) && line.task)
    return jobRows(line.task, line.at, width, skin, pointer, more.facts, more.now ?? 0)
  if (card !== undefined) return [head(), ...cardRows(card, width, skin, pointer, UNDER_NAME)]
  if (more.continued !== true) out.push(head())
  if (line.kind !== 'said') {
    // A notice, or a question no longer open: its words, never a second card.
    const words = printable(line.kind === 'card' ? `asked you in the Inbox: ${says}` : says)
    const result = resultOf(line)
    const room = Math.max(8, width - UNDER_NAME - (result === null ? 0 : 2) - 1)
    for (const text of wrapWords(words, room)) {
      const row = new Row(width, skin, pointer).space(UNDER_NAME)
      if (result !== null) row.text('▌ ', skin[result])
      out.push(row.text(text, result === null ? skin.hint : undefined).build())
    }
  } else {
    // Under the name, in from its mark: the words are the message's own block.
    const room = Math.max(8, width - UNDER_NAME - 1)
    const typed = line.by === 'you' || line.by === 'device'
    const names = namesIn(line, thread, (id) => calledName(id, more.facts ?? null))
    for (const text of wordRows(says, typed, room, names, skin))
      out.push(new Row(width, skin, pointer).space(UNDER_NAME).text(text).build())
  }
  // A line about another task than the thread's own: which.
  if (line.task && line.task !== thread.task && line.kind === 'notice') {
    out.push(
      new Row(width, skin, pointer)
        .space(UNDER_NAME)
        .text(shortened(printable(line.task), width - UNDER_NAME - 1), skin.where)
        .build(),
    )
  }
  return out
}

/**
 * A thread's lines as rows (the Threads place): each by
 * `lineRows`, with a row of room between one message and the next, and the same author's run
 * under one head. `before` is said before a line — a day begun, NEW.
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
  before: (line: ThreadLine) => { text: string; hits: Hit[] }[] | null = () => null,
  /** What each piece of work made here is doing now, for its card, and the moment it is. */
  beside: { facts?: ThreadsFacts; now?: number } = {},
): { text: string; hits: Hit[] }[] {
  const rows: { text: string; hits: Hit[] }[] = []
  let previous: ThreadLine | null = null
  for (const line of lines) {
    const rule = before(line)
    const continued = rule === null && continues(line, previous)
    if (previous !== null && !continued) rows.push(blank(width))
    if (rule !== null) rows.push(...rule)
    rows.push(
      ...lineRows(line, thread, width, skin, pointer, clock, cards, owners, {
        replies,
        continued,
        ...beside,
      }),
    )
    previous = line
  }
  return rows
}

/** How an agent's state is said on its card, by its mark: the agent rows' words. */
const JOB_WORDS: Readonly<Record<CalledState, string>> = {
  working: 'working',
  idle: 'idle',
  'needs-you': '? asks you',
  failed: '✗ failed',
  done: '✓ done',
  stopped: 'stopped',
  parked: 'parked',
  gone: 'gone',
  unknown: 'starting',
}

/**
 * Work made in a thread, drawn once as a card however much it does: its name, how it stands and
 * what it is doing now, what it runs on and for how long. Pressed, it opens the agent, whose whole
 * conversation is its own.
 */
function jobRows(
  task: string,
  at: number,
  width: number,
  skin: Skin,
  pointer: Pointer,
  facts: ThreadsFacts | undefined,
  now: number,
): { text: string; hits: Hit[] }[] {
  const go: Target = { kind: 'action', name: `show-agent:${task}` }
  const lit = pointingIn(pointer.hover, [go])
  const inner = Math.max(16, width - UNDER_NAME - 3)
  const state = facts?.called?.get(task) ?? 'unknown'
  const job = facts?.jobs?.get(task)
  const name = shortened(calledName(task, facts ?? null), inner - 6)
  const edge = lit ? skin.link : skin.chrome
  const top = new Row(width, skin, pointer)
    .space(UNDER_NAME)
    .text('┌ ', edge, go)
    .text(name, skin.you, go)
    .text(` ${'─'.repeat(Math.max(0, inner - widthOf(name) - 4))}┐`, edge, go)
  const words = JOB_WORDS[state]
  const tone =
    state === 'gone' || state === 'unknown' ? skin.hint : skin[MARK_TONES[state as AgentMark]]
  const middle = new Row(width, skin, pointer).space(UNDER_NAME).text('│ ', edge, go)
  middle.text(state === 'working' ? `${spinner(now)} ${words}` : words, tone, go)
  const rest = [
    state === 'working' ? job?.doing : null,
    job?.title && printable(job.title) !== name ? printable(job.title) : null,
    job?.model,
    now > at ? duration(now - at) : null,
  ].filter((one): one is string => typeof one === 'string' && one !== '')
  const room = inner - (middle.used - UNDER_NAME) - 5
  if (rest.length > 0 && room > 4)
    middle.text(` · ${shortened(printable(rest.join(' · ')), room)}`, skin.hint, go)
  middle.space(Math.max(0, inner + UNDER_NAME - 1 - middle.used)).text('│', edge, go)
  const foot = new Row(width, skin, pointer)
    .space(UNDER_NAME)
    .text(`└${'─'.repeat(Math.max(0, inner - 2))}┘`, edge, go)
  return [top.build(), middle.build(), foot.build()]
}

/**
 * What a thread waits for, at its foot: who is thinking, what they are on before it, or that
 * nobody could answer, with Try again.
 */
function askRows(
  thread: Thread,
  facts: ThreadsFacts,
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
): { text: string; hits: Hit[] }[] {
  const row = () => new Row(width, skin, pointer).space()
  const said = (one: ThreadAsk): string => {
    const who = calledName(one.to, facts)
    const ahead = facts.ahead?.get(one.seq) ?? 0
    return ahead > 0
      ? `${who} is on something else · ${ahead} ahead`
      : `${spinner(now)} ${who} is thinking`
  }
  const out = thread.asks
    .filter((one) => one.failed === undefined)
    // Its own agent says what it is doing in its own words, just below.
    .filter((one) => !(one.to.startsWith('here/') && facts.agents?.get(thread.key) === 'working'))
    .map((one) =>
      row()
        .text(shortened(said(one), width - 2), skin.busy)
        .build(),
    )
  if (thread.asks.some((one) => one.failed !== undefined))
    out.push(
      row()
        .chip('Try again', { kind: 'action', name: `${THREADS_ACTIONS.retry}${thread.key}` })
        .build(),
    )
  return out
}

/**
 * A question still open, drawn once in its thread under who asked it: a
 * bar in the colour of what waits on you, the question, its numbered answers — the recommended one lit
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
  const line = () => new Row(width, skin, pointer).space(indent).text('▌ ', skin.waiting)
  const out: { text: string; hits: Hit[] }[] = []
  wrapWords(printable(card.says), inner - 2).forEach((text, i) => {
    out.push(
      line()
        .text(i === 0 ? '? ' : '  ', skin.waiting)
        .text(text, skin.you)
        .build(),
    )
  })
  // The answers across, a row each where they do not fit.
  let row = line()
  let any = false
  card.options.forEach((said, n) => {
    const one = printable(said)
    if (any && row.used + widthOf(one) + 9 > width) {
      out.push(row.build())
      row = line()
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
    line()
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
  'j/k move · enter open · J/K unread · [ ] channel · n message · s sort · a automations · / search'
/** The same, in half the room. */
const HALF_KEYS = 'j/k · enter · J/K unread · n message · s sort · / search'
const THREAD_KEYS =
  'b close · w wide · n message the channel · i about · p pin · m mute · f follow · r rename · ⌫ archive'

/** How wide the window is where a thread is drawn beside its channel rather than in its place. */
export const BESIDE = 140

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

/** Whether a window this wide draws the open thread beside its channel: not where it was widened (`w`). */
export const besideIn = (width: number, threads: Pick<AppState['threads'], 'wide'>): boolean =>
  width >= BESIDE && threads.wide !== true

/**
 * The Threads place's pane: the open channel, its Automations (`a`), or a thread — beside its
 * channel where there is room, in its place where there is not. A message just sent is the
 * channel's to go on from (`threads.line`), so a narrow window stays on the channel.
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
  if (state.threads.automations === true) return right(width, height)
  const channel = (w: number) => renderChannel(state, frame, w, height, skin, pointer)
  if (state.threads.thread === null) return channel(width)
  if (!besideIn(frame.width, state.threads))
    return state.threads.line === 'channel' ? channel(width) : right(width, height)
  const first = Math.floor((width - 1) / 2)
  const [a, b] = [channel(first), right(width - first - 1, height)]
  const edge = skin.chrome('│')
  return {
    rows: a.rows.map((row, i) => `${row}${edge}${b.rows[i] ?? ''}`),
    hits: [...a.hits, ...shift(b.hits, 0, first + 1)],
  }
}

/** A rule across, under a head. */
function rule(width: number, skin: Skin): { text: string; hits: Hit[] } {
  return { text: skin.chrome('─'.repeat(Math.max(0, width))), hits: [] }
}

/**
 * The open channel, as Slack's: its name and who answers there; its messages, newest at the foot,
 * each with what hangs under it — or its threads as a list, where somebody sorted it — with
 * Archived one entry above them; and the keys.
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
  const owner = ownerShown(facts, place?.owner)
  const pressed = (row: Row, text: string, name: string) => {
    const target: Target = { kind: 'action', name }
    row.text(text, pointingIn(pointer.hover, [target]) ? skin.link : skin.where, target)
  }
  const { who, name } = answersHere({ threads: { ...state.threads, draft: undefined } }, facts, key)
  const head = new Row(width, skin, pointer).space()
  head.text(place ? placeName(place) : placeLabel(key, facts.area), skin.you)
  if (!owner?.gone)
    pressed(
      head.space(2),
      `${name} ${who === 'nobody' ? 'answers: notes' : 'answers'} ▾`,
      `${THREADS_ACTIONS.answersIn}${key}`,
    )
  head.right((r) => {
    // Whose it is, pressed to give it to another, which #general never is.
    if (owner !== null) {
      markOwner(r, owner).space()
      if (key === DEFAULT_PLACE || owner.gone) r.text(ownerName(owner), skin.where)
      else pressed(r, `${ownerName(owner)} ▾`, `${THREADS_ACTIONS.owner}${key}`)
      r.space()
    }
  })
  top.push(head.build())
  const autos = automationsShown({ threads: { place: key, thread: null } }, frame)
  const model = facts.models?.get(key)
  const about = [
    ...(who === 'agent' && model
      ? [`on ${model.label}${model.account ? ` · ${model.account}` : ''}`]
      : []),
    ...(place && place.projects.length > 0 ? [`links ${place.projects.join(', ')}`] : []),
    ...(autos.length > 0 ? [`${autos.length} automation${autos.length === 1 ? '' : 's'} · a`] : []),
    ...(sort === 'sent' ? [] : [`sorted ${SORT_WORDS[sort]} · s`]),
    ...(place?.muted ? ['muted'] : []),
  ].join(' · ')
  if (about !== '')
    top.push(
      new Row(width, skin, pointer)
        .space()
        .text(shortened(about, width - 2), skin.hint)
        .build(),
    )
  top.push(rule(width, skin))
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
  const shown = place === undefined ? [] : placeThreads(place, sort)
  const archived = archivedIn(facts, key)
  const row = (w: number) => (thread: Thread) =>
    threadRow(w, skin, pointer, thread, state, facts, now, date)
  const room = Math.max(1, height - top.length - foot.length - 1)
  // The Archived entry: above the messages, being older; at a list's foot. Opened in place.
  const old = (w: number): { text: string; hits: Hit[] }[] => {
    if (archived.length === 0) return []
    const open = sectionOpen(state, archivedId(key), true)
    const fold: Target = { kind: 'section', section: archivedId(key), quiet: true }
    const entry = new Row(w, skin, pointer)
      .space(2)
      .text(
        `${open ? '▾' : '▸'} Archived · ${archived.length}`,
        pointingIn(pointer.hover, [fold]) ? skin.link : skin.hint,
        fold,
      )
      .build()
    return [blank(w), entry, ...(open ? tabList(archived.map(row(w)), w) : [blank(w)])]
  }
  let placed = new Map<string, number>()
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    if (shown.length === 0)
      return [
        ...old(w),
        blank(w),
        new Row(w, skin, pointer).space().text('Start the first thread', skin.you).build(),
        new Row(w, skin, pointer)
          .space()
          .text(
            shortened(
              `Write in ${placeLabel(key, facts.area)}. The answer comes in a thread under it.`,
              w - 2,
            ),
            skin.hint,
          )
          .build(),
      ]
    if (sort !== 'sent') return [...tabList(shown.map(row(w)), w), ...old(w)]
    const before = old(w)
    const stream = streamRows(shown, w, state, facts, skin, pointer, now, clockOf(frame), date)
    placed = new Map([...stream.at].map(([thread, at]) => [thread, at + before.length]))
    return [...before, ...stream.rows]
  }
  // Laid again a column narrower where it scrolls, so nothing is under its bar.
  const whole = lay(width)
  const body = whole.length > room ? lay(width - 1) : whole
  let offset = offsetOf(state, 'list', body.length, room)
  // Round the thread just opened, until somebody scrolls.
  const at = state.threads.reveal ? placed.get(state.threads.thread ?? '') : undefined
  if (at !== undefined && body.length > room)
    offset = Math.max(
      0,
      Math.min(body.length - room, Math.max(at + 6 - room, Math.min(offset, at))),
    )
  // Its newest message, which leaving the foot counts from.
  const roots = sort === 'sent' ? shown.flatMap((one) => (one.root === null ? [] : [one.root])) : []
  const end = roots.at(-1)?.at
  const wheel: Target = { kind: 'scroll', area: 'list' }
  const under = (one: { text: string; hits: Hit[] }) => ({
    text: one.text,
    hits: [rowHit(0, width, wheel), ...one.hits],
  })
  const middle = (
    body.length > room
      ? barBeside(
          body.slice(offset, offset + room),
          { total: body.length, shown: room, offset, rows: room },
          'list',
          width - 1,
          state,
          skin,
          { ...(at === undefined ? {} : { at: offset }), ...(end === undefined ? {} : { end }) },
        )
      : body
  ).map(under)
  // A few messages stand at the foot, where the line you type them on is.
  const gap = Array.from({ length: room - middle.length }, () => under(blank(width)))
  const filled = sort === 'sent' ? [...gap, ...middle] : [...middle, ...gap]
  // Something new above what is in view: how much, and a press to the nearest of it.
  const above = shown.filter(
    (one) => one.unread > 0 && !one.muted && (placed.get(one.key) ?? offset) < offset,
  )
  const nearest = above.at(-1)
  if (nearest !== undefined && filled.length > 0) {
    const go: Target = { kind: 'action', name: `${THREADS_ACTIONS.thread}${nearest.key}` }
    filled[0] = new Row(width, skin, pointer)
      .space(2)
      .text(`↑ ${above.length} unread`, skin.signal, go)
      .build()
  }
  const keys = widthOf(LIST_KEYS) > width - 2 ? HALF_KEYS : LIST_KEYS
  const down: Down | null =
    sort === 'sent' && offset < body.length - room
      ? { which: 'channel', fresh: cameSince(roots, newestRead(state, 'list')) }
      : null
  return stack(
    [...top, ...filled, ...foot, keysRow(keys, down, width, skin, pointer)].slice(0, height),
  )
}

/** The way back to a conversation's newest message: whose, and how many came since its foot was left. */
interface Down {
  which: 'channel' | 'thread'
  fresh: number
}

/** How many of these somebody else said after `read`: your own are never news to you. */
function cameSince(lines: readonly ThreadLine[], read: number | undefined): number {
  if (read === undefined) return 0
  return lines.filter((line) => line.at > read && line.by !== 'you' && line.by !== 'device').length
}

/**
 * The keys under a conversation, and at their right the way to its newest message once scrolled
 * off it: `↓ newest`, or `↓ 3 new` in amber once something came.
 */
function keysRow(
  keys: string,
  down: Down | null,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] } {
  const room = width - 2 - (down === null ? 0 : 14)
  const row = new Row(width, skin, pointer).space().text(shortened(keys, room), skin.hint)
  if (down !== null)
    row.right((r) =>
      r
        .chip(
          down.fresh > 0 ? `↓ ${Math.min(down.fresh, 99)} new` : '↓ newest',
          { kind: 'action', name: `${THREADS_ACTIONS.newest}${down.which}` },
          down.fresh > 0 ? 'primary' : 'rest',
        )
        .text(' G', skin.hint)
        .space(),
    )
  return row.build()
}

/** The key the next message's model is said under in `ThreadsFacts.models`. */
export const DRAFT_MODEL = 'draft'

/**
 * The open thread, as Slack's thread pane: its head says only that it is a thread and in which
 * channel; then its first message, across the pane; a row between two lines with how many replies,
 * what is happening and what its agent runs on; and the replies, drawn as a channel draws its
 * messages, read from the foot. What it is called, its pin, following and muting, who answers,
 * when it began and who is in it are its info (`i`, `⋯`).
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
  const now = frame.now ?? 0
  // Beside its channel it is closed; in its place it goes back to it.
  const beside = besideIn(frame.width, state.threads)
  const clock = clockOf(frame)
  const cards = new Map((frame.waiting ?? []).map((one) => [one.key, one]))
  const agent = agentWordOf(thread, facts.agents)
  const _model = facts.models?.get(thread.key)
  const owners = facts.owners?.all
  const owner = ownerShown(facts, facts.owners?.of.get(thread.key))
  const head = new Row(width, skin, pointer).space()
  // The way back to its channel, first, where it stands in its place.
  if (!beside) {
    const back: Target = { kind: 'action', name: THREADS_ACTIONS.back }
    head.text('‹ ', pointingIn(pointer.hover, [back]) ? skin.link : skin.where, back)
  }
  head.text('Thread', skin.you).space(2)
  const home = thread.channels[0]
  if (home)
    head.text(
      shortened(placeLabel(home, facts.area), Math.max(6, width - head.used - 18)),
      skin.hint,
    )
  if (owner !== null) markOwner(head.space(2), owner)
  head.right((r) => {
    r.icon('⋯', { kind: 'action', name: THREADS_ACTIONS.info })
    // A word: no font Tade can count on has `⤢` (`foot.ts`).
    if (frame.width >= BESIDE)
      r.space().chip(beside ? 'wide' : 'beside', { kind: 'action', name: THREADS_ACTIONS.wide })
    if (beside) r.space().icon('×', { kind: 'action', name: THREADS_ACTIONS.back })
  })
  const top = [head.build()]
  if (state.threads.info === true)
    top.push(
      ...aboutRows(thread, facts, owner, width, skin, pointer, frame.date ?? clock),
      ...threadInfoRows(thread, facts, owner, width, skin, pointer),
    )
  top.push(rule(width, skin))
  const said = facts.said?.thread === thread.key ? facts.said : null
  const { root } = thread
  const rest = withAgentWords(thread.lines, said?.words ?? [], thread.left > 0).filter(
    (line) => root === null || line.seq !== root.seq,
  )
  const lines = root === null ? rest : [root, ...rest]
  const replies = facts.replies?.thread === thread.key ? facts.replies.words : undefined
  const since = state.threads.since
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = []
    if (root !== null)
      rows.push(...firstRows(root, thread, facts, w, skin, pointer, now, clock, frame))
    rows.push(...repliesRow(thread, facts, owner, agent, w, skin, pointer, now), blank(w))
    if (thread.left > 0)
      rows.push(
        new Row(w, skin, pointer).space().text(`${thread.left} earlier lines`, skin.hint).build(),
        blank(w),
      )
    let ruled = false
    let day = root === null || frame.date === undefined ? '' : dayOf(root.at, now, frame.date)
    const before = (line: ThreadLine): { text: string; hits: Hit[] }[] | null => {
      // A reply says its time alone, so a day after the first message's is said where it begins.
      const on = frame.date === undefined ? '' : dayOf(line.at, now, frame.date)
      const begun = on === day ? null : on
      day = on
      // The first thing said since you last looked, marked until you leave.
      const fresh = !ruled && since !== undefined && line.at >= since && line.by !== 'you'
      if (fresh) ruled = true
      return begun === null && !fresh ? null : dayRows(begun, fresh, w, skin)
    }
    const messages = (some: readonly ThreadLine[]) =>
      messageRows(some, thread, w, skin, pointer, clock, cards, owners, replies, before, {
        facts,
        now,
      })
    // A long one's middle is a row, pressed or `o`: every line of it, and folded again.
    const folds = root === null ? 0 : foldedLines(lines, state.threads, cards)
    if (folds === 0) rows.push(...messages(rest))
    else {
      const open = state.threads.unfolded === true
      const press: Target = { kind: 'action', name: THREADS_ACTIONS.unfold }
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
        ...messages(open ? rest : rest.slice(folds)),
      )
    }
    if (said !== null && said.words === null)
      rows.push(
        new Row(w, skin, pointer).space().text('reading what its agent said…', skin.hint).build(),
      )
    const waits = askRows(thread, facts, w, skin, pointer, now)
    if (waits.length > 0) rows.push(blank(w), ...waits)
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
  const body = Math.max(1, height - top.length - 1)
  // Read from the foot, as a conversation is: the newest line is the point.
  const paged_ = paged(lay, body, width, 'page', state, skin, lines.at(-1)?.at)
  const fill: { text: string; hits: Hit[] }[] = []
  for (let gap = body - paged_.length; gap > 0; gap--) fill.push(blank(width))
  const bar = paged_.flatMap((row) => row.hits).find((hit) => hit.target.kind === 'scrollbar')
  const reach = bar?.target.kind === 'scrollbar' ? bar.target : null
  const off =
    reach !== null && offsetOf(state, 'page', reach.total, reach.shown) < reach.total - reach.shown
  const keys = keysRow(
    THREAD_KEYS,
    off ? { which: 'thread', fresh: cameSince(lines, newestRead(state, 'page')) } : null,
    width,
    skin,
    pointer,
  )
  // A short thread is read from its head, as a first message with its replies under it.
  return stack([...top, ...paged_, ...fill, keys].slice(0, height))
}

/** A thread's first message: who, and when with its day; then its words, across the pane. */
function firstRows(
  root: ThreadLine,
  thread: Thread,
  facts: ThreadsFacts,
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
  clock: (at: number) => string,
  frame: Pick<Frame, 'date'>,
): { text: string; hits: Hit[] }[] {
  const row = () => new Row(width, skin, pointer).space()
  const out = [
    headOf(row(), saidBy(root, thread, facts), whenOf(root.at, now, clock, frame.date)).build(),
  ]
  const typed = root.by === 'you' || root.by === 'device'
  const names = namesIn(root, thread, (id) => calledName(id, facts))
  const result = resultOf(root)
  const room = Math.max(8, width - 2 - (result === null ? 0 : 2))
  for (const text of wordRows(rootWords(root, thread, facts), typed, room, names, skin)) {
    const words = row()
    if (result !== null) words.text('▌ ', skin[result])
    out.push(words.text(text).build())
  }
  const files = root.files?.length ?? 0
  if (files > 0)
    out.push(
      row()
        .text(`▣ ${files} file${files === 1 ? '' : 's'}`, skin.hint)
        .build(),
    )
  return out
}

/**
 * Between two lines: how many replies and what is happening, and at the right what its own agent
 * runs on. Nothing at all, lines included, where it would say none of them.
 */
function repliesRow(
  thread: Thread,
  facts: ThreadsFacts,
  owner: OwnerShown | null,
  agent: ThreadAgentWord,
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
): { text: string; hits: Hit[] }[] {
  const model = facts.models?.get(thread.key)
  const actions = (r: Row) => {
    // What its own agent runs on, where that is who answers: the orchestrator's model is its own.
    if (model && thread.with === 'agent')
      r.chip(`${model.label}${model.from === 'thread' ? ' •' : ''} ▾`, {
        kind: 'action',
        name: `${THREADS_ACTIONS.model}${thread.key}`,
      }).space()
  }
  const probe = new Row(width, skin)
  actions(probe)
  const row = new Row(width, skin, pointer).space()
  const replies = thread.replies ?? 0
  if (replies > 0) row.text(`${replies} ${replies === 1 ? 'reply' : 'replies'}`, skin.you).space(2)
  const happening = happeningIn(thread, facts, now, skin, false)
  const [word, tone] = owner?.gone
    ? ['nobody answers', skin.waiting]
    : happening !== null
      ? [happening.text, happening.tone]
      : agent === 'working'
        ? [`${spinner(now)} working`, skin.busy]
        : thread.archived
          ? ['archived', skin.hint]
          : agent !== null
            ? [
                `${agent === 'stopped' ? '◇' : agent === 'asks you' ? '?' : '◆'} ${agent}`,
                agentTone(agent, skin),
              ]
            : ['', skin.hint]
  if (replies === 0 && word === '' && probe.used === 0) return []
  const room = width - row.used - probe.used - 2
  if (word !== '' && room > 3) row.text(shortened(word, room), tone)
  row.right(actions)
  return [rule(width, skin), row.build(), rule(width, skin)]
}

/** The top of a thread's info: what it is called, who answers in it, pressed to change it, what is done to it, and the rest. */
function aboutRows(
  thread: Thread,
  facts: ThreadsFacts,
  owner: OwnerShown | null,
  width: number,
  skin: Skin,
  pointer: Pointer,
  date: (at: number) => string,
): { text: string; hits: Hit[] }[] {
  const model = facts.models?.get(thread.key)
  const about: string[] = []
  if (thread.messages !== null && thread.messages > 0)
    about.push(`${thread.messages} msg${thread.messages === 1 ? '' : 's'}`)
  if (thread.first > 0) about.push(`started ${date(thread.first)}`)
  if (model?.account && thread.with === 'agent') about.push(model.account)
  if (model?.pending) about.push('switches after this turn')
  // The bell, where it is not every reply (`/notify`).
  if (thread.muted) about.push('muted')
  else if (thread.notify === 'asks') about.push('tells you only when it asks')
  if (thread.task && thread.kind === 'task') about.push(`task ${thread.task}`)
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
  const row = () => new Row(width, skin, pointer).space()
  const out = [
    row()
      .text(shortened(printable(thread.title) || thread.key, width - 2), skin.you)
      .build(),
  ]
  const second = row()
  if (owner?.gone) second.text(shortened(ownerName(owner), width - 2), skin.waiting)
  else {
    const change: Target = { kind: 'action', name: `${THREADS_ACTIONS.answers}${thread.key}` }
    const answers = `${answererName(thread.with, facts.owners?.of.get(thread.key) ?? TADE, facts)} answers`
    second.text(
      `${shortened(answers, Math.max(8, width - 6))} ▾`,
      pointingIn(pointer.hover, [change]) ? skin.link : skin.where,
      change,
    )
  }
  out.push(second.build())
  // What is done to it, each beside the key that does the same.
  const acts = row()
  const does = (label: string, name: string, key: string) =>
    acts
      .chip(label, { kind: 'action', name: `${name}${thread.key}` })
      .text(` ${key}`, skin.hint)
      .space(2)
  does(thread.pinned ? '★ unpin' : '☆ pin', THREADS_ACTIONS.pin, 'p')
  does(thread.followed ? 'unfollow' : 'follow', THREADS_ACTIONS.follow, 'f')
  does(thread.muted ? 'unmute' : 'mute', THREADS_ACTIONS.mute, 'm')
  out.push(acts.build())
  for (const text of about.length === 0 ? [] : wrapWords(about.join(' · '), width - 2))
    out.push(row().text(text, skin.hint).build())
  return out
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
  row.text('That thread is not here any more. ', skin.hint)
  row.chip('New channel', { kind: 'action', name: THREADS_ACTIONS.newChannel })
  rows.push(row.build())
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
