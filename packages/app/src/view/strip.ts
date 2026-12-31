import { printable } from '@tade/core/pure'
import { isAction } from '../commands.ts'
import type { Frame } from '../frame.ts'
import { type Hit, rowHit, sameTarget, shift } from '../hits.ts'
import { type AppState, activeTerminal, THREAD_TAB, threadDraft } from '../model.ts'
import { BAR } from '../scrollbar.ts'
import type { Regions } from '../selection.ts'
import type { Skin } from '../skin.ts'
import { terminalSplitShown } from '../split.ts'
import { type TalkShown, talkingTo } from '../talk-tab.ts'
import { type Line, transcriptLines } from '../transcript-view.ts'
import { blank, type Drawn, fit, type Pointer, Row, shiftRegions } from '../ui.ts'
import { bottomTabs, terminalBody } from './foot.ts'
import { pointedIn, typingIn } from './lane.ts'
import { inputBox, inputRows } from './line.ts'
import { machineViews } from './machine-view.ts'
import { barBeside } from './rows.ts'
import { lineMenu } from './slash-menu.ts'
import { splitView } from './split.ts'
import { clockOf, wrapWords } from './text.ts'
import { threadBelow } from './thread-below.ts'

// The orchestrator's line: what it is thinking, what it last said, and the
// box you talk to it in.
//
// It runs along the window above the tabs and is never closeable — it is how
// you know what Tade heard.

/** Whether a menu is open over the conversation: a command being typed, or a name after an `@`. */
const listing = (state: AppState, frame: Pick<Frame, 'mention'>): boolean =>
  isAction(state.dictation) || frame.mention !== undefined

