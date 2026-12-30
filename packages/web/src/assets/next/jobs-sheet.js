// What the orchestrator left in the background, as a sheet over the page: the
// window's modal (`panels/background/view.ts`) as a page draws it. Each job
// running — what it is for, command or helper, how long against its limit,
// the last line it printed, and a Stop — then those that ended in the last hour
// with how. Read the first time the count is pressed (`frame.js`, `talk.js`).

import { keyOf } from '../controls.js'
import { el, into, keyed, textIn } from '../dom.js'
import { duration } from '../figures.js'
import { deliver } from './acts.js'
import { button } from './make.js'
import { dialogOf } from './over.js'

/** A run against its limit: `6m of 30m`, `6m` with none, `ran 3m` once it ended. */
export function runSaid(job, now) {
  const at = Date.parse(job.at)
  const until = job.endedAt === undefined ? now : Date.parse(job.endedAt)
  const took = Number.isNaN(at) ? '' : duration(Math.max(0, until - at))
  if (job.endedAt !== undefined) return took === '' ? '' : `ran ${took}`
  return typeof job.limit === 'number' ? `${took} of ${duration(job.limit * 1000)}` : took
}

/** How one ended, and its tone: `ok · exit 0`, `failed · exit 2`, `stopped · why`. */
export function endSaid(job) {
  if (job.how === 'finished') {
    const ok = job.said === 'exit 0'
    return { said: `${ok ? 'ok' : 'failed'} · ${job.said}`, tone: ok ? 'ok' : 'fail' }
  }
  return { said: job.said.replace(/^(stopped|lost): /, '$1 · '), tone: 'need' }
}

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
  const head = into(el('div', { class: 'over-head' }), title, close)
  const running = el('ul', { class: 'jobs-list', attrs: { 'aria-label': 'Running' } })
  const none = el('p', { class: 'jobs-none', text: 'Nothing is running in the background.' })
  const endedHead = el('h3', { class: 'jobs-h', text: 'Recently ended' })
  const ended = el('ul', { class: 'jobs-list', attrs: { 'aria-label': 'Recently ended' } })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  into(node, head, into(el('div', { class: 'over-body' }), running, none, endedHead, ended, came))

  const make = () => {
    const item = el('li', { class: 'job' })
    const top = el('div', { class: 'job-top' })
    const what = el('span', { class: 'job-what' })
    const stop = button('Stop', { kind: 'job-stop' })
    stop.addEventListener('click', async () => {
      const id = item.getAttribute('data-key')
      stop.disabled = true
      const got = await deliver(ctx, 'quit', {
        machine: 'here',
        job: id,
        was: 'running',
        key: keyOf(),
        rev: ctx.revOf(),
      })
      stop.disabled = false
      textIn(came, got.said)
      came.hidden = false
      ctx.announce(got.said)
    })
    into(top, what, stop)
    into(item, top, el('p', { class: 'job-meta' }), el('p', { class: 'job-last' }))
    return item
  }
  const fill = (item, one) => {
    const [top, meta, last] = item.children
    textIn(top.firstChild, one.what)
    top.lastChild.hidden = !one.stop
    top.lastChild.setAttribute('aria-label', `Stop ${one.what}`)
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
      came.hidden = true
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
