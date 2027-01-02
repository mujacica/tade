import type { Component } from '@earendil-works/pi-tui'
import { isPage, type LaneId } from '@tade/core'
import { textOf } from '@tade/input'
import type { Frame } from '../frame.ts'
import {
  type PointerShape,
  pressable,
  type ScrollArea,
  sameTarget,
  shapeOver,
  type Target,
} from '../hits.ts'
import { resolveLayout } from '../layout.ts'
import { elsewhereOf, goElsewhere, selectAgent } from '../machines.ts'
import {
  type AppState,
  dragAgent,
  dragFileBy,
  dropAgent,
  grabBar,
  leaveLine,
  ORCHESTRATOR_TAB,
  offsetOf,
  openBox,
  openLine,
  resizeTo,
  scrollBarTo,
  scrollBy,
  selectProject,
  showOrchestrator,
  showTerminal,
  toggleCheck,
  toggleFolder,
  toggleSection,
  viewActions,
  viewLane,
} from '../model.ts'
import { fileSelection } from '../panels/file/state.ts'
import type { MenuSubject } from '../panels/menu/state.ts'
import type { PanelOutcome } from '../panels/outcome.ts'
import { type PanelInputs, panelClick, panelDismiss } from '../panels.ts'
import type { Offered } from '../pending.ts'
import { Painted, type PointerEvent } from '../pointer.ts'
import { noteRecent } from '../projects.ts'
import type { Reach } from '../scroll.ts'
import { pointerSequence } from '../skin.ts'
import { splitRatio } from '../split.ts'
import { isTalkTab, showTalk } from '../talk-tab.ts'
import { isThere, refOf } from '../there.ts'
import { LastFrame } from '../view/last-frame.ts'
import { notify, type Pressed, type Wiring } from './context.ts'
import { EdgeHold } from './edge.ts'

// The mouse, which is a shortcut into what you could also have typed.
//
// Two tables, and their order is behaviour the way `onInput`'s is: `pointer`
// answers what the pointer did — a wheel, a drag, a press, a selection let go
// of — and `clicked` answers what it landed on. Nothing here types a command
// for you to finish; what needs more than a click opens a panel, and every
// target is something that already had a name.
//
// Where an event came from is `pointer.ts`: the component that painted the
// frame is what knows where everything landed, and this subject never works
// that out a second time.

/** Whose menu a right-click on this would open, if it has one. */
function subjectOf(target: Target): MenuSubject | null {
  switch (target.kind) {
    case 'task':
    case 'task-menu':
      return { kind: 'task', task: target.task }
    case 'note':
      return { kind: 'note', at: target.at, text: target.text }
    case 'file':
      return { kind: 'file', path: target.path, folder: false }
    case 'folder':
      return { kind: 'file', path: target.path, folder: true }
    case 'change':
      return { kind: 'change', task: target.task, path: target.path }
    case 'branch':
      return { kind: 'branch' }
    case 'project':
      return { kind: 'project', project: target.project }
    case 'remote-project':
      return { kind: 'remote-project', machine: target.machine, project: target.project }
    case 'machine':
      // A server's box down the rail has its name's menu, as its chip did.
      return target.machine === null ? null : { kind: 'machine', machine: target.machine }
    case 'menu':
      return target.subject
    case 'bottom-tab':
      return target.tab === ORCHESTRATOR_TAB || isTalkTab(target.tab)
        ? null
        : { kind: 'terminal', id: target.tab }
    default:
      return null
  }
}

/** A notch of the wheel, as the component that read it says it. */
type Wheeled = Extract<PointerEvent, { kind: 'wheel' }>

/** Two notches of one movement of the hand: one region, one way round, shift and side alike. */
function sameRun(was: Wheeled, now: Wheeled): boolean {
  return (
    was.area === now.area &&
    was.shift === now.shift &&
    was.turnedSideways === now.turnedSideways &&
    Math.sign(was.rows) === Math.sign(now.rows)
  )
}