export function renderStrip(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const terminal = activeTerminal(state)
  const tabs = bottomTabs(
    state,
    width,
    skin,
    pointer,
    machineViews(state, frame),
    terminal ? (frame.terminal?.view ?? null) : null,
    frame.now ?? 0,
    frame.threads,
    frame.orchestrators,
  )
  const rows = [fit(tabs.text, width)]
  const hits: Hit[] = tabs.hits
  if (height <= 1) return { rows: rows.slice(0, height), hits }
  // A row of room under the tabs, so what is below them is not pressed against them.
  rows.push(' '.repeat(width))
  const room = height - 2
  if (room <= 0) return { rows: rows.slice(0, height), hits }

  if (terminal) {
    const split = terminalSplitShown(state)
    // A lane that took the whole screen and asked for the mouse gets none of
    // Tade's own reading of its text: on such a lane the program's meaning for
    // a cell is the one that counts, and a path that lights up and then hands
    // the click over is a worse lie than not offering it.
    const linkers =
      !split && pointedIn(frame.terminal?.view ?? null, typingIn(state) === 'terminal')
        ? null
        : frame.linkers
    const drawn = split
      ? splitView({
          width,
          height: room,
          split,
          edge: 'terminal-split',
          lit:
            state.resizing === 'terminal-split' ||
            sameTarget(state.hover, { kind: 'divider', edge: 'terminal-split' }),
          focus: state.splitFocus,
          label: state.terminals.find((one) => one.id === split.lane)?.name ?? 'terminal',
          actions: 'terminal-split',
          skin,
          pointer,
          first: (w, h) =>
            terminalBody({
              terminal: frame.terminal,
              width: w,
              room: h,
              skin,
              scroll: state.terminalScroll,
              pointer,
              linkers,
            }),
          second: (w, h) =>
            terminalBody({
              terminal: frame.splitTerminal,
              width: w,
              room: h,
              skin,
              pointer,
              side: 'split',
              linkers,
            }),
        })
      : terminalBody({
          terminal: frame.terminal,
          width,
          room,
          skin,
          scroll: state.terminalScroll,
          pointer,
          state,
          linkers,
          held: frame.held?.get('terminal'),
        })
    return {
      rows: [...rows, ...drawn.rows],
      hits: [...hits, ...shift(drawn.hits, 2)],
      regions: shiftRegions(drawn.regions, 2),
    }
  }

  if (state.bottom === THREAD_TAB && (state.bottomThread !== null || threadDraft(state) !== null)) {
    const split = terminalSplitShown(state)
    // The thread's own lines, for selecting in: its half starts at the panel's
    // left and top either way, so its rows are where they were drawn.
    let threadRegions: Regions | undefined
    // A terminal beside the thread: the thread and its line on the left, the
    // terminal on the right, as two terminals split (THREADS-FLOW.md §6).
    const drawn: Drawn = split
      ? splitView({
          width,
          height: room,
          split,
          edge: 'terminal-split',
          lit:
            state.resizing === 'terminal-split' ||
            sameTarget(state.hover, { kind: 'divider', edge: 'terminal-split' }),
          focus: state.splitFocus && state.dictation === null,
          label: state.terminals.find((one) => one.id === split.lane)?.name ?? 'terminal',
          actions: 'terminal-split',
          swappable: false,
          skin,
          pointer,
          first: (w, h) => {
            const half = threadTab(state, frame, w, h, skin, pointer)
            threadRegions = half.regions
            return half
          },
          second: (w, h) =>
            terminalBody({
              terminal: frame.splitTerminal,
              width: w,
              room: h,
              skin,
              pointer,
              side: 'split',
              linkers: frame.linkers,
            }),
        })
      : threadTab(state, frame, width, room, skin, pointer)
    return {
      rows: [...rows, ...drawn.rows],
      hits: [...hits, ...shift(drawn.hits, 2)],
      regions: shiftRegions(threadRegions ?? drawn.regions, 2),
    }
  }

  if (frame.orchestrator !== undefined && !listing(state, frame)) {
    for (const line of frame.orchestrator.split('\n').slice(-room)) {
      hits.push(rowHit(rows.length, width, { kind: 'orchestrator' }))
      rows.push(fit(line, width))
    }
    while (rows.length < height) rows.push(' '.repeat(width))
    return { rows: rows.slice(0, height), hits }
  }

  // A column down the right of the conversation belongs to its scrollbar.
  const inner = width - BAR
  // A linked server's orchestrator's tab in front: its conversation in place
  // of this one's, and the same line to type on (`talk-tab.ts`).
  const there = frame.talk !== undefined && talkingTo(state) === frame.talk.machine
  const talk = there ? frame.talk : undefined
  const body: Line[] = transcriptLines(
    talk?.transcript ?? state.transcript,
    inner,
    skin,
    pointer,
    frame.now ?? 0,
    frame.linkers,
    talk === undefined ? (frame.orchestratorOffers?.interrupt.shown ?? false) : true,
    // A conversation names its own machine's files, wherever you stand.
    talk === undefined ? { here: true } : { there: talk.machine },
    { clock: clockOf(frame), every: state.everyTime },
  )
  const quiet = (text: string): Line => ({ text: fit(text, inner), hits: [] })
  if (talk !== undefined) body.push(...talkRows(talk, inner, skin).map(quiet))
  if (state.question && talk === undefined) {
    // Which of them was meant names them, and an agent names itself: as text.
    body.push(quiet(skin.waiting(` ? ${printable(state.question.question)}`)))
    body.push(quiet(skin.hint(`   ${printable(state.question.candidates.join('  ·  '))}`)))
  }

  // The line you type on, boxed as pi boxes its own — a rule above and below
  // — and always there, so opening it moves nothing. Text that wraps grows
  // the box upward into the conversation, never off the edge.
  // Its bottom rule is the footer's, just below.
  //
  // It is here on every screen, including the one an empty project draws: the
  // line is the orchestrator's and this is the orchestrator's pane, so there
  // is one box, in one place, and nothing above it ever borrows it.
  const inputHeight = Math.min(Math.max(2, room - 1), inputRows(state, frame).length + 1)
  const bodyRoom = Math.max(0, room - inputHeight)
  // Scrolled back through the conversation, the newest lines wait below; the
  // box's top rule says so, and takes you back to them.
  const scroll = listing(state, frame)
    ? 0
    : Math.min(state.transcriptScroll, Math.max(0, body.length - bodyRoom))

  const end = body.length - scroll
  const shown = listing(state, frame) ? [] : body.slice(Math.max(0, end - bodyRoom), end)
  const conversation: { text: string; hits: Hit[] }[] = []
  for (let gap = bodyRoom - shown.length; gap > 0; gap--) conversation.push(blank(inner))
  for (const line of shown) conversation.push({ text: line.text, hits: [...line.hits] })
  // Listing commands is not reading the conversation: there is nothing to
  // scroll through, and the bar says so.
  const lines = listing(state, frame) ? bodyRoom : body.length
  // The conversation's own lines, so a selection dragged over it is anchored
  // in them rather than in the rows on screen: what scrolls away then stays
  // selected, and copying gives the whole of it. Never while the commands are
  // listed — that is a list of what you could type, not something to read.
  const region: Regions = listing(state, frame)
    ? {}
    : {
        transcript: {
          lines: body.map((line) => line.text),
          first: 0,
          offset: Math.max(0, end - bodyRoom),
          row: rows.length + Math.max(0, bodyRoom - shown.length),
          rows: shown.length,
        },
      }
  // Choosing a command: the commands that fit, best first, in place of the
  // conversation, and scrolled with the pick (`lineMenu`).
  const listed = listing(state, frame)
    ? lineMenu(state, frame, width, bodyRoom, skin, pointer)
    : null
  for (const row of listed ?? []) {
    hits.push(rowHit(rows.length, width, { kind: 'scroll', area: 'menu' }))
    hits.push(rowHit(rows.length, width, { kind: 'orchestrator' }))
    hits.push(...shift(row.hits, rows.length))
    rows.push(row.text)
  }
  for (const row of listed !== null
    ? []
    : barBeside(
        conversation,
        {
          total: Math.max(lines, bodyRoom),
          shown: bodyRoom,
          offset: Math.max(0, lines - bodyRoom - scroll),
          rows: bodyRoom,
        },
        'transcript',
        inner,
        state,
        skin,
      )) {
    // Under everything, the wheel; over that, the strip; over that, links.
    hits.push(rowHit(rows.length, width, { kind: 'scroll', area: 'transcript' }))
    hits.push(rowHit(rows.length, width, { kind: 'orchestrator' }))
    hits.push(...shift(row.hits, rows.length))
    rows.push(row.text)
  }
  const box = inputBox(state, frame, width, inputHeight, skin, pointer, scroll)
  for (let i = 0; i < box.rows.length; i++) {
    hits.push(rowHit(rows.length + i, width, { kind: 'orchestrator' }))
  }
  hits.push(...shift(box.hits, rows.length))
  rows.push(...box.rows)
  return { rows: rows.slice(0, height), hits, regions: region }
}

