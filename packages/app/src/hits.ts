import type { MenuSubject } from './panels/menu/state.ts'
// What is where on the screen, so a click can mean something.
//
// The rows and the map of what they are come out of the same pass: a second
// function working out where things ended up would be a second layout to keep
// in step, and the first symptom of it drifting is a button that does what the
// one above it says.
//
// Pure, like the drawing it comes from.

export type Target =
  | { kind: 'task'; task: string }
  | { kind: 'task-menu'; task: string }
  /** A note under NOTES, named by when it was said and what it said. */
  | { kind: 'note'; at: string; text: string }
  | { kind: 'lane'; task: string; lane: string }
  /** The tab beside an agent's, showing what it has done rather than its screen. */
  | { kind: 'pane-tab'; task: string; tab: 'actions' }
  /** A check on the ACTIONS tab: clicking it opens what it ran and what it printed, on the page. */
  | { kind: 'check'; task: string; check: string }
  | { kind: 'project'; project: string }
  /** A project's tab on another machine: standing in it (`goElsewhere`). */
  | { kind: 'remote-project'; machine: string; project: string }
  | { kind: 'orchestrator' }
  /** `page`: a document's own press, which opens an HTML one as a page; the tree's shows its source. */
  | { kind: 'file'; path: string; page?: true }
  /** A folder in the FILES tree: clicking it opens or closes it. */
  | { kind: 'folder'; path: string }
  /** A tab of the bottom panel: `orchestrator`, or a terminal's lane id. */
  | { kind: 'bottom-tab'; tab: string }
  /** A terminal's screen: clicking it gives it the keyboard. */
  /** The terminal in front; `split` for the one beside or below it. */
  | { kind: 'terminal'; side?: 'split' }
  /** The agent's screen: clicking it gives the keyboard back to the agent. */
  /** An agent's pane; `split` for the lane shown beside or below the main one. */
  | { kind: 'pane'; side?: 'split' }
  /** A line between regions that can be dragged to resize them. */
  | { kind: 'divider'; edge: 'rail' | 'sidebar' | 'bottom' | 'split' | 'terminal-split' | 'next' }
  /**
   * A machine's box down the rail, its name and the line under it: standing
   * on that machine. `null` is this one.
   */
  | { kind: 'machine'; machine: string | null }
  /** The branch under GIT: clicking it is its menu. */
  | { kind: 'branch' }
  /** A ≡ that opens something's menu. */
  | { kind: 'menu'; subject: MenuSubject }
  /** Somewhere the wheel scrolls, laid under what is drawn there. */
  | { kind: 'scroll'; area: ScrollArea }
  /**
   * The bar down the right of it, or along the bottom of it: where you are,
   * and a handle to move. It carries what it was drawn from, because a drag
   * has to be turned back into a line to scroll to and the drawing is the only
   * thing that knows the sums. `across` is the one lying down, whose numbers
   * are columns rather than lines. `at` is the line a panel's body was drawn
   * from, which is not the one it keeps while it follows its keyboard.
   */
  | {
      kind: 'scrollbar'
      area: ScrollArea
      total: number
      shown: number
      across?: true
      at?: number
      /** What its scrolling is kept for, where that is one thing of several (a card's request). */
      of?: string
      /** When the newest message drawn in it was said, where it is a conversation. */
      end?: number
    }
  /**
   * A line of the orchestrator's input, by the visual line the editor drew:
   * clicking one puts the caret where the click was, as any text box does.
   */
  | { kind: 'input'; line: number }
  /** A channel's or a thread's own box, by its key: a press puts the cursor in it. */
  | { kind: 'box'; key: string }
  /**
   * A line of the file being read, by its line in the file: clicking one puts
   * the caret there and lets you type. Which character that is comes from how
   * far along the hit the click landed, which only the hit knows.
   */
  | { kind: 'caret'; line: number }
  /**
   * A changed file: clicking it opens the editor with the change drawn into it.
   * The task is whose changes they are, and nothing where they are the
   * checkout's own — which in a shared checkout is every uncommitted change.
   */
  | { kind: 'change'; task: string | null; path: string }
  /**
   * A cell of a lane's own screen, on a lane that took the whole screen, asked
   * for the mouse and has the keyboard: what the pointer does here is the
   * program's, not the window's.
   *
   * It carries what only the drawing knows — which lane, which row of *that
   * program's* screen the first of these rows is, and whether it asked to be
   * told about movement as well as presses, which is what decides whether a
   * drag over it selects here or there. The same reason `scrollbar` carries
   * its numbers: a press has to be turned back into something the region
   * understands, and the drawing is the only thing that knows the sums.
   */
  | { kind: 'screen'; lane: string; from: number; drags: boolean }
  /** A link on an agent's screen. */
  | { kind: 'link'; url: string }
  /**
   * A file reference on an agent's screen, maybe at a line. Which machine's
   * orchestrator said it, where one did (`Said`): `here` is this machine's own,
   * so it is on this disk wherever you stand; `there` is the machine whose tab
   * it is in, so it is on that machine's disk wherever you stand.
   */
  | ({ kind: 'place'; path: string; line?: number; column?: number } & Said)
  /**
   * A section's heading. `quiet` is what the drawing found: nothing in it, so
   * it is shut unless asked for — carried here so that pressing it does what
   * the heading under the pointer said, rather than what a second reading of
   * the state a frame later would say.
   */
  | { kind: 'section'; section: string; quiet?: boolean }
  | { kind: 'action'; name: string }
  /** A panel's own control, named by the panel. */
  | { kind: 'control'; id: string }
  /** Outside an open panel: clicking here closes it. */
  | { kind: 'dismiss' }
  /** Inside a panel but on nothing: swallows the click so it cannot fall through. */
  | { kind: 'inert' }

