// One file of a project's tree, edited in the page: all of it read (`source`),
// written in a box, and saved by one press (`save`) where it is still what was
// read — its blob's id is what the press says it saw, so a file an agent wrote
// since is never written over. What is typed stays while the page is open, by
// the file, and a save that was refused keeps it. Read once there is a file to
// edit (`tree-screen.js`).
//
// Drawn as the TUI's editor draws a file: numbered down the side and in its colours, which the
// machine sends with it (`spans`, `code-colour.js`) and are laid under the box as it is typed in.
// A line somebody changed is plain until the file is read again: no highlighter is loaded here.

import { keyOf } from '../controls.js'
import { classOn, el, into, textIn } from '../dom.js'
import { deliver } from './acts.js'
import { paintCode, spansKept } from './code-colour.js'
import { button, sureButton } from './make.js'
import { dialogOf } from './over.js'
import { machineOf } from './place.js'
import { treePath, whySaid } from './trees.js'

/** The machine's own bound on what is opened and saved (`SOURCE_MOST`), in bytes. */
export const SOURCE_MOST = 256 * 1024

/** Why what is in the box is not saved as it is, or the empty string. */
export function unsavedWhy(one) {
  if (one.blob === '') return 'It has not been read.'
  if (one.words === one.text) return 'Nothing in it changed.'
  const bytes = new TextEncoder().encode(one.words).length
  if (bytes > SOURCE_MOST) return `${bytes - SOURCE_MOST} bytes too long to save here.`
  return one.words.includes('\0') ? 'It holds a character no text file has.' : ''
}

/** What a save sends: all of it, where it still is what was read. */
export function saveBody(at, one, key, rev) {
  return {
    project: at.tree.project,
    task: at.tree.of,
    path: at.path,
    text: one.words,
    was: one.blob,
    key,
    rev,
  }
}

