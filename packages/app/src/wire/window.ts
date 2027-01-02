import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { perCompany } from '@tade/core'
import { isChatLane, type ReloadJob } from '@tade/core/pure'
import { conversationShown, flashing, unreadSince } from '../flash.ts'
import type { Frame } from '../frame.ts'
import {
  asRemembered,
  grownSince,
  type LayoutPrefs,
  type RememberedWindow,
  railShown,
  whereYouWere,
  worthKeeping,
} from '../layout.ts'
import { type Machines, selectAgent, withoutHidden } from '../machines.ts'
import {
  type AgentMark,
  type AppState,
  type BoxDraft,
  conversing,
  FOLDED_AT_START,
  laneWithKeyboard,
  markOf,
  ORCHESTRATOR_TAB,
  shownName,
  toggleDone,
} from '../model.ts'
import { narrowing } from '../queue-view.ts'
import { type TitleFacts, windowTitle } from '../title.ts'
import { type Entry, onATurn } from '../transcript.ts'
import { type Shown, turnedSince, turning, untilMarkMoves, untilTurns } from '../turning.ts'
import { countedThere } from '../view/machine-view.ts'
import {
  type Actions,
  clockOf,
  type Subject,
  type Submits,
  tilde,
  type Wiring,
  whenShort,
} from './context.ts'
import { LaneKeyboard } from './lane-keyboard.ts'

// The window as a window: how big its regions are, what it says in the
// terminal's own title, and where you were last time.
//
// Opening Tade starts nothing new and brings back what was working, and this
// is the small end of that — the pane you were watching, the dividers you
// dragged, the sections you folded. None of it is state Tade owns: it is one
// file beside the journal, and a window that has never been opened reads it
// as "no preferences", which is exactly right.

/** How long the title is left alone before it is written again. */
const RETITLE_MS = 2_000

/** What this subject needs from the rest of the window. */
export interface WindowDeps {
  /** Write the terminal's own title. */
  setTitle(title: string): void
  /** Close it. The answer to having asked, or to there being nothing to ask about. */
  stop(): Promise<void>
  /** A frame for what turned: what the spinner's clock asks for. */
  turned(): void
  /** The background jobs a reload stops, named in its confirmation. */
  background?(): readonly ReloadJob[]
  /**
   * The linked Tade Servers, whose agents the title and the tab's bar count
   * beside this machine's own; none linked where absent.
   */
  machines?(): Machines
  /** What waits on the person here (DECISIONS' count): while any does, the rail is drawn. */
  waiting?(): number
  /** What waits on the linked machines passed here, through that same effective projection. */
  waitingThere?(machines: Machines): number
  /** What is half written in each box (`Keyboard.drafts`), there again in the next window. */
  drafts?(): Record<string, BoxDraft>
}

/**
 * How many terminals ending this Tade — closing it or starting it again —
 * would close: the shells along the bottom and the ones beside an agent, none
 * where the driver's lanes outlive the window. **Never an agent**: an agent
 * lives in its agent host and its lane is only a view onto it, so it keeps
 * working and its lane opens again where it was — a chat's and another
 * machine's agent's tab included. The window's reload and close panels ask on
 * it, and so does a restart from away, with a face or without one
 * (`web-restart.ts`).
 */
export function reloadStopsOf(wire: Pick<Wiring, 'opts' | 'state'>): number {
  if (wire.opts.client.driver.capabilities.detach) return 0
  const beside = wire.state.panes.reduce(
    (n, pane) => n + pane.lanes.filter((lane) => lane.kind !== 'agent').length,
    0,
  )
  const below = wire.state.terminals.filter(
    (tab) => tab.agentThere !== true && !isChatLane(tab.id),
  ).length
  return beside + below
}

