// One document in the gallery: a small preview by its type, its name, and whose it is. The preview
// is the document made small: Markdown's first words in the one template (`doc-page.js`), a page in the
// closed frame it opens in, a film stopped near its start, a picture as the machine makes it small
// (`/small`). Asked for once a tile is near being seen, and a page or a film let go once it is not:
// never the PDF reader.

import { classOn, el, into, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { icon } from '../icons.js'
import { csvRows } from './csv.js'
import { docPage } from './doc-page.js'
import { docPath, docPathOn, drawnAs, extOf } from './docs.js'
import { docIdOf, HOME, machineOf, pathOf } from './place.js'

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

/** The longest page drawn small: past it, its first words are the preview and not all of it. */
const PAGE_MOST = 600_000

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
  const pages = el('div', { class: 'doc-pages' })
  const page = docPage(pages)
  // A page's words are its own lines, and none of them Markdown's marks.
  const piece = el('div', { class: 'ui-md' })
  pages.append(piece)
  page.words(piece, as === 'markdown' ? words : words.replace(/^[^\p{L}\p{N}]+/gmu, ''))
  page.draw()
  classOn(box, 'is-doc', true)
  box.replaceChildren(into(el('div', { class: 'dt-mini' }), page.node))
}

/** A page as it is, made small: it runs nothing, as the one that opens does not (`docs-pane.js`). */
function pageSmall(ctx, box, doc) {
  classOn(box, 'is-page', true)
  const { task, name } = doc
  box.replaceChildren(
    el('iframe', {
      attrs: {
        sandbox: '',
        title: '',
        tabindex: '-1',
        src: docPathOn(ctx, 'page', { task, name }),
      },
    }),
  )
}

const playMark = () => into(el('span', { class: 'dt-play' }), el('span'))

/**
 * A film stopped near its start, past what it fades in from: its first bytes and no more. Where a
 * picture was made for it, that, and no byte of the film.
 */
function filmSmall(ctx, box, doc) {
  const { task, name } = doc
  if (doc.poster !== undefined) {
    picturesIn(ctx, box, doc, [doc.poster])
    classOn(box, 'is-poster', true)
    return box.append(playMark())
  }
  const film = el('video', {
    attrs: {
      muted: '',
      playsinline: '',
      preload: 'metadata',
      tabindex: '-1',
      src: `${docPathOn(ctx, 'film', { task, name })}#t=1.5`,
    },
  })
  film.addEventListener('error', () => {
    if (film.parentNode !== null) plainTile(box, name)
  })
  classOn(box, 'is-film', true)
  box.replaceChildren(film, playMark())
}

function picturesIn(ctx, box, doc, names) {
  const img = (name) => {
    const one = el('img', {
      attrs: { alt: '', loading: 'lazy', src: docPathOn(ctx, 'small', { task: doc.task, name }) },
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
  if (doc.state !== 'written' || as === 'pdf') return plainTile(box, doc.name)
  if (as === 'film') return filmSmall(ctx, box, doc)
  if (extOf(doc.name) === 'svg' && !doc.set && doc.bytes <= PAGE_MOST)
    return pageSmall(ctx, box, doc)
  if (as === 'picture' && !doc.set) return picturesIn(ctx, box, doc, [doc.name])
  const answer = await ctx.ask('GET', docPath('tile', { task: doc.task, name: doc.name }))
  const got = answer.status === 200 ? answer.body : null
  if (got === null || got.why !== null) return plainTile(box, doc.name)
  if (box.tadeFar) return
  if (got.pictures.length > 0) return picturesIn(ctx, box, doc, got.pictures)
  // One with no words of its own is drawn by a script, which does not run here: it would be blank.
  if (as === 'page' && got.words.trim() !== '' && doc.bytes <= PAGE_MOST)
    return pageSmall(ctx, box, doc)
  wordsIn(box, doc, got.words)
}

export function tilesOf(ctx, scroll) {
  const near =
    globalThis.IntersectionObserver === undefined
      ? null
      : new IntersectionObserver(
          (all) => {
            for (const { target, isIntersecting } of all) {
              const box = target.firstChild
              box.tadeFar = !isIntersecting
              if (isIntersecting) {
                if (box.firstChild === null) void draw(ctx, box, target.tadeDoc)
              } else if (box.matches('.is-page, .is-film')) box.replaceChildren()
            }
          },
          { root: scroll, rootMargin: '400px' },
        )
  return {
    make: () =>
      into(
        el('a', { class: 'dt' }),
        el('span', { class: 'dt-th', attrs: { 'aria-hidden': 'true', inert: '' } }),
        el('b', { class: 'dt-n' }),
        into(
          el('span', { class: 'dt-f' }),
          el('span', { class: 'dt-s' }),
          el('span', { class: 'pill is-need', text: 'Decide' }),
        ),
      ),
    /** In the gallery by `at` and `waits`; elsewhere with its own address and the words under it. */
    fill(node, doc, { at, waits, href: to, foot: said }) {
      const written = `${machineOf(ctx)} ${doc.task} ${doc.name} ${doc.at} ${doc.state}`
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
      textIn(name, doc.set?.name ?? doc.title?.words ?? doc.name)
      node.title = doc.name
      const project = doc.task.slice(0, doc.task.indexOf('/'))
      const gone = doc.state === 'written' ? '' : ' · file is gone'
      textIn(
        foot.firstChild,
        said ??
          (doc.set
            ? `${project} · ${doc.set.pictures} pictures`
            : `${project} · ${shortClockOf(doc.at)}${gone}`),
      )
      foot.lastChild.hidden = waits !== true
      const href = to ?? pathOf({ ...HOME, view: 'docs', at, task: docIdOf(doc.task, doc.name) })
      if (node.getAttribute('href') !== href) node.setAttribute('href', href)
    },
  }
}
