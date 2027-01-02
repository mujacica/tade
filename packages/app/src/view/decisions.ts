import {
  ANSWERED_DAY_WORDS,
  ANSWERED_DAYS,
  type Answered,
  answeredDay,
  CAPPED_KEY,
  dismissable,
  documentOf,
  isPage,
  isReminder,
  LATER_CHOICES,
  LATER_WORDS,
  LEFTOVERS_KEY,
  moreFolds,
  printable,
  printableLines,
  setChangeSays,
  TICK_IT_OFF,
  WAITING_GROUP_WORDS,
  WAITING_GROUPS,
  type Waiting,
  waitingCounts,
} from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, pointingIn, sameTarget, shift, type Target } from '../hits.ts'
import { INBOX_KEYS } from '../keys.ts'
import { DEFAULTS } from '../layout.ts'
import { type AppState, initialState } from '../model.ts'
import type { Band, Look, Skin } from '../skin.ts'
import { isAskedThere, itemThere, refOf } from '../there.ts'
import { blank, type Drawn, fit, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { countedThere } from './machine-view.ts'
import { type ListItem, paged, type Section, TAB_EDGES, tabbed, tabList } from './rows.ts'
import { shortened, wrapWords } from './text.ts'
import { threadLinkWords } from './threads.ts'

// DECISIONS: what waits on somebody, down the side in place of the agents, and
// the one chosen drawn in the main pane with its answers on it.
//
// The list is `@tade/core`'s `waitingItems`, handed in the frame: this file
// decides nothing about what waits, only how it looks — so the window, the
// away view and a place's badge cannot disagree about it.
//
// Pure, like every region: no `node:` import, no clock read (the frame's `now`).

/**
 * What the card's answer box does with the person's own words for an item,
 * by its key: a question put with `tade_ask` and a document are `answer`ed by
 * them, as a pressed option is; anything else is `hand`ed to Tade with them,
 * said as the person's own line.
 */
export function wordsFor(key: string): 'answer' | 'hand' {
  return key.startsWith('asked:') || key.startsWith('doc:') || isAskedThere(key) ? 'answer' : 'hand'
}

/** What the answer box says while nothing is typed in it, by what its words do. */
export const BOX_SAYS = {
  answer: 'Answer in your own words…',
  hand: 'Tell Tade what to do about it…',
} as const

/** The columns the card's answer box is drawn in, for a card this wide: its editor is drawn at it. */
export function boxWidth(card: number): number {
  return Math.max(4, card - 6)
}

/**
 * How a main pane this wide is shared between the card and UP NEXT, which
 * wants `next` columns (dragged, else as wide as the Inbox list: `Layout.nextWidth`).
 * UP NEXT is given what it wants between `NEXT_LEAST` and what leaves the card
 * `CARD_LEAST`, and the card the rest; with no room for both, UP NEXT goes
 * under the card (`next: 0`). `card` is the columns the card has, `drawn` the
 * ones it is drawn in (`CARD_MOST`), the rest of `card` blank.
 */
export function decisionColumns(
  pane: number,
  next: number,
): { card: number; drawn: number; next: number } {
  if (pane - 1 - NEXT_LEAST < CARD_LEAST) {
    return { card: pane, drawn: Math.min(pane, CARD_MOST), next: 0 }
  }
  const beside = Math.min(Math.max(next, NEXT_LEAST), pane - 1 - CARD_LEAST)
  const card = pane - 1 - beside
  return { card, drawn: Math.min(card, CARD_MOST), next: beside }
}

/** The columns the card is drawn in, in a main pane this wide beside an UP NEXT that wants `next`. */
export function cardWidth(pane: number, next: number): number {
  return decisionColumns(pane, next).drawn
}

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
  /**
   * Followed by `<d> <key>`: the digit `d` pressed at an empty answer box —
   * the answer numbered `d` where there is one, else typed into the box.
   */
  digit: 'decision-digit:',
  /**
   * Followed by `<key>`, a line break and the words: the answer box sent. A
   * question or a document is answered with them; anything else is handed to
   * Tade, and the keyboard says the words as the person's own (`wordsFor`).
   */
  say: 'decision-say:',
  /** As `say`, sent with ctrl+enter or ctrl+s: an agent told the answer reads it now. */
  sayNow: 'decision-say-now:',
  /** The answer box pressed: the keyboard comes to it. */
  box: 'decision-box',
  /** Followed by the item's key: its agent, in front, even from a document's card. */
  agent: 'decision-agent:',
  /** Followed by the item's key: its document where it has one, else its agent. */
  open: 'decision-open:',
  /** Followed by a path: a file handed over with the card's document, opened by its type. */
  file: 'decision-file:',
  /**
   * The chosen one handed to Tade: the line to the orchestrator opened, with
   * the item attached; or every ticked one, from the ticked pane.
   */
  hand: 'decisions-hand',
  /** The chosen one's Later choices put up on the card (`LATER_CHOICES`), or put away. */
  later: 'decisions-later',
  /** Followed by `<n> <key>`: left for later by the nth choice; the next one in front. */
  laterFor: 'decisions-later-for:',
  /** Followed by the item's key: back from LATER into the person's list now. */
  unlater: 'decisions-unlater:',
  /** Followed by the item's key: Tade's recommendation taken, as its number would be. */
  recommended: 'decision-recommended:',
  /** Followed by `1` or `-1`: the next one in front, or the one before. */
  step: 'decisions-step:',
  /** Followed by the item's key: what was written with it, unfolded or folded again. */
  more: 'decisions-more:',
  /** Untick everything. */
  untick: 'decisions-untick',
  /** Followed by the item's key: every recommendation its thread lists, taken (`threadOf`). */
  thread: 'decisions-thread:',
  /** The last answer taken back while held, or handed to Tade to undo once sent. */
  undo: 'decisions-undo',
  /** Followed by the item's key: its address on the clipboard (roam P1, `wire/links.ts`). */
  link: 'decisions-link:',
} as const

