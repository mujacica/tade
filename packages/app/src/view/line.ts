import { printable, TADE } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, pointingIn, rowHit, shift, type Target } from '../hits.ts'
import { type AppState, channelTypedInto, somethingTyped, threadTypedInto } from '../model.ts'
import type { Skin } from '../skin.ts'
import { talkingTo } from '../talk-tab.ts'
import { type Drawn, fit, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { answererName, answersHere, goesTo } from './channel-stream.ts'
import { ownerShown } from './owner-marks.ts'
import { shortened } from './text.ts'
import { DRAFT_MODEL, placeLabel, THREADS_ACTIONS } from './threads.ts'

// The line you type to Tade on, and the box drawn around it.
//
// It is the orchestrator's, and it is drawn in the orchestrator's own pane at
// the foot — on every screen, including the one an empty project draws, where
// nothing above it borrows it. There is exactly one of these and one editor
// behind it, and a prompt that moves about the window is a prompt somebody has
// to look for before they can say anything.
//
// Its own file because the box is a subject of its own: what a rule carries,
// what an empty line invites, and where a click in it puts the caret — none of
// which is the conversation above it (`view/strip.ts`).

/** Where a line typed now goes, and who answers it there: what the box says before anything is sent. */
interface GoesIn {
  /** `# general`, or `# general › Safari login fails`. */
  place: string
  /** `Tade answers`, `To ci-cache`: who the words on the line go to as they are. */
  who: string
  /** Why it would not go as written: a name nobody has, or somebody who may not answer there. */
  trouble: string | null
  /** The menu that changes who answers, and what a new agent would run on. */
  change: Target | null
  model: { label: string; target: Target } | null
}

/**
 * Where the line goes: the thread open, or the channel, whose message begins one — or null where
 * it is the orchestrator's in front. A server's orchestrator on the lower pane takes the line
 * before any thread does (`App`'s `say`).
 */
function goesIn(state: AppState, frame: Frame): GoesIn | null {
  if (talkingTo(state) !== null) return null
  const thread = threadTypedInto(state)
  const channel = channelTypedInto(state)
  const read = frame.threads
  const facts = read === undefined || 'loading' in read ? null : read
  const text = state.dictation ?? ''
  if (thread !== null) {
    const one = facts?.fold.byKey.get(thread)
    if (one === undefined || facts === null)
      return { place: thread, who: 'this thread', trouble: null, change: null, model: null }
    const home = one.channels[0]
    const title = printable(one.title) || thread
    const whose = facts.owners?.of.get(thread) ?? TADE
    const { to, trouble } = goesTo(text, answererName(one.with, whose, facts), frame.askable, facts)
    return {
      place: home === undefined ? title : `${placeLabel(home, facts.area)} › ${title}`,
      who: `To ${to}`,
      trouble,
      change: { kind: 'action', name: `${THREADS_ACTIONS.answers}${thread}` },
      model: null,
    }
  }
  if (channel === null) return null
  const { who, name } = answersHere(state, facts, channel)
  const { to, trouble } = goesTo(text, name, frame.askable, facts)
  const drafted =
    state.threads.draft?.place === channel ? facts?.models?.get(DRAFT_MODEL) : undefined
  const model = who === 'agent' ? (drafted ?? facts?.models?.get(channel)) : undefined
  return {
    place: placeLabel(channel, facts?.area ?? null),
    who: to === 'nobody' ? 'Just a note' : `${to} ${to.includes(', ') ? 'answer' : 'answers'}`,
    trouble,
    change: { kind: 'action', name: `${THREADS_ACTIONS.answersNext}${channel}` },
    model:
      model === undefined
        ? null
        : {
            label: `${model.label}${model.account ? ` · ${model.account}` : ''} ▾`,
            target: { kind: 'action', name: `${THREADS_ACTIONS.model}${DRAFT_MODEL}` },
          },
  }
}

/** What an empty line invites, where it goes: who answers is on the rule above it. */
function invite(state: AppState, frame: Frame, goes: GoesIn | null): string {
  if (goes === null)
    return `Ask ${(talkingTo(state) === null && talkedTo(frame)) || 'Tade'} anything`
  const facts = frame.threads
  const key = threadTypedInto(state)
  if (key !== null && facts !== undefined && !('loading' in facts)) {
    const whose = ownerShown(facts, facts.owners?.of.get(key))
    if (whose?.gone) return 'Nobody answers here: /owner says whose the channel is'
  }
  return key === null
    ? `Message ${goes.place} · @ asks somebody else · / commands`
    : `Add a reply · @ asks somebody else · / commands`
}

/** The orchestrator in front, by name, where there are several (`talks.ts`). */
export function talkedTo(frame: Pick<Frame, 'orchestrators'>): string | null {
  const name = frame.orchestrators?.find((one) => one.on)?.name
  return name === undefined ? null : printable(name)
}

/** What the input box holds, one row each: the editor's lines while typing, or one line saying what it is. */
export function inputRows(state: AppState, frame: Frame): string[] {
  const typing = state.dictation !== null && !state.historySearch && frame.input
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
  const open = state.dictation !== null
  const rule = open ? skin.signal : skin.chrome
  const hits: Hit[] = []
  const goes = goesIn(state, frame)

  // The top rule: pictures going with the message on the left, and the way
  // back to the newest line on the right.
  const top = new Row(width, skin, pointer)
  // Where the line goes, before anything is typed: with a thread open it is
  // that thread's (`threadTyping`), not the conversation drawn above it.
  if (goes !== null) {
    top
      .text('─ ', rule)
      .text(`↳ ${shortened(goes.place, Math.max(8, Math.floor(width / 3)))}`, skin.where)
      .text(' ─ ', rule)
    // Who answers it, worked out from the words as they are typed, and pressed to change it.
    const lit = goes.change !== null && pointingIn(pointer.hover, [goes.change])
    top.text(
      `${shortened(goes.who, Math.max(8, Math.floor(width / 4)))}${goes.change ? ' ▾' : ''}`,
      lit ? skin.link : skin.you,
      goes.change ?? undefined,
    )
    if (goes.model !== null)
      top.text(' on ', skin.hint).text(goes.model.label, skin.where, goes.model.target)
    if (goes.trouble !== null)
      top
        .text('  ', rule)
        .text(shortened(goes.trouble, Math.max(8, width - top.used - 4)), skin.waiting)
    top.text(' ', rule)
  } else if (talkingTo(state) === null) {
    // Whom it goes to, where there are several to talk to.
    const name = talkedTo(frame)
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
      const keys = ` enter sends · shift+enter new line · ${last}`
      // Where the line goes comes first: what the keys do gives way to it, never the other way.
      const fits = top.used + widthOf(keys) + 2 <= width
      r.text(fits ? keys : ' enter sends ', skin.hint).text('─', rule)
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
      line.text(invite(state, frame, goes), skin.hint)
    }
    const built = line.build()
    hits.push(...shift(built.hits, content.length + 1))
    content.push(built.text)
  }
  while (content.length < height - 1) content.push(' '.repeat(width))

  const builtTop = top.build()
  return { rows: [builtTop.text, ...content], hits: [...builtTop.hits, ...hits] }
}
