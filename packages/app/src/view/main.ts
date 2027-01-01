import { duration, printable } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type Hit, pointingIn, rowHit, type ScrollArea, sameTarget, type Target } from '../hits.ts'
import { DEFAULTS } from '../layout.ts'
import { linkedRow } from '../links.ts'
import {
  type AgentPane,
  type AppState,
  laneShown,
  markOf,
  offsetOf,
  showingActions,
  shownName,
  shownProject,
} from '../model.ts'
import { BAR } from '../scrollbar.ts'
import type { Regions } from '../selection.ts'
import type { Skin } from '../skin.ts'
import { splitShown } from '../split.ts'
import { blank, box, type Drawn, overlay, type Pointer, Row, stack } from '../ui.ts'
import { widthOf } from '../width.ts'
import { actionRows } from './actions.ts'
import { AT_MACHINE, cardOf, cardWidth, mostOver, type Offer, scrollKey } from './approval.ts'
import { renderAutomations } from './automations.ts'
import { renderDecision, renderTicked } from './decisions.ts'
import { renderEmpty } from './empty.ts'
import {
  carded,
  cursorDrawn,
  laneLines,
  paneRegion,
  pointedIn,
  rowsRead,
  screenRows,
  scrolledBar,
  typingIn,
} from './lane.ts'
import { renderPlans } from './plans.ts'
import { renderPlan, renderQueued } from './queue.ts'
import { barBeside, gutterBeside, paged } from './rows.ts'
import { renderSchedule } from './schedule.ts'
import { belowFirst, besideFirst, splitView } from './split.ts'
import { shortened, shortModel } from './text.ts'
import { overBox } from './thread-box.ts'
import { automationsTitle, renderNoThread, renderThread, renderThreadsPane } from './threads.ts'
import { renderUnread } from './unread-threads.ts'

// The middle: the agent you are watching.
//
// Its screen, tailing — the newest output is the point, so the rows are read
// from the bottom — with the tabs for its lanes, a shell beside it where one
// is open, and the approval it is waiting on drawn inside its own half. Where
// there is no agent, what to do about that.

