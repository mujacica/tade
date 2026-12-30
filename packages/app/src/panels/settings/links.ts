import { Row } from '../../ui.ts'
import { cap, pad } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import type { Line } from '../frame.ts'

// A project's links on Settings › Projects, as away's project page lists them (`project-cards.js`):
// each account it may run on with the model and thinking the link names and the work it is for,
// Change and Remove; then each account it could link, with Add or why not. What a press would do
// is the machine's words, read first and confirmed (`wire/project-links.ts`), never this page's.
//
// Drawn under the project's `Shown as` row, so it sits with the project's own identity rather than
// among settings, and only for a project the page is on.

/** One link, as its page draws it (`ProjectCard.work[].rows`), and what it is for. */
export interface LinkShown {
  /** Its place among the project's links, from 1: which one a change is of. */
  row: number
  /** The account by name; `default` for the own sign-in. */
  account: string
  model: string
  thinking: string
  /** The kinds of work it is for, in words: `every kind of work`, `heavy work`. */
  work: string
  /** Why its account is none this project may use now, or empty. */
  off: string
}

/** What the block draws for one project. */
export interface LinksShown {
  project: string
  links: readonly LinkShown[]
  /** Accounts it does not link, each with why it may not, or empty where it may. */
  offers: readonly { account: string; off: string }[]
}

/** How wide an account's name is drawn, so what each link says starts in one column. */
const NAME = 16

/** The row under which the links are drawn: the project's name on screen. */
export const isShownAs = (path: string): string | null =>
  /^projects\.([a-z0-9][a-z0-9-]*)\.title$/.exec(path)?.[1] ?? null

/** A press on the block: `link-change:<project>:<row>`, `link-remove:…`, `link-add:<project>:<account>`. */
export const LINK_PRESS = /^link-(change|remove|add):([a-z0-9][a-z0-9-]*):(.+)$/

export function linksLines(shown: LinksShown, ctx: PanelContext, width: number): Line[] {
  const { skin } = ctx
  const row = (indent: number) => new Row(width, skin, ctx.pointer).space(indent)
  const out: Line[] = [row(1).text('Links', skin.label).build()]
  if (shown.links.length === 0)
    out.push(
      row(3)
        .text(cap('None: it runs on every account no project links.', width - 4), skin.hint)
        .build(),
    )
  const only = shown.links.length === 1
  for (const one of shown.links) {
    const said = [one.model || 'any model', ...(one.thinking ? [`thinking ${one.thinking}`] : [])]
    const name = one.account === 'default' ? 'your own sign-in' : one.account
    const line = row(3)
      .text(pad(cap(name, NAME), NAME), skin.you)
      .space(2)
    // The presses take about 22 columns on the right.
    line.text(cap(`${said.join(' · ')} · ${one.work}`, Math.max(8, width - NAME - 30)), skin.hint)
    line.right((r) => {
      r.button('Change', { kind: 'control', id: `link-change:${shown.project}:${one.row}` })
      r.space()
      // Its only account stays: removing it would let the project run anywhere.
      if (only) r.text('its only one', skin.hint)
      else
        r.button(
          'Remove',
          { kind: 'control', id: `link-remove:${shown.project}:${one.row}` },
          'danger',
        )
      return r.space()
    })
    out.push(line.build())
    if (one.off !== '')
      out.push(
        row(5)
          .text(cap(one.off, width - 6), skin.waiting)
          .build(),
      )
  }
  if (shown.offers.length > 0) {
    out.push(row(1).text('Add an account', skin.label).build())
    for (const one of shown.offers) {
      const line = row(3).text(pad(cap(one.account, NAME), NAME), one.off ? skin.hint : skin.you)
      if (one.off) line.space(2).text(cap(one.off, Math.max(8, width - NAME - 8)), skin.hint)
      else
        line.right((r) =>
          r
            .button('Add', { kind: 'control', id: `link-add:${shown.project}:${one.account}` })
            .space(),
        )
      out.push(line.build())
    }
  }
  return out
}
