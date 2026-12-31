// One document in the gallery: a small preview by its type, its name, and whose it is. The preview
// is what the machine makes small (`/api/document/tile` for words, `/small` for a picture), asked for
// once a tile is near being seen: never the file whole, and never the PDF reader.

import { classOn, el, into, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { icon } from '../icons.js'
import { csvRows } from './csv.js'
import { docPath, drawnAs, extOf } from './docs.js'
import { docIdOf, HOME, pathOf } from './place.js'

/** The day a document was written, as a heading says it. */
export function dayHead(at, now) {
  const start = (when) => new Date(when).setHours(0, 0, 0, 0)
  const days = Math.round((start(now) - start(at)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const date = new Date(at)
  const said = `${date.toLocaleDateString('en-GB', { weekday: 'long' })} ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
  return date.getFullYear() === new Date(now).getFullYear() ? said : `${said} ${date.getFullYear()}`
}

/** The list by day, in the order it came: `[{ key, documents }]`. */
export function byDay(documents, now) {
  const days = []
  for (const doc of documents) {
    const key = dayHead(Date.parse(doc.at), now)
    if (days.at(-1)?.key === key) days.at(-1).documents.push(doc)
    else days.push({ key, documents: [doc] })
  }
  return days
}

/** Markdown's first lines as a preview says them: `{ head, words }`, its marks taken off. */
export function linesOf(words) {
  const out = []
  for (const line of words.split('\n')) {
    const head = /^#{1,6}\s+(.*)$/.exec(line)
    const text = (head?.[1] ?? line)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s*(?:[-*+]|\d+\.|>)\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/[*_`|]+/g, ' ')
      .trim()
    if (/[\p{L}\p{N}]/u.test(text)) out.push({ head: head !== null, words: text })
    if (out.length >= 12) break
  }
  return out
}

/** A tile with nothing to draw: its type. */
const plainTile = (box, name) =>
  box.replaceChildren(
    into(el('span', { class: 'dt-no' }), icon('file'), el('span', { text: extOf(name) || 'File' })),
  )

function wordsIn(box, doc, words) {
  const as = drawnAs(doc.name)
  if (words.trim() === '') return plainTile(box, doc.name)
  if (as === 'table') {
    const table = el('table')
    for (const row of csvRows(words).slice(0, 7))
      table.append(into(el('tr'), ...row.slice(0, 4).map((text) => el('td', { text }))))
    return box.replaceChildren(table)
  }
  if (as === 'plain') return box.replaceChildren(el('pre', { text: words }))
  box.replaceChildren(
    ...linesOf(words).map((line) =>
      el(line.head ? 'b' : 'span', { class: 'dt-l', text: line.words }),
    ),
  )
}

function picturesIn(box, doc, names) {
  const img = (name) => {
    const one = el('img', {
      attrs: { alt: '', loading: 'lazy', src: docPath('small', { task: doc.task, name }) },
    })
    // One that could not be made small is its type.
    one.addEventListener('error', () => {
      if (names.length === 1) plainTile(box, name)
      else one.remove()
    })
    return one
  }
  classOn(box, 'is-set', names.length > 1)
  classOn(box, 'is-shot', names.length === 1)
  box.replaceChildren(...names.slice(0, 4).map(img))
}

/** Draw a tile's preview, once. */
async function draw(ctx, box, doc) {
  const as = drawnAs(doc.name)
  if (doc.state !== 'written' || as === 'pdf' || extOf(doc.name) === 'svg')
    return plainTile(box, doc.name)
  if (as === 'picture' && !doc.set) return picturesIn(box, doc, [doc.name])
  const answer = await ctx.ask('GET', docPath('tile', { task: doc.task, name: doc.name }))
  const got = answer.status === 200 ? answer.body : null
  if (got === null || got.why !== null) return plainTile(box, doc.name)
  if (got.pictures.length > 0) return picturesIn(box, doc, got.pictures)
  wordsIn(box, doc, got.words)
}

export function tilesOf(ctx, scroll) {
  const near =
    globalThis.IntersectionObserver === undefined
      ? null
      : new IntersectionObserver(
          (all) => {
            for (const one of all) {
              if (!one.isIntersecting) continue
              near.unobserve(one.target)
              void draw(ctx, one.target.firstChild, one.target.tadeDoc)
            }
          },
          { root: scroll, rootMargin: '400px' },
        )
  return {
    make: () =>
      into(
        el('a', { class: 'dt' }),
        el('span', { class: 'dt-th', attrs: { 'aria-hidden': 'true' } }),
        el('b', { class: 'dt-n' }),
        into(
          el('span', { class: 'dt-f' }),
          el('span', { class: 'dt-s' }),
          el('span', { class: 'pill is-need', text: 'Decide' }),
        ),
      ),
    fill(node, doc, { at, waits }) {
      const written = `${doc.task} ${doc.name} ${doc.at} ${doc.state}`
      const fresh = node.tadeWritten !== written
      node.tadeWritten = written
      node.tadeDoc = doc
      const [box, name, foot] = node.children
      if (fresh) {
        box.className = 'dt-th'
        box.replaceChildren()
        if (near === null) void draw(ctx, box, doc)
        else {
          near.unobserve(node)
          near.observe(node)
        }
      }
      textIn(name, doc.set?.name ?? doc.name)
      const project = doc.task.slice(0, doc.task.indexOf('/'))
      const gone = doc.state === 'written' ? '' : ' · file is gone'
      textIn(
        foot.firstChild,
        doc.set
          ? `${project} · ${doc.set.pictures} pictures`
          : `${project} · ${shortClockOf(doc.at)}${gone}`,
      )
      foot.lastChild.hidden = !waits
      const href = pathOf({ ...HOME, view: 'docs', at, task: docIdOf(doc.task, doc.name) })
      if (node.getAttribute('href') !== href) node.setAttribute('href', href)
    },
  }
}
