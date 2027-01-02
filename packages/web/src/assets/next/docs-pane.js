// A document, whole: its words a piece at a time as it is read, its pictures,
// and under it what can be decided about it. What is decided is about the
// writing that was read: written again since, it is read again first.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { actionList } from './agent-action-list.js'
import { docAnswerOf } from './doc-answer.js'
import { docPage } from './doc-page.js'
import { noPreview, previewOf } from './doc-preview.js'
import {
  CLOSE_WORD,
  decidedSaid,
  docPath,
  docPathOn,
  docWindow,
  drawnAs,
  readerOf,
  sizeSaid,
  startsOf,
  wroteSaid,
} from './docs.js'
import { besideIn, docsHeld, readDocsList } from './docs-list.js'
import { nameOf } from './folds.js'
import { handedFrom } from './hand.js'
import { handLineOf } from './hand-line.js'
import { copyLink } from './link-copy.js'
import { button, foldable, sureButton, topHeading } from './make.js'
import { sheetRead } from './pane-later.js'
import { opensPicture } from './picture-open.js'
import { docIdOf, HOME, machineOf, onDocOfCard, pathOf } from './place.js'
import { whySaid } from './words.js'
import { hostsOf, parts } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** What going ahead is called; closing is `CLOSE_WORD` (`docs.js`), which the list says too. */
export const GO_WORD = 'Go ahead'

/** What is drawn by its type rather than as words (`doc-preview.js`). */
const BY_TYPE = ['picture', 'pdf', 'table', 'film']
/** What is never drawn again by itself: a film would stop, and a PDF would lose its page. */
const HELD = ['film', 'pdf']
/** How often an open document is asked whether it was written again. */
export const LOOK_MS = 5_000
/** What is said over an `.html` document, by whether its scripts run (`DocumentScripts`). */
const SCRIPTS_SAID = {
  on: 'Its scripts run, with no network and no links out',
  off: 'Scripts and links out are off',
  keys: 'Its scripts are off: there is something shaped like a key in it',
  away: 'Its scripts are off: they run on this machine, or at home, not at this address',
  stopped: 'You stopped its scripts',
  cannot: 'Its scripts are off: this browser cannot hold them in',
  stuck: 'Stopped: its script did not let go of the page',
}
/** How near its end the next piece is read. */
const NEAR = 1_600
/** How many bytes of one are read without being scrolled to: past it, a phone holds what was reached. */
const READ_ON = 1_000_000
/** How long the words with a decision may be (`BOUNDS.said`). Longer is said, and never cut. */
export const NOTE_MOST = 2_000

/** How long the reason a document is deleted for may be (`BOUNDS.reason`). */
const WHY_MOST = 1_000

