// The files of a change, each folded over its diff, and one long text read a
// piece at a time. A file's diff is asked for when it is opened, and the next
// piece of it when that is pressed: nothing is read that nobody looks at.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { paintCode } from './code-colour.js'
import { button } from './make.js'
import {
  diffRows,
  freshDiff,
  linesSaid,
  opensFirst,
  pieceReader,
  splitRows,
  tagSaid,
  whySaid,
} from './trees.js'

/** Where a change is side by side; one column on a phone, and in a pane narrowed by a panel beside it (`dock.js`). */
export const WIDE = '(min-width: 1101px)'
const PANE_WIDE = 720
const wide = () =>
  globalThis.matchMedia?.(WIDE)?.matches === true &&
  !(
    document.body.classList.contains('tade-side') &&
    document.querySelector('.screen-pane')?.clientWidth < PANE_WIDE
  )

/** One line of a diff: its numbers for the eye, its sign and its words for everyone. */
function diffLine(row) {
  const node = el('div', { class: `dl is-${row.kind}` })
  if (row.kind === 'at') {
    return into(node, el('span', { text: row.words === '' ? `Line ${row.line}` : row.words }))
  }
  if (row.kind === 'note') return into(node, el('span', { text: row.words }))
  return lineIn(node, row, row.kind === 'del' ? row.old : row.now, true)
}

function lineIn(node, row, n, pressed) {
  const sign = { add: '+', del: '−', same: ' ' }[row.kind]
  into(
    node,
    el('span', {
      class: 'dl-n',
      text: n === null ? '' : String(n),
      attrs: { 'aria-hidden': 'true' },
    }),
    el('span', { class: 'dl-s', text: sign }),
    // In the TUI's colours where the machine coloured it; a line taken out in red, as its Changes view draws one.
    paintCode(el('code'), row.words, row.kind === 'del' ? null : row.spans),
  )
  if (pressed && n !== null)
    node.tadeLine = { line: n, removed: row.kind === 'del', words: row.words }
  return node
}

/** What was there beside what is; a line nobody changed is pressed on its right alone. */
function pairLine(pair) {
  if (pair.whole !== undefined) return diffLine(pair.whole)
  const node = el('div', { class: 'dlp' })
  const half = (row, side) => {
    if (row === null) return el('div', { class: 'dl is-none', attrs: { 'aria-hidden': 'true' } })
    return lineIn(
      el('div', { class: `dl is-${row.kind}` }),
      row,
      row[side],
      side === 'now' || row.kind === 'del',
    )
  }
  return into(node, half(pair.old, 'old'), half(pair.now, 'now'))
}

/**
 * Pieces of one diff, or of one file, under each other with their line numbers
 * carried on; a change (`sides`) side by side on a wide screen, drawn whole
 * again as a piece comes, since a pair may stand across two.
 */
function diffOf(rowsOf = diffRows, klass = 'diff', sides = false) {
  const node = el('div', { class: klass })
  let drawn = []
  let rows = []
  let split = false
  let at = freshDiff()
  return {
    node,
    update(pieces) {
      const same = drawn.every((one, n) => pieces[n] === one)
      const now = sides && wide()
      if (!same || drawn.length > pieces.length) {
        node.replaceChildren()
        drawn = []
        rows = []
        at = freshDiff()
      }
      const came = []
      for (const piece of pieces.slice(drawn.length)) {
        came.push(...rowsOf(piece.words, at, piece.spans))
        drawn.push(piece)
      }
      if (came.length === 0 && now === split && node.firstChild !== null) return
      rows.push(...came)
      if (now) node.replaceChildren(...splitRows(rows).map(pairLine))
      else if (split || node.firstChild === null) node.replaceChildren(...rows.map(diffLine))
      else node.append(...came.map(diffLine))
      split = now
      classOn(node, 'is-split', now)
      node.tadeDrawn = {}
    },
  }
}

