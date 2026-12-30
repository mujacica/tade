import { waitingCounts } from '@tade/core/pure'
import type { Frame } from './frame.ts'
import { type Hit, rowHit, sameTarget, shift, type Target } from './hits.ts'
import { RAIL_FOOT, railHoldsButtons, railShown, resolveLayout } from './layout.ts'
import { type AppState, conversing } from './model.ts'
import { drawPanel } from './panels/context.ts'
import type { MenuPanel } from './panels/menu/state.ts'
import type { Regions } from './selection.ts'
import { carriedTo, seenThere } from './side.ts'
import { PLAIN } from './skin.ts'
import { type Drawn, overlay, type Pointer, shiftRegions } from './ui.ts'
import { renderFoot } from './view/foot.ts'
import { drawnFor, fittedRows, type LastFrame, type RegionName } from './view/last-frame.ts'
import { renderMain } from './view/main.ts'
import { railTip, renderRail } from './view/rail.ts'
import { renderSidebar } from './view/sidebar.ts'
import { renderStrip } from './view/strip.ts'
import { clockOf } from './view/text.ts'
import { renderTop, toastFor } from './view/top.ts'
import { widthOf } from './width.ts'

// Drawing, as one pure function of state.
//
// The window is shaped like the thing it is showing. Projects are tabs along
// the top, because you are in one at a time. The agents in that project are
// down the side, with where they work and what they have changed, the middle is the agent you
// are watching, and the orchestrator runs along the bottom, always there and
// not closeable — it is how you know what Tade heard. Money is bottom right,
// what needs you and the key to talk with are top right, and a panel, when one
// is open, floats over all of it.
//
// Composition is done here rather than with a layout engine because the panes
// have to tail: an agent's newest output is the point, and a stack that clips
// from the bottom would show you the top of the screen instead.

export type { Drawn } from './ui.ts'
export { BUTTONS } from './view/foot.ts'

/** The whole window, one string per row, each exactly as wide as the window. */
export function renderApp(state: AppState, frame: Frame): string[] {
  return draw(state, frame).rows
}

/**
 * The window as `state` and `frame` say it is.
 *
 * `last` is what a window that draws again and again holds between frames: a
 * region whose inputs did not move is handed back as it was drawn, and what
 * it costs to put it in place is paid once (`view/last-frame.ts`). Without one,
 * everything is drawn, which is what a golden is.
 */
