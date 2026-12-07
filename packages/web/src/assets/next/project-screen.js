// One project's screen, read at a glance: a tile each for what needs you, who
// works, what is queued and starts next, what finished today, the checks, the
// reviews and the documents; then that work, the queue drawn as what waits on
// what, the checks, what finished, the clocks, and the facts last — on every
// machine that has it. Built once and patched from one view (`work.js`), and
// read once somebody opens a project (`screens.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { listOf } from './list.js'
import { button, markOf } from './make.js'
import { dialogOf } from './over.js'
import { HOME, machineNamed, pathOf, shellPlace, shellsThere } from './place.js'
import { addPart, headOf, queuePart } from './queue-part.js'
import { projectChecks, treeLinks } from './tree-screen.js'
import { glanceOf, glanceSplit, projectView } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

export function projectScreen(ctx, shell) {
  const only = button('Only this project', { does: () => onlyThis() })
  const talk = el('a', {
    class: 'btn',
    text: 'Talk about it',
    attrs: { href: pathOf({ ...HOME, view: 'tade' }) },
  })
  const start = el('a', { class: 'btn', text: 'New agent' })
  // On a phone the head keeps one press and a "⋯", never a second line: the
  // other two are in its menu (`.acts-wide`, `.acts-more`).
  for (const one of [only, talk]) one.classList.add('acts-wide')
  const menu = projectMenuOf(() => onlyThis())
  const more = button('', {
    kind: 'bare acts-more',
    icon: 'more',
    label: 'More about this project',
    does: () => menu.open(),
  })
  into(shell.acts, start, only, talk, more)
  const glance = glancePart((to) => jump(to))
  const work = listOf(ctx)
  const quiet = el('p', { class: 'quiet' })
  const hosts = el('div', { class: 'parts' })
  const over = listOf(ctx)
  for (const one of [work, over]) one.node.classList.add('in-work')
  /** Where the work is drawn when it is not one machine's. */
  const own = el('div', { class: 'slot' })
  into(shell.col, glance.node, own, hosts, over.node)
  let name = null
  let view = null
  const add = addPart(ctx, () => addable(), false)
  into(shell.node, add.node, menu.node)

  /** A tile pressed: the section it counts, at the top of the column. */
  function jump(to) {
    const first = hosts.firstChild?.tade
    const at =
      to === 'now'
        ? work.node
        : to === 'queue'
          ? first?.queue
          : to === 'checks'
            ? first?.checks
            : to === 'done'
              ? first?.finished
              : null
    at?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    at?.querySelector('a, button')?.focus({ preventScroll: true })
  }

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
      menu.update(name, filteredTo)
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
      const stands = [...hosts.children].map((one) => one.tade.standing())
      glance.update(view.here ? glanceOf(view, now, stands) : [])
      over.update({ sections: view.over, place, open: null, now, none: '' })
      add.update()
    },
  }
}

/** The phone's "⋯": what the head has no room for there, done as it is done in the head. */
function projectMenuOf(onlyThis) {
  const node = dialogOf('wmenu', 'More about this project')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  into(head, title, button('Close', { does: () => node.close() }))
  const only = button('Only this project', {
    kind: 'wide',
    does() {
      node.close()
      onlyThis()
    },
  })
  const talk = el('a', {
    class: 'btn wide',
    text: 'Talk about it',
    attrs: { href: pathOf({ ...HOME, view: 'tade' }) },
  })
  talk.addEventListener('click', () => node.close())
  const body = el('div', { class: 'over-body' })
  into(
    body,
    into(el('div', { class: 'wmenu-item' }), only),
    into(el('div', { class: 'wmenu-item' }), talk),
  )
  into(node, head, body)
  return {
    node,
    open() {
      if (!node.open) node.showModal()
    },
    update(name, filteredTo) {
      textIn(title, name ?? '')
      textIn(
        only.querySelector('.btn-words'),
        filteredTo ? 'Show every project' : 'Only this project',
      )
      only.setAttribute('aria-pressed', filteredTo ? 'true' : 'false')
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
  const terminals = el('a', { class: 'btn', text: 'Shells' })
  links.node.append(terminals)
  const finished = secOf('Finished today')
  const clockCame = el('p', { class: 'came', attrs: { role: 'status' } })
  clockCame.hidden = true
  into(clocks.node, clockCame)
  const about = el('section', { class: 'sec about' })
  const aboutHead = headOf('About it')
  into(about, aboutHead.node, facts, links.node)
  into(node, name, slot, queue.node, checks.node, finished.node, clocks.node, about)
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
    queue: queue.node,
    checks: checks.node,
    finished: finished.node,
    standing: () => checks.standing(),
    update(one, several) {
      host = one.host
      name.hidden = !several
      textIn(name, `On ${machineNamed(host.machine)}`)
      keyed(
        facts,
        // How the checks stand is their own section's, and the tile's over it.
        one.facts.filter((fact) => fact.key !== 'Checks'),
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

/**
 * The tiles over a project: a figure each and a line under it, pressed to go to
 * what it counts — only those with something to say; the rest is one quiet line
 * (`glanceSplit`). A figure nobody could say is `—`, never 0.
 */
function glancePart(go) {
  const list = el('ul', { class: 'glance', attrs: { 'aria-label': 'At a glance' } })
  const rest = el('p', { class: 'quiet' })
  const node = into(el('div', { class: 'glance-all' }), list, rest)
  return {
    node,
    update(all) {
      const { tiles, rest: said } = glanceSplit(all)
      node.hidden = all.length === 0
      list.hidden = tiles.length === 0
      textIn(rest, said)
      rest.hidden = said === ''
      keyed(
        list,
        tiles,
        (one) => one.key,
        (one) => {
          const item = el('li')
          const press = el('button', { class: 'gl', attrs: { type: 'button' } })
          into(
            press,
            el('span', { class: 'gl-n' }),
            el('span', { class: 'gl-w' }),
            el('span', { class: 'gl-s' }),
          )
          press.addEventListener('click', () => go(item.tadeTo))
          item.append(press)
          item.tadeTo = one.to
          return item
        },
        (item, one) => {
          const press = item.firstChild
          const [n, word, said] = press.children
          item.tadeTo = one.to
          press.className = `gl t-${one.tone}${one.shown === undefined ? '' : ' is-word'}`
          textIn(n, one.shown ?? (one.n === null ? '—' : String(one.n)))
          textIn(word, one.word)
          textIn(said, one.said)
          // Named by what it draws, in the order it draws it: no label of its own.
        },
      )
    },
  }
}