/** What this subject needs from the rest of the window. */
export interface MouseDeps {
  /** The window is closing, or has closed. */
  stopped(): boolean
  /** Another screen has the terminal, so nothing here may draw over it. */
  borrowed(): boolean
  /** How big the terminal is, for a divider dragged to a cell. */
  size(): { columns: number; rows: number }
  /** Straight to the terminal: the pointer's own shape, which is not a frame. */
  write(data: string): void
  /** Whether this terminal shows a pointer shape at all. */
  pointerShapes(): boolean
  /** Where the panes and the strip are, for a divider dragged to a cell. */
  /** Where you left a divider, a fold or an order, written down as you leave it. */
  remember(): void
  /** What an open panel answers a click against, and what that answer changes. */
  panelInputs(): PanelInputs
  applyPanel(outcome: PanelOutcome): void
  /** The menu of whatever was right-clicked. */
  openMenu(subject: MenuSubject, at: { x: number; y: number }): void
  /** A named action, as a button would run it, and where that button is. */
  run(action: string, from?: Pressed): void
  /**
   * A lane was scrolled: cut what is held to where it now is. True when that
   * cut is the whole answer, which is what says whether the driver has to be
   * asked at all — a cut over the live rows is drawn and still looked behind.
   */
  reslice(area: 'pane' | 'terminal'): boolean
  soonTick(): void
  /** A lane that answers the wheel itself was turned in, so the window does not. */
  turnedInLane(event: Extract<PointerEvent, { kind: 'wheel' }>): boolean
  /** The notch being answered was the wheel turned sideways at the terminal. */
  sideways(): boolean
  /** The orchestrator's line: its caret, what is selected on it, and a click in it. */
  selectTo(line: number, cell: number, extend: boolean, drag: boolean): void
  selectedOnLine(): string | null
  clickedOn(line: number, cell: number, clicks: number): void
  /** What a drag let go of puts on the clipboard, said in the strip. */
  copySelection(text: string): void
  /** Where the things you click on lead. */
  resolvePath(path: string): string
  openFile(path: string, line?: number | null): void
  /** A document opened as what it is: an HTML page in the browser (`Files.openDocument`). */
  openDocument(path: string, line?: number | null): void
  openLink(url: string): void
  openChange(task: string | null, path: string): void
  openNote(note: { at: string; text: string }): void
  /** Clicking a task that is not running opens its agent again. */
  openAgent(): void
}

/** What a press opens on the disk it is on: another machine's, while you stand in one of its projects. */
const THERE_ON_DISK: ReadonlySet<Target['kind']> = new Set([
  'file',
  'folder',
  'place',
  'change',
  'branch',
])

export class Mouse {
  private readonly wire: Wiring
  private readonly deps: MouseDeps
  /** A drag held off the top or bottom of the file: it goes on scrolling until it is let go. */
  private readonly draggingFile = new EdgeHold<{ rows: number; cell: number }>(
    (held) => this.dragFile(held.rows, held.cell),
    (was, now) => Math.sign(was.rows) === Math.sign(now.rows),
  )
  /** The same for a region — the conversation, a screen — with a selection being dragged in it. */
  private readonly draggingRegion = new EdgeHold<{ area: ScrollArea; rows: number; reach: Reach }>(
    (held) => this.dragRegion(held.area, held.rows, held.reach),
    (was, now) => was.area === now.area && Math.sign(was.rows) === Math.sign(now.rows),
  )
  /** Notches turned this turn and not answered yet, added up (`turn`). */
  private turning: Wheeled | null = null
  /** The pointer the terminal was last asked for; the arrow until then, as reporting the mouse leaves it. */
  private shape: PointerShape = 'default'
  /** The component this subject paints with, once the TUI holds it: what the last frame drew is in it. */
  private painted: Painted | null = null