export function renderMain(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  /** The columns the Inbox's UP NEXT wants beside the card (`Layout.nextWidth`). */
  nextWidth: number = DEFAULTS.sidebarWidth,
): Drawn {
  // DECISIONS down the side: the main pane is the chosen item's, or what is ticked.
  if (state.side === 'decisions') {
    if (state.ticked.length > 1) return renderTicked(state, frame, width, height, skin, pointer)
    const chosen = frame.waiting?.find((one) => one.key === state.decision)
    if (chosen) {
      const edge = { kind: 'divider', edge: 'next' } as const
      const lit = state.resizing === 'next' || sameTarget(state.hover, edge)
      return renderDecision(frame, chosen, width, height, skin, pointer, nextWidth, lit, state)
    }
    // Nothing chosen, or nothing waits: the Inbox's pane is the mark alone —
    // never the agent that happened to be open before, and nothing to press.
    return renderEmpty(state, frame, width, height, skin, pointer, true)
  }
  // The Threads place: the open thread, or what to do with none open — never the agent behind it.
  if (state.side === 'threads') {
    // The open channel's threads down the middle; on the right its Autos (`a`), or the open
    // thread's conversation.
    return renderThreadsPane(
      state,
      frame,
      width,
      height,
      skin,
      pointer,
      (w, h) =>
        state.threads.automations === true
          ? (renderAutomations(state, frame, w, h, skin, pointer, automationsTitle(state, frame)) ??
            renderNoThread(w, h, skin, pointer))
          : (renderThread(state, frame, w, h, skin, pointer) ??
            renderNoThread(w, h, skin, pointer)),
      (w, h) => renderUnread(state, frame, w, h, skin, pointer),
      (key, w, h, above) => overBox(key, state, frame, w, h, skin, pointer, above),
    )
  }
  const pane = state.panes.find((p) => p.task === state.focused)
  if (!pane && state.showingPlan) return renderPlan(state, frame, width, height, skin, pointer)
  if (!pane && state.plans !== null) return renderPlans(state, frame, width, height, skin, pointer)
  const schedule = frame.schedules?.find((one) => one.id === state.schedule)
  if (!pane && schedule) {
    return renderSchedule(state, frame, schedule, width, height, skin, pointer)
  }
  if (!pane) return renderEmpty(state, frame, width, height, skin, pointer)
  if (pane.queued) {
    return renderQueued(
      state,
      frame,
      { ...pane, queued: pane.queued },
      width,
      height,
      skin,
      pointer,
    )
  }

  const work = showingActions(state, pane.task)
  const shown = work ? null : laneShown(state, pane)
  // A tab per lane — the agent, and any shell beside it — then what it has
  // done, and + for another shell.
  const tabs = (r: Row) => {
    if (pane.lanes.length === 0) r.tab('agent', { kind: 'task', task: pane.task }, !work)
    for (const { id, label } of laneLabels(pane.lanes)) {
      const target: Target = { kind: 'lane', task: pane.task, lane: id }
      const kind = pane.lanes.find((lane) => lane.id === id)?.kind
      // The agent's own tab has no buttons: it is not a lane you close.
      if (kind === 'agent') {
        r.tab(label, target, id === shown)
        continue
      }
      // A shell's close and menu, as a terminal tab has them: drawn while the
      // pointer is anywhere in the tab, and the tab lit while it is on them.
      //
      // Their room is *not* kept here, where the bottom panel's tabs keep
      // theirs. This row is already full — what is to the right of the tabs is
      // the harness, the model, how hard it thinks and how much context is
      // left, and six columns held for buttons nobody is pointing at took the
      // thinking control and the context meter off it. A strip that grows by
      // six while you point at it costs less than a control you can no longer
      // read, and it is less than the ten these tabs moved by before, which
      // they moved by whenever the shell was simply the one in front.
      const menu: Target = {
        kind: 'menu',
        subject: { kind: 'lane', task: pane.task, lane: id, name: label },
      }
      const close: Target = { kind: 'action', name: `close-lane:${id}` }
      const pointed = pointingIn(state.hover, [target, menu, close])
      r.tab(label, target, id === shown, pointed)
      if (pointed) r.icon('×', close, 'danger').icon('≡', menu)
    }
    r.tab('actions', { kind: 'pane-tab', task: pane.task, tab: 'actions' }, work)
    r.space().button('+', { kind: 'action', name: 'new-shell' }, 'add')
  }

  const route = frame.route
  const vitals = frame.vitals
  // What the agent says it runs on beats what the config hoped for.
  const model = vitals?.model ?? route?.model
  // Its model and how hard it thinks are controls: click one to change it for this agent.
  const switcher: Target = { kind: 'action', name: `model:${pane.task}` }
  const thinker: Target = { kind: 'action', name: `thinking:${pane.task}` }
  const switchAccount: Target = { kind: 'action', name: `account:${pane.task}` }
  // Which sign-in it runs as, and what is left of that plan's fullest window:
  // `@personal 62% 5h`. A menu where its harness can move it; said where not.
  const account = frame.account ?? null
  // How hard it thinks, as it said; before it has, what new agents are given.
  // The model and the level are the harness's own words for what it runs: text.
  const thinking = printable(vitals?.thinking ?? route?.thinking ?? '') || null
  const percent = vitals?.contextPercent ?? null
  type Shown = { context: boolean; thinking: 'long' | 'short' | 'none' }
  // A harness that cannot change them has no button for them: the model is
  // still said, as what it runs on.
  const offers = frame.offers
  const controls = (show: Shown) => (r: Row) => {
    const named = model ? printable(shortModel(model)) : 'its default model'
    if (offers?.model.shown === false) r.text(named, skin.hint)
    else r.button(`${named} ▾`, switcher)
    if (show.thinking !== 'none' && offers?.thinking.shown !== false) {
      const label =
        show.thinking === 'long' ? `${thinking ?? 'thinking'} ▾` : `${thinking ?? 'think'} ▾`
      r.space().button(label, thinker)
    }
    if (show.context && percent !== null) {
      const tone = percent >= 85 ? skin.bad : percent >= 60 ? skin.waiting : skin.busy
      r.text(' ctx ', skin.hint)
        .meter(percent / 100, 6, tone)
        .text(` ${Math.round(percent)}%`, skin.hint)
    }
    r.space()
    // Close this agent, running or not: it stops, and goes from the list.
    r.button('×', { kind: 'action', name: `close-task:${pane.task}` }, 'danger').space()
  }
  const measure = (build: (r: Row) => void) => {
    const probe = new Row(width, skin)
    build(probe)
    return probe.used
  }
  const hasControls = Boolean(route || vitals)
  // The name gives way before the controls do: cut short, it still says whose
  // agent this is, and a model you cannot change is a control you lost.
  const least = hasControls ? measure(controls({ context: false, thinking: 'short' })) + 1 : 0
  const header = new Row(width, skin, pointer).space()
  const forTitle = Math.max(8, width - 3 - measure(tabs) - least)
  // Short of room the project gives way before the agent's own name does:
  // which agent you are looking at is the one thing this line has to say.
  const full = `${shownProject(state, pane.project)} › ${shownName(pane)}`
  const title = widthOf(full) <= forTitle ? full : shownName(pane)
  // The persona it was told as (`TaskFile.persona`): a quiet word after its
  // name, never a banner, and the first thing to go when the name needs room.
  const as = pane.persona ? ` · ${printable(pane.persona)}` : ''
  const shownAs = as && widthOf(title) + widthOf(as) <= forTitle ? as : ''
  header.text(shortened(title, forTitle), skin.you)
  if (shownAs) header.text(shownAs, skin.hint)
  header.space(2)
  tabs(header)
  if (hasControls) {
    // Where the header is short of room, shed in this order: the context
    // meter, the word "thinking", and then the thinking level. The model and
    // the close always stay.
    const tries: Shown[] = [
      { context: true, thinking: 'long' },
      { context: false, thinking: 'long' },
      { context: false, thinking: 'short' },
      { context: false, thinking: 'none' },
    ]
    const fits = tries.find((show) => header.used + measure(controls(show)) + 1 <= width)
    header.right(controls(fits ?? { context: false, thinking: 'none' }))
  }

  // The rule under the header, and on it, at the right under the other
  // controls, the sign-in the agent runs as: `@personal · 62% of 5h left ▾`.
  // On the rule rather than in the header, because the header gives every
  // spare column to the agent's name and the account would be the first thing
  // off it — and which subscription is paying is what somebody comes here for
  // when a plan runs low. Pressed, it is the Account menu, where its harness
  // can move it; where not, it is said and nothing more.
  const accountRule = (): { text: string; hits: Hit[] } => {
    const rule = new Row(width, skin, pointer)
    if (account === null) return rule.text('─'.repeat(width), skin.chrome).build()
    // A remembered reading is at most that much left (`≤`), and an old one
    // says how old: what has been used since nobody here has been told.
    const said = account.left
    const left =
      said === null
        ? ''
        : ` · ${said.atMost ? '≤' : ''}${said.percent}% of ${said.window} left${said.ago === undefined ? '' : ` · ${duration(said.ago)} ago`}`
    const chip = ` ${printable(account.label)}${left}${account.movable ? ' ▾' : ''} `
    const room = Math.max(0, width - 2)
    const shown = shortened(chip, room)
    const target = account.movable ? switchAccount : undefined
    const lit = target !== undefined && sameTarget(pointer.hover, target)
    rule.text('─'.repeat(Math.max(0, width - 2 - widthOf(shown))), skin.chrome)
    rule.text(shown, lit ? skin.link : skin.hint, target)
    rule.text('─'.repeat(Math.max(0, width - rule.used)), skin.chrome)
    return rule.build()
  }
  const rows: { text: string; hits: Hit[] }[] = [header.build(), accountRule()]
  const room = height - rows.length
  if (room <= 0) return stack(rows.slice(0, height))

  const split = shown ? splitShown(state, pane) : null
  // The bar down the right of the agent's screen, and the column it takes from
  // it. Only where there is one screen: a split is two, and its halves are
  // measured against the lane sizes the window asked the driver for.
  const lane = shown && !split ? (frame.paneScreen ?? null) : null
  const body = lane ? width - BAR : width
  // The agent's own screen: where an approval card has to fit, and sit at the
  // bottom of. In a split it stays inside the agent's own half rather than
  // laying itself over the shell beside it — the divider is the edge of the
  // agent's screen, not a line drawn on top of one wide one.
  const half =
    split === null
      ? { width, height }
      : split.direction === 'beside'
        ? { width: width >= 24 ? besideFirst(width, split.ratio) : width, height }
        : { width, height: height - room + belowFirst(room, split.ratio) }
  // An approval card sits at the bottom of the agent's own screen, so the
  // screen is drawn in fewer rows than the pane has — as many fewer as the
  // command it shows is long. Asked once, because the drawing and the bar
  // beside it have to be counting the same rows.
  const carding = carded(pane, shown, half.width, Math.min(half.height, height) - 2)
  // Scrolled away from its newest line, the screen's last row says so and is a
  // way back to it — a row of the pane, not a line of the lane.
  const back = state.paneScroll > 0 && shown !== null && !split && !work
  // Lines of the lane in view: the pane, less the card, less that row.
  const inView = rowsRead(room, carding, back)
  // Whether the pointer inside this screen is the program's. Never on a
  // screen scrolled back: what is drawn then is not the screen the program
  // has, so there is no row of it to name.
  const pointed = !back && state.paneScroll === 0 && pointedIn(lane, typingIn(state) === 'pane')
  // The lane's own lines behind the screen, filled in by whichever branch
  // draws one: a selection over the agent's screen is anchored in those, so
  // scrolling it carries the selection rather than abandoning it.
  let regions: Regions = {}
  if (work) {
    // A page longer than its pane scrolls, with a bar beside it, rather than
    // losing its end.
    const page = (w: number) =>
      actionRows(frame.actions ?? null, pane, state, frame, w, skin, pointer)
    rows.push(...paged(page, room, width, 'actions', state, skin))
  } else if (!shown) {
    rows.push(blank(width))
    rows.push(
      new Row(width, skin)
        .space(2)
        .text(`${describeState(pane)}.`, skin.hint)
        .build(),
    )
    rows.push(blank(width))
    rows.push(
      new Row(width, skin, pointer)
        .space(2)
        .button('Open its agent', { kind: 'action', name: 'open-agent' }, 'primary')
        .space()
        .text('where it stopped', skin.hint)
        .build(),
    )
  } else if (split) {
    // Two lanes at once: the one in front, and a shell beside or below it.
    const kindOf = (lane: string) => pane.lanes.find((one) => one.id === lane)?.kind ?? 'shell'
    const label = laneLabels(pane.lanes).find((one) => one.id === split.lane)?.label ?? 'shell'
    const drawn = splitView({
      width,
      height: room,
      split,
      edge: 'split',
      lit:
        state.resizing === 'split' || sameTarget(state.hover, { kind: 'divider', edge: 'split' }),
      focus: state.splitFocus,
      label,
      actions: `split:${pane.task}`,
      skin,
      pointer,
      first: (w, h) =>
        underTargets(
          laneLines(
            frame.screen,
            kindOf(shown),
            w,
            // The agent's half ends above its approval card, exactly as the
            // whole pane does when there is no split: a screen drawn under
            // one is a sentence the card is sitting on.
            rowsRead(h, carding),
            skin,
            pointer,
            frame.linkers,
          ).rows,
          w,
          { kind: 'pane' },
          'pane',
        ),
      second: (w, h) =>
        underTargets(
          laneLines(frame.splitScreen ?? '', kindOf(split.lane), w, h, skin, pointer, frame.linkers)
            .rows,
          w,
          { kind: 'pane', side: 'split' },
          null,
        ),
    })
    rows.push(
      ...drawn.rows.map((text, i) => ({
        text,
        hits: drawn.hits.filter((hit) => hit.row === i).map((hit) => ({ ...hit, row: 0 })),
      })),
    )
  } else if (state.paneScroll > 0) {
    // Scrolled back: exactly the lines asked for, and a way back to the newest.
    const screen = frame.screen.split('\n')
    const lines = screen.slice(-inView)
    const at = rows.length + Math.max(0, inView - lines.length)
    for (let gap = inView - lines.length; gap > 0; gap--) rows.push(blank(body))
    for (const line of lines) rows.push(linkedRow(line, body, skin, pointer, frame.linkers))
    rows.push(scrolledBar(state.paneScroll, 'pane-end', body, skin, pointer))
    regions = paneRegion(state, frame, {
      screen: screen.length,
      dropped: screen.length - lines.length,
      shown: lines.length,
      top: lines[0] ?? '',
      row: at,
    })
  } else {
    const kind = pane.lanes.find((one) => one.id === shown)?.kind
    const from = rows.length
    const drawn = laneLines(
      frame.screen,
      kind ?? 'shell',
      body,
      inView,
      skin,
      pointer,
      // A lane that answers the pointer itself gets none of Tade's own
      // reading of its text: a path that lights up under the pointer and
      // then hands the click to the program is a worse lie than not
      // offering it, and on such a lane the program's own meaning for that
      // cell is the one that counts.
      pointed ? null : frame.linkers,
      // The block where what you type lands, on the lane the keyboard is on,
      // drawn as its program asked — hidden where it hid it.
      lane && typingIn(state) === 'pane' ? lane.cursor : null,
      cursorDrawn(lane, true),
    )
    rows.push(...drawn.rows)
    regions = paneRegion(state, frame, {
      screen: frame.screen.split('\n').length,
      dropped: drawn.dropped,
      shown: drawn.seen.length,
      top: drawn.seen[0] ?? '',
      row: from + drawn.pad,
    })
    if (pointed && lane && shown) {
      const screen = screenRows(lane.lines, inView)
      const target: Target = {
        kind: 'screen',
        lane: shown,
        from: screen.from,
        drags: lane.pointing === 'drag',
      }
      // The last of the region's rows, because an agent's screen is drawn
      // anchored to the bottom of it. Last in each row's hits, so it wins: on
      // this lane every cell the program drew is the program's. Only the ones
      // it drew — the column the bar or the mark takes, the header above and
      // the card below are Tade's, and none of them are in this range.
      for (let i = inView - screen.rows; i < inView; i++) {
        rows[from + i]?.hits.push(rowHit(0, body, target))
      }
    }
  }
  // Anywhere on the agent's screen gives it the keyboard back, and the wheel
  // scrolls back through what it said. A split pane says which half it was.
  if (!split) {
    rows.forEach((row, i) => {
      if (i >= 2) {
        row.hits.unshift(rowHit(0, width, { kind: 'pane' }))
        row.hits.unshift(rowHit(0, width, { kind: 'scroll', area: 'pane' }))
      }
    })
  }

  while (rows.length < height) rows.push(blank(lane ? body : width))
  if (lane) {
    // The track runs the whole height of the pane; what is *in view* is the
    // rows the screen was drawn in, which an approval card takes five off.
    // Two different numbers, and saying the second one as the first is what
    // made a pane with more lines than fit answer the wheel with nothing.
    const seen = Math.max(0, height - 2)
    rows.splice(
      2,
      seen,
      // A bar where the lines are the window's to move, and a mark where the
      // program in the lane moves its own — read off the lane, never off what
      // was launched into it.
      ...gutterBeside(
        rows.slice(2, 2 + seen),
        lane.scrolling ?? 'window',
        {
          total: Math.max(lane.lines, inView),
          shown: inView,
          offset: Math.max(0, lane.lines - inView - state.paneScroll),
          rows: seen,
        },
        'pane',
        body,
        state,
        skin,
      ),
    )
  }
  const drawn = { ...stack(rows.slice(0, height)), regions }
  // The approval card belongs to the agent's screen: over the ACTIONS tab it
  // would cover what somebody opened the tab to read.
  if (pane.approval && !work) {
    const waiting = { ...pane, approval: pane.approval }
    // The region goes through unchanged: the card's rows were taken off the
    // screen before it was drawn (`rowsRead`), so none of them is a row the
    // region says holds a line of the lane.
    return withApproval(drawn, waiting, half, width, height, state, frame, skin, pointer)
  }
  return drawn
}

