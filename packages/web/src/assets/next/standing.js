// Where things stand, in the pane's place on a wide screen
// with nothing open, so the first thing the page shows is never an agent
// somebody did not pick: what needs you, what finished in the last day, red
// checks, the plan with the least room, and the machine in a line that opens
// its overview. `standingView` is pure (`test/desk-inbox.test.ts`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { pressureOf, shareSaid } from './folds.js'
import { inboxGroupOf } from './inbox.js'
import { MACHINE, pathOf } from './place.js'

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
 * Where things stand, for a wide screen with nothing open: the machine in a
 * line, what needs you, what finished in the last day, red checks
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
    .flatMap((one) =>
      one.windows.map((window) => ({ name: one.name, remembered: one.remembered, ...window })),
    )
    .sort((a, b) => b.used - a.used)[0]
  return {
    waits,
    finished,
    red,
    room:
      room === undefined
        ? null
        : {
            said: `${shareSaid(room, room.used)} used`,
            of: `${room.name}, ${room.label}`,
            tone: pressureOf(room.used),
          },
    machines: machines.map((one) => ({
      key: 'here',
      href: pathOf(MACHINE),
      name: one.name,
      said: one.said,
      // Each count with the mark its rows have, so how many are at work is seen before it is read.
      counts: [
        { mark: 'need', said: `${one.need} ${one.need === 1 ? 'needs' : 'need'} you`, n: one.need },
        { mark: 'work', said: `${one.work} working`, n: one.work },
        { mark: 'queue', said: `${one.queue} queued`, n: one.queue },
      ].filter((part) => part.n > 0),
      up: one.up,
    })),
  }
}

/** The tiles: a figure or a word, what it is, and a line under it where there is one. */
export function standingTiles(view) {
  return [
    {
      key: 'need',
      word: 'Needs you',
      shown: view.waits === 0 ? 'Nothing' : String(view.waits),
      tone: view.waits === 0 ? 'quiet' : 'need',
    },
    {
      key: 'red',
      word: 'Red checks',
      shown: String(view.red),
      tone: view.red > 0 ? 'fail' : 'quiet',
    },
    {
      key: 'done',
      word: 'Finished in the last day',
      shown: String(view.finished),
      tone: view.finished > 0 ? 'done' : 'quiet',
    },
    ...(view.room === null
      ? []
      : [
          {
            key: 'room',
            word: 'Least room left',
            shown: view.room.said,
            sub: view.room.of,
            tone: view.room.tone,
          },
        ]),
  ]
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
  const tiles = el('dl', { class: 'glance standing-tiles' })
  const machines = partOf('Machines')
  const list = el('ul', { class: 'machine-links' })
  machines.body.append(list)
  into(col, tiles, machines.node)
  into(scroll, col)
  // The Inbox with nothing open and nothing waiting: Tade's mark, breathing,
  // in the pane's place, rather than a machine's figures on every machine's Inbox.
  const quiet = el('div', { class: 'quiet-mark', attrs: { role: 'img' } })
  quiet.setAttribute('aria-label', 'Tade: nothing is open')
  into(quiet, el('span', { class: 'qm-a' }), el('span', { class: 'qm-b' }))
  into(node, head, scroll, quiet)
  return {
    node,
    title,
    /** `view.inbox`: the Inbox is what is shown, so the mark rather than where things stand. */
    update(view) {
      const inbox = view.inbox === true
      classOn(node, 'is-quiet', inbox)
      head.hidden = inbox
      scroll.hidden = inbox
      quiet.hidden = !inbox
      if (inbox) return
      keyed(
        tiles,
        standingTiles(view),
        (one) => one.key,
        () =>
          into(
            el('div'),
            el('dt', { class: 'gl-w' }),
            el('dd', { class: 'gl-n' }),
            el('dd', { class: 'gl-s' }),
          ),
        (item, one) => {
          const [word, shown, sub] = item.children
          const cls = `gl t-${one.tone}${/^\d+$/.test(one.shown) ? '' : ' is-word'}`
          if (item.className !== cls) item.className = cls
          textIn(word, one.word)
          textIn(shown, one.shown)
          textIn(sub, one.sub ?? '')
          sub.hidden = one.sub === undefined
        },
      )
      keyed(
        list,
        view.machines,
        (one) => one.key,
        () => into(el('li'), el('a', { class: 'machine-link' })),
        (item, one) => {
          const link = item.firstChild
          link.replaceChildren(
            el('b', { text: one.name }),
            el('span', { class: 'quiet', text: one.said }),
            ...one.counts.map((part) =>
              into(
                el('span', { class: 'mc' }),
                el('span', { class: `mk mk-${part.mark}`, attrs: { 'aria-hidden': 'true' } }),
                part.said,
              ),
            ),
          )
          link.setAttribute('href', one.href)
          classOn(link, 'is-away', !one.up)
        },
      )
    },
  }
}