  constructor(wire: Wiring, deps: MouseDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * The one component the TUI holds, wired to this subject: it paints the
   * frame it is handed, and every mouse event it reads comes back to
   * `pointer`.
   */
  component(
    frame: (width: number) => { state: AppState; frame: Frame },
    clock: () => number,
  ): Component {
    this.painted = new Painted(
      frame,
      (event) => this.pointer(event),
      (text) => this.deps.copySelection(text),
      clock,
      new LastFrame({ checked: this.wire.opts.checkLastFrame === true }),
      () => this.deps.sideways(),
    )
    return this.painted
  }

  /**
   * How far a region goes, as the last frame drew it: for a key that moves a
   * region, which has no notch to carry the bar's numbers in and must not lay
   * the region out again to find them.
   */
  reach(area: ScrollArea): Reach {
    return this.painted?.reach(area) ?? { total: 0, shown: 0 }
  }

  /** The request whose card the last frame drew with an Allow button (`Painted.offered`). */
  offered(): Offered | null {
    return this.painted?.offered() ?? null
  }

  /** What is lit in the window, as the last frame drew it: what Cmd+C copies (`Painted.litText`). */
  litText(): string | null {
    return this.painted?.litText() ?? null
  }

  /**
   * A notch of the wheel, added to the notches turned before it this turn and
   * answered with them once the turn is over (`settle`): one move however many
   * of them a flick put into one read of the terminal.
   *
   * Answered one at a time, every notch was a move, a cut of the lines a lane
   * holds and a frame asked for — forty of them in a flick that arrives as one
   * event, every one of them the same arithmetic over the same map, because
   * nothing is drawn between two notches of one event. Added up, it is one.
   * Only a run adds up: the same region, the same way round, shift held or not
   * — the same move, which is the case where answering it once or forty times
   * comes to the same place. A move clamped at the end it is going towards
   * stays clamped there, so the sum of a run lands exactly where the run would
   * have; a turn back the other way does not, so it starts a run of its own.
   * What a notch is worth is still each notch's own (`Wheel`), worked out as it
   * arrives, so the ramp and what it carries are as they were.
   */
  private turn(event: Wheeled): boolean {
    const was = this.turning
    if (was && sameRun(was, event)) {
      this.turning = { ...event, rows: was.rows + event.rows }
      return false
    }
    this.settle()
    this.turning = event
    queueMicrotask(() => this.settle())
    return false
  }

  /**
   * Answer the notches turned so far, as the one move they add up to. At the
   * end of the turn, and before anything that has to come after them: any
   * other pointer event, and any key — typing at a lane takes it back to its
   * newest line, and a notch answered after that would take it away again.
   */
  settle(): void {
    const turning = this.turning
    if (!turning) return
    this.turning = null
    if (this.deps.stopped() || this.deps.borrowed()) return
    if (this.scrolled(turning)) this.wire.draw()
  }

  /** The wheel, answered. Whether anything visible changed. */
  private scrolled(event: Wheeled): boolean {
    const panel = this.wire.state.panel
    // The picture of a chain only ever moves sideways, so the wheel over
    // it does, shift or no shift, where the page it is on has nothing above
    // or below it — where it has, a notch up or down is the page's and never
    // reaches here as the picture's (`notchedIn`). Somewhere with nowhere to
    // go sideways hands the wheel back rather than swallowing it, and it
    // scrolls as it would without shift.
    if (!panel && (event.turnedSideways || event.shift || event.area === 'plan')) {
      const moved = scrollBy(this.wire.state, event.area, event.rows, event.sideways, true)
      if (moved !== this.wire.state) {
        this.wire.put(moved)
        return true
      }
    }
    // Except a notch the terminal says went sideways, which is never handed
    // back as up or down: Ghostty puts one between every few notches of a
    // swipe that is, and each would jolt the list the swipe was moving.
    if (event.turnedSideways) return false
    // A panel is scrolled the way everything else is: through the one
    // move, clamped to what the bar beside it said the body actually is.
    // It used to be answered by pressing the panel's own down key, which
    // moved *what is chosen* rather than what is shown — so scrolling
    // Settings jumped a setting at a time and skipped the ones between,
    // and the bar that would have said how far there was to go was never
    // drawn at all. Both were the same bug: nothing knew how long the
    // body was.
    // An open panel is in front of everything: the wheel beside it moves
    // nothing behind it, however much of the window is still drawn there.
    if (panel && event.area !== 'panel' && event.area !== 'panel-side') return false
    // A lane whose program took the whole screen keeps no scrollback for
    // the window to move, and the ones that do it ask for the mouse so
    // they can answer the wheel themselves. So it gets the wheel, and
    // scrolls its own conversation. Nothing here changes: what it does
    // with it is read back on the next look, like everything else it draws.
    if (this.deps.turnedInLane(event)) return false
    // Everywhere else: the one move, clamped to what the last frame said
    // the region actually is. Nothing is laid out again to find that out.
    const moved = scrollBy(this.wire.state, event.area, event.rows, event.reach)
    // Up to the top of the conversation, where what was said before this
    // window opened is read in: the wheel going on is asking for it.
    if (event.area === 'transcript' && event.rows < 0 && moved.transcript.earlier) {
      if (offsetOf(moved, 'transcript', event.reach.total, event.reach.shown) === 0) {
        this.deps.run('transcript-earlier')
      }
    }
    // The same at the top of an agent's history on a server, drawn with no
    // terminal here: the page before is read in (`ServerAgents.earlier`).
    if (event.area === 'pane' && event.rows < 0 && historyThere(moved)) {
      if (offsetOf(moved, 'pane', event.reach.total, event.reach.shown) === 0) {
        this.deps.run('remote-earlier')
      }
    }
    if (moved === this.wire.state) return false
    this.wire.put(moved)
    if (event.area === 'pane' || event.area === 'terminal') {
      // A lane's screen is read from the driver, so the wheel would leave
      // the text where it was until the next look while the bar beside it
      // had already moved. Cut the lines we hold to where it now is, and
      // ask for more only when it has gone past them or onto the live rows
      // — which is what the cut says, and the only reason to go to the
      // driver at all. Asking anyway cost a screen read a notch in two
      // lanes, 81 ms of a 735 ms flick spent finding out that nothing had
      // changed.
      if (!this.deps.reslice(event.area)) this.deps.soonTick()
    }
    return true
  }

  /**
   * The pointer moved, pressed, let go or clicked. Returns whether anything
   * visible changed, so moving across empty space costs no redraw.
   */
  private pointer(event: PointerEvent): boolean {
    if (this.deps.stopped() || this.deps.borrowed()) return false
    // Anything but the pointer passing over is somebody doing something
    // (`presses`), and somebody here (`lastKeyAt`): a click never reaches
    // `Keyboard.onInput`, which sets it for a key, because the screen's own
    // listener takes every mouse report first.
    if (event.kind !== 'move') {
      this.wire.put({
        ...this.wire.state,
        lastKeyAt: this.wire.now(),
        presses: this.wire.state.presses + 1,
      })
    }
    // A notch waits for the rest of its turn; anything else comes after the
    // notches turned before it, so those are answered first.
    if (event.kind === 'wheel') return this.turn(event)
    this.settle()
    switch (event.kind) {
      case 'point':
        // To the lane, behind whatever was typed at it this turn (`outbox.ts`),
        // and nothing here changes: the window keeps no idea of what it did
        // with it, which would be a second description of somebody else's
        // screen. How much of it the program hears is the driver's, from what
        // it asked for at the moment of the call. Not through a dep as the
        // wheel is, because nothing is decided here — which lane and which of
        // its cells was the drawing's to say.
        this.wire.outbox.point(event.lane as LaneId, event.report)
        this.deps.soonTick()
        return false
      case 'grab':
        this.wire.put({ ...this.wire.state, resizing: event.edge })
        return true
      case 'take':
        this.wire.put(grabBar(this.wire.state, event.bar, event.track, event.y))
        // A screen scrolled back is read further back than it is tall: ask for
        // the lines now rather than at the next beat.
        if (event.bar.area === 'pane' || event.bar.area === 'terminal') {
          if (!this.deps.reslice(event.bar.area)) this.deps.soonTick()
        }
        return true
      case 'drag': {
        const bar = this.wire.state.scrolling
        if (bar) {
          this.wire.put(scrollBarTo(this.wire.state, event.y))
          if (bar.area === 'pane' || bar.area === 'terminal') {
            // As the wheel does: the text goes with the thumb rather than a
            // look behind it, and what the held lines cannot reach is asked for.
            if (!this.deps.reslice(bar.area)) this.deps.soonTick()
          }
          return true
        }
        if (!this.wire.state.resizing) return false
        if (this.wire.state.resizing === 'split' || this.wire.state.resizing === 'terminal-split') {
          this.wire.put(this.dragSplit(this.wire.state.resizing, event))
          return true
        }
        // The sidebar is measured from the rail's edge, where there is a rail.
        const { railWidth } = this.laidOut()
        this.wire.put(
          resizeTo(this.wire.state, event, {
            height: Math.max(6, this.deps.size().rows),
            left: railWidth > 0 ? railWidth + 1 : 0,
            width: this.deps.size().columns,
          }),
        )
        return true
      }
      case 'move': {
        if (sameTarget(this.wire.state.hover, event.target)) return false
        this.wire.put({ ...this.wire.state, hover: event.target })
        // A hand over what can be pressed, arrows over what can be dragged and
        // a caret over words and fields, where the terminal can show one.
        const shape = shapeOver(event.target, event.typed === true)
        if (shape !== this.shape && this.deps.pointerShapes()) {
          this.shape = shape
          this.deps.write(pointerSequence(shape))
        }
        return true
      }
      case 'press':
        if (!pressable(event.target)) return false
        this.wire.put({ ...this.wire.state, pressed: event.target })
        return true
      case 'reorder':
        this.wire.put(dragAgent(this.wire.state, event.task, event.to))
        return true
      case 'release':
        this.draggingFile.letGo()
        this.draggingRegion.letGo()
        if (this.wire.state.scrolling) {
          this.wire.put({ ...this.wire.state, scrolling: null, pressed: null })
          return true
        }
        if (this.wire.state.resizing) {
          // Where you let go is where it stays, this time and next.
          this.wire.put({ ...this.wire.state, resizing: null })
          this.deps.remember()
          return true
        }
        if (this.wire.state.reordering) {
          // So does an agent let go of in the list.
          this.wire.put({ ...dropAgent(this.wire.state), pressed: null })
          this.deps.remember()
          return true
        }
        if (this.wire.state.pressed === null) return false
        this.wire.put({ ...this.wire.state, pressed: null })
        return true
      case 'click':
        this.wire.put({ ...this.wire.state, pressed: null })
        this.clicked(event.target, event.button, {
          x: event.x,
          y: event.y,
          cell: event.cell,
          clicks: event.clicks,
        })
        return true
      case 'select':
        this.deps.selectTo(event.line, event.cell, event.extend, event.drag)
        return true
      case 'selected': {
        const selected = this.deps.selectedOnLine()
        if (selected !== null) this.deps.copySelection(selected)
        return false
      }
      case 'select-file':
        this.draggingFile.letGo()
        this.selectInFile(event.line, event.cell, event.how)
        return true
      case 'drag-file':
        this.dragFileOn(event.rows, event.cell)
        return true
      case 'drag-region':
        this.dragRegionOn(event.area, event.rows, event.reach)
        return true
      case 'selected-file': {
        this.draggingFile.letGo()
        const text = this.fileSelectionText()
        if (text !== null && text.trim() !== '') this.deps.copySelection(text)
        return false
      }
    }
  }

  /**
   * The caret put where the pointer is in the file, with whatever the press
   * meant for the selection behind it. It goes through the panel, like every
   * other click on it: what a press means to a file is the panel model's, and
   * what is selected lives there beside the caret.
   */
  private selectInFile(line: number, cell: number, how: string): void {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'file') return
    this.deps.applyPanel(panelClick(panel, `caret:${line}:${cell}:${how}`, this.deps.panelInputs()))
  }