export function draw(state: AppState, given: Frame, last: LastFrame | null = null): Drawn {
  // The moment, to the spinner's resolution, for every region alike: see `drawnFor`.
  const frame = given.now === undefined ? given : { ...given, now: drawnFor(given.now) }
  const skin = frame.skin ?? PLAIN
  const pointer: Pointer = { hover: state.hover, pressed: state.pressed, busy: state.busy }
  // The config's sizes, then the ones dragged to, then the bottom folded or
  // filling — and grown for the conversation as the window holds it, which
  // outlasts the turn (`grownSince`); a frame that does not say goes by the turn.
  const grow = frame.layout?.grow ?? conversing(state)
  // The rail is drawn while a server is linked or anything waits on you: the
  // same answer the window sizes its lanes by (`Window.layout`, `railShown`).
  const rail = railShown(
    frame.machines?.remotes.length ?? 0,
    waitingCounts(frame.waiting ?? []).total,
    state.side === 'decisions' || state.side === 'threads',
  )
  const { railWidth, stripWidth, sidebarWidth, stripHeight, mainWidth, nextWidth, bodyHeight } =
    resolveLayout({ ...frame.layout, ...state.sizes, bottom: state.bottomMode, grow, rail }, frame)
  // The sidebar and the pane start past the rail and its edge.
  const railCols = railWidth > 0 ? railWidth + 1 : 0
  // Settings, Extensions and the awake hold at the rail's foot wherever there
  // is a rail, and along the bottom row where there is not.
  const holds = railHoldsButtons(railWidth, bodyHeight)
  // The clamped width, not the asked-for one: a terminal too narrow to hold a
  // readable sidebar and a pane still gets whole rows, just wider than itself.
  // The bottom panel and the buttons are the whole of it: the rail stops above
  // them, so the line you type on is as wide as the editor wrapped it
  // (`Layout.stripWidth`).
  const width = stripWidth
  // Each region with what it is drawn with besides the state and the frame,
  // which is what it is kept against as well as what it reads of those two.
  // Not the pointer: that is the state's, and kept against by where the region
  // looked for it, so moving the mouse over one region leaves the other four alone.
  const region = (
    name: RegionName,
    args: readonly unknown[],
    paint: (state: AppState, frame: Frame) => Drawn,
    seen: { state: AppState; frame: Frame } = { state, frame },
  ): Drawn =>
    last
      ? last.region(name, [...args, skin], seen.state, seen.frame, paint)
      : paint(seen.state, seen.frame)
  // A project on another machine is drawn by the same side and pane as one
  // here, out of a state and frame in which it is the one here (`side.ts`);
  // what is pressed in them is carried to that machine on the way out.
  const elsewhere = seenThere(state, frame)
  const seen = elsewhere ?? { state, frame }
  const seenPointer: Pointer = elsewhere
    ? { hover: seen.state.hover, pressed: seen.state.pressed, busy: state.busy }
    : pointer
  const carry = (drawn: Drawn): Drawn => (elsewhere ? carriedTo(drawn, elsewhere.machine) : drawn)

  const rows: string[] = []
  const hits: Hit[] = []
  // Where each scrolling region ended up, moved with its rows exactly as its
  // hits are: a selection anchored in one is projected back through this.
  let regions: Regions = {}
  const add = (drawn: Drawn, col = 0) => {
    const placed = last
      ? last.placed(drawn, rows.length, col)
      : {
          regions: shiftRegions(drawn.regions, rows.length),
          hits: shift(drawn.hits, rows.length, col),
        }
    regions = { ...regions, ...placed.regions }
    hits.push(...placed.hits)
    rows.push(...drawn.rows)
  }

  add(region('top', [width], (s, f) => renderTop(s, f, width, skin, pointer)))
  const below = rows.length

  const right = carry(
    region(
      'main',
      [mainWidth, bodyHeight, nextWidth],
      (s, f) => renderMain(s, f, mainWidth, bodyHeight, skin, seenPointer, nextWidth),
      seen,
    ),
  )
  composeBody(right)
  composeRail()

  add(
    region('strip', [width, stripHeight], (s, f) =>
      renderStrip(s, f, width, stripHeight, skin, pointer),
    ),
  )
  add(region('foot', [width, holds], (s, f) => renderFoot(s, f, width, skin, pointer, !holds)))

  /**
   * The rail down the left of the sidebar and the pane, and its edge: a
   * handle like the sidebar's, with a grip halfway down to say so. Asked for
   * in every frame, drawn into none where `railShown` says no. It stops where
   * the bottom panel starts, which is the whole window's width.
   */
  function composeRail(): void {
    const height = bodyHeight
    const drawn = region('rail', [railWidth, height, holds], (s, f) =>
      renderRail(s, f, railWidth, height, skin, pointer, holds),
    )
    if (railWidth <= 0) return
    const edge: Target = { kind: 'divider', edge: 'rail' }
    const lit = state.resizing === 'rail' || sameTarget(state.hover, edge)
    const line = lit ? skin.signal('┃') : skin.chrome('│')
    const grip = lit ? line : skin.edge('┃')
    const middle = Math.floor(height / 2)
    const lefts = last?.fitted(drawn, railWidth, height) ?? fittedRows(drawn, railWidth, height)
    for (let i = 0; i < height; i++) {
      const cell = i === middle ? grip : line
      rows[below + i] = `${lefts[i]}${cell}${rows[below + i]}`
    }
    hits.push(...(last?.placed(drawn, below).hits ?? shift(drawn.hits, below)))
    for (let i = 0; i < height; i++)
      hits.push({ row: below + i, from: railWidth, to: railWidth, target: edge })
  }

  /** The sidebar, the divider and the agent's side, laid side by side in the same rows. */
  function composeBody(right: Drawn): void {
    const left = carry(
      region(
        'sidebar',
        [sidebarWidth, bodyHeight],
        (s, f) => renderSidebar(s, f, sidebarWidth, bodyHeight, skin, seenPointer),
        seen,
      ),
    )
    // The line between them is a handle: it lights up under the pointer, and
    // dragging it moves it.
    const sidebarEdge: Target = { kind: 'divider', edge: 'sidebar' }
    const edgeLit = state.resizing === 'sidebar' || sameTarget(state.hover, sidebarEdge)
    const between = edgeLit ? skin.signal('┃') : skin.chrome('│')
    const compose = (): Drawn => {
      // Each side fitted to its columns once per drawing, so a side kept is not
      // measured again: two widths a row, a row at a time, was most of composing.
      const lefts =
        last?.fitted(left, sidebarWidth, bodyHeight) ?? fittedRows(left, sidebarWidth, bodyHeight)
      const rights =
        last?.fitted(right, mainWidth, bodyHeight) ?? fittedRows(right, mainWidth, bodyHeight)
      return {
        rows: lefts.map((text, i) => `${text}${between}${rights[i]}`),
        // The two are laid side by side in the same rows, so neither moves down.
        regions: { ...left.regions, ...right.regions },
        hits: [
          ...left.hits,
          ...(last?.placed(right, 0, sidebarWidth + 1).hits ??
            shift(right.hits, 0, sidebarWidth + 1)),
          ...Array.from({ length: bodyHeight }, (_, i) => ({
            row: i,
            from: sidebarWidth,
            to: sidebarWidth,
            target: sidebarEdge,
          })),
        ],
      }
    }
    add(last ? last.composed(left, right, between, compose) : compose(), railCols)
  }

  let window: Drawn = { rows, hits, regions }
  const toast = toastFor(state, frame, width, skin, pointer)
  const toastWidth = Math.max(0, ...(toast?.rows ?? []).map((row) => widthOf(row)))
  const toastAt = { row: 2, col: Math.max(0, width - toastWidth - 1) }
  // Never over a command that is being read: the agent in front is answered
  // first, and the other goes on waiting where the top row counts it.
  const covers = window.hits.some(
    ({ row, to, reads }) =>
      reads &&
      to >= toastAt.col &&
      row >= toastAt.row &&
      row < toastAt.row + (toast?.rows.length ?? 0),
  )
  if (toast && !covers) {
    window = overlay(window, toast, toastAt, width, skin, false)
  }
  // What a button at the rail's foot does, beside it while the pointer is on
  // it. It takes no clicks: what is under it is still what a click lands on,
  // and it goes the moment the pointer leaves the button.
  const tip = holds && !state.panel ? railTip(state.hover, frame, skin) : null
  if (tip) {
    const tall = tip.drawn.rows.length
    const at = below + bodyHeight - RAIL_FOOT + 1 + tip.index
    const row = Math.max(below, Math.min(at - 1, below + bodyHeight - tall))
    const laid = overlay(
      window,
      { rows: tip.drawn.rows, hits: [] },
      { row, col: railCols },
      width,
      skin,
      false,
    )
    window = { ...laid, hits: window.hits }
  }
  if (!state.panel) return window
  const extra = frame.panel ?? {}
  const drawing = drawPanel(state.panel, {
    width,
    height: rows.length,
    skin,
    pointer,
    scrolling: state.scrolling?.area ?? null,
    home: frame.home ?? '~/.tade',
    date: frame.date ?? clockOf(frame),
    route: frame.route ?? null,
    spend: frame.spendView ?? null,
    ...(frame.machines ? { machines: frame.machines } : {}),
    ...(frame.spend ? { today: frame.spend } : {}),
    panes: state.panes,
    project: state.project,
    items: extra.items ?? [],
    now: frame.now ?? 0,
    changes: extra.changes ?? frame.changes ?? [],
    ahead: extra.ahead ?? null,
    branch: extra.branch ?? null,
    base: extra.base ?? frame.base ?? null,
    diff: extra.diff ?? null,
    comments: extra.comments ?? null,
    commentTo: extra.commentTo ?? [],
    choices: extra.choices ?? [],
    modelTroubles: extra.modelTroubles ?? [],
    settings: extra.settings ?? [],
    accounts: extra.accounts ?? [],
    updates: extra.updates ?? null,
    updatesBusy: extra.updatesBusy ?? false,
    lanesSurvive: extra.lanesSurvive ?? false,
    configPath: extra.configPath ?? '~/.tade/config.yaml',
    budgetWarnings: extra.budgetWarnings ?? 0,
    openRows: extra.openRows ?? [],
    browsing: extra.browsing ?? null,
    homeDir: extra.homeDir ?? process.env.HOME ?? '',
    entries: extra.entries ?? [],
    bindings: frame.bindings ?? {},
    running: extra.running ?? 0,
    backgroundJobs: extra.backgroundJobs ?? [],
    backgroundShown: extra.backgroundShown ?? [],
    searching: extra.searching ?? false,
    viewing: extra.viewing ?? null,
    found: extra.found ?? 0,
    terminalName: extra.terminalName ?? 'terminal',
    extensions: extra.extensions ?? [],
    harnessExtensions: extra.harnessExtensions ?? [],
    servers: extra.servers ?? [],
    extensionsRoot: extra.extensionsRoot ?? '~/.tade/extensions',
    models: extra.models ?? [],
    modelsFrom: extra.modelsFrom ?? null,
    modelTarget: extra.modelTarget ?? 'the orchestrator',
    currentModel: extra.currentModel ?? null,
    ...(extra.payers ? { payers: extra.payers } : {}),
    waits: extra.waits ?? null,
    todos: extra.todos ?? null,
    saidView: extra.saidView ?? null,
    shares: extra.shares ?? null,
    written: extra.written ?? [],
    setup: extra.setup ?? null,
    extensionView: extra.extensionView ?? null,
    summary: extra.summary ?? null,
    away: extra.away ?? null,
    domain: extra.domain ?? null,
    connect: extra.connect ?? null,
    bumpHistory: extra.bumpHistory ?? null,
    settingHistory: extra.settingHistory ?? null,
    folderReports: extra.folderReports ?? null,
    projectLinks: extra.projectLinks ?? null,
    groupShown: extra.groupShown ?? null,
  })
  const panelWidth = Math.max(0, ...drawing.panel.rows.map((row) => widthOf(row)))
  // The wheel scrolls whatever panel it is over, anywhere on it: under every
  // control, so a click still presses what it is on.
  const panel: Drawn = {
    rows: drawing.panel.rows,
    hits: [
      ...drawing.panel.rows.map((_, i) => ({
        row: i,
        from: 0,
        to: Math.max(0, panelWidth - 1),
        target: { kind: 'scroll', area: 'panel' } as Target,
      })),
      ...drawing.panel.hits,
    ],
  }
  // Find sits on the bottom panel's top edge, over the terminal it searches.
  const anchor: MenuPanel['anchor'] =
    state.panel.kind === 'menu'
      ? state.panel.anchor
      : state.panel.kind === 'find'
        ? { row: 2 + bodyHeight - panel.rows.length + 1, col: width - panelWidth - 1 }
        : null
  // A menu opens where it was asked for, over a window that stays bright; a
  // panel that asks something takes the middle and fades the rest. One opened
  // from a control hangs off it — below, or above where the window has no room
  // under it, as at the strip — and starts at its column, so it is the
  // control's and not the edge's.
  const tall = panel.rows.length
  const top = !anchor?.control
    ? (anchor?.row ?? 0)
    : anchor.row + 1 + tall <= rows.length
      ? anchor.row + 1
      : anchor.row - tall
  const at = anchor
    ? {
        row: Math.max(0, Math.min(top, rows.length - tall)),
        col: Math.max(0, Math.min(anchor.col, width - panelWidth)),
      }
    : {
        row: Math.max(1, Math.floor((rows.length - panel.rows.length) / 3)),
        col: Math.max(0, Math.floor((width - panelWidth) / 2)),
      }
  let drawn = overlay(window, panel, at, width, skin, !anchor)
  if (anchor) {
    // Not faded, but still a menu: a click anywhere else closes it. The menu's
    // own hits are put back where it was put, rather than counted off the
    // front of the window's — a window whose parts a menu happens to cover
    // whole would take that many of the menu's rows away with them.
    drawn = {
      rows: drawn.rows,
      regions: drawn.regions,
      hits: [
        ...drawn.rows.map((_, i) => rowHit(i, width, { kind: 'dismiss' })),
        ...shift(panel.hits, at.row, at.col),
      ],
    }
  }
  for (const popup of drawing.popups) {
    const row = at.row + popup.row
    const col = Math.min(
      at.col + popup.col,
      Math.max(0, width - Math.max(0, ...popup.drawn.rows.map((r) => widthOf(r)))),
    )
    const room = Math.max(0, drawn.rows.length - row)
    const clipped = {
      rows: popup.drawn.rows.slice(0, room),
      hits: popup.drawn.hits.filter((hit) => hit.row < room),
    }
    drawn = overlay(drawn, clipped, { row, col }, width, skin, false)
  }
  return drawn
}
