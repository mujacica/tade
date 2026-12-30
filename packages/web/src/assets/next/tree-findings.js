// What the automatic review (Jev) raised about a change, read only: each question,
// what its agent answered, and the verdict. An answer is the agent's to give and
// a verdict somebody else's, so nothing here answers or judges one; the one press
// copies its address. No probability is drawn: it is not a reason.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button, linkButton, markIn, markOf } from './make.js'
import { HOME, pathOf, treePlace } from './place.js'
import { answerSaid, listReader, raisedSaid, readingSaid, verdictSaid } from './trees.js'

/** A finding's mark: it waits for nobody here, so it is never the colour of something to do. */
const groupOf = (one) =>
  one.verdict?.was === 'confirmed' && one.stands
    ? 'fail'
    : one.verdict !== null || !one.stands
      ? 'done'
      : 'idle'

/** `whole` is where a task's are drawn with the way to its whole project's. */
export function findingsPart(ctx, whole = true) {
  // The one an address named after its `#` (`/f/<key>`), shown once.
  const linked = globalThis.location?.hash.slice(1)
  const node = el('section', { class: 'findings' })
  const reader = listReader(ctx, 'findings', 'findings', () => ctx.paint())
  const title = el('h3', { text: 'Automatic review' })
  const lines = el('div', { class: 'findings-said', attrs: { role: 'status' } })
  const list = el('ul', { class: 'cks' })
  const more = button('', { does: () => reader.more(reader.held()?.findings.length ?? 0) })
  const again = button('Try again', { does: () => reader.again() })
  const all = el('a', { class: 'more', text: 'Everything raised in this project' })
  into(node, title, lines, again, list, more, all)

  return {
    node,
    close: () => reader.close(),
    update({ tree, now }) {
      reader.open(tree)
      reader.fresh(now)
      const page = reader.held()
      const said =
        page === null
          ? [reader.failed() ? 'The machine did not answer.' : 'Loading…']
          : readingSaid(page, tree, now)
      keyed(
        lines,
        said,
        (words) => words,
        () => el('p'),
        (line, words) => {
          textIn(line, words)
          classOn(line, 'ld-s', words === 'Loading…')
        },
      )
      again.hidden = !reader.failed()
      const rows = page?.findings ?? []
      keyed(
        list,
        rows,
        (one) => one.key,
        () => {
          const words = el('div')
          into(
            words,
            el('b'),
            el('span', { class: 'q2' }),
            el('span', { class: 'finding-answer' }),
            el('span', { class: 'q2' }),
          )
          const link = linkButton(ctx, () => ({ kind: 'finding', key: link.tadeKey }))
          link.classList.add('bare')
          return into(el('li', { class: 'ck finding' }), markOf('idle'), words, link)
        },
        (item, one) => {
          const [mark, words, link] = item.children
          link.tadeKey = one.key
          if (linked === encodeURIComponent(one.key) && !item.classList.contains('is-linked')) {
            item.classList.add('is-linked')
            item.scrollIntoView?.({ block: 'center' })
          }
          markIn(mark, groupOf(one))
          textIn(mark.firstChild, '')
          const [asked, where, answer, verdict] = words.children
          textIn(asked, one.asked)
          textIn(where, raisedSaid(one, now, tree.of === ''))
          textIn(answer, answerSaid(one))
          textIn(verdict, verdictSaid(one, now))
          verdict.hidden = one.verdict === null
        },
      )
      const rest = (page?.all ?? 0) - rows.length
      more.hidden = rest <= 0
      more.disabled = reader.reading()
      textIn(more.querySelector('.btn-words'), `Show ${rest} more`)
      all.hidden = tree.of === '' || !whole
      all.setAttribute('href', pathOf(treePlace({ ...HOME }, { ...tree, of: '' }, 'checks')))
    },
  }
}
