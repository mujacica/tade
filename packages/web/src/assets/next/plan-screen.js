// A project's plan, `<project> › plan`, in the Agents page's own room (`screens.js`): the TUI's
// `renderPlan`, opened by `plan` on SMART QUEUE or another press of the chosen project's tab. The
// picture is `plan-picture.js`'s; under it, every wait's reason, in the order the work runs.

import { classOn, el, into, textIn } from '../dom.js'
import { planCounts, reasonsOf } from '../plan-layout.js'
import { button } from './make.js'
import { pathOf, planPlace } from './place.js'
import { pictureOf, planIn } from './plan-picture.js'

export function planScreen(ctx, shell) {
  into(
    shell.acts,
    button('', { kind: 'bare', icon: 'close', label: 'Close the plan', does: () => ctx.back() }),
  )
  const none = el('p', { class: 'quiet' })
  const picture = pictureOf(ctx)
  const head = el('h3', { class: 'pl-h', text: 'Why this order' })
  const why = el('div', { class: 'pl-why' })
  into(shell.col, none, picture.node, into(el('section'), head, why))
  let project = null
  let said = ''
  let started = false
  /** Where it was left, put back when what was opened from it is closed. */
  let left = { x: 0, y: 0 }
  let away = false
  const keep = () => {
    if (!away) left = { x: picture.node.scrollLeft, y: shell.scroll.scrollTop }
  }
  shell.scroll.addEventListener('scroll', keep, { passive: true })
  picture.node.addEventListener('scroll', keep, { passive: true })
  const scrollTo = (x, y) => {
    picture.node.scrollLeft = x
    shell.scroll.scrollTop = y
  }

  function whyIn(plan) {
    const reasons = reasonsOf(
      plan.boxes.map((box) => box.id),
      plan.waits,
    )
    const names = new Map(plan.boxes.map((box) => [box.id, box.name]))
    const is = JSON.stringify([reasons, [...names]])
    if (is === said) return
    said = is
    const lists = new Map()
    const listOf = (at) => {
      if (!lists.has(at)) lists.set(at, el('ul'))
      return lists.get(at)
    }
    why.replaceChildren(listOf(-1))
    reasons.forEach((one, at) => {
      const item = el('li')
      const link = el('a', {
        text: names.get(one.task),
        attrs: { href: pathOf({ ...planPlace(project), view: 'agents', task: one.task }) },
      })
      into(item, link)
      for (const [i, wait] of [one.wait, ...one.also].entries()) {
        if (wait === null) continue
        const after = `${i === 0 ? 'after' : 'also after'} ${names.get(wait.from)}`
        into(
          item,
          el('span', { class: 'pl-after', text: after }),
          el('p', { text: wait.why.trim() || '—' }),
        )
      }
      const under = listOf(one.parent)
      if (one.parent >= 0 && under.parentNode === null) items[one.parent].append(under)
      under.append(item)
      items[at] = item
    })
    items.length = 0
  }
  const items = []

  return {
    node: shell.node,
    title: shell.title,
    update({ rows, place, now, store }) {
      if (project !== place.project) {
        project = place.project
        started = false
        left = { x: 0, y: 0 }
        picture.reset()
      }
      const plan = planIn(rows, project, now)
      const mine = plan.boxes.filter((box) => box.other === '')
      textIn(shell.title, `${project} › plan`)
      textIn(
        shell.sub,
        planCounts(
          mine.length,
          mine.filter((box) => box.work).length,
          mine.filter((box) => box.queued).length,
        ),
      )
      const empty = plan.boxes.length === 0
      none.hidden = !empty
      classOn(none, 'ld', !store.had)
      textIn(none, store.had ? 'Nothing here waits on anything.' : 'Asking the machine…')
      picture.node.hidden = empty
      picture.node.setAttribute('aria-label', `The plan of ${project}`)
      head.hidden = plan.waits.length === 0
      why.hidden = head.hidden
      if (empty) return
      picture.update(plan, (step) => (step === 0 ? 'First' : 'Then'))
      whyIn(plan)
      if (!started) {
        started = true
        const box = picture.working()
        // Starts at what is working: its box whole, a little of what is before it in view.
        if (box !== null) {
          const room = picture.node
          const past = box.offsetLeft + box.offsetWidth - room.clientWidth
          const below = box.offsetTop + box.offsetHeight - shell.scroll.clientHeight / 2
          left = { x: past > 0 ? past + 24 : 0, y: Math.max(0, below) }
        }
        away = true
      }
      if (away) {
        scrollTo(left.x, left.y)
        away = false
      }
    },
    close() {
      away = true
    },
  }
}
