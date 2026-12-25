// One line of a file or of a change, told to the agent whose work it is: which
// lines can be pressed, and what is written before it goes in that agent's box —
// or kept as a comment on that line, a draft until Send all sends them all as
// one `review`. Nothing else is sent from here: words put in the box wait
// there until Send is pressed.
// Read once there is a line to press (`tree-screen.js`), not with the page.

import { classOn, el, into, textIn } from '../dom.js'
import { press, standing } from './acts.js'
import { NOT_KEPT } from './composer.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { boxesOf, boxName } from './unsent.js'

/** That Send all opens a stopped agent again where it left off (`reopen`), said before the press. */
export const reopens = ({ agent, how }) =>
  how === 'reopen' ? `${agent} has stopped: Send all opens it again where it left off.` : ''

/** `REVIEW_MOST`, `BOUNDS.review` and `BOUNDS.said`. */
export const REVIEW_MOST = 50
export const REVIEW_WORDS_MOST = 8_000
export const COMMENT_MOST = 2_000

/** What goes in the box: where the line is, and what the person says of it. */
export function lineSaid({ path, line, removed = false, sha = '' }, words) {
  const at = `${path.replace(/\s+/g, ' ')}:${line}`
  const of = `${removed ? ' (removed)' : ''}${sha === '' ? '' : ` in ${sha.slice(0, 7)}`}`
  return `${at}${of}: ${words.trim()}`
}

/** Where one agent's comments are kept, each under the line it is on (`lineSaid` of no words). */
export const commentsName = (key) => boxName(key, 'comment')
const commentName = (key, of) => boxName(key, 'comment', lineSaid(of, ''))

/** Where a comment is, out of what it is kept under (`lineSaid` of no words), or null. */
export function placeOf(at) {
  const got = /^(.*):(\d+)( \(removed\))?(?: in ([0-9a-f]{7,40}))?: $/s.exec(at)
  if (got === null || got[1] === '') return null
  return { path: got[1], line: Number(got[2]), side: got[3] ? 'old' : 'new', commit: got[4] ?? '' }
}

/** What Send all sends: where each is and the words, never a line; and why not (`over`). */
export function reviewOf(comments) {
  const sent = []
  const names = []
  for (const one of comments) {
    const at = placeOf(one.at)
    if (at === null) continue
    sent.push({ ...at, words: one.words })
    names.push(one.name)
  }
  const words = sent.reduce((all, one) => all + one.words.length, 0)
  const long = sent.find((one) => one.words.length > COMMENT_MOST)
  const over =
    sent.length > REVIEW_MOST
      ? `${sent.length - REVIEW_MOST} comments too many: take some out.`
      : long !== undefined
        ? `${long.path}:${long.line} is ${long.words.length - COMMENT_MOST} characters too long.`
        : words > REVIEW_WORDS_MOST
          ? `${words - REVIEW_WORDS_MOST} characters too long: say less.`
          : null
  return { comments: sent, names, over }
}

/** A kept comment as it is drawn and sent: where it is, from its name, and its words. */
const commentOf = ({ name, words }) => ({
  name,
  at: name.slice(name.lastIndexOf('\u001f') + 1),
  words,
})

/**
 * The lines in `node` as something to press, by a tap, a click or the keyboard.
 * A line is a child with a `tadeLine` (`{ line, removed, words }`), and `pick`
 * is told the one that was pressed, with `beside(by)` for the line that many
 * under it or null: a thumb is wider than a line. `update(on, label)` says
 * whether they are. A long change has thousands of lines, so they are gone over
 * only where `tadeDrawn` says more were drawn.
 */
