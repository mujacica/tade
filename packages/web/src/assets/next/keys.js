// The Desk's keys: ⌘K and / for Find, ⌘1…⌘9 or g then 1…9 for a tile on the
// rail, g then a letter for a screen, j and k to move, 1…9 the answers on the
// Inbox's card, and an agent's or a screen's own — none of them while something
// is typed or a dialog is open.

import { filtered, onPlain, onShells, onTimeline, onTree } from './place.js'
import { nthPlace } from './rail.js'

/** What moves and what types, as `boot.js` holds them: read at each key, never kept. */
export function wireKeys(ctx, { moving, pane, docs, screens, talk, card, onTalk, onScreen }) {
  let g = 0
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      ctx.find()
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
    // The card in front: its answers by their numbers, as the window's card takes them.
    else if (!after && /^[1-9]$/.test(key) && !card.node.hidden) card.pick(Number(key) - 1)
    else if (after && key === 'h') ctx.screen('you')
    else if (after && key === 'p') ctx.screen('projects')
    else if (after && key === 't') ctx.screen('tade')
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
      const place = ctx.place()
      const out =
        place.view === 'project' ||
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
