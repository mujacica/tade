// One project's page: its plan, which is its queue and who works (`queue-part.js`), what else waits
// for somebody, then a line each for its checks, what is over, its automations and the facts about
// it, opened by a press. Every fact is on it once, and what there is none of is not on it. Built once
// and patched from one view (`work.js`), and read once somebody opens a project (`screens.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { listOf } from './list.js'
import { button, markIn, markOf } from './make.js'
import { dialogOf } from './over.js'
import { HOME, pathOf, shellPlace } from './place.js'
import { countsOf } from './plan-picture.js'
import { addPart, queuePart } from './queue-part.js'
import { projectChecks, treeLinks } from './tree-screen.js'
import { projectView } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

export function projectScreen(ctx, shell) {
  const start = el('a', { class: 'btn', text: 'New agent' })
  const queue = queuePart(ctx)
  const menu = projectMenuOf({
    add: () => adding(),
    pause: () => queue.turn('pause'),
    only: () => onlyThis(),
  })
  const more = button('', {
    kind: 'bare',
    icon: 'more',
    label: 'More about this project',
    does: () => menu.open(),
  })
  into(shell.acts, start, more)
  const none = el('p', { class: 'quiet' })
  const work = listOf(ctx)
  work.node.classList.add('in-work')
  const folds = foldsOf(ctx)
  into(shell.col, none, queue.node, work.node, folds.node)
  const add = addPart(ctx, () => addable(), false)
  /** Work is put in the queue from the ⋯, and its box is on the page only from then until it is left. */
  let adds = false
  into(shell.node, menu.node)
  let name = null
  let view = null

  function adding() {
    if (addable().length === 0) return
    adds = true
    add.update()
    boxed()
    add.type()
  }
  const boxed = () => {
    if (!adds) add.node.remove()
    else if (add.node.parentNode !== shell.node) into(shell.node, add.node)
  }
  function onlyThis() {
    const on = ctx.place().projects
    ctx.filter({ projects: on.length === 1 && on[0] === name ? [] : [name] })
  }
  const addable = () => (view?.host ? [view.host] : [])

  return {
    node: shell.node,
    title: shell.title,
    type: () => adding(),
    update({ store, rows, place, now }) {
      view = projectView(store, rows, place.project, place, now)
      if (name !== place.project) {
        name = place.project
        shell.scroll.scrollTop = 0
        adds = false
        add.reset()
        queue.reset()
        folds.reset()
      }
      textIn(shell.title, name)
      start.setAttribute('href', pathOf({ ...HOME, view: 'start', at: name ?? '' }))

      queue.node.hidden = !view.here
      const plan = view.here ? queue.update(view.queue, rows) : { boxes: [] }
      textIn(
        shell.sub,
        !store.had
          ? 'Asking the machine…'
          : view.here
            ? countsOf(plan)
            : 'It is not open here now.',
      )
      none.hidden = !view.here || plan.boxes.length > 0
      textIn(none, 'Nobody works here and nothing is queued.')
      work.node.hidden = view.sections.length === 0
      work.update({ sections: view.sections, place, open: null, now, none: '' })
      folds.node.hidden = !view.here
      if (view.here) folds.update(view, now)
      const filteredTo = place.projects.length === 1 && place.projects[0] === name
      menu.update(name, {
        filteredTo,
        pauses: queue.pauses(),
        adds: view.here && standingOn(view.host, 'add', ctx.session()).kind === 'yes',
      })
      add.update()
      boxed()
    },
  }
}

/** The ⋯: what is done with a project now and then, so its head stays one line at every size. */
function projectMenuOf(does) {
  const node = dialogOf('wmenu', 'More about this project')
  const title = el('h2')
  const close = button('Close', { kind: 'sheet-close', does: () => node.close() })
  const press = (words, act) =>
    button(words, {
      kind: 'wide',
      does() {
        node.close()
        act()
      },
    })
  const add = press('Add to queue', does.add)
  const pause = press('Pause queue', does.pause)
  const only = press('Only this project', does.only)
  const talk = el('a', {
    class: 'btn wide',
    text: 'Talk about it',
    attrs: { href: pathOf({ ...HOME, view: 'tade' }) },
  })
  talk.addEventListener('click', () => node.close())
  const body = el('div', { class: 'over-body' })
  for (const one of [add, pause, only, talk])
    into(body, into(el('div', { class: 'wmenu-item' }), one))
  into(node, into(el('div', { class: 'over-head' }), title, close), body)
  return {
    node,
    open() {
      if (!node.open) node.showModal()
    },
    update(name, { filteredTo, pauses, adds }) {
      textIn(title, name ?? '')
      add.parentNode.hidden = !adds
      pause.parentNode.hidden = !pauses
      textIn(
        only.querySelector('.btn-words'),
        filteredTo ? 'Show every project' : 'Only this project',
      )
      only.setAttribute('aria-pressed', filteredTo ? 'true' : 'false')
    },
  }
}

/** One line that opens: what it is, how it stands, and the rest under it once it is pressed. */
function foldOf(word, opened) {
  const node = el('details', { class: 'pf' })
  const mark = markOf('idle')
  const said = el('span', { class: 'pf-s' })
  const body = el('div', { class: 'pf-b' })
  into(node, into(el('summary'), el('b', { text: word }), mark, said), body)
  node.addEventListener('toggle', () => node.open && opened())
  mark.hidden = true
  return {
    node,
    body,
    say(words, group = null) {
      textIn(said, words)
      mark.hidden = group === null || group === 'idle'
      if (group !== null) markIn(mark, group)
      classOn(said, 'is-bad', group === 'fail')
    },
  }
}