/**
 * The Threads tab in front: the thread above (`threadBelow`), and under it the
 * same line every conversation here is typed on, which sends into this thread
 * (`threadTypedInto`). While a command is being chosen, the commands that fit
 * stand where the thread was, as they do over the conversation.
 */
function threadTab(
  state: AppState,
  frame: Frame,
  width: number,
  room: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const inputHeight = Math.min(Math.max(2, room - 1), inputRows(state, frame).length + 1)
  const bodyRoom = Math.max(0, room - inputHeight)
  const rows: string[] = []
  const hits: Hit[] = []
  let regions: Regions = {}
  if (listing(state, frame)) {
    for (const row of lineMenu(state, frame, width, bodyRoom, skin, pointer)) {
      hits.push(rowHit(rows.length, width, { kind: 'scroll', area: 'menu' }))
      hits.push(...shift(row.hits, rows.length))
      rows.push(row.text)
    }
  } else {
    const drawn = threadBelow(state, frame, width, bodyRoom, skin, pointer)
    for (const row of drawn.rows.slice(0, bodyRoom)) {
      hits.push(...shift(row.hits, rows.length))
      rows.push(fit(row.text, width))
    }
    regions = drawn.regions
    while (rows.length < bodyRoom) rows.push(' '.repeat(width))
  }
  const box = inputBox(state, frame, width, inputHeight, skin, pointer, 0)
  for (let i = 0; i < box.rows.length; i++) {
    hits.push(rowHit(rows.length + i, width, { kind: 'orchestrator' }))
  }
  hits.push(...shift(box.hits, rows.length))
  rows.push(...box.rows)
  return { rows: rows.slice(0, room), hits, regions }
}

/**
 * Below a server's conversation: where a message typed here stands — always the last row above the line,
 * because what this tab may not do is let somebody think they are talking to
 * this machine's orchestrator.
 */
function talkRows(talk: TalkShown, width: number, skin: Skin): string[] {
  const rows: string[] = ['']
  const tone = talk.says.tone === 'waiting' ? skin.waiting : skin.hint
  for (const [n, part] of wrapWords(talk.says.said, Math.max(10, width - 4)).entries()) {
    rows.push(tone(`${n === 0 ? ' ◇ ' : '   '}${part}`))
  }
  return rows
}
