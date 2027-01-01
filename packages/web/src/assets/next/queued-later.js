// The page of queued work (`queued-page.js`), read when the first one is opened: most first
// visits open none, and it is drawn out of Settings' own rows, whose sheet comes with it.

import { el, textIn } from '../dom.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'

/** `update(row, now)`: the queued row that is open, or null where what is open is not queued. */
export function queuedLater(ctx) {
  const node = el('div', { class: 'qp-room' })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const again = button('Try again', { does: () => void load() })
  again.hidden = true
  node.append(said, again)
  let part = null
  let reading = false
  let failed = false
  let last = [null, 0]

  async function load() {
    if (reading) return
    reading = true
    failed = false
    again.hidden = true
    textIn(said, 'Opening…')
    try {
      const [made] = await Promise.all([
        import('./queued-page.js'),
        import('./plan-picture.js'),
        import('../plan-layout.js'),
        import('./clash.js'),
        sheetRead('settings-sheet', 'settings.css'),
        sheetRead('queued-sheet', 'queued-page.css'),
        sheetRead('plan-sheet', 'plan.css'),
      ])
      part = made.queuedPart(ctx)
      node.replaceChildren(part.node)
      part.update(...last)
    } catch (err) {
      failed = true
      again.hidden = false
      textIn(said, `The page of this task could not open (${err?.message ?? err}).`)
    } finally {
      reading = false
    }
  }

  return {
    node,
    update(row, now) {
      last = [row, now]
      node.hidden = row === null
      if (part !== null) part.update(row, now)
      else if (row !== null && !failed) void load()
    },
  }
}