/** A file's own lines. Its first piece is its start, and each ends where a line does. */
function fileRows(words, at, spans = null) {
  const rows = words.split('\n')
  if (rows.at(-1) === '') rows.pop()
  at.now ??= 1
  return rows.map((row, n) => ({
    kind: 'same',
    old: null,
    now: at.now++,
    words: row,
    ...(spans?.[n]?.length > 0 ? { spans: spans[n] } : {}),
  }))
}

/** Why there is nothing, what is being read, and the presses for the rest of it. */
export function pieceFoot(reader, words) {
  const node = el('div', { class: 'piece-foot' })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const more = button('Show more of it', { does: () => reader.more() })
  const retry = button('Try again', { does: () => reader.retry() })
  into(node, said, more, retry)
  return {
    node,
    update() {
      const held = reader.held()
      const empty = held.pieces.length === 0
      const say = held.failed
        ? 'The machine did not answer.'
        : held.why !== null && held.why !== 'not kept'
          ? whySaid(held.why)
          : held.reading && empty
            ? 'Loading…'
            : empty && held.next === null && !held.going
              ? words
              : ''
      textIn(said, say)
      classOn(said, 'ld-s', say === 'Loading…')
      said.hidden = say === ''
      more.hidden = held.failed || held.why !== null || held.next === null || empty
      more.disabled = held.reading
      retry.hidden = !(held.failed || ['busy', 'unread', 'slow'].includes(held.why))
      node.hidden = said.hidden && more.hidden && retry.hidden
    },
  }
}

/**
 * A list of changed files. `update({ tree, kind, asked, files, next, key, see, edit })`:
 * `kind` and `asked` are what each one's diff is asked for with, and `key` says
 * which change it is, so another's starts again. `see(node, path)` is told of
 * each diff that was drawn, and `edit(path)`, where it is given, opens one to
 * be edited: only where the change is what the tree holds now.
 */
