import {
  stripTerminalSequences,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui/dist/utils.js'
import { nextCallSaid, printable, printableLines } from '@tade/core/pure'
import {
  askedInThread,
  notFromYou,
  READING_BEFORE,
  SAID_BEFORE,
  SUGGESTION_ASKS,
  thinkingSaid,
} from '@tade/core/talk-words'
import { type Hit, type Said, sameTarget, type Target } from './hits.ts'
import { type Linker, linkedRow } from './links.ts'
import { spinner } from './model.ts'
import { fileName } from './paths.ts'
import type { Skin } from './skin.ts'
import { beginsStretch, toolTook, turnTook } from './talk-times.ts'
import {
  type Entry,
  failurePreview,
  KEPT_AS,
  resultPreview,
  type Transcript,
  timesSaid,
  toolMore,
  toolNamed,
  turnOf,
} from './transcript.ts'
import { fit, type Pointer, Row } from './ui.ts'
import { shortened } from './view/text.ts'
import { THREADS_ACTIONS } from './view/threads.ts'
import { markdownLines, markdownTints } from './viewer.ts'

// The conversation with the orchestrator, laid out like a terminal you read:
// your words after `❯`, what it did as a line each — spinning while it works,
// `✓` or `✗` after — and its answers as formatted text. Nothing is cut at the
// edge; long lines wrap, because the part past the edge is usually the reason.
//
// **Nothing in an entry is Tade's to trust.** The orchestrator's answers are a
// model's, which reads tickets and agents' output; a tool's result is whatever
// the tool said; a problem quotes what failed; a line from a phone is from a
// phone. So every one of them is made text before it is laid out
// (`printable`), and only the marks and colours around them are the window's.

export interface Line {
  text: string
  /** Row-relative: every hit is on row 0. */
  hits: Hit[]
}

/** Formatting the same answer at the same width again is wasted work on every frame. */
const formatted = new Map<string, string[]>()

function markdown(text: string, width: number, skin: Skin): string[] {
  // Keyed by the colours too: when the terminal's theme changes the skin is
  // derived again, and an answer laid out in the old one would keep its colours.
  const key = `${width}\0${markdownTints(skin)}\0${text}`
  const hit = formatted.get(key)
  if (hit) return hit
  const lines = markdownLines(text, width, skin)
  while (lines.length > 0 && stripTerminalSequences(lines.at(-1) ?? '').trim() === '') lines.pop()
  if (formatted.size > 400) formatted.clear()
  formatted.set(key, lines)
  return lines
}

/** Text wrapped to a width, with the first line led by `lead` and the rest indented to match. */
function wrapped(
  text: string,
  width: number,
  lead: string,
  paint: (text: string) => string,
): string[] {
  const indent = ' '.repeat(visibleWidth(lead))
  const room = Math.max(8, width - visibleWidth(lead))
  const out: string[] = []
  for (const paragraph of printableLines(text).split('\n')) {
    const pieces = paragraph === '' ? [''] : wrapTextWithAnsi(paragraph, room)
    for (const piece of pieces) out.push(`${out.length === 0 ? lead : indent}${paint(piece)}`)
  }
  return out
}

/** One list, so a drawing told of none is told of the same none. */
const NO_LINKERS: readonly Linker[] = []

/** What one thing said was drawn as, and everything but itself it was drawn from. */
interface EntryDrawn {
  width: number
  linkers: readonly Linker[]
  there: string | undefined
  here: boolean | undefined
  /** Whether it is still being written, its time and its turn as they are said. */
  streaming: boolean
  figure: string
  turn: string
  rows: readonly Line[]
}

/**
 * Each thing said, as it was last drawn in one set of colours. A mark that turns draws this pane
 * ten times a second, and only the thing it turns on has moved: an entry is replaced when it
 * changes, never written in, so the same one at the same width is the same rows.
 */
const entriesDrawn = new WeakMap<Skin, WeakMap<Entry, EntryDrawn>>()

/** How many entries were laid out rather than handed back, since the module was loaded. */
export const laidOut = { entries: 0 }

/** Whether the pointer is on something in these rows, which then draw it lit. */
function lit(rows: readonly Line[], pointer: Pointer): boolean {
  for (const on of [pointer.hover, pointer.pressed, pointer.busy ?? null])
    if (on !== null && rows.some((row) => row.hits.some((hit) => sameTarget(on, hit.target))))
      return true
  return false
}

export function transcriptLines(
  transcript: Transcript,
  width: number,
  skin: Skin,
  pointer: Pointer,
  now: number,
  linkers: readonly Linker[] = NO_LINKERS,
  /**
   * Escape stops the turn, as its harness declares it can. Said beside the
   * spinner and nowhere else: the one moment the key does anything is the one
   * moment worth saying it, which is where every harness says it too.
   */
  stoppable = false,
  /** Whose orchestrator's conversation it is: a path in it is on that machine's disk (`linkedRow`). */
  said: Said = {},
  /**
   * When each line was said, and how long what took time took (`talk-times.ts`).
   * `clock` says a moment; `every` puts one on every line rather than on the
   * first of each stretch (the leader then `t`). Absent, none is drawn: a count
   * of rows (`Screens.anchored`) needs none.
   */
  times?: Times,
  /** The moment its working marks are turned to: one that never moves where motion is reduced. */
  turned = now,
): Line[] {
  const lines: Line[] = []
  const kept = entriesDrawn.get(skin) ?? new WeakMap<Entry, EntryDrawn>()
  entriesDrawn.set(skin, kept)
  const plainText = (text: string) => lines.push({ text: fit(text, width), hits: [] })
  const linked = (text: string) => lines.push(linkedRow(text, width, skin, pointer, linkers, said))
  // A figure at the right of a row the words left room for, dim, as a row's
  // own time is everywhere else in the window; where they did not, it goes.
  const margin = (at: number, figure: string) => {
    const last = lines[at]
    if (figure === '' || last === undefined) return
    const room = width - visibleWidth(figure) - 1
    const words = stripTerminalSequences(last.text).trimEnd()
    if (visibleWidth(words) > room - 1) return
    last.text = fit(`${fit(last.text, room)} ${skin.hint(figure)}`, width)
  }

  // Nothing said yet: how to read what will be.
  if (transcript.entries.length === 0) {
    // The legend's words are `TALK_LEGEND`'s, which the away view's page draws too.
    plainText(
      ` ${skin.you('❯')} ${skin.hint('what you say   ')}${skin.signal('◆')} ${skin.hint('the orchestrator   ')}${skin.busy('●')} ${skin.hint('what Tade did   ')}${skin.done('✓')}${skin.bad('✗')} ${skin.hint('its tools')}`,
    )
  }

  // More of the conversation above this, in its harness's record: scrolling
  // up to here reads it, and so does pressing this.
  if (transcript.earlier?.asking) plainText(`  ${skin.hint(READING_BEFORE)}`)
  else if (transcript.earlier) {
    const row = new Row(width, skin, pointer)
    row.text(`  ${skin.hint(SAID_BEFORE)}`)
    row.right((r) => r.button('more', { kind: 'action', name: 'transcript-earlier' }).space())
    const built = row.build()
    lines.push({ text: built.text, hits: built.hits })
  }

  transcript.entries.forEach((entry, index) => {
    // A breath before each thing you said, so exchanges read as exchanges.
    if (entry.kind === 'you' && index > 0) plainText('')
    const first = lines.length
    // Words it has gone on from to write a call are whole: no mark of more to come after them.
    const drawn =
      entry.kind === 'said' && entry.streaming && transcript.writing
        ? { ...entry, streaming: false }
        : entry
    // A call's duration and a line's time, on the first row it drew.
    const took = times !== undefined && entry.kind === 'tool' ? toolTook(entry, now) : ''
    const shown = times?.every || beginsStretch(transcript.entries, index)
    const figure = [took, times !== undefined && shown ? times.clock(entry.at) : '']
      .filter((one) => one !== '')
      .join(' · ')
    const turn = times === undefined ? '' : turnTook(turnOf(transcript, entry))
    const streaming = drawn.kind === 'said' && drawn.streaming === true
    // One still running turns, and is drawn as it turns.
    const keeps = entry.kind !== 'tool' || entry.state !== 'running'
    const was = keeps ? kept.get(entry) : undefined
    if (
      was !== undefined &&
      was.width === width &&
      was.linkers === linkers &&
      was.here === said.here &&
      was.there === said.there &&
      was.streaming === streaming &&
      was.figure === figure &&
      was.turn === turn &&
      !lit(was.rows, pointer)
    ) {
      for (const row of was.rows) lines.push(row)
      return
    }
    laidOut.entries++
    for (const line of entryLines(drawn, width, skin, turned)) {
      if (line.linkable) linked(line.text)
      else if (line.opens) {
        const row = new Row(width, skin, pointer).text(line.text, (text) => text, line.opens)
        const built = row.build()
        lines.push({ text: built.text, hits: built.hits })
      } else if (line.target) {
        const row = new Row(width, skin, pointer)
        row.text(line.text)
        row.right((r) => r.button(line.button ?? SUGGESTION_ASKS, line.target as Target).space())
        const built = row.build()
        lines.push({ text: built.text, hits: built.hits })
      } else plainText(line.text)
    }
    if (lines.length > first) {
      margin(first, figure)
      if (turn !== '') plainText(`  ${skin.hint(`─ ${turn}`)}`)
    }
    const rows = lines.slice(first)
    if (keeps && !lit(rows, pointer))
      kept.set(entry, {
        width,
        linkers,
        here: said.here,
        there: said.there,
        streaming,
        figure,
        turn,
        rows,
      })
  })

  const last = transcript.entries.at(-1)
  const busy =
    transcript.thinking !== null &&
    (Boolean(transcript.writing) ||
      (!(last?.kind === 'said' && last.streaming) &&
        !transcript.entries.some((entry) => entry.kind === 'tool' && entry.state === 'running')))
  if (busy && transcript.thinking !== null) {
    const seconds = Math.max(0, Math.floor((now - transcript.thinking) / 1000))
    const { writing } = transcript
    const next = writing ? printable(nextCallSaid(writing.tool, writing.named)) : null
    plainText(
      `  ${skin.busy(spinner(turned))} ${skin.hint(thinkingSaid(seconds, stoppable, next))}`,
    )
  }
  return lines
}

/** How the conversation says when (`transcriptLines`' `times`). */
export interface Times {
  /** A moment as the window says one: `14:05`. */
  clock: (at: number) => string
  /** A time on every line, not only the first of each stretch. */
  every: boolean
}

interface Drawn {
  text: string
  /** Links and file references in it can be clicked. */
  linkable?: boolean
  /** What pressing the line itself does. */
  opens?: Target
  /** A button at the end of it, for a suggestion. */
  target?: Target
  /** What the button says: `ask` unless said. */
  button?: string
}

function entryLines(entry: Entry, width: number, skin: Skin, now: number): Drawn[] {
  switch (entry.kind) {
    case 'you': {
      const { thread } = entry
      const lead = thread ? '  ' : `${skin.you('❯')} `
      const out: Drawn[] = wrapped(entry.text, width, lead, skin.you).map((text) => ({
        text,
      }))
      // Asked in a thread: where and by whom, over the words, and a press that opens it.
      if (thread) {
        const words = shortened(printable(askedInThread(thread, entry.from)), width - 2)
        const target: Target = { kind: 'action', name: `${THREADS_ACTIONS.thread}${thread.key}` }
        out.unshift({ text: `${skin.you('❯')} ${skin.link(words)}`, opens: target })
      }
      // **Whose words these are, drawn where somebody reads them.** Only when
      // they are not the person's own: a line saying *you* above everything
      // the person typed is noise on every exchange, and the one case that
      // needs saying is the one that would otherwise read as theirs. The id is
      // what the journal and the device list name a phone by, so the line
      // joins up with both.
      if (!thread && entry.from !== '' && entry.from !== 'you') {
        out.push({ text: `  ${skin.hint(notFromYou(printable(entry.from)))}` })
      }
      for (const image of entry.images) {
        out.push({ text: `  ${skin.hint(`▣ ${printable(fileName(image).replace(KEPT_AS, ''))}`)}` })
      }
      return out
    }
    case 'routed':
      return [{ text: skin.hint(`  → ${printable(entry.text)}`) }]
    case 'said': {
      const room = Math.max(10, width - 2)
      const lines = [...markdown(entry.text, room, skin)]
      if (entry.streaming && lines.length > 0) {
        // After the words, not after the padding that fills the line out.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: colour codes are what it steps past.
        const tail = (lines.at(-1) ?? '').replace(/ +((?:\x1b\[[0-9;]*m)*)$/, '$1')
        lines[lines.length - 1] = `${tail}${skin.busy('▍')}`
      }
      // Who is answering, on its first line: the orchestrator, or Tade itself.
      const mark = entry.by === 'orchestrator' ? skin.signal('◆') : skin.busy('●')
      return lines.map((text, i) => ({ text: `${i === 0 ? mark : ' '} ${text}`, linkable: true }))
    }
    case 'tade':
      return wrapped(timesSaid(entry), width, `${skin.busy('●')} `, skin.hint).map((text) => ({
        text,
        linkable: true,
      }))
    case 'tool': {
      const mark =
        entry.state === 'running'
          ? skin.busy(spinner(now))
          : entry.state === 'ok'
            ? skin.done('✓')
            : entry.state === 'unknown'
              ? skin.hint('·')
              : skin.bad('✗')
      const name = printable(toolNamed(entry))
      const head = `  ${mark} ${entry.state === 'failed' ? skin.bad(name) : skin.hint(name)}${
        entry.detail ? skin.hint(` · ${printable(entry.detail)}`) : ''
      }`
      const out: Drawn[] = [{ text: head, linkable: true }]
      // A table laid out, or the whole of an error said in one sentence: one press away.
      const more = toolMore(entry)
      const toggle: Target = { kind: 'action', name: `transcript-tool:${entry.id}` }
      const opener = more.length > 0 ? { target: toggle, button: entry.open ? 'less' : 'more' } : {}
      if (entry.state === 'running' && entry.progress) {
        out.push({ text: `    ${skin.hint(printable(entry.progress))}` })
      } else if (entry.state === 'failed' && entry.result) {
        // The reason, as the one sentence in it a person can act on: this is the
        // line people came looking for. Wrapped, never cut.
        const room = more.length > 0 ? width - 10 : width
        const said = wrapped(failurePreview(entry.result), room, '    ', skin.bad)
        said.forEach((text, i) => {
          out.push(i === said.length - 1 ? { text, ...opener } : { text, linkable: true })
        })
      } else if ((entry.state === 'ok' || entry.state === 'unknown') && entry.result) {
        const first = resultPreview(entry.result, entry.tool)
        out.push({ text: `    ${skin.hint(first)}`, linkable: more.length === 0, ...opener })
      }
      if (entry.open) {
        const tone = entry.state === 'failed' ? skin.bad : skin.hint
        if (entry.state === 'failed') {
          for (const line of more)
            for (const text of wrapped(line, width, '      ', tone))
              out.push({ text, linkable: true })
        } else {
          // A table's columns line up only where nothing wraps: each row as it is, cut at the edge.
          for (const line of more) out.push({ text: `      ${tone(printable(line))}` })
        }
      }
      return out
    }
    case 'problem':
      return wrapped(timesSaid(entry), width, `${skin.bad('✗')} `, skin.bad).map((text) => ({
        text,
        linkable: true,
      }))
    case 'suggestion':
      return [
        {
          text: `  ${skin.signal('?')} ${printable(entry.text)}`,
          target: { kind: 'action', name: `ask:${entry.ask}` },
        },
      ]
  }
}
