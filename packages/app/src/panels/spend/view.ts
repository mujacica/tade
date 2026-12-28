import { visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import type { OnPlan, Priced, Runtime } from '@tade/core'
import { duration, MONEY_MARK, planPressure, workedOf } from '@tade/core/pure'
import { type AgentPane, glyph, MARK_TONES, markOf } from '../../model.ts'
import type { Skin } from '../../skin.ts'
import { type PlanRow, SPEND_BY, SPEND_WINDOWS, type SpendBy, type SpendView } from '../../spend.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { cap, pad, padTo, wrapTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize, tabRow } from '../frame.ts'
import type { SpendPanel } from './state.ts'

// What the Spend panel looks like. The table is laid out from the room there
// is — a name is the one column that cannot be abbreviated without lying — a
// bill, a harness's guess and a rate off a published page each carry their own
// mark, and nothing on this page is a sentence.

/**
 * The Spend panel: what it cost, what is left of each plan, what it bought.
 *
 * The table is laid out from the room there is rather than from numbers
 * somebody typed once. A name is the widest thing on the page and the only one
 * that cannot be abbreviated without lying — `openrouter/anthropic/claude-…`
 * and `anthropic/claude-…` are two different bills — so the name column takes
 * whatever the fixed columns leave, wraps onto a second line when that is not
 * enough, and ellipsises only past that. Everything that is cut is cut with
 * `cap`, which says so, and every column has a clear gap before the next:
 * text that stops dead reads as text that ran into its neighbour, which is
 * exactly how two unreadable rows got reported.
 *
 * `MODEL` appears in the Agent view alone. Beside a model, a harness, a
 * sign-in or a provider it either repeats the name column or averages over
 * rows that ran on many models — and in both cases it is spending the width
 * the name needs to say nothing.
 */
export function spend(panel: SpendPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width, rows: tall } = panelSize(ctx, { max: SPEND_WIDTH })
  // The page keeps a column for its bar, so nothing reflows when a range with
  // fewer agents in it stops having more rows than fit.
  const inner = width - 2 - BAR
  const row = () => new Row(inner, skin, ctx.pointer)
  const view = ctx.spend
  // One line stays put: the range, which changes everything under it. It was
  // three — the figures, the ranges and the groupings — and they took half the
  // page before anything was said. The grouping is a switch beside the ranking
  // it changes, further down.
  const head: Line[] = rangeLines(row, skin, panel, view, inner)
  const rows: Line[] = []

  if (!view || (view.tokens === 0 && view.rows.length === 0)) {
    // Which range found nothing, not just that something did: with five of
    // them, an empty page that says only `Nothing` is the answer to whichever
    // one the reader happens to think they are on.
    const over = SPEND_WINDOWS.find((one) => one.id === panel.window)?.over ?? 'here'
    rows.push(blank(inner))
    rows.push(row().space(3).text(`Nothing ${over}.`, skin.hint).build())
  } else {
    rows.push(blank(inner))
    rows.push(...tileLines(row, skin, view, inner))
    rows.push(blank(inner))
    rows.push(...chartLines(row, skin, view, inner))
  }
  rows.push(blank(inner))
  rows.push(...rankingLines(row, skin, panel, view, ctx, inner))
  if (view && view.tokens + view.activity.turns > 0) {
    rows.push(blank(inner))
    rows.push(...splitAndAgents(row, skin, view, inner))
  }

  // What a subscription has left, under what it cost: money and a plan are
  // different currencies with no rate between them, so this is its own list
  // and nothing here is added to anything above it. Always now, whichever
  // window the tabs are on — there is no such thing as last Tuesday's plan.
  rows.push(blank(inner))
  rows.push(row().space().text('PLANS', skin.label).build())
  // Two cells short of the ten it was, which is what pays for the mark in front
  // of a name: the bar says nothing the share beside it does not, and a name is
  // the one thing here that cannot be cut without lying.
  const planBar = 8
  // What can be said comes first. A reason is worth reading, and worth
  // reading after the figures somebody opened this to see.
  const standings = [...(view?.plan ?? [])].sort((a, b) => Number(says(b)) - Number(says(a)))
  // When each was said, as wide as the longest says it: sixteen columns, wider
  // only for an age nobody draws, since the figure after it must still fit.
  const told = Math.max(16, ...standings.map((one) => visibleWidth(saidWhen(one)) + 1))
  // As wide as the longest name, where the room allows: `claude-code @personal`
  // cut to `claude-code @per…` is two sign-ins that read the same. The room is
  // what is left once everything after the name fits — the window, its bar,
  // when it comes back, when it was said and what it would have cost — since
  // a wider name that pushes `≈$3.74 at list` off the edge cuts that instead.
  // Past it, the account goes on the line under its harness (`signInLines`).
  const after =
    1 +
    4 +
    planBar +
    1 +
    4 +
    2 +
    17 +
    told +
    Math.max(0, ...standings.map((one) => visibleWidth(atList(one))))
  const whose = Math.max(
    17,
    Math.min(Math.max(0, ...standings.map((one) => visibleWidth(one.label))), inner - LEAD - after),
  )
  if (standings.length === 0) {
    rows.push(row().space(3).text('No plan reported.', skin.hint).build())
  }
  for (const standing of standings) {
    const drawn: Line[] = []
    const names = signInLines(standing.label, whose)
    // What its turns in the window above would have cost at list price, on the
    // sign-in's own first line: a figure of the same kind `ccusage` gives, and
    // a plan pays a flat fee, so nobody is billed it. It sits in this list and
    // never in the COST column, because that column is money.
    const listed = atList(standing)
    // `▸` where new agents run as it — the mark the Accounts page and
    // `tade accounts` put beside the same sign-in — in the column the table's
    // own marks stand in, so a name here starts where a name there does.
    const lead = (top: boolean) =>
      top && standing.uses?.newAgents
        ? row().space().text('▸', skin.you).space()
        : row().space(LEAD)
    if (says(standing)) {
      let top = true
      let at = 0
      // When the harness last said it. The figure is only ever as fresh as
      // the last agent that ran, and a share that has not moved in an hour is
      // an hour-old share rather than one that stopped growing. Beside the
      // first window, or the first that started over where none is running.
      const when = saidWhen(standing)
      const tail = (line: Row) => {
        if (top && when !== '') line.text(padTo(when, told), skin.hint)
        else if (top && listed) line.space(told)
        if (top && listed) line.text(listed, skin.hint)
        drawn.push(line.build())
        top = false
        at += 1
      }
      for (const window of standing.windows) {
        const used = Math.round(window.used)
        // One rule for when a plan is worrying, in core, because the strip and
        // what the orchestrator is told read the same two numbers.
        const pressure = planPressure(used)
        const tone =
          pressure === 'tight' ? skin.bad : pressure === 'warm' ? skin.waiting : skin.done
        const left = window.resetsIn
        // A remembered share is what was used when it was said: at least that.
        const share = `${standing.remembered ? '≥' : ''}${used}%`
        tail(
          lead(top)
            .text(padTo(names[at] ?? '', whose))
            .space()
            .text(pad(window.label, 4), skin.hint)
            .meter(Math.min(1, used / 100), planBar, tone)
            .space()
            .text(share.padStart(4), tone)
            .space(2)
            .text(
              padTo(left === null ? 'no reset given' : `resets in ${duration(left)}`, 17),
              skin.hint,
            ),
        )
      }
      // A window that started over since the reading: a word where its bar and
      // share were, because what is used of the new one nobody has said.
      for (const reset of standing.reset ?? []) {
        tail(
          lead(top)
            .text(padTo(names[at] ?? '', whose))
            .space()
            .text(pad(reset.label, 4), skin.hint)
            .text(padTo('reset', planBar + 1 + 4), skin.hint)
            .space(2)
            .text(padTo(`${duration(reset.ago)} ago`, 17), skin.hint),
        )
      }
      // What is left of the name, under the windows it did not fit beside.
      for (const rest of names.slice(at)) drawn.push(row().space(LEAD).text(rest).build())
    } else {
      // Two words, not the harness's paragraph. That a plan has nothing to
      // show is the fact; *why* — it prices each turn instead, it has not
      // been told yet — is a sentence read once and then read every time the
      // page is opened, and it is still on the harness (`why.limits`).
      // And the estimate even here: a harness that has not yet said how full
      // its plan is has still run the turns, and what they would have cost is
      // answerable when the share is not.
      drawn.push(
        lead(true)
          .text(padTo(names[0] ?? '', whose))
          .space()
          // Padded to where the bars' own `said … ago` ends, so a figure on this
          // row and a figure on one that could tell stand in one column.
          .text(padTo('cannot tell', 4 + planBar + 1 + 4 + 2 + 17 + told), skin.hint)
          .text(listed, skin.hint)
          .build(),
      )
      for (const rest of names.slice(1)) drawn.push(row().space(LEAD).text(rest).build())
    }
    // The projects that name it as theirs, whatever the machine says: the same
    // mark, and `in` for where — the Accounts page's `new agents in search` as
    // a mark, a word and names, because this page is nothing else. Under the
    // name, where the table puts the rest of one, so it reads as this
    // sign-in's and never as a row of its own.
    const projects = standing.uses?.projects ?? []
    if (projects.length > 0) {
      const room = inner - LEAD - 2
      wrapTo(`in ${projects.join(', ')}`, room, Number.POSITIVE_INFINITY).forEach((said, at) => {
        const line = row().space(LEAD)
        if (at === 0) line.text('▸', skin.you).space()
        else line.space(2)
        drawn.push(line.text(said, skin.hint).build())
      })
    }
    // And the orchestrator, in the word the Accounts page says it with, under
    // the name like the projects: which sign-in it runs as is the other
    // default somebody looks for when a plan is nearly gone.
    if (standing.uses?.orchestrator) {
      drawn.push(row().space(LEAD).text('orchestrator', skin.hint).build())
    }
    rows.push(...drawn)
  }

  // One line per key actually set and used: provider, key-paid tokens and
  // cost, then the provider's own exact reading. A plan's tokens and API-rate
  // estimate are not key spend, and a key's value is never one of the words.
  const apiKeys = view?.apiKeys ?? []
  if (apiKeys.length > 0) {
    rows.push(blank(inner))
    rows.push(row().space().text('API KEYS', skin.label).build())
    for (const key of apiKeys) {
      const said = [
        key.provider,
        key.tokens,
        `${key.today} today`,
        `${key.week} 7d`,
        key.reported === null ? '' : `${key.provider} reported ${key.reported}`,
        key.creditRemaining === null ? '' : `${key.creditRemaining} credit left`,
        key.limit === null ? '' : `${key.limit} key limit`,
        key.limitRemaining === null ? '' : `${key.limitRemaining} key left`,
        key.problem ?? '',
      ]
        .filter((one) => one !== '')
        .join(' · ')
      rows.push(
        row()
          .space(LEAD)
          .text(cap(said, inner - LEAD), key.problem === null ? skin.hint : skin.waiting)
          .build(),
      )
    }
  }

  // What the money bought and how the checks have been going are an agent's
  // own record, and they are already on its ACTIONS page — the commits it
  // wrote with what each changed, and every check with what it printed. Two
  // summary lines of the same thing here were a second, shorter answer to a
  // question answered better one screen away, on a page that is about money.
  rows.push(blank(inner))
  rows.push(row().space().text('BUDGETS', skin.label).build())
  // Only projects with something to say: a budget, or money spent without one.
  const budgets = (view?.budgets ?? []).filter(
    (budget) => budget.budget || budget.usd > 0 || budget.tokens > 0,
  )
  if (budgets.length === 0) rows.push(row().space(3).text('No budgets set.', skin.hint).build())
  // Laid out from the room there is, like the table above it: `set one` is a
  // link, and a link cut in half — `no budget — s` — is one nobody can press
  // and nobody can read.
  const bar = inner >= 62 ? 12 : inner >= 50 ? 8 : 6
  const verdictW = Math.max(bar + 6, visibleWidth('no budget — set one'))
  const whoseBudget = Math.min(14, Math.max(8, Math.floor(inner / 5)))
  const spentW = Math.min(28, Math.max(8, inner - 1 - whoseBudget - SPEND_GAP - verdictW))
  for (const budget of budgets) {
    const line = row().space().text(padTo(budget.project, whoseBudget)).space(SPEND_GAP)
    const limit = budget.budget?.usd_per_day
    const spent = limit
      ? `${money(budget.usd)} of ${money(limit)} a day`
      : budget.budget?.tokens_per_day
        ? `${tokenCount(budget.tokens, false)} of ${tokenCount(budget.budget.tokens_per_day, false)} a day`
        : money(budget.usd)
    line.text(padTo(spent, spentW))
    if (budget.share !== null) {
      const tone =
        budget.verdict === 'over' ? skin.bad : budget.verdict === 'warn' ? skin.waiting : skin.done
      line
        .meter(Math.min(1, budget.share), bar, tone)
        .space()
        .text(`${Math.round(budget.share * 100)}%`, skin.hint)
    } else {
      line
        .text('no budget — ', skin.hint)
        .text('set one', skin.link, { kind: 'action', name: 'budgets' })
    }
    rows.push(line.build())
  }

  // The table is the window's own scroll area, so the wheel, the bar and the
  // arrows are the one move the rest of Tade makes. The totals and the tabs
  // that change them stay put above it, and Done stays put below.
  const drawn = column(
    {
      head,
      body: { lines: rows, width: inner, scroll: panel.scroll },
      foot: [
        blank(inner),
        new Row(inner, skin, ctx.pointer)
          .space()
          .text(cap('↑↓ reads · ←→ ranges · tab groups', inner - 12), skin.hint)
          .right((r) => r.button('Done', { kind: 'control', id: 'close' }, 'primary').space())
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  return box('Usage and money', drawn.rows, width, skin, { corner: 'esc' })
}

/**
 * The one line that stays put: what the range cost on the left, and the range
 * on the right as one quiet switch — the whole of what used to be three rows.
 *
 * Money first and only money, marked with who worked it out (`MADE_OF`), and a
 * figure nobody is charged never stands in it. Where the switch and the figure
 * do not both fit, the switch wraps under its own word rather than running off
 * the edge, because a range past the edge is one nobody can reach.
 */
function rangeLines(
  row: () => Row,
  skin: Skin,
  panel: SpendPanel,
  view: PanelContext['spend'],
  inner: number,
): Line[] {
  const said = view ? cost(view.priced, view.usd) : '—'
  const madeOf = view && view.priced !== 'none' ? MADE_OF[view.priced] : ''
  const switchW = SPEND_WINDOWS.reduce((sum, one) => sum + visibleWidth(one.label) + 4, 0)
  const figureW = 1 + visibleWidth(said) + (madeOf ? 1 + visibleWidth(madeOf) : 0) + 2
  if (figureW + switchW <= inner) {
    const line = row().space().text(said, skin.you)
    if (madeOf) line.space().text(madeOf, skin.hint)
    line.right((r) => {
      for (const one of SPEND_WINDOWS) {
        r.tab(one.label, { kind: 'control', id: `window:${one.id}` }, panel.window === one.id)
      }
    })
    return [line.build()]
  }
  const top = row().space().text(said, skin.you)
  if (madeOf) top.space().text(madeOf, skin.hint)
  return [top.build(), ...tabRow(row, skin, 'for', SPEND_WINDOWS, panel.window, 'window', inner)]
}

/**
 * The big figures: each a bold number with a quiet word under it, side by
 * side, as many to a row as fit. Only figures the journal has — a tile with
 * nothing behind it is left out rather than drawn as nought.
 */
function tileLines(row: () => Row, skin: Skin, view: SpendView, inner: number): Line[] {
  const tiles = tilesOf(view, skin)
  const room = inner - 1
  // Each as wide as what it says and a gap, packed a row at a time, and what
  // is left of a row shared out between the tiles on it so they spread across
  // the page rather than huddle at the left of it.
  const natural = tiles.map(
    (tile) =>
      Math.max(visibleWidth(tile.figure), visibleWidth(tile.word), visibleWidth(tile.more ?? '')) +
      TILE_GAP,
  )
  const lines: Line[] = []
  let at = 0
  while (at < tiles.length) {
    let used = 0
    let end = at
    while (end < tiles.length && (end === at || used + (natural[end] ?? 0) <= room)) {
      used += natural[end] ?? 0
      end++
    }
    const some = tiles.slice(at, end)
    const extra = end < tiles.length || some.length > 1 ? Math.max(0, room - used) : 0
    const share = some.length > 0 ? Math.floor(extra / some.length) : 0
    const big = row().space()
    const words = row().space()
    const more = row().space()
    some.forEach((tile, i) => {
      const w = Math.min(room, (natural[at + i] ?? 0) + share)
      big.text(padTo(tile.figure, w), tile.tone ?? skin.you)
      words.text(padTo(tile.word, w), skin.hint)
      more.text(padTo(tile.more ?? '', w), skin.hint)
    })
    lines.push(big.build(), words.build())
    if (some.some((tile) => tile.more)) lines.push(more.build())
    if (end < tiles.length) lines.push(blank(inner))
    at = end
  }
  return lines
}

/** One tile: the figure, its word, and at most one more quiet line. */
interface Tile {
  figure: string
  word: string
  more?: string
  tone?: (text: string) => string
}

/**
 * Which tiles there are: tokens and how many came from cache, how long the
 * agents worked, what you said to them, the agents, the commits and what they
 * changed. A count of nothing is left out; what it would all have cost at
 * list is a figure of a different kind, and has a card of its own lower down.
 */
export function tilesOf(view: SpendView, skin: Skin): Tile[] {
  const tiles: Tile[] = []
  const cache = view.split.fromCache
  tiles.push({
    figure: tokenCount(view.tokens, false),
    word: 'tokens',
    ...(cache !== null ? { more: `${percent(cache)} from cache` } : {}),
  })
  const ran = view.runtime
  if (ran.runs > 0) {
    const worked = workedOf(ran)
    tiles.push({
      figure:
        worked === 'unrecorded'
          ? duration(ran.ms)
          : `${worked === 'partly' ? '≥' : ''}${duration(ran.workingMs)}`,
      word: worked === 'unrecorded' ? 'agents open' : 'agents working',
      // `over 3 runs` goes with the figure it qualifies and is never dropped:
      // twenty agents over an afternoon each ran for the whole of it.
      more: `${duration(ran.ms)} open · ${ran.runs} ${ran.runs === 1 ? 'run' : 'runs'}`,
      ...(ran.running ? { tone: skin.busy } : {}),
    })
  }
  const did = view.activity
  if (did.messages > 0) tiles.push({ figure: grouped(did.messages), word: 'you said' })
  if (did.agents > 0) {
    tiles.push({
      figure: grouped(did.agents),
      word: did.agents === 1 ? 'agent' : 'agents',
      more: `${grouped(did.turns)} ${did.turns === 1 ? 'turn' : 'turns'}`,
    })
  }
  if (did.commits > 0) {
    tiles.push({
      figure: grouped(did.commits),
      word: did.commits === 1 ? 'commit' : 'commits',
      more: `+${compact(did.added)} −${compact(did.removed)}`,
    })
  }
  return tiles
}

/**
 * Tokens per day — or per hour, for a range inside one day — as a chart of
 * block characters, eight steps to a cell and as many cells high as
 * `CHART_ROWS`, the biggest bar labelled with its figure and every bar with
 * its day under it.
 *
 * A day is a column three cells wide where they fit, and narrower where they
 * do not: `30 days` is thirty columns. Past that a bar is a run of days added
 * together, so the chart always fits and never scrolls sideways.
 */
function chartLines(row: () => Row, skin: Skin, view: SpendView, inner: number): Line[] {
  const hourly = view.hours.length > 0 && view.hours.length <= 24
  const bars = hourly ? view.hours : view.days
  const title = hourly ? 'TOKENS PER HOUR' : 'TOKENS PER DAY'
  const lines: Line[] = [row().space().text(title, skin.label).build()]
  if (bars.length === 0) return lines
  let axis = 7
  let shown: ReturnType<typeof groupBars> = []
  let most = 0
  let largest = ''
  // A wider label leaves less room, which can group more days together and
  // widen the biggest figure again. Settle both before drawing so the axis
  // fits the biggest grouped figure.
  for (;;) {
    const room = inner - 2 - axis
    shown = groupBars(bars, Math.max(1, Math.floor(room / 2)))
    most = Math.max(0, ...shown.map((one) => one.tokens))
    largest = tokenCount(most, false)
    const wide = Math.max(7, visibleWidth(largest))
    if (wide === axis) break
    axis = wide
  }
  const room = inner - 2 - axis
  const cell = Math.max(1, Math.min(7, Math.floor(room / shown.length) - 1))
  const levels = shown.map((one) => (most > 0 ? (one.tokens / most) * CHART_ROWS * 8 : 0))
  // Each bar's figure over it, where every one fits in its column with a gap;
  // the axis says the biggest either way.
  const figures = shown.map((one) => (one.tokens > 0 ? tokenCount(one.tokens, false) : ''))
  if (figures.every((one) => visibleWidth(one) <= cell)) {
    const over = row().space(axis + 1)
    for (const figure of figures) over.text(padTo(figure, cell + 1), skin.hint)
    lines.push(over.build())
  }
  for (let line = CHART_ROWS - 1; line >= 0; line--) {
    // A top label that fills the column uses its leading cell too. Every row
    // still has `axis` cells before the gap, so all the bars start together.
    const lead = line === CHART_ROWS - 1 && visibleWidth(largest) === axis ? 0 : 1
    const label = axis - lead
    const drawn = row().space(lead)
    drawn.text(
      line === CHART_ROWS - 1
        ? largest.padStart(label)
        : line === 0
          ? '0'.padStart(label)
          : ' '.repeat(label),
      skin.hint,
    )
    drawn.space()
    for (const level of levels) {
      const eighths = Math.max(0, Math.min(8, Math.round(level - line * 8)))
      // A bar that used anything at all is at least a sliver, never a blank
      // that reads as a span nothing ran in.
      const step = line === 0 && level > 0 && eighths === 0 ? 1 : eighths
      drawn.text((STEPS[step] ?? ' ').repeat(cell), skin.busy).space()
    }
    lines.push(drawn.build())
  }
  // What each bar is, under it: its day, or its hour — as many as fit with a
  // clear column between them, so two never run together into one word.
  const under = row().space(axis + 1)
  let used = 0
  shown.forEach((one, at) => {
    const word = hourly ? hourOf(one.at) : cell >= 6 ? dayOf(one.at) : dateOf(one.at)
    const from = at * (cell + 1)
    if (from < used) return
    under.space(from - used).text(word, skin.hint)
    used = from + visibleWidth(word) + 1
    under.space(1)
  })
  lines.push(under.build())
  return lines
}

/** Eight steps of a cell, empty first. */
const STEPS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
/** How many cells high the chart is. */
const CHART_ROWS = 5

/** Bars added together a run at a time, so there are no more than `most`. */
function groupBars(
  bars: readonly { at: number; tokens: number }[],
  most: number,
): { at: number; tokens: number }[] {
  if (bars.length <= most) return [...bars]
  const size = Math.ceil(bars.length / most)
  const out: { at: number; tokens: number }[] = []
  for (let at = 0; at < bars.length; at += size) {
    const some = bars.slice(at, at + size)
    out.push({ at: some[0]?.at ?? 0, tokens: some.reduce((sum, one) => sum + one.tokens, 0) })
  }
  return out
}

/**
 * Where it went, ranked: a line saying which few held most of it, the
 * grouping as a switch beside its heading, then every row with its share as a
 * bar, its tokens, its percent and its cost.
 *
 * The cost is the money, or what a plan's turns would have cost at list where
 * there is no money — each marked and toned (`costCell`, `costTone`), because
 * a column of dollars that quietly mixes three claims is the one thing this
 * page may never draw.
 */
function rankingLines(
  row: () => Row,
  skin: Skin,
  panel: SpendPanel,
  view: PanelContext['spend'],
  ctx: PanelContext,
  inner: number,
): Line[] {
  const lines: Line[] = []
  const heading = `BY ${SPEND_HEADS[panel.by]}`
  const switchW = SPEND_BY.reduce((sum, one) => sum + visibleWidth(one.label) + 4, 0)
  if (1 + visibleWidth(heading) + 2 + switchW <= inner) {
    lines.push(
      row()
        .space()
        .text(heading, skin.label)
        .right((r) => {
          for (const one of SPEND_BY) {
            r.tab(one.label, { kind: 'control', id: `by:${one.id}` }, panel.by === one.id)
          }
        })
        .build(),
    )
  } else {
    lines.push(row().space().text(heading, skin.label).build())
    lines.push(...tabRow(row, skin, 'by', SPEND_BY, panel.by, 'by', inner))
  }
  const entries = [...(view?.rows ?? [])].sort(
    (a, b) => Number(b.kind === 'orchestrator') - Number(a.kind === 'orchestrator'),
  )
  if (!view || entries.length === 0) return lines
  if (view.led) {
    const names = view.led.labels
    const said =
      names.length === 1
        ? (names[0] ?? '')
        : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
    lines.push(
      row()
        .space(LEAD)
        .text(cap(`${said} — ${percent(view.led.share)} of tokens`, inner - LEAD - 1), skin.hint)
        .build(),
    )
  }
  const { name, model, meter } = spendColumns(inner, panel.by)
  // The bars are scaled to the biggest row, so it fills its bar and the rest
  // read against it; the percent beside each is its share of every token.
  const top = Math.max(0, ...entries.map((one) => one.share))
  for (const entry of entries) {
    const pane = ctx.panes.find((p) => p.task === entry.label)
    const mark =
      entry.kind === 'orchestrator'
        ? skin.brand('◆')
        : pane
          ? toneOf(pane, skin)(glyph(pane))
          : skin.hint('·')
    const label = pane && pane.project === ctx.project ? pane.name : entry.label
    const said = nameLines(label, name)
    lines.push(
      row()
        .space()
        .text(`${mark} `)
        .text(padTo(said[0] ?? '', name))
        .space(SPEND_GAP)
        .text(model > 0 ? padTo(entry.model ? shortModel(entry.model) : '', model) : '', skin.hint)
        .space(model > 0 ? SPEND_GAP : 0)
        .text(rankBar(top > 0 ? entry.share / top : 0, meter), skin.busy)
        .space(meter > 0 ? 1 : 0)
        .text(tokenCount(entry.tokens, false).padStart(TOKENS_W))
        .text(percent(entry.share).padStart(SHARE_W), skin.hint)
        .space()
        .text(
          working(entry.runtime).padStart(WORKING_W),
          entry.runtime?.running ? skin.busy : skin.hint,
        )
        .text(costCell(entry).padStart(COST_W), costTone(entry, skin))
        .build(),
    )
    for (const rest of said.slice(1)) lines.push(row().space(LEAD).text(padTo(rest, name)).build())
  }
  return lines
}

/**
 * A share as a bar in `cells`, an eighth of a cell at a time: a row that used
 * anything is at least a sliver, so nothing that ran reads as nothing.
 */
function rankBar(share: number, cells: number): string {
  if (cells <= 0) return ''
  const eighths = Math.round(Math.max(0, Math.min(1, share)) * cells * 8)
  const full = Math.floor(eighths / 8)
  const part = eighths % 8
  const bar = '█'.repeat(full) + (part > 0 ? (PARTS[part] ?? '') : '')
  const shown = bar === '' && share > 0 ? '▏' : bar
  return shown + ' '.repeat(Math.max(0, cells - visibleWidth(shown)))
}

/** A cell filled from the left, an eighth at a time. */
const PARTS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']

/**
 * The bottom two columns: the tokens by kind, with one stacked bar over the
 * four, and what the agents did — turns, the longest, the ones that failed or
 * were stopped, compactions and questions. Side by side where they fit, one
 * under the other where they do not.
 */
function splitAndAgents(row: () => Row, skin: Skin, view: SpendView, inner: number): Line[] {
  const half = Math.floor((inner - 3) / 2)
  const sideBySide = half >= 34
  const w = sideBySide ? half : inner - 1
  const left = splitLines(skin, view, w)
  const right = agentLines(skin, view, w)
  if (!sideBySide) {
    return [...left, '', ...right].map((one) => row().space().text(one).build())
  }
  const lines: Line[] = []
  for (let at = 0; at < Math.max(left.length, right.length); at++) {
    lines.push(
      row()
        .space()
        .text(padTo(left[at] ?? '', half))
        .space(2)
        .text(right[at] ?? '')
        .build(),
    )
  }
  return lines
}

/** The tokens by kind, as painted lines `width` wide. */
function splitLines(skin: Skin, view: SpendView, width: number): string[] {
  const split = view.split
  const kinds: [string, number, (text: string) => string][] = [
    ['read from cache', split.cacheRead, skin.busy],
    ['written to cache', split.cacheWrite, skin.waiting],
    ['output', split.output, skin.done],
    ['new input', split.input, skin.you],
  ]
  if (split.unsplit > 0) kinds.push(['not broken down', split.unsplit, skin.hint])
  const total = kinds.reduce((sum, one) => sum + one[1], 0)
  const lines = [skin.label('TOKENS')]
  if (total <= 0) return [...lines, skin.hint('none broken down')]
  // One bar for the four, each kind its share of it, every kind that has any
  // at least a cell, so a sliver of new input is still there to be seen.
  const cells = width
  const widths = kinds.map(([, n]) => (n > 0 ? Math.max(1, Math.round((n / total) * cells)) : 0))
  let over = widths.reduce((sum, one) => sum + one, 0) - cells
  while (over > 0) {
    const biggest = widths.indexOf(Math.max(...widths))
    widths[biggest] = (widths[biggest] ?? 0) - 1
    over--
  }
  lines.push(kinds.map(([, , tone], at) => tone('█'.repeat(widths[at] ?? 0))).join(''))
  for (const [word, n, tone] of kinds) {
    const figure = tokenCount(n, false)
    lines.push(
      `${tone('■')} ${padTo(word, Math.max(1, width - 2 - visibleWidth(figure)))}${figure}`,
    )
  }
  return [...lines, '', ...atListLines(skin, view, width)]
}

/**
 * Every turn in the range at list price, whoever paid: the figure people go to
 * `ccusage` for, said as what it is — `at list`, `not billed` — and never in a
 * total of money. A floor (`≥`) where some turns had no rate, and those tokens
 * said as tokens with no price, never as a nought.
 */
function atListLines(skin: Skin, view: SpendView, width: number): string[] {
  const lines: string[] = []
  if (view.listPrice !== 'none') {
    const figure = `${view.listPrice === 'partly' ? '≥' : ''}${MARK.listed}${money(view.usdAtList)}`
    const word = 'at list, not billed'
    lines.push(
      `${skin.hint(padTo(word, Math.max(1, width - visibleWidth(figure))))}${skin.you(figure)}`,
    )
  }
  const unrated = view.tokensAtListUnrated
  if (unrated > 0) lines.push(skin.hint(cap(`${tokenCount(unrated)} with no price`, width)))
  return lines
}

/** What the agents did, as painted lines `width` wide: a word, and its figure at the right. */
function agentLines(skin: Skin, view: SpendView, width: number): string[] {
  const did = view.activity
  const facts: [string, string][] = [['turns', grouped(did.turns)]]
  if (did.longestTurnMs !== null) facts.push(['longest turn', duration(did.longestTurnMs)])
  if (did.turns > 0) {
    facts.push([
      'failed turns',
      `${grouped(did.failedTurns)} · ${percent(did.failedTurns / did.turns)}`,
    ])
    facts.push(['stopped turns', grouped(did.stoppedTurns)])
  }
  facts.push(['compactions', grouped(did.compactions)])
  facts.push(['questions for you', grouped(did.questions)])
  return [
    skin.label('AGENTS'),
    ...facts.map(([word, figure]) => {
      const room = Math.max(1, width - visibleWidth(figure))
      return `${padTo(word, room)}${figure}`
    }),
  ]
}

/** A share as a percent: whole where it is big, one place where it is small, never `0%` for some. */
function percent(share: number): string {
  if (share <= 0) return '0%'
  const at = share * 100
  if (at >= 10) return `${Math.round(at)}%`
  if (at >= 0.1) return `${at.toFixed(1)}%`
  return '<0.1%'
}

/** A count with its thousands marked: `8,993`. */
function grouped(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}

/** A count in its largest unit: `1.12M`, `302k`. */
function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`
  return grouped(n)
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A bar's day: `Mon 21`. */
function dayOf(at: number): string {
  const date = new Date(at)
  return `${DAYS[date.getDay()] ?? ''} ${date.getDate()}`
}

/** A bar's day of the month alone, where its column has no room for the weekday: `21`. */
function dateOf(at: number): string {
  return String(new Date(at).getDate())
}

/** A bar's hour: `14`. */
function hourOf(at: number): string {
  return String(new Date(at).getHours()).padStart(2, '0')
}

/** The clear columns after a tile's longest line, so two tiles never read as one. */
const TILE_GAP = 3
/** `100%`, `0.61%`, `<0.1%` and a gap. */
const SHARE_W = 7

/**
 * As wide as the table wants, and never wider than the window it floats over.
 *
 * It wants seven more than it did, because it now says how long a model was
 * working beside how long its agent was open — two questions that were being
 * answered with one figure. Taken out of the columns instead, the table paid
 * for it twice over: the share meter is decoration and gives ground first, but
 * after that it comes out of the name, and a name is the one column here that
 * cannot be abbreviated without lying.
 */
export const SPEND_WIDTH = 91

/** A space, the state mark, and the space after it: where every name starts. */
const LEAD = 3
/** The clear column between one column and the next. Never zero: that was the bug. */
const SPEND_GAP = 2
const TOKENS_W = 6
/**
 * How long a model was working, on each row: the one time that pairs with the
 * money beside it. How long the agents were *open* is the other question, and
 * is said once, in the time tile, beside this one — `2h 5m open · 3 runs`.
 *
 * Wide enough for the mark: `≥9h 40m` is what a figure made of some runs that
 * could say and some that could not looks like, and a floor drawn as though it
 * were a total is the one thing these columns may not do.
 */
const WORKING_W = 8
/** Room for the figure and the mark that says who priced it. */
const COST_W = 9

/** What the first column is, in the words of the facet it is grouped by. */
const SPEND_HEADS: Readonly<Record<SpendBy, string>> = {
  agent: 'AGENT',
  project: 'PROJECT',
  model: 'MODEL',
  harness: 'HARNESS',
  account: 'SIGN-IN',
  provider: 'PROVIDER',
}

/**
 * How the table's width is divided, given the room there is.
 *
 * The fixed columns are figures and take what a figure takes. Everything left
 * over is the name's, except the share meter, which is decoration and gives
 * ground first — it is the one column that says nothing a number beside it
 * does not already say.
 */
export function spendColumns(
  inner: number,
  by: SpendBy,
): { name: number; model: number; meter: number } {
  const figures = LEAD + SPEND_GAP + TOKENS_W + SHARE_W + 1 + WORKING_W + COST_W + 1
  const room = inner - figures
  const bars = [20, 14, 8, 0].filter((cells) => cells === 0 || room - cells - 1 >= MIN_NAME)
  // The model column is worth its width in the Agent view — and only while a
  // name of `NAME_BESIDE_MODEL` is still left beside it, the bar giving ground
  // first: it is the one column that says nothing the percent beside it does
  // not, and a name is the one thing here that cannot be cut without lying.
  const want = inner >= 82 ? 16 : inner >= 66 ? 12 : 10
  let agent: { name: number; model: number; meter: number } | null = null
  for (const meter of bars) {
    const name = room - want - SPEND_GAP - meter - (meter > 0 ? 1 : 0)
    if (name >= NAME_BESIDE_MODEL) {
      agent = { name, model: want, meter }
      break
    }
  }
  if (by === 'agent' && agent) return agent
  // Every other view gives the name at least what the Agent view does — the
  // model column's room is the name's here — and the bar whatever is left.
  const least = Math.max(NAME_BESIDE_MODEL, agent?.name ?? 0)
  const meter = bars.find((cells) => room - cells - 1 >= least) ?? bars.at(-1) ?? 0
  return { name: Math.max(4, room - meter - (meter > 0 ? 1 : 0)), model: 0, meter }
}

/**
 * A sign-in's name over the lines it needs: whole where it fits, and past that
 * its harness on one line and its account on the next, because the account is
 * what tells two of one harness's sign-ins apart and the harness is not.
 */
export function signInLines(label: string, width: number): string[] {
  if (visibleWidth(label) <= width) return [label]
  const at = label.indexOf(' ')
  if (at === -1) return nameLines(label, width)
  return [...nameLines(label.slice(0, at), width), ...nameLines(label.slice(at + 1), width)]
}

/** Below this a name is not a name, so the column beside it gives way instead. */
const MIN_NAME = 10
/** The name the Agent view keeps beside its model column: `checkout/stripe-v15` whole. */
const NAME_BESIDE_MODEL = 20

/**
 * A name over the lines it needs.
 *
 * Two lines, because twice a column holds every model id and task name there
 * is, and the last of them ellipsised — a name cut without saying so is a name
 * a person misreads rather than looks up.
 */
export function nameLines(label: string, width: number): string[] {
  const lines = wrapTo(label, width, 2)
  return lines.length === 0 ? [cap(label, width)] : lines
}

/**
 * How long a model worked, in a cell: the figure, a floor where only some of
 * the runs behind it could say, and `—` where there is nothing to say at all.
 *
 * `—` is what this page already draws for money nobody reported, and it means
 * the same thing here — nothing to show — whether that is because the run took
 * no turns or because it began before Tade wrote turn beginnings down. Which
 * of the two it is, is the head's to say, and it says it.
 */
function working(ran: Runtime | null): string {
  if (!ran || workedOf(ran) === 'unrecorded' || ran.workingMs <= 0) return '—'
  return `${workedOf(ran) === 'partly' ? '≥' : ''}${duration(ran.workingMs)}`
}

/**
 * What a total is made of, in the word its mark is short for.
 *
 * Under the figure rather than beside it: the head has no columns to spare,
 * and a word one line lower is read every time. A bill needs no word — a
 * figure with no mark on it is the plain answer to what something cost.
 */
const MADE_OF: Readonly<Record<Priced, string>> = {
  exact: 'billed',
  estimate: 'estimated',
  listed: 'list prices',
  mixed: 'mixed',
  none: '',
}

/**
 * What a plan's turns would have cost at the published rate, and the word that
 * says it is not a bill. Empty where there is nothing to say.
 *
 * `at list` is the whole of the explanation, and it is the word `MADE_OF`
 * already uses for a rate taken off a provider's page — the difference being
 * that there somebody is billed and here nobody is, which is why this figure
 * appears only where the page is not money: under the total, beside the plan's
 * own bars. A floor (`≥`) where some of a plan's turns ran on a model no rate
 * knows, which is the mark the working column uses for the same reason.
 */
function atList(of: { usdOnPlan: number; onPlan: OnPlan }): string {
  if (of.onPlan === 'none') return ''
  return `${of.onPlan === 'partly' ? '≥' : ''}${MARK.listed}${money(of.usdOnPlan)} at list`
}

/**
 * A figure of money, and the one character that says who worked it out.
 *
 * Three kinds and three marks, because they are three different claims: no
 * mark is what somebody was charged, `~` is the harness's own guess at it, and
 * `≈` is Tade's, off the published rate for the model in `prices.ts`. A column
 * that mixed them without saying is the one thing this page may never draw.
 *
 * `—` where no money was reported and none could be worked out, never `$0.00`:
 * a plan pays a flat fee and has no price per turn, and drawing that as
 * nothing spent reads as free. What it used up is the plan's windows, in their
 * own list below.
 */
function cost(priced: Priced, usd: number): string {
  if (priced === 'none') return '—'
  return `${MARK[priced]}${money(usd)}`
}

/**
 * What one row's COST cell says: the money, or — where there is none and a
 * plan paid for the work — what those turns would have cost at list price.
 *
 * Money first and always, because money is what the column is for. The second
 * figure is the one this page used to draw as `—` on rows where an agent had
 * worked all morning, with the total of it on a caveat line above the table
 * that nobody could attribute to an agent by eye. It is the same arithmetic
 * `usdListed` is, off the same table of rates, so it carries the same `≈`; the
 * difference is that nobody is billed it, which is what `costTone` says and
 * what keeps it out of every total on this page.
 *
 * `≥` where some of those turns ran on a model no rate knows — a floor drawn
 * as a floor, the way the working column already does it.
 */
function costCell(row: { priced: Priced; usd: number; usdOnPlan: number; onPlan: OnPlan }): string {
  if (row.priced !== 'none') return cost(row.priced, row.usd)
  if (row.onPlan === 'none') return '—'
  return `${row.onPlan === 'partly' ? '≥' : ''}${MARK.listed}${money(row.usdOnPlan)}`
}

/**
 * How loudly a cost is said: a bill plainly, a figure somebody worked out
 * quietly, and one nobody is charged quieter still.
 *
 * Three steps for three claims, because the mark alone cannot separate the
 * last two — `≈` is Tade's arithmetic either way, and whether there is a bill
 * behind it is the whole difference. The plain skin keeps the marks and loses
 * the steps, which is why the figure is never the only thing that says which
 * it is: the PLAN list below names every sign-in a plan pays for.
 */
function costTone(
  row: { priced: Priced; usdOnPlan: number; onPlan: OnPlan },
  skin: Skin,
): ((text: string) => string) | undefined {
  if (row.priced === 'exact') return undefined
  if (row.priced === 'none' && row.onPlan !== 'none') return skin.chrome
  return skin.hint
}

const MARK = MONEY_MARK

function toneOf(pane: AgentPane, skin: Skin): (text: string) => string {
  return skin[MARK_TONES[markOf(pane)]]
}

function money(usd: number): string {
  return usd >= 100 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`
}

function tokenCount(count: number, unit = true): string {
  const suffix = unit ? ' tokens' : ''
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M${suffix}`
  if (count >= 1_000) return `${Math.round(count / 1_000)}k${suffix}`
  return `${count}${suffix}`
}

function shortModel(model: string): string {
  return model.split('/').at(-1) ?? model
}

/** Whether a sign-in has anything to draw for its windows: a share, or a window that started over. */
function says(standing: PlanRow): boolean {
  return standing.windows.length > 0 || (standing.reset?.length ?? 0) > 0
}

/**
 * When a sign-in's reading was said, in the words beside its first window:
 * `said 3h 0m ago` where its harness holds it, `recalled 3h ago` where it
 * was read back out of the journal — never as fresh. Empty where nothing is
 * known of when.
 */
function saidWhen(standing: PlanRow): string {
  if (standing.saidAgo === null) return ''
  if (!standing.remembered) return `said ${duration(standing.saidAgo)} ago`
  // To the hour rather than the minute: a reading nobody has added to since is
  // read for how old it is. `recalled` rather than `remembered`, which is a
  // column wider than the room the at-list figure after it leaves at 91.
  return `recalled ${roughly(standing.saidAgo)} ago`
}

/** How long, in its largest unit alone: `40m`, `3h`, `2d`. */
function roughly(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}