/** The glyph a kind is known by, the same on every surface. */
export function waitingGlyph(item: Pick<Waiting, 'key' | 'kind' | 'owner'>): string {
  if (item.owner === 'later') return '◷'
  if (item.owner === 'orchestrator') return '◆'
  if (isReminder(item)) return '◷'
  switch (item.kind) {
    case 'asked':
      return '?'
    case 'document':
      return '¶'
    case 'proposal':
    case 'request':
      return '◇'
    case 'guest':
      return '✎'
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
  if (item.task) {
    const task = refOf(item.task).id
    return task.slice(task.indexOf('/') + 1)
  }
  return item.kind === 'request' ? 'a request' : item.project || 'Tade'
}

/** The question alone, as the fold divided its words (`askWords`), else all it says. */
export const questionOf = (item: Pick<Waiting, 'says' | 'asks'>): string => item.asks ?? item.says

/** What a document is, in a word, by its name. */
export function documentWord(path: string): string {
  const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
  if (/^html?$/.test(ext)) return 'page'
  if (/^(md|markdown|mdx|txt)$/.test(ext)) return 'document'
  if (/^(png|jpe?g|gif|webp|svg|ico|heic)$/.test(ext)) return 'picture'
  if (/^(mp4|m4v)$/.test(ext)) return 'film'
  return ext === 'csv' ? 'table' : ext.toUpperCase() || 'file'
}

/**
 * What a row says first: what it asks, where it asks something — a question,
 * or a document with a question on it — and otherwise the name it goes by. A
 * row that reads "Tade" says nothing anybody can act on.
 */
export function waitingTitle(
  item: Pick<Waiting, 'task' | 'kind' | 'project' | 'asked' | 'says' | 'asks' | 'group'>,
): string {
  const asks = item.kind === 'asked' || (item.kind === 'document' && item.group === 'asks')
  const said = printable(questionOf(item)).replace(/\s+/g, ' ').trim()
  return asks && said !== '' ? said : waitingName(item)
}

/**
 * The line under a row's title: the project, and the agent where the title is
 * not already its name — never one name twice, and never "Tade" for nothing.
 */
export function waitingUnder(
  item: Pick<Waiting, 'task' | 'kind' | 'project' | 'asked' | 'says' | 'asks' | 'group'> & {
    key?: string
  },
): string {
  // Another machine's is marked with its name, even where it is about no project there.
  const project = item.project ? projectOf(item) : (machineOf(item) ?? '')
  const title = waitingTitle(item)
  const name = item.task ? waitingName(item) : ''
  const agent = name !== '' && name !== title && name !== item.project ? name : ''
  return [project, agent].filter((one) => one !== '').join(' › ')
}

/**
 * What one item offers to press, in order: the answers of the item itself —
 * its options, or allow and deny — and the doors every item has. What a press
 * does is the wire's; this says what there is to press, so the card and the
 * keys `1`–`9` agree.
 */
export function waitingAnswers(item: Waiting): string[] {
  // A question put with `tade_ask` is answered by an option it offers, or in
  // the person's own words in the box under them (`wordsFor`).
  // A document a question is about is answered by the question's options,
  // which decide it too (`settleDocument`).
  if (item.options.length > 0 && (item.kind !== 'document' || item.asked !== null))
    return [...item.options]
  // Always allow, where the machine keeps a rule it can write: `approvals.auto_allow` (`alwaysAllowChange`).
  if (item.kind === 'approval')
    return item.always ? ['Allow', 'Deny', `Always allow ${item.always.tool}`] : ['Allow', 'Deny']
  // A document with an agent's own options is answered by those options.
  // Otherwise Tade offers its two ordinary responses; the box underneath
  // still takes an answer in the person's own words.
  if (item.kind === 'document') {
    return item.asked !== null && item.options.length > 0 ? [...item.options] : ['Accept', 'Reject']
  }
  // One agent's leftovers: each open item its own agent, or all of them left.
  if (item.key.startsWith(LEFTOVERS_KEY)) return ['Start each', 'Leave all']
  if (item.kind === 'proposal') return ['Start', 'Leave']
  // A watch paused past its hourly cap is back on only by the person's word.
  if (item.key.startsWith(CAPPED_KEY)) return ['Resume']
  // An agent that failed or stopped: nothing here answers it, so it can be put away (`dismissable`).
  if (dismissable(item)) return ['Dismiss']
  if (isReminder(item)) return [TICK_IT_OFF]
  return []
}

/**
 * The thread an item is in: what else waits on the person from the same task
 * — its agent's other questions, its document — in the list's order, this
 * item first. Joined by the task the fold already carries, never by text, and
 * nothing on another machine. An item alone is a thread of one.
 */
export function threadOf(items: readonly Waiting[], item: Waiting): Waiting[] {
  if (!item.task || machineOf(item) !== null) return [item]
  const rest = items.filter(
    (one) => one.key !== item.key && one.owner === 'person' && one.task === item.task,
  )
  return [item, ...rest]
}

/**
 * The recommendations a thread lists for `Y`: each item with a recommended
 * answer it offers, and the answer, in the thread's order. Never an approval
 * — it has no recommendation, so it is always answered on its own — and
 * nothing at all where only one item has one: that is `y`.
 */
export function threadTakes(thread: readonly Waiting[]): { item: Waiting; answer: string }[] {
  const takes = thread.flatMap((item) => {
    if (item.kind === 'approval' || item.recommended === null) return []
    const answer = waitingAnswers(item)[item.recommended]
    // Starting a proposal needs its own size choice, even in a thread.
    return answer === undefined || (item.kind === 'proposal' && answer === 'Start')
      ? []
      : [{ item, answer }]
  })
  return takes.length > 1 ? takes : []
}

/** The linked machine an item is on (`waitingItemsThere`), or null for this machine's. */
export function machineOf(item: Pick<Waiting, 'task'> & { key?: string }): string | null {
  return itemThere(item)
}

/** The project an item is of, with the machine in front where it is another's: `vps · tade`. */
function projectOf(item: Pick<Waiting, 'task' | 'project'> & { key?: string }): string {
  const machine = machineOf(item)
  const project = item.project || 'Tade'
  return machine === null ? project : `${machine} · ${project}`
}

/** Where an item came from, as its rows and its card say it: `project › agent`. */
export function cameFrom(item: Pick<Waiting, 'task' | 'kind' | 'project'> & { key?: string }): {
  project: string
  agent: string
} {
  return {
    project: item.project ? projectOf(item) : (machineOf(item) ?? ''),
    agent: waitingName(item),
  }
}

/**
 * Whose the Inbox's items are, said at its head and under its tile: this
 * machine's — never the project you came from — and how many of them wait on
 * you on the linked machines, which are listed with their machine's name
 * (`waitingItemsThere`; `countedThere`: what asks, and what failed, as the
 * away page's Inbox lists them).
 */
export function inboxWhose(frame: Pick<Frame, 'machines'>, short = false): string {
  const here = frame.machines?.here ?? 'this machine'
  const there = countedThere(frame.machines?.remotes ?? [])
  const elsewhere = there.waiting + there.failed
  if (elsewhere === 0) return here
  // Under the rail's tile there is room for the news alone.
  return short ? `+${elsewhere} elsewhere` : `${here} · ${elsewhere} elsewhere`
}

/**
 * The head of the Inbox down the side: what it is, what waits and what of it
 * is new, and whose it is (`inboxWhose`). Two rows, the second a rule.
 */
export function inboxHead(
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const counts = waitingCounts(frame.waiting ?? [])
  const row = new Row(width, skin, pointer).space().text('INBOX', skin.label)
  if (counts.total > 0) row.space(2).text(String(counts.total), skin.waiting)
  if (counts.unseen > 0) row.space().text(`●${counts.unseen}`, skin.signal)
  // Whose it is, whole where it fits, else the news of the other machines alone.
  const tail = [inboxWhose(frame), inboxWhose(frame, true)].find(
    (one) => row.used + widthOf(one) + 3 <= width,
  )
  if (tail !== undefined) row.right((r) => r.text(tail, skin.hint).space())
  return [row.build(), { text: skin.chrome('─'.repeat(width)), hits: [] }]
}

/**
 * One item as a tab down the side, two rows: the unseen dot, its glyph, what
 * it asks cut to the row (`waitingTitle`) and how long it has waited; then the
 * project and agent it is of (`waitingUnder`), in the colour where-you-are is
 * said in. The whole of what it asks is the card's.
 */
function itemRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  item: Waiting,
  state: AppState,
  now: number,
  frame: Pick<Frame, 'threads'> = {},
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
  else inner.text(item.seen ? ' ' : '●', skin.signal, target)
  inner.text(waitingGlyph(item), toneOf(item, skin), target).space()
  const age = waited(item.since, now)
  const room = Math.max(1, inner.width - inner.used - widthOf(age) - 2)
  inner.text(shortened(waitingTitle(item), room), chosen ? skin.you : (t) => t, target)
  inner.right((r) => {
    if (age) r.text(age, skin.hint, target).space()
  })
  const rows = [tabbed(width, skin, band, inner.build(), target)]
  // Where its card is in the threads, where the Threads place has said
  // (THREADS.md §4): `↳ tade › apns-push-sender · #releases`, pressed to open
  // the thread there — said in place of `project › agent`, which it holds.
  const link = threadLinkOf(frame, item)
  const under = link ?? waitingUnder(item)
  const owned = ownedWords(item, now)
  if (under !== '' || owned !== '') {
    const from = new Row(Math.max(0, width - TAB_EDGES), skin, pointer).space(3)
    if (owned !== '')
      from.text(owned, item.back || item.returned ? skin.waiting : skin.hint, target)
    if (owned !== '' && under !== '') from.text(' · ', skin.hint, target)
    if (under !== '') {
      const opens: Target =
        link === null ? target : { kind: 'action', name: `threads-item:${item.key}` }
      const lit = link !== null && pointingIn(pointer.hover, [opens])
      from.text(
        shortened(under, Math.max(1, from.width - from.used - 1)),
        lit ? skin.link : skin.where,
        opens,
      )
    }
    rows.push(tabbed(width, skin, band, from.build(), target))
  }
  return { rows, band }
}

