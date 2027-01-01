import { caughtUpSays, newReplies, printable, type Thread } from '@tade/core/pure'
import { type CatchingUp, listed, newIn, onCard, tally } from '../catch-up.ts'
import type { Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, rowHit, type Target } from '../hits.ts'
import { type AppState, offsetOf } from '../model.ts'
import type { Band, Skin } from '../skin.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { rootWords } from './channel-stream.ts'
import { dayRows } from './message.ts'
import { barBeside, type ListItem, paged, TAB_EDGES, tabbed, tabList } from './rows.ts'
import { clockOf, firstLine, shortened, wrapWords } from './text.ts'
import { ageOf, newestSaid, whoSaid } from './thread-list.ts'
import { spinAt } from './thread-work.ts'
import { automationTag, messageRows, placeLabel, rule, THREADS_ACTIONS } from './threads.ts'

// What is new across every channel, in the channel's place: the list of it (`U`), unread first,
// and catching up on it a thread at a time (`C`). Which threads, in what order and what counts as
// new are core's (`thread-unread.ts`); where each answer goes next is `catch-up.ts`.
//
// Pure, like every region: no `node:` import, no clock read.

type Line = { text: string; hits: Hit[] }

const LIST_KEYS = 'j/k move · enter open · C catch up · R all read · m mute · f follow · b back'
const CARD_KEYS =
  '→ mark as read · ← keep unread · enter open · T reply · u undo · j/k scroll · b back'
/** The same, where there is not room for them. */
const LIST_SHORT = 'enter open · R all read'
const CARD_SHORT = '→ read · ← keep · j/k'
const END_KEYS = 'u undo · b back'

/** How many lines of its first message a card says before what is new. */
const QUESTION_LINES = 3

