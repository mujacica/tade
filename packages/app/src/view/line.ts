import { printable } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, rowHit, shift, type Target } from '../hits.ts'
import { type AppState, somethingTyped, THREAD_TAB, threadTypedInto } from '../model.ts'
import type { Skin } from '../skin.ts'
import { talkingTo } from '../talk-tab.ts'
import { type Drawn, fit, type Pointer, Row } from '../ui.ts'
import { ownerShown } from './owner-marks.ts'
import { shortened } from './text.ts'
import { placeLabel } from './threads.ts'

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

/**
 * The thread a line typed now goes into, named as its tab names it — or null
 * where it goes to the orchestrator in front. A server's orchestrator on the
 * lower pane takes the line before any thread does (`App`'s `say`).
 */
function threadOf(state: AppState, frame: Frame): string | null {
  const key = threadTypedInto(state)
  if (key === null || talkingTo(state) !== null) return null
  const facts = frame.threads
  const one = facts === undefined || 'loading' in facts ? undefined : facts.fold.byKey.get(key)
  const title = one ? printable(one.title) : ''
  return title === '' ? key : title
}

/** The thread a line goes into, said with its channel: `# releases › Release 0.6.0`. */
function threadPlace(state: AppState, frame: Frame): string | null {
  const key = threadTypedInto(state)
  const facts = frame.threads
  if (key === null || facts === undefined || 'loading' in facts) return null
  const one = facts.fold.byKey.get(key)
  if (one === undefined) return null
  const home = one.channels[0]
  const title = printable(one.title)
  return home === undefined ? title : `${placeLabel(home, facts.area)} › ${title}`
}

/**
 * What an empty line invites. In the lower pane's Threads tab it says who a
 * bare line goes to (THREADS-FLOW.md §6): the agent, where the thread has one
 * — a task's, or a topic's own, running or brought back by typing — and Tade
 * elsewhere; and how to name the other.
 */
function invite(state: AppState, frame: Frame, thread: string | null): string {
  const facts = frame.threads
  const folded = facts === undefined || 'loading' in facts ? undefined : facts
  // A draft (design §3.1): where the first send starts it, and on what.
  const draft = state.side === 'threads' && thread === null ? state.threads.draft : undefined
  if (draft !== undefined && talkingTo(state) === null) {
    const model = folded?.models?.get('draft')?.label
    return `Start a thread in ${placeLabel(draft.place, folded?.area ?? null)}${model ? ` · ${model}` : ''} · the first thing you send names it`
  }
  if (thread === null)
    return `Ask ${(talkingTo(state) === null && talkedTo(frame)) || 'Tade'} anything`
  // In the Threads place (design §10): a topic's bare line is its own agent's, a task's its task's.
  if (state.bottom !== THREAD_TAB) {
    const key = threadTypedInto(state)
    const own = key !== null && (key.startsWith('topic:') || key.startsWith('task:'))
    const whose = ownerShown(folded ?? {}, folded?.owners?.of.get(key ?? ''))
    if (whose?.gone) return 'Nobody answers here: /owner says whose the channel is'
    return own
      ? `Reply to the agent · @tade asks ${frame.threadAsks ?? 'Tade'} · / commands`
      : `Ask Tade anything · in ${threadPlace(state, frame) ?? thread}`
  }
  const one = folded?.fold.byKey.get(thread)
  const key = state.bottomThread
  const own = frame.threadTab?.thread === key ? frame.threadTab?.agent : null
  const agent =
    (one?.task ?? '') !== '' ||
    key?.startsWith('task:') === true ||
    (own != null && own.state !== 'none')
  return agent
    ? `Steer the agent · @tade asks ${frame.threadAsks ?? 'Tade'} · / commands`
    : `Ask ${frame.threadAsks ?? 'Tade'} · @<task> · / commands`
}

/**
 * The model chip at the foot of the Threads place: the open topic's, or a
 * draft's, with its account where it is not the harness's own — `Opus 5.5 ·
 * personal ▾`. Null anywhere else, and for a thread with no agent of its own.
 */
function modelChip(state: AppState, frame: Frame): { label: string; target: Target } | null {
  if (state.side !== 'threads' || state.bottom === THREAD_TAB || talkingTo(state) !== null)
    return null
  const facts = frame.threads
  if (facts === undefined || 'loading' in facts) return null
  const key = state.threads.thread ?? (state.threads.draft ? 'draft' : null)
  const model = key === null ? undefined : facts.models?.get(key)
  if (model === undefined || key === null) return null
  const label = `${model.label}${model.account ? ` · ${model.account}` : ''} ▾`
  return { label, target: { kind: 'action', name: `threads-model:${key}` } }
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
  const thread = threadOf(state, frame)

  // The top rule: pictures going with the message on the left, and the way
  // back to the newest line on the right.
  const top = new Row(width, skin, pointer)
  // Where the line goes, before anything is typed: with a thread open it is
  // that thread's (`threadTyping`), not the conversation drawn above it.
  if (thread !== null) {
    top
      .text('─ ', rule)
      .text(`↳ ${shortened(thread, Math.max(8, Math.floor(width / 3)))}`, skin.where)
      .text(' ', rule)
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
      r.text(` enter sends · shift+enter new line · ${last}`, skin.hint).text('─', rule)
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
      line.text(invite(state, frame, thread), skin.hint)
      // What a thread's agent runs on, at the foot where the line is (design §10): the chip.
      const chip = modelChip(state, frame)
      if (chip !== null) line.right((r) => r.chip(chip.label, chip.target).space())
    }
    const built = line.build()
    hits.push(...shift(built.hits, content.length + 1))
    content.push(built.text)
  }
  while (content.length < height - 1) content.push(' '.repeat(width))

  const builtTop = top.build()
  return { rows: [builtTop.text, ...content], hits: [...builtTop.hits, ...hits] }
}
