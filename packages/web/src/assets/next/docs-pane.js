// A document, whole: its words a piece at a time as it is read, its pictures,
// and under it what can be decided about it. What is decided is about the
// writing that was read: written again since, it is read again first.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { markdownIn } from '../markdown.js'
import { CLOSE_WORD, decidedSaid, docPath, drawnAs, readerOf, startsOf, wroteSaid } from './docs.js'
import { nameOf } from './folds.js'
import { handedFrom } from './hand.js'
import { handLineOf } from './hand-line.js'
import { button, foldable, linkButton, sureButton, topHeading } from './make.js'
import { opensPicture } from './picture-open.js'
import { HOME, pathOf } from './place.js'
import { whySaid } from './words.js'
import { hostsOf, parts } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** What going ahead is called; closing is `CLOSE_WORD` (`docs.js`), which the list says too. */
export const GO_WORD = 'Go ahead'

/** How near its end the next piece is read. */
const NEAR = 1_600
/** How long the words with a decision may be (`BOUNDS.said`). Longer is said, and never cut. */
export const NOTE_MOST = 2_000

/** How long the reason a document is deleted for may be (`BOUNDS.reason`). */
const WHY_MOST = 1_000

/** Drawn in `node`, the page's own until the first document is opened (`docsLater`). */
export function docsPaneOf(
  ctx,
  node = el('main', { class: 'pane doc-pane', attrs: { tabindex: '-1' } }),
) {
  node.hidden = true
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to the list',
    does: () => ctx.back(),
  })
  const title = el('h2')
  const sub = el('span', { class: 'sub' })
  const acts = el('div', { class: 'acts' })
  const agent = el('a', { class: 'btn', text: 'Open its agent' })
  const all = el('a', { class: 'btn to-all', text: 'All documents' })
  const link = linkButton(ctx, () => doc() && { ...doc(), kind: 'document' })
  into(acts, agent, link, all)
  into(head, back, title, sub, acts)
  const scroll = el('div', {
    class: 'scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The document' },
  })
  const col = el('article', { class: 'col doc' })
  const meta = el('p', { class: 'quiet doc-meta' })
  const again = el('div', { class: 'doc-again', attrs: { role: 'status' } })
  into(
    again,
    el('p', { text: 'It was written again since you opened it.' }),
    button('Read the new one', { kind: 'main', does: () => reader.again() }),
  )
  const pages = el('div', { class: 'doc-pages' })
  const foot = el('div', { class: 'doc-foot', attrs: { role: 'status' } })
  const footSaid = el('p', { class: 'quiet' })
  const retry = button('Try again', { does: () => reader.retry() })
  into(foot, footSaid, retry)
  into(col, meta, again, pages, foot)
  into(scroll, col)
  const decide = decideOf()
  into(node, head, scroll, decide.node)

  let row = null
  let view = null
  let drawn = null
  // Comments on its passages, read when one is first opened (`doc-comments.js`).
  let notes = null
  let unnoted = ''
  const noted = () => {
    notes ??= import('./doc-comments.js')
      .then((one) => one.docComments(ctx, { pages, col, scroll, node }))
      // Said with who wrote it; the document reads the same without them.
      .catch((err) => {
        unnoted = `comments could not be read here (${err?.message ?? err})`
      })
    // A file nobody handed over is only read: no comments on it, and no share.
    void notes.then((one) => one?.update(row, view, doc()?.loose ? null : row && doc()))
  }
  const reader = readerOf(ctx, () => {
    if (row === null) return
    // One the machine has no record of is gone: its list, as a gone agent is (`goneTo`).
    // Deleted or never written is still there to be closed, so it is drawn.
    if (reader.held().why === 'none') ctx.go({ ...ctx.place(), task: null, item: null }, 'replace')
    else draw()
  })
  scroll.addEventListener('scroll', () => near(), { passive: true })

  function near() {
    if (row === null || node.hidden || drawnAs(row.of.name) === 'page') return
    if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < NEAR) reader.more()
  }

  /** What is known of it: as it was read, else as its row says it. */
  const doc = () => reader.held().row ?? row?.doc ?? null

  // ── its words ─────────────────────────────────────────────────────────────

  /**
   * An `.html` document as the page it is, in a frame that runs no script, sends no form and loads
   * nothing from anywhere (`headers.ts`'s `FRAMED_CSP`): made again where it was written again.
   */
  function pageIn(held) {
    const { task, name } = row.of
    const is = held.row?.state === 'written' ? [{ key: `${task} ${name} ${held.row.at}` }] : []
    keyed(
      pages,
      is,
      (one) => one.key,
      () =>
        el('iframe', {
          class: 'doc-page',
          attrs: { sandbox: '', title: name, src: docPath('page', { task, name }) },
        }),
      () => {},
    )
    return is.length > 0
  }

  function wordsIn() {
    const held = reader.held()
    const as = drawnAs(row.of.name)
    classOn(node, 'is-page', as === 'page')
    if (as === 'page' && pageIn(held)) {
      again.hidden = !written()
      foot.hidden = true
      return
    }
    keyed(
      pages,
      as === 'page' ? [] : held.pieces,
      (one) => one.key,
      () => (as === 'plain' ? el('pre', { class: 'doc-plain' }) : el('div', { class: 'ui-md' })),
      (page, one) => {
        if (page.tadeWords === one.words) return
        page.tadeWords = one.words
        if (as === 'plain') return textIn(page, one.words)
        markdownIn(page, one.words)
        for (const said of page.querySelectorAll('[data-picture]')) pictureOf(said)
      },
    )
    again.hidden = !written()
    const why = held.failed
      ? 'The machine did not answer.'
      : held.why !== null
        ? `There is nothing to read here: ${whySaid(held.why)}.`
        : held.reading
          ? 'Loading…'
          : held.next === null && held.pieces.length === 0
            ? 'It is empty.'
            : ''
    textIn(footSaid, why)
    classOn(footSaid, 'ld-s', why === 'Loading…')
    foot.hidden = why === ''
    retry.hidden = !(held.failed || held.why === 'busy' || held.why === 'unread')
  }

  /** Whether it is another writing of it now than the one drawn here. */
  function written() {
    const held = reader.held()
    if (held.moved) return true
    const live = row.live ? row.doc : null
    return live !== null && held.row !== null && Date.parse(live.at) > Date.parse(held.row.at)
  }

  /** A picture the document shows, out of its own folder, once it is near being seen. */
  function pictureOf(said) {
    const words = said.textContent
    const src = said.getAttribute('data-picture')
    const box = el('span', { class: 'doc-picture' })
    const line = el('span', { class: 'quiet', text: `Picture: ${words}` })
    into(box, line)
    said.replaceWith(box)
    const of = { task: row.of.task, name: row.of.name }
    const load = async () => {
      const path = docPath('picture', { task: of.task, name: of.name, src })
      const answer = await ctx.ask('GET', path)
      const got = answer.status === 200 ? answer.body : null
      if (got === null || got.why !== null) {
        const why = got === null ? 'the machine did not answer' : whySaid(got.why)
        textIn(line, `Picture: ${words}. ${why[0].toUpperCase()}${why.slice(1)}.`)
        return
      }
      const shown = `data:${got.type};base64,${got.data}`
      const img = el('img', { attrs: { alt: words, src: shown } })
      // Opened whole over the page, never as a page of its own.
      const whole = el('a', { class: 'doc-picture-open', attrs: { href: shown } })
      opensPicture(whole, () => words)
      box.replaceChildren(into(whole, img))
    }
    if (globalThis.IntersectionObserver === undefined) {
      void load()
      return
    }
    const seen = new IntersectionObserver(
      (all) => {
        if (!all.some((one) => one.isIntersecting)) return
        seen.disconnect()
        void load()
      },
      { root: scroll, rootMargin: '600px' },
    )
    seen.observe(box)
  }

  // ── what is decided ───────────────────────────────────────────────────────

  function decideOf() {
    const box = el('section', {
      class: 'decide doc-decide',
      attrs: { 'aria-label': 'What you decide about it' },
    })
    const inner = el('div', { class: 'in' })
    const top = el('div', { class: 'doc-top' })
    const asks = el('h3')
    // On a phone it is one line until it is wanted: the document has the room.
    const fold = button('', {
      kind: 'doc-fold',
      does: () => {
        opens(!isOpen)
        // On a screen too short for both, what is decided is what is seen.
        if (isOpen) node.scrollTop = node.scrollHeight
      },
    })
    into(top, asks, fold)
    let isOpen = false
    const asked = el('div', {
      class: 'asked-of scrolls',
      attrs: { tabindex: '0', role: 'region', 'aria-label': 'What it asks you' },
    })
    const words = foldable('doc-asked', 220)
    into(asked, words.node)
    const note = el('p', { class: 'quiet' })
    const field = el('div', { class: 'composer' })
    const input = el('textarea', { attrs: { rows: '1', 'aria-label': 'Your answer, or a note' } })
    into(field, input)
    const long = el('p', { class: 'came is-bad', attrs: { role: 'status' } })
    const line = el('div', { class: 'row-btn' })
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    const answer = button('Answer its agent', { does: () => void go('answer') })
    const yes = el('span', { class: 'slot-btn' })
    // One press: closing one keeps it, and it is read again in the list of what was decided.
    const nothing = button(CLOSE_WORD, { does: () => void go('nothing') })
    // Deleted for the reason typed in the box, which the journal keeps (`discard`).
    const drop = el('span', { class: 'slot-btn' })
    into(line, yes, answer, nothing, drop)
    const handed = handLineOf(ctx)
    into(inner, top, asked, note, field, long, line, came, handed.node)
    into(box, inner)
    /** What is typed about each, kept while this page is open. */
    const kept = new Map()
    /** A press that got no answer, and its key: the same press again is the same one. */
    let lost = null
    let sending = false
    let yesIs = ''
    let dropIs = ''

    const fit = () => {
      input.style.height = ''
      if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 140)}px`
    }
    const opens = (to) => {
      isOpen = to
      classOn(box, 'is-open', to)
      fold.setAttribute('aria-expanded', to ? 'true' : 'false')
      if (row !== null) update()
    }
    const say = (said, ok) => {
      textIn(came, said)
      classOn(came, 'is-bad', !ok)
      came.hidden = said === ''
    }
    input.addEventListener('input', () => {
      if (input.value === '') kept.delete(row?.key)
      else kept.set(row?.key, input.value)
      fit()
      update()
    })
    globalThis.addEventListener('beforeunload', (event) => {
      if ([...kept.values()].some((one) => one.trim() !== '')) event.preventDefault()
    })

    async function go(decision) {
      const of = row
      const said = input.value.trim()
      const is = doc()
      if (of === null || is === null || sending || said.length > NOTE_MOST) return
      if (decision === 'answer' && said === '') return
      const host = hostOf()
      if (host === null) return
      const same =
        lost !== null && lost.of === of.key && lost.decision === decision && lost.said === said
      const key = same ? lost.key : keyOf()
      sending = true
      say('Sending…', true)
      update()
      const starts = startsOf(view.rows, is).join(', ')
      const typed = { doc: is, decision, said, starts }
      // An answer goes to Tade, which tells its agent — opening it again where
      // it is not running — or queues what follows, and writes it down once.
      const got = await pressOn(ctx, host, 'decide', typed, key)
      if (got.handed !== undefined) handedFrom(of.key, got.handed)
      sending = false
      lost = got.lost === true ? { of: of.key, decision, said, key } : null
      if (got.ok) kept.delete(of.key)
      if (row?.key !== of.key) return
      if (got.ok) input.value = ''
      fit()
      say(got.said, got.ok)
      reader.look()
      update()
    }

    /** Delete it, for the reason in the box: two presses, and the reason is written down. */
    async function discard() {
      const of = row
      const why = input.value.trim()
      const is = doc()
      if (of === null || is === null || sending || why === '' || why.length > WHY_MOST) return
      const host = hostOf()
      if (host === null) return
      sending = true
      say('Sending…', true)
      update()
      const got = await pressOn(ctx, host, 'discard', { doc: is, why })
      sending = false
      if (got.ok) kept.delete(of.key)
      if (row?.key !== of.key) return
      if (got.ok) input.value = ''
      fit()
      say(got.said, got.ok)
      reader.look()
      update()
    }

    /** Its project: what a decision about it is sent to. */
    function hostOf() {
      return hostsOf(ctx.store(), HOME).find((one) => one.project === row.project) ?? null
    }

    function update() {
      const is = doc()
      box.hidden = row === null || is === null || is.loose === true
      if (box.hidden) return
      const decided = is.decided
      const host = hostOf()
      const can =
        host === null
          ? { kind: 'no', why: `${row.project} is not open now` }
          : standingOn(host, 'decide', ctx.session())
      const may = can.kind === 'yes' && !written()
      const starts = startsOf(view.rows, is)
      textIn(
        asks,
        decided !== null ? 'Decided' : is.asked === null ? 'Decide about it' : 'It asks you',
      )
      classOn(asks, 'is-done', decided !== null)
      const word = decided === null ? 'Decide' : 'Show'
      textIn(fold.querySelector('.btn-words'), isOpen ? 'Hide' : word)
      const text = is.asked?.words ?? ''
      asked.hidden = text === ''
      words.say(text)
      const file = is.state === 'written'
      const open = may && decided === null
      const agree = may && file && decided?.approved !== true
      // An answer goes to Tade, which tells its agent or queues what follows.
      const reply = open && file
      const lines = [decidedSaid(is, view.now)]
      if (can.kind !== 'yes' && can.why !== '') lines.push(`It cannot be decided now: ${can.why}`)
      if (starts.length > 0 && decided?.approved !== true)
        lines.push(`Waiting for your approval: ${starts.join(', ')}`)
      const others = is.followed.filter((id) => !starts.includes(nameOf(id)))
      if (others.length > 0) lines.push(`Made from it: ${others.map(nameOf).join(', ')}`)
      const said = lines.filter((one) => one !== '').map((one) => `${one.replace(/\.$/, '')}.`)
      textIn(note, said.join(' '))
      note.hidden = said.length === 0
      const drops =
        host !== null && file && standingOn(host, 'discard', ctx.session()).kind === 'yes'
      field.hidden = !(open || agree || drops)
      const typed = input.value.trim()
      const over = typed.length - NOTE_MOST
      long.hidden = over <= 0
      const much = `${over} character${over === 1 ? '' : 's'} too long to send. Nothing is cut.`
      textIn(long, over > 0 ? much : '')
      const off = sending || over > 0
      line.hidden = !(open || agree || drops)
      answer.hidden = !reply
      answer.disabled = off || typed === ''
      answer.title = typed === '' ? 'Write your answer first' : ''
      nothing.hidden = !open
      nothing.disabled = off
      const want = agree ? starts.join(', ') : null
      if (yesIs !== `${row.key}|${want}`) {
        yesIs = `${row.key}|${want}`
        yes.replaceChildren(
          ...(want === null
            ? []
            : [
                sureButton(GO_WORD, () => void go('approve'), {
                  kind: 'main',
                  sure:
                    want === ''
                      ? `${GO_WORD}? Press again`
                      : `${GO_WORD}, starting ${want}? Press again`,
                }),
              ]),
        )
      }
      if (yes.firstChild !== null) yes.firstChild.disabled = off
      if (dropIs !== `${row.key}|${drops}`) {
        dropIs = `${row.key}|${drops}`
        drop.replaceChildren(
          ...(drops
            ? [
                sureButton('Delete it', () => void discard(), {
                  sure: 'Delete it, for the reason in the box? Press again',
                }),
              ]
            : []),
        )
      }
      if (drop.firstChild !== null) {
        drop.firstChild.disabled = off || typed === '' || typed.length > WHY_MOST
        drop.firstChild.title = typed === '' ? 'Write why it should go first' : ''
      }
      const hint = reply ? 'Answer its agent, or add a note' : 'Add a note'
      if (input.getAttribute('placeholder') !== hint) input.setAttribute('placeholder', hint)
      handed.update(row.key)
    }

    return {
      node: box,
      update,
      type: () => {
        opens(true)
        if (!field.hidden) input.focus()
      },
      /** Another document: what was typed for it comes back. */
      reset() {
        input.value = kept.get(row?.key) ?? ''
        // What was begun is in front of you again.
        opens(input.value !== '')
        say('', true)
        fit()
      },
    }
  }

  // ── the paint ─────────────────────────────────────────────────────────────

  function draw() {
    const is = doc()
    textIn(title, row.of.name)
    textIn(sub, `${row.project}, by ${nameOf(row.of.task)}`)
    const known = view.rows.some((one) => one.kind === 'task' && one.id === row.of.task)
    agent.hidden = !known
    agent.setAttribute('href', pathOf({ ...view.place, task: row.of.task }))
    const from = view.place.view === 'docs' ? view.place.at : ''
    all.setAttribute('href', pathOf({ ...HOME, view: 'docs', at: from }))
    textIn(
      meta,
      is === null
        ? ''
        : parts([
            wroteSaid(is, view.now),
            drawnAs(row.of.name) === 'page' ? 'Its scripts do not run here' : '',
            unnoted,
          ]),
    )
    meta.hidden = is === null
    wordsIn()
    decide.update()
    noted()
    // With its own words in, whether there is room for the next.
    near()
  }

  return {
    node,
    /** `{ row, rows, place, now, alone }`: the document that is open, and what is around it. */
    update(next) {
      view = next
      const was = row
      row = next.row
      node.hidden = row === null
      topHeading(title, next.alone)
      if (row === null) {
        notes?.then((one) => one?.update(null))
        if (was !== null) reader.close()
        drawn = null
        return
      }
      if (was?.key !== row.key) {
        scroll.scrollTop = 0
        pages.replaceChildren()
        decide.reset()
        reader.open(row.of)
      }
      // Decided elsewhere, or written again: it is asked how it stands now.
      const is = `${row.key}|${row.live}|${row.doc?.rev ?? ''}`
      if (drawn !== null && drawn !== is && was?.key === row.key) reader.look()
      drawn = is
      draw()
    },
    type: () => decide.type(),
  }
}
