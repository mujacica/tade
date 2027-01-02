// A project's own ⋯, at the end of its Agents: everything that makes something in it, and what is
// done to the whole of it. Read on its first press (`agents.js`).

import { actsOf } from '../acts.js'
import { el, into } from '../dom.js'
import { actionList } from './agent-action-list.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { sheetRead } from './pane-later.js'
import { newClock, newNote } from './side-sections.js'
import { todoForm } from './todo-form.js'
import { hereNow } from './todo-read.js'
import { pressTodo } from './todos.js'
import { pressOn, standingOn } from './work-acts.js'

/** Made at its first press, never as this is read. */
let menu = null
const NOT_HERE = 'not from this device'

/** What the menu offers for one project: pure but for its presses. `hide` turns the finished filter. */
export function projectActs(ctx, view, hide) {
  const session = ctx.session()
  const steer = actsOf(session).steer === true
  const queue = view.host === null ? null : standingOn(view.host, 'queues', session)
  const change = view.paused ? 'resume' : 'pause'
  const turned = async () => {
    const came = await pressOn(ctx, view.host, 'queues', { change })
    if (came.said) ctx.announce(came.said)
    ctx.paint()
  }
  return [
    [
      { label: 'New agent', glyph: 'plus', href: view.started },
      {
        label: 'New to-do',
        glyph: 'todo',
        off: !steer ? NOT_HERE : hereNow(ctx) ? '' : 'only on this machine',
        pick: () => newTodo(ctx, view.project),
      },
      {
        label: 'New automation',
        glyph: 'clock',
        off: steer ? '' : NOT_HERE,
        pick: () => void newClock(ctx, view.project, 'agent'),
      },
      {
        label: 'New note',
        glyph: 'edit',
        off: steer ? '' : NOT_HERE,
        pick: () => void newNote(ctx, view.project),
      },
    ],
    [
      ...(view.plan === ''
        ? []
        : [
            {
              label: view.planned ? 'Close the plan' : 'Open the plan',
              glyph: 'queue',
              href: view.plan,
            },
          ]),
      {
        label: view.paused ? 'Resume the queue' : 'Pause the queue',
        glyph: view.paused ? 'play' : 'pause',
        off: queue?.kind === 'yes' ? '' : queue?.why || NOT_HERE,
        pick: () => void turned(),
      },
      ...(view.done.length === 0 && !view.hideFinished
        ? []
        : [
            {
              label: view.hideFinished ? 'Show finished agents' : 'Hide finished agents',
              glyph: view.hideFinished ? 'eye' : 'filter',
              pick: hide,
            },
          ]),
    ],
  ]
}

export function projectMenu(ctx, view, hide, from, edge) {
  void sheetRead('agent-pane-sheet', 'agent.css')
  menu ??= actionList('Project actions')
  if (menu.open(from, view.project, edge)) menu.draw(projectActs(ctx, view, hide))
}

/** A to-do of this project, in the form the To-do page has. */
function newTodo(ctx, project) {
  void sheetRead('todos-sheet', 'todos.css')
  const sheet = dialogOf('wmenu', 'New to-do')
  const form = todoForm(ctx, {
    done: () => sheet.close(),
    save: (typed) => pressTodo(ctx, 'todoadd', { ...typed, was: 'new' }),
  })
  form.update({ whose: null, projects: [project] }, [project])
  const head = into(
    el('div', { class: 'over-head' }),
    el('h2', { text: `New to-do in ${project}` }),
    button('Close', { does: () => sheet.close() }),
  )
  into(sheet, head, form.node)
  sheet.addEventListener('close', () => sheet.remove())
  document.body.append(sheet)
  sheet.showModal()
  form.show(true)
}
