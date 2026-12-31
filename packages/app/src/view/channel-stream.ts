import {
  type Askable,
  mentionsIn,
  printable,
  printableLines,
  streamState,
  TADE,
  type Thread,
  type ThreadAnswerer,
  type ThreadLine,
  whoAnswers,
} from '@tade/core/pure'
import type { ChannelAnswersShown, ThreadsFacts } from '../frame.ts'
import type { Hit, Target } from '../hits.ts'
import { pointingIn } from '../hits.ts'
import { type AppState, spinner } from '../model.ts'
import type { Skin } from '../skin.ts'
import { blank, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { shortened, wrapWords } from './text.ts'
import { ageOf } from './thread-list.ts'

// A channel as Slack draws one: each thread's own message in the order it was said, newest at the
// foot, and under it who answered, how many replies and what is happening there now. And who
// answers what is typed, said the same way on the line, in a channel's head and in a thread's.
//
// The messages are `@tade/core`'s (`channelStream`'s rule, `Thread.root`); this only draws them.
//
// Pure, like every region: no `node:` import, no clock read (`now` is handed in).

type Drawn1 = { text: string; hits: Hit[] }

/** How many lines of a message its channel shows: the rest is in its thread. */
export const ROOT_LINES = 3

/** What somebody is called by their id: an orchestrator by its own name, an agent by its task's. */
export function calledName(id: string, facts: Pick<ThreadsFacts, 'owners'> | null): string {
  if (id.startsWith('here/')) return 'its agent'
  if (id.includes('/')) return printable(id.slice(id.indexOf('/') + 1))
  const known = facts?.owners?.all.find((one) => one.id === id)
  return known ? printable(known.name) : 'Tade'
}

/** Who answers, as the box and the heads say them: `Tade`, `a new agent`, `nobody`. */
export function answererName(
  who: ThreadAnswerer,
  owner: string,
  facts: Pick<ThreadsFacts, 'owners'> | null,
  fresh = false,
): string {
  if (who === 'nobody') return 'nobody'
  if (who === 'agent') return fresh ? 'a new agent' : 'its agent'
  return calledName(who === 'orchestrator' ? owner : who, facts)
}

/** Who answers in a channel's new threads now: what the box chose for the next one, else its own setting. */
export function answersHere(
  state: Pick<AppState, 'threads'>,
  facts: ThreadsFacts | null,
  channel: string,
): { who: ChannelAnswersShown; name: string } {
  const chosen = state.threads.draft?.place === channel ? state.threads.draft.with : undefined
  const who = chosen ?? facts?.answers?.get(channel) ?? 'orchestrator'
  const place = facts?.area.channels.find((one) => one.key === channel)
  return { who, name: answererName(who, place?.owner ?? TADE, facts, true) }
}

/**
 * Who the words on the line go to, as they are typed: whoever they mention, else `usual`; and the
 * `@names` in them that are nobody here, so a slip is seen before it is sent.
 */
export function goesTo(
  text: string,
  usual: string,
  known: readonly Askable[] | undefined,
  facts: Pick<ThreadsFacts, 'owners'> | null,
): { to: string; trouble: string | null } {
  if (known === undefined || mentionsIn(text).length === 0) return { to: usual, trouble: null }
  const going = whoAnswers({ text, with: 'nobody', owner: TADE, own: null, known })
  const named = going.to.map((id) => calledName(id, facts))
  const trouble =
    going.refused ??
    (going.unknown.length > 0 ? `@${going.unknown.join(', @')} is nobody here` : null)
  return { to: named.length > 0 ? named.join(', ') : usual, trouble }
}

/** Who a message is by, as its channel says it. */
function saidBy(line: ThreadLine, thread: Thread, facts: ThreadsFacts): string {
  if (line.by === 'you' || line.by === 'device') return 'you'
  if (line.from !== undefined) return calledName(line.from, facts)
  if (line.by === 'agent') {
    const task = line.task ?? thread.task
    return task ? calledName(task, facts) : 'its agent'
  }
  // An automation's message is its own: named for it, never a bare `watch`.
  if (thread.kind === 'run' || thread.kind === 'finding' || line.by === 'watch')
    return shortened(printable(thread.title), 32) || 'automation'
  return line.owner ? calledName(line.owner, facts) : 'Tade'
}

/** What is happening in a thread, in the words its message's last line says, and the tone of it. */
export function happeningIn(
  thread: Thread,
  facts: ThreadsFacts,
  now: number,
  skin: Skin,
): { text: string; tone: (text: string) => string } | null {
  const own = facts.agents?.get(thread.key) === 'working'
  const state = streamState(
    thread,
    (agent) => facts.called?.get(agent) === 'working' || (own && agent.startsWith('here/')),
  )
  if (state === null) return null
  const who = state.who === null ? '' : calledName(state.who, facts)
  switch (state.state) {
    case 'asks':
      return { text: '? asks you', tone: skin.waiting }
    case 'failed':
      return { text: `✗ ${who} could not answer`, tone: skin.bad }
    case 'thinking':
      return { text: `${spinner(now)} ${who} is thinking`, tone: skin.busy }
    case 'working':
      return { text: `${spinner(now)} ${who} working`, tone: skin.busy }
  }
}

/** Opens a thread (`THREADS_ACTIONS.thread`, spelled out: `threads.ts` imports this file). */
const OPEN = 'threads-open:'

/** The columns before what hangs under a message. */
const UNDER = 5

/** One message of a channel: who and when, its words, and what hangs under it. */
function rootRows(
  thread: Thread,
  line: ThreadLine,
  width: number,
  state: AppState,
  facts: ThreadsFacts,
  skin: Skin,
  pointer: Pointer,
  now: number,
  clock: (at: number) => string,
  date: (at: number) => string,
): Drawn1[] {
  const target: Target = { kind: 'action', name: `${OPEN}${thread.key}` }
  const open = state.threads.thread === thread.key
  const lit = open || pointingIn(pointer.hover, [target])
  const theirs = line.by === 'you' || line.by === 'device'
  const rows: Drawn1[] = []
  const tone = theirs ? skin.you : line.by === 'agent' ? skin.tab : skin.busy
  const head = new Row(width, skin, pointer)
    .space()
    .text('▌', tone, target)
    .space()
    .text(shortened(saidBy(line, thread, facts), Math.max(6, width - 14)), tone, target)
    .space(2)
    .text(clock(line.at), skin.hint, target)
  if (thread.pinned) head.text('  ★', skin.hint, target)
  if (thread.muted) head.text('  muted', skin.hint, target)
  rows.push(head.build())
  const says = (line.says || facts.roots?.get(thread.key) || printable(thread.title)).trim()
  const words = wrapWords(printableLines(says), Math.max(8, width - 5))
  words.slice(0, ROOT_LINES).forEach((text, i) => {
    const cut = i === ROOT_LINES - 1 && words.length > ROOT_LINES
    rows.push(
      new Row(width, skin, pointer)
        .space(3)
        .text(cut ? shortened(`${text} …`, width - 5) : text, lit ? skin.you : undefined, target)
        .build(),
    )
  })
  const files = line.files?.length ?? 0
  if (files > 0)
    rows.push(
      new Row(width, skin, pointer)
        .space(3)
        .text(`▣ ${files} file${files === 1 ? '' : 's'}`, skin.hint, target)
        .build(),
    )
  // Replies only above nought; what is happening is said whether or not anybody has answered yet.
  const happening = happeningIn(thread, facts, now, skin)
  const loud = thread.unread > 0 && !thread.muted
  if ((thread.replies ?? 0) > 0 || happening !== null) {
    const last = new Row(width, skin, pointer).space()
    last
      .text(loud ? '●' : ' ', skin.signal, target)
      .space()
      .text('└ ', skin.chrome, target)
    const said: string[] = []
    if (thread.answered.length > 0)
      said.push(
        thread.answered
          .slice(-3)
          .map((id) => calledName(id, facts))
          .join(', '),
      )
    const replies = thread.replies ?? 0
    if (replies > 0) said.push(`${replies} ${replies === 1 ? 'reply' : 'replies'}`)
    if (thread.replied !== null) said.push(ageOf(thread.replied, now, date))
    const room = width - UNDER - (happening === null ? 0 : widthOf(happening.text) + 3)
    if (said.length > 0)
      last.text(
        shortened(said.join(' · '), Math.max(4, room)),
        loud ? skin.you : lit ? skin.link : skin.hint,
        target,
      )
    if (happening !== null) {
      if (said.length > 0) last.text(' · ', skin.hint, target)
      last.text(
        shortened(happening.text, Math.max(4, width - last.used - 1)),
        happening.tone,
        target,
      )
    }
    rows.push(last.build())
  }
  return open ? rows.map((row) => ({ ...row, text: skin.selected(row.text) })) : rows
}

/** A day, said across the channel where one ends and the next begins. */
function dayRule(label: string, width: number, skin: Skin): Drawn1 {
  const side = Math.max(1, Math.floor((width - widthOf(label) - 4) / 2))
  const text = ` ${'─'.repeat(side)} ${label} ${'─'.repeat(Math.max(1, width - side - widthOf(label) - 4))}`
  return { text: skin.chrome(text.padEnd(width).slice(0, width)), hits: [] }
}

/** Today, Yesterday, or the day: `Sun 13 Sep`. */
function dayOf(at: number, now: number, date: (at: number) => string): string {
  const day = (moment: number) => date(moment).split(' ').slice(0, 3).join(' ')
  const said = day(at)
  if (said === day(now)) return 'Today'
  return said === day(now - 24 * 60 * 60_000) ? 'Yesterday' : said
}

/** A channel's messages as rows, oldest first, and the row each begins on. */
export function streamRows(
  threads: readonly Thread[],
  width: number,
  state: AppState,
  facts: ThreadsFacts,
  skin: Skin,
  pointer: Pointer,
  now: number,
  clock: (at: number) => string,
  date: (at: number) => string,
): { rows: Drawn1[]; at: Map<string, number> } {
  const rows: Drawn1[] = []
  const at = new Map<string, number>()
  let day = ''
  for (const thread of threads) {
    const line = thread.root
    if (line === null) continue
    const today = dayOf(line.at, now, date)
    if (rows.length > 0) rows.push(blank(width))
    if (today !== day) {
      rows.push(dayRule(today, width, skin), blank(width))
      day = today
    }
    at.set(thread.key, rows.length)
    rows.push(...rootRows(thread, line, width, state, facts, skin, pointer, now, clock, date))
  }
  return { rows, at }
}