/**
 * The `↳` an item's row says, where the Threads place knows its thread, or
 * null: what a frame with no threads in it — every test, a narrow face — draws
 * as it always did.
 */
export function threadLinkOf(frame: Pick<Frame, 'threads'>, item: Waiting): string | null {
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) return null
  const link = facts.links.get(item.key)
  return link === undefined ? null : threadLinkWords(link, facts)
}

/**
 * Who holds an item, where that is news, in a few words: handed to Tade and
 * not settled yet, or back from Tade unsettled. Empty for anything else.
 */
export function ownedWords(
  item: Pick<Waiting, 'handed' | 'back' | 'later' | 'returned'>,
  now: number,
): string {
  if (item.handed) {
    const age = waited(item.handed.at, now)
    return `you handed it${age && age !== 'now' ? ` ${age} ago` : ''}`
  }
  if (item.later) return `back ${laterWhen(item.later.until, now)}`
  if (item.returned) return '↺ back from later'
  return item.back ? '↺ back from Tade' : ''
}

/**
 * When something left for later comes back, in the fewest words: `in 40m`,
 * `at 18:00`, `tomorrow 9:00`, `Mon 9:00`, or `when it changes`. By the local
 * clock, against `now`.
 */
export function laterWhen(until: number | null, now: number): string {
  if (until === null) return 'when it changes'
  const minutes = Math.max(1, Math.round((until - now) / 60_000))
  if (minutes < 60) return `in ${minutes}m`
  const at = new Date(until)
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const days = Math.floor((until - day.getTime()) / 86_400_000)
  if (days <= 1) return days === 0 ? `at ${time}` : `tomorrow ${time}`
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getDay()]} ${time}`
}

/** The tone an item's glyph is said in: what asks is violet, what is red is red, a document or a proposal Tade's amber. */
function toneOf(item: Waiting, skin: Skin): (text: string) => string {
  if (item.owner === 'orchestrator' || item.owner === 'later') return skin.hint
  if (item.group === 'red' || item.group === 'stuck') return skin.bad
  if (item.group === 'decide' || item.group === 'proposed') return skin.busy
  return skin.waiting
}

/**
 * Who answered, in the trace's words: `you`, `a device`, `you, through Tade`
 * where Tade carried out the person's words, `Tade` where it decided alone.
 */
export function answeredWho(one: Pick<Answered, 'by' | 'device' | 'said' | 'mine'>): string {
  if (one.by === 'person') return one.device ? 'a device' : 'you'
  if (one.by === 'orchestrator') return one.said ? 'you, through Tade' : 'Tade'
  if (one.by === 'agent') return 'its agent'
  if (one.by === 'rule') return 'a rule'
  return one.mine ? 'you' : '—'
}

/** One answered item, on one line: what, the answer, and who. */
function answeredRow(
  width: number,
  skin: Skin,
  pointer: Pointer,
  one: Answered,
  now: number,
): { text: string; hits: Hit[] }[] {
  const who = answeredWho(one)
  const row = new Row(width, skin, pointer).space(2).text('✓', skin.done).space()
  const tail = `${who} ${waited(one.at, now)}`
  const name = one.task ? one.task.slice(one.task.indexOf('/') + 1) : 'Tade'
  const room = Math.max(1, width - row.used - widthOf(tail) - 2)
  row.text(shortened(`${name}: ${printable(one.answer || questionOf(one))}`, room), skin.hint)
  row.right((r) => r.text(tail, skin.hint).space())
  return [row.build(), ...followedRows(width, skin, pointer, one)]
}

/**
 * What followed an answer, under it: a line each — its agent told, work
 * queued, its document recorded — or `◌ nothing done yet` where something
 * should have and nothing did. Nothing for an answer whose act was itself.
 */
function followedRows(
  width: number,
  skin: Skin,
  pointer: Pointer,
  one: Answered,
): { text: string; hits: Hit[] }[] {
  const came = one.followed
  if (came === undefined) return []
  const room = Math.max(1, width - 8)
  const rows = came.lines.map((line) =>
    new Row(width, skin, pointer)
      .space(4)
      .text('→ ', skin.done)
      .text(shortened(printable(line), room), skin.hint)
      .build(),
  )
  if (came.nothingYet)
    rows.push(new Row(width, skin, pointer).space(4).text('◌ nothing done yet', skin.busy).build())
  return rows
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
      ...(group === 'tade' || group === 'later' ? { quiet: true } : {}),
      rows: () =>
        tabList(
          mine.map((item) => itemRow(width, skin, pointer, item, state, now, frame)),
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
  sections.push(...answeredSections(frame.answered ?? [], width, skin, pointer, now))
  return sections
}

/**
 * What was answered this week, as the side draws it: yours under Today,
 * Yesterday and This week, every one of them and scrolled rather than cut;
 * then what Tade decided by itself as one counted section, folded until
 * opened. Nothing is left out without a count.
 */
export function answeredSections(
  answered: readonly Answered[],
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
): Section[] {
  const mine = answered.filter((one) => one.mine)
  const tade = answered.filter((one) => !one.mine)
  const out: Section[] = []
  if (mine.length > 0) {
    const today = mine.filter((one) => answeredDay(one.at, now) === 'today').length
    out.push({
      id: 'decisions-answered',
      label: 'ANSWERED',
      count: mine.length,
      ...(today > 0 ? { note: `today ${today}` } : {}),
      quiet: true,
      rows: () => byDay(mine, now, width, skin, pointer),
    })
  }
  if (tade.length > 0) {
    out.push({
      id: 'decisions-tade-decided',
      label: 'TADE DECIDED',
      count: tade.length,
      quiet: true,
      rows: () => byDay(tade, now, width, skin, pointer),
    })
  }
  return out
}

/** Answered rows under their day's heading, Today first: what is older than the week is not handed in. */
function byDay(
  answered: readonly Answered[],
  now: number,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const rows: { text: string; hits: Hit[] }[] = []
  for (const day of ANSWERED_DAYS) {
    const mine = answered.filter((one) => answeredDay(one.at, now) === day)
    if (mine.length === 0) continue
    rows.push(
      new Row(width, skin, pointer)
        .space(2)
        .text(ANSWERED_DAY_WORDS[day], skin.label)
        .space()
        .text(String(mine.length), skin.hint)
        .build(),
    )
    for (const one of mine) rows.push(...answeredRow(width, skin, pointer, one, now))
  }
  return rows
}

/** What the card says an item is, beside its name. */
function kindWords(item: Waiting): string {
  if (item.handed) return 'with Tade: you handed it'
  if (item.later) return `left for later · ${backKind(item)}`
  if (item.returned) return `↺ back from later · ${backKind(item)}`
  if (item.owner === 'orchestrator') return 'Tade is deciding'
  if (item.back) return `back from Tade, unsettled · ${backKind(item)}`
  switch (item.kind) {
    case 'asked':
      return 'asks you'
    case 'approval':
      return 'wants approval'
    case 'held':
      return 'held for you'
    case 'blocked':
      return 'stopped for you'
    case 'document':
      if (item.group === 'asks') return 'asks you about a document'
      return isPage(documentOf(item)?.path ?? '')
        ? 'a page to open and decide'
        : 'a document to read and decide'
    case 'proposal':
      return 'a proposal'
    case 'request':
      return 'a request'
    case 'red':
      return 'checks red'
    case 'stuck':
      return 'failed or stuck'
    case 'guest':
      return 'a reader commented on what you shared'
  }
}

/** What a back item is, after the news that it is back: its own kind's words, shortly. */
function backKind(item: Waiting): string {
  return kindWords({ ...item, back: false, later: null, returned: false, owner: 'person' })
}

/** The widest the card is drawn: past it a line of what is asked is too long to read. */
export const CARD_MOST = 74
/** The least room UP NEXT is given beside the card; with less it goes under it. */
const NEXT_LEAST = 30
/** The least room the card keeps beside UP NEXT, however wide UP NEXT was dragged. */
const CARD_LEAST = 50
/** How many of what comes after it UP NEXT shows. */
const NEXT_MOST = 4

/** What waits on the person after `item`, in the list's order. */
function after(items: readonly Waiting[], item: Waiting): Waiting[] {
  const at = items.findIndex((one) => one.key === item.key)
  return items.slice(at + 1).filter((one) => one.owner === 'person')
}

/**
 * What a press of an answer looks like: the one recommended in Tade's amber,
 * a yes the window's muted green, a no quiet until pointed at, everything else
 * a plain block. Colour only ever helps — the number and the words say it.
 */
function answerLook(item: Waiting, at: number, answer: string): Look {
  if (item.recommended === at) return 'primary'
  if (['Allow', 'Start', 'Use it', 'Accept'].includes(answer)) return 'attention'
  if (['Deny', 'Leave', 'Nothing follows', 'Reject'].includes(answer)) return 'harm'
  return 'rest'
}

/**
 * The chosen item: where it came from, what it asks, its answers, the doors,
 * and Tade's, apart — at a width that reads (`CARD_MOST`), with what comes
 * after it beside it (UP NEXT) where there is room and under it where not.
 */
export function renderDecision(
  frame: Frame,
  item: Waiting,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  /** The columns UP NEXT wants beside the card: `Layout.nextWidth`. */
  nextWidth: number = DEFAULTS.sidebarWidth,
  /** Its divider is being dragged or pointed at. */
  lit = false,
  /** Where the card was scrolled to (`page`, kept per card by `pageOf`). */
  state: AppState = initialState(),
): Drawn {
  const items = frame.waiting ?? []
  const next = after(items, item)
  const columns = decisionColumns(width, nextWidth)
  const card = columns.drawn
  const beside = columns.next
  // A card longer than its pane scrolls, with a bar beside it, as every
  // other page where an agent's screen would be does (`paged`): a long
  // summary once pushed the answers off the bottom with no way to reach them.
  // Laid a column narrower only where the card fills its column, so the bar
  // never covers what it says.
  const laid = (w: number) => cardRows(frame, item, Math.min(card, w), skin, pointer)
  if (beside === 0) {
    const lay = (w: number) => {
      const rows = laid(w).map((row) => padTo(row, w))
      if (next.length > 0) {
        const under = Math.min(card, w)
        rows.push(blank(w), padTo({ text: skin.chrome('─'.repeat(under)), hits: [] }, w))
        rows.push(
          ...nextRows(next, under, skin, pointer, frame.now ?? 0, 2).map((r) => padTo(r, w)),
        )
      }
      return rows
    }
    const rows = paged(lay, height, width, 'page', state, skin)
    while (rows.length < height) rows.push(blank(width))
    return stack(rows.slice(0, height).map((row) => padTo(row, width)))
  }
  const rows = paged(
    (w) => laid(w).map((row) => padTo(row, w)),
    height,
    columns.card,
    'page',
    state,
    skin,
  )
  const side = [
    blank(beside),
    blank(beside),
    ...nextRows(next, beside, skin, pointer, frame.now ?? 0, NEXT_MOST),
  ]
  // The line between them is a handle, as the sidebar's is: it lights up
  // under the pointer, and dragging it moves it (`sizes.nextWidth`).
  const edge: Target = { kind: 'divider', edge: 'next' }
  const between = lit ? skin.signal('┃') : skin.chrome('│')
  const out: { text: string; hits: Hit[] }[] = []
  for (let i = 0; i < height; i++) {
    const left = rows[i] ?? blank(columns.card)
    const right = side[i] ?? blank(beside)
    out.push({
      text: `${left.text}${between}${right.text}`,
      hits: [
        ...left.hits,
        { row: 0, from: columns.card, to: columns.card, target: edge },
        ...shift(right.hits, 0, columns.card + 1),
      ],
    })
  }
  return stack(out)
}

/** A row widened to `width` with blank columns: the card is narrower than the pane. */
function padTo(row: { text: string; hits: Hit[] }, width: number): { text: string; hits: Hit[] } {
  const short = width - widthOf(row.text)
  return short > 0 ? { ...row, text: row.text + ' '.repeat(short) } : row
}

/** The card itself, `width` wide. */
function cardRows(
  frame: Frame,
  item: Waiting,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const now = frame.now ?? 0
  const items = frame.waiting ?? []
  const theirs = items.filter((one) => one.owner === 'person')
  const rows: { text: string; hits: Hit[] }[] = [blank(width)]
  // What the last answer did, over the card after it: held with `u` to take it
  // back, or sent, saying what was done and that `u` hands it to Tade to undo.
  const held = frame.inboxHeld ?? null
  if (held) {
    const undo: Target = { kind: 'action', name: DECISIONS_ACTIONS.undo }
    const line = new Row(width, skin, pointer).space(2)
    line.text(held.sending ? '◌ ' : '✓ ', held.sending ? skin.busy : skin.done)
    const tail = held.sending
      ? `sending · ${INBOX_KEYS.undo} undo`
      : `${INBOX_KEYS.undo} hand it to Tade to undo`
    // What a press changed in the settings (` · ` after the answer, `. ` after an allow) has a
    // row of its own under it, whole: the one part of what was done never to be cut to "…".
    const cut = held.sending ? -1 : changedAt(held.said)
    const said = cut < 0 ? held.said : held.said.slice(0, cut)
    line.text(shortened(printable(said), Math.max(4, width - widthOf(tail) - 8)))
    line.right((r) => r.text(tail, skin.hint, undo).space())
    rows.push(line.build())
    if (cut >= 0)
      for (const words of wrapWords(
        printable(held.said.slice(cut).replace(/^(?: · |\. )/, '')),
        width - 6,
      ))
        rows.push(new Row(width, skin, pointer).space(4).text(words, skin.signal).build())
  }
  const openAgent: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.agent}${item.key}` }
  const hand: Target = { kind: 'action', name: DECISIONS_ACTIONS.hand }
  const later: Target = { kind: 'action', name: DECISIONS_ACTIONS.later }
  // Where it came from, first: the project, then the agent; where it is in the
  // list at the right, with the steps through it.
  const head = new Row(width, skin, pointer).space(2)
  const { project, agent } = cameFrom(item)
  if (project)
    head
      .text(shortened(project, Math.max(4, Math.floor(width / 4))), skin.where)
      .text(' › ', skin.hint)
  head.text(shortened(agent, Math.max(6, Math.floor(width / 3))), skin.you)
  const at = theirs.findIndex((one) => one.key === item.key)
  if (at >= 0 && theirs.length > 1) {
    const before = theirs[at - 1]
    const following = theirs[at + 1]
    head.right((r) => {
      r.text(`${at + 1} of ${theirs.length}`, skin.hint).space(2)
      if (before) r.icon('‹', { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${before.key}` })
      else r.space(3)
      if (following)
        r.icon('›', { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${following.key}` })
      else r.space(3)
      r.space()
    })
  }
  rows.push(head.build())
  const kind = new Row(width, skin, pointer).space(2)
  kind
    .text(waitingGlyph(item), toneOf(item, skin))
    .space()
    .text(kindWords(item), toneOf(item, skin))
  const age = waited(item.since, now)
  if (age) kind.text(` · waiting ${age}`, skin.hint)
  rows.push(kind.build())
  // What the person handed it with, in their words: what Tade is settling it on.
  if (item.handed?.said) {
    for (const line of wrapWords(`“${printable(item.handed.said)}”`, Math.max(10, width - 6))) {
      rows.push(new Row(width, skin, pointer).space(4).text(line, skin.hint).build())
    }
  }
  rows.push(blank(width))
  // The document it is about, first: one press anywhere on it opens it (the
  // file panel, Markdown laid out, or the browser for an HTML page), by its
  // own title and never by where it is.
  const doc = documentOf(item) ?? item.aboutDocument ?? null
  const page = isPage(doc?.path ?? '')
  const read: Target = { kind: 'file', path: doc?.path ?? '', ...(page ? { page: true } : {}) }
  const opens = doc !== null && machineOf(item) === null
  if (opens) {
    const file = doc.path.split('/').at(-1) ?? doc.path
    const name = item.pageTitle ? printable(item.pageTitle) : file
    const paint = sameTarget(pointer.hover, read) ? skin.link : skin.signal
    const press = '  Open ›'
    const lines = wrapWords(name, Math.max(8, width - 8 - widthOf(press)))
    lines.forEach((line, n) => {
      const row = new Row(width, skin, pointer).space(3)
      row.text(n === 0 ? '¶ ' : '  ', skin.busy, read).text(line, paint, read)
      if (n === 0) row.text(press, skin.link, read)
      rows.push(row.build())
    })
    const by = `by ${doc.task.split('/').at(-1) ?? doc.task}`
    const said = [documentWord(file), name === file ? '' : file, by].filter((one) => one !== '')
    rows.push(
      new Row(width, skin, pointer)
        .space(5)
        .text(shortened(printable(said.join(' · ')), Math.max(4, width - 7)), skin.hint, read)
        .build(),
      blank(width),
    )
  }
  // The question alone, then its answers; everything else written with it is under them.
  for (const line of wrapWords(printable(questionOf(item)), Math.max(10, width - 6))) {
    rows.push(new Row(width, skin, pointer).space(3).text(line, skin.you).build())
  }
  // What a reader wrote is what is answered, so it is over the answers, and whole.
  if (item.kind === 'guest' && item.brief) {
    rows.push(blank(width))
    for (const line of wrapWords(printableLines(item.brief), Math.max(10, width - 6)))
      rows.push(new Row(width, skin, pointer).space(3).text(line).build())
  }
  rows.push(blank(width))
  // The answers: a button each, numbered, three columns apart where they fit
  // on one row and a row each, wrapped whole, where they do not.
  const answers = waitingAnswers(item)
  // An option that changes settings has them under it, so each takes a row of its own.
  // Another machine's are in its own words, already said there.
  const changing = (n: number): { says: string; reach: string }[] =>
    item.setsThere?.[n]?.changes.map((one) => ({ says: one.says, reach: one.reach })) ??
    (item.kind === 'approval' && n === 2 && item.always
      ? [item.always.change]
      : (item.sets?.[n] ?? [])
    ).map((one) => ({ says: setChangeSays(one), reach: one.reach }))
  const across =
    answers.length > 0 &&
    answers.every((_, n) => changing(n).length === 0) &&
    answers.every((one) => widthOf(one) <= 14) &&
    answers.reduce((n, one) => n + widthOf(one) + 9, 3) <= width
  const pickOf = (n: number): Target => ({
    kind: 'action',
    name: `${DECISIONS_ACTIONS.pick}${n} ${item.key}`,
  })
  if (across) {
    const row = new Row(width, skin, pointer).space(3)
    answers.forEach((answer, n) => {
      if (n > 0) row.space(3)
      row
        .text(`${n + 1}`, skin.signal, pickOf(n))
        .space()
        .button(answer, pickOf(n), answerLook(item, n, answer))
    })
    rows.push(row.build(), blank(width))
  } else {
    // Every word of an option is shown: one too long for a row goes on in
    // rows of the same button under it, never cut to "…".
    const star = '★ recommended'
    const room = Math.max(8, width - 9)
    answers.forEach((answer, n) => {
      const look = answerLook(item, n, answer)
      const lines = wrapWords(printable(answer), room)
      const wide = Math.max(...lines.map((line) => widthOf(line)))
      const starred = item.recommended === n
      const beside = starred && 3 + 2 + wide + 4 + 2 + widthOf(star) <= width
      lines.forEach((line, at) => {
        const row = new Row(width, skin, pointer).space(3)
        if (at === 0) row.text(`${n + 1}`, skin.signal, pickOf(n)).space()
        else row.space(2)
        row.button(line + ' '.repeat(wide - widthOf(line)), pickOf(n), look)
        if (at === 0 && beside) row.space(2).text(star, skin.busy, pickOf(n))
        rows.push(row.build())
      })
      if (starred && !beside) {
        rows.push(new Row(width, skin, pointer).space(5).text(star, skin.busy, pickOf(n)).build())
      }
      // What pressing it changes, plainly: the setting's own label, was → now, and what it reaches.
      for (const change of changing(n)) {
        for (const line of wrapWords(printable(`sets ${change.says}`), room - 2))
          rows.push(
            new Row(width, skin, pointer).space(7).text(line, skin.signal, pickOf(n)).build(),
          )
        if (change.reach !== '')
          for (const line of wrapWords(printable(change.reach), room - 4))
            rows.push(
              new Row(width, skin, pointer).space(9).text(line, skin.hint, pickOf(n)).build(),
            )
      }
      rows.push(blank(width))
    })
  }
  rows.push(...moreRows(frame, item, width, skin, pointer))
  if (opens) rows.push(...fileRows(frame, item, width, skin, pointer))
  // The rest of its thread: the same agent's other questions and its document,
  // a line each, and `Y` where there is more than one recommendation to take.
  rows.push(...threadRows(frame, item, width, skin, pointer))
  // Their own words, under the answers: typed here, never on a line elsewhere.
  // An agent on another machine is answered there.
  const machine = machineOf(item)
  if (machine === null || isAskedThere(item.key))
    rows.push(...boxRows(frame, item, width, skin), blank(width))
  // The doors, a second group: smaller, quieter, apart from the answers —
  // its agent, handing it to Tade (this machine's, so
  // not for an agent on another, which is answered there), and Later.
  // Left for later: the one door is bringing it back now.
  if (item.later) {
    const back: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.unlater}${item.key}` }
    rows.push(
      new Row(width, skin, pointer).space(3).chip('Bring it back now', back).build(),
      blank(width),
    )
    return rows
  }
  const doors = new Row(width, skin, pointer).space(3)
  if (item.task) doors.chip('Open agent', openAgent).space(2)
  // The thread its card is in, where the Threads place knows it: the card there, among what was said.
  if (threadLinkOf(frame, item) !== null)
    doors.chip('Open in thread', { kind: 'action', name: `threads-item:${item.key}` }).space(2)
  if (machine === null) doors.chip('Hand to Tade', hand).space(2)
  doors.chip('Later', later, frame.inboxMode === 'later' ? 'primary' : 'rest')
  rows.push(doors.build())
  // Later's choices, under its door while it is up: a press or a number each.
  if (frame.inboxMode === 'later' && machine === null) {
    // Across where they fit, else a row each: none is ever cut.
    const picks = LATER_CHOICES.map((choice, n) => ({
      words: LATER_WORDS[choice],
      pick: { kind: 'action', name: `${DECISIONS_ACTIONS.laterFor}${n + 1} ${item.key}` } as Target,
    }))
    const across = picks.reduce((n, one) => n + widthOf(one.words) + 8, 3) <= width
    rows.push(blank(width))
    let row = new Row(width, skin, pointer).space(3)
    picks.forEach((one, n) => {
      if (n > 0 && !across) {
        rows.push(row.build())
        row = new Row(width, skin, pointer).space(3)
      } else if (n > 0) row.space(2)
      row
        .text(`${n + 1}`, skin.signal, one.pick)
        .space()
        .chip(one.words, one.pick)
    })
    rows.push(row.build())
  }
  // The keys, once, at the card's foot (`INBOX_KEYS`): what each letter does here.
  // Wrapped whole on the narrowest card, never cut: a key nobody can read is not offered.
  rows.push(blank(width))
  for (const line of keyLines(
    footKeys(
      item,
      frame.inboxMode ?? 'keys',
      machine !== null,
      threadTakes(threadOf(frame.waiting ?? [], item)).length,
    ),
    width - 4,
  ))
    rows.push(new Row(width, skin, pointer).space(3).text(line, skin.hint).build())
  rows.push(blank(width))
  if (machine !== null) {
    rows.push(
      new Row(width, skin, pointer)
        .space(3)
        .text(`on ${machine}: open its agent to answer it there`, skin.hint)
        .build(),
    )
  }
  return rows
}

/**
 * The card's foot: its keys, by `INBOX_KEYS`, for what it offers and the mode
 * it is in. Said once here rather than beside every door.
 */
/** The rows of a folded part that show before it is unfolded: what it is about, and that there is more. */
const MORE_ROWS = 2

/**
 * What was written with the question, and Tade's short read of its document:
 * under the answers, folded to its first rows where it is long (`moreFolds`)
 * and never cut, `m` or More unfolding all of it. Material, never another
 * instruction to follow.
 */
function moreRows(
  frame: Frame,
  item: Waiting,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const parts = [item.kind === 'guest' ? null : item.brief, item.more].filter(
    (one): one is string => typeof one === 'string' && one.trim() !== '',
  )
  if (parts.length === 0) return []
  const unfolded = frame.inboxMore === item.key
  const rows: { text: string; hits: Hit[] }[] = []
  let folds = false
  for (const part of parts) {
    const lines = wrapWords(printableLines(part), Math.max(10, width - 6))
    const long = moreFolds(part) && lines.length > MORE_ROWS
    folds = folds || long
    for (const line of long && !unfolded ? lines.slice(0, MORE_ROWS) : lines)
      rows.push(new Row(width, skin, pointer).space(3).text(line, skin.hint).build())
  }
  if (folds) {
    const turn: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.more}${item.key}` }
    const word = `${INBOX_KEYS.more} ${unfolded ? 'Less' : 'More'}`
    rows.push(new Row(width, skin, pointer).space(3).chip(word, turn).build())
  }
  rows.push(blank(width))
  return rows
}