export class Window implements Subject {
  private readonly wire: Wiring
  private readonly deps: WindowDeps
  /** Where you were last time, applied once the tasks are known. */
  private kept: RememberedWindow | null = null
  private restored = false
  private titled = ''
  /** When the title was last written, so a stolen one is taken back. */
  private titledAt = 0
  /**
   * The moment the frame on screen was drawn for: which of the spinner's
   * frames it shows. Kept here because the moment is this subject's to hand
   * the frame, and a frame is folded exactly once per drawing.
   */
  private drawnAt = Number.NEGATIVE_INFINITY
  /** When the conversation was last seen going on, while the bottom panel is grown for it (`grownSince`). */
  private grown: number | null = null
  /** Whether the frame on screen was drawn with it grown: a hold running out is a frame owed. */
  private drawnGrown = false
  /** The flash the frame on screen was drawn with: one running out is a frame owed too. */
  private drawnFlash: string | null = null
  /** What the frame on screen showed turning that the state does not hold (`Shown`). */
  private shown: Shown = {}
  /** The spinner's own clock, while anything on screen turns: the moment it next does. */
  private spinning: { at: number; timer: ReturnType<typeof setTimeout> } | null = null
  /** The newest line of the conversation a frame drew where it could be read (`unreadSince`). */
  private seen: Entry | null = null
  /**
   * How a moment is said, made again only when the day changes — the one thing
   * about now that `whenShort` reads. A new one every frame was a field no
   * region drawing a time could be kept over (`view/last-frame.ts`), and one made
   * once would go on calling yesterday today.
   */
  private clock: { from: number; until: number; say: (at: number) => string } | null = null
  /** A moment with its date, which reads no clock at all, so it is made once. */
  private readonly date = (at: number) => this.dateOf(at)
  /**
   * How the linked servers were seen when `window.json` was last written
   * (`AppState.there`): whatever changed it — a row's `×`, `A`, a server's
   * menu — it is written on the next frame, so a window killed rather than
   * closed keeps it. Undefined until the view is put back.
   */
  private thereWritten: AppState['there'] | undefined = undefined
  /** Which lane has the keyboard, told to the lanes when it changes (`lane-keyboard.ts`). */
  private readonly keyboard: LaneKeyboard

  constructor(wire: Wiring, deps: WindowDeps) {
    this.wire = wire
    this.deps = deps
    this.keyboard = new LaneKeyboard(wire.opts.client, (err) => wire.note(err))
  }

  /**
   * The window's own: how it is divided, where Tade's home is, which keys it
   * was given, and how a moment is said. The clock is here because the window
   * owns the one there is — a subject that read its own would answer a
   * different time in the same frame.
   */
  facts(): Partial<Frame> {
    const now = this.wire.now()
    this.drawnAt = now
    const layout = this.layout()
    this.drawnGrown = layout.grow === true
    const state = this.wire.state
    // Only the face somebody sits at says which lane its keyboard is in: a phone's is its own.
    if (this.wire.face.fronts) this.keyboard.now(laneWithKeyboard(state))
    // Only the face somebody sits at writes the window's file (`faces.ts`).
    if (
      this.wire.face.fronts &&
      this.thereWritten !== undefined &&
      state.there !== this.thereWritten
    ) {
      this.thereWritten = state.there
      this.remember()
    }
    const flash = flashing(state, now)
    this.drawnFlash = flash
    const unread = unreadSince(state, this.seen)
    if (conversationShown(state)) this.seen = state.transcript.entries.at(-1) ?? null
    return {
      layout,
      home: tilde(this.wire.opts.home),
      bindings: this.wire.opts.config.surfaces.window.keys,
      now,
      clock: this.clockOn(now),
      date: this.date,
      looking: this.wire.live?.hasLooked !== true,
      reduceMotion: this.wire.opts.config.surfaces.window.reduce_motion,
      flash,
      unread,
    }
  }

  /** How a moment is said on the day `now` is in. */
  private clockOn(now: number): (at: number) => string {
    const kept = this.clock
    if (kept && now >= kept.from && now < kept.until) return kept.say
    const day = new Date(now)
    const from = day.setHours(0, 0, 0, 0)
    const until = day.setHours(24, 0, 0, 0)
    const say = (at: number) => whenShort(at, now)
    this.clock = { from, until, say }
    return say
  }

