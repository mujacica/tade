// What was said before, back in a box you type in on the Desk: ↑ and ↓ walk it, oldest to
// newest, and ctrl+r searches back through it — the window's keys on its lines, and its rule
// (`said-history.js`, generated from `@tade/core`'s `said-history.ts`). Used by both boxes: what
// you say to Tade (`composer.js`) and what you say to an agent (`pane.js`), each with its own
// history, so one agent's box never offers what another was sent.
//
// ↑ goes back where it would leave the box's first line — on an empty box, on the box's first
// line with the caret at its start, or while already walking — so moving the caret up a message
// of several lines is still the arrow's. ↓ comes forward only while walking, and past the newest
// puts back what was being typed. Typing anything leaves the walk where it is.

import { el, textIn } from '../dom.js'
import { NOT_WALKING, remembered, searchStep, startSearch, walkStep } from '../said-history.js'
import { button } from './make.js'

/** What a search says under the box, as the window's line says it. */
export function searchSaid(search) {
  if (search === null) return ''
  const found = search.missing ? 'nothing said like that · ' : ''
  return `search: ${search.query}▏ · ${found}ctrl+r older · enter sends · → keeps · esc`
}

/** A key as the window names it (`ctrl+r`, `enter`, `left`…), or undefined. */
export function keyName(event) {
  if (event.ctrlKey && !event.metaKey && !event.altKey) {
    const letter = String(event.key ?? '').toLowerCase()
    return letter.length === 1 ? `ctrl+${letter}` : undefined
  }
  return {
    Enter: 'enter',
    Escape: 'escape',
    Backspace: 'backspace',
    Tab: 'tab',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
  }[event.key]
}

/** An agent's box's keys, in words: on its send press, where a pointer rests (`pane.js`). */
export const DOCK_KEYS =
  'Send (Enter) · read it now, stopping its turn (Ctrl+Enter or Ctrl+S) · new line (Shift+Enter)'

/**
 * What Send now does, on its press: Send waits for the agent's next step, and a tool call still
 * running — a test suite, a build — is no step until it ends.
 */
export const SEND_NOW =
  'Send now (Ctrl+Enter): stop what it is doing, a running command too, and have it read this at once. Send waits until its current step ends.'

/**
 * Send now, beside an agent's Send: hidden until its box shows it (`pane.js`), only while the agent
 * works and something is typed — idle, Send is read at once already.
 */
export function sendNowOf(does) {
  const press = button('', { kind: 'send-now', icon: 'forward', label: 'Send now', does })
  press.setAttribute('title', SEND_NOW)
  press.hidden = true
  return press
}

/**
 * An agent's box's send press, the form's own, with the box's keys said where somebody asks — a
 * pointer resting on the press, and a screen reader on the box — and nowhere drawn: nothing else
 * on the page would tell of ctrl+enter.
 */
export function dockSendOn(input, send) {
  send.setAttribute('type', 'submit')
  input.setAttribute('aria-keyshortcuts', 'Enter Control+Enter Control+S')
  send.setAttribute('title', DOCK_KEYS)
}

/** Whether a key sends the box to be read now: ctrl+enter, or ctrl+s, as in an agent's lane in the window. */
export function sendsNow(event) {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false
  return event.key === 'Enter' || String(event.key ?? '').toLowerCase() === 's'
}

/** Lines said, oldest first, as one history: never the same line twice in a row, nothing empty. */
export function historyOf(lines) {
  let out = []
  for (const line of lines) {
    const said = String(line ?? '').trim()
    if (said !== '') out = remembered(out, said)
  }
  return out
}

/**
 * The keys on `input`, a textarea. `on.history()` is what was said, oldest first, read when a key
 * needs it; `on.put(words)` puts words in the box as the box does; `on.send()` sends what is in it.
 * `key(event)` is called first by the box's own keydown, and answers whether it took the key.
 */
export function saidKeysOf(input, on) {
  const node = el('p', { class: 'said-search', attrs: { role: 'status' } })
  node.hidden = true
  let walk = NOT_WALKING
  /** The history as it was when a walk or a search began: the box changes nothing in it. */
  let held = []
  let search = null

  const shown = () => {
    node.hidden = search === null
    textIn(node, searchSaid(search))
  }
  const caret = (at) => {
    if (typeof input.setSelectionRange === 'function') input.setSelectionRange(at, at)
  }
  const firstLine = () => {
    return (
      input.value === '' || ((input.selectionStart ?? 0) === 0 && (input.selectionEnd ?? 0) === 0)
    )
  }
  const lastLine = () => !input.value.slice(input.selectionEnd ?? input.value.length).includes('\n')

  function step(way) {
    if (walk.at === -1) held = on.history()
    const next = walkStep(held, walk, way, input.value)
    if (next === null) return false
    walk = next.walk
    on.put(next.line)
    caret(way === -1 ? 0 : input.value.length)
    return true
  }

  function key(event) {
    if (event.isComposing) return false
    const name = keyName(event)
    if (search !== null) {
      const text = String(event.key ?? '').length === 1 && !event.ctrlKey ? event.key : ''
      if (name === undefined && text === '') return false
      const next = searchStep(search, held, input.value, name, text)
      search = next.search
      on.put(next.line)
      shown()
      event.preventDefault()
      if (next.send) on.send()
      return true
    }
    if (name === 'ctrl+r') {
      held = on.history()
      walk = NOT_WALKING
      const started = startSearch(held, input.value)
      search = started.search
      on.put(started.line)
      shown()
      event.preventDefault()
      return true
    }
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false
    if (name === 'up' && (walk.at !== -1 || firstLine()) && step(-1)) {
      event.preventDefault()
      return true
    }
    if (name === 'down' && walk.at !== -1 && lastLine() && step(1)) {
      event.preventDefault()
      return true
    }
    return false
  }

  return {
    node,
    key,
    /** Something was typed: the box is its own again, wherever a walk had got to. */
    typed() {
      walk = NOT_WALKING
    },
    /** A search under way, or null. */
    searching: () => search,
  }
}