/** What was handed over with the document it is about, a row each: a film, a deck, its pictures. */
function fileRows(
  frame: Frame,
  item: Waiting,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const more = frame.inboxFiles?.key === item.key ? frame.inboxFiles : null
  const rows: { text: string; hits: Hit[] }[] = []
  for (const one of more?.files ?? []) {
    const opens: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.file}${one.path}` }
    const row = new Row(width, skin, pointer).space(3).text('¶ ', skin.hint, opens)
    row.text(
      shortened(printable(one.name), Math.max(4, width - 10 - widthOf(one.said))),
      sameTarget(pointer.hover, opens) ? skin.link : skin.signal,
      opens,
    )
    row.text(`  ${one.said}`, skin.hint, opens)
    rows.push(row.build())
  }
  const made = more?.said || (more?.sources.length ? `made from ${more.sources.join(', ')}` : '')
  for (const line of made ? wrapWords(printable(made), Math.max(10, width - 8)) : [])
    rows.push(new Row(width, skin, pointer).space(5).text(line, skin.hint).build())
  if (rows.length > 0) rows.push(blank(width))
  return rows
}

/** The thread's other items under the answers, with what `Y` would take. Nothing for a thread of one. */
function threadRows(
  frame: Frame,
  item: Waiting,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const thread = threadOf(frame.waiting ?? [], item)
  if (thread.length < 2) return []
  const rows: { text: string; hits: Hit[] }[] = [
    new Row(width, skin, pointer)
      .space(3)
      .text(`Also from this agent · ${thread.length - 1}`, skin.label)
      .build(),
  ]
  for (const one of thread.slice(1)) {
    const go: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${one.key}` }
    const row = new Row(width, skin, pointer).space(3)
    row.text(waitingGlyph(one), toneOf(one, skin), go).space()
    const star =
      one.recommended !== null && one.kind !== 'approval'
        ? waitingAnswers(one)[one.recommended]
        : undefined
    const tail = star === undefined ? '' : `★ ${star}`
    const room = Math.max(4, width - row.used - Math.min(widthOf(tail), 24) - 5)
    row.text(
      shortened(waitingTitle(one), room),
      sameTarget(pointer.hover, go) ? skin.link : skin.tab,
      go,
    )
    if (tail) row.right((r) => r.text(shortened(tail, 24), skin.busy, go).space())
    rows.push(row.build())
  }
  const takes = threadTakes(thread)
  if (takes.length > 0) {
    const all: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.thread}${item.key}` }
    rows.push(
      blank(width),
      new Row(width, skin, pointer)
        .space(3)
        .button(`${INBOX_KEYS.thread} Take Tade's ${takes.length} recommendations`, all)
        .build(),
    )
  }
  rows.push(blank(width))
  return rows
}