/** The list or the card, or null where neither is open. */
export function renderUnread(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn | null {
  const facts = frame.threads
  const all = state.threads.all
  if (all === undefined || facts === undefined || 'loading' in facts) return null
  return all.catching
    ? renderCatchUp(state, all.catching, facts, frame, width, height, skin, pointer)
    : renderList(state, facts, frame, width, height, skin, pointer)
}

/** A control, and the key it is on. */
interface Control {
  label: string
  target: Target
  key?: string
  look?: 'primary'
}

/** Controls in a row, each with its key where all fit with one; on as many rows as they need. */
function controls(
  width: number,
  skin: Skin,
  pointer: Pointer,
  all: readonly Control[],
  lead = '',
): Line[] {
  const wide = (one: Control, keys: boolean) =>
    widthOf(one.label) + 2 + (keys && one.key ? widthOf(one.key) + 1 : 0)
  const start = lead === '' ? 1 : widthOf(lead) + 3
  const keys = all.reduce((sum, one) => sum + wide(one, true) + 1, start) - 1 <= width
  const rows: Line[] = []
  let row = new Row(width, skin, pointer)
  if (lead !== '') row.space().text(lead, skin.done).space()
  let first = true
  for (const one of all) {
    if (!first && row.used + 1 + wide(one, keys) > width) {
      rows.push(row.build())
      row = new Row(width, skin, pointer)
      first = true
    }
    row.space().chip(one.label, one.target, one.look)
    if (keys && one.key) row.text(` ${one.key}`, skin.hint)
    first = false
  }
  rows.push(row.build())
  return rows
}

const act = (name: string): Target => ({ kind: 'action', name })

function renderList(
  state: AppState,
  facts: ThreadsFacts,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const view = state.threads.all ?? { pick: null, scroll: 0 }
  const threads = listed(view, facts)
  const { unread } = newIn(facts.area)
  const top = [new Row(width, skin, pointer).space().text('Threads', skin.you).build()]
  const marked = view.marked
  const press: Control[] = []
  if (unread > 0)
    press.push(
      { label: 'Catch up', target: act(THREADS_ACTIONS.catchUp), key: 'C', look: 'primary' },
      { label: 'Mark all as read', target: act(THREADS_ACTIONS.readAll), key: 'R' },
    )
  if (marked) press.push({ label: 'Undo', target: act(THREADS_ACTIONS.undo), key: 'u' })
  if (press.length > 0)
    top.push(...controls(width, skin, pointer, press, unread === 0 ? marked?.said : ''))
  top.push(rule(width, skin))
  const foot = new Row(width, skin)
    .space()
    .text(shortened(widthOf(LIST_KEYS) > width - 2 ? LIST_SHORT : LIST_KEYS, width - 2), skin.hint)
    .build()
  const room = Math.max(1, height - top.length - 1)
  let picked: number | undefined
  const lay = (w: number): Line[] => {
    if (threads.length === 0)
      return [
        blank(w),
        new Row(w, skin).space().text('Nothing new', skin.you).build(),
        ...wrapWords('Threads you start, write in or follow are listed here.', w - 2).map((text) =>
          new Row(w, skin).space().text(text, skin.hint).build(),
        ),
      ]
    const items = threads.map((one) => threadItem(one, state, facts, frame, w, skin, pointer))
    const at = threads.findIndex((one) => one.key === (state.threads.thread ?? view.pick))
    // A blank row, then each item and the room under it.
    picked =
      at === -1 ? undefined : items.slice(0, at).reduce((sum, one) => sum + one.rows.length + 1, 1)
    return tabList(items, w)
  }
  const whole = lay(width)
  const scrolls = whole.length > room
  const body = scrolls ? lay(width - 1) : whole
  let offset = offsetOf(state, 'list', body.length, room)
  const followed = view.follow === true && picked !== undefined
  if (followed && picked !== undefined)
    offset = Math.max(0, Math.min(body.length - room, picked, Math.max(offset, picked + 3 - room)))
  const wheel: Target = { kind: 'scroll', area: 'list' }
  const rows = (
    scrolls
      ? barBeside(
          body.slice(offset, offset + room),
          { total: body.length, shown: room, offset, rows: room },
          'list',
          width - 1,
          state,
          skin,
          followed ? { at: offset } : {},
        )
      : body
  ).map((row) => ({ text: row.text, hits: [rowHit(0, width, wheel), ...row.hits] }))
  while (rows.length < room) rows.push(blank(width))
  return stack([...top, ...rows, foot].slice(0, height))
}

/**
 * A thread of the list: its first message, how many are new and when it was last active; under it
 * its channel, who answered last and how that begins.
 */
function threadItem(
  thread: Thread,
  state: AppState,
  facts: ThreadsFacts,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): ListItem {
  const target = act(`${THREADS_ACTIONS.thread}${thread.key}`)
  const chosen = (state.threads.thread ?? state.threads.all?.pick) === thread.key
  const band: Band | null = chosen
    ? 'selected'
    : pointingIn(pointer.hover, [target])
      ? 'hovered'
      : null
  const loud = thread.unread > 0
  const replies = newReplies(thread)
  const first = new Row(Math.max(0, width - TAB_EDGES), skin, pointer)
  if (thread.waiting > 0) first.text('? ', skin.waiting, target)
  else first.text(loud ? '● ' : '  ', skin.signal, target)
  const fresh = replies > 0 ? `${Math.min(replies, 99)} new` : ''
  const age = ageOf(thread.last, frame.now ?? 0, frame.date ?? clockOf(frame))
  const right = [fresh, age].filter(Boolean).join('  ')
  first.text(
    shortened(questionOf(thread, facts), Math.max(1, first.width - 4 - widthOf(right))),
    chosen || loud ? skin.you : skin.tab,
    target,
  )
  first.right((r) => {
    if (fresh) r.text(fresh, skin.signal, target).space(age ? 2 : 1)
    if (age) r.text(age, skin.hint, target).space()
  })
  const second = new Row(Math.max(0, width - TAB_EDGES), skin, pointer).space(2)
  const tag = automationTag(thread, frame, Math.max(8, Math.floor(second.width / 3)))
  const end = tag === null ? 0 : widthOf(tag.label) + 2
  second
    .text(
      shortened(
        placeLabel(thread.channels[0] ?? thread.home, facts.area),
        Math.max(4, Math.floor((second.width - end) / 2)),
      ),
      skin.where,
      target,
    )
    .space(2)
  const last = newestSaid(thread)
  if (last !== null) {
    const words = last.says || facts.begins?.get(beginsKey(thread.key, last.n)) || '…'
    second.text(
      shortened(
        `${whoSaid(last, thread, facts.owners?.all)}: ${printable(firstLine(words.trim()))}`,
        Math.max(1, second.width - second.used - end - 1),
      ),
      skin.hint,
      target,
    )
  }
  if (tag !== null)
    second.right((r) =>
      r
        .text(
          tag.label,
          pointingIn(pointer.hover, [tag.target]) ? skin.link : skin.hint,
          tag.target,
        )
        .space(),
    )
  return {
    rows: [
      tabbed(width, skin, band, first.build(), target),
      tabbed(width, skin, band, second.build(), target),
    ],
    band,
  }
}

/** What a thread begins with, in a line. */
const questionOf = (thread: Thread, facts: ThreadsFacts): string =>
  printable(
    firstLine(thread.root === null ? thread.title : rootWords(thread.root, thread, facts)),
  ) || thread.key

/** Where the words of a thread's newest message are, in `ThreadsFacts.begins`. */
export const beginsKey = (thread: string, n: number | undefined): string => `${thread} ${n ?? ''}`

function renderCatchUp(
  state: AppState,
  catching: CatchingUp,
  facts: ThreadsFacts,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const { card } = catching
  const thread = card === null ? undefined : facts.fold.byKey.get(card.thread as Thread['key'])
  const back = act(THREADS_ACTIONS.back)
  const head = new Row(width, skin, pointer)
    .space()
    .text('‹ ', pointingIn(pointer.hover, [back]) ? skin.link : skin.where, back)
    .text('Catch up', skin.you)
  if (card !== null)
    head.space(2).text(`${catching.at + 1} of ${catching.order.length}`, skin.signal)
  const undo = catching.done.length > 0
  head.right((r) => {
    if (undo) r.chip('Undo', act(THREADS_ACTIONS.undo)).text(' u', skin.hint).space()
  })
  const top = [head.build(), rule(width, skin)]
  const said = catching.said
    ? [
        new Row(width, skin)
          .space()
          .text(shortened(catching.said, width - 2), skin.done)
          .build(),
      ]
    : [blank(width)]
  const keys = (text: string) =>
    new Row(width, skin)
      .space()
      .text(shortened(text, width - 2), skin.hint)
      .build()
  if (card === null || thread === undefined) {
    const { read, kept } = tally(catching.done)
    const body = [
      ...said,
      ...wrapWords(caughtUpSays(read, kept), width - 2).map((text) =>
        new Row(width, skin).space().text(text, skin.you).build(),
      ),
      blank(width),
      new Row(width, skin, pointer).space().chip('Threads', back).text(' b', skin.hint).build(),
    ]
    while (body.length < height - top.length - 1) body.push(blank(width))
    return stack([...top, ...body.slice(0, height - top.length - 1), keys(END_KEYS)])
  }
  const { lines, later } = onCard(thread, card)
  const clock = clockOf(frame)
  const replies = facts.replies?.thread === thread.key ? facts.replies.words : undefined
  const open = act(`${THREADS_ACTIONS.thread}${thread.key}`)
  const lay = (w: number): Line[] => {
    const where = new Row(w, skin, pointer)
      .space()
      .text(placeLabel(thread.channels[0] ?? thread.home, facts.area), skin.where)
    const tag = automationTag(thread, frame, Math.max(8, w - where.used - 3))
    if (tag !== null)
      where
        .space(2)
        .text(
          tag.label,
          pointingIn(pointer.hover, [tag.target]) ? skin.link : skin.hint,
          tag.target,
        )
    const rows: Line[] = [where.build()]
    // What it hangs from, unless that is itself what is new, which is said in full below.
    if (!lines.some((one) => one.seq === thread.root?.seq)) {
      const root = thread.root
      const filed = root?.says === '' && root.n !== undefined ? replies?.get(root.n) : undefined
      const words = printable(
        filed ?? (root === null ? thread.title : rootWords(root, thread, facts)),
      )
      const wrapped = wrapWords(words, w - 2)
      wrapped.slice(0, QUESTION_LINES).forEach((text, i) => {
        const cut = i === QUESTION_LINES - 1 && wrapped.length > QUESTION_LINES
        rows.push(
          new Row(w, skin, pointer)
            .space()
            .text(cut ? shortened(`${text} …`, w - 2) : text, skin.you, open)
            .build(),
        )
      })
    }
    rows.push(...dayRows(null, true, w, skin))
    rows.push(
      ...messageRows(
        lines,
        thread,
        w,
        skin,
        pointer,
        clock,
        new Map((frame.waiting ?? []).map((one) => [one.key, one])),
        facts.owners?.all,
        replies,
        undefined,
        { facts, now: frame.now ?? 0, spin: spinAt(frame) },
      ),
    )
    if (later > 0)
      rows.push(blank(w), new Row(w, skin).space().text(`${later} more new`, skin.signal).build())
    return rows
  }
  const keep = act(`${THREADS_ACTIONS.keep}${card.upTo} ${card.thread}`)
  const read = act(`${THREADS_ACTIONS.read}${card.upTo} ${card.thread}`)
  const more: Control[] = [
    { label: 'Open thread', target: open },
    { label: 'Reply', target: act(THREADS_ACTIONS.reply) },
  ]
  const foot: Line[] = [...said]
  const buttons = new Row(width, skin, pointer)
    .space()
    .button('← Keep unread', keep)
    .space()
    .button('Mark as read →', read, 'primary')
  const beside = more.reduce((sum, one) => sum + widthOf(one.label) + 3, 1)
  if (buttons.used + beside <= width) {
    buttons.space()
    for (const one of more) buttons.space().chip(one.label, one.target)
    foot.push(buttons.build())
  } else
    foot.push(
      ...controls(width, skin, pointer, more),
      ...controls(width, skin, pointer, [
        { label: 'Keep unread', target: keep },
        { label: 'Mark as read', target: read, look: 'primary' },
      ]),
    )
  foot.push(keys(widthOf(CARD_KEYS) > width - 2 ? CARD_SHORT : CARD_KEYS))
  const room = Math.max(1, height - top.length - foot.length)
  const body = paged(lay, room, width, 'page', state, skin)
  while (body.length < room) body.push(blank(width))
  return stack([...top, ...body, ...foot].slice(0, height))
}
