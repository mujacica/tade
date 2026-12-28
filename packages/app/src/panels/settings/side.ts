import type { SettingGroup } from '@tade/core'
import {
  cardOf,
  cardSaid,
  changedHere,
  changedRows,
  projectsDiffering,
  type SettingsGroupFilled,
} from '@tade/core/pure'
import { sameTarget } from '../../hits.ts'
import { Row } from '../../ui.ts'
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { type Line, listRow, searchRow } from '../frame.ts'
import { pagesOf, sideOf, TADE_ITSELF } from './page.ts'
import { PROJECTS, scopesOf } from './scopes.ts'
import type { SettingsPanel } from './state.ts'

// The side of the Settings page (settings redesign §4, `mockups/tui.html`):
// the search box, the Changed filter, the five groups each with one line of
// what it says now, and Tade itself as a link row under a rule at the bottom.

/** What the side draws, and where the group the keyboard is on is, so the side keeps it in view. */
export interface SideDrawn {
  head: Line[]
  lines: Line[]
  chosen: { from: number; to: number } | null
}

/**
 * The line under a group's name: what the group says now, in a few words —
 * its card, said short. Projects says how many differ from the machine;
 * Tade itself, what is under it.
 */
export function sideSummary(page: SettingsGroupFilled, groups: readonly SettingGroup[]): string {
  if (page.id === 'projects') {
    const differ = projectsDiffering(groups)
    const scopes = scopesOf(PROJECTS, groups).length
    if (scopes === 0) return 'none open'
    return differ === 0 ? `${scopes} open` : `${differ} differ from machine`
  }
  if (page.id === 'project-groups') {
    const names = page.sections.flatMap((one) => one.scoped?.scopes ?? []).map((one) => one.title)
    return names.length === 0 ? 'none yet' : names.join(' · ')
  }
  if (page.id === TADE_ITSELF) return 'telemetry · extensions · updates · keys'
  return cardOf(page)
    .slice(0, 2)
    .map((line) => cardSaid(line))
    .join(' · ')
}

/** Whether anything on a page is not at its default: the ● beside its name. */
function changedIn(page: SettingsGroupFilled): number {
  return page.sections.reduce(
    (n, one) => n + one.settings.filter((row) => changedHere(row)).length,
    0,
  )
}

export function drawSide(panel: SettingsPanel, ctx: PanelContext, names: number): SideDrawn {
  const { skin, pointer } = ctx
  const pages = pagesOf(ctx.settings)
  const head: Line[] = [
    searchRow(names, ctx, {
      text: panel.search,
      says: 'find a setting…',
      caret: panel.focus === 'search',
    }),
  ]
  // The filter: every row not at its default, wherever it is (`c`).
  const changed = changedRows(pages).length
  const filter = { kind: 'control' as const, id: 'changed' }
  head.push(
    new Row(names, skin, pointer)
      .space()
      .check(panel.changed, 'Changed only', filter)
      .right((r) => r.text(String(changed), changed > 0 ? skin.done : skin.hint).space())
      .build(),
  )
  const lines: Line[] = []
  let chosen: { from: number; to: number } | null = null
  const side = panel.search === '' && !panel.changed ? sideOf(panel.category) : null
  for (const page of pages) {
    const link = page.link === true
    if (link) {
      // Tade's own business, under a rule: a link rather than a sixth question.
      lines.push(
        new Row(names, skin)
          .space()
          .text('┄'.repeat(Math.max(0, names - 3)), skin.chrome)
          .build(),
      )
    }
    const on = side === page.id
    const target = { kind: 'control' as const, id: `category:${page.id}` }
    const pointed = sameTarget(pointer.hover, target)
    const title = new Row(names, skin, pointer)
      .marker(on, target)
      .space()
      .text(
        cap(page.title, names - 6),
        on ? skin.you : pointed ? skin.link : (text) => text,
        target,
      )
    const count = changedIn(page)
    const differ = page.id === 'projects' ? projectsDiffering(ctx.settings) : 0
    // What could move forward, beside Tade itself, which Updates is under:
    // only what was asked about counts, so nothing before anybody asked.
    const behind =
      page.id === TADE_ITSELF && ctx.updates
        ? ctx.updates.programs.filter((one) => one.behind).length + (ctx.updates.tade.newer ? 1 : 0)
        : 0
    const warned = page.id === 'projects' && ctx.budgetWarnings > 0
    if (count > 0 || warned || behind > 0) {
      title.right((r) => {
        // A budget nearly spent is what is about to stop work: said first.
        if (warned) r.text(`▲ ${ctx.budgetWarnings}`, skin.waiting).space()
        else if (behind > 0) r.text(`● ${behind}`, skin.waiting).space()
        else if (count > 0) r.text(differ > 0 ? `● ${differ}` : '●', skin.done).space()
      })
    }
    const said = sideSummary(page, ctx.settings)
    const under = new Row(names, skin, pointer)
      .marker(on, target)
      .space(3)
      .text(cap(said, names - 5), skin.hint, target)
    const from = lines.length
    const [first, second] = listRow(title.build(), { width: names, target, on, pointed }, skin)
    const [summary] = listRow(under.build(), { width: names, target, on, pointed }, skin)
    if (first) lines.push(first)
    if (summary) lines.push(summary)
    // The blank row that is still this group, so it is as tall as it is clickable.
    if (second) lines.push(second)
    if (on) chosen = { from, to: lines.length - 1 }
  }
  return { head, lines, chosen }
}