export function filesPart(ctx, more) {
  const node = el('div', { class: 'cfiles' })
  const list = el('ul', { class: 'cfiles-list' })
  const rest = button('', { does: () => more() })
  into(node, list, rest)
  let view = null
  let key = null
  const pressed = new Map()
  globalThis.matchMedia?.(WIDE)?.addEventListener?.('change', () => {
    if (view !== null) draw()
  })
  let was = wide()
  if (typeof ResizeObserver === 'function')
    new ResizeObserver(() => {
      if (wide() === was) return
      was = wide()
      if (view !== null) draw()
    }).observe(node)
  /** Which were opened by themselves, worked out once for each change. */
  let first = new Set()
  /** The file the address asked for, brought into view once each time it is asked. */
  let shownFor = ''

  function fileNode() {
    const item = el('li', { class: 'cfile' })
    const fold = el('button', { class: 'file-fold', attrs: { type: 'button' } })
    const name = el('code')
    const was = el('span', { class: 'quiet file-was' })
    const tag = el('span', { class: 'tag' })
    const add = el('span', { class: 'k-add' })
    const del = el('span', { class: 'k-del' })
    into(fold, icon('chevron'), into(el('span', { class: 'file-name' }), name, was), tag, add, del)
    const body = el('div', { class: 'file-body' })
    into(item, fold, body)
    const one = { item, fold, name, was, tag, add, del, body, file: null, reader: null, stamp: '' }
    fold.addEventListener('click', () => {
      pressed.set(one.file.path, fold.getAttribute('aria-expanded') !== 'true')
      draw()
    })
    item.tadeFile = one
    return item
  }

  function opened(one) {
    if (one.reader !== null) return
    one.reader = pieceReader(ctx, () => bodyIn(one))
    one.diff = diffOf(diffRows, 'diff', true)
    one.foot = pieceFoot(one.reader, 'Nothing in it changed that git shows as lines.')
    const changed = el('div', { class: 'file-changed', attrs: { role: 'status' } })
    into(
      changed,
      el('p', { text: 'It changed since you opened it.' }),
      button('Read it again', {
        does: () => {
          one.stamp = stampOf(one.file)
          one.reader.again()
          bodyIn(one)
        },
      }),
    )
    one.changed = changed
    one.stamp = stampOf(one.file)
    // Where the change is the tree's own, the file is edited in the page.
    one.edit = button('Edit this file', { does: () => view.edit?.(one.file.path) })
    one.edit.classList.add('file-edit')
    into(one.body, changed, one.edit, one.diff.node, one.foot.node)
  }

  function bodyIn(one) {
    const held = one.reader.held()
    one.changed.hidden = one.stamp === stampOf(one.file)
    one.edit.hidden = view.edit === undefined || one.file.what === 'removed'
    one.diff.update(held.pieces)
    view.see?.(one.diff.node, one.file.path)
    one.foot.update()
  }

  function fileIn(item, file) {
    const one = item.tadeFile
    one.file = file
    textIn(one.name, file.path)
    textIn(one.was, file.was === '' ? '' : `was ${file.was}`)
    one.was.hidden = file.was === ''
    textIn(one.tag, tagSaid(file))
    one.tag.hidden = tagSaid(file) === ''
    textIn(one.add, linesSaid(file.added, '+'))
    textIn(one.del, linesSaid(file.removed, '−'))
    const open = pressed.get(file.path) ?? first.has(file.path)
    one.fold.setAttribute('aria-expanded', open ? 'true' : 'false')
    one.body.hidden = !open
    if (!open) return
    opened(one)
    const { tree, kind, asked } = view
    const was = file.was === '' || kind === 'patch' ? {} : { was: file.was }
    one.reader.open({ tree, kind, asked: { ...asked, path: file.path, ...was }, end: false })
    bodyIn(one)
  }

  function draw() {
    keyed(list, view.files, (one) => `${view.key} ${one.path}`, fileNode, fileIn)
    rest.hidden = view.next === 0
    textIn(rest.querySelector('.btn-words'), `Show ${view.next} more files`)
  }

  return {
    node,
    update(next) {
      view = next
      if (key !== next.key) {
        key = next.key
        pressed.clear()
        first = new Set()
      }
      if (first.size === 0) first = opensFirst(next.files)
      const wanted = next.wanted ?? ''
      const asked =
        wanted !== '' && wanted !== shownFor && next.files.some((f) => f.path === wanted)
      if (asked) pressed.set(wanted, true)
      draw()
      if (!asked) return
      shownFor = wanted
      const item = [...list.children].find((one) => one.tadeFile?.file?.path === wanted)
      requestAnimationFrame(() => item?.scrollIntoView({ block: 'start' }))
    },
  }
}

const stampOf = (file) => `${file.what} ${file.added} ${file.removed} ${file.was}`

/**
 * One long text, a piece at a time: a log, read back from its end, or a file,
 * read on from its start, whose lines are numbered (`file`).
 */
export function textPart(ctx, changed, words, file = false) {
  const node = el('div', { class: 'text' })
  const reader = pieceReader(ctx, () => changed())
  const why = el('p', { class: 'quiet text-why', attrs: { role: 'status' } })
  const earlier = button('Show what came before', { does: () => reader.earlier() })
  const numbered = file ? diffOf(fileRows, 'text-body diff') : null
  const body = numbered?.node ?? el('pre', { class: 'text-body' })
  const foot = pieceFoot(reader, words)
  into(node, why, earlier, body, foot.node)
  return {
    node,
    reader,
    /** Where its end is, for a log that is followed. */
    body,
    update() {
      const held = reader.held()
      if (numbered !== null) numbered.update(held.pieces)
      else
        keyed(
          body,
          held.pieces,
          (one) => one.key,
          () => el('span'),
          (span, one) => textIn(span, one.words),
        )
      body.hidden = held.pieces.length === 0
      const said = held.moved
        ? 'It changed while you read it, so it is read again from here.'
        : held.why === 'not kept'
          ? 'Only its end was kept.'
          : ''
      textIn(why, said)
      why.hidden = said === ''
      earlier.hidden = held.before === null || held.before === 0 || held.pieces.length === 0
      earlier.disabled = held.reading
      classOn(body, 'is-going', held.going)
      foot.update()
    },
  }
}
