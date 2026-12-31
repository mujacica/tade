// The Inbox does not need the reading pane until someone opens a row or its menu.
import { classOn, el, into, textIn } from '../dom.js'
import { ANSWER_MS } from './in-time.js'
import { button, topHeading } from './make.js'

/** A sheet read after the first visit, linked once: what it draws is not painted before it. */
export function sheetRead(name, file) {
  if (document.querySelector(`.${name}`)) return Promise.resolve()
  return new Promise((done, refuse) => {
    const link = el('link', {
      class: name,
      attrs: { rel: 'stylesheet', href: `/assets/next/${file}` },
    })
    const failed = () => {
      clearTimeout(timer)
      link.remove()
      refuse(new Error('no stylesheet came'))
    }
    const timer = setTimeout(failed, ANSWER_MS)
    link.addEventListener('error', failed, { once: true })
    link.addEventListener(
      'load',
      () => {
        clearTimeout(timer)
        done()
      },
      { once: true },
    )
    document.head.append(link)
  })
}

export function paneFrame(ctx, named = { class: 'pane', attrs: { id: 'pane', tabindex: '-1' } }) {
  const node = el('main', named)
  const empty = el('p', { class: 'empty pane-empty' })
  // On a phone, nothing else on this screen leads back to the list.
  const back = button('Back to the list', { kind: 'pane-back', icon: 'back', does: ctx.back })
  const none = into(el('div', { class: 'pane-none' }), empty, back)
  return {
    node: into(node, none),
    none,
    show({ row, none: said, alone }) {
      none.hidden = row !== null
      back.hidden = said === ''
      textIn(empty, said)
      // An agent or a document being opened: Tade's mark over its words (`desk.css`'s `.ld`).
      classOn(empty, 'ld', said === 'Opening…' || said === 'Loading…')
      const heading = alone && row === null && said !== ''
      if (heading) empty.setAttribute('role', 'heading')
      else empty.removeAttribute('role')
      topHeading(empty, heading)
    },
  }
}

/** A document's pane (`docs-pane.js`), read when the first document is opened, in the same node. */
export function docsLater(ctx) {
  const frame = paneFrame(ctx, { class: 'pane doc-pane', attrs: { tabindex: '-1' } })
  const { node, none } = frame
  node.hidden = true
  const retry = button('Try again', { does: () => void load() })
  none.append(retry)
  let pane = null
  let reading = null
  let failed = false
  let view = null

  function waiting() {
    const said = failed ? 'The document could not open.' : 'Opening…'
    frame.show({ ...view, row: null, none: said })
    retry.hidden = !failed
  }

  function load() {
    failed = false
    waiting()
    reading ??= Promise.all([import('./docs-pane.js'), import('./hand-line.js')])
      .then(([{ docsPaneOf }]) => {
        const made = docsPaneOf(ctx, node)
        none.remove()
        pane = made
        pane.update(view)
      })
      .catch((err) => {
        failed = true
        ctx.announce(`The document could not open (${err?.message ?? err}).`)
        waiting()
      })
      .finally(() => {
        reading = null
      })
    return reading
  }

  return {
    node,
    update(next) {
      if (view?.row?.key !== next.row?.key) failed = false
      view = next
      if (pane !== null) return pane.update(next)
      node.hidden = next.row === null
      if (next.row !== null && !failed) void load()
    },
    type() {
      if (pane !== null) return pane.type()
      const key = view?.row?.key
      void reading?.then(() => view?.row?.key === key && !node.hidden && pane?.type())
    },
  }
}

/** Build the full pane once, in the same node, on the first real use. */
export function paneLater(ctx) {
  const frame = paneFrame(ctx)
  const { node, none } = frame
  const retry = button('Try again', { does: () => void load() })
  retry.hidden = true
  none.append(retry)
  let pane = null
  let reading = null
  let failed = false
  let view = null

  function load() {
    if (pane !== null) return Promise.resolve(pane)
    if (reading !== null) return reading
    failed = false
    if (view?.row) waiting()
    reading = Promise.all([
      import('./pane.js'),
      sheetRead('agent-pane-sheet', 'agent.css'),
      import('./hand-line.js'),
    ])
      .then(([{ paneOf }]) => paneOf(ctx, frame))
      .then(
        (made) => {
          pane = made
          retry.remove()
          ctx.paint()
          return made
        },
        (err) => {
          failed = true
          ctx.announce(`The reading pane could not open (${err?.message ?? err}).`)
          if (view?.row) waiting()
          return null
        },
      )
      .finally(() => {
        reading = null
      })
    return reading
  }

  function use(action) {
    if (pane !== null) action(pane)
    else void load().then((made) => made !== null && action(made))
  }

  function waiting() {
    const said = failed ? 'The reading pane could not open.' : 'Opening…'
    frame.show({ ...view, row: null, none: said })
    retry.hidden = !failed
  }

  return {
    node,
    update(next) {
      if (view?.row?.key !== next.row?.key) failed = false
      view = next
      if (pane !== null) pane.update(next)
      else if (next.row === null) {
        retry.hidden = true
        frame.show(next)
      } else {
        waiting()
        if (!failed) void load()
      }
    },
    rest() {
      view = null
      pane?.rest()
    },
    allow: () => pane?.allow(),
    deny: () => pane?.deny(),
    search(words) {
      if (words === undefined) return pane?.search()
      load().then((made) => requestAnimationFrame(() => made?.search(words)))
    },
    menu: () => pane?.menu(),
    type() {
      if (pane !== null) pane.type()
      else if (reading !== null) {
        const key = view?.row?.key
        void reading.then((made) => {
          if (view?.row?.key === key && !node.hidden) made?.type()
        })
      }
    },
    put: (key, words) => use((made) => made.put(key, words)),
    /** Every agent's box, for a screen that draws one of its own (`team-graph.js`); null unread. */
    boxFor: () => load().then((made) => made?.boxFor ?? null),
    cleanup: (rows) => use((made) => made.cleanup(rows)),
    rowMenu: (row, href, from, edge) => use((made) => made.rowMenu(row, href, from, edge)),
    rowQuick: (row, action, from) => use((made) => made.rowQuick(row, action, from)),
  }
}