function pickLines(node, pick) {
  let on = false
  let drawn = null
  const lines = () => [...node.querySelectorAll('.dl')].filter((one) => one.tadeLine !== undefined)
  const lineAt = (target) => {
    const one = target?.closest?.('.dl')
    return on && one?.tadeLine !== undefined ? one : null
  }
  /** One of them is what the tab key reaches, and the arrows move from it. */
  function reach(one) {
    for (const each of node.querySelectorAll('.dl[tabindex="0"]'))
      each.setAttribute('tabindex', '-1')
    one.setAttribute('tabindex', '0')
  }
  /** A line as `pick` is told it, reached by the tab key from then on. */
  function picked(one) {
    reach(one)
    return {
      ...one.tadeLine,
      beside(by) {
        const all = lines()
        const next = all[all.indexOf(one) + by]
        return next === undefined ? null : picked(next)
      },
    }
  }
  node.addEventListener('click', (event) => {
    const one = lineAt(event.target)
    // Words being picked out to copy are not a press.
    if (one === null || globalThis.getSelection?.()?.isCollapsed === false) return
    pick(picked(one))
  })
  node.addEventListener('keydown', (event) => {
    const one = lineAt(event.target)
    if (one === null || event.ctrlKey || event.metaKey || event.altKey) return
    const all = lines()
    const at = all.indexOf(one)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
    if (event.key === 'Enter' || event.key === ' ') pick(picked(one))
    else if (to === undefined) return
    else if (all[to] !== undefined) {
      reach(all[to])
      all[to].focus()
    }
    // The page's own arrows move through its lists.
    event.preventDefault()
    event.stopPropagation()
  })
  return {
    update(is, label) {
      if (is) node.setAttribute('aria-label', label)
      if (is === on && drawn === node.tadeDrawn) return
      on = is
      drawn = node.tadeDrawn
      classOn(node, 'is-pick', is)
      if (!is) {
        for (const name of ['role', 'aria-label']) node.removeAttribute(name)
        for (const one of lines())
          for (const name of ['role', 'tabindex', 'aria-selected']) one.removeAttribute(name)
        return
      }
      node.setAttribute('role', 'listbox')
      const all = lines()
      for (const one of all) {
        if (one.getAttribute('role') === 'option') continue
        one.setAttribute('role', 'option')
        one.setAttribute('aria-selected', 'false')
        one.setAttribute('tabindex', '-1')
      }
      if (all.length > 0 && node.querySelector('.dl[tabindex="0"]') === null) reach(all[0])
    },
  }
}

