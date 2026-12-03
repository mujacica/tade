// A comment on a review, or a reply in one of its conversations: what the person
// types, then the same shown back with where it goes and who it goes out as, and
// one press that sends exactly that. Nothing here fills the words in, and nothing
// sends them twice: where nobody knows whether it was posted, there is no press
// for those words at all. Read once there is something to write (`tree-reviews.js`).

import { keyOf } from '../controls.js'
import { classOn, el, into, textIn } from '../dom.js'
import { TROUBLES } from '../trouble.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { NO_PASSKEY, proofNeed, prover } from './proof.js'
import { treePath, whySaid } from './trees.js'

/** The machine's own bound on one comment (`BOUNDS.comment`). */
export const COMMENT_MOST = 10_000
/** From the public name these very words ask for the passkey. */
const PROOF = { proof: 'public' }
/** What no screen can show, so the machine takes none of it. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const UNSENT = /[\0-\x08\x0b-\x1f\x7f]/
/** What is there and cannot be seen. */
const UNSEEN = /\p{Cf}/gu

/** What came of a press: `posted`, `no` where nothing was written, or `unknown`. */
export function cameOf(answer) {
  if (answer.status === 200 && answer.body?.did === true) return 'posted'
  if (answer.status === 200 && answer.body?.did === false) return 'no'
  const error = answer.body?.error
  const said = typeof error === 'string' && Object.hasOwn(TROUBLES, error)
  return said && error !== 'unsure' && error !== 'broke' ? 'no' : 'unknown'
}

/** Why these words are not sent as they are, or the empty string. */
export function unsentWhy(words) {
  if (words.trim() === '') return 'There is nothing to send yet.'
  if (words.length > COMMENT_MOST) return `${words.length - COMMENT_MOST} characters too long.`
  return UNSENT.test(words) ? 'It holds a character that cannot be sent.' : ''
}

const whereOf = (thread) =>
  thread === null || thread.path === ''
    ? 'About all of it'
    : thread.line === null
      ? thread.path
      : `${thread.path}, line ${thread.line}`

const byOf = (one) => `${one.by}${one.bot ? ' (a robot)' : ''}`

/**
 * The comments of one screen. `open(tree, host, review, thread)` is a press on
 * Comment or Reply, with `thread` null for all of it; `again()` is told that the
 * review may have moved.
 */