export function footKeys(
  item: Waiting,
  mode: 'keys' | 'box' | 'later',
  there = false,
  /** The recommendations `Y` takes on this card (`threadTakes`). */
  takes = 0,
): string {
  if (mode === 'box') return 'esc back to the keys'
  if (mode === 'later')
    return `1–${LATER_CHOICES.length} leave it until then · ${INBOX_KEYS.later} or esc keep it`
  const k = INBOX_KEYS
  const answers = waitingAnswers(item).length
  const parts: string[] = []
  if (answers > 0) parts.push(answers === 1 ? '1 pick' : `1–${Math.min(9, answers)} pick`)
  if (item.recommended !== null && answers > item.recommended)
    parts.push(`${k.recommended} recommended`)
  if (takes > 1) parts.push(`${k.thread} all ${takes}`)
  parts.push(`${k.next}/${k.previous} next`)
  if (!there) parts.push(`${k.later} later`, `${k.hand} hand to Tade`)
  if (moreFolds(item.more ?? '') || (item.kind !== 'guest' && moreFolds(item.brief ?? '')))
    parts.push(`${k.more} more`)
  if (item.task || item.aboutDocument) parts.push(`${k.open} open`)
  if (!there) parts.push(`${k.link} link`)
  parts.push(`${k.tick} tick`)
  if (!there && wordsFor(item.key) === 'answer') parts.push('type to answer')
  return parts.join(' · ')
}