/** Where the words are written, kept for that line until they are in its agent's box. */
function lineDialog(ctx) {
  const node = dialogOf('wline', 'Say something about this line')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  const close = button('Close', { kind: 'sheet-close', does: () => node.close() })
  into(head, title, close)
  const form = el('form', { class: 'wline-in' })
  const where = el('code', { class: 'wline-at' })
  const line = el('pre', { class: 'wline-line' })
  const input = el('textarea', { attrs: { rows: '3', 'aria-label': 'What to say about it' } })
  const put = button('Put it in its message', { kind: 'main' })
  put.setAttribute('type', 'submit')
  const comment = button('Add as a comment', { does: () => commented() })
  const kept = el('p', { class: 'quiet wline-kept' })
  const said = el('p', {
    class: 'quiet',
    text: 'A message is sent when you press Send there; comments, all together, when you send them.',
  })
  const above = button('Line above', { does: () => move(-1) })
  const below = button('Line below', { does: () => move(1) })
  const top = into(el('div', { class: 'wline-foot' }), where, above, below)
  const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
  into(
    form,
    top,
    line,
    kept,
    input,
    loosely,
    into(el('div', { class: 'wline-foot' }), put, comment, said),
  )
  into(node, head, form)
  let open = null

  const boxes = boxesOf(ctx, () => {
    if (node.open) wrote()
  })
  const name = () => boxName(open.row.key, 'line', lineSaid(open.of, ''))
  function wrote() {
    const words = boxes.words(name())
    if (input.value !== words) input.value = words
    loosely.hidden = !boxes.isLoose(name())
    const before = boxes.words(commentName(open.row.key, open.of))
    textIn(kept, before.trim() === '' ? '' : `Your comment here: ${before.trim()}`)
    kept.hidden = before.trim() === ''
    textIn(
      comment.querySelector('.btn-words'),
      kept.hidden ? 'Add as a comment' : 'Comment this instead',
    )
  }
  /** Kept on the line as a comment, in place of one there was, until all are sent. */
  function commented() {
    if (open === null || input.value.trim() === '') return input.focus()
    const { row, of } = open
    boxes.keep(commentName(row.key, of), input.value)
    boxes.keep(name(), '')
    node.close()
    ctx.paint?.()
  }
  input.addEventListener('input', () => {
    boxes.keep(name(), input.value)
    wrote()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (open === null) return
    const { row, of } = open
    boxes.keep(name(), '')
    node.close()
    ctx.tell(row, lineSaid(of, input.value))
  })
  function show() {
    const { of } = open
    textIn(where, lineSaid(of, '').slice(0, -2))
    textIn(line, of.words === '' ? ' ' : of.words)
    wrote()
  }
  /** The line beside it instead, with what is written, unless that has words of its own. */
  function move(by) {
    const next = open.of.beside(by)
    if (next === null) return
    const was = name()
    open.of = { ...open.of, ...next }
    if (boxes.words(name()) === '') {
      boxes.keep(was, '')
      boxes.keep(name(), input.value)
    }
    show()
  }
  return {
    node,
    boxes,
    /** `of`: `{ path, line, removed, sha, words, beside }`; `row` the agent whose work it is. */
    open(row, of) {
      open = { row, of }
      textIn(title, `Tell ${row.name}`)
      show()
      if (!node.open) node.showModal()
      input.focus()
    },
    close() {
      if (node.open) node.close()
    },
  }
}

/**
 * Drafts kept over a screen for one agent, with a press to take each out and
 * Send all as one act (`of.verb`) where it may be told something now; sent,
 * they are cleared. A change's line comments are one (`review`), a document's
 * passages another (`doc-comments.js`'s `annotate`). `of`: `under(at)`, the
 * name they are kept under; `place(one)`, what is drawn of where one is;
 * `asked(comments, at)`, `{ typed, names, over }`; `loose`, whether a browser
 * that keeps nothing is said.
 */
export function draftsBar(ctx, boxes, of) {
  const node = el('section', { class: 'wcomments', attrs: { 'aria-label': 'Your comments' } })
  const head = el('p', { class: 'wcomments-head' })
  const list = el('ol', { class: 'wcomments-list' })
  const send = button('', { kind: 'main', does: () => void sent() })
  const why = el('p', { class: 'quiet' })
  const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  into(node, head, list, loosely, into(el('div', { class: 'wline-foot' }), send, why), came)
  node.hidden = true
  let at = null
  let sending = false
  let left = { said: '', bad: false }

  const all = () => (at === null ? [] : boxes.under(of.under(at)).map(commentOf))

  async function sent() {
    if (at?.can !== true || sending) return
    const comments = all()
    const asked = of.asked(comments, at)
    if (asked.names.length === 0 || asked.over !== null) return
    sending = true
    left = { said: 'Sending…', bad: false }
    draw()
    const got = await press(ctx, at.row, of.verb, asked.typed)
    sending = false
    // Only what was sent is cleared: one added while it went stays.
    const went = new Set(asked.names)
    if (got.ok)
      for (const one of comments)
        if (went.has(one.name) && boxes.words(one.name) === one.words) boxes.keep(one.name, '')
    left = { said: got.said, bad: !got.ok }
    draw()
    ctx.paint?.()
  }

  function draw() {
    const comments = all()
    node.hidden = at === null || (comments.length === 0 && left.said === '')
    if (node.hidden) return
    const many = comments.length === 1 ? 'comment' : 'comments'
    textIn(
      head,
      comments.length === 0 ? '' : `${comments.length} ${many} for ${at.row.name}, not sent yet`,
    )
    head.hidden = comments.length === 0
    // A browser that keeps nothing has them while the page is open, and asks before it closes.
    loosely.hidden = !of.loose || !boxes.isLoose(of.under(at))
    list.replaceChildren(
      ...comments.map((one) =>
        into(
          el('li'),
          of.place(one),
          el('p', { class: 'say-text', text: one.words.trim() }),
          button('Take it out', {
            does: () => {
              boxes.keep(one.name, '')
              draw()
              ctx.paint?.()
            },
          }),
        ),
      ),
    )
    const { over } = of.asked(comments, at)
    textIn(send.querySelector('.btn-words'), `Send all to ${at.row.name}`)
    send.hidden = !at.can || comments.length === 0
    send.disabled = sending || over !== null
    const said = !at.can
      ? `It cannot be sent them now${at.why === '' ? '' : `: ${at.why}`}.`
      : over || reopens({ agent: at.row.name, how: at.how })
    textIn(why, said)
    why.hidden = said === '' || comments.length === 0
    textIn(came, left.said)
    classOn(came, 'is-bad', left.bad)
    came.hidden = left.said === ''
  }

  return {
    node,
    /** Whose drafts are open: `{ row, ... }` of the agent whose they are, or null. */
    update(next) {
      const was = at === null ? null : of.under(at)
      if (next === null) at = null
      else {
        const can = standing(next.row, of.verb, ctx.session())
        at = { ...next, can: can.kind === 'yes', why: can.why, how: can.how }
      }
      if ((at === null ? null : of.under(at)) !== was) left = { said: '', bad: false }
      draw()
    },
    /** Which have a draft, by their name. */
    names: () => new Set(all().map((one) => one.name)),
  }
}