function foldsOf(ctx) {
  const node = el('div', { class: 'pfs' })
  let held = null
  const redraw = () => held !== null && update(...held)
  const checksFold = foldOf('Checks', redraw)
  const over = foldOf('Finished', redraw)
  const clocks = foldOf('Automations', redraw)
  const about = foldOf('About', redraw)
  const all = [checksFold, over, clocks, about]
  into(node, ...all.map((one) => one.node))
  const checks = projectChecks(ctx, checksFold)
  const overList = el('ul', { class: 'cks' })
  into(over.body, overList)
  const clockList = el('ul', { class: 'cks' })
  const clockCame = el('p', { class: 'came', attrs: { role: 'status' } })
  clockCame.hidden = true
  into(clocks.body, clockCame, clockList)
  const facts = el('dl', { class: 'pf-facts' })
  const links = treeLinks()
  const terminals = el('a', { class: 'btn', text: 'Terminals' })
  links.node.append(terminals)
  into(about.body, facts, links.node)

  async function turn(clock, change) {
    clockCame.hidden = false
    textIn(clockCame, 'Sending…')
    const done = await pressOn(ctx, held[0].host, 'clock', { clock, change })
    textIn(clockCame, `${clock.name?.words ?? clock.id} ${done.said}`)
    classOn(clockCame, 'is-bad', !done.ok)
  }

  function clockNode() {
    const item = el('li', { class: 'ck' })
    const words = into(
      el('div'),
      el('b'),
      el('span', { class: 'ck-when' }),
      el('span', { class: 'q2' }),
    )
    const press = button('Pause', {
      does: () => void turn(item.tadeClock, item.tadeClock.paused ? 'resume' : 'pause'),
    })
    return into(item, words, press)
  }

  function clockIn(item, row, can) {
    const [words, press] = item.children
    item.tadeClock = row.clock
    textIn(words.children[0], row.name)
    textIn(words.children[1], row.when)
    classOn(words.children[1], 'is-bad', row.bad)
    textIn(words.children[2], row.said)
    classOn(item, 'is-off', row.paused)
    press.hidden = !can
    textIn(press.querySelector('.btn-words'), row.paused ? 'Turn back on' : 'Pause')
    press.setAttribute('aria-label', `${row.paused ? 'Turn back on' : 'Pause'} ${row.name}`)
  }

  function overNode() {
    const words = into(el('div'), el('b'), el('span', { class: 'q2' }))
    return into(el('li', { class: 'ck' }), markOf('done'), words)
  }

  function factNode() {
    return into(el('div'), el('dt'), into(el('dd'), el('b'), el('span')))
  }

  function update(view, now) {
    held = [view, now]
    const { host } = view
    checks.update(host, ctx.place(), now)

    const today = view.over.filter((one) => one.today).length
    over.node.hidden = view.over.length === 0
    over.say(today > 0 ? `${today} today` : String(view.over.length))
    // Hundreds of finished tasks cost nothing until somebody asks for them.
    if (over.node.open)
      keyed(
        overList,
        view.over,
        (row) => row.key,
        overNode,
        (item, row) => {
          markIn(item.firstChild, row.mark)
          const words = item.lastChild
          nameIn(words.firstChild, row, ctx.place())
          textIn(words.lastChild, row.said)
        },
      )

    clocks.node.hidden = view.clocks.length === 0
    const paused = view.clocks.filter((one) => one.paused).length
    const failed = view.clocks.filter((one) => one.bad).length
    clocks.say(
      [
        String(view.clocks.length),
        failed > 0 ? `${failed} failed` : '',
        paused > 0 ? `${paused} paused` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      failed > 0 ? 'fail' : null,
    )
    const can = standingOn(host, 'clock', ctx.session()).kind === 'yes'
    if (clocks.node.open)
      keyed(
        clockList,
        view.clocks,
        (row) => row.key,
        clockNode,
        (item, row) => clockIn(item, row, can),
      )

    about.say(host.desk?.branch?.name ?? '')
    keyed(
      facts,
      view.facts,
      (fact) => fact.key,
      factNode,
      (item, fact) => {
        textIn(item.firstChild, fact.key)
        textIn(item.lastChild.firstChild, fact.said)
        textIn(item.lastChild.lastChild, fact.under)
      },
    )
    links.update(ctx.place(), { project: host.project, of: '' })
    terminals.setAttribute('href', pathOf(shellPlace(host.project)))
  }

  return {
    node,
    update,
    /** Another project: every line is closed again. */
    reset() {
      for (const one of all) one.node.open = false
      clockCame.hidden = true
    },
  }
}

/** A finished task's name: a link while it is still here to be read. */
function nameIn(node, row, place) {
  if (row.row === null) {
    if (node.firstElementChild !== null) node.replaceChildren()
    textIn(node, row.name)
    return
  }
  if (node.firstElementChild === null) node.replaceChildren(el('a'))
  textIn(node.firstElementChild, row.name)
  node.firstElementChild.setAttribute('href', pathOf({ ...place, task: row.row.id }))
}