  actions(): Actions {
    return {
      'toggle-done': () => {
        this.wire.put(toggleDone(this.wire.state))
        // Written here and not only on the way out: the window you press this
        // in is the window you leave open for days, and one that was killed
        // rather than closed would forget it every time.
        this.remember()
        this.wire.draw()
      },
      'bottom-max': () => this.showBottom('max'),
      'bottom-min': () => this.showBottom('min'),
    }
  }

  /**
   * Close, asking first only when closing would end something that does not
   * come back: a terminal. Agents keep working in their host.
   */
  quit(): void {
    if (this.reloadStops() > 0) {
      this.wire.put({ ...this.wire.state, panel: { kind: 'quit', field: 'cancel', busy: false } })
      this.wire.draw()
      return
    }
    void this.deps.stop()
  }

  /** Reload, asking first when it would stop a terminal or a background job. */
  reload(): void {
    const jobs = this.deps.background?.() ?? []
    if (this.reloadStops() > 0 || jobs.length > 0) {
      this.wire.put({
        ...this.wire.state,
        panel: { kind: 'reload', field: 'cancel', busy: false },
      })
      this.wire.draw()
      return
    }
    void this.reloadNow()
  }

  /**
   * The reload, asked nothing more. What went wrong is said, never dropped.
   */
  async reloadNow(): Promise<void> {
    const reload = this.wire.opts.reloadWindow
    await reload?.().catch((err: unknown) => {
      this.wire.note(err)
      this.wire.draw()
    })
  }

  /** The reload panel's own press: what was asked is the same reload as every other. */
  submits(): Submits {
    return { reload: () => this.reloadNow() }
  }

  /** How many terminals a reload or a close would end (`reloadStopsOf`). */
  reloadStops(): number {
    return reloadStopsOf(this.wire)
  }

  /** What the close and reload panels say would close, read live while they are open. */
  panel(): Frame['panel'] {
    const kind = this.wire.state.panel?.kind
    if (kind === 'quit') return { running: this.reloadStops() }
    if (kind === 'reload') {
      return { running: this.reloadStops(), backgroundJobs: this.deps.background?.() ?? [] }
    }
    return {}
  }

  /** The bottom panel at that size, or back to the size it was. */
  private showBottom(mode: 'max' | 'min'): void {
    this.wire.put({
      ...this.wire.state,
      bottomMode: this.wire.state.bottomMode === mode ? 'open' : mode,
    })
    this.wire.draw()
  }

  /** Where the window writes down what it wants back next time. */
  private get memoryFile(): string {
    return join(this.wire.opts.home, 'window.json')
  }

  /**
   * What was written down last time, read once as the window opens — and a
   * window that has never been opened reads as "no preferences", which is
   * exactly right and is what every caller wants rather than a null.
   */
  recall(): RememberedWindow {
    this.kept = this.read() ?? { focused: null }
    return this.kept
  }

  /**
   * The view the last window left, put back before the first frame: its sizes,
   * the order of agents and projects, where you were in each, what was folded.
   */
  restoreView(): void {
    const { sidebarWidth, stripHeight, railWidth, nextWidth, order, projectOrder, spots, ...view } =
      this.recall()
    const state = this.wire.state
    this.wire.put({
      ...state,
      ...this.draftsBack(view.drafts ?? {}),
      sizes: {
        ...(sidebarWidth ? { sidebarWidth } : {}),
        ...(stripHeight ? { stripHeight } : {}),
        ...(railWidth ? { railWidth } : {}),
        ...(nextWidth ? { nextWidth } : {}),
      },
      order: order ?? {},
      projectOrder: projectOrder ?? [],
      // Where you were in each project, so coming back to one tomorrow is the
      // same as coming back to it a second after leaving. Whatever it names
      // may have gone since; `standingIn` is what checks that, at the tab.
      spots: spots ?? {},
      // Here rather than on the first tasks: the view you left is what the
      // first frame draws, never a flash of what you had put away.
      hidingDone: view.hidingDone ?? state.hidingDone,
      folded: view.folded ?? state.folded,
      opened: view.opened ?? state.opened,
      queueViews: view.queueViews ?? state.queueViews,
      there: view.there ?? state.there,
    })
    this.thereWritten = this.wire.state.there
  }

