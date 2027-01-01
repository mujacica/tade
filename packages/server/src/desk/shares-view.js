// The server desk's Shared (roam P6's server half): what somebody using the
// server handed you, read here; and your own laptops' shares, each with whom
// it is handed to, a person picked to hand it to, and Stop to take it back.
//
// What is drawn is `GET /v1/shares` (`desk-shares.ts`), put in words by
// `shares.js`. **Reading is reading and nothing more**: a document, a change
// and its diffs, and a comment for the person who shared it where they let
// you — no agent, no verb, no terminal, whatever your role. Every read goes to
// the server (`POST /v1/shared/read`), which asks the laptop it lives on, and
// what comes back is drawn as text, never as markup it did not make itself
// (`docPage`, the away view's own, which builds elements).
//
// Read when it is opened and after every press, never on a clock of its own.

import { textIn } from '/desk/away/dom.js'
import { docPage } from '/desk/away/next/doc-page.js'
import {
  asleepSaid,
  changesSaid,
  daySaid,
  daysOffered,
  diffLines,
  howSaid,
  mineLine,
  opensSaid,
  pickable,
  queryOf,
  refusalSaid,
  withYouLine,
} from '/desk/shares.js'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A document's sheet, linked once, with the first one read. */
function documentStyle() {
  if (document.querySelector('.doc-page-sheet')) return
  const link = document.createElement('link')
  link.className = 'doc-page-sheet'
  link.rel = 'stylesheet'
  link.href = '/desk/doc-page.css'
  document.head.append(link)
}

/**
 * The Shared screen. `authed` is the desk's own HTTP routes with the session
 * (`read` and `post` answer the status and body, so a refusal is said);
 * `counted` is told how many things are shared with you, for the sidebar.
 */