/** One agent's comments on its work, over the screen: sent as one `review`. */
const commentsBar = (ctx, boxes) =>
  draftsBar(ctx, boxes, {
    verb: 'review',
    under: (at) => commentsName(at.row.key),
    place: (one) => el('code', { class: 'wline-at', text: one.at.replace(/: $/, '') }),
    asked: (comments) => {
      const review = reviewOf(comments)
      return { typed: { comments: review.comments }, names: review.names, over: review.over }
    },
  })

/** The lines of one screen. `ctx.tell(row, words)` puts words in that agent's box. */
export function linesOf(ctx) {
  const dialog = lineDialog(ctx)
  const held = new WeakMap()
  const bar = commentsBar(ctx, dialog.boxes)
  return {
    node: dialog.node,
    close: dialog.close,
    /** The comments on one agent's work, kept over its screens. */
    bar: bar.node,
    /** Whose work the screen is of, where it is an agent's: `row` or null. */
    comments: (row) => bar.update(row?.task === undefined ? null : { row }),
    /** Lines were drawn in `node`, of the file at `path`: to be told to `who.row`, or to nobody. */
    see(node, path, who) {
      let one = held.get(node)
      if (one === undefined) {
        const lines = pickLines(node, (of) =>
          dialog.open(one.who.row, { ...of, path: one.path, sha: one.who.sha }),
        )
        one = { lines }
        held.set(node, one)
      }
      one.path = path
      one.who = who
      const label = `Lines of ${path}. Press one to tell ${who?.row.name ?? ''} about it`
      one.lines.update(who !== null, label)
      // The lines with a comment on them, gone over only where those or the lines moved.
      const names = who === null ? new Set() : bar.names()
      const mark = `${[...names].join('\n')}\n${path}\n${who?.sha ?? ''}`
      if (one.mark === mark && one.drawn === node.tadeDrawn) return
      one.mark = mark
      one.drawn = node.tadeDrawn
      for (const line of node.querySelectorAll('.dl')) {
        if (line.tadeLine === undefined) continue
        const of = { ...line.tadeLine, path, sha: who?.sha ?? '' }
        classOn(line, 'is-said', who !== null && names.has(commentName(who.row.key, of)))
      }
    },
  }
}
