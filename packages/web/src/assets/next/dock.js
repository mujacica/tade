// Where the orchestrator's panel stands: along the bottom, where it starts, or
// docked at the right or the left. What was chosen is kept with the sizes
// (`sizes.js`); where it stands is that wherever the window has room for a side
// panel, and along the bottom everywhere else, so it returns with the room.
//
// It is two classes on `<body>` and a stylesheet does the rest (`dock.css`):
// the panel is the same node wherever it is, so what is typed in it stays.
// That sheet, dragging it and its menu are read after the first visit
// (`dock-move.js`), or as the page opens where it was left at a side: until
// they are here it stands along the bottom.

import { classOn } from '../dom.js'
import { sheetRead } from './pane-later.js'
import { COMPACT } from './talk.js'

/** Room for a panel at a side: a desk, as `side.css` has it, tall enough for the strip's own words (`talk.css`). */
export const SIDE_FITS = '(min-width: 1101px) and (min-height: 521px) and (pointer: fine)'

/** How long after it could not be read the moving is asked for again. */
const AGAIN_MS = 30_000

/** Where it stands, of where it was put. */
export const standsAt = (chosen, fits) => (fits ? chosen : 'bottom')

export function dockOf(ctx, sizes, talk) {
  let at = 'bottom'
  let mover = null
  let due = 0

  function stand(next) {
    if (next === at) return
    at = next
    talk.through(() => {
      classOn(document.body, 'tade-side', at !== 'bottom')
      classOn(document.body, 'tade-left', at === 'left')
    })
  }

  function read() {
    due = Number.POSITIVE_INFINITY
    Promise.all([import('./dock-move.js'), sheetRead('dock-sheet', 'dock.css')]).then(
      ([{ moverOf }]) => {
        mover = moverOf(ctx, { head: () => talk.head, sizes, at: () => at })
        ctx.paint()
      },
      (err) => {
        due = Date.now() + AGAIN_MS
        ctx.announce(`Moving the orchestrator could not be read (${err?.message ?? err}).`)
      },
    )
  }

  /** ⌘J, ▾, or its line pressed: folded to one line along the bottom, or back where and as big as it was.
   * `types`: whether coming back puts the cursor in its box. */
  function fold(on = !sizes.folded(), types = true) {
    sizes.fold(on)
    talk.through(() => classOn(document.body, 'tade-folded', on))
    ctx.announce(on ? 'Tade is folded: ⌘J brings it back.' : '')
    // Back from its line: at the newest of what was said, as any other way of opening it.
    if (!on) {
      talk.toFoot()
      if (types) talk.type()
    }
    ctx.paint()
  }
  classOn(document.body, 'tade-folded', sizes.folded())
  // The bar it folds to is its head: pressed, it comes back.
  document.addEventListener('click', (event) => {
    if (!sizes.folded() || event.target.closest?.('.tade > .mh') == null) return
    // Where it is always a line, the line opens its page (`talk.js`), and folding is a desk's.
    if (globalThis.matchMedia?.(COMPACT).matches === true) return
    if (event.target.closest('button, a') === null) fold(false)
  })

  return {
    fold,
    /** `onTalk`: the conversation has the whole page, and no side. `had`: the first visit is drawn. */
    update(onTalk, had) {
      const fits = !onTalk && globalThis.matchMedia?.(SIDE_FITS).matches === true
      // Folded it is one line along the bottom wherever it was docked, and comes back there.
      const to = sizes.folded() ? 'bottom' : standsAt(sizes.dock(), fits)
      if (fits && (had || to !== 'bottom') && mover === null && Date.now() >= due) read()
      stand(mover === null ? 'bottom' : to)
      mover?.update(fits)
    },
  }
}
