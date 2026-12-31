import {
  type Askable,
  mentionsIn,
  printable,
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

// A channel as Slack draws one: each thread's own message in the order it was said, newest at the
// foot, and under it the marks of who answered, how many replies, and when the last came or what
// is happening there now. And who answers what is typed, said the same way on the line, in a
// channel's head and in a thread's.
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
 * What is happening in a thread, in the words its message's last line says, and the tone of it.
 * `named` is false inside the thread itself, where whose state it is goes without saying.
 */
export function happeningIn(
  thread: Thread,
  facts: ThreadsFacts,
  now: number,
  skin: Skin,
  named = true,
): { text: string; tone: (text: string) => string } | null {
  const own = facts.agents?.get(thread.key) === 'working'
  const state = streamState(
    thread,
    (agent) => facts.called?.get(agent) === 'working' || (own && agent.startsWith('here/')),
  )
  if (state === null) return null
  const who = named && state.who !== null ? `${calledName(state.who, facts)} ` : ''
  switch (state.state) {
    case 'asks':
      return { text: '? asks you', tone: skin.waiting }
    case 'failed':
      return { text: `✗ ${who}could not answer`, tone: skin.bad }
    case 'thinking':
      return { text: `${spinner(now)} ${who}${named ? 'is ' : ''}thinking`, tone: skin.busy }
    case 'working':
      return { text: `${spinner(now)} ${who}working`, tone: skin.busy }
  }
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
  // Replies only above nought; what is happening is said whether or not anybody has answered yet,
  // and stands where the last reply's time would.
  const happening = happeningIn(thread, facts, now, skin)
  const replies = thread.replies ?? 0
  if (replies > 0 || happening !== null) {
    const loud = thread.unread > 0 && !thread.muted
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
    last.text(
      shortened(happening?.text ?? when, Math.max(4, width - last.used - (loud ? 3 : 1))),
      happening?.tone ?? skin.hint,
      target,
    )
    if (loud) last.space().text('●', skin.signal, target)
    rows.push(last.build())
  }
  return open ? rows.map((row) => ({ ...row, text: skin.selected(row.text) })) : rows
}

/** Whether a channel's message is one the person has not seen: another's, its thread never read since. */
function unseen(thread: Thread, line: ThreadLine, facts: ThreadsFacts): boolean {
  if (line.by === 'you' || line.by === 'device' || thread.muted || thread.unread === 0) return false
  return line.at > (facts.seen?.get(thread.key) ?? 0)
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
  let marked = false
  for (const thread of threads) {
    const line = thread.root
    if (line === null) continue
    const today = dayOf(line.at, now, date)
    const first = !marked && unseen(thread, line, facts)
    if (first) marked = true
    if (rows.length > 0) rows.push(blank(width))
    if (today !== day || first)
      rows.push(...dayRows(today === day ? null : today, first, width, skin))
    day = today
    at.set(thread.key, rows.length)
    rows.push(...rootRows(thread, line, width, state, facts, skin, pointer, now, clock, date))
  }
  return { rows, at }
}
