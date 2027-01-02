// A file opened from a path the person was shown (`file-links.js`), read the
// first time one is pressed. A Tade document the machine knows of opens in the
// Desk's own document view, where it can be decided about; a picture in the
// picture viewer (`picture-view.js`); anything else read-only over the page, a
// markdown file drawn as markdown and an HTML one as its page, walled off, in
// pieces as a document is. Closed by its
// button, Escape or a tap on the ground. Nothing here writes anything. Code is drawn as the TUI's
// viewer draws it: numbered down the side, in the colours the machine sent with it (`spans`,
// `code-colour.js`, read with this file).

import { el, into, textIn } from '../dom.js'
import { paintCode } from './code-colour.js'
import { docPage } from './doc-page.js'
import { button } from './make.js'
import { docIdOf, HOME } from './place.js'
import { isPage } from './words.js'

/** What the page says where there is nothing to show: `opened.ts`'s `OPENED_WHYS`. */
const WHYS = {
  off: 'this Tade does not open files',
  refused: 'Away does not open that file',
  none: 'there is no such file',
  moved: 'it was written again',
  'not text': 'it is not text',
  'long line': 'one line of it is too long to read here',
  'too big': 'it is too big to send',
  unread: 'it could not be read',
}

const query = (asked) => new URLSearchParams(asked).toString()

/** Where a piece of one is asked for. */
export const piecePath = (path, from = 0, file = '') =>
  `/api/open/read?${query({ path, from: String(from), file })}`
/** Where a picture is: the page's own route, so the viewer draws it as an image. */
export const picturePath = (path) => `/api/open/picture?${query({ path })}`

/** Where an HTML file is as a page: for the closed frame, never for the page itself. */
export const htmlPath = (path) => `/api/open/page?${query({ path })}`

/** Its sheet and a document's, each linked once and waited for. */
const styled = () => Promise.all([linked('file-view'), linked('doc-page')])

function linked(name) {
  if (document.querySelector(`.${name}-sheet`)) return Promise.resolve()
  return new Promise((done) => {
    const link = document.createElement('link')
    link.setAttribute('class', `${name}-sheet`)
    link.setAttribute('rel', 'stylesheet')
    link.setAttribute('href', `/assets/next/${name}.css`)
    link.addEventListener('load', done)
    link.addEventListener('error', done)
    document.head.append(link)
  })
}

let made = null

function viewer() {
  if (made !== null) return made
  const node = el('dialog', { class: 'file-view', attrs: { 'aria-label': 'File' } })
  const head = el('header', { class: 'file-view-head' })
  const title = el('h2', { class: 'file-view-path' })
  const close = button('', { kind: 'bare', icon: 'close', label: 'Close the file' })
  close.addEventListener('click', () => node.close())
  // A page's other way: its source, or the file itself.
  const other = el('span', { class: 'file-view-other' })
  into(head, title, other, close)
  const body = el('div', {
    class: 'file-view-body scrolls',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The file' },
  })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const more = button('Read more', { kind: 'main' })
  into(node, head, body, said, more)
  node.addEventListener('click', (event) => {
    if (event.target === node) node.close()
  })
  node.addEventListener('close', () => {
    body.replaceChildren()
    node.remove()
  })
  made = { node, title, other, body, said, more }
  return made
}

/** The viewer, over the place it was opened from, for the file `name`. */
function shownFor(name, from, page) {
  const all = viewer()
  const home = from?.closest?.('.place-work') ?? document.body
  if (all.node.parentNode !== home) home.append(all.node)
  textIn(all.title, name)
  all.node.classList.toggle('is-page', page)
  all.other.replaceChildren()
  return all
}

/** An HTML file as its page, full size: it runs nothing and reaches nothing, by its answer's policy. */
function drawPage({ node, body, said, more }, src, name) {
  body.replaceChildren(
    el('iframe', { class: 'file-view-frame', attrs: { sandbox: '', title: name, src } }),
  )
  said.hidden = true
  more.hidden = true
  if (!node.open) node.showModal()
}

/** Open an HTML file said with a message, at `src`, as its page; saving the file is beside it. */
export async function openPage(src, name, from = null) {
  // Its own sheet alone: a page in its frame is no document of Tade's.
  await linked('file-view')
  const all = shownFor(name, from, true)
  all.other.append(el('a', { class: 'btn', text: 'Save', attrs: { href: src, download: name } }))
  drawPage(all, `${src}?page=1`, name)
}

/** Open the file at `path`, as the machine answers about it; `source` is an HTML one's, asked for. */
export async function openFile(ctx, path, from = null, source = false) {
  const answer = await ctx.ask('GET', piecePath(path))
  const got = answer.status === 200 ? answer.body : null
  if (got?.doc) {
    ctx.go({ ...HOME, task: docIdOf(got.doc.task, got.doc.name) }, 'push')
    return
  }
  if (got?.kind === 'picture') {
    const made = await import('./picture-view.js')
    await made.showPicture(picturePath(path), path, from)
    return
  }
  await styled()
  // One whose first line is too long to read as words is still a page.
  const page = isPage(path) && !source && (got?.why === null || got?.why === 'long line')
  const all = shownFor(path, from, page)
  if (page) {
    const words = button('View source')
    words.addEventListener('click', () => void openFile(ctx, path, from, true))
    all.other.append(words)
    drawPage(all, htmlPath(path), path)
    return
  }
  const { node, body, said, more } = all
  const pages = el('div', { class: 'doc-pages' })
  const doc = docPage(pages)
  body.replaceChildren(doc.node)
  let next = null
  let file = ''
  let numbered = 0
  const draw = (one) => {
    const page = el('div', { class: one.kind === 'markdown' ? 'ui-md' : 'file-view-text' })
    if (one.kind === 'markdown') doc.words(page, one.words)
    else {
      // A piece ends where a line does; the numbers carry on from the piece before it.
      const lines = one.words.split('\n')
      if (lines.at(-1) === '') lines.pop()
      into(
        page,
        ...lines.map((line, n) =>
          into(
            el('div', { class: 'fv-line' }),
            el('span', {
              class: 'fv-n',
              text: String(++numbered),
              attrs: { 'aria-hidden': 'true' },
            }),
            paintCode(el('code'), line, one.spans?.[n]),
          ),
        ),
      )
    }
    pages.append(page)
    doc.draw(one.kind === 'markdown')
    next = one.next
    file = one.file
  }
  const say = (one) => {
    const why = one === null ? 'the machine did not answer' : one.why === null ? '' : WHYS[one.why]
    textIn(said, why === '' ? '' : `There is nothing to read here: ${why ?? one.why}.`)
    said.hidden = why === ''
    more.hidden = next === null
  }
  if (got !== null && got.why === null) draw(got)
  say(got)
  more.onclick = async () => {
    if (next === null) return
    const again = await ctx.ask('GET', piecePath(path, next, file))
    const one = again.status === 200 ? again.body : null
    if (one !== null && one.why === null) draw(one)
    else next = null
    say(one)
  }
  if (!node.open) node.showModal()
  body.focus({ preventScroll: true })
}
