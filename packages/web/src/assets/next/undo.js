// A press the window makes in one keypress, made here in one press too, with a
// moment to take it back: nothing is sent until `UNDO_MS` is over, so Undo is
// simply never sending — the Inbox card's rule (`inbox-card.js`). Read with
// the agent menu and the queue, never on the first visit.

import { el, into, textIn } from '../dom.js'
import { reconcileRemovals, removalSettled } from './acts.js'
import { leaving } from './agent-lifecycle.js'
import { UNDO_MS } from './inbox-card.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'

/** The one held press, and the toast that says it: made the first time it is needed. */
let held = null
let toast = null

function say(said, can) {
  if (toast === null) {
    void sheetRead('agent-pane-sheet', 'agent.css')
    toast = el('div', { class: 'toast', attrs: { role: 'status' } })
    into(toast, el('span'), button('Undo', { kind: 'bare toast-undo', does: () => back() }))
  }
  const [words, undo] = toast.children
  textIn(words, said)
  undo.hidden = !can
  if (!toast.isConnected) document.body.append(toast)
  toast.hidden = said === ''
}

function back() {
  const one = held
  if (one === null) return
  held = null
  clearTimeout(one.timer)
  removalSettled(one.key, false)
  say('', false)
  one.ctx.paint?.()
}

/** Send what is held now, and say what the machine did with it where it was refused. */
async function send() {
  const one = held
  if (one === null) return
  held = null
  clearTimeout(one.timer)
  say('', false)
  const got = await one.go().catch((err) => ({
    ok: false,
    said: err instanceof Error ? err.message : String(err),
  }))
  removalSettled(one.key, got.ok)
  if (!got.ok) say(got.said, false)
  reconcileRemovals(one.ctx.rows?.() ?? [])
  one.ctx.paint?.()
}

// A page put away sends what it held, rather than leaving it neither done nor said.
globalThis.addEventListener?.('pagehide', () => void send())

/**
 * Do `go` in `UNDO_MS`, saying `said` with Undo until then; `key` is the row
 * it is about, off the list meanwhile. A second press sends the first: two are
 * never held at once.
 */
export async function undoable(ctx, key, said, go) {
  await send()
  reconcileRemovals(ctx.rows?.() ?? [])
  leaving.add(key)
  held = { ctx, key, go, timer: setTimeout(() => void send(), UNDO_MS) }
  say(said, true)
  ctx.paint?.()
}
