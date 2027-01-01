// A project's plan, `<project> › plan`, in the Agents page's own room (`screens.js`), opened by
// `plan` on SMART QUEUE or another press of the chosen project's tab. All of it is the picture
// (`plan-picture.js`): why something waits is said where it is pressed.

import { classOn, el, into, textIn } from '../dom.js'
import { button } from './make.js'
import { countsOf, pictureOf, planIn } from './plan-picture.js'

export function planScreen(ctx, shell) {
  into(
    shell.acts,
    button('', { kind: 'bare', icon: 'close', label: 'Close the plan', does: () => ctx.back() }),
  )
  const none = el('p', { class: 'quiet' })
  const picture = pictureOf(ctx)
  into(shell.col, none, picture.node)
  let project = null
  /** Where it was left, put back when what was opened from it is closed. */
  let left = 0
  let away = true
  shell.scroll.addEventListener(
    'scroll',
    () => {
      if (!away) left = shell.scroll.scrollTop
    },
    { passive: true },
  )

  return {
    node: shell.node,
    title: shell.title,
    update({ rows, place, now, store }) {
      if (project !== place.project) {
        project = place.project
        left = 0
        away = true
        picture.reset()
      }
      const plan = planIn(rows, project, now)
      textIn(shell.title, `${project} › plan`)
      textIn(shell.sub, countsOf(plan))
      const empty = plan.boxes.length === 0
      none.hidden = !empty
      classOn(none, 'ld', !store.had)
      textIn(none, store.had ? 'Nothing here waits on anything.' : 'Asking the machine…')
      picture.node.hidden = empty
      if (empty) return
      picture.update(plan)
      if (away) {
        shell.scroll.scrollTop = left
        away = false
      }
    },
    close() {
      away = true
    },
  }
}
