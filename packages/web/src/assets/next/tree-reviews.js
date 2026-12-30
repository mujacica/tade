// A project's reviews, one with its conversations, and the one press that
// merges it. Every word in a review was written by somebody else. Merging is a
// person's: it is offered only where the machine says it may be, asks twice,
// and is about the commit that is drawn here.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { markdownIn } from '../markdown.js'
import { button, kbd, markIn, markOf, sureButton } from './make.js'
import { pathOf, treePlace } from './place.js'
import { filesPart } from './tree-files.js'
import { listReader, readySaid, reviewGroup, reviewSaid, whySaid } from './trees.js'
import { agoSaid } from './words.js'
import { momentSaid } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/**
 * The band over a change that is out for review: whether it is ready, and the
 * press. Where a required check is red where the work is, whatever the forge
 * says, it is never called ready: its press is a plain one that says so twice,
 * and its key does nothing.
 */
export function mergeBand(ctx, again) {
  const node = el('section', { class: 'band merge', attrs: { 'aria-label': 'Merging it' } })
  const words = el('p')
  const word = el('b')
  const said = el('span')
  into(words, word, said)
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const slot = el('span', { class: 'slot-btn' })
  into(node, words, slot, came)
  let view = null
  let made = ''
  let kind = 'no'
  let lost = null
  let sending = false
  const about = () => `${view.tree.project} ${view.page.review.number}`

  async function go() {
    if (sending || view.host === null) return
    const { host, page } = view
    const is = `${about()} ${page.rev}`
    const key = lost !== null && lost.is === is ? lost.key : keyOf()
    sending = true
    textIn(came, 'Sending…')
    classOn(came, 'is-bad', false)
    came.hidden = false
    const got = await pressOn(
      ctx,
      host,
      'merge',
      { review: { rev: page.rev, number: page.review.number } },
      key,
    )
    sending = false
    lost = got.lost === true ? { is, key } : null
    textIn(came, got.said)
    classOn(came, 'is-bad', !got.ok)
    again()
  }

  function pressFor(review, is) {
    if (is.kind === 'red') {
      return sureButton('Merge with red checks', () => void go(), {
        sure: `Merge ${review.said} with red checks? Press again`,
      })
    }
    const press = sureButton('Merge', () => void go(), {
      kind: 'main',
      sure: `Merge ${review.said}? Press again`,
      again: 'm',
    })
    press.append(kbd('M'))
    return press
  }

  return {
    node,
    /** The key for it: the first press asks, the second merges. */
    press() {
      if (!node.hidden && kind === 'ready') slot.firstChild?.click()
    },
    /**
     * `{ tree, host, page, checks, read }`, with `page` one review as it was read
     * and `checks` those of the tree it is out of. Until those were asked for and
     * answered (`read`) there is no press.
     */
    update(next) {
      view = next
      const { page, host } = next
      node.hidden = page === null || page.why !== null || page.review === null
      if (node.hidden) return
      const may =
        host === null
          ? { kind: 'no', why: 'its project is not open now' }
          : standingOn(host, 'merge', ctx.session())
      const is = next.read
        ? readySaid(page, may, next.checks)
        : { kind: 'no', word: '', said: 'Reading the checks here…' }
      kind = page.review.state === 'merged' ? 'no' : is.kind
      textIn(word, is.word)
      word.hidden = is.word === ''
      textIn(said, is.said)
      classOn(node, 'is-ready', kind === 'ready')
      classOn(node, 'is-red', kind === 'red' || is.red === true)
      const want = kind === 'no' ? '' : `${kind} ${is.said} ${about()} ${page.rev}`
      if (want !== made) {
        // Another review, or this one moved: a press already asked is asked again.
        made = want
        slot.replaceChildren(...(kind === 'no' ? [] : [pressFor(page.review, is)]))
        if (kind !== 'no') came.hidden = true
      }
      if (slot.firstChild !== null) slot.firstChild.disabled = sending
    },
  }
}