/**
 * Whose orchestrator said a path: this machine's (`here`), another machine's
 * by its name (`there`), or neither — an agent's screen, which is on the disk
 * of wherever you stand.
 */
export type Said = { here?: true; there?: never } | { here?: never; there?: string }

/**
 * Somewhere the wheel moves what is shown: the sidebar, a panel, the
 * conversation. `plan` is the picture of a chain where an agent's screen
 * would be, which only ever moves sideways; `page` is what that picture is
 * drawn on — queued work, the plan, a schedule — which moves up and down.
 * `card` is the command an approval in the agent's pane is for.
 */
export type ScrollArea =
  /** The machine rail, where it has more machines than rows (`view/rail.ts`). */
  | 'rail'
  | 'sidebar'
  | 'panel'
  /** The list down the side of a panel that has one, which scrolls by itself. */
  | 'panel-side'
  | 'transcript'
  /** The `/` menu over the conversation or a thread (`view/strip.ts`). */
  | 'menu'
  | 'pane'
  | 'terminal'
  | 'plan'
  | 'actions'
  | 'page'
  | 'card'
  /** The open channel's list of threads, the Threads place's middle column (`view/threads.ts`). */
  | 'list'

/** The part of a command one row of an approval card draws (`view/approval.ts`). */
export interface Reads {
  /** The request and its command. */
  of: string
  from: number
  to: number
  /** How wide the row is: a hit narrower than that has something laid over it. */
  wide: number
}

export interface Hit {
  /** Inclusive row, zero-based from the top of the window. */
  row: number
  /** Inclusive column range. */
  from: number
  to: number
  target: Target
  /**
   * A field somebody types into. Pressing one may be a control's to answer
   * — Settings' edit, a search box — but what is under the pointer is a
   * place to type, and the pointer says so (`shapeOver`).
   */
  typed?: true
  /** A row of a command somebody is asked to allow, and which part of it that row is. */
  reads?: Reads
}

/** The scrollable area under this cell, whatever is drawn over it. */
export function scrollAt(hits: readonly Hit[], x: number, y: number): ScrollArea | null {
  let found: ScrollArea | null = null
  for (const hit of hits) {
    if (hit.target.kind === 'scroll' && hit.row === y && x >= hit.from && x <= hit.to)
      found = hit.target.area
  }
  return found
}

/** What is at this cell, if anything. Later hits win: they are drawn on top. */
export function hitAt(hits: readonly Hit[], x: number, y: number): Target | null {
  return hitBoxAt(hits, x, y)?.target ?? null
}

/**
 * The same, as the hit itself: what was clicked *and* where it starts, for the
 * few things that care how far along them the pointer landed.
 */
export function hitBoxAt(hits: readonly Hit[], x: number, y: number): Hit | null {
  let found: Hit | null = null
  for (const hit of hits) {
    if (hit.row === y && x >= hit.from && x <= hit.to) found = hit
  }
  return found
}

/** A row that is entirely one thing, which most of them are. */
export function rowHit(row: number, width: number, target: Target): Hit {
  return { row, from: 0, to: Math.max(0, width - 1), target }
}

/**
 * Where the targets compared while something draws are written down: null
 * whenever nobody is asking, which is all the time but while a region is
 * drawn for keeping (`view/last-frame.ts`).
 */
let asked: Set<Target> | null = null

/**
 * `draw`, with every target `sameTarget` and `pointingIn` were asked about
 * while it ran added to `into`. Which is what a drawing looked for under the
 * pointer — a row's close and menu included, which it draws only once the
 * pointer is on the row and which another region may draw too — recorded as
 * it draws rather than listed, as the fields it reads are.
 */
export function noting<T>(into: Set<Target>, draw: () => T): T {
  const was = asked
  asked = into
  try {
    return draw()
  } finally {
    asked = was
  }
}

