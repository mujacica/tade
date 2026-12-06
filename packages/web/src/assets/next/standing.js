// Where things stand across every machine, in the pane's place on a wide screen
// with nothing open, so the first thing the page shows is never an agent
// somebody did not pick: what needs you, what finished in the last day, red
// checks, the plan with the least room, and each machine in a line that opens
// its overview. `standingView` is pure (`test/desk-inbox.test.ts`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { inboxGroupOf } from './inbox.js'
import { machinePlace, pathOf } from './place.js'

/** A part of a screen: a heading, and what is under it. */
export function partOf(title) {
  const node = el('section', { class: 'sec machine-part' })
  const head = el('header')
  head.append(el('h3', { text: title }))
  const body = el('div', { class: 'machine-body' })
  return { node: into(node, head, body), head, body }
}

/** Facts as a list of names and words. */
export function factsIn(dl, facts) {
  keyed(
    dl,
    facts.map((one) => ({ ...one, key: one.key ?? one.name })),
    (one) => one.key,
    () => into(el('div', { class: 'fact' }), el('dt'), el('dd')),
    (item, one) => {
      textIn(item.children[0], one.name)
      textIn(item.children[1], one.words)
      classOn(item.children[1], 'is-bad', one.tight === true)
      if (one.why !== undefined && item.title !== one.why) item.title = one.why
    },
  )
}

const DAY_MS = 86_400_000

/**
 * Where things stand everywhere, for a wide screen with nothing open: each
 * machine in a line, what needs you, what finished in the last day, red checks
 * on live work, and the plan with the least room left.
 */
export function standingView(rows, machines, limits, now) {
  const waits = rows.filter((row) => {
    const group = inboxGroupOf(row)
    return group !== null && group !== 'running'
  }).length
  const finished = rows.filter(
    (row) => row.group === 'done' && row.at !== null && now - row.at < DAY_MS,
  ).length
  const red = rows.filter((row) => inboxGroupOf(row) === 'red').length
  const room = limits
    .filter((one) => one.why === null)
    .flatMap((one) => one.windows.map((window) => ({ name: one.name, ...window })))
    .sort((a, b) => b.used - a.used)[0]
  return {
    waits,
    finished,
    red,
    room:
      room === undefined
        ? null
        : { said: `${room.name}, ${room.label}: ${room.used}% used`, tight: room.used >= 90 },
    machines: machines.map((one) => ({
      key: one.machine,
      href: pathOf(machinePlace(one.machine)),
      name: one.name,
      said: [
        one.up ? (one.machine === '' ? 'up' : one.said) : one.said,
        one.need === 0 ? '' : `${one.need} ${one.need === 1 ? 'needs' : 'need'} you`,
        one.work === 0 ? '' : `${one.work} working`,
        one.queue === 0 ? '' : `${one.queue} queued`,
      ]
        .filter((part) => part !== '')
        .join(' · '),
      up: one.up,
    })),
  }
}

/** The pane on a wide screen when nothing is open: where things stand. */
export function standingScreen() {
  const node = el('main', { class: 'pane standing-pane', attrs: { tabindex: '-1' } })
  const head = el('header', { class: 'mh' })
  const title = el('h2', { text: 'Where things stand' })
  head.append(title)
  const scroll = el('div', { class: 'scroll', attrs: { tabindex: '0', role: 'region' } })
  scroll.setAttribute('aria-label', 'Where things stand')
  const col = el('div', { class: 'col work' })
  const tiles = el('dl', { class: 'standing-tiles' })
  const machines = partOf('Machines')
  const list = el('ul', { class: 'machine-links' })
  machines.body.append(list)
  into(col, tiles, machines.node)
  into(scroll, col)
  into(node, head, scroll)
  return {
    node,
    title,
    update(view) {
      factsIn(tiles, [
        { name: 'Needs you', words: view.waits === 0 ? 'Nothing' : String(view.waits) },
        { name: 'Finished in the last day', words: String(view.finished) },
        { name: 'Red checks', words: String(view.red), tight: view.red > 0 },
        ...(view.room === null
          ? []
          : [{ name: 'Least room left', words: view.room.said, tight: view.room.tight }]),
      ])
      keyed(
        list,
        view.machines,
        (one) => one.key,
        () => into(el('li'), el('a', { class: 'machine-link' })),
        (item, one) => {
          const link = item.firstChild
          textIn(link, `${one.name} · ${one.said}`)
          link.setAttribute('href', one.href)
          classOn(link, 'is-away', !one.up)
        },
      )
    },
  }
}
