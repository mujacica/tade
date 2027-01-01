import {
  type Askable,
  isNewTo,
  mainOf,
  mentionsIn,
  NEW_AGENT,
  newReplies,
  printable,
  streamState,
  TADE,
  type Thread,
  type ThreadLine,
  whoAnswers,
} from '@tade/core/pure'
import type { ThreadsFacts } from '../frame.ts'
import type { Hit, Target } from '../hits.ts'
import { pointingIn } from '../hits.ts'
import { type AppState, markGlyph, spinner } from '../model.ts'
import type { Skin } from '../skin.ts'
import { blank, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import {
  dayOf,
  dayRows,
  faceOf,
  headOf,
  namesIn,
  resultOf,
  type Speaker,
  speakerOf,
  stripped,
  UNDER_NAME,
  whenOf,
  wordRows,
} from './message.ts'
import { shortened } from './text.ts'
import { asking, reactionRows } from './thread-work.ts'

// A channel as Slack draws one: each thread's own message in the order it was said, newest at the
// foot, and under it how what was asked goes, the marks of who answered, how many replies, and when
// the last came or what is happening there now — `Reply in thread` where nobody has answered. And whom what is typed asks, said on the line.
//
// The messages are `@tade/core`'s (`channelStream`'s rule, `Thread.root`); this only draws them.
//
// Pure, like every region: no `node:` import, no clock read (`now` is handed in).

type Drawn1 = { text: string; hits: Hit[] }

/** How many lines of a message its channel shows: the rest is in its thread. */
export const ROOT_LINES = 3

/** What somebody is called by their id: an orchestrator by its own name, an agent by its task's. */
export function calledName(id: string, facts: Pick<ThreadsFacts, 'owners'> | null): string {
  if (id === NEW_AGENT) return 'a new agent'
  if (id.startsWith('here/')) return 'its agent'
  if (id.includes('/')) return printable(id.slice(id.indexOf('/') + 1))
  const known = facts?.owners?.all.find((one) => one.id === id)
  return known ? printable(known.name) : 'Tade'
}

/** Whom the words on the line ask, as they are typed. */
export interface GoesTo {
  /** By id; empty where it is refused, or who is here is still being read. */
  ids: readonly string[]
  /** What they are called; empty where it is refused; that who is here is still being read. */
  to: string
  /** Why it would not go, or an `@name` in it that is nobody here: seen before it is sent. */
  trouble: string | null
}

/** Whom the words on the line ask: whoever they mention, else `owner`, whose the channel is. */
export function goesTo(
  text: string,
  quoted: readonly number[] | undefined,
  known: readonly Askable[] | undefined,
  facts: Pick<ThreadsFacts, 'owners'> | null,
  owner: string = TADE,
): GoesTo {
  const typed = mentionsIn(text).filter((one) => !quoted?.includes(one.from))
  // Who is here is read once a name is typed (`wire/mentions.ts`): plain words need no list.
  if (typed.length === 0) return { ids: [owner], to: calledName(owner, facts), trouble: null }
  // Never said to go to it while that is not known: they may be somebody.
  if (known === undefined) return { ids: [], to: 'reading who is here', trouble: null }
  const going = whoAnswers({ text, quoted, known })
  const trouble =
    going.refused ??
    (going.unknown.length > 0 ? `@${going.unknown.join(', @')} is nobody here` : null)
  const named = going.to.map((id) => calledName(id, facts))
  return { ids: going.to, to: named.join(', '), trouble }
}

/** Who a message is by, as its channel and the top of its thread say it. */
export function saidBy(line: ThreadLine, thread: Thread, facts: ThreadsFacts): Speaker {
  const owners = facts.owners?.all
  const by = (name: string, auto = false) => speakerOf(line, thread, name, owners, auto)
  if (line.by === 'you' || line.by === 'device') return by('You')
  if (line.from !== undefined) return by(calledName(line.from, facts))
  if (line.by === 'agent') {
    const task = line.task ?? thread.task
    return by(task ? calledName(task, facts) : 'its agent')
  }
  // An automation's message is its own: named for it, never a bare `watch`.
  if (thread.kind === 'run' || thread.kind === 'finding' || line.by === 'watch')
    return by(shortened(printable(thread.title), 32) || 'automation', true)
  return by(line.owner ? calledName(line.owner, facts) : 'Tade')
}

/** What a thread's first message says: its words, else those its file keeps, else its title. */
export function rootWords(line: ThreadLine, thread: Thread, facts: ThreadsFacts): string {
  return (line.says || facts.roots?.get(thread.key) || printable(thread.title)).trim()
}

/**
 * What is happening in a thread, in the words its message's last line says — away's own
 * (`askSays`) — and the tone of it. `named` is false inside the thread itself, where whose state
 * it is goes without saying and its foot says what they do. `spin` turns the working mark.
 */
export function happeningIn(
  thread: Thread,
  facts: ThreadsFacts,
  spin: number,
  skin: Skin,
  named = true,
): { text: string; tone: (text: string) => string } | null {
  const own = facts.agents?.get(thread.key) === 'working'
  const state = streamState(
    thread,
    (agent) => facts.called?.get(agent) === 'working' || (own && agent.startsWith('here/')),
    mainOf(facts.talks?.get(thread.key)),
  )
  if (state === null) return null
  if (state.state === 'asks')
    return { text: `${markGlyph('needs-you')} Needs you`, tone: skin.waiting }
  const failed = state.state === 'failed'
  const tone = failed ? skin.bad : skin.busy
  // Who is asked, and who could not answer, its foot says by name: said twice they could differ.
  if (!named) return { text: state.state === 'working' ? `${spinner(spin)} working` : '', tone }
  const id = state.who ?? ''
  const ask = thread.asks.find((one) => one.to === id)
  const { says, ahead } = asking(
    thread,
    {
      id,
      name: calledName(id, facts),
      failed,
      ...(state.state === 'thinking' && ask ? { seq: ask.seq } : {}),
    },
    facts,
  )
  if (ahead > 0) return { text: says, tone }
  return { text: `${failed ? markGlyph('failed') : spinner(spin)} ${says}`, tone }
}

/** Opens a thread (`THREADS_ACTIONS.thread`, spelled out: `threads.ts` imports this file). */
const OPEN = 'threads-open:'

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
  spin: number,
  clock: (at: number) => string,
  date: (at: number) => string,
): Drawn1[] {
  const target: Target = { kind: 'action', name: `${OPEN}${thread.key}` }
  const open = state.threads.thread === thread.key
  const lit = open || pointingIn(pointer.hover, [target])
  const typed = line.by === 'you' || line.by === 'device'
  const rows: Drawn1[] = []
  const row = () => new Row(width, skin, pointer)
  const head = headOf(row().space(), saidBy(line, thread, facts), clock(line.at), target)
  if (thread.pinned) head.text('  ★', skin.hint, target)
  if (thread.muted) head.text('  muted', skin.hint, target)
  rows.push(head.build())
  const result = resultOf(line)
  const room = Math.max(8, width - UNDER_NAME - 1 - (result === null ? 0 : 2))
  const names = namesIn(line, thread, (id) => calledName(id, facts))
  const words = wordRows(
    rootWords(line, thread, facts),
    typed,
    room,
    names,
    skin,
    lit ? skin.you : undefined,
  ).filter((text) => stripped(text) !== '')
  words.slice(0, ROOT_LINES).forEach((text, i) => {
    const cut = i === ROOT_LINES - 1 && words.length > ROOT_LINES
    const said = row().space(UNDER_NAME)
    if (result !== null) said.text('▌ ', skin[result], target)
    rows.push(
      said.text(cut ? shortened(`${text.trimEnd()} …`, room) : text, undefined, target).build(),
    )
  })
  const files = line.files?.length ?? 0
  if (files > 0)
    rows.push(
      row()
        .space(UNDER_NAME)
        .text(`▣ ${files} file${files === 1 ? '' : 's'}`, skin.hint, target)
        .build(),
    )
  rows.push(...reactionRows(line.seq, facts, UNDER_NAME, width, skin, pointer, spin, target))
  // Replies only above nought; what is happening is said whether or not anybody has answered yet,
  // and stands where the last reply's time would. Neither: the way to be the first.
  const happening = happeningIn(thread, facts, spin, skin)
  const replies = thread.replies ?? 0
  const loud = thread.unread > 0 && !thread.muted
  // How many are new; the dot alone where it is the message itself that is.
  const fresh = loud ? newReplies(thread) : 0
  const mark = fresh > 0 ? `${Math.min(fresh, 99)} new` : '●'
  if (replies === 0 && happening === null) {
    // A count nobody knows is not a thread nobody answered.
    const way = thread.replies === 0 ? 'Reply in thread' : 'View thread'
    const last = row().space(UNDER_NAME).text(way, skin.where, target)
    if (loud) last.space(2).text(mark, skin.signal, target)
    rows.push(last.build())
  } else {
    const last = row().space(UNDER_NAME)
    if (replies > 0) {
      for (const id of new Set(thread.answered.slice(-3))) {
        const face = faceOf(id, calledName(id, facts), facts.owners?.all)
        last.ownerMark(face.letter, face.tone, target)
      }
      if (thread.answered.length > 0) last.space()
      last.text(`${replies} ${replies === 1 ? 'reply' : 'replies'}`, skin.where, target).space(2)
    }
    const when = thread.replied === null ? '' : whenOf(thread.replied, now, clock, date)
    // How many are new is said before when the last came, where there is not room for both.
    const room = width - last.used - (loud ? widthOf(mark) + 3 : 1)
    if (room >= 6 || !loud)
      last.text(
        shortened(happening?.text ?? when, Math.max(4, room)),
        happening?.tone ?? skin.hint,
        target,
      )
    if (loud) last.space(2).text(mark, skin.signal, target)
    rows.push(last.build())
  }
  return open ? rows.map((row) => ({ ...row, text: skin.selected(row.text) })) : rows
}

/** Whether a channel's message is one the person has not seen: another's, its thread never read since. */
function unseen(thread: Thread, line: ThreadLine): boolean {
  if (line.by === 'you' || line.by === 'device' || thread.muted || thread.unread === 0) return false
  return isNewTo(thread.read, line)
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
  spin = now,
): { rows: Drawn1[]; at: Map<string, number> } {
  const rows: Drawn1[] = []
  const at = new Map<string, number>()
  let day = ''
  let marked = false
  for (const thread of threads) {
    const line = thread.root
    if (line === null) continue
    const today = dayOf(line.at, now, date)
    const first = !marked && unseen(thread, line)
    if (first) marked = true
    if (rows.length > 0) rows.push(blank(width))
    if (today !== day || first)
      rows.push(...dayRows(today === day ? null : today, first, width, skin))
    day = today
    at.set(thread.key, rows.length)
    rows.push(...rootRows(thread, line, width, state, facts, skin, pointer, now, spin, clock, date))
  }
  return { rows, at }
}
