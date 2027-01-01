// What the orchestrator left in the background, as a sheet over the page: the
// window's modal (`panels/background/view.ts`) as a page draws it. Each job
// running — what it is for, command or helper, how long against its limit,
// the last line it printed, and a Stop — then those that ended in the last hour
// with how. Each opens to what it is exactly (`job-open.js`), and back is the list.
// Read the first time the count is pressed (`frame.js`, `talk.js`).

import { keyOf } from '../controls.js'
import { el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { deliver } from './acts.js'
import { jobOpenOf } from './job-open.js'
import { endSaid, runSaid } from './job-words.js'
import { button } from './make.js'
import { dialogOf } from './over.js'

/** The rows the sheet draws, out of the page's store: running, then what ended. */
export function jobsRows(store, now) {
  const running = (store.background ?? []).map((one) => ({
    key: one.id,
    id: one.id,
    what: one.what,
    meta: `${one.kind} · ${runSaid(one, now)}`,
    last: one.last ?? '',
    tone: 'work',
    stop: true,
  }))
  const ended = (store.backgroundEnded ?? []).map((one) => {
    const end = endSaid(one)
    return {
      key: one.id,
      id: one.id,
      what: one.what,
      meta: `${one.kind} · ${end.said} · ${runSaid(one, now)}`,
      last: one.last ?? '',
      tone: end.tone,
      stop: false,
    }
  })
  return { running, ended }
}

/** The sheet; `open(store, now)` draws and shows it, and every paint while it is open redraws it. */
export function jobsSheetOf(ctx) {
  const node = dialogOf('jobs-sheet', 'In the background')
  const title = el('h2', { text: 'In the background' })
  const close = button('Close', { kind: 'quiet sheet-close', does: () => node.close() })
  const back = button('Back', { kind: 'bare job-back', icon: 'back', does: () => list() })
  back.hidden = true
  const head = into(el('div', { class: 'over-head' }), back, title, close)
  const running = el('ul', { class: 'jobs-list', attrs: { 'aria-label': 'Running' } })
  const none = el('p', { class: 'jobs-none', text: 'Nothing is running in the background.' })
  const endedHead = el('h3', { class: 'jobs-h', text: 'Recently ended' })
  const ended = el('ul', { class: 'jobs-list', attrs: { 'aria-label': 'Recently ended' } })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const body = into(el('div', { class: 'over-body' }), running, none, endedHead, ended)
  const one = jobOpenOf(ctx, {
    shown: () => node.open,
    stop: (id) => stopped(id),
    leave: () => node.close(),
  })
  one.node.hidden = true
  into(node, head, body, one.node, came)

  // Escape, and a phone's own back, are the list again before they are out of the sheet.
  const stepBack = (event) => {
    if (one.id() === null || (event.type === 'keydown' && event.key !== 'Escape')) return
    event.preventDefault()
    event.stopImmediatePropagation()
    list()
  }
  node.addEventListener('keydown', stepBack, true)
  node.addEventListener('cancel', stepBack, true)
  node.addEventListener('close', () => one.close())

  function opened(id, what) {
    came.hidden = true
    body.hidden = true
    back.hidden = false
    one.node.hidden = false
    textIn(title, what)
    node.classList.add('is-one')
    one.open(id)
    back.focus?.()
  }
  function list() {
    const was = one.id()
    one.close()
    came.hidden = true
    one.node.hidden = true
    back.hidden = true
    body.hidden = false
    node.classList.remove('is-one')
    draw(ctx.store(), Date.now())
    if (was !== null) node.querySelector?.(`[data-key="${was}"] .job-go`)?.focus?.()
  }
  async function stopped(id) {
    const got = await deliver(ctx, 'quit', {
      machine: 'here',
      job: id,
      was: 'running',
      key: keyOf(),
      rev: ctx.revOf(),
    })
    textIn(came, got.said)
    came.hidden = false
    ctx.announce(got.said)
  }

  const make = () => {
    const item = el('li', { class: 'job' })
    const go = el('button', { class: 'job-go', attrs: { type: 'button' } })
    const what = el('span', { class: 'job-what' })
    go.addEventListener('click', () => opened(item.getAttribute('data-key'), what.textContent))
    const stop = button('Stop', { kind: 'job-stop' })
    stop.addEventListener('click', async () => {
      stop.disabled = true
      await stopped(item.getAttribute('data-key'))
      stop.disabled = false
    })
    into(go, what, el('span', { class: 'job-meta' }), el('span', { class: 'job-last' }))
    into(item, go, stop, icon('chevron'))
    return item
  }
  const fill = (item, one) => {
    const [go, stop] = item.children
    const [what, meta, last] = go.children
    textIn(what, one.what)
    stop.hidden = !one.stop
    stop.setAttribute('aria-label', `Stop ${one.what}`)
    textIn(meta, one.meta)
    meta.className = `job-meta is-${one.tone}`
    textIn(last, one.last === '' ? '' : `› ${one.last}`)
    last.hidden = one.last === ''
  }

  function draw(store, now) {
    const rows = jobsRows(store, now)
    keyed(running, rows.running, (one) => one.key, make, fill)
    keyed(ended, rows.ended, (one) => one.key, make, fill)
    none.hidden = rows.running.length > 0
    endedHead.hidden = rows.ended.length === 0
    if (one.id() !== null) return
    textIn(
      title,
      rows.running.length > 0
        ? `In the background · ${rows.running.length} running`
        : 'In the background',
    )
  }

  return {
    node,
    open(store, now) {
      list()
      draw(store, now)
      if (!node.isConnected) document.body.append(node)
      if (!node.open) node.showModal()
    },
    /** Kept in step with the page while it is open. */
    update(store, now) {
      if (node.open) draw(store, now)
    },
  }
}
