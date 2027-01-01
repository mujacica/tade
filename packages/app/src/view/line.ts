import { printable } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, rowHit, shift } from '../hits.ts'
import { type AppState, somethingTyped } from '../model.ts'
import type { Skin } from '../skin.ts'
import { talkingTo } from '../talk-tab.ts'
import { type Drawn, fit, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { shortened } from './text.ts'

// The line you type to Tade on, and the box drawn around it.
//
// It is the orchestrator's alone, and it is drawn in the orchestrator's own pane
// at the foot — on every screen, including the one an empty project draws,
// where nothing above it borrows it. A prompt that moves about the window is a
// prompt somebody has to look for before they can say anything, so the Threads
// place has boxes of its own where its words go (`view/thread-box.ts`), and
// this one never stands for them: there it names whom it talks to.
//
// Its own file because the box is a subject of its own: what a rule carries,
// what an empty line invites, and where a click in it puts the caret — none of
// which is the conversation above it (`view/strip.ts`).

/** Whether the cursor is in this box: never while a channel's or a thread's own box has it. */
const typingHere = (state: AppState): boolean => state.dictation !== null && state.typingIn === null

/** The orchestrator in front, by name, where there are several (`talks.ts`). */
export function talkedTo(frame: Pick<Frame, 'orchestrators'>): string | null {
  const name = frame.orchestrators?.find((one) => one.on)?.name
  return name === undefined ? null : printable(name)
}

/** What the input box holds, one row each: the editor's lines while typing, or one line saying what it is. */
export function inputRows(state: AppState, frame: Frame): string[] {
  const typing = typingHere(state) && !state.historySearch && frame.input
  // The editor draws its own rules; the box draws them here, with what they carry.
  return typing ? (frame.input?.lines ?? []).slice(1, -1) : ['']
}

export function inputBox(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  newer: number,
): Drawn {
  const open = typingHere(state)
  const rule = open ? skin.signal : skin.chrome
  const hits: Hit[] = []

  // The top rule: pictures going with the message on the left, and the way
  // back to the newest line on the right.
  const top = new Row(width, skin, pointer)
  if (talkingTo(state) === null) {
    // Whom it goes to, where there are several to talk to, or other boxes on the screen.
    const name = talkedTo(frame) ?? (state.side === 'threads' ? 'Tade' : null)
    if (name !== null) top.text('─ ', rule).text(`↳ ${name}`, skin.where).text(' ', rule)
  }
  // A picture on the clipboard, offered: Cmd+V pastes only text, so it is attached here.
  if (open && frame.clipboardImage && state.attached.length === 0) {
    top
      .text('─ ', rule)
      .button('▣ Attach the screenshot on the clipboard', {
        kind: 'action',
        name: 'attach-clipboard',
      })
      .text(' ctrl+v ', skin.hint)
      .button('×', { kind: 'action', name: 'dismiss-clipboard' })
      .text(' ', rule)
  }
  if (state.attached.length > 0) {
    top.text('─ ', rule)
    for (const path of state.attached) {
      top
        .text(`▣ ${path.split('/').at(-1) ?? path}`, skin.busy)
        .button('×', { kind: 'action', name: `detach-image:${path}` })
        .text(' ─ ', rule)
    }
  }
  const controls = (r: Row) => {
    if (newer > 0) {
      r.button(`↓ ${newer} newer`, { kind: 'action', name: 'transcript-end' }).text('─', rule)
    } else if (open && !state.historySearch) {
      // What the two keys people reach for do *now*: with something on the
      // line ctrl+c is what throws it away, and what you said before is
      // reached from an empty one anyway. Escape is said where it does
      // something — beside the spinner — and never here, because here it
      // leaves the line alone.
      const last = somethingTyped(state) ? 'ctrl+c clears, again quits ' : '↑ ctrl+r history '
      const next =
        state.side === 'threads' ? `${frame.bindings?.next_agent ?? 'tab'} next box · ` : ''
      const keys = ` enter sends · shift+enter new line · ${next}${last}`
      // Whom it talks to comes first: what the keys do gives way to it, never the other way.
      const fits = top.used + widthOf(keys) + 2 <= width
      r.text(fits ? keys : ' enter sends ', skin.hint).text('─', rule)
    } else if (!open && state.side === 'threads') {
      r.text(' click or T to write ', skin.hint).text('─', rule)
    }
  }
  const probe = new Row(width, skin)
  controls(probe)
  // One short of meeting them: a right-hand group needs a column of room to
  // sit in — and only where there is one, or the rule stops a column short of
  // the edge for nothing. That column shows: with the line closed it left a
  // notch above the footer's own full-width rule, just below.
  const gap = probe.used > 0 ? 1 : 0
  top.text('─'.repeat(Math.max(0, width - top.used - probe.used - gap)), rule)
  top.right(controls)

  const content: string[] = []
  const typed = inputRows(state, frame)
  if (open && !state.historySearch && frame.input) {
    // Every line the editor drew, and which of its own lines each one is:
    // clicking one puts the caret where the click landed, as a text box does.
    const drawn = typed.slice(-(height - 1))
    const from = typed.length - drawn.length
    drawn.forEach((line, i) => {
      // The box's own rows: its top rule, then one per line the editor drew.
      hits.push(rowHit(i + 1, width, { kind: 'input', line: from + i }))
      content.push(fit(line, width))
    })
  } else {
    const line = new Row(width, skin, pointer).space()
    if (state.historySearch) {
      // As a shell shows it: what you are looking for, then what it found.
      const { query, missing } = state.historySearch
      line.text(`search: ${query}▏`, missing ? skin.waiting : skin.signal).space(2)
      line.text(missing ? 'nothing said like that' : (state.dictation ?? ''), skin.hint)
      line.right((r) => r.text('ctrl+r older · enter sends · → keeps · esc', skin.hint).space())
    } else if (open) {
      line.text(`${state.dictation}▏`, skin.you)
    } else if (state.held) {
      line.text(`◌ ${state.held}▏`, skin.hint)
    } else {
      // Beside other boxes, what is left half written in this one is seen in it, as it is in those.
      const left = state.side === 'threads' ? state.orchestratorDraft : ''
      line.text(
        left === ''
          ? `Ask ${(talkingTo(state) === null && talkedTo(frame)) || 'Tade'} anything`
          : shortened(left.split('\n').at(-1) ?? '', width - 2),
        skin.hint,
      )
    }
    const built = line.build()
    hits.push(...shift(built.hits, content.length + 1))
    content.push(built.text)
  }
  while (content.length < height - 1) content.push(' '.repeat(width))

  const builtTop = top.build()
  return { rows: [builtTop.text, ...content], hits: [...builtTop.hits, ...hits] }
}
