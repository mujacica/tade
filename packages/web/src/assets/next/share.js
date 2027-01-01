// The reader's page (`share.html`): the one thing a link opens, and a comment
// for the person who shared it. The token is after the `#` and goes only in
// `x-tade-share` on this page's own requests (`shared.ts`); nothing here is a
// device, keeps anything, or can reach anything but the share's own routes.

import { el, into, textIn } from '../dom.js'
import { docPage } from './doc-page.js'

const HEADER = 'x-tade-share'
const $ = (selector) => document.querySelector(selector)

/** The token, out of the fragment: `#<token>`, nothing else. */
export const tokenOf = (hash) => {
  const token = (hash ?? '').replace(/^#/, '')
  return /^[A-Za-z0-9_-]{20,80}$/.test(token) ? token : null
}

/** What a refusal says to a reader: never the machine's own words for a device. */
export function refusalSaid(status, why = '') {
  if (status === 404) return 'This link has expired, was revoked, or was never made.'
  if (status === 423 || status === 403) return 'This link is read-only.'
  if (status === 429) return 'Too many comments are waiting: try again later.'
  return `The machine this was shared from did not answer${why ? ` (${why})` : ''}. Try again in a while.`
}

/** One diff's lines, each marked as added, removed or neither. */
export function diffLines(words) {
  return words.split('\n').map((line) => ({
    line,
    kind:
      line.startsWith('+') && !line.startsWith('+++')
        ? 'is-add'
        : line.startsWith('-') && !line.startsWith('---')
          ? 'is-del'
          : '',
  }))
}

async function ask(token, path, body) {
  try {
    const answer = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        [HEADER]: token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    // A body that is not JSON is no answer of the machine's; anything else is thrown.
    const parsed = await answer
      .json()
      .catch((err) => (err instanceof SyntaxError ? null : Promise.reject(err)))
    return { status: answer.status, body: parsed }
  } catch (err) {
    // No answer at all: said to the reader as the machine not answering, with why.
    return { status: 0, body: null, why: err?.message ?? String(err) }
  }
}

const query = (params) => `?${new URLSearchParams(params)}`

async function readDocument(token, doc) {
  const node = el('div', { class: 'ui-md' })
  const page = docPage(into(el('div', { class: 'doc-pages' }), node))
  doc.replaceChildren(page.node)
  doc.hidden = false
  let words = ''
  let from = 0
  let file = ''
  // A piece at a time, to its end: a document is read whole here.
  for (let pieces = 0; pieces < 200; pieces++) {
    const got = await ask(token, `/api/shared/document${query({ from: String(from), file })}`)
    if (got.status !== 200) return textIn(node, refusalSaid(got.status, got.why))
    if (got.body.why !== null) {
      textIn(node, `It cannot be read now: ${got.body.why}.`)
      return
    }
    words += got.body.words
    file = got.body.file
    page.words(node, words)
    page.draw()
    if (from === 0) page.house(got.body.house)
    if (got.body.next === null) return
    from = got.body.next
  }
}

function fileItem(token, one) {
  const item = el('li')
  const open = el('details')
  const counts = one.added === null ? '' : ` +${one.added} −${one.removed}`
  const summary = el('summary', { text: `${one.path}${counts}` })
  const pre = el('pre', { class: 'shared-diff' })
  into(item, into(open, summary, pre))
  let read = false
  open.addEventListener('toggle', async () => {
    if (!open.open || read) return
    read = true
    textIn(pre, 'Reading…')
    let from = 0
    let mark = ''
    const lines = []
    for (let pieces = 0; pieces < 40; pieces++) {
      const got = await ask(
        token,
        `/api/shared/diff${query({ path: one.path, was: one.was ?? '', from: String(from), mark })}`,
      )
      if (got.status !== 200 || got.body.why !== null) {
        textIn(
          pre,
          got.status !== 200 ? refusalSaid(got.status, got.why) : `Not here: ${got.body.why}.`,
        )
        return
      }
      lines.push(...diffLines(got.body.words))
      mark = got.body.mark
      if (got.body.next === null) break
      from = got.body.next
    }
    pre.replaceChildren(
      ...lines.map((one) => el('span', { class: one.kind, text: `${one.line}\n` })),
    )
  })
  return item
}

async function readChanges(token) {
  $('.shared-changes').hidden = false
  const got = await ask(token, `/api/shared/changes${query({ from: '0' })}`)
  if (got.status !== 200) return textIn($('.shared-changes-said'), refusalSaid(got.status, got.why))
  const page = got.body
  if (page.why !== null) return textIn($('.shared-changes-said'), `Not here: ${page.why}.`)
  textIn(
    $('.shared-changes-said'),
    page.all === 0
      ? 'Nothing has changed yet.'
      : `${page.all} file${page.all === 1 ? '' : 's'}, +${page.added} −${page.removed}`,
  )
  $('.shared-files').replaceChildren(...page.files.map((one) => fileItem(token, one)))
}

function comments(token) {
  $('.shared-say').hidden = false
  let passage = ''
  document.addEventListener('selectionchange', () => {
    const picked = document.getSelection()
    const doc = $('.shared-doc')
    if (picked === null || picked.isCollapsed || !doc.contains(picked.anchorNode)) return
    passage = picked.toString().trim().slice(0, 4000)
    const shown = $('.shared-passage')
    shown.hidden = passage === ''
    textIn(shown, passage)
  })
  const send = $('.shared-send')
  send.addEventListener('click', async () => {
    const words = $('.shared-words').value.trim()
    if (words === '') return textIn($('.shared-sent'), 'Write something first.')
    send.disabled = true
    const got = await ask(token, '/api/shared/comment', {
      name: $('.shared-name').value.trim().slice(0, 60),
      passage,
      words,
    })
    send.disabled = false
    if (got.status !== 200) return textIn($('.shared-sent'), refusalSaid(got.status, got.why))
    $('.shared-words').value = ''
    passage = ''
    $('.shared-passage').hidden = true
    textIn($('.shared-sent'), 'Sent to the person who shared this.')
  })
}

async function open() {
  const token = tokenOf(location.hash)
  if (token === null) return textIn($('.shared-title'), 'This link is not whole: ask for it again.')
  const got = await ask(token, '/api/shared')
  if (got.status !== 200) return textIn($('.shared-title'), refusalSaid(got.status, got.why))
  const share = got.body
  document.title = `${share.title} · Tade`
  textIn($('.shared-title'), share.title)
  const until = new Date(share.until)
  textIn(
    $('.shared-until'),
    `${share.comments ? 'Read and comment' : 'Read only'} · open until ${until.toLocaleDateString()}`,
  )
  if (share.document !== null) void readDocument(token, $('.shared-doc'))
  if (share.changes) void readChanges(token)
  if (share.comments) comments(token)
}

if (typeof document !== 'undefined' && document.querySelector('.shared') !== null) void open()