/** The foot's keys in lines no wider than `width`, each `key what` kept whole on one. */
function keyLines(keys: string, width: number): string[] {
  const lines: string[] = []
  for (const part of keys.split(' · ')) {
    const last = lines.at(-1)
    if (last !== undefined && widthOf(`${last} · ${part}`) <= width)
      lines[lines.length - 1] = `${last} · ${part}`
    else lines.push(part)
  }
  return lines
}

/**
 * The answer box, `width` wide: a rule, the rows its editor drew (one, with
 * what it is for, while nothing is typed), and a rule — each rule saying
 * what is scrolled out of view past it, and the one below how to send while
 * it has the keyboard. Pressing it puts the keyboard there.
 */
function boxRows(
  frame: Frame,
  item: Waiting,
  width: number,
  skin: Skin,
): { text: string; hits: Hit[] }[] {
  const drawn = frame.inboxBox?.key === item.key ? frame.inboxBox : null
  const focused = drawn?.focused === true
  const inner = boxWidth(width)
  const tone = focused ? skin.signal : skin.chrome
  const target: Target = { kind: 'action', name: DECISIONS_ACTIONS.box }
  const at = (text: string): { text: string; hits: Hit[] } => ({
    text: fit(`   ${text}`, width),
    hits: [{ row: 0, from: 3, to: 3 + inner - 1, target, typed: true }],
  })
  const rule = (said: string | undefined, tails: readonly string[]): string => {
    const label = said && said.trim() !== '' && !/^─+$/.test(said) ? said : ''
    if (label) return tone(fit(label, inner))
    const tail = tails.find((one) => widthOf(one) + 4 <= inner) ?? ''
    const keys = tail === '' ? '' : ` ${tail} `
    return tone('─'.repeat(inner - widthOf(keys) - 1) + keys + '─')
  }
  const words = drawn?.lines ?? []
  const body =
    words.length > 0
      ? words.map((line) => at(line))
      : [
          at(
            ` ${drawn?.caret || ' '}${skin.hint(shortened(BOX_SAYS[wordsFor(item.key)], Math.max(1, inner - 3)))}`,
          ),
        ]
  const sends = focused ? boxKeys(item) : []
  return [at(rule(drawn?.rules[0], [])), ...body, at(rule(drawn?.rules[1], sends))]
}