export function sayOf(ctx, again) {
  const node = dialogOf('wline say', 'Write a comment')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  into(head, title, button('Close', { does: () => node.close() }))
  const body = el('div', { class: 'wline-in' })
  into(node, head, body)
  const proving = prover({ ask: ctx.ask })
  /** What was written and where it got to, by what it is about, while this page is open. */
  const all = new Map()
  let open = null
  globalThis.addEventListener('beforeunload', (event) => {
    if ([...all.values()].some((one) => one.words !== '')) event.preventDefault()
  })

  const is = () => all.get(open.id)

  // ── writing it ──────────────────────────────────────────────────────────

  const form = el('form', { class: 'wline-part' })
  const input = el('textarea', { attrs: { rows: '5', 'aria-label': 'Your comment' } })
  const foot = el('div', { class: 'wline-foot' })
  const next = button('Check it', { kind: 'main' })
  next.setAttribute('type', 'submit')
  const note = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(form, input, into(foot, next, note))
  input.addEventListener('input', () => {
    const one = is()
    if (one.step !== 'write') return
    one.words = input.value
    one.said = ''
    draw()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (open !== null && is().step === 'write' && unsentWhy(is().words) === '') void check(open)
  })

  // ── what is shown before the press ──────────────────────────────────────

  const shown = el('div', { class: 'wline-part' })
  const facts = el('dl', { class: 'say-facts' })
  const talk = el('ol', { class: 'say-talk' })
  const words = el('pre', { class: 'say-words' })
  const unseen = el('p', { class: 'is-bad' })
  const post = button('', { kind: 'main', does: (event) => void send(event) })
  const edit = button('Change it', { does: () => write() })
  const locked = el('p', { class: 'quiet', text: NO_PASSKEY })
  const look = el('a', { class: 'btn', attrs: { target: '_blank', rel: 'noreferrer' } })
  const not = button('I looked and it is not there', { does: () => write() })
  into(shown, facts, talk, el('p', { class: 'say-of', text: 'Your words' }), words, unseen)
  into(shown, into(el('div', { class: 'wline-foot' }), post, edit, look, not), locked)

  const done = el('p', { class: 'lead' })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  into(body, done, form, shown, came)

  function fact(name, said) {
    into(facts, el('dt', { text: name }), el('dd', { text: said }))
  }

  function drawShown(one) {
    const { review, saying, thread } = one.shown
    facts.replaceChildren()
    fact('Review', `${review.said} ${review.title}`)
    fact('Where', saying.where)
    fact('Conversation', thread === null ? 'A new one, about all of it' : whereOf(thread))
    fact('Goes out as', saying.as)
    talk.replaceChildren(
      ...(thread?.comments ?? []).map((said) =>
        into(
          el('li'),
          el('p', { class: 'said-by', text: byOf(said) }),
          el('p', { class: 'say-text', text: said.body }),
        ),
      ),
    )
    talk.hidden = thread === null
    textIn(words, one.words)
    const count = one.words.match(UNSEEN)?.length ?? 0
    textIn(
      unseen,
      `It holds ${count} ${count === 1 ? 'character' : 'characters'} that cannot be seen.`,
    )
    unseen.hidden = count === 0
    textIn(post.querySelector('.btn-words'), `Post it as ${saying.as}`)
    const off = proofNeed(PROOF, ctx.session()) === 'off'
    const unknown = one.step === 'unknown'
    post.hidden = unknown || off
    post.disabled = one.step !== 'check' || one.ready !== true
    edit.hidden = unknown
    edit.disabled = one.step === 'sending'
    locked.hidden = unknown || !off
    not.hidden = !unknown
    look.hidden = !unknown || review.url === ''
    if (look.hidden) return
    look.setAttribute('href', review.url)
    textIn(look, `Look at ${new URL(review.url).host}`)
  }

  function draw() {
    if (open === null) return
    const one = is()
    const { review, thread } = open
    textIn(title, `${thread === null ? 'Comment on' : 'Reply on'} ${review.said}`)
    const writing = one.step === 'write' || one.step === 'reading'
    done.hidden = !writing
    textIn(done, `${review.said} ${review.title}. ${whereOf(thread)}.`)
    form.hidden = !writing
    shown.hidden = writing
    if (writing) {
      if (input.value !== one.words) input.value = one.words
      input.readOnly = one.step === 'reading'
      const why = unsentWhy(one.words)
      next.disabled = why !== '' || one.step === 'reading'
      textIn(note, one.step === 'reading' ? 'Reading the review again…' : one.words && why)
    } else drawShown(one)
    textIn(came, one.said)
    classOn(came, 'is-bad', one.bad === true)
    came.hidden = one.said === ''
  }

  /** Say what came of it, where it is still the one that is open too. */
  function say(one, said, bad = false) {
    one.said = said
    one.bad = bad
    draw()
  }

  /** Back to the box, with the words the person wrote in it. */
  function write() {
    const one = is()
    if (one.step === 'sending') return
    one.step = 'write'
    one.shown = null
    say(one, '')
    input.focus()
  }

  /** The review and that conversation as they are now, or why not. */
  async function readNow({ tree, review, thread }) {
    for (let from = 0; ; ) {
      const path = treePath(tree, 'review', { number: review.number, from })
      const answer = await ctx.ask('GET', path)
      const page = answer.body
      if (answer.status !== 200 || page === null) return 'The machine did not answer.'
      if (page.why !== null || page.review === null) return whySaid(page.why ?? 'none')
      const { saying } = page
      if (!saying?.as) return saying?.why || 'It cannot be written from here.'
      if (thread === null) return { review: page.review, saying, thread, rev: saying.rev }
      const found = page.threads.find((each) => each.id === thread.id)
      if (found !== undefined) {
        return { review: page.review, saying, thread: found, rev: found.rev }
      }
      from += page.threads.length
      if (page.threads.length === 0 || from >= page.all) return 'That conversation is gone.'
    }
  }

  /** Show exactly what would be sent, and to whom, with nothing sent. */
  async function check(at) {
    const one = all.get(at.id)
    one.step = 'reading'
    say(one, '')
    const got = await readNow(at)
    if (one.step !== 'reading') return
    if (typeof got === 'string') {
      one.step = 'write'
      say(one, got, true)
      return
    }
    one.step = 'check'
    one.shown = got
    one.body = {
      project: at.tree.project,
      was: got.rev,
      key: keyOf(),
      rev: ctx.revOf(),
      review: got.review.number,
      thread: got.thread?.id ?? '',
      as: got.saying.as,
      words: one.words,
    }
    one.ready = proofNeed(PROOF, ctx.session()) !== 'yes'
    draw()
    if (!one.ready) await getReady(one)
  }

  /** The passkey's challenge, for exactly these words. */
  async function getReady(one) {
    const refused = await proving.ready(one.body.key, 'comment', one.body)
    if (one.step !== 'check') return
    one.ready = refused === null
    say(one, refused === null ? one.said : ctx.sentence(refused), refused !== null)
  }

  // ── the press ───────────────────────────────────────────────────────────

  async function send(event) {
    const one = open === null ? null : is()
    // A person's own press, and never a script's.
    if (one?.step !== 'check' || one.ready !== true || event.isTrusted === false) return
    const at = open
    one.step = 'sending'
    let { body } = one
    if (proofNeed(PROOF, ctx.session()) === 'yes') {
      const used = await proving.use(body.key)
      if (used.body === undefined) {
        one.step = 'check'
        one.ready = false
        say(one, used.said, used.again !== true)
        await getReady(one)
        return
      }
      body = used.body
    }
    say(one, 'Sending…')
    const answer = await ctx.ask('POST', '/api/act/comment', body)
    const kind = cameOf(answer)
    if (kind === 'posted') {
      Object.assign(one, { words: '', step: 'write', shown: null })
      say(one, answer.body.said)
    } else if (kind === 'unknown') {
      one.step = 'unknown'
      say(one, 'Tade does not know whether it was posted. Look before you write it again.', true)
    } else {
      // Nothing was written: the words stay, and are checked again before another press.
      Object.assign(one, { step: 'write', shown: null })
      const said = answer.status === 200 ? answer.body.said : ctx.sentence(answer)
      say(one, `It was not posted. ${said}`, true)
    }
    again(at)
  }

  return {
    node,
    open(tree, review, thread) {
      const id = `${tree.on} ${tree.project} ${review.number} ${thread?.id ?? ''}`
      open = { id, tree, review, thread }
      if (!all.has(id)) all.set(id, { words: '', step: 'write', shown: null, said: '' })
      // What the last press came to is said once.
      if (is().step === 'write') is().said = ''
      draw()
      if (!node.open) node.showModal()
      if (is().step === 'write') input.focus()
    },
    close() {
      if (node.open) node.close()
    },
  }
}
