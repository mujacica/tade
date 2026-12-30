// A screen whose files are read when it is first opened, so a phone that never
// opens it never pays for them. Its name and its way back are there at once. One
// that could not be read says so, and is read again on a press or the next time
// it is opened: never by itself, as a machine that is away would be asked at
// every paint.

import { classOn, el, into, textIn } from '../dom.js'
import { button } from './make.js'

/** Find's module fetched once the page is idle; a failure is said and reset so a press asks again. */
export function findAhead(read, announce, reset, ms = 3_000) {
  setTimeout(() => {
    read().catch((err) => {
      reset()
      const why = err instanceof Error ? err.message : String(err)
      announce(`Find could not be fetched ahead (${why}); it is fetched again when opened.`)
    })
  }, ms)
}

/** `read` answers what makes the screen; `named` is its name while it is read. */
export function laterScreen(ctx, shell, read, named) {
  let screen = null
  let reading = false
  let tried = false
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const again = button('Try again', { does: () => void load() })
  const foot = into(el('div', { class: 'piece-foot' }), said, again)
  into(shell.col, foot)

  async function load() {
    if (reading) return
    reading = true
    tried = true
    again.hidden = true
    // Tade's mark while it is read (`desk.css`'s `.ld`), words alone once it failed.
    classOn(said, 'ld', true)
    textIn(said, 'Opening…')
    try {
      const make = await read()
      foot.remove()
      screen = make(ctx, shell)
      ctx.paint()
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      if (foot.parentNode === null) into(shell.col, foot)
      classOn(said, 'ld', false)
      textIn(said, 'This screen did not load. The machine may not be answering.')
      said.title = why
      again.hidden = false
    }
    reading = false
  }

  return {
    node: shell.node,
    title: shell.title,
    update(view) {
      if (screen !== null) screen.update(view)
      else {
        textIn(shell.title, named(view.place) ?? '')
        if (!tried) void load()
      }
    },
    type: () => screen?.type?.(),
    press: () => screen?.press?.(),
    fold: () => screen?.fold?.(),
    /** Whether its head is the page's heading: false where the screen names itself lower down (Threads' two columns). */
    titled: () => screen?.titled?.(),
    close() {
      if (screen === null) tried = reading
      else screen.close?.()
    },
  }
}