/** Drawn in `node`, the page's own until the first document is opened (`docsLater`). */
export function docsPaneOf(
  ctx,
  node = el('main', { class: 'pane doc-pane', attrs: { tabindex: '-1' } }),
) {
  void sheetRead('docs-view-sheet', 'docs-view.css')
  // Without it the words are all there, as a reply's are drawn.
  void sheetRead('doc-page-sheet', 'doc-page.css')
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
  const menu = actionList('Document actions')
  const more = button('', {
    kind: 'bare',
    icon: 'more',
    label: 'More about this document',
    does: () => void opensMenu(),
  })
  more.setAttribute('aria-haspopup', 'menu')
  more.setAttribute('aria-expanded', 'false')
  const older = el('span', { class: 'slot-btn' })
  into(acts, older, more)
  into(head, back, title, sub, acts)
  const scroll = el('div', {
    class: 'scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The document' },
  })
  const col = el('article', { class: 'col doc' })
  const meta = el('p', { class: 'quiet doc-meta' })
  const runs = button('', { kind: 'quiet', does: () => turnsScripts() })
  const metaLine = into(el('div', { class: 'doc-runs' }), meta, runs)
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
  const onward = button('Show more', { does: () => reader.more() })
  into(foot, footSaid, onward, retry)
  const page = docPage(pages)
  into(col, metaLine, again, page.node, foot)
  into(scroll, col)
  const decide = decideOf()
  // Opened from an Inbox card, what is asked there is answered here (`doc-answer.js`).
  const answer = ctx.card ? docAnswerOf(ctx.card) : null
  into(node, head, scroll, decide.node, answer?.node)

  let row = null
  let view = null
  let drawn = null
  /** The one that is not read as words, drawn by its type (`doc-preview.js`). */
  let shown = null
  // Comments on its passages, read when one is first opened (`doc-comments.js`).
  let notes = null
  let said = null
  let unnoted = ''
  const noted = () => {
    notes ??= import('./doc-comments.js')
      .then((one) => {
        said = one.docComments(ctx, { pages, scroll, node })
        return said
      })
      // Said with who wrote it; the document reads the same without them.
      .catch((err) => {
        unnoted = `comments could not be read here (${err?.message ?? err})`
      })
    // A file nobody handed over is only read: no comments on it, and no share.
    // Nor on an older version: what is told its agent is about the one there is now.
    const on = doc()?.loose || vers?.at() ? null : row && doc()
    void notes.then((one) => one?.update(row, view, on))
  }
  // Its older versions and what changed between two, read when one is first opened (`doc-versions.js`).
  let vers = null
  void import('./doc-versions.js')
    .then((one) => {
      vers = one.docVersions(ctx, {
        slot: older,
        page: page.node,
        col,
        /** Another version is to be read, or the one there is now. */
        turned: () => {
          if (row === null) return
          scroll.scrollTop = 0
          closed()
          pages.replaceChildren()
          reader.open(ofNow())
          draw()
        },
        draw: () => draws(),
      })
      draws()
    })
    .catch((err) => {
      unnoted = `its versions could not be read here (${err?.message ?? err})`
    })
  /** Drawn again once something came, where there is still one to draw. */
  const draws = () => row !== null && reader.held().why !== 'none' && draw()
  /** What is read: the document, or the version of it that was picked. */
  const ofNow = () => {
    const version = vers?.at()
    return version ? { ...row.of, version } : row.of
  }
  const reader = readerOf(ctx, () => {
    if (row === null) return
    // One the machine has no record of is gone: its list, as a gone agent is (`goneTo`).
    // Deleted or never written is still there to be closed, so it is drawn.
    if (reader.held().why === 'none') ctx.go({ ...ctx.place(), task: null }, 'replace')
    else draw()
  })
  scroll.addEventListener('scroll', () => near(), { passive: true })

  function near() {
    // Markdown is read on as it is scrolled; a long file of any other kind, by a press.
    if (row === null || node.hidden || drawnAs(row.of.name) !== 'markdown') return
    // Its contents are of the whole of it, so it is read on to its end at once.
    if (reader.held().bytes <= READ_ON) return reader.more()
    if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < NEAR) reader.more()
  }

  // Written again while it is open, it is drawn as it is now by itself — but never under somebody
  // who is writing about it, or has comments on it they have not sent. Then it says so.
  let looking = null
  function looks() {
    clearTimeout(looking)
    looking = setTimeout(() => {
      if (row === null) return
      if (!globalThis.document.hidden && !vers?.at()) reader.look(true)
      looks()
    }, LOOK_MS)
  }
  const renewing = () =>
    vers?.refresh() === true &&
    !reader.held().waits &&
    !HELD.includes(drawnAs(row.of.name)) &&
    !decide.isWriting() &&
    !said?.isWriting()
  function renews() {
    if (written() && !reader.held().reading && renewing()) void reader.renew()
  }

  // How far down an `.html` one is, as its frame says it: put back there where it is drawn again.
  let frameAt = 0
  globalThis.addEventListener('message', (event) => {
    const frame = docWindow(pages)
    // Written by the page itself, if its scripts run: a number and three words, and nothing more.
    if (!frame || event.source !== frame) return
    if (['stuck', 'cannot'].includes(event.data?.tade) && scripts === 'on') {
      scripts = event.data.tade
      draw()
    }
    if (event.data?.tade === 'at') frameAt = Number(event.data.is) || 0
    if (event.data?.tade === 'ready' && frameAt > 0)
      frame.postMessage({ tade: 'to', is: frameAt }, '*')
  })

  /** What is known of it: as it was read, else as its row says it. */
  const doc = () => reader.held().row ?? row?.doc ?? null

  // ── its words ─────────────────────────────────────────────────────────────

  /** Whether the scripts of the `.html` one that is open run (`SCRIPTS_SAID`), and which that is of. */
  let scripts = ''
  let scriptsOf = ''

  /** Asked before its frame is drawn. No answer is a page that runs nothing. */
  async function asksScripts(key) {
    scriptsOf = key
    const was = scripts
    const answer = await ctx.ask('GET', docPath('scripts', ofNow())).catch(() => null)
    if (scriptsOf !== key) return
    const said = answer?.status === 200 ? answer.body?.scripts : 'off'
    // Written again, one you stopped is not started under you.
    scripts =
      said === 'on' && was === 'stopped' ? was : Object.hasOwn(SCRIPTS_SAID, said) ? said : 'off'
    if (row !== null) draw()
  }

  /** Its scripts stopped by your press, or run again: the frame is made again either way. */
  function turnsScripts() {
    const on = scripts === 'on'
    if (scripts === 'stuck') pages.replaceChildren()
    scripts = on ? 'stopped' : 'on'
    draw()
  }

  /**
   * An `.html` document as the page it is, made again where it was written again: in a frame that
   * runs its scripts at an address of its own (`document-run.ts`), or one that runs none
   * (`headers.ts`'s `FRAMED_CSP`). Either way it loads nothing and sends nothing.
   */
  function pageIn(held) {
    const { name } = row.of
    if (held.row?.state === 'written') {
      const key = `${docPathOn(ctx, 'scripts', ofNow())} ${held.file}`
      if (key !== scriptsOf) void asksScripts(key)
      // What was drawn stays until it is known how the new one is.
      if (scripts === '') return true
    }
    const notes = doc()?.loose || vers?.at() ? {} : { notes: '1' }
    const run = scripts === 'on' || scripts === 'stuck' ? { run: '1' } : {}
    const src = docPathOn(ctx, 'page', { ...ofNow(), ...notes, ...run })
    const is = held.row?.state === 'written' ? [{ key: `${src} ${held.file}` }] : []
    keyed(
      pages,
      is,
      (one) => one.key,
      () =>
        el('iframe', {
          class: 'doc-page',
          // Ours runs in it, and nothing it wrote does: by its answer's policy (`framedHeaders`).
          // One that runs is in a page of ours, which shuts it in itself (`runningAround`).
          attrs: run.run
            ? { 'data-runs': '1', title: name, src }
            : { sandbox: notes.notes ? 'allow-scripts' : '', title: name, src },
        }),
      () => {},
    )
    return is.length > 0
  }

  /** One drawn by its type: whether it is, once how it stands is known. */
  function previewed(held, as) {
    if (held.row?.state !== 'written' || held.failed) return false
    const of = ofNow()
    const key = `${docPathOn(ctx, 'piece', of)} ${held.file}`
    if (shown?.key !== key) {
      shown?.close()
      const { bytes } = held.row
      const { view: from, at } = view.place
      const more = () => reader.more()
      shown = {
        key,
        ...previewOf(ctx, {
          as,
          of,
          bytes,
          scroll,
          more,
          place: { view: from, at, item: view.place.item ?? null },
        }),
      }
      pages.replaceChildren(shown.node)
    }
    shown.update(held)
    again.hidden = !written() || renewing()
    // A table is words, and may be none: the reader's own line says why.
    foot.hidden = as !== 'table' || held.why === null
    textIn(
      footSaid,
      held.why === null ? '' : `There is nothing to read here: ${whySaid(held.why)}.`,
    )
    onward.hidden = retry.hidden = true
    return true
  }

  function wordsIn() {
    const held = reader.held()
    const as = drawnAs(row.of.name)
    classOn(node, 'is-page', as === 'page')
    classOn(node, 'is-wide', BY_TYPE.includes(as))
    if (as !== 'markdown') {
      page.draw(false)
      page.house(null)
    }
    if (BY_TYPE.includes(as) && previewed(held, as)) return
    if (as === 'page' && pageIn(held)) {
      again.hidden = !written() || renewing()
      foot.hidden = true
      return
    }
    let drew = false
    keyed(
      pages,
      as === 'page' ? [] : held.pieces,
      (one) => one.key,
      () => (as === 'plain' ? el('pre', { class: 'doc-plain' }) : el('div', { class: 'ui-md' })),
      (piece, one) => {
        if (piece.tadeWords === one.words) return
        piece.tadeWords = one.words
        if (as === 'plain') return textIn(piece, one.words)
        page.words(piece, one.words)
        drew = true
        for (const said of piece.querySelectorAll('[data-picture]')) pictureOf(said)
      },
    )
    if (as === 'markdown') page.house(held.house)
    if (drew) page.draw()
    again.hidden = !written() || renewing()
    // What is not words has no preview here: its type, and the file itself.
    if (held.why === 'not text') {
      pages.replaceChildren(noPreview(ctx, row.of, held.row?.bytes ?? null))
      foot.hidden = true
      return
    }
    const past = as === 'plain' && held.next !== null && held.pieces.length > 0
    const reading = held.reading && !held.quiet
    onward.hidden = !past || reading
    const why = held.failed
      ? 'The machine did not answer.'
      : held.why !== null
        ? `There is nothing to read here: ${whySaid(held.why)}.`
        : reading
          ? 'Loading…'
          : held.next === null && held.pieces.length === 0
            ? 'It is empty.'
            : past
              ? `First ${sizeSaid(held.next)} of ${sizeSaid(held.bytes)}`
              : ''
    textIn(footSaid, why)
    classOn(footSaid, 'ld-s', why === 'Loading…')
    foot.hidden = why === ''
    retry.hidden = !(held.failed || held.why === 'busy' || held.why === 'unread')
  }

  /** Whether it is another writing of it now than the one drawn here. */
  function written() {
    const held = reader.held()
    if (vers?.at()) return false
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
    const of = ofNow()
    const load = async () => {
      const path = docPath('picture', { ...of, src })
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
    const answer = button('Answer', { does: () => void go('answer') })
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
      box.hidden = row === null || is === null || is.loose === true || !!vers?.at()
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
      const hint = reply ? 'Answer, or add a note' : 'Add a note'
      if (input.getAttribute('placeholder') !== hint) input.setAttribute('placeholder', hint)
      handed.update(row.key)
    }

    return {
      node: box,
      update,
      /** An answer is begun, or on its way. */
      isWriting: () => sending || input.value !== '',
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

  function closed() {
    shown?.close()
    shown = null
  }

  /** The machine the one that is open is on. */
  let on = ''
  /** The list it is one of, asked for where none was read: what is newer and older is by it. */
  let asked = null
  function listed(of) {
    const held = docsHeld()
    const on = machineOf(ctx)
    if (held.on === on && held.of === of && (held.read || held.reading)) return held.documents
    if (asked !== `${on} ${of}`) {
      asked = `${on} ${of}`
      void readDocsList(ctx, { of })
    }
    return []
  }

  // ── what else can be done with it: one menu, whatever the screen ───────────

  async function opensMenu() {
    try {
      await sheetRead('agent-pane-sheet', 'agent.css')
    } catch (err) {
      ctx.announce(`The menu could not open (${err?.message ?? err}).`)
      return
    }
    if (row === null || !menu.open(more, row.of.name)) return
    const is = doc()
    const at = view.place.view === 'docs' ? view.place.at : ''
    const list = { ...HOME, view: 'docs', at }
    const { newer, older } = besideIn(listed(at), docIdOf(row.of.task, row.of.name))
    const to = (label, glyph, id) =>
      id === null ? [] : [{ label, glyph, href: pathOf({ ...list, task: id }) }]
    const share = said?.share() ?? null
    menu.draw(
      [
        [
          ...(share === null ? [] : [{ label: 'Share', glyph: 'send', pick: share }]),
          ...(is === null
            ? []
            : [
                {
                  label: 'Copy link',
                  glyph: 'copy',
                  pick: () => void copyLink(ctx, { ...is, kind: 'document' }),
                },
              ]),
          ...(is?.state !== 'written'
            ? []
            : [
                {
                  label: 'Download',
                  glyph: 'download',
                  href: docPathOn(ctx, 'file', ofNow()),
                  save: row.of.name.split('/').at(-1),
                },
              ]),
        ],
        [
          ...to('Newer', 'back', newer),
          ...to('Older', 'forward', older),
          { label: 'All documents', glyph: 'file', href: pathOf(list) },
        ],
      ].filter((group) => group.length > 0),
    )
  }

  // ── the paint ─────────────────────────────────────────────────────────────

  function draw() {
    const is = doc()
    textIn(title, is?.title?.words ?? row.of.name)
    vers?.update(row.of, reader.held(), view.now)
    const from = view.place.view === 'docs' ? view.place.at : ''
    // Asked for as it is drawn, so what is newer and older is there when the menu opens.
    listed(from)
    wordsIn()
    textIn(
      sub,
      is === null
        ? row.project
        : [wroteSaid(is, view.now), shown?.note() ?? ''].filter(Boolean).join(' · '),
    )
    textIn(meta, parts([(drawnAs(row.of.name) === 'page' && SCRIPTS_SAID[scripts]) || '', unnoted]))
    meta.hidden = meta.textContent === ''
    runs.hidden = drawnAs(row.of.name) !== 'page' || !['on', 'stopped', 'stuck'].includes(scripts)
    textIn(
      runs.querySelector('.btn-words'),
      scripts === 'on' ? 'Stop its scripts' : 'Run its scripts',
    )
    metaLine.hidden = meta.hidden && runs.hidden
    const asked = onDocOfCard(view.place) && answer?.update({ off: written() }) === true
    if (answer !== null) answer.node.hidden = !asked
    if (asked) decide.node.hidden = true
    else decide.update()
    noted()
    renews()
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
        clearTimeout(looking)
        vers?.update(null)
        closed()
        drawn = null
        return
      }
      const turned = on !== machineOf(ctx)
      on = machineOf(ctx)
      if (was?.key !== row.key || turned) {
        scroll.scrollTop = 0
        closed()
        pages.replaceChildren()
        decide.reset()
        frameAt = 0
        scripts = scriptsOf = ''
        vers?.update(row.of, null, view.now)
        reader.open(row.of)
        looks()
      }
      // Decided elsewhere, or written again: it is asked how it stands now.
      const is = `${row.key}|${row.live}|${row.doc?.rev ?? ''}`
      if (drawn !== null && drawn !== is && was?.key === row.key) reader.look()
      drawn = is
      draw()
    },
    type: () => (answer === null || answer.node.hidden ? decide : answer).type(),
  }
}