/** The editor of one screen. `open({ tree, path, saves })`, with `saves` whether Save is pressed here. */
export function editorOf(ctx) {
  const node = dialogOf('wline wedit', 'Edit a file')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  into(head, title, button('Close', { kind: 'sheet-close', does: () => node.close() }))
  const body = el('div', { class: 'wline-in' })
  const where = el('p', { class: 'quiet wline-at' })
  const why = el('p', { attrs: { role: 'status' } })
  const input = el('textarea', {
    class: 'wedit-text',
    attrs: {
      rows: '18',
      wrap: 'off',
      spellcheck: 'false',
      autocapitalize: 'off',
      autocomplete: 'off',
      autocorrect: 'off',
      'aria-label': 'What is in it',
    },
  })
  // The numbers down the side and the colours under the box, moved with it as it scrolls.
  const gutter = el('pre', { class: 'wedit-gutter', attrs: { 'aria-hidden': 'true' } })
  const paint = el('pre', { class: 'wedit-paint', attrs: { 'aria-hidden': 'true' } })
  const code = into(
    el('div', { class: 'wedit-code' }),
    gutter,
    into(el('div', { class: 'wedit-stack' }), paint, input),
  )
  let painting = 0
  /** The lines as they are in the box, coloured where they are still what was read. */
  function painted() {
    const one = open === null ? null : is()
    if (one === null) return
    const now = one.words.split('\n')
    const kept = spansKept(one.text.split('\n'), now, one.spans)
    paint.replaceChildren(
      ...now.map((line, n) => paintCode(el('span', { class: 'wedit-line' }), `${line}\n`, kept[n])),
    )
    const count = now.length
    if (gutter.tadeCount !== count) {
      gutter.tadeCount = count
      gutter.textContent = Array.from({ length: count }, (_, n) => n + 1).join('\n')
    }
    scrolled()
  }
  function scrolled() {
    paint.scrollTop = input.scrollTop
    paint.scrollLeft = input.scrollLeft
    gutter.scrollTop = input.scrollTop
  }
  input.addEventListener('scroll', scrolled)
  const save = button('Save', { kind: 'main', does: () => void saved() })
  const again = sureButton('Read it again', () => void read(open, true), {
    sure: 'Throw away what you wrote here? Press again',
  })
  const fresh = button('Read it again', { does: () => void read(open, true) })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  const foot = into(el('div', { class: 'wline-foot' }), save, again, fresh)
  into(body, where, why, code, foot, came)
  into(node, head, body)

  /** What was read and typed, by the file, while this page is open. */
  const all = new Map()
  let open = null
  globalThis.addEventListener('beforeunload', (event) => {
    if ([...all.values()].some((one) => one.words !== one.text)) event.preventDefault()
  })
  const is = () => all.get(open.id)

  input.addEventListener('input', () => {
    const one = is()
    one.words = input.value
    one.said = ''
    draw()
    // Colouring a long file is a frame's work: once a frame, however fast the keys come.
    if (typeof requestAnimationFrame !== 'function') return painted()
    cancelAnimationFrame(painting)
    painting = requestAnimationFrame(painted)
  })
  // Save with the keys every editor saves with, and nothing else of the page's.
  input.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault()
      void saved()
    }
    event.stopPropagation()
  })

  function draw() {
    if (open === null) return
    const one = is()
    textIn(title, open.path)
    const of = open.tree.of === '' ? `${open.tree.project}, its own checkout` : open.tree.of
    textIn(where, of)
    const readable = one.blob !== ''
    const said = one.reading && !readable ? 'Loading…' : one.why
    textIn(why, said)
    classOn(why, 'ld-s', one.reading && !readable)
    why.hidden = said === ''
    code.hidden = !readable
    input.hidden = !readable
    // Put in the box, it opens at its first line: a value set leaves the caret at its end,
    // and the focus after it would scroll there.
    if (readable && input.value !== one.words) {
      input.value = one.words
      input.setSelectionRange?.(0, 0)
      input.scrollTop = 0
      painted()
    }
    input.readOnly = !open.saves || one.sending
    const changed = one.words !== one.text
    save.hidden = !open.saves || !readable
    save.disabled = one.sending || one.reading || unsavedWhy(one) !== ''
    // Reading it again throws away what was typed, so that asks twice; with nothing typed, once.
    again.hidden = !readable || !changed
    fresh.hidden = (readable && changed) || one.reading
    textIn(came, one.said)
    classOn(came, 'is-bad', one.bad === true)
    came.hidden = one.said === ''
  }

  function say(one, said, bad = false) {
    one.said = said
    one.bad = bad
    draw()
  }

  /**
   * All of it as it is now. `anew` puts what was read in the box; otherwise
   * what was typed stays, and a file that moved under it is said.
   */
  async function read(at, anew) {
    if (at === null) return
    const one = all.get(at.id)
    one.reading = true
    draw()
    const answer = await ctx.ask('GET', treePath(at.tree, 'source', { path: at.path }))
    one.reading = false
    const page = answer.status === 200 ? answer.body : null
    if (page === null) {
      say(one, 'The machine did not answer.', true)
      return
    }
    if (page.why !== null) {
      Object.assign(one, { why: `${whySaid(page.why)} It is edited at the machine.`, blob: '' })
      Object.assign(one, { text: '', words: '', spans: null })
      say(one, '')
      return
    }
    const moved = one.blob !== '' && page.blob !== one.blob
    if (anew || one.blob === '' || one.words === one.text) {
      Object.assign(one, { blob: page.blob, text: page.text, words: page.text, why: '', key: null })
      one.spans = page.spans ?? null
      if (open?.id === at.id) painted()
      // What came of a save stays said; reading it again on a press says what that did.
      if (anew) say(one, moved ? 'It is as it is now.' : '')
      else draw()
    } else if (moved) {
      say(
        one,
        'It changed at the machine since you opened it, so it was not saved. What you wrote is still here: keep what you need, then read it again.',
        true,
      )
    } else draw()
  }

  async function saved() {
    const at = open
    const one = at === null ? null : is()
    if (one === null || !at.saves || one.sending || unsavedWhy(one) !== '') return
    // The same words of the same file again keep their key, so nothing is written twice.
    const same = one.key !== null && one.keyFor === `${one.blob}\n${one.words}`
    const key = same ? one.key : keyOf()
    Object.assign(one, { sending: true, key, keyFor: `${one.blob}\n${one.words}` })
    say(one, 'Saving…')
    const got = await deliver(ctx, 'save', saveBody(at, one, key, ctx.revOf()))
    one.sending = false
    if (got.ok) {
      // What was saved is what is read next; until then its changed lines stay plain.
      one.spans = spansKept(one.text.split('\n'), one.words.split('\n'), one.spans)
      one.text = one.words
      one.key = null
      say(one, got.said)
      await read(at, false)
      return
    }
    if (got.lost !== true) one.key = null
    say(one, got.said, true)
    // Refused, it may be because the file moved: that is said where it did.
    if (got.lost !== true && got.unsure !== true) await read(at, false)
  }

  return {
    node,
    open({ tree, path, saves }) {
      const id = `${machineOf(ctx)} ${treePath(tree, 'source', { path })}`
      if (!all.has(id)) {
        all.set(id, {
          blob: '',
          text: '',
          words: '',
          why: '',
          said: '',
          bad: false,
          reading: false,
          sending: false,
          key: null,
          keyFor: '',
          spans: null,
        })
      }
      open = { id, tree, path, saves }
      draw()
      if (!node.open) node.showModal()
      const one = is()
      void read(open, false).then(() => {
        if (open?.id === id && one.blob !== '') input.focus()
      })
    },
    close() {
      if (node.open) node.close()
      open = null
    },
  }
}
