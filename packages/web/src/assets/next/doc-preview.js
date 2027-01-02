// A document that is not read as words, drawn by its type: a picture, a PDF's pages, a table, a film,
// or the line that there is no preview of it. Each is drawn in the document's own page (`docs-pane.js`), and
// Download is there for all of them.

import { el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { csvReader } from './csv.js'
import { docPath, docPathOn, extOf, sizeSaid } from './docs.js'
import { button } from './make.js'
import { opensPicture } from './picture-open.js'
import { docIdOf, HOME, pathOf } from './place.js'
import { whySaid } from './words.js'

/** The longest PDF read here: it is held whole while it is open. */
export const PDF_MOST = 25_000_000
/** How many rows of a table are drawn at once. */
export const ROWS = 500

const lastOf = (name) => name.split('/').at(-1)

/** The button that saves the file itself. */
export const downloadOf = (kind = '') =>
  into(
    el('a', { class: `btn ${kind}`.trim(), attrs: { download: '' } }),
    el('span', { class: 'btn-words', text: 'Download' }),
  )
export function downloadIs(ctx, link, { task, name }) {
  const href = docPathOn(ctx, 'file', { task, name })
  if (link.getAttribute('href') === href) return
  link.setAttribute('href', href)
  link.setAttribute('download', lastOf(name))
}

/** One that has no preview: its type, how long it is, and the file itself. */
export function noPreview(ctx, of, bytes, why = '') {
  const ext = extOf(of.name)
  const link = downloadOf('main')
  downloadIs(ctx, link, of)
  return into(
    el('div', { class: 'doc-none' }),
    icon('file'),
    el('b', { text: ext === '' ? 'No preview for this file' : `No preview for .${ext} files` }),
    el('p', { class: 'quiet', text: [why, sizeSaid(bytes)].filter(Boolean).join(' · ') }),
    link,
  )
}

/**
 * The preview of one, by `as` (`drawnAs`): `{ node, note(), update(held), close() }`. `note` is what
 * is known of it once it is drawn: its pixels, its pages.
 */
export function previewOf(ctx, { as, of, bytes, scroll, more, place }) {
  const node = el('div', { class: `doc-pv is-${as}` })
  const said = el('p', { class: 'quiet ld-s', text: 'Loading…', attrs: { role: 'status' } })
  into(node, said)
  let note = ''
  let over = false
  let close = () => {}
  const stopped = () => over
  const noted = (words) => {
    note = words
    if (!over) ctx.paint()
  }
  const none = (why) => {
    if (!over) node.replaceChildren(noPreview(ctx, of, bytes, why))
  }
  const capital = (words) => (words === '' ? '' : `${words[0].toUpperCase()}${words.slice(1)}`)

  async function picture() {
    const src = encodeURIComponent(lastOf(of.name))
    const [answer, tile] = await Promise.all([
      ctx.ask('GET', docPath('picture', { ...of, src })),
      ctx.ask('GET', docPath('tile', of)),
    ])
    if (over) return
    const got = answer.status === 200 ? answer.body : null
    if (got === null) return none('The machine did not answer')
    if (got.why !== null) return none(got.why === 'none' ? '' : capital(whySaid(got.why)))
    const shown = `data:${got.type};base64,${got.data}`
    const img = el('img', { attrs: { alt: lastOf(of.name) } })
    img.addEventListener('load', () => noted(`${img.naturalWidth} × ${img.naturalHeight}`))
    img.setAttribute('src', shown)
    const whole = into(el('a', { class: 'doc-shot', attrs: { href: shown } }), img)
    opensPicture(whole, () => lastOf(of.name))
    const beside = (tile.status === 200 ? tile.body.pictures : []) ?? []
    node.replaceChildren(whole)
    if (beside.length < 2) return
    const others = el('nav', {
      class: 'doc-beside',
      attrs: { 'aria-label': `${beside.length} pictures in this folder` },
    })
    for (const name of beside) {
      const small = into(
        el('a', {
          attrs: {
            href: pathOf({ ...HOME, ...place, task: docIdOf(of.task, name) }),
            title: lastOf(name),
            ...(name === of.name ? { 'aria-current': 'true' } : {}),
          },
        }),
        el('img', {
          attrs: {
            alt: lastOf(name),
            loading: 'lazy',
            src: docPathOn(ctx, 'small', { task: of.task, name }),
          },
        }),
      )
      others.append(small)
    }
    node.append(el('h3', { text: `${beside.length} pictures in this folder` }), others)
  }

  async function pdf() {
    if ((bytes ?? 0) > PDF_MOST) return none('Too large to draw here')
    // Read whole, as bytes: `ctx.ask` reads words.
    const [{ pdfIn }, answer] = await Promise.all([
      import('./doc-pdf.js'),
      fetch(docPathOn(ctx, 'file', of), { credentials: 'same-origin' }),
    ])
    if (!answer.ok) return none('The machine did not answer')
    const data = new Uint8Array(await answer.arrayBuffer())
    if (over) return
    const sheets = el('div', { class: 'doc-sheets' })
    const made = await pdfIn(sheets, data, {
      scroll,
      stopped,
      broke: (err) => ctx.announce(`A page could not be drawn (${err?.message ?? err}).`),
    })
    close = made.close
    if (over) return close()
    node.replaceChildren(sheets)
    noted(made.pages === 1 ? '1 page' : `${made.pages} pages`)
  }

  /**
   * A film, in the browser's own player and its full screen, read in parts as it plays; with its
   * captions on where a file of them is beside it.
   */
  async function film() {
    const [heard, listed] = await Promise.all([
      fetch(docPathOn(ctx, 'captions', of), { credentials: 'same-origin' }),
      ctx.ask('GET', docPath('files', of)),
    ])
    if (over) return
    // A phone draws nothing of a film before it plays: the picture made for it, or its first frame.
    const poster = listed.status === 200 ? listed.body.files[0]?.poster : undefined
    const player = el('video', {
      class: 'doc-film',
      attrs: {
        controls: '',
        playsinline: '',
        preload: 'metadata',
        'aria-label': lastOf(of.name),
        poster: poster && docPathOn(ctx, 'small', { task: of.task, name: poster }),
      },
    })
    if (heard.status === 200) {
      // A film that draws its own captions says so, and has these off until somebody turns them on.
      const drawn = /^NOTE in the picture$/m.test(await heard.text())
      if (over) return
      player.append(
        el('track', {
          attrs: {
            kind: 'captions',
            label: 'Captions',
            default: drawn ? undefined : '',
            src: docPathOn(ctx, 'captions', of),
          },
        }),
      )
    }
    player.addEventListener('loadedmetadata', () => {
      const all = Math.round(player.duration)
      noted(
        `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')} · ${player.videoWidth} × ${player.videoHeight}`,
      )
    })
    player.addEventListener('error', () => none('It could not be played here'))
    player.setAttribute('src', `${docPathOn(ctx, 'film', of)}${poster ? '' : '#t=0.001'}`)
    // Stopped, and what it was reading let go, where another document is opened.
    close = () => {
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
    node.replaceChildren(player)
  }

  function table() {
    const reader = csvReader()
    const rows = []
    let fed = 0
    let ended = false
    let most = ROWS
    const head = el('tr')
    const body = el('tbody')
    const grid = into(el('table', { class: 'doc-csv' }), into(el('thead'), head), body)
    const wide = el('div', {
      class: 'doc-csv-w scrolls',
      attrs: { tabindex: '0', role: 'region', 'aria-label': 'The table' },
    })
    const count = el('span', { class: 'quiet', attrs: { role: 'status' } })
    const next = button('Show more', {
      does: () => {
        most += ROWS
        ctx.paint()
      },
    })
    into(wide, grid)
    const foot = into(el('div', { class: 'doc-foot' }), count, next)
    return (held) => {
      if (held.why !== null || held.failed) return
      for (; fed < held.pieces.length; fed++)
        for (const row of reader.feed(held.pieces[fed].words)) rows.push(row)
      if (held.next === null && !ended && held.pieces.length > 0) {
        ended = true
        rows.push(...reader.end())
      }
      // The first row names the columns.
      if (!ended && rows.length - 1 < most && !held.reading) more()
      if (rows.length === 0) return textIn(said, ended ? 'It is empty.' : 'Loading…')
      if (wide.parentNode === null) node.replaceChildren(wide, foot)
      const shown = Math.min(rows.length - 1, most)
      keyed(
        head,
        ['', ...rows[0]].map((text, n) => ({ key: String(n), text })),
        (one) => one.key,
        () => el('th', { attrs: { scope: 'col' } }),
        (cell, one) => textIn(cell, one.text),
      )
      for (let n = body.children.length + 1; n <= shown; n++)
        body.append(
          into(
            el('tr'),
            el('th', { text: String(n), attrs: { scope: 'row' } }),
            ...rows[n].map((text) => el('td', { text })),
          ),
        )
      const all = ended ? ` of ${(rows.length - 1).toLocaleString('en-US')}` : ''
      textIn(count, shown === 0 ? 'No rows' : `Rows 1 to ${shown.toLocaleString('en-US')}${all}`)
      next.hidden = ended && shown >= rows.length - 1
    }
  }

  const failed = (err) => none(`It could not be drawn (${err?.message ?? err})`)
  let draws = null
  if (as === 'picture') picture().catch(failed)
  else if (as === 'pdf') pdf().catch(failed)
  else if (as === 'film') film().catch(failed)
  else draws = table()

  return {
    node,
    note: () => note,
    update: (held) => draws?.(held),
    close() {
      over = true
      close()
    },
  }
}