export function reviewsPart(ctx) {
  const node = el('div', { class: 'tree-reviews' })
  const reviews = listReader(ctx, 'reviews', 'reviews', () => ctx.paint())
  const list = el('ul', { class: 'cks' })
  const none = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const all = el('div')
  into(all, none, list)
  const one = reviewPart(ctx)
  into(node, all, one.node)
  let view = null

  function rowNode() {
    const item = el('li', { class: 'ck' })
    const words = el('div')
    into(words, into(el('b'), el('a')), el('span', { class: 'q2' }), el('p', { class: 'is-bad' }))
    return into(item, markOf('idle'), words)
  }

  return {
    node,
    list: reviews,
    press: () => one.press(),
    close() {
      reviews.close()
      one.close()
    },
    update(next) {
      view = next
      const { tree, place, now } = next
      reviews.open(tree)
      reviews.fresh(now)
      const number = /^\d+$/.test(place.at) ? place.at : ''
      all.hidden = number !== ''
      one.node.hidden = number === ''
      if (number !== '') {
        one.update({ ...next, number })
        return
      }
      one.close()
      const page = reviews.held()
      const rows = page?.reviews ?? []
      const trouble = reviews.failed() || (page?.why ?? null) !== null
      const said = reviews.failed()
        ? 'The machine did not answer.'
        : page === null
          ? 'Loading…'
          : page.why !== null
            ? whySaid(page.why)
            : rows.length === 0
              ? `No ${page.one} is open.`
              : ''
      const goodAt = reviews.goodAt()
      const ago = trouble && goodAt > 0 ? agoSaid(goodAt, now) : ''
      const note = ago === '' ? said : `As of ${ago === 'now' ? 'just now' : `${ago} ago`}: ${said}`
      textIn(none, note)
      classOn(none, 'ld-s', note === 'Loading…')
      none.hidden = note === ''
      keyed(
        list,
        rows,
        (row) => `${row.number}`,
        rowNode,
        (item, row) => {
          const [mark, words] = item.children
          markIn(mark, reviewGroup(row))
          textIn(mark.firstChild, '')
          const link = words.firstChild.firstChild
          textIn(link, `${row.said} ${row.title}`)
          link.setAttribute('href', pathOf(treePlace(view.place, tree, 'reviews', `${row.number}`)))
          textIn(words.children[1], reviewSaid(row, view.now))
          textIn(words.children[2], row.waitingOnYou ? 'It waits for you.' : '')
          words.children[2].hidden = !row.waitingOnYou
        },
      )
    },
  }
}

/** Checks of another branch say nothing about this one. */
const NOT_ITS = { state: 'unknown', checks: [], running: null }

