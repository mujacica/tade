// Where the orchestrator's panel stands: along the bottom, where it starts, or
// docked at the right or the left. What was chosen is kept with the sizes
// (`sizes.js`); where it stands is that wherever the window has room for a side
// panel, and along the bottom everywhere else, so it returns with the room.
//
// It is two classes on `<body>` and the stylesheets do the rest (`frame.css`):
// the panel is the same node wherever it is, so what is typed in it stays.
// Dragging it and its menu are read after the first visit (`dock-move.js`).

import { classOn } from '../dom.js'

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
    import('./dock-move.js').then(
      ({ moverOf }) => {
        mover = moverOf(ctx, { head: talk.head, sizes, at: () => at })
        ctx.paint()
      },
      (err) => {
        due = Date.now() + AGAIN_MS
        ctx.announce(`Moving the orchestrator could not be read (${err?.message ?? err}).`)
      },
    )
  }

  return {
    /** `onTalk`: the conversation has the whole page, and no side. `had`: the first visit is drawn. */
    update(onTalk, had) {
      const fits = !onTalk && globalThis.matchMedia?.(SIDE_FITS).matches === true
      stand(standsAt(sizes.dock(), fits))
      if (fits && had && mover === null && Date.now() >= due) read()
      mover?.update(fits)
    },
  }
}