export function sharesScreen({ h, authed, counted = () => {} }) {
  let data = null
  let problem = null
  /** What the last press came to, drawn until the screen is read again. */
  let told = ''
  /** The thing shared with you that is open, or null for the lists. */
  let reading = null
  /** What follows a selection in what is open, one at a time. */
  let selecting = null
  const body = h('div', { class: 'pane-body' })
  const element = h(
    'div',
    { class: 'pane solo shares' },
    h(
      'div',
      { class: 'pane-head' },
      h('h2', {}, 'Shared'),
      h('span', { class: 'grow' }),
      h(
        'button',
        { type: 'button', class: 'bare small', 'data-act': 'again', onclick: () => void read() },
        'Read again',
      ),
    ),
    body,
  )

  async function read(answer = null) {
    try {
      const got = answer ?? (await authed.read('/v1/shares'))
      if (got.status !== 200) throw new Error(got.json?.why ?? 'What is shared could not be read.')
      data = got.json
      problem = null
      if (data.said) told = data.said
      counted(data.withYou.length, data.mine.length)
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  async function press(payload) {
    told = 'Asking the server…'
    draw()
    try {
      const got = await authed.post('/v1/shares', payload)
      if (got.status !== 200) throw new Error(got.json?.why ?? `the server answered ${got.status}`)
      await read(got)
    } catch (error) {
      told = error.message
      draw()
    }
  }

  /** One read of what is open, as the server relays it: the laptop's JSON, or why not. */
  async function ask(pick, name, query = '', comment = null) {
    try {
      const got = await authed.post('/v1/shared/read', { pick, name, query, comment })
      return got.status === 200
        ? { ok: true, body: got.json }
        : { ok: false, said: refusalSaid(got.status, got.json?.why ?? '') }
    } catch (error) {
      return { ok: false, said: refusalSaid(0, error.message) }
    }
  }

  function draw() {
    if (reading !== null) return
    if (problem !== null) return fill(body, h('p', { class: 'reason' }, problem))
    if (data === null) return fill(body, h('p', { class: 'quiet' }, 'Reading what is shared…'))
    fill(
      body,
      told ? h('p', { class: 'said', role: 'status' }, told) : null,
      h('div', { class: 'sec-h' }, 'Shared with you'),
      data.withYou.length === 0
        ? h('p', { class: 'nothing' }, 'Nothing is shared with you.')
        : data.withYou.map(withYouRow),
      h('div', { class: 'sec-h' }, 'Your shares'),
      data.mine.length === 0
        ? h(
            'p',
            { class: 'nothing' },
            'Nothing your linked laptops share. Share a document or a change on one, and hand it to somebody here.',
          )
        : data.mine.map(mineRow),
    )
  }

  function withYouRow(one) {
    const asleep = asleepSaid(one)
    return h(
      'div',
      { class: 'kv shared-row', 'data-pick': one.pick },
      h(
        'div',
        { class: 'name' },
        h('span', {}, one.title),
        h('span', { class: 'quiet' }, withYouLine(one)),
      ),
      asleep ? h('p', { class: 'reason' }, asleep) : null,
      h(
        'button',
        {
          type: 'button',
          class: 'btn small',
          'data-act': 'open',
          onclick: () => void open(one),
        },
        'Open',
      ),
    )
  }

  function mineRow(one) {
    const left = pickable(data.people, one)
    const who =
      left.length === 0
        ? null
        : h(
            'select',
            { 'aria-label': `Who to share ${one.title} with`, 'data-pick': 'who' },
            ...left.map((person) => h('option', { value: person.id }, person.name)),
          )
    const days = h(
      'select',
      { 'aria-label': 'For how long', 'data-pick': 'days' },
      ...daysOffered(data.days, data.mostDays).map((n) =>
        h(
          'option',
          { value: String(n), ...(n === data.days ? { selected: true } : {}) },
          `${n} day${n === 1 ? '' : 's'}`,
        ),
      ),
    )
    return h(
      'div',
      { class: 'kv shared-row', 'data-share': one.id, 'data-place': one.place },
      h(
        'div',
        { class: 'name' },
        h('span', {}, one.title),
        h('span', { class: 'quiet' }, mineLine(one)),
      ),
      ...one.people.map((given) =>
        h(
          'div',
          { class: 'row-split', 'data-given': given.pick },
          h('p', { class: 'now' }, `${given.name} · until ${daySaid(given.until)}`),
          h(
            'button',
            {
              type: 'button',
              class: 'bare small',
              'data-act': 'unpick',
              onclick: () => void press({ press: 'unpick', id: given.pick }),
            },
            'Stop',
          ),
        ),
      ),
      who === null
        ? h('p', { class: 'reason' }, 'Everybody using this server can read it already.')
        : h(
            'div',
            { class: 'row-split' },
            who,
            days,
            h(
              'button',
              {
                type: 'button',
                class: 'btn small',
                'data-act': 'pick',
                onclick: () =>
                  void press({
                    press: 'pick',
                    place: one.place,
                    share: one.id,
                    to: who.value,
                    days: Number(days.value),
                  }),
              },
              'Share',
            ),
          ),
    )
  }

  /** One thing shared with you, read: its document, its change, and a comment where allowed. */
  async function open(one) {
    reading = one
    const doc = h('section', { class: 'shared-doc' })
    const changes = h('section', { class: 'shared-changes' })
    fill(
      body,
      h(
        'div',
        { class: 'row-split' },
        h(
          'button',
          {
            type: 'button',
            class: 'bare small',
            'data-act': 'back',
            onclick: () => {
              reading = null
              draw()
            },
          },
          'Back',
        ),
      ),
      h('h3', {}, one.title),
      h('p', { class: 'quiet' }, `${opensSaid(one)} · ${withYouLine(one)}`),
      one.document !== null ? doc : null,
      one.changes ? changes : null,
      one.comments ? commentForm(one, doc) : null,
    )
    if (one.document !== null) void readDocument(one, doc)
    if (one.changes) void readChanges(one, changes)
  }

  async function readDocument(one, doc) {
    documentStyle()
    const node = h('div', { class: 'ui-md' })
    const page = docPage(h('div', { class: 'doc-pages' }, node))
    doc.replaceChildren(page.node)
    let words = ''
    let from = 0
    let file = ''
    textIn(node, 'Reading…')
    // A piece at a time, to its end: a document is read whole here, as a reader's page reads it.
    for (let pieces = 0; pieces < 200; pieces++) {
      const got = await ask(one.pick, 'shared document', queryOf({ from: String(from), file }))
      if (!got.ok) return textIn(node, got.said)
      if (got.body.why !== null) return textIn(node, `It cannot be read now: ${got.body.why}.`)
      words += got.body.words
      file = got.body.file
      page.words(node, words)
      page.draw()
      if (from === 0) page.house(got.body.house)
      if (got.body.next === null) return
      from = got.body.next
    }
  }

  async function readChanges(one, node) {
    const said = h('p', { class: 'quiet' })
    const files = h('ul', { class: 'shared-files' })
    node.replaceChildren(h('h4', {}, 'Changes'), said, files)
    const got = await ask(one.pick, 'shared changes', queryOf({ from: '0' }))
    if (!got.ok) return textIn(said, got.said)
    if (got.body.why !== null) return textIn(said, `Not here: ${got.body.why}.`)
    textIn(said, changesSaid(got.body))
    files.replaceChildren(...got.body.files.map((file) => fileItem(one, file)))
  }

  function fileItem(one, file) {
    const counts = file.added === null ? '' : ` +${file.added} −${file.removed}`
    const pre = h('pre', { class: 'shared-diff' })
    const open = h('details', {}, h('summary', {}, `${file.path}${counts}`), pre)
    let read = false
    open.addEventListener('toggle', async () => {
      if (!open.open || read) return
      read = true
      textIn(pre, 'Reading…')
      let from = 0
      let mark = ''
      const lines = []
      for (let pieces = 0; pieces < 40; pieces++) {
        const query = queryOf({ path: file.path, was: file.was ?? '', from: String(from), mark })
        const got = await ask(one.pick, 'shared diff', query)
        if (!got.ok) return textIn(pre, got.said)
        if (got.body.why !== null) return textIn(pre, `Not here: ${got.body.why}.`)
        lines.push(...diffLines(got.body.words))
        mark = got.body.mark
        if (got.body.next === null) break
        from = got.body.next
      }
      pre.replaceChildren(...lines.map((line) => h('span', { class: line.kind }, `${line.line}\n`)))
    })
    return h('li', {}, open)
  }

  function commentForm(one, doc) {
    let passage = ''
    const shown = h('blockquote', { class: 'shared-passage', hidden: true })
    const words = h('textarea', { rows: '4', maxlength: '4000', 'aria-label': 'Comment' })
    const sent = h('p', { class: 'said', role: 'status' })
    if (selecting !== null) document.removeEventListener('selectionchange', selecting)
    selecting = () => {
      if (reading !== one) return
      const picked = document.getSelection()
      if (picked === null || picked.isCollapsed || !doc.contains(picked.anchorNode)) return
      passage = picked.toString().trim().slice(0, 4000)
      shown.hidden = passage === ''
      textIn(shown, passage)
    }
    document.addEventListener('selectionchange', selecting)
    const send = h(
      'button',
      { type: 'button', class: 'btn main', 'data-act': 'comment' },
      'Send comment',
    )
    send.addEventListener('click', async () => {
      const said = words.value.trim()
      if (said === '') return textIn(sent, 'Write something first.')
      send.disabled = true
      const got = await ask(one.pick, 'shared comment', '', { name: '', passage, words: said })
      send.disabled = false
      if (!got.ok) return textIn(sent, got.said)
      words.value = ''
      passage = ''
      shown.hidden = true
      textIn(sent, 'Sent to the person who shared this, under your name here.')
    })
    return h(
      'section',
      { class: 'shared-say' },
      h('h4', {}, 'Comment'),
      h(
        'p',
        { class: 'quiet' },
        `${howSaid(one)}: your comment goes to the person who shared this. Select words above to say what it is about.`,
      ),
      shown,
      words,
      send,
      sent,
    )
  }

  return {
    open() {
      told = ''
      reading = null
      void read()
      draw()
      return element
    },
    /** Read once without drawing it in front: for the sidebar's row and its count. */
    peek() {
      void read()
    },
  }
}