/** Rows given what a click and the wheel anywhere on them mean, under what they already hold. */
function underTargets(
  rows: { text: string; hits: Hit[] }[],
  width: number,
  target: Target,
  scroll: ScrollArea | null,
): Drawn {
  return stack(
    rows.map((row) => ({
      text: row.text,
      hits: [
        ...(scroll ? [rowHit(0, width, { kind: 'scroll', area: scroll })] : []),
        rowHit(0, width, target),
        ...row.hits,
      ],
    })),
  )
}

/**
 * A waiting approval, where the agent asked for it, answerable by click — and
 * the whole of what it wants to run, every character of it (`cardOf`): scrolled
 * where it does not fit, and Allow on it only once all of it has been drawn.
 */
function withApproval(
  under: Drawn,
  pane: AgentPane & { approval: NonNullable<AgentPane['approval']> },
  /** The agent's own screen: where the card has to fit, and sit at the bottom of. */
  half: { width: number; height: number },
  width: number,
  height: number,
  state: AppState,
  frame: Frame,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const across = cardWidth(half.width)
  if (across === null) return under
  const { approval } = pane
  const inner = across - 2
  const of = scrollKey(pane.task, approval)
  const card = cardOf(pane.task, approval, {
    inner,
    most: mostOver(Math.min(half.height, height) - 2),
    offset: (total, shown) => offsetOf(state, 'card', total, shown, undefined, of),
    read: frame.cardRead,
    skin,
  })
  const { rows, lines, offset, shown, scrolls } = card
  const said = { total: lines.length, shown, offset, rows: shown }
  const boxed = box(
    'wants approval',
    [
      ...(scrolls
        ? barBeside(rows, said, 'card', card.width, state, skin, { at: offset, of })
        : rows),
      answers(card.offer, inner, skin, pointer),
    ],
    across,
    skin,
    { tone: skin.chrome, title: skin.waiting, surface: false },
  )
  const at = { row: Math.max(2, Math.min(half.height, height) - boxed.rows.length - 1), col: 2 }
  // Not modal: the agent's screen stays readable around it.
  const drawn = overlay(under, boxed, at, width, skin, false)
  return {
    ...drawn,
    // In a pane too short for the card, a button that is not drawn is not pressed.
    hits: drawn.hits.filter((hit) => hit.row < height),
    // Copying it takes the rows of it that are out of view too.
    regions: scrolls
      ? { ...under.regions, card: { lines, first: 0, offset, row: at.row + 1, rows: shown } }
      : under.regions,
  }
}

