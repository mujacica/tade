// What an Inbox item comes with: the document it is about and everything its
// task handed over, each a small preview and a name (`doc-tile.js`), opened by
// a press in its own viewer. What they were made from is apart and last. Listed
// by the machine out of the task's own documents folder (`document files`), so
// nobody has to have written a link. Read with the first card that has one.

import { el, into, textIn } from '../dom.js'
import { tilesOf } from './doc-tile.js'
import { docPath, drawnAs, extOf, sizeSaid } from './docs.js'
import { button } from './make.js'
import { docIdOf, HOME, pathOf } from './place.js'

/** How long a listing stands before the card in front asks again: a file may have been added. */
const LOOK_MS = 60_000
/** How many are drawn before the rest are asked for by a press. */
const SHOWN = 7

/** How long a film is: `1:08`. */
export const lengthSaid = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

const WORDS = { page: 'Page', markdown: 'Document', picture: 'Picture', pdf: 'PDF', table: 'Table' }

/** What one is, under its name: its kind, and how long or how much it is. */
export function fileSaid(doc) {
  if (doc.state !== 'written') return 'The file is gone'
  if (doc.set) return `${doc.set.pictures} pictures`
  const as = drawnAs(doc.name)
  if (as === 'film') return doc.seconds === undefined ? 'Film' : `Film · ${lengthSaid(doc.seconds)}`
  const kind = WORDS[as] ?? (extOf(doc.name).toUpperCase() || 'File')
  return [kind, sizeSaid(doc.bytes || null)].filter(Boolean).join(' · ')
}

/** The address of one opened from a card: Back is that card, and it can be answered there. */
export const openedFrom = (item, { task, name }) =>
  pathOf({ ...HOME, item, task: docIdOf(task, name) })

/** The part of the card, in `node`, its tiles drawn as they come near being seen in `scroll`. */
export function inboxFilesOf(ctx, node, scroll) {
  const tiles = tilesOf(ctx, scroll)
  const grid = el('div', { class: 'if-tiles' })
  const all = button('', {
    kind: 'if-all',
    does: () => {
      whole = true
      draw()
    },
  })
  const apart = el('details', { class: 'if-apart' })
  const head = el('summary')
  const list = el('ul')
  into(apart, head, list)
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(node, grid, all, apart, said)
  /** What the machine listed, by the document it was asked about, and when. */
  const held = new Map()
  const made = new Map()
  let of = null
  let item = ''
  let whole = false

  /** The one it is about, as far as the row alone says, where the listing did not come. */
  const alone = (row) => ({
    files: [row ?? { ...of, state: 'written', bytes: 0, at: '', title: null }],
    sources: [],
  })

  async function look() {
    const key = docIdOf(of.task, of.name)
    const was = held.get(key)
    if (was !== undefined && (was.asking || Date.now() - was.at < LOOK_MS)) return
    const next = { ...(was ?? alone(of.row)), at: Date.now(), asking: true, why: '' }
    held.set(key, next)
    const answer = await ctx.ask('GET', docPath('files', { task: of.task, name: of.name }))
    const got = answer.status === 200 ? answer.body : null
    next.asking = false
    if (got?.why === null && got.files.length > 0) Object.assign(next, got, { why: '' })
    // An older machine lists none: the document itself is still there to open.
    else if (got !== null || answer.status >= 500)
      next.why = 'What was handed over with it could not be listed.'
    if (of !== null && docIdOf(of.task, of.name) === key) draw()
  }

  function draw() {
    const { files, sources, why } = held.get(docIdOf(of.task, of.name))
    const shown = whole || files.length <= SHOWN + 1 ? files : files.slice(0, SHOWN)
    const nodes = shown.map((doc) => {
      const id = docIdOf(doc.task, doc.name)
      let tile = made.get(id)
      if (tile === undefined) {
        tile = tiles.make()
        made.set(id, tile)
      }
      tiles.fill(tile, doc, { href: openedFrom(item, doc), foot: fileSaid(doc) })
      return tile
    })
    // Moved only where the list is another one: a film drawn again would flash.
    if (nodes.length !== grid.children.length || nodes.some((one, n) => grid.children[n] !== one))
      grid.replaceChildren(...nodes)
    grid.classList.toggle('is-one', nodes.length === 1)
    all.hidden = shown.length === files.length
    textIn(all.querySelector('.btn-words') ?? all, `Show all ${files.length} files`)
    apart.hidden = sources.length === 0
    textIn(head, `Made from · ${sources.length}`)
    const names = sources.map((one) => `${one.name} ${one.at}`).join('\n')
    if (list.tadeNames !== names) {
      list.tadeNames = names
      list.replaceChildren(
        ...sources.map((one) => {
          const save = el('a', {
            class: 'btn',
            text: 'Download',
            attrs: {
              href: docPath('file', { task: one.task, name: one.name }),
              download: one.name.split('/').at(-1),
              'aria-label': `Download ${one.name}`,
            },
          })
          return into(
            el('li'),
            into(
              el('span'),
              el('b', { text: one.name }),
              el('span', { class: 'quiet', text: sizeSaid(one.bytes) }),
            ),
            save,
          )
        }),
      )
    }
    textIn(said, why ?? '')
    said.hidden = !why
  }

  return {
    /** `{ task, name, row }` it is about, for the card of `id`. */
    update(next, id) {
      const other = of === null || id !== item || next.task !== of.task || next.name !== of.name
      of = next
      item = id
      if (other) {
        whole = false
        apart.open = false
        made.clear()
      }
      void look()
      draw()
    },
  }
}
