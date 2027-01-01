// A Markdown document as Tade lays it out (`doc-page.css`): its title, what is
// first said at a larger size, its contents beside it where there is room and
// folded under that where there is not, and a table of three columns or more
// as an entry a row on a phone. One template for every document, however it
// was written: in the Desk (`docs-pane.js`), from a path (`file-view.js`) and
// by a share's link (`share.js`), so it needs nothing but `dom.js` and the
// reader. Never used for what is said in a conversation.

import { classOn, el, into } from '../dom.js'
import { markdownIn } from '../markdown.js'

/** How long a line is before its end is the writer's editor and not the writer. */
const WRAPPED = 60
/** The fewest parts worth a list of them. */
const LISTED = 3

/**
 * A paragraph's lines as they were meant. One wrapped by hand, or by what wrote
 * it, is one line again; one ended on purpose stays: with two spaces or a
 * backslash, as Markdown has it, or short and followed by a line that starts
 * afresh, which is how a run of short lines is written.
 */
export function unwrapped(text) {
  const [first, ...rest] = text.split('\n')
  let out = first
  let last = first
  for (const line of rest) {
    const next = line.trim()
    const hard = / {2,}$|\\$/.test(last)
    const word = /^\S*/.exec(next)[0]
    const ran = /^[\p{Ll}(]/u.test(next) || last.trim().length + 1 + word.length > WRAPPED
    out = `${out.replace(hard ? /(?: +|\\)$/ : / +$/, '')}${!hard && ran ? ' ' : '\n'}${next}`
    last = line
  }
  return out
}

/** A document's blocks, every paragraph in them unwrapped, in quotes and lists too. */
export const settled = (blocks) =>
  blocks.map((one) => {
    if (one.type === 'para') return { ...one, text: unwrapped(one.text) }
    if (one.type === 'quote') return { ...one, blocks: settled(one.blocks) }
    if (one.type !== 'list') return one
    return { ...one, items: one.items.map((item) => ({ ...item, blocks: settled(item.blocks) })) }
  })

const levelOf = (node) => Number(/^H([3-6])$/i.exec(node.tagName)?.[1] ?? 0)

/** A table of three columns or more, each cell named by its column: an entry a row on a phone. */
function rowsIn(frame) {
  const table = frame.querySelector('table')
  const names = [...table.querySelectorAll('th')].map((one) => one.textContent.trim())
  frame.classList.add('is-read')
  if (names.length < 3) return
  frame.classList.add('is-rows')
  // Drawn as blocks it is no table to a screen reader, unless it says it is.
  table.setAttribute('role', 'table')
  for (const row of table.querySelectorAll('tr')) row.setAttribute('role', 'row')
  for (const row of table.querySelector('tbody').children) {
    for (const [at, cell] of [...row.children].entries()) {
      cell.setAttribute('role', 'cell')
      cell.setAttribute('data-h', names[at])
      classOn(cell, 'is-empty', cell.textContent.trim() === '')
      const words = el('span')
      words.append(...cell.childNodes)
      cell.append(words)
    }
  }
}

/** What each of a house style's colours is called here. */
const SHADES = {
  '--bg': 'paper',
  '--ink': 'ink',
  '--dim': 'dim',
  '--line': 'line',
  '--line2': 'strong',
  '--code': 'code',
  '--st-here': 'link',
}
const family = (name, rest) => (name ? `"${name}", ${rest}` : '')

/** What holds a document and nothing else: what a house style's paper fills. */
function sheetOf(node) {
  for (let at = node.parentNode; at?.classList; at = at.parentNode)
    if (['scroll', 'file-view-body', 'shared-doc'].some((one) => at.classList.contains(one)))
      return at
  return node
}

/** A project's own style on what holds the document, or Tade's where there is none. */
function housed(sheet, look) {
  classOn(sheet, 'is-house', Boolean(look))
  const put = (name, value) =>
    value ? sheet.style.setProperty(name, value) : sheet.style.removeProperty(name)
  for (const [name, of] of Object.entries(SHADES))
    put(
      name,
      look && (look.dark ? `light-dark(${look.light[of]}, ${look.dark[of]})` : look.light[of]),
    )
  // One with no dark shade is light everywhere, and so is what it does not name.
  put('color-scheme', look && !look.dark && 'light')
  put('--doc-font', look && family(look.body, 'var(--ui)'))
  put('--doc-head', look && family(look.headings, 'var(--ui)'))
  put('--mono', look && family(look.mono, 'ui-monospace, monospace'))
}

/** The contents, drawn twice and seen once: beside the words, or folded in them. */
function contents(kind) {
  const list = el('ol')
  const fold = el('button', {
    class: 'doc-toc-fold',
    attrs: { type: 'button', 'aria-expanded': 'false' },
    text: 'Contents',
  })
  const side = kind === 'is-side'
  const node = into(
    el('nav', { class: `doc-toc ${kind}`, attrs: { 'aria-label': 'Contents' } }),
    side ? el('b', { text: 'Contents' }) : fold,
    list,
  )
  const opens = (to) => {
    fold.setAttribute('aria-expanded', String(to))
    classOn(node, 'is-open', to)
  }
  fold.addEventListener('click', () => opens(!node.classList.contains('is-open')))
  return {
    node,
    fill(heads) {
      const rows = heads.map((head) => {
        const press = el('button', { attrs: { type: 'button' }, text: head.textContent })
        press.addEventListener('click', () => {
          opens(false)
          head.setAttribute('tabindex', '-1')
          head.scrollIntoView({ block: 'start' })
          head.focus({ preventScroll: true })
        })
        return into(el('li'), press)
      })
      list.replaceChildren(...rows)
    },
  }
}

/**
 * `pages` is where a document's words are drawn, a `.ui-md` a piece:
 * `{ node, words(piece, text), draw(on) }`. `words` draws one piece; `draw`
 * lays out all that is there, asked again as more of it comes, and with false
 * where what is open is not Markdown. `house` draws it in its project's own
 * style (`house-style.ts`), and with nothing in Tade's again.
 */
export function docPage(pages) {
  const side = contents('is-side')
  const fold = contents('is-fold')
  const node = into(el('div', { class: 'doc-read' }), side.node, pages)
  let logo = null
  let sheet = null
  let drawn = null
  return {
    node,
    words: (piece, text) => markdownIn(piece, text, settled),
    house(look) {
      if ((look ?? null) === drawn) return
      drawn = look ?? null
      logo?.remove()
      logo = null
      if (sheet !== null) housed(sheet, null)
      sheet = look ? sheetOf(node) : null
      if (sheet === null) return
      housed(sheet, look)
      if (!look.logo) return
      logo = el('img', { class: 'doc-logo', attrs: { src: look.logo, alt: look.name } })
      pages.before(logo)
    },
    draw(on = true) {
      classOn(node, 'is-md', on)
      const blocks = on
        ? [...pages.querySelectorAll('.ui-md')].flatMap((one) =>
            [...one.children].flatMap((part) => [...part.children]),
          )
        : []
      const said = blocks.filter((one) => one !== fold.node)
      const title = said[0] && levelOf(said[0]) === 3 ? said[0] : null
      said.forEach((one, at) => {
        classOn(one, 'doc-title', one === title)
        classOn(one, 'doc-lead', title !== null && at === 1 && one.tagName === 'P')
      })
      for (const one of pages.querySelectorAll('.ui-md-table'))
        if (!one.classList.contains('is-read')) rowsIn(one)
      // The parts are the highest headings there are two of: some write `#` for each.
      const heads = said.filter((one) => one !== title && levelOf(one) > 0)
      const level = [3, 4, 5, 6].find((n) => heads.filter((one) => levelOf(one) === n).length > 1)
      const parts = heads.filter((one) => levelOf(one) === level)
      const listed = parts.length >= LISTED
      side.node.hidden = !listed
      classOn(node, 'has-toc', listed)
      fold.node.remove()
      if (!listed) return
      side.fill(parts)
      fold.fill(parts)
      const lead = said[1]?.classList.contains('doc-lead') ? said[1] : title
      if (lead === null) parts[0].before(fold.node)
      else lead.after(fold.node)
    },
  }
}