/**
 * The card's answers. While it has rows nobody has seen, how to read on stands
 * where Allow will, so Deny is in one place and Allow never appears under it.
 */
function answers(offer: Offer, inner: number, skin: Skin, pointer: Pointer) {
  const row = new Row(inner, skin, pointer).space()
  const deny = { kind: 'action', name: 'deny' } as const
  switch (offer.kind) {
    case 'allow':
      return row
        .button('Allow once', { kind: 'action', name: 'approve' }, 'attention')
        .space()
        .button('Deny', deny)
        .build()
    case 'machine':
      return row.button('Deny', deny).space().text(AT_MACHINE, skin.hint).build()
    case 'unread': {
      const left = `${offer.left} character${offer.left === 1 ? '' : 's'} left to read`
      row
        .text(offer.above ? 'scroll back up' : 'scroll to read', skin.waiting)
        .space()
        .button('Deny', deny)
      if (inner - UNREAD_WIDTH > widthOf(left)) row.space().text(left, skin.hint)
      return row.build()
    }
  }
}

/** The columns the card's buttons take where it says to read on: the hint's are Allow's. */
const UNREAD_WIDTH = 1 + 'Allow once'.length + 4 + 1 + 'Deny'.length + 4 + 1

function describeState(pane: AgentPane): string {
  // Finished is the journal's word, whatever git and a lane that ended derive beside it.
  if (pane.finished && markOf(pane) === 'done') return 'Finished, and no agent is running'
  if (pane.reason?.startsWith('held · ')) return printable(pane.reason)
  switch (pane.state) {
    // Its turn is over and nothing said it is finished, as its row in the list says.
    case 'review':
      return 'Stopped before it finished, and no agent is running'
    case 'parked':
      return 'Parked'
    case 'failed':
      return 'Its last run failed'
    default:
      return 'No agent is running here'
  }
}

/** Tab names for a task's lanes: `agent`, `shell`, `shell 2`. */
export function laneLabels(
  lanes: readonly { id: string; kind: string; title?: string }[],
): { id: string; label: string }[] {
  const seen = new Map<string, number>()
  return lanes.map((lane) => {
    const n = (seen.get(lane.kind) ?? 0) + 1
    seen.set(lane.kind, n)
    // A shell you named is called what you called it — or what the
    // orchestrator did, which is why it is drawn as text.
    if (lane.kind !== 'agent' && lane.title) return { id: lane.id, label: printable(lane.title) }
    return { id: lane.id, label: n === 1 ? lane.kind : `${lane.kind} ${n}` }
  })
}