  /** What was half written, in its boxes again; an attachment gone since is not. */
  private draftsBack(
    drafts: NonNullable<RememberedWindow['drafts']>,
  ): Pick<AppState, 'boxes' | 'orchestratorDraft' | 'attached'> {
    const there = Object.entries(drafts).map(
      ([box, { text, attached }]) =>
        [box, { text, attached: attached.filter(existsSync) }] as const,
    )
    const { '': own, ...boxes } = Object.fromEntries(there)
    return { boxes, orchestratorDraft: own?.text ?? '', attached: own?.attached ?? [] }
  }

  private read(): RememberedWindow | null {
    try {
      return asRemembered(JSON.parse(readFileSync(this.memoryFile, 'utf8')))
    } catch {
      // Never opened before, or a file we cannot read. Neither is a problem.
      return null
    }
  }

  remember(): void {
    try {
      // Closing Tade in a project is leaving it too, so the one you are
      // standing in is folded in here as it is at its own tab: `focused` says
      // which agent you come back to, and this says where you were in each of
      // the others. `worthKeeping` is what drops the half of a spot that
      // cannot survive the close.
      const spots = worthKeeping(whereYouWere(this.wire.state))
      // Only a queue you narrowed: a project showing the whole of its queue is
      // a project you never said anything about, and writing today's default
      // down would freeze it the way writing `FOLDED_AT_START` down would.
      const queueViews = Object.fromEntries(
        Object.entries(this.wire.state.queueViews).filter(([, view]) => narrowing(view)),
      )
      const drafts = this.deps.drafts?.() ?? {}
      const kept: RememberedWindow = {
        ...(Object.keys(drafts).length > 0 ? { drafts } : {}),
        focused: this.wire.state.focused,
        ...this.wire.state.sizes,
        // Only what is not what a window starts at, exactly as a dragged size
        // is: a file that wrote down today's defaults would freeze them, and
        // the day `FOLDED_AT_START` changes nobody who had ever moved a
        // divider would see it. So `[]` is written down — you opened the one
        // section that starts folded, and that is a choice — while `['notes']`
        // is not, because it is not one.
        ...(this.wire.state.hidingDone ? { hidingDone: true } : {}),
        ...(sameSections(this.wire.state.folded, FOLDED_AT_START)
          ? {}
          : { folded: this.wire.state.folded }),
        ...(this.wire.state.opened.length > 0 ? { opened: this.wire.state.opened } : {}),
        // Each linked server as it is seen here, where somebody chose: a
        // machine nobody touched has no row, as a project nobody narrowed does not.
        ...(Object.keys(this.wire.state.there).length > 0
          ? { there: { ...this.wire.state.there } }
          : {}),
        ...(Object.keys(this.wire.state.order).length > 0 ? { order: this.wire.state.order } : {}),
        // Empty is a row nobody has arranged, which is the config's order and
        // not a choice — written down it would freeze today's list the way
        // writing `FOLDED_AT_START` down would.
        ...(this.wire.state.projectOrder.length > 0
          ? { projectOrder: this.wire.state.projectOrder }
          : {}),
        ...(Object.keys(spots).length > 0 ? { spots } : {}),
        ...(Object.keys(queueViews).length > 0 ? { queueViews } : {}),
      }
      // Somebody's own words may be in it.
      writeFileSync(this.memoryFile, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
      chmodSync(this.memoryFile, 0o600)
    } catch {
      // Coming back to the same pane is a convenience, not a reason to fail
      // on the way out.
    }
  }

  /**
   * Stand where you were standing, once there are panes to stand in.
   *
   * The agent and nothing else, because a spot is the only other thing written
   * down and the tab in it is not (`worthKeeping`). Going through
   * `selectProject` would be the other way to arrive, and is wrong here: it
   * writes down where you were on the way out of a project, and on the way
   * into the one being opened it would write the first agent the window
   * guessed at over the very spot being read back.
   *
   * Tried at every look until it takes, because the tasks arrive after the
   * first frame: a window that gave up on the first empty list would open on
   * whatever happened to be first.
   */
  restoreFocus(): void {
    if (this.restored || !this.kept?.focused) return
    this.wire.put(selectAgent(this.wire.state, this.kept.focused))
    this.restored = this.wire.state.panes.length > 0
  }

  /** The config's sizes, then the ones you dragged the dividers to, then how the bottom is shown. */
  layout(): LayoutPrefs {
    const window = this.wire.opts.config.surfaces.window
    const sizes = this.wire.state.sizes
    const sidebarWidth = sizes.sidebarWidth ?? window.sidebar_width
    const stripHeight = sizes.stripHeight ?? window.strip_height
    // The rail while a server is linked or anything waits on you, as the
    // drawing has it (`view.ts`, `railShown`): a lane sized without its
    // columns would draw under it.
    const rail = railShown(
      this.wire.opts.linkedServers?.held().length ?? 0,
      this.deps.waiting?.() ?? 0,
      this.wire.state.side === 'decisions' || this.wire.state.side === 'threads',
      perCompany(this.wire.opts.config),
    )
    return {
      ...(sidebarWidth ? { sidebarWidth } : {}),
      ...(stripHeight ? { stripHeight } : {}),
      ...(sizes.railWidth ? { railWidth: sizes.railWidth } : {}),
      ...(sizes.nextWidth ? { nextWidth: sizes.nextWidth } : {}),
      bottom: this.wire.state.bottomMode,
      grow: this.growing(),
      rail,
    }
  }

  /**
   * Whether the bottom panel is grown for the conversation: while it goes on,
   * and held a while after, so the answer does not shrink out from under
   * somebody reading it. Only ever the drawing's — a lane is never made a
   * different size for it (`Fitting`).
   */
  private growing(): boolean {
    const state = this.wire.state
    this.grown = grownSince(this.grown, this.wire.now(), {
      going: conversing(state),
      there: state.bottom === ORCHESTRATOR_TAB,
      open: state.dictation !== null && state.typingIn === null,
    })
    return this.grown !== null
  }

  /**
   * Say what is happening in the window's own title.
   *
   * Tade owns the title outright: everything it starts on a timer or in the
   * background runs detached, so no child of ours can name the terminal after
   * itself. Written when it changes — which, while anything works, is every
   * look, because the indicator turns — and otherwise re-asserted on the same
   * slow beat as the repaint, so a title something else took is taken back.
   */
  title(where: string | null): void {
    const now = this.wire.now()
    const count = (mark: AgentMark) =>
      this.wire.state.panes.filter((pane) => markOf(pane) === mark).length
    // Every machine's agents, not only this one's: one asking for you on vps
    // is as much somebody waiting as one here, and the bar is what is seen
    // from another tab. This machine's waiting figure is DECISIONS' effective
    // count, so an answer held on its card leaves the title with the list.
    const machines = this.deps.machines?.()
    const visible =
      machines === undefined ? undefined : withoutHidden(machines, this.wire.state.there)
    const there = countedThere(visible?.remotes ?? [])
    const facts: TitleFacts = {
      working: count('working') + there.working,
      waiting:
        (this.deps.waiting?.() ?? count('needs-you')) +
        (visible !== undefined && this.deps.waitingThere !== undefined
          ? this.deps.waitingThere(visible)
          : there.waiting),
      failed: count('failed') + there.failed,
      agents: this.wire.state.panes.length + there.agents,
      // The same rule the tab at the foot draws its mark from (`onATurn`), so
      // the title and the window can never say two things about one turn.
      orchestrator: onATurn(this.wire.state.transcript) ? 'thinking' : 'quiet',
      where,
      now,
      looking: this.wire.live?.hasLooked !== true,
    }
    const title = windowTitle(facts)
    // No bar on the terminal's tab (`OSC 9;4`): Ghostty draws one as a line
    // across the top of the whole window, over Tade's own top row, and the
    // title and the top row already say what it said.
    const due = now - this.titledAt >= RETITLE_MS
    if (title === this.titled && !due) return
    this.titled = title
    // The beat runs from the first title and not from each change, so it stays
    // the repaint's: a change at the first look used to move it half a beat
    // off, and two writes a beat apart is a window that never goes quiet.
    if (due) this.titledAt = now
    this.deps.setTitle(title)
  }

  /**
   * Whether a look that read nothing new is still worth a frame: something on
   * screen turns, and has turned since the frame on screen was drawn
   * (`turnedSince`) — ten frames a second at most, which is what a spinner
   * moves — or the bottom panel's hold on its room, or a flash, ran out since.
   */
  turned(): boolean {
    return (
      turnedSince(this.wire.state, this.drawnAt, this.wire.now(), this.shown) ||
      this.growing() !== this.drawnGrown ||
      flashing(this.wire.state, this.wire.now()) !== this.drawnFlash
    )
  }

  /**
   * A frame was drawn: while anything in it turns, a frame is owed on the
   * spinner's next boundary, and this is the clock that asks for it.
   *
   * The spinner had no clock of its own. It moved when a look found it had
   * (`turned`), and looks come every quarter second unless the lane in front
   * prints — so with nothing printing in front of you it drew at about five
   * frames a second, two or three glyphs at a jump. One timer, wound by every
   * frame to the boundary after the moment that frame was drawn for: a frame
   * drawn for anything else in between winds it again rather than adding one.
   *
   * Asked for as any frame is, and not as news: the boundaries are ten a
   * second already, and a wait of `NEWS_MS` after the last frame put each turn
   * up to a tenth of a second late behind every key typed while it turned. A
   * terminal slow to take them still paces them.
   */
  drew(frame: Shown & Pick<Frame, 'now'>): void {
    this.shown = frame
    const from = frame.now ?? this.wire.now()
    if (turning(this.wire.state, frame)) {
      this.wind(from)
      return
    }
    // The empty pane's mark: a frame on the spinner's boundaries while it
    // turns, and none at all while it rests until its next turn.
    const mark = untilMarkMoves(this.wire.state, from, frame)
    if (mark !== null) this.wind(from, mark)
    else this.stopTurning()
  }

  /** Stop the spinner's clock: nothing turns, or the window is closing. */
  stopTurning(): void {
    if (this.spinning) clearTimeout(this.spinning.timer)
    this.spinning = null
  }

  /** Set the clock for the spinner's next boundary after `from` (or `after` it), unless it already is. */
  private wind(from: number, after = untilTurns(from)): void {
    const at = from + after
    if (this.spinning?.at === at) return
    this.stopTurning()
    const timer = setTimeout(() => this.turn(from, at), at - from)
    timer.unref?.()
    this.spinning = { at, timer }
  }

  /**
   * The boundary came: a frame, if anything still turns. A timer can land a
   * moment before the wall clock says it is due — the event loop keeps a clock
   * of its own — and then it is set again for the rest; a clock that has not
   * moved at all since it was set is a test's, which nothing will turn.
   */
  private turn(from: number, at: number): void {
    this.spinning = null
    const now = this.wire.now()
    if (now < at) {
      if (now > from) this.wind(now)
      return
    }
    if (turnedSince(this.wire.state, this.drawnAt, now, this.shown)) this.deps.turned()
  }

  /** Where you are, as the title says it: the project and the agent in front. */
  titleHere(): void {
    const pane = this.wire.state.panes.find((one) => one.task === this.wire.state.focused)
    this.title(pane ? `${pane.project} › ${shownName(pane)}` : this.wire.state.project)
  }

  /** A time as a person reads one: the day, the date and the clock. */
  dateOf(at: number): string {
    const time = new Date(at)
    const month = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ]
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][time.getDay()] ?? ''
    return `${day} ${time.getDate()} ${month[time.getMonth()] ?? ''} ${clockOf(at)}`
  }
}

/**
 * The same set of sections, whatever order they were folded in: what is
 * written down is a set, and folding two and unfolding one of them is not a
 * different answer from having folded the other first.
 */
function sameSections(folded: readonly string[], others: readonly string[]): boolean {
  return folded.length === others.length && folded.every((name) => others.includes(name))
}
