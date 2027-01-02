import { el, into, keyed } from '../dom.js'
import { standing } from './acts.js'
import { button } from './make.js'

const QUICK = {
  stop: ['Stop agent', 'stop'],
  start: ['Start agent', 'play'],
  remove: ['Close agent', 'close'],
}

/**
 * Stop, Start or Close by what it is doing, the rest under its ⋯ (Amir, 2 Jan): only where the
 * row and the session offer it.
 */
export function quickAction(row, session) {
  if (row.kind !== 'task' || row.queued || !row.task) return null
  const { task } = row
  const verb = {
    done: 'remove',
    'needs-you': 'stop',
    working: 'stop',
    idle: 'stop',
    stopped: 'start',
    failed: 'start',
    parked: 'start',
  }[task.mark]
  if (!verb || standing(row, verb, session).kind !== 'yes') return null
  const [word, icon] = QUICK[verb]
  return { verb, word: verb === 'start' && task.lane === 'stopped' ? 'Resume agent' : word, icon }
}

/** Enter and Space use the button's own click; the arrows open onto either end. */
export function menuTrigger(trigger, open) {
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.addEventListener('click', () => open(trigger))
  trigger.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    event.stopPropagation()
    open(trigger, event.key === 'ArrowUp' ? 'last' : 'first')
  })
  return trigger
}

export function rowActions(item, ctx, pane, quick) {
  const shortcuts = el('div', { class: 'side-quick' })
  const more = menuTrigger(button('', { kind: 'bare side-row-more', icon: 'more' }), (from, edge) =>
    pane?.rowMenu(item.tadeRow.row, item.tadeRow.href, from, edge),
  )
  const node = into(el('div', { class: 'side-row-acts' }), shortcuts, more)
  return {
    node,
    update(one) {
      node.hidden = one.row.task === null
      more.setAttribute('aria-label', `More about ${one.name}`)
      const act = quick && ctx && pane ? quickAction(one.row, ctx.session()) : null
      keyed(
        shortcuts,
        act ? [act] : [],
        (action) => action.verb,
        (action) => {
          const from = button('', {
            icon: action.icon,
            kind: 'bare side-row-quick',
            does: () => pane.rowQuick(item.tadeRow.row, from.tadeAction, from),
          })
          return from
        },
        (from, action) => {
          from.tadeAction = action
          from.setAttribute('aria-label', `${action.word}: ${one.name}`)
          from.title = action.word
        },
      )
    },
  }
}
