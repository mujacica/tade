// The sections the extensions keep down the window's side — dependencies, Sentry issues, reviews —
// in the side's Project group, reviews first and the rest under Git, each as the window's side
// draws one (`view/sidebar.ts`'s `listSections`): a heading per section with how many rows it holds here, and each row two lines,
// what it is called with the marks of what it *is*, and under it the figures it *counts*. A row
// opens its link on the web, as ↗ on the window's row does. A section with no row in this project
// has no heading, and one that could not be read says so, quietly, as of when it last answered.
//
// Read from `/api/lists?project=` — the very answer a device's `tade/1` `lists` read gets — the
// first time the side shows a project, and again at most every `LISTS_MS` while it does: never on
// the first visit, and never on a beat of its own.

import { el, into, keyed, textIn } from '../dom.js'
import { agoSaid } from './words.js'

/** How often a shown side reads them again: the window asks its extensions every few seconds, and they poll slower. */
const LISTS_MS = 30_000

/** Reviews head the Project group; every other extension's section ends it. */
const isReview = (one) => one.id.startsWith('review.')
/** The mark beside a section's word. */
const glyphOf = (id) =>
  id.startsWith('review.') ? 'eye' : id.startsWith('sentry.') ? 'alert' : 'package'

/** A section's word as the side writes one: an extension names its list in capitals. */
const wordOf = (title) =>
  /^[A-Z]+$/.test(title) ? `${title[0]}${title.slice(1).toLowerCase()}` : title

/** The sections' places in the side's Project group, filled as they are read. */
export function sideLists(ctx, fold) {
  const node = el('div', { class: 'side-lists' })
  const reviews = el('div', { class: 'side-lists' })
  let project = null
  let at = 0
  let asking = false
  let sections = []
  const folds = new Map()

  async function read() {
    if (asking || project === null) return
    asking = true
    at = Date.now()
    const asked = project
    try {
      const answer = await ctx.ask('GET', `/api/lists?project=${encodeURIComponent(asked)}`)
      if (asked !== project) return
      sections =
        answer.status === 200 && Array.isArray(answer.body?.sections) ? answer.body.sections : []
      draw()
    } finally {
      asking = false
    }
  }

  function draw() {
    drawIn(
      reviews,
      sections.filter((one) => isReview(one)),
    )
    drawIn(
      node,
      sections.filter((one) => !isReview(one)),
    )
  }

  function drawIn(at, shown) {
    keyed(
      at,
      shown,
      (one) => one.id,
      (one) => {
        const part = fold(wordOf(one.title), false, `list:${one.id}`, glyphOf(one.id))
        part.node.dataset.section = `list:${one.id}`
        const problem = el('p', { class: 'sb-none sl-problem' })
        const list = el('ul', { class: 'sl-rows' })
        into(part.body, problem, list)
        folds.set(one.id, { part, problem, list })
        return part.node
      },
      (_node, one) => {
        const held = folds.get(one.id)
        if (held === undefined) return
        // What is in it here: a count of none is not drawn (Amir). Closed, it says its first.
        held.part.count(
          one.rows.length + one.more,
          one.problem === null ? (one.rows[0]?.title ?? '') : 'Could not be read',
          { need: one.problem !== null },
        )
        const why =
          one.problem === null
            ? ''
            : one.goodAt === undefined
              ? one.problem
              : `as of ${agoSaid(one.goodAt, Date.now())}: ${one.problem}`
        textIn(held.problem, why)
        held.problem.hidden = why === ''
        rowsIn(held.list, one.rows)
      },
    )
  }

  return {
    node,
    /** Where the reviews are drawn, which is before the rest of the project's own. */
    reviews,
    /** The project the side shows now: read for it at once, and then at most every `LISTS_MS`. */
    update(shown) {
      if (shown !== project) {
        project = shown
        sections = []
        draw()
        void read()
        return
      }
      if (Date.now() - at > LISTS_MS) void read()
    },
  }
}

/** Each row as two lines: label, title and marks; then its figures and since when, at its link. */
function rowsIn(list, rows) {
  keyed(
    list,
    rows,
    (one) => one.id,
    () => {
      const link = el('a', {
        class: 'sl-row',
        attrs: { target: '_blank', rel: 'noopener noreferrer' },
      })
      into(
        link,
        into(
          el('span', { class: 'sl-top' }),
          el('span', { class: 'sl-label' }),
          el('span', { class: 'sl-title' }),
          el('span', { class: 'sl-marks' }),
        ),
        into(
          el('span', { class: 'sl-under' }),
          el('span', { class: 'sl-figures' }),
          el('span', { class: 'sl-age' }),
        ),
      )
      return into(el('li'), link)
    },
    (item, one) => {
      const link = item.firstChild
      const [top, under] = link.children
      const [label, title, marks] = top.children
      const [figures, age] = under.children
      textIn(label, one.label ?? '')
      textIn(title, one.title)
      marksIn(marks, one.marks ?? [])
      marksIn(figures, one.figures ?? [])
      textIn(
        age,
        one.age ? `${agoSaid(one.age.since, Date.now())} ${one.age.says}` : (one.note ?? ''),
      )
      under.hidden = (one.figures ?? []).length === 0 && !one.age && !one.note
      // Only `https`, as every link out of the page.
      const url = one.links?.[0]?.url ?? ''
      if (/^https:\/\//.test(url)) link.setAttribute('href', url)
      else link.removeAttribute('href')
      link.title = one.links?.[0]?.title ?? one.title
    },
  )
}

function marksIn(node, marks) {
  node.replaceChildren(
    ...marks.map((one) =>
      el('span', { class: `sl-mark${one.tone ? ` is-${one.tone}` : ''}`, text: one.text }),
    ),
  )
}
