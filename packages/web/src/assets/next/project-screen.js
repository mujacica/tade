// One project's screen: its facts, its queue, its clocks, its checks and what
// finished, on every machine that has it. Built once and patched from one view
// (`work.js`), and read once somebody opens a project (`screens.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { listOf } from './list.js'
import { button, markOf } from './make.js'
import { HOME, machineNamed, pathOf, shellPlace, shellsThere } from './place.js'
import { addPart, headOf, queuePart } from './queue-part.js'
import { projectChecks, treeLinks } from './tree-screen.js'
import { projectView } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

export function projectScreen(ctx, shell) {
  const only = button('Only this project', { does: () => onlyThis() })
  const talk = el('a', {
    class: 'btn',
    text: 'Talk about it',
    attrs: { href: pathOf({ ...HOME, view: 'tade' }) },
  })
  const start = el('a', { class: 'btn', text: 'New agent' })
  into(shell.acts, start, only, talk)
  const work = listOf(ctx)
  const quiet = el('p', { class: 'quiet' })
  const hosts = el('div', { class: 'parts' })
  const over = listOf(ctx)
  for (const one of [work, over]) one.node.classList.add('in-work')
  /** Where the work is drawn when it is not one machine's. */
  const own = el('div', { class: 'slot' })
  into(shell.col, own, hosts, over.node)
  let name = null
  let view = null
  const add = addPart(ctx, () => addable(), false)
  into(shell.node, add.node)

  function onlyThis() {
    const on = ctx.place().projects
    ctx.filter({ projects: on.length === 1 && on[0] === name ? [] : [name] })
  }
  function addable() {
    const list = (view?.hosts ?? []).map((one) => one.host)
    const can = list.filter((host) => standingOn(host, 'add', ctx.session()).kind === 'yes')
    return can.length > 0 ? can : list
  }

  return {
    node: shell.node,
    title: shell.title,
    type: () => add.type(),
    update({ store, rows, place, now }) {
      view = projectView(store, rows, place.project, place, now)
      if (name !== place.project) {
        name = place.project
        shell.scroll.scrollTop = 0
        add.reset()
      }
      textIn(shell.title, name)
      start.setAttribute('href', pathOf({ ...HOME, view: 'start', at: name ?? '' }))
      const filteredTo = place.projects.length === 1 && place.projects[0] === name
      textIn(
        only.querySelector('.btn-words'),
        filteredTo ? 'Show every project' : 'Only this project',
      )
      only.setAttribute('aria-pressed', filteredTo ? 'true' : 'false')
      textIn(shell.sub, subSaid(store, view))
      keyed(
        hosts,
        view.hosts,
        (one) => one.key,
        () => {
          const part = hostPart(ctx)
          part.node.tade = part
          return part.node
        },
        (part, one) => part.tade.update(one, view.hosts.length > 1),
      )
      // What needs you and who works come after the facts; with two machines they
      // are both machines', so they come before either.
      const at = view.hosts.length === 1 ? hosts.firstChild.tade.slot : own
      if (work.node.parentNode !== at) into(at, work.node, quiet)
      work.update({ sections: view.sections, place, open: null, now, none: '' })
      quiet.hidden = !view.here || !view.quiet
      textIn(quiet, 'Nothing here needs you and nobody is working.')
      over.update({ sections: view.over, place, open: null, now, none: '' })
      add.update()
    },
  }
}

function subSaid(store, view) {
  if (!store.had) return 'Asking the machine…'
  if (view.here) return ''
  return 'No machine here has it open now.'
}

