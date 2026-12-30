import { stripTerminalSequences } from '@earendil-works/pi-tui/dist/utils.js'
import type { PlanWindow } from '@tade/core'
import {
  duration,
  MONEY_MARK,
  planName,
  planPressure,
  planStale,
  printable,
  resetsIn,
} from '@tade/core/pure'
import type { Frame, LaneView } from '../frame.ts'
import { type Hit, pointingIn, rowHit, sameTarget, shift, type Target } from '../hits.ts'
import { linkedRow } from '../links.ts'
import {
  type AppState,
  activeTerminal,
  markGlyph,
  ORCHESTRATOR_TAB,
  THREAD_TAB,
  terminalsOf,
  threadDraft,
} from '../model.ts'
import type { HeldLines } from '../scroll.ts'
import { BAR } from '../scrollbar.ts'
import type { Regions } from '../selection.ts'
import type { Look, Skin } from '../skin.ts'
import { nextPlanSlot, planSlotShown } from '../spend.ts'
import { type Drawn, fit, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import {
  blockAt,
  cursorDrawn,
  laneRegion,
  pointedIn,
  screenRows,
  scrolledBar,
  typingIn,
} from './lane.ts'
import { chosenView, type MachineView, UNREAD } from './machine-view.ts'
import { gutterBeside } from './rows.ts'
import { dollars, shortened, shortModel, tokens } from './text.ts'
import { threadTabLabel } from './thread-below.ts'

// Along the bottom: the orchestrator and the terminals on tabs, the few
// buttons that are not about an agent, and what the whole thing has cost.
//
// Always there and not closeable — it is how you know what Tade heard.

/**
 * The footer's buttons: the few things that are not about an agent. Starting
 * one and opening a project have their own `+` where agents and projects are,
 * and search has ctrl+k.
 *
 * Two of them open a page and do nothing else, so they are the window's own
 * grey and look alike, because they are alike. The other is a thing done to
 * the machine rather than a page to look at — the anti-sleep hold — and it
 * carries state, so what it says and wears is `labelled` below, which carries
 * the reasons.
 */
export const BUTTONS: readonly { label: string; action: string }[] = [
  { label: 'Extensions', action: 'extensions' },
  { label: 'Settings', action: 'settings' },
  { label: 'Keep awake', action: 'awake' },
]

/**
 * What one of them says and wears, given what is true now.
 *
 * **The hold.** Red while it is held, because the label is a verb and the
 * colour is the same sentence — a red button stops something: pressing it
 * lets the machine sleep again, and the loud one is on screen exactly while
 * sleep is being held off, which is the state worth seeing from across the
 * room. What it is *not* is green while it is off. `go` is the press the
 * window would like next, and an anti-sleep hold is deliberately not one Tade
 * asks anybody for — it is a choice somebody makes about their own machine.
 * So off it is the window's own grey, like the two pages: an ordinary control,
 * wanted by nobody until it is.
 *
 * **Where it cannot be held**, the label says so rather than the grey
 * pretending: a button that cannot do what it says is worse than one that is
 * not there, and pressing it answers with what is missing and what happens
 * instead. Still grey and still lit under the pointer, because it is still
 * something to press and the strip's rule is that everything in it says so.
 *
 * Black letters on every ground: the grounds are bright, and which ink a
 * ground takes is `inkOn`'s to decide.
 */
export function labelled(
  button: { label: string; action: string },
  frame: Pick<Frame, 'awake'>,
): { label: string; look: Look } {
  if (button.action === 'awake') {
    if (frame.awake?.problem != null) return { label: 'No caffeinate', look: 'rest' }
    return frame.awake?.held === true
      ? { label: 'Let it sleep', look: 'danger' }
      : { label: 'Keep awake', look: 'rest' }
  }
  return { label: button.label, look: 'rest' }
}

/** The rail foot's glyphs, one cell each in every font above; away's foot draws the same. */
export const GLYPHS = {
  extensions: '⊕',
  settings: '⊛',
  held: '●',
  asleep: '○',
  cannot: '⊘',
} as const

/**
 * One of the window's buttons as the rail's foot draws it (`view/rail.ts`): a
 * glyph in a box the width of a machine's letter, the short name beside it
 * where the rail is open, and the key that does the same, said dim at the
 * row's right edge (`keyShown`). `says` is what it does, for the keys list.
 *
 * Glyphs Menlo (Terminal's fallback), JetBrains Mono (Ghostty's) and DejaVu
 * Sans Mono all have, each one cell wide (`width.test.ts` holds the width, and
 * each was checked for a glyph of its own in those three fonts): `⊕` an add-on
 * for Extensions, `⊛` a cog's spokes for Settings — `⚙` and `▦`, the clearer
 * drawings, are missing from JetBrains Mono and come out of a fallback font
 * wider than the cell — and for the hold the TUI's own pair of marks: `●`
 * filled while the machine is held awake, red as `labelled` gives the word,
 * `○` empty while it may sleep, and `⊘` where nothing here can hold it.
 */
export function glyphed(
  button: { label: string; action: string },
  frame: Pick<Frame, 'awake' | 'bindings' | 'extensionsNeedYou'>,
): { glyph: string; name: string; look: Look; says: string; key: string | null } {
  const { look } = labelled(button, frame)
  if (button.action === 'awake') {
    const key = 'Settings › This machine'
    if (frame.awake?.problem != null)
      return { glyph: GLYPHS.cannot, name: 'No caffeinate', look, says: frame.awake.problem, key }
    return frame.awake?.held === true
      ? {
          glyph: GLYPHS.held,
          name: 'Held awake',
          look,
          says: 'held awake — press to let it sleep',
          key,
        }
      : {
          glyph: GLYPHS.asleep,
          name: 'Keep awake',
          look,
          says: 'hold the machine awake while Tade is open',
          key,
        }
  }
  if (button.action === 'extensions') {
    const needed = frame.extensionsNeedYou ?? 0
    return {
      glyph: GLYPHS.extensions,
      name: 'Extensions',
      look,
      says:
        needed > 0
          ? `${needed} need setting up or are broken`
          : 'what Tade can use, and from where',
      key: frame.bindings?.extensions ?? 'ctrl+shift+e',
    }
  }
  return {
    glyph: GLYPHS.settings,
    name: 'Settings',
    look,
    says: 'see and change what Tade has been told',
    key: frame.bindings?.settings ?? 'ctrl+,',
  }
}

/**
 * Columns a plan window's bar takes. The context meter's own width, because it
 * is the same kind of figure drawn the same way — how much of something is
 * gone — and two meters of different widths in one window read as two
 * different kinds of thing.
 */
const PLAN_CELLS = 6

/** How full a window is, 0 to 1. A service reporting past its own 100 draws full, never over. */
const share = (window: PlanWindow) => Math.min(1, Math.max(0, window.used) / 100)

/**
 * What the strip's updates chip says, which press it is, and its tone — or
 * null where there is nothing to say. One thing at a time, the most pressing
 * first: a run going, then the reload a Tade that moved is owed, then how many
 * could move. Each is what pressing it does: the run's terminal put in front,
 * the reload, the updates run. Amber for the two that want somebody, the
 * colour of work for the one that is going.
 */
export function updatesChip(
  updates: NonNullable<Frame['updates']>,
): { said: string; action: string; tone: 'busy' | 'waiting' } | null {
  const going = updates.running
  if (going) {
    const at = Math.min(going.of, going.done + 1)
    return { said: `updating ${at}/${going.of}`, action: 'updates-show', tone: 'busy' }
  }
  if (updates.reload) return { said: 'reload Tade', action: 'updates-reload', tone: 'waiting' }
  if (updates.behind > 0) {
    return { said: `updates ${updates.behind}`, action: 'updates-run', tone: 'waiting' }
  }
  return null
}

/**
 * The bottom panel's row of tabs, drawn on its top edge: the orchestrator of
 * the machine you stand on (`MachineView.talk`), the Threads tab on the thread
 * opened last, each terminal of the project you are in, `+` for another, and on the right find, fill the window and fold away. The
 * rule around them is the handle that resizes the panel.
 */
export function bottomTabs(
  state: AppState,
  width: number,
  skin: Skin,
  pointer: Pointer,
  machines: readonly MachineView[],
  /** The terminal in front's screen, as read, and the moment drawn for: what its tab's mark turns by. */
  terminalView: LaneView | null = null,
  now = 0,
  /** The threads, for the Threads tab's title and its dot. */
  threads?: Frame['threads'],
  /** This machine's orchestrators, a tab each by name where there are several (`talks.ts`). */
  orchestrators: Frame['orchestrators'] = undefined,
): { text: string; hits: Hit[] } {
  const edge: Target = { kind: 'divider', edge: 'bottom' }
  const lit = state.resizing === 'bottom' || sameTarget(state.hover, edge)
  const rule = lit ? skin.signal : skin.chrome
  const line = '━'
  const row = new Row(width, skin, pointer).text(`${line} `, rule)
  // The orchestrator of the machine you stand on (`AppState.machine`), and
  // only that one: called the orchestrator wherever it runs, because it is the
  // one you are talking to there, and every machine's tabs below were a row
  // three machines filled. Another machine's is drawn beside it only while it
  // is the one in front — somebody asked it about a project there while
  // standing here — and then by its machine's name, since it is not this
  // place's: a conversation in front with no tab lit over it is one nobody
  // could tell whose it was. It says it
  // is working the way a project's tab says its agents are: the same turning
  // mark (`markGlyph`, so the two can never be two vocabularies), inside the
  // block rather than beside it, because a glyph outside a painted tab
  // belongs to the tab on its left as much as to this one. Drawn whichever
  // tab is in front — the moment it is worth seeing is the moment you are
  // looking at a terminal instead — and only while it is actually on a turn,
  // like the marks on a project's tab: a mark kept in reserve all day is a
  // tab that never says anything.
  //
  // Something said in it while you were looking at another tab takes the
  // same place (`UNREAD`), so a turn that ends while you are away hands its
  // column from one mark to the other and the tabs beside it stay where they
  // are. What it is doing outranks what it did. A server's wears its link's
  // mark too, while it is down (`talk-tab.ts`).
  const chosen = chosenView(machines, state.machine)?.talk ?? null
  const front = machines.find(
    ({ talk }) => talk !== null && talk !== chosen && talk.tab === state.bottom,
  )?.talk
  const several = state.machine === null && orchestrators !== undefined
  let first = true
  if (several)
    for (const one of orchestrators) {
      const mark = one.busy ? ` ${markGlyph('working', now)}` : one.fresh ? ` ${UNREAD}` : ''
      if (!first) row.space()
      first = false
      row.tab(
        `${printable(one.name)}${mark}`,
        { kind: 'action', name: `talk-with:${one.id}` },
        one.on && state.bottom === ORCHESTRATOR_TAB,
      )
      // Who works for it, beside its name: away's overview beside its conversation, as a menu.
      row.icon('≡', { kind: 'menu', subject: { kind: 'team', orchestrator: one.id } })
    }
  for (const [talk, label] of [
    [several ? null : chosen, chosen?.label],
    [front, front?.named],
  ] as const) {
    if (talk === null || talk === undefined || label === undefined) continue
    if (!first) row.space()
    first = false
    row.tab(label, { kind: 'bottom-tab', tab: talk.tab }, talk.tab === state.bottom)
  }
  // The one Threads tab, on the thread opened last (THREADS-FLOW.md §6): its
  // title and home, and beside it the dot a thread wears in the list — `!`
  // while a card in it waits on you, `●` while something in it is unread. An
  // unsent New thread is a draft tab, with no key or thread menu yet.
  const key = state.bottomThread
  const draft = key === null ? threadDraft(state) : null
  if (key !== null || draft !== null) {
    const facts = threads === undefined || 'loading' in threads ? null : threads
    const thread = key === null ? null : (facts?.fold.byKey.get(key) ?? null)
    const target: Target = { kind: 'bottom-tab', tab: THREAD_TAB }
    const menu: Target | null =
      key === null ? null : { kind: 'menu', subject: { kind: 'thread-tab', thread: key } }
    const room = Math.max(12, Math.floor(width / 4))
    const label =
      key === null
        ? shortened('✎ New thread', room)
        : threadTabLabel(thread, key, facts?.area ?? null, room)
    row
      .space()
      .tab(
        label,
        target,
        state.bottom === THREAD_TAB,
        pointingIn(state.hover, menu === null ? [target] : [target, menu]),
      )
    if (thread !== null && thread.waiting > 0) row.text('!', skin.waiting)
    else if (thread !== null && thread.unread > 0 && !thread.muted) row.text('●', skin.signal)
    else row.space()
    if (menu !== null) row.icon('≡', menu)
  }
  for (const terminal of terminalsOf(state)) {
    const on = terminal.id === state.bottom
    const target: Target = { kind: 'bottom-tab', tab: terminal.id }
    const menu: Target = { kind: 'menu', subject: { kind: 'terminal', id: terminal.id } }
    const close: Target = { kind: 'action', name: `close-terminal:${terminal.id}` }
    // A tab and the two buttons beside it are one thing to point at: the tab
    // stays lit while the pointer is on them, so reaching for a close is never
    // leaving the tab, and each of them lights under the pointer on its own.
    //
    // They are always drawn, because they cost nothing to leave there and a
    // button that appears on arrival costs the two things a button is for.
    // It cannot be seen before it is needed, so the only way to learn a
    // terminal closes from its tab is to have already pointed at the tab; and
    // it cannot be reached except through the tab, since the columns it will
    // occupy are nobody's until it is drawn in them — the pointer crossing the
    // row from the right passes over its close without ever finding it. The
    // room was kept for them either way, so nothing is paid for keeping them:
    // these tabs sit in a row you sweep along, and columns taken on hover
    // would slide every tab after them out from under the pointer.
    // Named by whoever opened it, the orchestrator among them: drawn as text.
    // A command running in it turns the same mark a working agent's does,
    // inside the block as the orchestrator's does, and goes at its prompt.
    // Only the terminal in front is read, so only its tab can say.
    const running = on && terminalBusy(terminalView)
    const name = printable(terminal.name)
    row
      .space()
      .tab(
        running ? `${name} ${markGlyph('working', now)}` : name,
        target,
        on,
        pointingIn(state.hover, [target, menu, close]),
      )
    row.icon('×', close, 'danger').icon('≡', menu)
  }
  // A menu rather than the act it used to be: the lower pane holds two kinds
  // of thing now — a shell, and an agent with no task to talk to — and one
  // button cannot mean both. ctrl+t still opens a terminal without asking,
  // which is why the menu says so beside it.
  row
    .space()
    .button('+', { kind: 'menu', subject: { kind: 'bottom-new' } }, 'add')
    .space()

  const controls = (r: Row) => {
    if (activeTerminal(state)) {
      // A word, not `⌕`: no font Tade can count on has a magnifier, and
      // Ghostty drew Menlo's at Menlo's size and place, off the button's middle.
      r.button('find', { kind: 'action', name: 'find-terminal' }).space()
    }
    // Arrows the terminal's own font has. `⤢` and `⤡` are in neither
    // JetBrains Mono (Ghostty's) nor SF Mono (Terminal's), and Ghostty drew
    // them out of STIX Two Math at that font's size: larger than the cell.
    // Both buttons wear the same pair, side by side as they are: the `▾` a
    // dropdown wears beside an `↑` read as two different kinds of control.
    r.button(state.bottomMode === 'max' ? '↓' : '↑', { kind: 'action', name: 'bottom-max' }).space()
    r.button(state.bottomMode === 'min' ? '↑' : '↓', { kind: 'action', name: 'bottom-min' })
    r.text(` ${line}`, rule)
  }
  const probe = new Row(width, skin)
  controls(probe)
  // One short of meeting them: a right-hand group needs a column of room to sit in.
  const fill = width - row.used - probe.used - 1
  if (fill > 0) row.text(line.repeat(fill), rule)
  row.right(controls)
  const built = row.build()
  // Under everything: the rule itself, which is what a drag takes hold of.
  return { text: built.text, hits: [rowHit(0, width, edge), ...built.hits] }
}

/** A command is running in the terminal read as `view`, as its driver found. */
export function terminalBusy(view: LaneView | null | undefined): boolean {
  return view?.busy === true
}

/**
 * A terminal's screen, tailing like an agent's. While finding in it, its
 * scrollback instead, with the line found in view and what matched lit.
 */
export function terminalBody(opts: {
  terminal: Frame['terminal']
  width: number
  room: number
  skin: Skin
  scroll?: number
  pointer?: Pointer
  /** The half beside the one in front, which has neither bar nor cursor of its own. */
  side?: 'split'
  /**
   * The window, for the terminal in front: what its bar is lit by, and whether
   * what you type goes here. Left out for a split's second half.
   */
  state?: AppState
  /**
   * What to read the terminal's text for, or `null` to read it for nothing at
   * all — which is what a lane that answers the pointer itself gets, exactly as
   * an agent's pane hands its cells over: a path that lights up under the
   * pointer and then hands the click to the program is a worse lie than not
   * offering it.
   */
  linkers?: Frame['linkers'] | null
  /** The lines the window holds of this lane, which is what a selection reaches into. */
  held?: HeldLines
}): Drawn {
  const { terminal, room, skin, side } = opts
  const scroll = opts.scroll ?? 0
  const pointer = opts.pointer ?? { hover: null, pressed: null }
  const find = terminal?.find
  // The bar down its right, and the column it takes: only the terminal in
  // front, whose lane the window sized to leave room for it. Never while
  // finding, where what is shown is the scrollback being searched and a bar
  // drawn from the live screen would point at the wrong part of it.
  const view = opts.state && !side && !find ? (terminal?.view ?? null) : null
  const width = view ? opts.width - BAR : opts.width
  const rows: string[] = []
  const hits: Hit[] = []
  // The lane's own lines behind what is drawn, filled in below by whichever
  // branch draws them: a selection over a terminal is anchored in those, so
  // scrolling carries it rather than losing it.
  let regions: Regions = {}
  // A line of the terminal's own output, with the links and the file
  // references in it made clickable — unless the lane answers the pointer
  // itself, and then Tade's reading of its text steps aside.
  const linked = (line: string) => {
    if (opts.linkers === null) {
      rows.push(fit(line, width))
      return
    }
    const row = linkedRow(line, width, skin, pointer, opts.linkers ?? [])
    hits.push(...shift(row.hits, rows.length))
    rows.push(row.text)
  }
  if (find) {
    const at = find.line ?? find.lines.length - 1
    const start = Math.max(0, Math.min(at - Math.floor(room / 2), find.lines.length - room))
    const want = find.query.toLowerCase()
    find.lines.slice(start, start + room).forEach((line, offset) => {
      const here = start + offset === find.line
      const cut = fit(line, width)
      const plain = stripTerminalSequences(cut)
      const found = want ? plain.toLowerCase().indexOf(want) : -1
      const text =
        found >= 0
          ? plain.slice(0, found) +
            (here ? skin.transmit : skin.waiting)(plain.slice(found, found + want.length)) +
            plain.slice(found + want.length)
          : plain
      rows.push(here ? skin.selected(text) : text)
    })
  } else if (scroll > 0) {
    const screen = (terminal?.screen ?? '').split('\n')
    // Counted forward, not as `slice(-(room - 1))`: a panel with one row in it
    // would ask for the last none of them and be given all of them.
    const lines = screen.slice(Math.max(0, screen.length - Math.max(0, room - 1)))
    for (const line of lines) linked(line)
    regions = anchored(opts, screen, lines, screen.length - lines.length)
    while (rows.length < room - 1) rows.push(' '.repeat(width))
    const bar = scrolledBar(scroll, 'terminal-end', width, skin, pointer)
    hits.push(...shift(bar.hits, rows.length))
    rows.push(bar.text)
  } else {
    const lines = (terminal?.screen ?? '').split('\n')
    const seen = lines.slice(-room)
    for (const line of seen) linked(line)
    regions = anchored(opts, lines, seen, lines.length - seen.length)
    // A shell with a program in it that answers the pointer itself: the cells
    // it drew are its own, exactly as an agent's pane hands its over. Read
    // from the same `typingIn` the cursor block below reads, so the two can
    // never disagree about which lane is in front.
    // Which lane this is, read the way the look reads it: the terminal in
    // front. A split's second half never gets here — it is handed no state,
    // and so no bar and no pointer either.
    const id = opts.state ? activeTerminal(opts.state)?.id : null
    if (view && id && pointedIn(view, !!opts.state && typingIn(opts.state) === 'terminal')) {
      const screen = screenRows(view.lines, room)
      const target: Target = {
        kind: 'screen',
        lane: id,
        from: screen.from,
        drags: view.pointing === 'drag',
      }
      // The first of the region's rows, because a terminal's screen is drawn
      // from the top of it down. Pushed before the region's own hits are
      // taken aside, which is what puts them back last and so on top.
      for (let i = 0; i < screen.rows; i++) hits.push(rowHit(i, width, target))
    }
    // Where what you type lands, drawn as the program asked for its cursor:
    // solid where the keys go here, and hollow while they are elsewhere, as a
    // terminal draws one in a window that is not in front — never while a
    // panel or the line has them, which is nobody typing at a terminal at all.
    const typing = opts.state ? typingIn(opts.state) : null
    if (view && opts.state && (typing === 'terminal' || typing === 'pane')) {
      const paint = rows.map((text) => ({ text, hits: [] }))
      blockAt(
        paint,
        Math.min(lines.length, room) - 1 - view.cursor.back,
        view.cursor.column,
        width,
        skin,
        cursorDrawn(view, typing === 'terminal'),
      )
      rows.splice(0, rows.length, ...paint.map((row) => row.text))
    }
  }
  while (rows.length < room) rows.push(' '.repeat(width))
  const own = hits.splice(0)
  for (let i = 0; i < rows.length; i++) {
    if (!side) hits.push(rowHit(i, opts.width, { kind: 'scroll', area: 'terminal' }))
    hits.push(rowHit(i, opts.width, side ? { kind: 'terminal', side } : { kind: 'terminal' }))
  }
  hits.push(...own)
  if (!view || !opts.state) return { rows, hits, regions }
  // The bar last, over the click map: dragging it is not clicking into the
  // terminal, and a press that did both would scroll and steal the keyboard.
  const seen = rows.length
  const drawn = gutterBeside(
    rows.map((text, i) => ({
      text,
      hits: hits.filter((hit) => hit.row === i).map((hit) => ({ ...hit, row: 0 })),
    })),
    // A shell with an editor open in it is an agent drawing its own
    // conversation: the lane says whose the scrolling is, and this column
    // says the same thing the pane's does about it.
    view.scrolling ?? 'window',
    {
      total: Math.max(view.lines, seen),
      shown: seen,
      offset: Math.max(0, view.lines - seen - scroll),
      rows: seen,
    },
    'terminal',
    width,
    opts.state,
    skin,
  )
  return { ...stack(drawn), regions }
}

/**
 * The terminal's screen as a region a selection can be anchored in, or nothing
 * where it is not one: a split's half, which the window neither scrolls nor
 * holds lines for, and a lane whose capture did not come out of what is held.
 */
function anchored(
  opts: Parameters<typeof terminalBody>[0],
  screen: readonly string[],
  drawn: readonly string[],
  dropped: number,
): Regions {
  if (!opts.state || opts.side) return {}
  const region = laneRegion({
    held: opts.terminal ? opts.held : undefined,
    screen: screen.length,
    dropped,
    shown: drawn.length,
    top: drawn[0] ?? '',
    // A terminal's screen is drawn from the top of its region down.
    row: 0,
    back: opts.scroll ?? 0,
    // How deep the lane is now, as the look reads it: what the driver last
    // said, or — before it has said anything — how deep it was when these
    // lines were read.
    at: opts.terminal?.view?.lines ?? opts.held?.at ?? 0,
  })
  return region ? { terminal: region } : {}
}

export function renderFoot(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
  /**
   * Whether the buttons are drawn here. Off wherever the rail holds them at
   * its foot (`railHoldsButtons`), which leaves the whole row to the figures.
   */
  buttons = true,
): Drawn {
  const row = new Row(width, skin, pointer).space()
  for (const button of buttons ? BUTTONS : []) {
    const press: Target = { kind: 'action', name: button.action }
    // What each one says and wears is `labelled`'s, which carries the reasons.
    const { label, look } = labelled(button, frame)
    row.button(label, press, look)
    // Extensions is a page like Settings and is drawn as one — the same grey,
    // the same ink, the same weight. How many of them need setting up or are
    // broken is a count, and a count is said the way every other count in the
    // window is said: a badge beside the thing it is about, in the button's
    // own target so the two are one control to click.
    const needed = button.action === 'extensions' ? (frame.extensionsNeedYou ?? 0) : 0
    if (needed > 0) row.text(` ${needed} `, skin.badge, press)
    row.space()
  }
  const spend = frame.spend
  const target: Target = { kind: 'action', name: 'spend' }
  // The orchestrator's model, how hard it thinks, and the account paying for
  // it: an agent's own are on its pane, so these are only ever the one you
  // talk to.
  const switcher: Target = { kind: 'action', name: 'model:orchestrator' }
  const thinker = frame.orchestratorModel
  const level: Target = { kind: 'action', name: 'thinking:orchestrator' }
  const thinking = frame.orchestratorThinking
  const account = frame.orchestratorAccount
  const spent = spend && (spend.tokens > 0 || spend.hasCost)
  // How long the agents have been at it today, beside what they charged for
  // it: the two halves of the same question.
  const ran = spend?.runtime && spend.runtime.ms > 0 ? spend.runtime : null
  // What a subscription has left, or the API key somebody rotated to. One
  // account — the one somebody moved to, or the one with the fullest window
  // anywhere, which is the one about to stop somebody working — and every window
  // it named. Nothing at all when no harness has said: the reason is on the
  // Spend page, and a strip is no place for a sentence.
  const slot = planSlotShown(frame.plan ?? [], frame.apiKeys ?? [], state.planShown, frame.now)
  const plan = slot?.kind === 'plan' ? slot.plan : null
  const apiKey = slot?.kind === 'key' ? slot.key : null
  // Every turn at list, subscriptions included, beside what keys were billed.
  // The list figure comes first and gives way first on a narrow terminal.
  const listed = atList(spend)
  // Where pressing the name goes next, and null where there is nowhere: with
  // only one entry reporting anything there is nothing to move between, so the
  // name and the control are both left off rather than drawn doing nothing.
  const along = nextPlanSlot(frame.plan ?? [], frame.apiKeys ?? [], state.planShown, frame.now)
  const flip: Target = { kind: 'action', name: 'plan-next' }
  // Everything here is clickable, and says so under the pointer the way a
  // link does: lit and underlined, rather than a block of background that
  // would read as a button in a strip that has none.
  const lit = (of: Target, tone: (text: string) => string) =>
    sameTarget(state.hover, of) ? skin.link : tone
  // Every part at its own width. Columns held for a figure wider than today's
  // were blanks against the rule in front of it, which read as something
  // missing; a figure growing a digit moving what is beside it is the lesser.
  // Said in full where there is room, and shed from the left where there is
  // not: what it costs is the part worth keeping on a small terminal, and how
  // long it took is the next to last to go.
  //
  // What a plan has left is the last figure of all, because where a
  // subscription pays for the work it is the only one that says anything: the
  // dollars beside it are an estimate of something nobody is charged. But its
  // trimmings go early, before the controls beside them: when each window
  // comes back, and then the window that is not the tightest. Both are said
  // again on the page this opens, where the model and how hard it thinks are
  // not said anywhere else — and a control you can no longer click costs more
  // than a figure that is one click away. What is left of it gives up its bars
  // last of all: a percent with no bar is still the figure.
  const full = {
    statuses: true,
    rest: true,
    name: true,
    model: true,
    account: true,
    thinking: true,
    tokens: true,
    runtime: true,
    plan: true,
    both: true,
    bars: true,
    reset: true,
    listed: true,
    remote: true,
    updates: true,
  }
  // `remote off` is the first thing given up: it is the default, and a figure
  // is worth more than a column saying nothing listens. The right group's own
  // trimmings go cheapest first — the account's provider, the figures the Spend
  // page says again, the second window, then the controls — and its account,
  // plan and bill never: where a subscription pays, what it has left is what
  // stops somebody working.
  const away = awaySaid(frame)
  const on = away?.on === true
  // Two groups since Amir asked for them ("split in two groups something left and something
  // right aligned"): on the left what is going on — the background jobs, the reload owed, the away
  // view, and what extensions keep (Jev, the reviews, the machine) — and on the right what you run
  // as and what it costs — the model, how hard it thinks, the account and its plan window, the
  // bill. The free columns go between them. Short of room the left group gives way first, in the
  // order it always did, and only then the right's trimmings; the account and its plan (`name`,
  // `plan`, `reset`) and the bill are never given up, and nor are the background jobs.
  const shed: Array<keyof typeof full> = [
    // The left group, in the order the strip always shed it in.
    ...(on ? [] : (['remote'] as const)),
    'rest',
    ...(on ? (['remote'] as const) : []),
    'updates',
    'statuses',
    // Then the right group's trimmings, in that same order. Never its account,
    // its plan window and when that comes back (`name`, `plan`, `reset`), nor the bill.
    'account',
    'tokens',
    'both',
    'listed',
    'thinking',
    'runtime',
    'bars',
    'model',
  ]
  // Each try is the one before it with one more thing given up, so the order
  // above is the whole of what gets shed and in what order.
  const tries: Array<typeof full> = [full]
  for (const what of shed) tries.push({ ...(tries[tries.length - 1] ?? full), [what]: false })
  // The left group: what is going on.
  const going = (show: (typeof tries)[number]) => (r: Row) => {
    const { owe, pay } = seams(skin)
    // What the orchestrator left running so it could keep answering: never
    // shed, since it is the one sign that work goes on with nobody's turn on
    // it, and pressed it lists each with its age and a Stop (`wire/jobs.ts`).
    if ((frame.background ?? 0) > 0) {
      const press: Target = { kind: 'action', name: 'background-jobs' }
      pay(r)
      r.text(`⧗ ${frame.background} in background`, lit(press, skin.busy), press)
      owe()
    }
    // What could move forward, the run moving it, or the reload it is owed:
    // `updatesChip` says which, and pressing it does what it says.
    const chip = show.updates && frame.updates ? updatesChip(frame.updates) : null
    if (chip) {
      const press: Target = { kind: 'action', name: chip.action }
      pay(r)
      r.text(chip.said, lit(press, chip.tone === 'busy' ? skin.busy : skin.waiting), press)
      owe()
    }
    // The away view, as the listeners have it and not as the config wishes
    // (`awaySaid`). Pressed, it goes where pairing is — the panel with its tab
    // per machine while anything listens or another machine is linked, the
    // switch in Settings while nothing does. Before anything looked, no chip:
    // off is a claim.
    if (show.remote && away !== null) {
      const press: Target = { kind: 'action', name: away.panel ? '/away' : 'away-settings' }
      pay(r)
      r.text(away.said, lit(press, away.on ? skin.done : skin.hint), press)
      owe()
    }
    // What extensions keep here — Jev, the reviews, the machine — clicked for their view.
    if (show.statuses) {
      for (const one of (frame.statuses ?? []).slice(0, show.rest ? undefined : 1)) {
        const view: Target = { kind: 'action', name: `extension-view:${one.extension}` }
        const tone =
          one.tone === 'bad' ? skin.bad : one.tone === 'warning' ? skin.waiting : skin.hint
        pay(r)
        // An extension's own words for what it keeps — a figure a service sent
        // among them — so drawn as text.
        r.text(printable(one.text), lit(view, tone), one.viewable ? view : undefined)
        owe()
      }
    }
  }
  // The right group: what you run as and what it costs.
  const runAs = (show: (typeof tries)[number]) => (r: Row) => {
    const { owe, pay, owing } = seams(skin)
    if (show.model && thinker !== undefined) {
      const look = lit(switcher, skin.hint)
      pay(r)
      r.text(`${thinker ? printable(shortModel(thinker)) : 'no model'} ▾`, look, switcher)
      if (show.account && account?.provider) r.text(` · ${account.provider}`, look, switcher)
      // Only what needs somebody. How a provider is paid for used to be said
      // here in full — `signed in` beside every model, every draw — which is
      // three columns spent saying that the thing you are talking to works.
      // A provider with no credential for it is the other case, and it is the
      // one somebody has to do something about, so it is never one of the
      // trimmings: it stays for as long as the model it belongs to does.
      if (account?.problem) r.text(` · ${printable(account.problem)}`, skin.bad, switcher)
      owe()
      // How hard it thinks, changed like an agent's: a dropdown of the same
      // levels, beside the model it applies to.
      if (show.thinking) {
        pay(r)
        r.text(`${thinking ?? 'thinking'} ▾`, lit(level, skin.hint), level)
        owe()
      }
    }
    // What today cost, in one clickable group: the whole of it lights, because
    // the whole of it opens the same overview — the rules between its figures
    // included.
    const money = lit(target, skin.hint)
    // A share of a plan, never added to the money beside it: the two are
    // different currencies and there is no rate between them. It opens the
    // same overview, where the windows are listed account by account.
    if (plan && show.plan) {
      pay(r)
      // Whose plan, and the control that moves through subscriptions and keys.
      // With one entry the name is noise; with another entry the figure needs
      // its name, and the name is what reaches the next one. Both appear exactly
      // when `nextPlanSlot` has somewhere to go, and a person who moved stays
      // where they moved to.
      if (along && show.name) r.text(`${planName(plan)} ⇄ `, lit(flip, skin.hint), flip)
      // A bar each, the way the context meter says how much of a window is
      // gone: the session first and the longer one after it, in the order the
      // harness named them. Short of room it is the fullest alone — the one
      // about to stop somebody working.
      const windows = show.both ? plan.windows : [plan.tightest]
      const old = frame.now !== undefined && planStale(plan.at, frame.now)
      windows.forEach((window, at) => {
        if (at > 0) r.text(' · ', skin.chrome, target)
        const used = Math.round(window.used)
        // The Spend page's own thresholds and the Spend page's own colours:
        // this is the same figure drawn smaller, and two rules for when a
        // plan is worrying would disagree the day one of them moved.
        const pressure = planPressure(used)
        const tone =
          pressure === 'tight' ? skin.bad : pressure === 'warm' ? skin.waiting : skin.done
        r.text(`${window.label} `, money, target)
        if (show.bars) r.meter(share(window), PLAN_CELLS, lit(target, tone), target).space()
        // A remembered reading is what was used when it was said, and nothing
        // has said anything since: at least that much, never a fresh figure.
        // An old one is quiet rather than alarming: it is not about to stop
        // anybody, and its age beside it says so.
        r.text(`${plan.remembered ? '≥' : ''}${used}%`, lit(target, old ? skin.hint : tone), target)
        // Without a clock there is no "in two hours" to say, only the share.
        const left = frame.now === undefined ? null : resetsIn(window, frame.now)
        if (left !== null && show.reset) r.text(` ↻ ${duration(left)}`, money, target)
      })
      // A window that has started over since the reading is said as that, and
      // never as the share it had: what is used of the new one nobody has said.
      if (show.both) {
        for (const reset of plan.reset ?? []) {
          r.text(' · ', skin.chrome, target)
          r.text(`${reset.label} reset`, money, target)
        }
      }
      // How old the reading is, where it is old (`planStale`) — compact, and
      // never a trimming: a days-old 99% without its age reads as a plan about
      // to run out. A remembered one that is not yet stale says it as a
      // trimming, like when each window comes back.
      if (frame.now !== undefined && (old || (plan.remembered && show.reset))) {
        r.text(` · ${agoSaid(frame.now - plan.at)}`, money, target)
      }
      owe(target)
    }
    // A key is another entry in this same plan slot, not a second line beside
    // it. It has no window, so its money takes the place of the plan's bars;
    // its name is the same rotation control, and the money opens Spend. Today
    // and the week follow the slot's existing `both` trimming, so the week goes
    // with the second plan window before the statuses do.
    if (apiKey && show.plan) {
      pay(r)
      if (along && show.name) r.text(`${apiKey.provider} ⇄ `, lit(flip, skin.hint), flip)
      else r.text(`${apiKey.provider} `, money, target)
      r.text(`${apiKey.today} today${show.both ? ` · ${apiKey.week} 7d` : ''}`, money, target)
      owe(target)
    }
    if (spent && show.tokens) {
      pay(r)
      r.text(tokens(spend.tokens), money, target)
      owe(target)
    }
    // An agent still working is time still counting, so it is said in the
    // colour of something happening rather than the colour of a record.
    if (ran && show.runtime) {
      pay(r)
      r.text(duration(ran.ms), lit(target, ran.running ? skin.busy : skin.hint), target)
      owe(target)
    }
    // The pair stays together at the end: all turns at list first, then the
    // key-paid bill. Only the list half is shed; the billed figure never is.
    if (listed && show.listed) {
      pay(r)
      r.text(`${listed} at list`, money, target)
      owe(target)
    }
    const today = costToday(spend)
    if (today) {
      pay(r)
      r.text(today.figure, lit(target, skin.you), target).space()
      r.text(today.said, money, target)
      owe(target)
    }
    // The rule the last part owed is never drawn: the row ends a column short
    // of the edge, whichever part it ends on.
    if (owing()) r.space()
  }
  const widthOfGroup = (draw: (r: Row) => void) => {
    const probe = new Row(width, skin)
    draw(probe)
    return probe.used
  }
  const fitting = (show: typeof full) => {
    const left = widthOfGroup(going(show))
    const right = widthOfGroup(runAs(show))
    return row.used + left + (left > 0 ? GROUPS_APART : 1) + right <= width
  }
  // The first try that fits, then the right group's figures given up only to
  // make room for the left put back wherever they still fit. Only those; every
  // other part keeps the order above.
  let fits = tries.find(fitting) ?? tries[tries.length - 1] ?? full
  for (const what of ['model', 'bars', 'runtime', 'thinking', 'listed', 'both'] as const) {
    if (fits[what]) continue
    const back = { ...fits, [what]: true }
    if (fitting(back)) fits = back
  }
  // Where even the right group alone does not fit, the left gives it its columns.
  if (fitting(fits)) going(fits)(row)
  row.right(runAs(fits))
  return stack([{ text: ruled(frame.flash ?? null, width, skin), hits: [] }, row.build()])
}

/** The fewest blank columns between the strip's two groups, so they read as two. */
const GROUPS_APART = 3

/**
 * The rule over the foot, carrying the flash while there is one (`flash.ts`).
 * Nothing is drawn on it and nothing on it is pressed, so what is said there
 * covers no control and moves no row, at any width; and it is the edge of the
 * window, where the eye goes for what just happened.
 *
 * Said in the rule's own words, ink and no ground. The row under it is the
 * buttons, each a block of ground the height of a cell, and a flash on a green
 * block of its own sat flush on them — read as a fifth button, or a banner
 * over the four. A row of space between the two would be bought on every frame
 * for a moment's flash, and one that came and went with it would move the row.
 */
function ruled(flash: string | null, width: number, skin: Skin): string {
  const lead = '── '
  if (!flash || width < widthOf(lead) + 8) return skin.chrome('─'.repeat(width))
  // A column for the space after it and one for the rule it runs back into.
  // What was pressed is often named by somebody else — a branch, a path, a
  // terminal's name — so the flash is drawn as text.
  const said = shortened(printable(flash), width - widthOf(lead) - 2)
  const rest = Math.max(0, width - widthOf(lead) - widthOf(said))
  return `${skin.chrome(lead)}${skin.flash(said)}${skin.chrome(` ${'─'.repeat(Math.max(0, rest - 1))}`)}`
}

/** How long ago, in its largest unit alone: `40m ago`, `5h ago`, `4d ago`. */
export function agoSaid(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}

/**
 * Every turn at the published rate, subscriptions included — `≈` for Tade's
 * arithmetic and `≥` where some turns ran on a model no rate knows.
 */
function atList(spend: Frame['spend']): string | null {
  if (!spend || spend.listPrice === undefined || spend.listPrice === 'none') return null
  return `${spend.listPrice === 'partly' ? '≥' : ''}≈${dollars(spend.usdAtList ?? 0)}`
}

/**
 * What keys were actually billed today, the part of the pair that never sheds.
 * A plan-only day is genuinely `$0.00 billed`; a day with no work, or one whose
 * journal has not been read, has no figure. `—` is key-paid work whose amount
 * nobody could price, never a plan's unknown list price.
 */
function costToday(spend: Frame['spend']): { figure: string; said: string } | null {
  if (!spend) return null
  const listed = atList(spend)
  if (spend.tokens <= 0 && !spend.hasCost && listed === null) return null
  if (spend.unpricedBill) return { figure: '—', said: 'billed ▾' }
  const mark = spend.priced === undefined ? '' : MONEY_MARK[spend.priced]
  return { figure: `${mark}${dollars(spend.usd)}`, said: 'billed ▾' }
}

/**
 * The rules between the parts of the strip, each owed by the part before it
 * and drawn only when another part comes: whatever is left out leaves no rule
 * hanging at the end and no two side by side. A rule between two figures of
 * the day's money is that money's to click, like the figures either side.
 */
function seams(skin: Skin) {
  let owed: { of?: Target } | null = null
  return {
    owe: (of?: Target) => {
      owed = of ? { of } : {}
    },
    pay: (r: Row) => {
      if (owed) r.text(' │ ', skin.chrome, owed.of)
      owed = null
    },
    owing: () => owed !== null,
  }
}

/**
 * What the strip's away chip says: whether this machine can be reached from
 * the person's phone now, `away on` or `away off`. It used to be `remote 0`,
 * the count of pages open on this machine, which read as *no remotes* to the
 * person who had one up: a page open is the least of what it can say, and the
 * panel lists each device. Null before anything looked.
 */
export function awaySaid(frame: Frame): { said: string; on: boolean; panel: boolean } | null {
  if (!frame.remote) return null
  const here = frame.remote.on
  return { said: here ? 'away on' : 'away off', on: here, panel: here }
}