function reviewPart(ctx) {
  const node = el('div', { class: 'review' })
  const reader = listReader(ctx, 'review', 'threads', () => ctx.paint())
  const back = el('a', { class: 'btn', text: 'All its reviews' })
  const title = el('h3')
  const meta = el('p', { class: 'quiet' })
  const out = el('a', { class: 'review-out', attrs: { target: '_blank', rel: 'noreferrer' } })
  const none = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const retry = button('Try again', { does: () => reader.again() })
  const band = mergeBand(ctx, () => reader.again())
  // Approving it, as you, at the head the screen read: the person's own verdict (`approve`).
  const verdict = el('section', { class: 'band', attrs: { 'aria-label': 'Approving it' } })
  const approve = sureButton('Approve', () => void approveIt(), {
    sure: 'Approve it as you? Press again',
  })
  const verdictCame = el('p', { class: 'came', attrs: { role: 'status' } })
  verdictCame.hidden = true
  into(verdict, approve, verdictCame)
  /** The checks where its work is: its task's own tree, or the project's where that is its branch. */
  const own = listReader(ctx, 'checks', 'checks', () => ctx.paint())
  const held = el('div', { class: 'review-held' })
  const verdicts = partOf('What people said of it')
  const checks = partOf('Its checks')
  const whole = partOf('Comments on the whole review')
  const older = el('p', { class: 'quiet lead' })
  whole.list.before(older)
  const talk = partOf('Conversations')
  const more = button('', { does: () => reader.more(reader.held()?.threads.length ?? 0) })
  const files = partOf('What it changes')
  const changed = filesPart(ctx, () => {})
  files.list.replaceWith(changed.node)
  into(talk.node, more)
  const comment = button('Comment', { does: () => void say(null) })
  const mute = el('p', { class: 'quiet lead', attrs: { role: 'status' } })
  into(whole.head, into(el('span', { class: 'r' }), comment))
  whole.head.after(mute)
  /** Where a comment is written, read once there is one to write (`tree-say.js`). */
  let saying = null
  let unread = ''
  async function say(thread) {
    const { tree } = view
    const review = reader.held()?.review
    if (!review) return
    unread = ''
    try {
      const { sayOf } = await import('./tree-say.js')
      if (saying === null) {
        saying = sayOf(ctx, () => reader.again())
        into(node, saying.node)
      }
      saying.open(tree, review, thread)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      unread = `You cannot write here: part of this page did not load. ${why}`
      ctx.paint()
    }
  }
  /** Why nothing is written from here, or the empty string. */
  function muteWhy(host, page) {
    if (host === null) return 'its project is not open there now'
    const may = standingOn(host, 'comment', ctx.session())
    if (may.kind !== 'yes') return may.why || 'this machine does not take it'
    return page.saying?.as ? '' : page.saying?.why || 'this machine does not take it'
  }
  into(held, verdicts.node, checks.node, whole.node, talk.node, files.node)
  into(node, back, title, meta, out, none, retry, band.node, verdict, held)

  /** What a press on approving or resolving came to, said under the band. */
  function came(got) {
    textIn(verdictCame, got.said)
    classOn(verdictCame, 'is-bad', !got.ok)
    verdictCame.hidden = false
    verdict.hidden = false
    reader.again()
  }

  async function approveIt() {
    const page = reader.held()
    if (view?.host === null || view?.host === undefined || page?.review == null) return
    came(
      await pressOn(ctx, view.host, 'approve', {
        review: { rev: page.rev, number: page.review.number },
      }),
    )
  }

  async function resolveIt(thread) {
    const page = reader.held()
    if (view?.host === null || view?.host === undefined || page?.review == null) return
    came(await pressOn(ctx, view.host, 'resolve', { review: page.review.number, thread }))
  }

  /** Whether this device may press `verb` on this project now. */
  const may = (verb) =>
    view?.host !== null &&
    view?.host !== undefined &&
    standingOn(view.host, verb, ctx.session()).kind === 'yes'
  let view = null

  function lineNode() {
    const item = el('li', { class: 'ck' })
    const words = el('div')
    into(words, el('b'), el('span', { class: 'q2' }))
    return into(item, markOf('idle'), words)
  }

  const saidNode = (name) =>
    into(el('li', { class: name }), el('p', { class: 'said-by' }), el('div', { class: 'ui-md' }))

  function saidIn(line, one) {
    const at = one.at === '' ? '' : `, ${momentSaid(one.at, view.now)}`
    const by = one.by === '' ? 'Somebody with no account now' : one.by
    textIn(line.firstChild, `${by}${one.bot ? ' (a robot)' : ''}${at}`)
    if (line.tadeBody === one.body) return
    line.tadeBody = one.body
    markdownIn(line.lastChild, one.body)
  }

  function threadNode() {
    const reply = button('Reply', { does: () => void say(item.tadeThread) })
    // Settled, as you: the conversation as the screen showed it (`resolve`).
    const settle = button('Resolve', { does: () => void resolveIt(item.tadeThread) })
    const item = into(
      el('li', { class: 'thread' }),
      el('p', { class: 'thread-at' }),
      el('ol'),
      reply,
      settle,
    )
    return item
  }

  function threadIn(item, thread) {
    const [where, list, reply, settle] = item.children
    item.tadeThread = thread
    reply.hidden = comment.hidden
    settle.hidden = thread.resolved || !may('resolve')
    settle.setAttribute('aria-label', `Resolve the conversation: ${thread.path || 'all of it'}`)
    const at = thread.line === null ? thread.path : `${thread.path}, line ${thread.line}`
    const said = [
      thread.path === '' ? 'About all of it' : at,
      thread.resolved ? 'resolved' : 'not resolved',
      thread.outdated ? 'about an older version' : '',
    ]
    textIn(where, said.filter((one) => one !== '').join(', '))
    classOn(item, 'is-over', thread.resolved)
    keyed(
      list,
      thread.comments.map((one, n) => ({ ...one, n })),
      (one) => `${one.n}`,
      () => saidNode(''),
      saidIn,
    )
  }

  return {
    node,
    press: () => band.press(),
    close() {
      reader.close()
      own.close()
      saying?.close()
    },
    update(next) {
      view = next
      const { tree, place, now, number } = next
      reader.open(tree, { number })
      reader.fresh(now)
      const page = reader.held()
      const row = page?.review ?? null
      back.setAttribute('href', pathOf(treePlace(place, tree, 'reviews')))
      textIn(title, row === null ? `#${number}` : `${row.said} ${row.title}`)
      textIn(meta, row === null ? '' : `${reviewSaid(row, now)}, ${row.branch} into ${row.base}`)
      meta.hidden = row === null
      out.hidden = row === null || row.url === ''
      if (row !== null && row.url !== '') {
        out.setAttribute('href', row.url)
        textIn(out, `Open it at ${new URL(row.url).host}`)
      }
      const why = reader.failed()
        ? 'The machine did not answer.'
        : page === null
          ? 'Loading…'
          : page.why === null
            ? ''
            : whySaid(page.why)
      textIn(none, why)
      classOn(none, 'ld-s', why === 'Loading…')
      none.hidden = why === ''
      retry.hidden = !(reader.failed() || (page !== null && page.why !== null))
      if (row === null) own.close()
      else {
        own.open({ project: tree.project, of: row.task })
        own.fresh(now)
      }
      const stood = own.held()
      const its = row !== null && (row.task !== '' || stood?.tree?.branch === row.branch)
      band.update({
        ...next,
        page,
        checks: its ? stood : stood && { ...stood, ...NOT_ITS },
        read: stood !== null || own.failed(),
      })
      held.hidden = row === null
      approve.hidden = row === null || row.state !== 'open' || row.decision === 'approved'
      approve.hidden ||= !may('approve')
      verdict.hidden = approve.hidden && verdictCame.hidden
      if (row === null) return
      verdicts.say(page.verdicts.length === 0 ? 'Nobody has said yes or no yet.' : '')
      keyed(
        verdicts.list,
        page.verdicts.map((one, n) => ({ ...one, n })),
        (one) => `${one.n}`,
        lineNode,
        (item, one) => {
          const bad = one.kind === 'changes requested'
          markIn(item.firstChild, one.kind === 'approved' ? 'pass' : bad ? 'fail' : 'idle')
          textIn(item.firstChild.firstChild, '')
          textIn(item.lastChild.firstChild, `${one.by}${one.bot ? ' (a robot)' : ''}`)
          const at = one.at === '' ? '' : `, ${momentSaid(one.at, now)}`
          textIn(item.lastChild.lastChild, `${one.kind}${at}`)
        },
      )
      checks.say(page.checks.length === 0 ? 'None have run on it, so Tade does not know.' : '')
      keyed(
        checks.list,
        page.checks.map((one, n) => ({ ...one, n })),
        (one) => `${one.n}`,
        lineNode,
        (item, one) => {
          const group = { passed: 'pass', failed: 'fail', running: 'work' }[one.state] ?? 'idle'
          markIn(item.firstChild, group)
          textIn(item.firstChild.firstChild, '')
          const name = item.lastChild.firstChild
          if (one.url === '') textIn(name, one.name)
          else {
            if (name.firstElementChild === null)
              name.replaceChildren(el('a', { attrs: { target: '_blank', rel: 'noreferrer' } }))
            name.firstElementChild.setAttribute('href', one.url)
            textIn(name.firstElementChild, one.name)
          }
          textIn(
            item.lastChild.lastChild,
            [one.state, one.summary].filter((x) => x !== '').join(', '),
          )
        },
      )
      const silent = muteWhy(next.host, page)
      comment.hidden = silent !== ''
      textIn(mute, silent === '' ? unread : `You cannot comment here: ${silent}`)
      mute.hidden = mute.textContent === ''
      const remarks = page.remarks ?? null
      whole.say(
        remarks === null
          ? 'Nobody could look for these, so there may be some.'
          : remarks.length === 0
            ? 'Nobody has written on all of it.'
            : '',
      )
      older.hidden = !page.older
      const away = row.url === '' ? 'where it is open' : `at ${new URL(row.url).host}`
      textIn(older, `Only the newest ${remarks?.length ?? 0} are here. The older ones are ${away}.`)
      keyed(
        whole.list,
        remarks ?? [],
        (one) => one.id,
        () => saidNode('remark'),
        saidIn,
      )
      textIn(talk.count, page.all === 0 ? '' : `${page.open} of ${page.all} not resolved`)
      talk.say(page.all === 0 ? 'Nobody has written on a line of it.' : '')
      keyed(talk.list, page.threads, (one) => one.id, threadNode, threadIn)
      const rest = page.all - page.threads.length
      more.hidden = rest <= 0
      more.disabled = reader.reading()
      textIn(more.querySelector('.btn-words'), `Show ${rest} more`)
      textIn(files.count, page.files.length === 0 ? '' : `${page.files.length}`)
      files.say(page.files.length === 0 ? 'The forge names no files.' : '')
      changed.update({
        tree,
        kind: 'patch',
        asked: { number },
        files: page.files,
        next: 0,
        key: `${number} ${page.rev.split('.')[0]}`,
      })
    },
  }
}

/** A part of a screen: its heading, why there is nothing in it, and its list. */
export function partOf(word) {
  const node = el('section', { class: 'sec' })
  const head = el('header')
  const count = el('span', { class: 'cn' })
  into(head, el('h3', { text: word }), count)
  const none = el('p', { class: 'quiet lead' })
  const list = el('ul', { class: 'cks' })
  into(node, head, none, list)
  return {
    node,
    list,
    head,
    count,
    say(words) {
      textIn(none, words)
      classOn(none, 'ld-s', words === 'Loading…')
      none.hidden = words === ''
      list.hidden = words !== ''
    },
  }
}
