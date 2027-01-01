// What the Threads place's columns are made of, in one file because they are always read together
// with it (`threads-screen.js`) and apart cost the installed page nearly a kilobyte: rows and whose
// one is, a channel's making, what a message is drawn from, and the box under a channel or a thread.

import { keyOf } from '../controls.js'
import { wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, placeholderOn, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { deliver } from './acts.js'
import { boxClipOf } from './box-clip.js'
import { fitWords, sendSaid } from './composer.js'
import { askInTime } from './in-time.js'
import { button, markIn as stateIn, markOf as stateOf } from './make.js'
import { micOf } from './mic.js'
import { HOME, pathOf } from './place.js'
import { historyOf, saidKeysOf } from './said-keys.js'
import { filesIn } from './talk-row.js'
import { enterSends, mentionsIn, namedIn, ownerNamed, quotedAfter } from './threads.js'
import { triggerOn } from './trigger.js'
import { unsentOf } from './unsent.js'

// The rows the Threads place lists threads by, and the mark of whose one is. Read with the
// place (`threads-screen.js`).

/** An orchestrator's letter on its colour, first in `parent`; none where nothing says whose. */
export function markIn(parent, owner) {
  const first = parent.firstChild
  const had = first?.classList?.contains('th-own') ? first : null
  if (!owner) return void had?.remove()
  const mark = had ?? el('span', { attrs: { 'aria-hidden': 'true' } })
  if (!had) parent.prepend(mark)
  const klass = `th-own tone-${owner.tone}${owner.gone ? ' is-gone' : ''}`
  if (mark.className !== klass) mark.className = klass
  textIn(mark, owner.letter)
}

/** A link whose address is written only when it changed. */
export const hrefIn = (link, href) =>
  link.getAttribute('href') !== href && link.setAttribute('href', href)

/** What a column says with nothing in it: a mark, why, and the one thing to do there. */
export function emptyOf(glyph, pick = () => {}) {
  const head = el('b')
  const sub = el('p', { class: 'quiet' })
  const starts = el('div', { class: 'th-starts' })
  const node = into(
    el('div', { class: 'th-none' }),
    el('span', { class: 'th-g', text: glyph }),
    head,
    sub,
    starts,
  )
  return {
    node,
    /** `offers`: words a press puts in the box, one ending in a space left to be finished. */
    say(on, said, under = '', offers = []) {
      node.hidden = !on
      classOn(node, 'is-start', offers.length > 0)
      keyed(
        starts,
        offers,
        (one) => one,
        (one) => button(one.endsWith(' ') ? `${one.trim()}…` : one, { does: () => pick(one) }),
        () => {},
      )
      textIn(head, said)
      textIn(sub, under)
    },
  }
}

/** One row of a list: unread dot, title and when; who spoke last and what; then its facts. */
export function rowNode(full) {
  const link = el('a', { class: 'th-row' })
  const top = into(el('span', { class: 'th-r1' }), el('b'), el('span', { class: 'th-age' }))
  into(link, top)
  if (full)
    into(
      link,
      into(el('span', { class: 'th-r2' }), el('span', { class: 'th-who' }), el('span')),
      el('span', { class: 'th-r3' }),
    )
  return into(el('li'), link)
}

/** That row's words, and `owner`'s mark where the list mixes several orchestrators' threads. */
export function rowFill(item, facts, href, on, owner = null) {
  const link = item.firstChild
  const top = link.firstChild
  markIn(top, owner)
  textIn(top.querySelector('b'), facts.title)
  textIn(top.lastChild, facts.age)
  hrefIn(link, href)
  if (link.title !== facts.tip) link.title = facts.tip
  classOn(link, 'on', on)
  classOn(link, 'is-loud', facts.loud)
  classOn(link, 'is-muted', facts.muted)
  link.toggleAttribute('aria-current', on)
  const [, second, third] = link.children
  if (second === undefined) return
  textIn(second.firstChild, facts.who ? `${facts.who}:` : '')
  textIn(second.lastChild, facts.says)
  keyed(
    third,
    facts.meta,
    (one) => one.said,
    // Its agent's state with the agent rows' own mark, turning while it works; the rest in words.
    (one) =>
      one.group ? into(el('span', { class: 'th-st' }), stateOf(one.group), el('b')) : el('span'),
    (span, one) => {
      span.dataset.tone = one.tone
      if (!one.group) {
        textIn(span, one.said)
        return
      }
      stateIn(span.firstChild, one.group)
      span.firstChild.setAttribute('aria-hidden', 'true')
      textIn(span.lastChild, one.said)
    },
  )
}

// Whose a channel is, in the Threads place: an orchestrator's mark, the form a channel is made
// with, and the line under an open one's name. Read with the place (`threads-screen.js`); with
// one orchestrator there is no mark, the form asks a name alone and the line is what it was.

/** An act on a channel, against its `rev` as drawn (`new` for one being made). */
export const channelAct = (ctx, was, body) =>
  deliver(ctx, 'channel', { machine: 'here', was, key: keyOf(), rev: ctx.revOf(), ...body })

/** A channel made here. `owners` says those there are now, or null; `made` hears each answer. */
export function makingForm({ ctx, owners, made }) {
  /** Whose it is, where somebody chose: else as its name says (`ownerNamed`). */
  let chosen = null
  const node = el('form', { class: 'th-make' })
  const name = el('input', { attrs: { 'aria-label': 'Channel name', placeholder: 'Channel name' } })
  const send = button('Make', { kind: 'main' })
  send.setAttribute('type', 'submit')
  const cancel = button('Cancel', { kind: 'quiet', does: () => (node.hidden = true) })
  const head = el('b', { text: 'New channel' })
  const said = el('span', { class: 'quiet', text: 'Belongs to' })
  const belongs = el('div', {
    class: 'th-owners',
    attrs: { role: 'radiogroup', 'aria-label': 'Belongs to' },
  })
  into(node, head, name, said, belongs, into(el('div', { class: 'th-make-go' }), cancel, send))
  node.hidden = true

  const picked = () => chosen ?? ownerNamed(owners(), name.value)
  const choose = (id) => {
    chosen = id
    draw()
  }
  /** A row an orchestrator, the one its name says picked until one is pressed. */
  function draw() {
    const all = owners()
    head.hidden = said.hidden = belongs.hidden = all === null
    if (all === null || node.hidden) return
    const now = picked()
    keyed(
      belongs,
      [...all.values()].filter((one) => !one.gone),
      (one) => one.id,
      (one) => {
        const row = button('', { kind: 'bare', does: () => choose(one.id) })
        row.setAttribute('role', 'radio')
        return row
      },
      (row, one) => {
        markIn(row, one)
        textIn(row.querySelector('.btn-words'), one.name)
        row.setAttribute('aria-checked', String(one.id === now))
      },
    )
  }
  name.addEventListener('input', draw)
  node.addEventListener('submit', async (event) => {
    event.preventDefault()
    const typed = name.value.trim()
    if (typed === '') return
    const owner = owners() === null ? {} : { owner: picked() }
    const body = { change: 'make', channel: '', name: typed.replace(/^#/, ''), ...owner }
    const came = await channelAct(ctx, 'new', body)
    ctx.announce(came.said)
    node.hidden = came.ok
    made()
  })
  return {
    node,
    draw,
    open(owner = null) {
      chosen = owner
      node.hidden = false
      name.value = ''
      draw()
      name.focus()
    },
  }
}

/** The line under an open channel's or thread's name: whose it is, pressed to change it, then `sub`. */
export function ownerLine({ sub, change }) {
  const press = button('', { kind: 'bare th-owner', does: change })
  const node = into(el('div', { class: 'th-under' }), press, sub)
  return {
    node,
    press,
    /** `owned` as `answersIn` says it; `fixed` for the one channel nobody gives away. */
    draw(owned, showing, fixed) {
      classOn(node, 'is-owned', owned !== null)
      press.hidden = owned === null
      if (owned === null) return
      const page = showing === 'page'
      markIn(press, owned.owner)
      const gone = owned.owner.gone ? ' · nobody answers' : ''
      const more = page && !fixed ? ' ▾' : ''
      const said_ = page ? owned.owner.name : owned.said
      textIn(press.querySelector('.btn-words'), said_ + gone + more)
      press.disabled = page ? fixed : showing === 'draft'
      press.title = page ? 'Whose this channel is, and who answers in it' : 'Open its channel'
    },
  }
}

/** An open channel given to another orchestrator, chosen in a menu at the line's own press. */
export function giveChannel({ ctx, channel, owners, press }, menus) {
  const there = [...(owners?.values() ?? [])].filter((one) => !one.gone)
  return new Promise((done) =>
    menus.ownerMenu(press, channel.owner, there, async (owner) => {
      const body = { change: 'owner', channel: channel.key, name: '', owner }
      ctx.announce((await channelAct(ctx, channel.rev, body)).said)
      done()
    }),
  )
}

// What a message is drawn from, in a channel and in a thread alike: whose face, its words with the
// names it asked, what went with it, and a long one folded. Read with the Threads place.

/** A node's own child with a class, never a grandchild's. */
const childOf = (node, klass) =>
  [...node.children].find((one) => one.classList.contains(klass)) ?? null

/** `fromSlack`, once it is read (`slack-markdown.js`): until then a message is its words as written. */
let slack = null

/** How Slack's words are read, read with the screen; `drawn` paints again once it is here. */
export function slackRead(ctx, drawn) {
  if (slack !== null) return
  slack = (words) => words
  import('../slack-markdown.js').then(
    (one) => {
      slack = one.fromSlack
      drawn()
    },
    (err) => ctx.announce(`Messages are shown as written: ${err?.message ?? err}`),
  )
}

/** Whose words these are: an orchestrator's letter on its colour, Tade's mark, or a first letter. */
export function faceOf({ by, author, owner }, small = false) {
  const tades = !owner && (by === 'orchestrator' || by === 'tade')
  // Everybody else on their own colour, the same one wherever their name is: the rail's palette.
  const klass = owner
    ? `tone-${owner.tone} is-owner`
    : `is-${by}${tades || by === 'you' ? '' : ` tone-${faceTone(author)}`}`
  return el('span', {
    class: `th-av ${klass}${small ? ' is-small' : ''}`,
    text: owner?.letter ?? (tades ? '' : (author[0] ?? '?').toUpperCase()),
    attrs: { 'aria-hidden': 'true' },
  })
}

/** The colour of a name over its words, its face's own: an agent's, or Tade's; the person's is none. */
export const nameTone = ({ by, author, owner }) =>
  owner
    ? `tone-${owner.tone}`
    : by === 'agent'
      ? `tone-${faceTone(author)}`
      : by === 'you'
        ? ''
        : 'is-tade'

/** Which of the eight colours a name wears: the same name, the same colour, on every screen. */
export function faceTone(name = '') {
  let n = 0
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0
  return n % 8
}

/** Who a face is by their id: an orchestrator, or an agent. */
export const facedBy = (one, owners) => ({
  by: one.id.includes('/') ? 'agent' : 'orchestrator',
  author: one.name,
  owner: owners?.get(one.id),
})

/**
 * A speaker's small word in `node`, or for a thread an automation made, `automation`: a way to it,
 * under AUTOMATIONS in its project, where that is known.
 */
export function madeIn(node, automation, tag, machine) {
  const { name = '', project = '' } = automation ?? {}
  const made = automation ? `${machine}\n${project}\n${name}` : ''
  if ((node.dataset.made ?? '') !== made) {
    node.dataset.made = made
    const link = el(project ? 'a' : 'span', { text: 'automation' })
    const goes = { ...HOME, view: 'agents', section: 'automations', project, machine }
    if (project) link.setAttribute('href', pathOf(goes))
    link.title = name
    node.replaceChildren(...(automation ? [link] : []))
  }
  if (!automation) textIn(node, tag)
}

/** A day as Slack's: its name at the left, NEW at its right where what is new begins, one line under both. */
export const dayRow = () => into(el('li', { class: 'th-day' }), el('b'), el('span'))
export function dayFill(item, { day, fresh }) {
  classOn(item, 'is-new', fresh === true)
  textIn(item.firstChild, day)
  textIn(item.lastChild, fresh ? 'New' : '')
}

/** Whether there is more to the right of what scrolls sideways: its edge fades while there is (`is-more`). */
const edgeOf = ({ target: one }) =>
  classOn(one, 'is-more', one.scrollWidth - one.clientWidth - one.scrollLeft > 1)
let edges = null
const edged = new WeakSet()
function sideways(one) {
  if (edged.has(one) || typeof globalThis.ResizeObserver !== 'function') return
  edged.add(one)
  edges ??= new globalThis.ResizeObserver((all) => all.forEach(edgeOf))
  edges.observe(one)
  one.addEventListener('scroll', edgeOf, { passive: true })
}

/** Somebody's words as typed, with each name in them that was asked lit; markdown where it is not theirs. */
export function saidIn(node, says, { markdown, names = [] }) {
  const asked = names.map((one) => one.toLowerCase())
  const lit = markdown
    ? []
    : mentionsIn(says).filter((one) => asked.includes(one.name.toLowerCase()))
  wordsIn(node, { words: markdown ? slack(says) : says }, markdown)
  if (markdown) for (const one of node.querySelectorAll('table, .ui-md-code')) sideways(one)
  if (lit.length === 0 || node.querySelector('.th-at') !== null) return
  const pieces = []
  let from = 0
  for (const one of lit) {
    const text = says.slice(one.from, one.from + one.length)
    pieces.push(says.slice(from, one.from), el('b', { class: 'th-at', text }))
    from = one.from + one.length
  }
  node.replaceChildren(...pieces, says.slice(from))
}

/** One piece of a message in its own box: its words, then its pictures and files. */
export function pieceIn(box, { says, files = [], markdown, names, quiet = false }) {
  let body = childOf(box, 'th-says')
  if (body === null) {
    body = el('div', { class: 'th-says' })
    box.prepend(body)
  }
  saidIn(body, says ?? '', { markdown, names })
  let shelf = childOf(box, 'th-files')
  if (files.length === 0) shelf?.remove()
  else {
    if (shelf === null) {
      shelf = el('span', { class: 'files th-files' })
      body.after(shelf)
    }
    filesIn(
      shelf,
      files.map((one) => ({
        ...one,
        src: `/api/talk/file/${one.id}`,
        link: true,
        save: !one.picture,
      })),
    )
  }
  classOn(box, 'quiet', quiet)
  return body
}

/**
 * Where a cut `most` pixels down may end: at the last whole line that fits (`ends`, top to bottom),
 * and never one that promises what is not there (`no`) — a heading, a table's own head or its first
 * row, a code block's first lines. Where nothing fits, `most` itself.
 */
export function cutAt(ends, most) {
  const fit = ends.filter((one) => one.bottom <= most)
  return (fit.findLast((one) => !one.no) ?? fit.at(-1))?.bottom ?? most
}

/** Where each line of a message ends, from its top: its words' lines, a table's rows, a code block's lines. */
function endsOf(body) {
  if (typeof document.createRange !== 'function') return []
  const top = body.getBoundingClientRect().top
  const range = document.createRange()
  const out = []
  // One line's words and `code` stand at two heights: its end is the lower of them.
  const lines = (node, no) => {
    range.selectNodeContents(node)
    const from = out.length
    for (const { top: at, bottom, width } of range.getClientRects()) {
      if (width === 0) continue
      const last = out.at(-1)
      if (out.length > from && at - top < last.bottom - 6)
        last.bottom = Math.max(last.bottom, bottom - top)
      else out.push({ bottom: bottom - top, no: no(out.length - from) })
    }
  }
  const walk = (node) => {
    if (node.nodeType === 1 && node.matches('table'))
      for (const [n, row] of [...node.querySelectorAll('tr')].entries())
        out.push({ bottom: row.getBoundingClientRect().bottom - top, no: n < 2 })
    else if (node.nodeType === 1 && node.matches('pre')) lines(node, (n) => n < 2)
    else if (node.nodeType === 1 && node.querySelector('p, li, table, pre, h4, h5, h6, blockquote'))
      for (const one of node.childNodes) walk(one)
    else if (node.textContent.trim() !== '') {
      const heading = node.nodeType === 1 && /^H\d$/.test(node.tagName)
      lines(node, () => heading)
    }
  }
  for (const one of body.childNodes) walk(one)
  return out.map((one) => ({ ...one, bottom: Math.ceil(one.bottom) + 1 }))
}

/** How what a message asked goes (`ReactionState`, core), each a line icon and its word. */
const REACTIONS = {
  seen: ['Seen', 'eye'],
  working: ['Working', ''],
  needs_you: ['Needs you', 'alert'],
  done: ['Done', 'check'],
  failed: ['Failed', 'close'],
  declined: ['Declined', 'no'],
}

/** The one mark under a message that asked, changed in place; none where nothing says one. Nobody presses it. */
export function reactionIn(box, mark) {
  const had = childOf(box, 'th-react')
  const [word, drawn] = REACTIONS[mark] ?? []
  if (had?.dataset.mark === mark) return
  had?.remove()
  if (word === undefined) return
  const chip = into(
    el('span', { class: 'th-react' }),
    // Working is the agent rows' own turning mark, and its word is beside it.
    drawn === '' ? stateOf('work') : icon(drawn),
    el('b', { text: word }),
  )
  chip.firstChild.setAttribute('aria-hidden', 'true')
  chip.dataset.mark = mark
  into(box, chip)
}

/** A milestone of work made in a thread: the mark before its words; `asks` is its card. */
const MILESTONES = {
  review: 'review',
  'checks-passed': 'pass',
  'checks-failed': 'fail',
  finished: 'done',
  failed: 'fail',
  stopped: 'off',
}
export function milestoneIn(box, body, { milestone, says, url }) {
  const group = MILESTONES[milestone]
  classOn(box, 'is-mile', group !== undefined)
  if (group !== undefined && childOf(box, 'mk') === null) box.prepend(stateOf(group))
  // Where it is read, a web address alone: its words are the way there.
  if (!/^https?:\/\//.test(url ?? '') || body.firstChild?.tagName === 'A') return
  const attrs = { href: url, target: '_blank', rel: 'noopener noreferrer' }
  body.replaceChildren(el('a', { text: says, attrs }))
}

/** What each message was measured as: its words, its width and its height whole. */
const measured = new WeakMap()
/** How each message is cut again, by its node: drawn before it is on the page, it has no height yet. */
const cuts = new WeakMap()
let laid = null

/**
 * A message cut to its first `ems` where it is taller than that by more than a few lines, ending at
 * a whole line; answers whether it was. Measured where its words, its width or its height whole
 * changed and never for the keyboard's coming. A channel's alone: a thread has every word.
 */
export function cutIn(body, says, ems) {
  if (!cuts.has(body) && typeof globalThis.ResizeObserver === 'function') {
    laid ??= new globalThis.ResizeObserver((all) => {
      for (const { target } of all) cuts.get(target)()
    })
    laid.observe(body)
  }
  cuts.set(body, () => cutIn(body, says, ems))
  // Too few words to be taller, at any width: nothing is measured.
  const short = (says?.length ?? 0) < 200 && (says ?? '').split('\n').length < ems / 2
  let cut = false
  if (!short) {
    const tall = body.scrollHeight || 0
    const key = `${body.clientWidth}:${tall}`
    const had = measured.get(body)
    if (had?.key === key && had.says === says) cut = had.cut
    else {
      const em = Number.parseFloat(globalThis.getComputedStyle?.(body)?.fontSize) || 13
      const room = (globalThis.document?.documentElement?.clientHeight || 900) * 0.45
      const most = Math.max(Math.min(ems * em, room), Math.min(ems, 9) * em)
      cut = tall === 0 || tall > most + 4 * em
      if (cut && tall > 0) body.style.setProperty('--cut', `${cutAt(endsOf(body), most)}px`)
      measured.set(body, { key, says, cut })
    }
  }
  classOn(body, 'is-folded', cut)
  return cut
}

/** How long the way back to the newest stays once the list is still. */
const REST_MS = 2_000

/** A list kept at its newest until somebody scrolls up, then a press at its foot back to it, which says what came since; `grows`, what is in it. */
export function endOf(node, ...grows) {
  const newer = button('', {
    kind: 'th-newer',
    icon: 'send',
    label: 'Newest messages',
    does: () => end(),
  })
  newer.hidden = true
  let at = true
  let seen
  /** What it was opened at instead of its newest, and where that put it: kept there until it is moved. */
  let aim = null
  let aimed = 0
  const toAim = () => {
    node.scrollTop = aim.offsetTop - node.offsetTop
    aimed = top = node.scrollTop
    at = node.scrollHeight - node.scrollTop - node.clientHeight < 40
  }
  const end = () => {
    aim = null
    node.scrollTop = node.scrollHeight
    at = true
    shows(0)
  }
  /** Drawn while its newest is out of sight: how many came since, or the arrow alone. */
  function shows(fresh) {
    newer.hidden = at || node.scrollHeight - node.scrollTop - node.clientHeight < 40
    textIn(newer.querySelector('.btn-words'), fresh > 0 ? `${fresh} new` : '')
    newer.setAttribute('aria-label', fresh > 0 ? `${fresh} new messages` : 'Newest messages')
  }
  let came = 0
  let top = 0
  let rest
  /** It stands over words, so it goes once the list is still, unless it says what came. */
  const stirred = () => {
    classOn(newer, 'is-rest', false)
    clearTimeout(rest)
    rest = setTimeout(() => classOn(newer, 'is-rest', true), REST_MS)
  }
  node.addEventListener('scroll', () => {
    if (Math.abs(node.scrollTop - aimed) > 2) aim = null
    const foot = node.scrollHeight - node.scrollTop - node.clientHeight < 40
    // Only going up leaves it: what is under it grew, or its box did, and nobody moved.
    if (foot) at = true
    else if (node.scrollTop < top) at = false
    top = node.scrollTop
    if (at) came = 0
    shows(came)
    stirred()
  })
  // Its sheet, a font, a picture or the box under it changes how tall it is after it was drawn.
  if (typeof globalThis.ResizeObserver === 'function') {
    const again = new globalThis.ResizeObserver(() => {
      if (aim !== null) toAim()
      else if (at) node.scrollTop = node.scrollHeight
    })
    for (const one of [node, ...grows]) again.observe(one)
  }
  return {
    newer,
    /** Whether its newest is what is on the screen. */
    at: () => at,
    /** Another one's list: at its newest again. */
    reset() {
      aim = null
      at = true
      seen = undefined
    },
    /** Opened at `row` rather than at its newest: what is new in it starts there. */
    from(row) {
      aim = row
    },
    /** What is in it now, drawn, by key: new is what came after the last one that was seen. */
    drawn(keys) {
      if (aim !== null) {
        seen ??= keys.at(-1)
        toAim()
        return shows(0)
      }
      if (at) {
        node.scrollTop = node.scrollHeight
        seen = keys.at(-1)
        came = 0
        return shows(0)
      }
      const from = keys.indexOf(seen)
      came = from === -1 ? 0 : keys.length - 1 - from
      shows(came)
    },
  }
}

// The box under a channel and under a thread: words, who will answer them, what a new agent would
// run on, and the lists `/` and `@` open over it. One maker for both, so they cannot differ.
//
// **It is the orchestrator's box** (`.composer`, `pane.css`): one line at rest — the clip, the words,
// who they go to, dictation, Send — and past that line the words have the whole width with the
// presses under them (`fitWords`). Only who answers and what on are its own.

/** A box narrower than this gives its words the whole width once they pass one line. */
const NARROW = 640

/**
 * `on`: `label`, for a screen reader; `skills()` and `mentions()`, where each list is read, and
 * `commands`, whether `/` lists those too; `model(anchor)`, what its press opens; `history()`, what
 * the person said where it is, oldest first; `begin(words)`,
 * asked as they leave the box, which answers what sends them — `send({ ids, to })`, answering
 * `{ ok, said }` — and `gone()`, for words that were not taken.
 *
 * **Its words ask whoever they mention, and the channel's orchestrator where they mention nobody**:
 * who they go to is said beside Send as they are typed, and `to` is exactly those mentioned, empty
 * for none, since only here is it known what was pasted.
 */
export function boxOf(ctx, on) {
  const node = el('form', { class: 'th-box' })
  const words = el('textarea', { attrs: { rows: '1', placeholder: '', 'aria-label': on.label } })
  const placeholder = placeholderOn(words)
  const send = button('', { kind: 'send is-quiet', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  const model = button('', { kind: 'bare th-chip-model', does: () => void on.model(model) })
  model.setAttribute('aria-haspopup', 'menu')
  /** Who the words go to, as they are typed: `To` whoever they mention, or the channel's orchestrator. */
  const goes = el('span', { class: 'th-goes', attrs: { role: 'status' } })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  // Dictation: the words after what is typed, never sent by it.
  const mic = micOf({ input: words, put: (w) => put(w), say: (w) => textIn(said, w) })
  // Pictures and files with the words, handed over first (`box-files.js`).
  const files = boxClipOf(ctx, said)
  const field = el('div', { class: 'composer talk-field th-field' })
  const row = el('div', { class: 'talk-row' })
  files.intoRow(field, row, field, words, goes, model, mic.node, send)
  // What was said here before, back on ↑, ↓ and ctrl+r, as in every other box.
  const before = saidKeysOf(words, {
    history: () => historyOf(on.history?.() ?? []),
    put: (w) => put(w),
    send: () => go(),
  })
  into(node, into(field, row), before.node, said)

  /** Who can be asked where the words go, once an `@` was typed there; `asked`, the names looked for past its end. */
  let known = null
  let looking = false
  let listing = null
  /** The words as last looked at, and where the `@`s that were pasted into them are. */
  let last = ''
  let quoted = []
  /** What is said under the box because of the words in it now, and goes when they do. */
  let trouble = ''
  /** What it is on now, and the words left unsent in each other place. */
  let at = null
  const unsent = new Map()
  /** The words of each place past this page too, as the other boxes keep theirs. */
  let drafted = false
  const keptOf = (place) => unsentOf(`box:${place}`, () => ctx.session?.()?.device ?? null)
  const keep = () => at !== null && drafted && keptOf(at).setDraft(words.value, 0)
  const ASKS = { name: 'Tade', none: '' }
  let shown = { box: [''], model: null, asks: ASKS }
  /** Whom the words in the box ask; nobody where the orchestrator they would is gone. */
  function namesIn(typed, who, pasted) {
    const { name, none } = shown.asks ?? ASKS
    const named = namedIn(typed, who, pasted, name)
    const plain = named.to.length + named.unread.length === 0 && !named.stops
    if (!plain || none === '' || typed.trim() === '') return named
    return { ...named, trouble: none, stops: !typed.trim().startsWith('/') }
  }
  /** The words a starter put here, which another starter replaces while they are untouched. */
  let started = ''

  const list = triggerOn(words, {
    opens: /^\s*\/|(?:^|\s)@/,
    sources: (made) => [
      made.slashOf(ctx, on.skills, on.commands),
      made.mentionsOf(
        ctx,
        () => {
          listing = at
          return on.mentions()
        },
        (got) => {
          // Read for a place left since, it says nobody who is here.
          if (listing !== at) return
          known = got
          draw()
        },
      ),
    ],
    over: field,
    put: (text) => put(text),
    failed: (why) => textIn(said, why),
  })
  words.addEventListener('input', (event) => {
    before.typed()
    list.typed(event)
    moved(/^insertFrom(Paste|Drop)/.test(event?.inputType ?? ''))
    draw()
  })

  /** The words are something else now: what was pasted moves with them. */
  function moved(pasted = false) {
    quoted = quotedAfter(quoted, last, words.value, pasted)
    last = words.value
    keep()
  }
  function put(text) {
    words.value = text
    moved()
    draw()
  }
  /** Words put in with where their pasted `@`s are, as they left. */
  function hold(text, at_) {
    words.value = last = text
    quoted = at_
    keep()
  }

  /** `known`, or as much more of it as says who `names` are; null where it could not be read. */
  async function read(path, now, names) {
    let got = now
    const look = async (q) => {
      const came = await askInTime(ctx.ask, `${path}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
      return came.status === 200 && Array.isArray(came.body?.who) ? came.body : null
    }
    got ??= await look('')
    for (const name of got !== null && got.left > 0 ? names : []) {
      const more = await look(name)
      if (more === null) return null
      const who = [
        ...got.who,
        ...more.who.filter((one) => !got.who.some((has) => has.id === one.id)),
      ]
      got = { ...got, who, asked: [...(got.asked ?? []), name.toLowerCase()] }
    }
    return got
  }
  /** Who the names being typed are, read once they rest: said before anything is sent. */
  function lookUp() {
    if (looking) return
    looking = true
    const place = at
    setTimeout(async () => {
      const { unread } = namesIn(words.value, known, quoted)
      const got =
        place !== at || unread.length === 0 ? null : await read(on.mentions(), known, unread)
      looking = false
      if (place !== at || got === null) return
      known = got
      draw()
    }, 200)
  }

  /** As tall as its words, asked again only where they, its width or what is beside them changed. */
  let fitted = ''
  function fit() {
    const wide = field.clientWidth || 0
    const now = [wide, goes.textContent, model.hidden || model.textContent, words.value].join('\n')
    if (now === fitted) return
    fitted = now
    // A thread's column on a wide page is as narrow as a phone: its words need the width as much.
    fitWords(field, words, wide > 0 && wide < NARROW ? true : undefined)
  }

  function draw() {
    placeholder(...shown.box)
    const named = namesIn(words.value, known, quoted)
    if (named.unread.length > 0) lookUp()
    const typed = words.value.trim()
    // `/` with nobody named is a command, a skill, or refused in words: said of nobody.
    const heads =
      named.unread.length > 0
        ? 'Reading who is here'
        : named.to.length > 0
          ? `To ${named.names.join(', ')}`
          : typed === '' || typed.startsWith('/') || named.stops
            ? ''
            : `To ${(shown.asks ?? ASKS).name}`
    textIn(goes, heads)
    goes.hidden = heads === ''
    classOn(goes, 'is-asked', heads.startsWith('To '))
    model.hidden = shown.model === null || !named.to.some((id) => id.startsWith('here/'))
    textIn(model.querySelector('.btn-words'), shown.model === null ? '' : `${shown.model.said} ▾`)
    classOn(model, 'is-told', shown.model?.told === true)
    const runs = shown.model?.pending ? 'Switches after this turn' : 'What it runs on'
    model.title = `${runs}: ${shown.model?.said ?? ''}`
    if (said.textContent === trouble || named.trouble !== '') textIn(said, named.trouble)
    trouble = named.trouble
    classOn(send, 'is-quiet', words.value.trim() === '')
    fit()
  }

  node.addEventListener('submit', (event) => {
    event.preventDefault()
    go()
  })
  /** One at a time and in order, so three messages typed quickly are three, as they were typed. */
  let turn = Promise.resolve()
  function go() {
    const typed = words.value
    if (typed.trim() === '') {
      // Files alone are nothing anybody was asked: said as the orchestrator's box says it.
      if (files.count() > 0) textIn(said, sendSaid('', files.count()).said)
      return
    }
    list.close()
    const from = at
    const named = namesIn(typed, known, quoted)
    if (named.stops) return draw()
    const as = { typed, quoted, known, named, path: on.mentions(), lifted: files.lift() }
    const mine = on.begin(typed)
    textIn(said, 'Sending…')
    // Out of the box at once: the words are on the screen where they were said, or back here.
    hold('', [])
    draw()
    turn = turn.then(() => sent(as, mine, from))
  }
  /** Whom the words ask, read now where a name in them was not known yet: `{ to }`, or why not. */
  async function whom({ typed, quoted, known, named, path }) {
    if (named.unread.length === 0) return { to: named.to }
    const got = await read(path, known, named.unread)
    if (got === null)
      return { why: 'Who is here could not be read, so it was not sent. Send again.' }
    const now = namesIn(typed, got, quoted)
    return now.stops ? { why: now.trouble } : { to: now.to }
  }
  async function sent(as, mine, from) {
    const { typed } = as
    let came = null
    const { to, why } = await whom(as)
    if (to === undefined) {
      came = { ok: false, said: why }
      as.lifted.back()
    } else
      await files.send(async (ids) => {
        came = await mine.send({ ids, to })
        return came
      }, as.lifted)
    const ok = came?.ok === true
    // A file not taken was said under the box already, and the words were not sent.
    if (ok) textIn(said, '')
    else if (came !== null) textIn(said, came.said)
    if (!ok) {
      mine.gone()
      if (from !== at) {
        unsent.set(from, as)
        keptOf(from).setDraft(typed, 0)
      } else if (words.value === '') hold(typed, as.quoted)
      else
        hold(`${typed}\n${words.value}`, [
          ...as.quoted,
          ...quoted.map((one) => one + typed.length + 1),
        ])
    }
    draw()
  }
  enterSends(words, go, { key: (event) => list.key(event) || before.key(event) })

  return {
    node,
    words,
    focus: () => words.focus(),
    /** Words offered, put in to be finished or sent: after what was typed, never over it. */
    start(text) {
      const typed = words.value === started ? '' : words.value.trimEnd()
      words.value = typed === '' ? text : `${typed}\n${text}`
      moved()
      started = typed === '' ? text : ''
      draw()
      words.focus()
      words.setSelectionRange?.(words.value.length, words.value.length)
    },
    say: (text) => textIn(said, text),
    /** Files dropped on the column it is under; none where it is not shown. */
    take: (list) => node.hidden || files.take(list),
    /** What it is on and what it says there: the words left unsent in each place wait in it. */
    update(place, says) {
      if (place !== at) {
        if (at !== null && words.value !== '') unsent.set(at, { typed: words.value, quoted })
        const left = unsent.get(place)
        unsent.delete(place)
        at = place
        before.typed()
        files.at(place)
        hold(left?.typed ?? '', left?.quoted ?? [])
        drafted = false
        known = null
        list.close()
        textIn(said, '')
      }
      // What was kept past the page, once this pairing is known, and never over words typed since.
      if (!drafted && ctx.session?.()?.device) {
        drafted = true
        const { words: kept } = keptOf(at).draft()
        if (words.value === '' && kept !== '') hold(kept, [])
        else keep()
      }
      shown = says
      draw()
    },
  }
}
