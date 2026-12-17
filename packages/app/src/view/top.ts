import type { Frame, LaneView, McpState } from '../frame.ts'
import { pointingIn, sameTarget, type Target } from '../hits.ts'
import { keyCaps } from '../keys.ts'
import { elsewhereOf, type Place } from '../machines.ts'
import {
  type AppState,
  activeTerminal,
  agentHasKeyboard,
  laneWithKeyboard,
  markGlyph,
  paneLane,
  STALLED,
  shownName,
  shownProject,
  spinner,
} from '../model.ts'
import { MARK, type Skin } from '../skin.ts'
import { blank, box, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { approvalRows, offersAllow } from './approval.ts'
import { chosenView, type MachineView, machineViews, standingsOf } from './machine-view.ts'
import { MARKS, noneYet, type ProjectMark, type ProjectStanding, standingOf } from './standing.ts'
import { clock, shortened } from './text.ts'

// Along the top: the projects you are in one of, the agent that needs you, and
// the key you talk with.
//
// A card for an agent you are not looking at appears here rather than in its
// own pane, because the point of it is that you are somewhere else.
//
// A tab says what is happening in its project, because the project you are
// *not* looking at is the one a row of plain names says nothing about: two of
// them, and a spinner at the right belongs to neither as far as anyone can
// tell. So each tab carries the same marks the agent list does, counted, and
// the figures at the right say whose they are.

/** The most rows of a command a toast draws before it says how much is not shown. */
const TOAST_ROWS = 6

/**
 * An agent you are not looking at needs you: a card under the tabs, answerable
 * where it appears. Only for what blocks an agent — news that does not need
 * you goes to the orchestrator's transcript.
 */
export function toastFor(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): Drawn | null {
  const shown = state.toasts
    .map((toast) => ({ toast, pane: state.panes.find((pane) => pane.task === toast.task) }))
    .filter(({ pane }) => pane?.waiting && pane.approval && pane.task !== state.focused)
    .at(-1)
  if (!shown?.pane?.approval || width < 70) return null
  const { toast, pane } = shown
  const approval = pane.approval
  if (!approval) return null
  const cardWidth = 52
  const inner = cardWidth - 2
  const seconds = Math.max(0, Math.floor(((frame.now ?? toast.at) - toast.at) / 1000))
  const card = box(
    `${skin.waiting('●')} ${shownProject(state, pane.project)} › ${shownName(pane)}`,
    [
      new Row(inner, skin)
        .space()
        .text('wants approval', skin.waiting)
        .right((r) => r.text(`${seconds}s`, skin.hint).space())
        .build(),
      // The whole command, as the pane's card draws it, in fewer rows: what
      // does not fit is counted and not allowed from here, and Show is the
      // card it is read on.
      ...approvalRows(approval, inner, TOAST_ROWS, skin),
      blank(inner),
      (offersAllow(approval, inner, TOAST_ROWS)
        ? new Row(inner, skin, pointer)
            .space()
            .button('Allow once', { kind: 'action', name: `toast-allow:${pane.task}` }, 'attention')
            .space()
        : new Row(inner, skin, pointer).space()
      )
        .button('Deny', { kind: 'action', name: `toast-deny:${pane.task}` })
        .space()
        .button('Show', { kind: 'action', name: `toast-show:${pane.task}` })
        .build(),
    ],
    cardWidth,
    skin,
    { tone: skin.waiting, corner: '×' },
  )
  // The × in the corner closes it.
  card.hits.push({
    row: 0,
    from: cardWidth - 5,
    to: cardWidth - 3,
    target: { kind: 'action', name: `toast-close:${pane.task}` },
  })
  return card
}

/**
 * A mark as a count of agents draws it: working turns while any of them is
 * still saying something, and holds still (`STALLED`, as `glyph` draws one
 * agent) once every one of them has stalled — so nothing on screen turns for
 * an agent that is not, which is what `turning` asks.
 */
function countedGlyph(mark: ProjectMark, working: number, stalled: number, now: number): string {
  return mark === 'working' && working > 0 && stalled >= working ? STALLED : markGlyph(mark, now)
}

const standingGlyph = (standing: ProjectStanding, mark: ProjectMark, now: number): string =>
  countedGlyph(mark, standing.counts.working, standing.stalled, now)

/** How much a project tab says about what is happening in it. */
type TabDetail = 'counts' | 'marks' | 'busiest' | 'none'

/**
 * A tab's label: the project, then what is not finished in it, `✓` where
 * nothing is left, and the name alone where nothing has been asked of it yet.
 *
 * The marks go inside the tab rather than beside it, which costs them their
 * colour — a tab is a painted block. That is the trade worth making: whose a
 * mark is, is the whole of what this change is for, and a glyph outside the
 * block that belongs to the tab on its left as much as the one on its right
 * would be the spinner problem again, one tab along. Shape carries the meaning
 * anyway, which is why every mark has a shape of its own.
 *
 * No room is kept for a mark that is not there. Held for one, every quiet tab
 * carried two blank columns after its name, which read as a gap rather than as
 * a tab holding still.
 */
function tabLabel(
  shown: string,
  standing: ProjectStanding | undefined,
  detail: TabDetail,
  now: number,
): string {
  if (standing === undefined || detail === 'none') return shown
  const says = tabSays(standing, detail, now)
  return says === '' ? shown : `${shown} ${says}`
}

/**
 * What a tab says beside its name, in the detail there is room for: every mark
 * with its count, the marks alone, or the first of them — which is the most
 * urgent, because `MARKS` is in that order.
 *
 * One of something is the glyph on its own. `!1` and `!` say the same thing
 * and one of them costs a column in every tab; a number earns its place where
 * it is a number you could not have guessed.
 */
function tabSays(standing: ProjectStanding, detail: TabDetail, now: number): string {
  if (standing.settled) return detail === 'counts' ? counted('✓', standing.counts.done) : '✓'
  const present = MARKS.filter((mark) => standing.counts[mark] > 0)
  const first = present[0]
  if (first === undefined) return ''
  if (detail === 'busiest') return standingGlyph(standing, first, now)
  if (detail === 'marks') return present.map((mark) => standingGlyph(standing, mark, now)).join('')
  return present
    .map((mark) => counted(standingGlyph(standing, mark, now), standing.counts[mark]))
    .join(' ')
}

const counted = (glyph: string, how: number): string => (how === 1 ? glyph : `${glyph}${how}`)

/**
 * Whose the figures at the right are.
 *
 * They are everybody's — `next-waiting` goes to the agent that wants you
 * wherever it is — and a total nobody can place is exactly the spinner this
 * started as. So with more than one project open it is said: the project,
 * where everything counted is in one of them, and how many otherwise. The
 * clause that makes a figure readable, the way `over 3 runs` does.
 *
 * It is not a step of the ladder, which is the point: a figure is drawn with
 * its clause or it is not drawn. What a narrow window gives up is the total —
 * the tabs are still counting, an inch to the left, and each of those says
 * whose it is by being on it.
 */
function whose(
  standings: Map<string, ProjectStanding>,
  marks: readonly ProjectMark[],
): string | null {
  const named: string[] = []
  for (const [project, standing] of standings)
    if (marks.some((mark) => standing.counts[mark] > 0)) named.push(project)
  const only = named[0]
  if (only === undefined) return null
  return named.length === 1 ? `in ${only}` : `in ${named.length} projects`
}

/**
 * What the figures at the right add up: every project here, and the working and
 * the waiting on another machine's, named as its tab and its machine are — an
 * agent there is working, or wants you, as much as one here, and a window
 * standing in a server's project with nothing at the right was a window saying
 * nothing was. `! N waiting` goes to the ones there too (`next-waiting`,
 * `nextWaiting` in `there.ts`), which count them as these do.
 */
function totalledStandings(
  standings: Map<string, ProjectStanding>,
  machines: readonly MachineView[],
): Map<string, ProjectStanding> {
  const totalled = new Map(standings)
  for (const machine of machines)
    for (const project of machine.projects) {
      const counts = project.standing?.counts
      const working = counts?.working ?? 0
      const waiting = counts?.['needs-you'] ?? 0
      if (working === 0 && waiting === 0) continue
      totalled.set(
        `${project.shown} on ${machine.name}`,
        standingOf({ ...noneYet(), working, 'needs-you': waiting }),
      )
    }
  return totalled
}

/** How much of the right-hand group is drawn: the fraction, the counts alone, or none. */
type Counts = 'full' | 'short' | 'waiting' | 'none'

/** Which marks a step of `Counts` actually counts, which is what the clause is about. */
const countedBy = (counts: Counts): readonly ProjectMark[] =>
  counts === 'waiting' ? ['needs-you'] : ['needs-you', 'working']

/** Which tabs carry a close and a menu (`Fits.manage`). */
type Manage = 'every' | 'here' | 'none'

interface Fits {
  tabs: TabDetail
  /**
   * Which tabs carry their own `×` and `≡`, in the six columns kept for them:
   * every tab, only the one you are in (`'here'`), or none.
   */
  manage: Manage
  /**
   * The most columns the name on a tab you are not in may take, cut with `…`
   * past it; absent, every name is whole. The tab you are in is never cut.
   */
  cut?: number
  search: boolean
  counts: Counts
  word: boolean
  /**
   * A tab with nowhere left to go may go in the `⋯` beside the `+` rather
   * than the row being cut off at the edge of the terminal. Only the bottom
   * rungs have it, for the reason in `LADDER`.
   */
  hide: boolean
}

/**
 * Room for the caps and nothing else, and a tab in the menu if even that will
 * not do. Dropping the word and the close on the tab you are in are the last
 * things left to drop, and it is the caps that say what to press — a bar that
 * gave up the talk key to keep the word `talk` would have it backwards.
 */
const LAST: Fits = {
  tabs: 'none',
  manage: 'none',
  search: false,
  counts: 'none',
  word: false,
  hide: true,
}

/**
 * Everything along the top, in the order it gives ground.
 *
 * The talk key is the one thing here that must survive a narrow terminal;
 * search is next. The counts shorten, then go, and the last things to go are
 * the word beside the caps and then the close on the tab you are in — never
 * the caps.
 *
 * The tabs are in the same ladder, and their marks outlive the total at the
 * right: the total is a sum of them, and a sum nobody can place is what sent
 * somebody looking at this row in the first place. So the tabs say it for one
 * project each, all the way down to a single glyph, and the total is what a
 * narrow window does without. One ladder and not two, because two would fit
 * the two ends of one row against each other.
 */
const LADDER: readonly Fits[] = [
  { tabs: 'counts', manage: 'every', search: true, counts: 'full', word: true, hide: false },
  { tabs: 'counts', manage: 'every', search: true, counts: 'short', word: true, hide: false },
  { tabs: 'counts', manage: 'every', search: true, counts: 'waiting', word: true, hide: false },
  // Then the buttons on every tab but the one you are in, and giving them up
  // buys the whole right-hand group back — the same trade giving up the search
  // key makes further down. They go here, after the total at the right has
  // shortened as far as it shortens and before a tab gives up a single mark,
  // because six columns *a tab* is the most expensive thing on this row the
  // moment more than one project is open.
  //
  // The tab you are in keeps its own, on every rung but the last. Giving them
  // all up together is what made the `×` vanish the moment a fifth project was
  // open in a terminal 180 columns wide, with nothing to say where it went: the
  // menu was a right-click nobody guesses. Six columns once is cheap, the lit
  // tab is never put in the `⋯`, so its buttons are always beside it, and they
  // stay put while the pointer sweeps the row — which is why it is the tab you
  // are in and not the one under the pointer, which would move every tab to
  // its right as the hand went past.
  { tabs: 'counts', manage: 'here', search: true, counts: 'full', word: true, hide: false },
  { tabs: 'counts', manage: 'here', search: true, counts: 'short', word: true, hide: false },
  { tabs: 'counts', manage: 'here', search: true, counts: 'waiting', word: true, hide: false },
  { tabs: 'marks', manage: 'here', search: true, counts: 'waiting', word: true, hide: false },
  // Giving up search buys the working count back, as it always did: down here
  // the counts are worth more than a key that has a shortcut of its own.
  { tabs: 'marks', manage: 'here', search: false, counts: 'short', word: true, hide: false },
  { tabs: 'marks', manage: 'here', search: false, counts: 'waiting', word: true, hide: false },
  { tabs: 'busiest', manage: 'here', search: false, counts: 'waiting', word: true, hide: false },
  { tabs: 'busiest', manage: 'here', search: false, counts: 'none', word: true, hide: false },
  { tabs: 'none', manage: 'here', search: false, counts: 'none', word: true, hide: false },
  { tabs: 'none', manage: 'here', search: false, counts: 'none', word: false, hide: false },
  // Then the names of the tabs you are not in are cut, before the close on
  // the one you are in goes: a name cut to `sentry-op…` still says which tab
  // it is, and it is the same `…` an agent's name down the side is cut with.
  // Never the one you are in.
  {
    tabs: 'none',
    manage: 'here',
    cut: 10,
    search: false,
    counts: 'none',
    word: false,
    hide: false,
  },
  { tabs: 'none', manage: 'here', cut: 6, search: false, counts: 'none', word: false, hide: false },
  // The row at its poorest with every project still on it: whole names alone,
  // and the word beside the caps gone. Every name whole and on the row is
  // worth more than the close, which is still the right-click on a tab; once
  // a tab has to go in the `⋯` anyway, the close comes back, below.
  { tabs: 'none', manage: 'none', search: false, counts: 'none', word: true, hide: false },
  { tabs: 'none', manage: 'none', search: false, counts: 'none', word: false, hide: false },
  // Everything above here draws every project there is. Below it a tab goes in
  // the `⋯` beside the `+`, which says how many went and the most urgent thing
  // in any of them, and whose menu is the list of them.
  //
  // It is the last thing the row gives up — under the total at the right, under
  // the tabs' own counts and under their marks — because it is the only thing
  // here that takes something off the screen rather than shortening it. A row
  // of plain names that fits is still a row where every project is one click
  // away, and that is worth more than a mark.
  //
  // And then the first thing putting a tab away buys is the marks back, which
  // is why these three are the three above them again, in the same order: by
  // the time a tab has gone there is room for the rest to say something, and a
  // tab that says nothing in a row that is already not showing everything
  // would be giving up twice over. The close on the tab you are in comes back
  // with them: a row that is putting tabs away is one with too many projects
  // in it, which is when closing one is what somebody came to do.
  { tabs: 'busiest', manage: 'here', search: false, counts: 'none', word: true, hide: true },
  { tabs: 'none', manage: 'here', search: false, counts: 'none', word: true, hide: true },
  { tabs: 'none', manage: 'here', search: false, counts: 'none', word: false, hide: true },
  // Only where even that will not fit does the tab you are in give its buttons
  // up, and the close is the right-click on the tab: the talk key's caps are
  // the one thing on this row that is never given up.
  LAST,
]

/** What there is room for on the row, and what the `⋯` beside it holds. */
interface Strip {
  /** The tabs drawn, in the order the tabs are arranged in. */
  shown: readonly string[]
  /** The rest, in that same order: what the `⋯` menu lists. */
  hidden: readonly string[]
  /** Columns the left-hand group takes, the `⋯` and the `+` included. */
  used: number
  /** Whether that is room the rung being tried actually has. */
  fits: boolean
}

/**
 * Which projects keep a tab where there is not room for every one of them: the
 * ones arranged first, and the one you are in — which is never in the menu.
 *
 * Two rules, and deliberately not three. Where a tab sits is already somebody's
 * to arrange — `moveProject`, and Move left in a tab's own menu — so what is on
 * the row is that same arrangement read from the front, one answer to one
 * question. The other shape this could have had is recency, keeping the projects
 * you were in last: not taken, because it would be a second and silent answer to
 * the question the arrangement already answers, and a row whose tabs come and go
 * as you move about is a row you have to read again every time you look at it.
 *
 * Where you are is the one exception, and it is not a third rule but what makes
 * the first one safe: a row with no tab for the project you are standing in is
 * not a shortened row, it is a wrong one.
 */
export function tabsShown(
  order: readonly string[],
  active: string | null,
  how: number,
): readonly string[] {
  const keep = Math.max(1, Math.min(order.length, how))
  if (keep === order.length) return order
  const here = active !== null && order.includes(active) ? active : null
  const held = new Set(
    order.filter((project) => project !== here).slice(0, keep - (here === null ? 0 : 1)),
  )
  if (here !== null) held.add(here)
  return order.filter((project) => held.has(project))
}

/**
 * What the `⋯` says: how many projects have no tab, and the most urgent thing
 * happening in any of them.
 *
 * The count, because "is anything missing" is the question a row that does not
 * show everything raises, and a row that quietly showed eight of twelve would
 * never answer it. The mark, because the whole point of a tab is that an agent
 * wanting you in a project you are not looking at says so — and a project
 * whose marks went in a menu would be the one place that stopped being true.
 *
 * `✓` is not among them, for `tabSays`' reason: this is what is *not*
 * finished, and a tick standing for some of several projects says nothing.
 */
function moreLabel(
  hidden: readonly string[],
  standings: Map<string, ProjectStanding>,
  now: number,
): string {
  const mark = MARKS.find((one) =>
    hidden.some((project) => (standings.get(project)?.counts[one] ?? 0) > 0),
  )
  if (mark === undefined) return `⋯${hidden.length}`
  let working = 0
  let stalled = 0
  for (const project of hidden) {
    working += standings.get(project)?.counts.working ?? 0
    stalled += standings.get(project)?.stalled ?? 0
  }
  return `⋯${hidden.length} ${countedGlyph(mark, working, stalled, now)}`
}

/**
 * What a tab would have said beside its name, for a project with no tab: the
 * menu of them carries the same marks and counts the row does, so putting a
 * tab away never loses what it was saying.
 */
export function projectSays(standing: ProjectStanding | undefined, now: number): string {
  return standing === undefined ? '' : tabSays(standing, 'counts', now)
}

export function renderTop(
  state: AppState,
  frame: Frame,
  width: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const now = frame.now ?? 0
  // Every machine, this one first. The row draws the tabs of the one you
  // stand on (`AppState.machine`) and no other's: every other machine is its
  // name, folded, whose menu is its projects — this one's too, while you
  // stand elsewhere. The figures at the right stay everybody's.
  const views = machineViews(state, frame)
  const [here, ...machines] = views as [MachineView, ...MachineView[]]
  const chosen = chosenView(views, state.machine) ?? here
  const standings = standingsOf(here)
  const open = here.projects.map((project) => project.name)
  const ownTabs = new Map(here.projects.map((project) => [project.name, project]))
  // Another machine's project in front of you, where no tab here is lit.
  const away = elsewhereOf(state)
  const totalled = totalledStandings(standings, machines)
  // One project is never ambiguous, and is never told whose its own figures
  // are: the clause would be a caveat on something nobody could misread. A
  // figure with another machine's agents in it is never one project's here.
  const many = open.length > 1 || totalled.size > standings.size
  // The same marks the list shows: an agent idle at its prompt is not waiting
  // on you. Added up out of the standings rather than counted again, so the
  // total at the right and the marks on the tabs can never disagree.
  let waiting = 0
  let working = 0
  let stalled = 0
  for (const standing of totalled.values()) {
    waiting += standing.counts['needs-you']
    working += standing.counts.working
    stalled += standing.stalled
  }

  // The wordmark, a tab per project, the `⋯` for any with no room, then the
  // `+` — one function per control, because what a thing costs is asked of the
  // thing that draws it. Working out what fits calls these exactly as the
  // drawing does, so the row can never be measured as one shape and drawn as
  // another.
  const wordmark = (r: Row): void =>
    void r.space().text(MARK, skin.brand).space().mark('TADE').space(2)
  const plus = (r: Row): void =>
    void r.space().button(' + ', { kind: 'action', name: 'open-project' }, 'add')
  // A tab's own `×` and `≡` are drawn the way a terminal's are, and the
  // argument is that file's (`bottomTabs`, `view/foot.ts`): always there, so
  // the room is paid for once rather than taken out from under the hand
  // sweeping along the row, and the tab stays lit while the pointer is on
  // either of them, so reaching for a close is never leaving the tab. Short of
  // room only the tab you are in keeps them (`Manage`).
  const tabOf = (r: Row, project: string, label: string, manage: Manage): void => {
    const target: Target = { kind: 'project', project }
    const menu: Target = { kind: 'menu', subject: { kind: 'project', project } }
    const close: Target = { kind: 'action', name: `close-project:${project}` }
    const lit = away === null && project === state.project
    const buttons = manage === 'every' || (manage === 'here' && lit)
    const within = buttons && pointingIn(state.hover, [target, menu, close])
    r.tab(label, target, lit, within)
    if (buttons) r.icon('×', close, 'danger').icon('≡', menu)
  }
  // This machine's tabs carry no name of their own, other machines or not:
  // they always come first, so the only tabs a name is owed are another
  // machine's (`remoteGroup`). A `this Mac` here once ran into the first tab
  // and said nothing the order did not already say.
  const group = (r: Row, machine: MachineView, fits: Fits, folded: boolean): void =>
    remoteGroup(r, machine, {
      tabs: fits.tabs,
      manage: fits.manage,
      // Closed by somebody (`ThereView.closed`, its name's menu), or for room.
      folded: folded || state.there[machine.name]?.closed === true,
      away,
      now,
      hover: state.hover,
    })
  // Every machine but the one you stand on, folded into its name.
  const groups = (r: Row, fits: Fits): void => {
    if (!chosen.here) hereChip(r, here, now)
    for (const machine of machines) if (machine !== chosen) group(r, machine, fits, true)
  }
  // The one control that is a project you cannot see. A chip rather than a tab,
  // because it is not one of them and must never read as the project you are
  // in, and it carries the names so that the menu it opens is the list of them
  // — what fits is the drawing's to say, and this is the drawing saying it.
  const moreOf = (r: Row, hidden: readonly string[], label: string): void =>
    void r.chip(label, { kind: 'menu', subject: { kind: 'projects', hidden: [...hidden] } })

  const probed = (draw: (r: Row) => void): number => {
    const probe = new Row(width, skin)
    draw(probe)
    return probe.used
  }
  // The wordmark and the `+`, which no rung of the ladder changes.
  const chrome = probed(wordmark) + probed(plus)
  // Six labellings and eight costings at most — one per detail and cut, one per
  // detail, cut and which tabs have the buttons — and the ladder's rungs ask for
  // them over and over.
  const labelled = new Map<string, Map<string, string>>()
  const labels = (fits: Fits): Map<string, string> => {
    const key = `${fits.tabs}\u0000${fits.cut ?? ''}`
    const already = labelled.get(key)
    if (already) return already
    const made = new Map<string, string>()
    for (const project of open) {
      const name = ownTabs.get(project)?.shown ?? project
      const whole = fits.cut === undefined || (away === null && project === state.project)
      const shown = whole ? name : shortened(name, fits.cut ?? 0)
      made.set(project, tabLabel(shown, standings.get(project), fits.tabs, now))
    }
    labelled.set(key, made)
    return made
  }
  const measured = new Map<string, Map<string, number>>()
  const costs = (fits: Fits): Map<string, number> => {
    const key = `${fits.tabs}\u0000${fits.manage}\u0000${fits.cut ?? ''}`
    const already = measured.get(key)
    if (already) return already
    const label = labels(fits)
    const cost = new Map<string, number>()
    for (const project of open)
      cost.set(
        project,
        probed((r) => tabOf(r, project, label.get(project) ?? project, fits.manage)),
      )
    measured.set(key, cost)
    return cost
  }

  /** What one rung draws in the room it is left, and what it has to put away. */
  const stripFor = (fits: Fits, room: number): Strip => {
    const cost = costs(fits)
    const spent = (tabs: readonly string[]): number =>
      tabs.reduce((sum, project) => sum + (cost.get(project) ?? 0), 0)
    const others = probed((r) => groups(r, fits))
    const every = chrome + spent(open) + others
    const all: Strip = { shown: open, hidden: [], used: every, fits: every <= room }
    if (all.fits || !fits.hide || open.length <= 1) return all
    const here = away === null ? state.project : null
    for (let how = open.length - 1; how >= 1; how--) {
      const shown = tabsShown(open, here, how)
      const hidden = open.filter((project) => !shown.includes(project))
      // The `⋯` measured as it will be drawn, label and all, rather than at the
      // widest it could ever be: a column guessed high here is a whole tab put
      // away to make room for one that was never going to be used.
      const used =
        chrome +
        probed((r) => moreOf(r, hidden, moreLabel(hidden, standings, now))) +
        spent(shown) +
        others
      // One tab and the `⋯`, in a terminal with room for neither, is where this
      // gives out — and what to do about that is the caller's.
      if (used <= room || how === 1) return { shown, hidden, used, fits: used <= room }
    }
    return all
  }

  const right = (show: Fits) => (r: Row) => {
    if (waiting > 0 && show.counts !== 'none') {
      const label = show.counts === 'full' ? `! ${waiting} waiting` : `! ${waiting}`
      r.text(label, skin.waiting, { kind: 'action', name: 'next-waiting' }).space(2)
    }
    if (working > 0 && (show.counts === 'full' || show.counts === 'short')) {
      const turning = stalled >= working ? STALLED : spinner(now)
      r.text(
        show.counts === 'full' ? `${turning} ${working} working` : `${turning} ${working}`,
        skin.busy,
      ).space(3)
    }
    const said = many && show.counts !== 'none' ? whose(totalled, countedBy(show.counts)) : null
    if (said !== null) r.text(said, skin.hint).space(3)
    // Search, beside talking: the two keys that work from anywhere. Where a
    // full-screen program has the keyboard and ctrl+k is its own, the one way
    // back to the window is said instead, and lit once it has been pressed —
    // as it is in any lane, since after it ctrl+k is the other thing; pressed,
    // it is the sheet of every key the window keeps.
    if (show.search && (state.leading || searchIsTheLanes(state, frame))) {
      const keys: Target = { kind: 'action', name: 'keys' }
      const look = state.leading
        ? skin.waiting
        : sameTarget(state.hover, keys)
          ? skin.link
          : skin.hint
      r.keys(keyCaps(frame.bindings?.leader ?? 'ctrl+]')).space()
      r.text(state.leading ? 'now a key' : 'to Tade', look, keys).space(3)
    } else if (show.search) {
      const search: Target = { kind: 'action', name: 'search' }
      r.keys(keyCaps(frame.bindings?.search ?? 'ctrl+k')).space()
      r.text('search', sameTarget(state.hover, search) ? skin.link : skin.hint, search).space(3)
    }
    // Beside the talk key, which is the other thing on this row that is true
    // of the window rather than of a project: whether the tools agents are
    // being handed are actually there.
    mcpLight(r, frame, skin, show.word)
    talkChip(r, state, frame, skin, show.word)
    r.space()
  }

  // Each rung tried once and kept, because the rung that fits is asked for its
  // strip again and the two answers have to be the one answer.
  // Standing on another machine: its name and its tabs where this machine's
  // go, folded into the name for room before anything at the right is given
  // up past the rungs that fold a tab here, and no `+` — a server's projects
  // are opened on the server.
  if (!chosen.here) {
    const left = (fits: Fits, folded: boolean) => (r: Row) => {
      wordmark(r)
      group(r, chosen, fits, folded)
      groups(r, fits)
    }
    const fitsThere = (show: Fits, folded: boolean): boolean => {
      const probe = new Row(width, skin)
      right(show)(probe)
      return probed(left(show, folded)) <= width - probe.used - 1
    }
    const shown =
      LADDER.find((show) => fitsThere(show, false)) ??
      LADDER.find((show) => show.hide && fitsThere(show, true))
    const rung = shown ?? LAST
    const row = new Row(width, skin, pointer)
    left(rung, shown === undefined || !fitsThere(rung, false))(row)
    row.right(right(rung))
    return stack([row.build(), { text: skin.chrome('━'.repeat(width)), hits: [] }])
  }

  const tried = new Map<Fits, Strip>()
  const stripOf = (show: Fits): Strip => {
    const already = tried.get(show)
    if (already) return already
    const probe = new Row(width, skin)
    right(show)(probe)
    // A column of clear between the two groups, which is what `Row` keeps for
    // a right-hand group of its own.
    const strip = stripFor(show, width - probe.used - 1)
    tried.set(show, strip)
    return strip
  }
  const found = LADDER.find((show) => stripOf(show).fits)
  const fits = found ?? LAST
  // Nothing fitted at all, and then the right-hand group is dropped whole
  // (`Row.build` keeps the row's width and lets its pinned group go) — so the
  // room the tabs have is the whole row, and they are measured against that
  // instead. A tab put away to make space for something that is not going to
  // be drawn is a tab given up for nothing, and that is what a very narrow
  // window got: one tab and a `⋯2` where three tabs fitted.
  const strip = found ? stripOf(found) : stripFor(LAST, width)
  const row = new Row(width, skin, pointer)
  wordmark(row)
  const label = labels(fits)
  for (const project of strip.shown) tabOf(row, project, label.get(project) ?? project, fits.manage)
  if (strip.hidden.length > 0) moreOf(row, strip.hidden, moreLabel(strip.hidden, standings, now))
  plus(row)
  groups(row, fits)
  row.right(right(fits))
  return stack([row.build(), { text: skin.chrome('━'.repeat(width)), hits: [] }])
}

/**
 * This machine, along the top of a row standing on another: its name, a chip
 * whose menu is every project here, saying how many there are and the most
 * urgent thing happening in any of them — so an agent here wanting you says so
 * from the other machine's row, as a project put in the `⋯` does.
 */
function hereChip(r: Row, here: MachineView, now: number): void {
  const mark = MARKS.find((one) =>
    here.projects.some((project) => (project.standing?.counts[one] ?? 0) > 0),
  )
  const projects = here.projects.map((project) => project.name)
  const name = [
    here.name,
    projects.length > 0 ? `⋯${projects.length}` : '',
    mark === undefined ? '' : markGlyph(mark, now),
  ]
  r.space(2).chip(name.filter(Boolean).join(' '), {
    kind: 'menu',
    subject: { kind: 'projects', hidden: projects, on: here.name },
  })
}

/**
 * Another machine's projects along the top: its name, then a tab per project
 * carrying the marks that machine drew (`remoteStanding`, read off its
 * `MachineView`) — the tabs grouped
 * under the machine they are on, so two projects called `tade` are never two
 * tabs nobody can tell apart.
 *
 * The name is a chip, because it is a control: its menu is the machine's
 * projects. It wears the link's mark while the link is not up (`machineMark`)
 * and nothing while it is. Folded, for room, the tabs go into it — `vps ⋯3 !`
 * says how many and the most urgent mark among them — except the one you are
 * standing in, which always keeps its tab.
 */
function remoteGroup(
  r: Row,
  machine: MachineView,
  how: {
    tabs: TabDetail
    manage: Manage
    folded: boolean
    away: Place | null
    now: number
    hover: Target | null
  },
): void {
  const here = (project: string) =>
    how.away !== null && how.away.machine === machine.name && how.away.project === project
  const shown = machine.projects.filter((project) => !how.folded || here(project.name))
  const tucked = machine.projects.filter((project) => !shown.includes(project))
  const mark = MARKS.find((one) =>
    tucked.some((project) => (project.standing?.counts[one] ?? 0) > 0),
  )
  const name = [
    machine.mark,
    machine.name,
    tucked.length > 0 ? `⋯${tucked.length}` : '',
    mark === undefined ? '' : markGlyph(mark, how.now),
  ]
  r.space(2).chip(name.filter(Boolean).join(' '), {
    kind: 'menu',
    subject: { kind: 'machine', machine: machine.name },
  })
  if (shown.length > 0) r.space()
  for (const project of shown) {
    const label = tabLabel(project.shown, project.standing, how.tabs, how.now)
    const target: Target = { kind: 'remote-project', machine: machine.name, project: project.name }
    // Its `≡` as a tab here has it, by the same rung of the ladder: what the
    // server lets be done, with what is the server's own said there. No `×`:
    // a server's project is closed on the server.
    const menu: Target = {
      kind: 'menu',
      subject: { kind: 'remote-project', machine: machine.name, project: project.name },
    }
    const lit = here(project.name)
    const buttons = how.manage === 'every' || (how.manage === 'here' && lit)
    const within = buttons ? pointingIn(how.hover, [target, menu]) : sameTarget(how.hover, target)
    r.tab(label, target, lit, within)
    if (buttons) r.icon('≡', menu)
  }
}

/**
 * How Tade's own tool servers are, in one word.
 *
 * `unknown` beats everything, because the honest answer to "nothing could look"
 * is not a count: nought alive out of four, drawn as four gone, would send
 * somebody after a failure that is only a busy machine. Then `gone` — an agent
 * holding `tade_*` tools that no longer work — and `alive` last, which is the
 * only one that is good news.
 *
 * Derived every frame out of two things the window already holds, and never
 * kept: a lamp lit from a remembered answer is one that says the tools are
 * there after they went, which is the whole failure this exists to catch.
 */
function serverState(mcp: Frame['mcp']): McpState | null {
  // No agent here takes its tools this way, so there is no lamp to light.
  if (!mcp || mcp.expected === 0) return null
  if (!mcp.looked) return 'unknown'
  return mcp.alive >= mcp.expected ? 'alive' : 'gone'
}

/**
 * What the lamp is in each state: a glyph, its tone, and what it says where
 * there is room for more than the label.
 *
 * Every state has a shape of its own, for the reason a tab's marks do — the row
 * is read at a glance, and on terminals with no colour in them.
 */
function serverLook(
  state: McpState,
  missing: number,
  skin: Skin,
): { glyph: string; tone: (text: string) => string; says: string } {
  switch (state) {
    // An agent is holding Tade's tools and they do not work any more. The
    // count, because one of four gone and all four gone are different mornings.
    case 'gone':
      return { glyph: '✕', tone: skin.bad, says: `${missing} down` }
    // Nothing could look. Never drawn as gone: a scan that lost its race with a
    // loaded machine is not a server that died, and this is the lamp that would
    // otherwise cry wolf every time four agents ran a suite at once.
    case 'unknown':
      return { glyph: '◌', tone: skin.hint, says: '' }
    default:
      return { glyph: '●', tone: skin.done, says: '' }
  }
}

/**
 * Tade's own MCP server, as one small light: whether the agents that were given
 * Tade's tools still have them.
 *
 * Not the brokered servers — those are somebody else's software, and the
 * Extensions page says what is wrong with each. This is the one that takes the
 * `tade_*` tools down with it when it goes, and because the harness starts it
 * rather than Tade, nothing is told when that happens. Pressing it opens the
 * Extensions page, which is where everything about tools lives.
 */
function mcpLight(r: Row, frame: Frame, skin: Skin, word = true): void {
  const state = serverState(frame.mcp)
  if (state === null) return
  const mcp = frame.mcp
  const look = serverLook(state, Math.max(0, (mcp?.expected ?? 0) - (mcp?.alive ?? 0)), skin)
  const open: Target = { kind: 'action', name: 'extensions' }
  // The label stays at every width, even where the word beside it goes: a mark
  // on its own next to the talk key is a mark nobody can place, and this row
  // already has a `✕` on it for a muted speaker.
  const said = word && look.says !== '' ? `${look.glyph} mcp ${look.says}` : `${look.glyph} mcp`
  r.text(said, look.tone, open).space(3)
}

/**
 * The key you talk with, always on screen, in whatever state talking is in.
 * Red while the microphone is open: that is never something to have to infer.
 */
function talkChip(r: Row, state: AppState, frame: Frame, skin: Skin, word = true): void {
  const voice = frame.voice ?? { keys: ['ctrl', 'space'], available: false }
  const target: Target = { kind: 'action', name: 'voice' }
  if (state.talkingSince !== null && state.listening) {
    const seconds = Math.max(
      0,
      Math.floor(((frame.now ?? state.talkingSince) - state.talkingSince) / 1000),
    )
    r.text(` ● TX ${clock(seconds)} `, skin.transmit, target)
    return
  }
  if (state.hearing) {
    r.text('◌ transcribing…', skin.hint, target)
    return
  }
  if (frame.muted) {
    r.text('✕ muted', skin.bad, { kind: 'action', name: 'mute' }).space(2)
  }
  if (!voice.available) {
    // Said, not left to be discovered by holding a key that does nothing.
    r.text('× voice off', skin.bad, target).space()
    r.button('Set up', target)
    return
  }
  // Without the word the caps are the whole control, so they take the target:
  // a chip nobody can click is not a chip that survived.
  if (!word) return void r.keys(voice.keys, target)
  r.keys(voice.keys).space()
  r.text('talk', skin.hint, target)
}

/**
 * Whether ctrl+k in the lane with the keyboard is its program's rather than
 * Search, as the last look found the lane: a full-screen program's, on the
 * alternate screen. An agent's never is, and a lane the window draws no
 * screen of here — a split's other half — is taken to be, so the strip names
 * the leader, which reaches the window from either. The key itself asks the
 * driver as it arrives (`search-or-lane`); this is only what the strip says.
 */
export function searchIsTheLanes(state: AppState, frame: Frame): boolean {
  const lane = laneWithKeyboard(state)
  if (lane === null || agentHasKeyboard(state)) return false
  let view: LaneView | null | undefined
  if (lane === activeTerminal(state)?.id) view = frame.terminal?.view
  else if (lane === paneLane(state)) view = frame.paneScreen
  else return true
  // Nothing read yet reads as the window's scrolling, as it does in the pane.
  return (view?.scrolling ?? 'window') !== 'window'
}
