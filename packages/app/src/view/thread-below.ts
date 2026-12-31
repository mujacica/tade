import { printable, type Thread } from '@tade/core/pure'
import type { Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, rowHit, type Target } from '../hits.ts'
import { type AppState, threadDraft } from '../model.ts'
import type { Regions } from '../selection.ts'
import type { Skin } from '../skin.ts'
import { blank, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { barBeside } from './rows.ts'
import { clockOf, shortened } from './text.ts'
import { messageRows, placeLabel, THREADS_ACTIONS, withAgentWords } from './threads.ts'

// The lower pane's Threads tab (THREADS-FLOW.md §6): one tab, a view of the
// thread you opened last, in place of a tab per chat. Its head says what the
// thread is and how its agent stands, with the doors that change it; under
// that its lines, newest at the foot, as the Threads place draws them
// (`messageRows`, `withAgentWords`) — one drawing of a line, not two. The line
// you type on is the orchestrator's box beneath it, sending into this thread
// (`threadTypedInto`).
//
// A thread agent's state is read from the frame (`ThreadTabFacts`), never
// asked here: pure, like every region.

/** The actions the tab's own controls press. */
export const THREAD_TAB_ACTIONS = {
  /** Open this thread in the Threads place: the list, where it is one among the rest. */
  open: 'thread-tab-open',
  /** Its agent: stopped, or started — brought back on its conversation where it ran before. */
  stop: 'thread-tab-stop',
  start: 'thread-tab-start',
  /** `/move`, asked for a place. */
  move: 'thread-tab-move',
} as const

/** How a topic's own agent stands, for the tab's head: what the frame is handed (`wire/thread-tab.ts`). */
export interface ThreadAgentShown {
  /** Its id, `here/k7f2`. */
  agent: string
  /** Running now, stopped after it ran, or never started in this thread. */
  state: 'running' | 'stopped' | 'none'
  /** Since when it has been running (ms), where it is. */
  since?: number
  /** Where it stands, said short: `~`. */
  cwd?: string
}

/**
 * The thread before (`-1`) or after (`1`) `from` in the order the Threads
 * place lists them that has something unread — alt+up and alt+down in the
 * Threads tab. A muted or archived thread counts nothing unread. Null where
 * there is none that way.
 */
export function unreadThreadStep(
  threads: readonly Pick<Thread, 'key' | 'unread' | 'muted' | 'archived'>[],
  from: string,
  by: -1 | 1,
): string | null {
  const at = threads.findIndex((one) => one.key === from)
  const start = at === -1 ? (by === 1 ? -1 : threads.length) : at
  for (let i = start + by; i >= 0 && i < threads.length; i += by) {
    const one = threads[i]
    if (one && one.unread > 0 && !one.muted && !one.archived) return one.key
  }
  return null
}

/** The tab's label: the open thread's title, and its home where there is room for both. */
export function threadTabLabel(
  thread: Thread | null,
  key: string,
  area: ThreadsFacts['area'] | null,
  room: number,
): string {
  const title = thread ? printable(thread.title) || key : key
  const home = thread ? placeLabel(thread.home, area) : ''
  const whole = home !== '' && home !== title ? `# ${title} · ${home}` : `# ${title}`
  if (whole.length <= room) return whole
  return shortened(`# ${title}`, Math.max(6, room))
}

/** How long, in the fewest characters: `3m`, `2h`. */
function forHow(since: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

/**
 * The thread in the Threads tab: its head, then its lines filling `room` rows
 * from the foot, scrolled by `threadScroll` with a bar beside them where there
 * are more than fit. `null` while the threads are being read or the thread has
 * gone, which the caller draws as a line saying so.
 */
export function threadBelow(
  state: AppState,
  frame: Frame,
  width: number,
  room: number,
  skin: Skin,
  pointer: Pointer,
): { rows: { text: string; hits: Hit[] }[]; regions: Regions } {
  const facts = frame.threads
  const key = state.bottomThread
  const draft = threadDraft(state)
  const said = (text: string) => ({
    rows: [new Row(width, skin, pointer).space(1).text(text, skin.hint).build()],
    regions: {},
  })
  if (key === null && draft === null) return said('No thread open.')
  if (facts === undefined) return said('reading the threads…')
  if ('loading' in facts) return said(facts.loading)
  if (key === null && draft !== null) {
    const head = new Row(width, skin, pointer).space(1).text('✎ New thread', skin.you)
    const model = facts.models?.get('draft')
    const about = [
      placeLabel(draft.place, facts.area),
      model ? `${model.label}${model.account ? ` · ${model.account}` : ''}` : null,
    ]
      .filter((one) => one !== null)
      .join(' · ')
    const left = Math.max(0, width - head.used - 3)
    if (left > 1) head.space(2).text(shortened(about, left), skin.hint)
    const rows = [head.build()]
    if (room > 1) rows.push(blank(width))
    if (room > 2)
      rows.push(
        new Row(width, skin, pointer)
          .space(1)
          .text(
            shortened(
              'Nothing written yet. Send the first line to start it.',
              Math.max(1, width - 2),
            ),
            skin.hint,
          )
          .build(),
      )
    return { rows: rows.slice(0, room), regions: {} }
  }
  if (key === null) return said('No thread open.')
  const thread = facts.fold.byKey.get(key) ?? null
  if (thread === null) return said(`${key} is not a thread here any more.`)
  const agent = frame.threadTab?.thread === key ? frame.threadTab.agent : null
  const now = frame.now ?? 0

  // The head: title, what it is and where, and how its agent stands; the doors
  // on the right. The doors are what a narrow pane keeps: the words before
  // them are cut to the room they leave, never the doors to the words.
  const head = new Row(width, skin, pointer).space(1)
  const doors = (r: Row) => {
    const act = (label: string, name: string) =>
      r.chip(label, { kind: 'action', name } satisfies Target).space()
    if (agent?.state === 'running') act('Stop', THREAD_TAB_ACTIONS.stop)
    else if (agent !== null) act('Start agent', THREAD_TAB_ACTIONS.start)
    if (thread.kind === 'topic') act('Move…', THREAD_TAB_ACTIONS.move)
    act(thread.pinned ? 'Unpin' : 'Pin', `${THREADS_ACTIONS.pin}${thread.key}`)
  }
  const probe = new Row(width, skin)
  doors(probe)
  const left = () => Math.max(0, width - head.used - probe.used - 2)
  head.text(shortened(printable(thread.title) || key, Math.max(8, Math.floor(width / 4))), skin.you)
  // Where it is and what it runs on, never what kind of thread it is (design §4.1).
  const what = [placeLabel(thread.home, facts.area)]
  const model = facts.models?.get(key)
  if (model) what.push(`${model.label}${model.account ? ` · ${model.account}` : ''}`)
  if (thread.messages !== null && thread.messages > 0)
    what.push(`${thread.messages} msg${thread.messages === 1 ? '' : 's'}`)
  if (thread.task) what.push(thread.task)
  const about = what.join(' · ')
  const running = agent?.state === 'running'
  const standing =
    agent === null || agent.state === 'none'
      ? ''
      : running
        ? `◆ ${[
            `agent ${agent.agent}`,
            `running${agent.since ? ` ${forHow(agent.since, now)}` : ''}`,
            ...(agent.cwd ? [`in ${agent.cwd}`] : []),
          ].join(' · ')}`
        : `◆ agent ${agent.agent} stopped · type to bring it back`
  // How its agent stands outranks what kind of thread it is and where: where
  // both do not fit, the kind and home go first.
  const both = standing === '' || left() >= widthOf(about) + widthOf(standing) + 5
  if (both && left() > 4) head.space(2).text(shortened(about, left() - 2), skin.hint)
  if (standing !== '' && left() > 8)
    head
      .space(both ? 3 : 2)
      .text(shortened(standing, left() - 3), running ? skin.busy : skin.waiting)
  head.right(doors)
  const rows = [head.build()]
  if (room <= 1) return { rows: rows.slice(0, room), regions: {} }

  // The lines, as the Threads place draws them, with what its agent said put in among them.
  const inner = width - 1
  const clock = clockOf(frame)
  const cards = new Map((frame.waiting ?? []).map((one) => [one.key, one]))
  const heard = facts.said?.thread === key ? facts.said : null
  const lines = withAgentWords(thread.lines, heard?.words ?? [], thread.left > 0)
  const body: { text: string; hits: Hit[] }[] = []
  if (thread.left > 0)
    body.push(
      new Row(inner, skin, pointer)
        .space(1)
        .text(`${thread.left} earlier lines`, skin.hint)
        .build(),
    )
  const replies = facts.replies?.thread === key ? facts.replies.words : undefined
  body.push(
    ...messageRows(
      lines,
      thread,
      inner,
      skin,
      pointer,
      clock,
      cards,
      facts.owners?.all,
      replies,
      () => false,
      () => null,
      { facts, now },
    ),
  )
  if (lines.length === 0)
    body.push(
      new Row(inner, skin, pointer).space(1).text('Nothing said here yet.', skin.hint).build(),
    )
  if (heard !== null && heard.words === null)
    body.push(
      new Row(inner, skin, pointer)
        .space(1)
        .text('reading what its agent said…', skin.hint)
        .build(),
    )

  // A row of room under the head, then the lines from the foot, scrolled back by `threadScroll`.
  rows.push(blank(width))
  const shown = Math.max(0, room - rows.length)
  const scroll = Math.min(state.threadScroll, Math.max(0, body.length - shown))
  const end = body.length - scroll
  const seen = body.slice(Math.max(0, end - shown), end)
  const padded: { text: string; hits: Hit[] }[] = []
  for (let gap = shown - seen.length; gap > 0; gap--) padded.push(blank(inner))
  padded.push(...seen)
  const top = rows.length
  const view = {
    total: Math.max(body.length, shown),
    shown,
    offset: Math.max(0, body.length - shown - scroll),
    rows: shown,
  }
  for (const row of barBeside(padded, view, 'thread', inner, state, skin)) {
    rows.push({ text: row.text, hits: [rowHit(0, width, WHEEL), ...row.hits] })
  }
  const regions: Regions = {
    thread: {
      lines: body.map((row) => row.text),
      first: 0,
      offset: Math.max(0, end - shown),
      row: top + Math.max(0, shown - seen.length),
      rows: seen.length,
    },
  }
  return { rows, regions }
}

/** Under everything in the lines, the wheel. */
const WHEEL: Target = { kind: 'scroll', area: 'thread' }