/**
 * The keys on the answer box's foot, the longest first, as a durable agent's lane says them
 * (`keysForms` in `harnesses/durable/src/draw.ts`): where the answer is told to an agent, ctrl+enter
 * or ctrl+s sends it to be read now (`sendsNow` in `keys.ts`, `answerQuestion`'s `now`).
 */
function boxKeys(item: Waiting): string[] {
  const plain = 'enter sends · shift+enter new line'
  if (item.asked === null || item.task === null || isAskedThere(item.key)) return [plain]
  return [
    'enter sends · ctrl+enter or ctrl+s now · shift+enter new line',
    'enter sends · ctrl+enter now · shift+enter new line',
    'enter sends · ctrl+enter now',
  ]
}

/** What comes after it, a few lines each: its glyph, the agent and how long, the project, what it asks. */
function nextRows(
  next: readonly Waiting[],
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
  most: number,
): { text: string; hits: Hit[] }[] {
  if (next.length === 0) return []
  const rows: { text: string; hits: Hit[] }[] = [
    new Row(width, skin, pointer)
      .space(2)
      .text('UP NEXT', skin.label)
      .space(2)
      .text(String(next.length), skin.hint)
      .build(),
    blank(width),
  ]
  for (const one of next.slice(0, most)) {
    const go: Target = { kind: 'action', name: `${DECISIONS_ACTIONS.choose}${one.key}` }
    const lit = sameTarget(pointer.hover, go)
    const age = waited(one.since, now)
    const top = new Row(width, skin, pointer)
      .space(2)
      .text(waitingGlyph(one), toneOf(one, skin), go)
      .space()
    top.text(
      shortened(waitingTitle(one), Math.max(1, width - top.used - widthOf(age) - 2)),
      lit ? skin.link : skin.tab,
      go,
    )
    top.right((r) => {
      if (age) r.text(age, skin.hint, go).space()
    })
    const from = new Row(width, skin, pointer)
      .space(4)
      .text(shortened(waitingUnder(one) || 'Tade', Math.max(1, width - 6)), skin.where, go)
    rows.push(top.build(), from.build())
    // What it says, where its title is not that already.
    const said = printable(questionOf(one)).replace(/\s+/g, ' ').trim()
    if (said !== '' && said !== waitingTitle(one))
      rows.push(
        new Row(width, skin, pointer)
          .space(4)
          .text(shortened(said, Math.max(1, width - 6)), skin.hint, go)
          .build(),
      )
    rows.push(blank(width))
  }
  return rows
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
  // Scrolled rather than cut, like the card: twenty ticked is more than a pane.
  const rows = paged(
    (w) => tickedRows(frame, state, w, skin, pointer),
    height,
    width,
    'page',
    state,
    skin,
  )
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}

/** The ticked pane's rows, `width` wide. */
function tickedRows(
  frame: Frame,
  state: AppState,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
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
    // Whose it is, then what it asks.
    row.text(shortened(cameFrom(item).agent, 24), skin.you).space(2)
    row.text(shortened(printable(questionOf(item)), Math.max(1, width - row.used - 2)), skin.hint)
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
  return rows
}

/**
 * Where what a press changed begins in what was said of it, or -1: the last
 * ` · ` or `. ` before the first `was → now` (`setChangeSays`), which is how
 * the wire says an answer's changes after it (`answerQuestion`, an allow's
 * Always allow).
 */
export function changedAt(said: string): number {
  const arrow = said.indexOf(' → ')
  if (arrow < 0) return -1
  const before = said.slice(0, arrow)
  return Math.max(before.lastIndexOf(' · '), before.lastIndexOf('. '))
}