  /**
   * A drag held off the top or the bottom of the file: it scrolls under the
   * selection, as far past the edge as the pointer is and on until it is let
   * go — the pointer sitting still off the end still reports nothing, and a
   * selection that stopped there could never reach past one screen.
   */
  private dragFileOn(rows: number, cell: number): void {
    this.draggingFile.hold({ rows, cell })
  }

  /**
   * A selection dragged off the top or the bottom of the region it was started
   * in: the region scrolls under it, as far past the edge as the pointer is
   * held and on until it comes back inside or is let go — the pointer sitting
   * still off the end reports nothing, and a selection that stopped there could
   * never reach past one screen.
   */
  private dragRegionOn(area: ScrollArea, rows: number, reach: Reach): void {
    if (rows === 0) this.draggingRegion.letGo()
    else this.draggingRegion.hold({ area, rows, reach })
  }

  /** The window is closing: every drag let go of, and notches nobody will see answered dropped. */
  letGo(): void {
    this.draggingFile.letGo()
    this.draggingRegion.letGo()
    this.turning = null
  }

  /** One step of that: the region scrolled, and the selection reaching the new edge. */
  private dragRegion(area: ScrollArea, rows: number, reach: Reach): void {
    const moved = this.deps.stopped()
      ? this.wire.state
      : // A card's is asked again: what it was last drawn at moves with each step.
        scrollBy(this.wire.state, area, rows, area === 'card' ? this.reach(area) : reach)
    if (moved === this.wire.state) {
      // Nowhere left to go: a timer redrawing the same screen twelve times a
      // second for the rest of the drag is a spinner nobody asked for.
      this.draggingRegion.letGo()
      return
    }
    this.wire.put(moved)
    if (area === 'pane' || area === 'terminal') {
      // As the wheel does: the text goes with the bar rather than a look
      // behind it, and what the held lines cannot reach is asked for.
      if (!this.deps.reslice(area)) this.deps.soonTick()
    }
    this.wire.draw()
  }

