// The Desk's keys: ⌘K and / for Find, ⌘1…⌘9 or g then 1…9 for a tile on the
// rail, g then a letter for a screen, j and k to move, and an agent's or a
// screen's own — none of them while something is typed or a dialog is open.
// With the Inbox's card in front its keys are the window's card's (`INBOX_KEYS`):
// 1…9 an answer, y Tade's recommendation, j/k the next or the one before, l
// Later, t hand to Tade, o open, r an answer in your own words.

import { filtered, onPlain, onShells, onTimeline, onTree } from './place.js'
import { nthPlace } from './rail.js'

/**
 * The keys typed while something is on its way (Find, read on its first open): kept for it, and
 * never a key of the page under it. `stop()` lets go and hands back what was typed and whether
 * Enter was pressed. `on` is where keys are heard: the window in a page.
 */
export function heldKeys(on = globalThis) {
  let typed = ''
  let enter = false
  const early = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Enter') enter = true
    else if (event.key === 'Backspace') typed = typed.slice(0, -1)
    else if (event.key.length === 1) typed += event.key
    else return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  on.addEventListener('keydown', early, true)
  return {
    stop() {
      on.removeEventListener('keydown', early, true)
      return { typed, enter }
    },
  }
}

/** What moves and what types, as `boot.js` holds them: read at each key, never kept. */
export function wireKeys(ctx, { moving, pane, docs, screens, talk, card, onTalk, onScreen }) {
  let g = 0
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      ctx.find()
      return
    }
    // ⌘J folds the orchestrator to a bar and back; ⌘. a screen's own sidebar (Threads').
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
    if (mod && (event.key === 'j' || event.key === '.')) {
      event.preventDefault()
      if (event.key === 'j') ctx.foldTade()
      else screens.fold()
      return
    }
    // ⌘1…⌘9 choose a tile on the rail, where the browser hands them to the page.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const id = nthPlace(ctx.store().places, Number(event.key))
      if (id !== null && document.querySelector('dialog[open]') === null) {
        event.preventDefault()
        ctx.choose(id)
        return
      }
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (document.querySelector('dialog[open]') !== null) return
    const field = event.target.closest?.('input, textarea, select, [contenteditable]')
    if (field !== null && field !== undefined) {
      if (event.key === 'Escape') field.blur()
      return
    }
    const key = event.key.toLowerCase()
    const after = performance.now() - g < 1_000
    g = 0
    // `g` then 1…9: a tile on the rail, in a browser tab that keeps ⌘1…⌘9 for itself.
    const nth = after ? nthPlace(ctx.store().places, Number(key)) : null
    if (nth !== null) ctx.choose(nth)
    // The card in front: its own keys, as the window's card takes them.
    else if (!after && !card.node.hidden && cardKey(card, key, event)) return
    else if (after && key === 'h') ctx.screen('you')
    else if (after && key === 'p') ctx.screen('projects')
    else if (after && key === 't') ctx.toTalk()
    else if (after && key === 'd') ctx.screen('docs')
    else if (key === 'g') g = performance.now()
    else if (key === '/') ctx.find()
    else if (key === 'f' && event.shiftKey) ctx.filter({ projects: [] })
    else if (key === 'f') ctx.openFilter()
    else if (key === 'p') ctx.byProject()
    else if (key === 'j' || event.key === 'ArrowDown') moving().move(1)
    else if (key === 'k' || event.key === 'ArrowUp') moving().move(-1)
    // Only with the command in front of you: a screen has the pane's place otherwise.
    else if ((key === 'y' || key === 'n') && !pane.node.hidden) {
      if (key === 'y') pane.allow()
      else pane.deny()
    } else if (key === 'r') {
      if (onTalk()) talk.type()
      else if (onScreen()) screens.type()
      else if (!card.node.hidden) card.type()
      else if (!docs.node.hidden) docs.type()
      else pane.type()
    } else if (key === 's' && !pane.node.hidden) pane.search()
    else if (key === 'm' && !pane.node.hidden) pane.menu()
    else if (key === 'm' && onScreen()) screens.press()
    else if (event.key === 'Escape') {
      if (!card.node.hidden && card.away()) return
      const place = ctx.place()
      const out =
        place.view === 'project' ||
        place.view === 'plan' ||
        place.view === 'machine' ||
        onTimeline(place) ||
        onTree(place) ||
        onShells(place) ||
        onPlain(place)
      if (place.task !== null || out) ctx.back()
      else if (filtered(place)) ctx.filter({ projects: [] })
      return
    } else return
    event.preventDefault()
  })
}

/** A key at the Inbox's card in front: true where it was the card's, and so taken. */
function cardKey(card, key, event) {
  // `Y` (shift) takes the thread's recommendations; `y` the one in front's.
  if (event.key === 'Y') {
    card.takeAll()
    event.preventDefault()
    return true
  }
  const does = {
    y: () => card.recommended(),
    j: () => card.step(1),
    arrowdown: () => card.step(1),
    k: () => card.step(-1),
    arrowup: () => card.step(-1),
    l: () => card.later(),
    m: () => card.more(),
    t: () => card.hand(),
    o: () => card.open(),
    u: () => card.undo(),
  }[key]
  if (/^[1-9]$/.test(key)) card.pick(Number(key) - 1)
  else if (does !== undefined) does()
  else return false
  event.preventDefault()
  return true
}