/** The same thing on screen: compared by what it is, not by which object. */
export function sameTarget(a: Target | null, b: Target | null): boolean {
  if (asked !== null) {
    if (a !== null) asked.add(a)
    if (b !== null) asked.add(b)
  }
  if (a === null || b === null) return a === b
  // Two kinds are never one thing, and saying so serialises nothing: a notch
  // of the wheel asks this of every hit on the screen, twice (`extentOf`), and
  // two JSON strings a hit was 20µs of every notch of a flick.
  if (a.kind !== b.kind) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Whether the pointer is anywhere in one thing: a row or a tab, and the
 * buttons that belong to it and are drawn beside it.
 *
 * Every control is its own target, so a row that asked only about itself goes
 * dark the moment you reach for its close — and the buttons it lit up to offer
 * you go with it, out from under the pointer that summoned them. Moving onto a
 * child is not leaving the parent, and this is the one place that says so.
 */
export function pointingIn(hover: Target | null, group: readonly Target[]): boolean {
  // All of the group, where somebody is noting: past the one the pointer is
  // on, the rest are what the pointer moving there would light just the same.
  if (asked !== null) for (const one of group) asked.add(one)
  return group.some((one) => sameTarget(hover, one))
}

/**
 * Whether pointing at this is pointing at something you can press. Rows of
 * transcript are clickable in the sense that they focus the strip, but they
 * are not buttons, and asking for a hand over them would be a lie.
 */
export function pressable(target: Target | null): boolean {
  if (!target) return false
  return (
    target.kind !== 'inert' &&
    target.kind !== 'orchestrator' &&
    target.kind !== 'dismiss' &&
    target.kind !== 'scroll' &&
    target.kind !== 'scrollbar' &&
    target.kind !== 'input' &&
    target.kind !== 'box' &&
    target.kind !== 'caret' &&
    target.kind !== 'terminal' &&
    target.kind !== 'pane' &&
    // A program draws its own controls and the window cannot tell which cell
    // is one, so a hand over all of it would be a lie about every other cell.
    target.kind !== 'screen' &&
    target.kind !== 'divider'
  )
}

/** A pointer shape by its CSS name, which is what `OSC 22` takes. */
export type PointerShape = 'pointer' | 'default' | 'text' | 'ew-resize' | 'ns-resize'

/**
 * The pointer a terminal that can show one is asked for over this: a hand
 * over what can be pressed, arrows over an edge that drags, and a caret over
 * a field and over words — which is everything else, because a drag anywhere
 * that is not a control selects them.
 *
 * The caret is what Terminal shows over all of it whatever it is told, and
 * what Ghostty shows nowhere once a program asks for the mouse — it puts the
 * arrow up then, and keeps it until it is asked for something else. Asking
 * only over the line and a file left the conversation, an agent's screen and
 * every search box under an arrow there.
 */
export function shapeOver(target: Target | null, typed = false): PointerShape {
  if (target?.kind === 'divider')
    return target.edge === 'sidebar' || target.edge === 'rail' || target.edge === 'next'
      ? 'ew-resize'
      : 'ns-resize'
  if (typed || target?.kind === 'caret' || target?.kind === 'input' || target?.kind === 'box')
    return 'text'
  if (pressable(target)) return 'pointer'
  // A bar is taken hold of, and the dark round a panel puts it away: neither is words.
  if (target?.kind === 'scrollbar' || target?.kind === 'dismiss') return 'default'
  return 'text'
}

/**
 * Whether something is both a control and text: a link or a file reference
 * Tade found inside somebody else's words.
 *
 * Every other control is a thing the window drew, and a press on one is a
 * press and nothing else. These two were not drawn — they are a reading of
 * text that is there to be read — so a press on one has to be able to mean
 * either, and which it was is only knowable when the button comes back up: a
 * press that never moved is a click and opens it, and one that moved is a drag
 * and selects. Without this, a line with a URL in it was a line you could not
 * start selecting at, which is not what a terminal does.
 */
export function selectableText(target: Target | null): boolean {
  return target?.kind === 'link' || target?.kind === 'place'
}

/**
 * The rows one thing covers: where it starts and how many rows it is — or,
 * `across`, where it starts along the window and how many columns it is, for
 * something lying down. Read back out of the map rather than remembered while
 * drawing, because a region's rows are moved to where the region ended up
 * long after it drew them — so only the map knows where a scrollbar actually
 * is. Either way it comes back as a start and a count of cells: the sums that
 * move a thumb do not care which way it points.
 */
export function extentOf(
  hits: readonly Hit[],
  target: Target,
  across = false,
): { top: number; rows: number } {
  let first = Number.POSITIVE_INFINITY
  let last = -1
  for (const hit of hits) {
    if (!sameTarget(hit.target, target)) continue
    first = Math.min(first, across ? hit.from : hit.row)
    last = Math.max(last, across ? hit.to : hit.row)
  }
  return last < 0 ? { top: 0, rows: 0 } : { top: first, rows: last - first + 1 }
}

/** Move a region's hits to where the region was put. */
export function shift(hits: readonly Hit[], rows: number, cols = 0): Hit[] {
  return hits.map((hit) => ({
    ...hit,
    row: hit.row + rows,
    from: hit.from + cols,
    to: hit.to + cols,
  }))
}