/** One machine's half of a project: its facts, its queue, its clocks, its checks, what finished. */
function hostPart(ctx) {
  const node = el('div', { class: 'host' })
  const name = el('h3', { class: 'host-name' })
  const facts = el('dl', { class: 'wfacts' })
  const slot = el('div', { class: 'slot' })
  const queue = queuePart(ctx)
  const clocks = secOf('Schedules and watches')
  const checks = projectChecks(ctx)
  const links = treeLinks()
  // Another machine's leads to where it is opened: at that machine (`shellsThere`).
  const terminals = el('a', { class: 'btn', text: 'Terminals' })
  links.node.append(terminals)
  const finished = secOf('Finished today')
  const clockCame = el('p', { class: 'came', attrs: { role: 'status' } })
  clockCame.hidden = true
  into(clocks.node, clockCame)
  into(node, name, facts, links.node, slot, queue.node, clocks.node, checks.node, finished.node)
  let host = null

  async function turn(clock, change) {
    clockCame.hidden = false
    textIn(clockCame, 'Sending…')
    const done = await pressOn(ctx, host, 'clock', { clock, change })
    textIn(clockCame, `${clock.name?.words ?? clock.id} ${done.said}`)
    classOn(clockCame, 'is-bad', !done.ok)
  }

  return {
    node,
    slot,
    update(one, several) {
      host = one.host
      name.hidden = !several
      textIn(name, `On ${machineNamed(host.machine)}`)
      keyed(
        facts,
        one.facts,
        (fact) => fact.key,
        () => {
          const item = el('div')
          const said = el('dd')
          into(said, el('b'), el('span'))
          return into(item, el('dt'), said)
        },
        (item, fact) => {
          textIn(item.firstChild, fact.key)
          textIn(item.lastChild.firstChild, fact.said)
          textIn(item.lastChild.lastChild, fact.under)
          classOn(item, 'is-bad', fact.bad)
        },
      )
      queue.update(one.queue)
      const unknown = host.desk === null

      textIn(clocks.count, one.clocks.length === 0 ? '' : String(one.clocks.length))
      clocks.say(unknown ? 'Not known.' : one.clocks.length === 0 ? 'None.' : '')
      const can = standingOn(host, 'clock', ctx.session())
      keyed(
        clocks.list,
        one.clocks,
        (row) => row.key,
        () => {
          const item = el('li', { class: 'ck' })
          const words = el('div')
          into(words, el('b'), el('span', { class: 'ck-when' }), el('span', { class: 'q2' }))
          const press = button('Pause', {
            does: () => void turn(item.tadeClock, item.tadeClock.paused ? 'resume' : 'pause'),
          })
          return into(item, words, press)
        },
        (item, row) => {
          const [words, press] = item.children
          item.tadeClock = row.clock
          textIn(words.children[0], row.name)
          textIn(words.children[1], row.when)
          classOn(words.children[1], 'is-bad', row.bad)
          textIn(words.children[2], row.said)
          classOn(item, 'is-off', row.paused)
          press.hidden = can.kind !== 'yes'
          textIn(press.querySelector('.btn-words'), row.paused ? 'Turn back on' : 'Pause')
          press.setAttribute('aria-label', `${row.paused ? 'Turn back on' : 'Pause'} ${row.name}`)
        },
      )

      links.update(ctx.place(), { project: host.project, of: '', on: host.machine })
      terminals.setAttribute(
        'href',
        pathOf(host.machine === '' ? shellPlace(host.project) : shellsThere(host.machine)),
      )
      checks.update(host, ctx.place(), ctx.now())

      textIn(finished.count, one.finished.length === 0 ? '' : String(one.finished.length))
      finished.say(unknown ? 'Not known.' : one.finished.length === 0 ? 'Nothing yet.' : '')
      keyed(
        finished.list,
        one.finished,
        (row) => row.key,
        () => {
          const item = el('li', { class: 'ck' })
          const words = el('div')
          into(words, el('b'), el('span', { class: 'q2' }))
          return into(item, markOf('done'), words)
        },
        (item, row) => {
          const words = item.lastChild
          finishedIn(words.firstChild, row, ctx.place())
          textIn(words.lastChild, row.said)
        },
      )
    },
  }
}

/** A finished task's name: a link while it is still here to be read. */
function finishedIn(node, row, place) {
  if (row.row === null) {
    if (node.firstElementChild !== null) node.replaceChildren()
    textIn(node, row.name)
    return
  }
  if (node.firstElementChild === null) node.replaceChildren(el('a'))
  textIn(node.firstElementChild, row.name)
  node.firstElementChild.setAttribute(
    'href',
    pathOf({ ...place, task: row.row.id, machine: row.row.machine }),
  )
}

function secOf(word) {
  const node = el('section', { class: 'sec' })
  const head = headOf(word)
  const none = el('p', { class: 'quiet lead' })
  const list = el('ul', { class: 'cks' })
  into(node, head.node, none, list)
  return {
    node,
    list,
    count: head.count,
    say(words) {
      none.hidden = words === ''
      textIn(none, words)
      list.hidden = words !== ''
    },
  }
}