  /** One step of that: the file scrolled, and the selection reaching the new edge. */
  private dragFile(rows: number, cell: number): void {
    // Through the one move, against the rows the file drew (`dragFileBy`).
    const step = this.deps.stopped() ? null : dragFileBy(this.wire.state, rows, this.reach('panel'))
    if (!step) {
      this.draggingFile.letGo()
      return
    }
    this.deps.applyPanel(
      panelClick(step.panel, `caret:${step.line}:${cell}:drag`, this.deps.panelInputs()),
    )
    // The end of the file: the selection has reached as far as it goes, and a
    // timer that redraws the same screen twelve times a second for the rest
    // of the drag is a window working for nothing.
    if (!step.moved) this.draggingFile.letGo()
  }

  /** What is selected in the file, as its text, or nothing when nothing is. */
  fileSelectionText(): string | null {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'file' || !panel.edit) return null
    const selected = fileSelection(panel)
    return selected ? textOf(panel.edit.lines, selected) : null
  }
  /**
   * Something was clicked.
   *
   * Every target is something you could also have typed or said, which is the
   * point: the mouse is a shortcut into the same actions, never a second way of
   * driving Tade that behaves differently. Nothing here types a command for
   * you to finish — what needs more than a click opens a panel.
   */
  clicked(
    target: Target,
    button: 'left' | 'right' = 'left',
    at: { x: number; y: number; cell?: number; clicks?: number } = { x: 0, y: 0 },
  ): void {
    if (this.wire.state.panel) {
      this.clickPanel(target, at.cell ?? 0, at.clicks ?? 1)
      return
    }
    // The path under GIT opens its folder; right-clicked, it is copied.
    if (button === 'right' && target.kind === 'action' && target.name === 'open-path') {
      this.deps.run('copy-path')
      return
    }
    // Standing in a project on another machine, what is on that machine's
    // disk is that machine's: a file, a place in a screen and a change are
    // read there and opened here (`remote-there:`), and their menus and the
    // branch's are that machine's (`disk-there`) — nothing here is opened in
    // their place. A folder opens and closes here, as the tree is this window's,
    // and a path this machine's own orchestrator said is on this disk (`here`).
    // One another machine's orchestrator said is on that machine's disk
    // (`there`), wherever you stand: read there while you stand in one of its
    // projects, which is what its disk is read through, and otherwise said —
    // never opened here, nor on a third machine, in its place.
    const place = elsewhereOf(this.wire.state)
    const ours = target.kind === 'place' && target.here === true
    if (target.kind === 'place' && target.there !== undefined && place?.machine !== target.there) {
      notify(
        this.wire,
        `${target.path} is on ${target.there}: stand in one of its projects to open it`,
      )
      this.wire.draw()
      return
    }
    if (place !== null && !ours && THERE_ON_DISK.has(target.kind)) {
      const path = 'path' in target ? target.path : ''
      if (button === 'right' || target.kind === 'branch') {
        const what =
          target.kind === 'place'
            ? 'file'
            : (target.kind as 'file' | 'folder' | 'change' | 'branch')
        this.deps.openMenu({ kind: 'disk-there', machine: place.machine, what, path }, at)
        return
      }
      if (target.kind !== 'folder') {
        const line = 'line' in target && target.line != null ? String(target.line) : ''
        this.deps.run(`remote-there:${target.kind}\0${path}\0${line}`)
        return
      }
    }
    // A right-click is the menu of whatever it is on, as it is everywhere else.
    if (button === 'right') {
      const subject = subjectOf(target)
      if (subject) {
        this.deps.openMenu(subject, at)
        return
      }
    }
    switch (target.kind) {
      case 'task': {
        // A row of another machine's is looked at, as one here is focused: its
        // id says which machine (`there.ts`). Pressed again where it already
        // stands, it is let go of; from anywhere else the whole selection moves.
        if (isThere(target.task)) {
          const ref = refOf(target.task)
          const place = elsewhereOf(this.wire.state)
          if (place?.machine === ref.machine && place.agent === ref.id) {
            this.deps.run(`remote-look:${target.task}`)
          } else this.deps.run(`show-agent:${target.task}`)
          return
        }
        this.deps.run(`show-agent:${target.task}`)
        const pane = this.wire.state.panes.find((p) => p.task === target.task)
        // Queued work is not started by looking at it: clicking it shows what
        // it waits on, what its agent will be told and where it came from.
        // Starting it is a button on that screen, and its menu's Start now.
        if (pane?.queued) break
        // Clicking a task opens it. Resuming a session sends nothing to the
        // model, so this costs nothing until you type — which is what makes it
        // safe for a click, and not for tab, which passes over tasks on the
        // way to another.
        if (pane && !pane.lane && pane.state !== 'parked') this.deps.openAgent()
        break
      }
      case 'lane': {
        // An agent there's tabs are its lanes there: its own, or its shell.
        if (isThere(target.task)) {
          this.deps.run(`remote-lane:${target.task}\0${target.lane}`)
          return
        }
        // The tab of the half beside it gives that half the keyboard; any other shows it in front.
        const selected = selectAgent(this.wire.state, target.task)
        const split = selected.splits[target.task]
        this.wire.put(
          split?.lane === target.lane
            ? { ...selected, keyboard: 'pane', splitFocus: true }
            : { ...viewLane(selected, target.task, target.lane), splitFocus: false },
        )
        break
      }
      case 'pane-tab':
        // An agent there's ACTIONS tab is what that machine's window draws.
        if (isThere(target.task)) {
          this.deps.run(`remote-actions:${target.task}`)
          return
        }
        this.wire.put(viewActions(selectAgent(this.wire.state, target.task), target.task))
        break
      case 'check':
        // Reading a failure is what the page is for: it opens there, and the
        // whole log is a button inside it.
        this.wire.put(toggleCheck(this.wire.state, target.task, target.check))
        break
      case 'task-menu':
        this.deps.openMenu({ kind: 'task', task: target.task }, at)
        return
      case 'note':
        // A note cut short down the side is read whole on its own page, which
        // is also where it is changed and taken back. A click is for reading
        // it; the ≡ beside it is what asks for the menu.
        this.deps.openNote({ at: target.at, text: target.text })
        return
      case 'menu':
        this.deps.openMenu(target.subject, at)
        return
      case 'branch':
        this.deps.openMenu({ kind: 'branch' }, at)
        return
      case 'change':
        this.deps.openChange(target.task, target.path)
        return
      case 'remote-project':
        this.wire.put(
          goElsewhere(this.wire.state, { machine: target.machine, project: target.project }),
        )
        break
      case 'machine':
        // A machine's box down the rail: standing on it, which the servers'
        // subject answers, since it has the machines (`stand:`).
        this.deps.run(`stand:${target.machine ?? ''}`)
        return
      case 'project': {
        this.wire.put(selectProject(this.wire.state, target.project))
        const root = this.wire.opts.config.projects[target.project]?.root
        if (root) noteRecent(this.wire.opts.home, target.project, root, this.wire.now())
        break
      }
      case 'section':
        // What the heading under the pointer said it was, so a section that
        // folds itself away opens and stays open rather than closing again.
        this.wire.put(toggleSection(this.wire.state, target.section, target.quiet === true))
        // Written where it was chosen, as a dragged divider is: a window that
        // was killed rather than closed still opens the way you left it.
        this.deps.remember()
        break
      case 'bottom-tab':
        this.wire.put(
          target.tab === ORCHESTRATOR_TAB
            ? showOrchestrator(this.wire.state)
            : isTalkTab(target.tab)
              ? showTalk(this.wire.state, target.tab)
              : showTerminal(this.wire.state, target.tab),
        )
        break
      case 'terminal':
        // Clicking into a terminal is choosing to type there — in the half
        // clicked. What was half-written at the orchestrator stays on its line.
        this.wire.put({
          ...leaveLine(this.wire.state),
          keyboard: 'terminal',
          splitFocus: target.side === 'split',
        })
        break
      case 'pane':
        this.wire.put({
          ...leaveLine(this.wire.state),
          keyboard: 'pane',
          splitFocus: target.side === 'split',
        })
        break
      case 'folder':
        this.wire.put(toggleFolder(this.wire.state, target.path))
        break
      case 'orchestrator':
        // The keyboard goes to the orchestrator's line, on whatever was left
        // on it; the agent you were watching stays in view behind it, a click
        // away.
        this.wire.put(openLine(this.wire.state))
        break
      case 'box':
        // A channel's or a thread's own box: the cursor in it, on what was left there.
        this.wire.put(openBox(this.wire.state, target.key))
        break
      case 'input': {
        // A click in what you have typed puts the caret there, as it does in
        // any text box; a second press takes the word it is in and a third
        // the whole line, which is what every other text box does too.
        this.deps.clickedOn(target.line, at.cell ?? 0, at.clicks ?? 1)
        break
      }
      case 'file':
      case 'place': {
        const path = this.deps.resolvePath(target.path)
        const line = 'line' in target ? (target.line ?? null) : null
        // A page named in a conversation or on a card is opened; the tree's is its source.
        if (isPage(path) && (target.kind === 'place' || target.page))
          this.deps.openDocument(path, line)
        // Read here first; the viewer has the button for your editor.
        else this.deps.openFile(path, line)
        return
      }
      case 'link':
        this.deps.openLink(target.url)
        return
      case 'action':
        // Where the control starts, which only a press on one can say: the
        // hit it landed in began `cell` columns to the left of the pointer.
        this.deps.run(
          target.name,
          at.cell === undefined ? undefined : { row: at.y, col: at.x - at.cell },
        )
        return
      default:
        break
    }
    this.wire.draw()
  }
  private clickPanel(target: Target, cell = 0, clicks = 1): void {
    const panel = this.wire.state.panel
    if (!panel) return
    if (target.kind === 'caret') {
      // The press already put the caret in the file — which line is the hit's,
      // and which character of it is how far along the hit the click landed,
      // which the panel turns into a column: it knows about tabs and about how
      // far the body has slid to keep the caret on screen. What a click adds
      // is the second and third press, which take the word and the line; a
      // first press read again here would undo a shift+click behind it.
      if (clicks >= 2) this.selectInFile(target.line, cell, clicks >= 3 ? 'line' : 'word')
      return
    }
    if (target.kind === 'dismiss') {
      this.deps.applyPanel(panelDismiss(panel, this.deps.panelInputs()))
      return
    }
    if (target.kind === 'control') {
      this.deps.applyPanel(panelClick(panel, target.id, this.deps.panelInputs()))
      return
    }
    if (target.kind === 'action') {
      // A link inside a panel leads somewhere else: the panel gives way to it.
      this.wire.put({ ...this.wire.state, panel: null })
      this.deps.run(target.name)
      return
    }
    this.wire.draw()
  }
  /** A split's divider dragged to a cell: the first half takes up to there. */
  private dragSplit(which: 'split' | 'terminal-split', at: { x: number; y: number }): AppState {
    const layout = this.laidOut()
    // The pane starts past the rail and its edge.
    const railCols = layout.railWidth > 0 ? layout.railWidth + 1 : 0
    if (which === 'split') {
      const task = this.wire.state.focused
      const split = task ? this.wire.state.splits[task] : undefined
      if (!task || !split) return this.wire.state
      // The pane starts after the sidebar and its divider, below the top bar and the pane's header.
      const ratio =
        split.direction === 'beside'
          ? (at.x - railCols - layout.sidebarWidth - 1) / Math.max(1, layout.mainWidth - 1)
          : (at.y - 3 - 2) / Math.max(1, layout.bodyHeight - 2 - 1)
      return {
        ...this.wire.state,
        splits: { ...this.wire.state.splits, [task]: { ...split, ratio: splitRatio(ratio) } },
      }
    }
    const split = this.wire.state.terminalSplit
    if (!split) return this.wire.state
    // The bottom panel is the whole width: the rail stops above it.
    const width = layout.stripWidth
    const top = 3 + layout.bodyHeight + 2
    const ratio =
      split.direction === 'beside'
        ? at.x / Math.max(1, width - 1)
        : (at.y - top) / Math.max(1, layout.stripHeight - 2 - 1)
    return { ...this.wire.state, terminalSplit: { ...split, ratio: splitRatio(ratio) } }
  }

  /** The window as it is laid out now, for a divider dragged to a cell. */
  private laidOut(): ReturnType<typeof resolveLayout> {
    return resolveLayout(this.wire.layout(), {
      width: this.deps.size().columns,
      height: Math.max(6, this.deps.size().rows),
    })
  }
}

/** Whether the pane is an agent on a server drawn from its history there: no terminal here is it. */
function historyThere(state: AppState): boolean {
  const place = state.focused === null ? elsewhereOf(state) : null
  return place?.agent !== undefined && place.lane === undefined && place.tab === undefined
}
