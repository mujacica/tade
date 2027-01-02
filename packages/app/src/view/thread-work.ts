import {
  askSays,
  liveOf,
  mainOf,
  printable,
  REACTION_WORDS,
  type ReactionState,
  runDuration,
  type Thread,
  type ThreadLive,
  type ThreadLiveState,
  talkDoing,
  workedElapsed,
} from '@tade/core/pure'
import type { ThreadsFacts } from '../frame.ts'
import { type Hit, pointingIn, type Target } from '../hits.ts'
import { type AgentMark, MARK_TONES, markGlyph, spinner } from '../model.ts'
import type { Skin } from '../skin.ts'
import { type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { shortened, wrapWords } from './text.ts'

// How the work asked for in a thread goes, as the window draws it: one live message per piece of
// work, changed in place; one mark under each message that asked for something; and who is thinking,
// at the thread's foot and on its channel's line. Every state and word is `@tade/core`'s
// (`thread-updates.ts`), which away and the apps draw too: this file only picks marks and tones.
//
// `spin` is the moment the working mark is turned to: the frame's own, or 0 for somebody who asked
// for less movement, where it stands still and the clock beside it goes on.
//
// Pure, like every region: no `node:` import, no clock read.

type Drawn1 = { text: string; hits: Hit[] }
type Tone = 'busy' | 'hint' | 'waiting' | 'bad' | 'done'

/** The moment a frame turns its working marks to (`spin`). */
export const spinAt = (frame: { now?: number; reduceMotion?: boolean }): number =>
  frame.reduceMotion === true ? 0 : (frame.now ?? 0)

/** Who somebody asked is, by what they are `called`: a thread's own agent has no name, so as away says it. */
export const askedName = (id: string, called: string): string =>
  id.startsWith('here/') ? 'Agent' : called

/** What an agent does in the turn it is on, in the agent rows' words; null between turns. */
export function doingIn(thread: Thread, agent: string, facts: ThreadsFacts): string | null {
  if (facts.called?.get(agent) !== 'working' && !agent.startsWith('here/')) return null
  const own = agent.startsWith('here/') ? facts.doing?.get(thread.key) : undefined
  // Its row's words for an agent in no turn are no turn's.
  const said = own === 'Idle' || own === 'Waits for you' ? null : own
  return said ?? facts.doing?.get(agent) ?? facts.jobs?.get(agent)?.doing ?? null
}

/** Who is on a question, in `askSays`' words: what they do now, or how many they answer first. */
export function asking(
  thread: Thread,
  who: { id: string; name: string; seq?: number; failed?: boolean },
  facts: ThreadsFacts,
): { says: string; ahead: number } {
  const ahead = who.seq === undefined ? 0 : (facts.ahead?.get(who.seq) ?? 0)
  const doing = who.id.includes('/')
    ? doingIn(thread, who.id, facts)
    : talkDoing(facts.talks?.get(thread.key), who.id, who.seq ?? null)
  const says = askSays(askedName(who.id, who.name), {
    ahead,
    doing: doing === null ? null : printable(doing),
    failed: who.failed === true,
  })
  return { says, ahead }
}

/** A live message's mark, and the tone it and its words are drawn in: the agent rows'. */
export function liveMark(is: ThreadLiveState, spin: number): { glyph: string; tone: Tone } {
  switch (is) {
    case 'queued':
      return { glyph: markGlyph('queued'), tone: 'hint' }
    case 'declined':
      return { glyph: '⊘', tone: 'hint' }
    case 'unknown':
      return { glyph: '·', tone: 'hint' }
    default:
      return { glyph: markGlyph(is as AgentMark, spin), tone: MARK_TONES[is as AgentMark] }
  }
}

/** Each mark under a message: its glyph, still but for the one that works, and its tone. */
function reactionMark(is: ReactionState, spin: number): { glyph: string; tone: Tone } {
  switch (is) {
    case 'seen':
      return { glyph: markGlyph('queued'), tone: 'hint' }
    case 'working':
      return { glyph: spinner(spin), tone: 'busy' }
    case 'needs_you':
      return { glyph: markGlyph('needs-you'), tone: 'waiting' }
    case 'done':
      return { glyph: markGlyph('done'), tone: 'done' }
    case 'failed':
      return { glyph: markGlyph('failed'), tone: 'bad' }
    case 'declined':
      return { glyph: '⊘', tone: 'hint' }
  }
}

/** The mark under a message of the person's, a row of its own; none where it has none. */
export function reactionRows(
  seq: number,
  facts: ThreadsFacts | undefined,
  indent: number,
  width: number,
  skin: Skin,
  pointer: Pointer,
  spin: number,
  target?: Target,
): Drawn1[] {
  const is = facts?.marks?.get(seq)
  if (is === undefined) return []
  const { glyph, tone } = reactionMark(is, spin)
  return [
    new Row(width, skin, pointer)
      .space(indent)
      .reaction(`${glyph} ${REACTION_WORDS[is]}`, tone, target)
      .build(),
  ]
}

/** What a piece of work says now: the window's word, else what its thread alone can say of it. */
export function liveIn(
  thread: Pick<Thread, 'jobs'>,
  task: string,
  facts: ThreadsFacts | undefined,
): ThreadLive {
  const known = facts?.live?.get(task)
  if (known !== undefined) return known
  const job = thread.jobs?.find((one) => one.task === task)
  return liveOf(job ?? { task, seq: 0, at: 0, for: null, ended: null }, {
    called: facts?.called?.get(task) ?? 'unknown',
    doing: facts?.jobs?.get(task)?.doing ?? null,
    worked: null,
  })
}

/** How long it has worked, as the agent rows say it, its turn under way counted here. */
export function workedSays(live: Pick<ThreadLive, 'worked'>, now: number): string {
  const { worked } = live
  if (worked === null) return ''
  const ms = workedElapsed({ ms: worked.ms, since: worked.since, unknown: worked.atLeast }, now)
  return ms === null ? '' : `${worked.atLeast ? '≥' : ''}${runDuration(ms)}`
}

/** What opens the agent, on the live message's head. */
const OPENS = 'Open agent ›'

/**
 * Work made in a thread, drawn once at the line it was made however much it does: what it is
 * called, how it stands and what it does now, how long it has worked and what it runs on, and its
 * own steps where it has them. Pressed anywhere, or by `o`, it opens the agent, whose whole
 * conversation is its own.
 */
export function workRows(
  thread: Pick<Thread, 'jobs'>,
  work: { task: string; called: string },
  indent: number,
  width: number,
  skin: Skin,
  pointer: Pointer,
  facts: ThreadsFacts | undefined,
  now: number,
  spin: number,
): Drawn1[] {
  const go: Target = { kind: 'action', name: `show-agent:${work.task}` }
  const lit = pointingIn(pointer.hover, [go])
  // A narrow pane gives the card its margin: its states fit in the words they are said in.
  const inner = Math.max(16, width - indent - (width < 48 ? 1 : 3))
  const live = liveIn(thread, work.task, facts)
  const job = facts?.jobs?.get(work.task)
  const edge = lit ? skin.link : skin.chrome
  const right = inner >= widthOf(OPENS) + 16 ? ` ${OPENS} ` : ''
  const name = shortened(work.called, inner - widthOf(right) - 6)
  const row = () => new Row(width, skin, pointer).space(indent)
  const top = row().text('┌ ', edge, go).text(name, skin.you, go)
  const rule = Math.max(0, inner - widthOf(name) - widthOf(right) - (right === '' ? 4 : 5))
  top.text(` ${'─'.repeat(rule)}`, edge, go)
  if (right !== '') top.text(right, lit ? skin.link : skin.where, go).text('─', edge, go)
  top.text('┐', edge, go)
  const line = (draw: (row: Row, room: number) => void): Drawn1 => {
    const one = row().text('│ ', edge, go)
    draw(one, inner - 4)
    return one
      .space(Math.max(0, inner + indent - 1 - one.used))
      .text('│', edge, go)
      .build()
  }
  const out = [top.build()]
  // Words with no room on their row go on to the next, in from the mark they are after.
  const words = (
    text: string,
    tone: ((text: string) => string) | undefined,
    mark?: { glyph: string; tone: (text: string) => string },
  ) => {
    const before = mark === undefined ? 0 : 2
    for (const [n, part] of wrapWords(text, Math.max(8, inner - 4 - before)).entries())
      out.push(
        line((one) => {
          if (mark !== undefined) one.text(n === 0 ? `${mark.glyph} ` : '  ', mark.tone, go)
          one.text(part, tone, go)
        }),
      )
  }
  const title = job?.title ? printable(job.title).trim() : ''
  if (title !== '' && title !== work.called) words(title, undefined)
  const { glyph, tone } = liveMark(live.is, spin)
  const rest = [workedSays(live, now), job?.model ? printable(job.model) : '']
    .filter(Boolean)
    .join(' · ')
  // By the room and never by the words, so what it does changes in place and moves nothing under it.
  const beside = inner >= 40
  out.push(
    line((one, room) => {
      const after = beside && rest !== '' ? ` · ${rest}` : ''
      const says = shortened(printable(live.says), Math.max(8, room - 2 - widthOf(after)))
      one.text(`${glyph} ${says}`, skin[tone], go)
      const left = room - 2 - widthOf(says)
      if (after !== '' && left > 4) one.text(shortened(after, left), skin.hint, go)
    }),
  )
  if (!beside && rest !== '')
    out.push(line((one, room) => one.space(2).text(shortened(rest, room - 2), skin.hint, go)))
  if (live.steps !== null) {
    const { done, of, list } = live.steps
    words(`${done} of ${of} steps`, skin.hint)
    for (const step of list)
      words(
        printable(step.text),
        step.state === 'doing' ? undefined : skin.hint,
        step.state === 'done'
          ? { glyph: markGlyph('done'), tone: skin.done }
          : step.state === 'doing'
            ? { glyph: live.is === 'working' ? spinner(spin) : '●', tone: skin.busy }
            : { glyph: '○', tone: skin.hint },
      )
  }
  out.push(
    row()
      .text(`└${'─'.repeat(Math.max(0, inner - 2))}┘`, edge, go)
      .build(),
  )
  return out
}

/**
 * What a thread waits for, at its foot: who is thinking or what they do now, each said once, and —
 * where somebody could not answer — who, with Try again. Its own agent at a turn nobody asked
 * for is said the same way.
 */
export function waitRows(
  thread: Thread,
  facts: ThreadsFacts,
  called: (id: string) => string,
  retry: Target,
  width: number,
  skin: Skin,
  pointer: Pointer,
  spin: number,
): Drawn1[] {
  const row = () => new Row(width, skin, pointer).space()
  // Wrapped rather than cut: how many come first is at the end of it.
  const said = (text: string, ahead: number) =>
    wrapWords(ahead > 0 ? text : `${spinner(spin)} ${text}`, Math.max(8, width - 2)).map((part) =>
      row().text(part, skin.busy).build(),
    )
  const out: Drawn1[] = []
  const own = facts.agents?.get(thread.key) === 'working'
  let theirs = false
  for (const one of thread.asks) {
    if (one.failed !== undefined) continue
    const here = one.to.startsWith('here/')
    // Its own agent is one, however many lines it has still to answer.
    if (here && theirs) continue
    theirs ||= here
    const { says, ahead } = asking(
      thread,
      { id: one.to, name: called(one.to), seq: one.seq },
      facts,
    )
    out.push(...said(says, ahead))
  }
  // On it in its main conversation, where no line here waits for it.
  const main = mainOf(facts.talks?.get(thread.key))
  if (main !== null && !thread.asks.some((one) => one.to === main && one.failed === undefined))
    out.push(...said(asking(thread, { id: main, name: called(main) }, facts).says, 0))
  if (own && !theirs)
    out.push(...said(asking(thread, { id: 'here/', name: 'Agent' }, facts).says, 0))
  const failed = thread.asks.find((one) => one.failed !== undefined)
  if (failed !== undefined) {
    // Why is the line above: the trouble that said so.
    const { says } = asking(thread, { id: failed.to, name: called(failed.to), failed: true }, facts)
    const text = `${markGlyph('failed')} ${says}`
    const again = ' Try again '
    if (widthOf(text) + widthOf(again) + 4 <= width)
      out.push(row().text(text, skin.bad).space(2).chip('Try again', retry).build())
    else
      out.push(
        row()
          .text(shortened(text, width - 2), skin.bad)
          .build(),
        row().chip('Try again', retry).build(),
      )
  }
  return out
}
