// What can be pressed about a piece of queued work, a whole queue and a
// schedule, as about an agent (`acts.js`). Another machine takes these at its
// own screen, or through Tade.

import { actsOf, standingOf } from '../acts.js'
import { act, standing } from './acts.js'
import { machineNamed } from './place.js'

/** Whether a verb about the whole project can be pressed from here: yes, or why not. */
export function standingOn(host, verb, session) {
  if (!host.up) return { kind: 'no', why: `${machineNamed(host.machine)} is not answering` }
  if (host.machine !== '') {
    return { kind: 'no', why: `${host.machine} takes that at its own screen, or ask Tade` }
  }
  if (host.desk === null) return { kind: 'no', why: 'it has not been looked at yet' }
  return standingOf(verb, host.row, actsOf(session))
}

/** Every act on one row of a queue, in order, each with why it is off where it is. */
export function queueActs(view, item, session) {
  const { row } = item
  const list = view.items
  const at = list.indexOf(item)
  const can = (verb, typed) => standing(row, verb, session, typed)
  const made = []
  const add = (verb, word, typed, more = {}) => {
    const said = can(verb, typed)
    if (said.kind !== 'yes' && said.why === '') return
    made.push({ verb, word, typed, off: said.kind !== 'yes', why: said.why, ...more })
  }
  // What it waits for a person to approve is approved from its row.
  const may = standingOn(view.host, 'decide', session)
  for (const { key, doc } of item.docs ?? []) {
    if (doc.state !== 'written' || (may.kind !== 'yes' && may.why === '')) continue
    made.push({
      verb: 'decide',
      word: `Approve ${doc.name}`,
      typed: { doc, decision: 'approve', said: '' },
      off: may.kind !== 'yes',
      why: may.why,
      key: `approve ${key}`,
      sure: `Approve ${doc.name}? Press again`,
    })
  }
  if (at !== -1) {
    const from = row.queued.place
    if (from !== undefined) {
      const up = list[at - 1]
      const down = list[at + 1]
      if (up !== undefined) add('place', 'Move up', { from, before: up.row.id }, { key: 'up' })
      if (down !== undefined) {
        add('place', 'Move down', { from, before: list[at + 2]?.row.id ?? '' }, { key: 'down' })
      }
    }
    add('queue', 'Hold', { change: 'pause' }, { key: 'hold' })
    add('queue', 'Start now', { change: 'start' }, { key: 'start' })
  } else {
    const { state } = row.queued
    if (state.kind === 'held') {
      add('queue', 'Let it wait again', { change: 'wait' }, { key: 'back' })
      add('queue', 'Start now', { change: 'start' }, { key: 'start' })
    } else if (state.parked) {
      // Parked work from outside is approved, which is its own act: the row says so.
      add('park', 'Put back', {}, { key: 'back' })
    } else add('queue', 'Put back', { change: 'resume' }, { key: 'back' })
  }
  const after = waitersOn(view, row)
  add(
    'remove',
    'Remove',
    {},
    {
      key: 'remove',
      sure:
        after.length === 0
          ? 'Remove it? Press again'
          : `Remove it, and hold ${after.join(', ')}? Press again`,
    },
  )
  return made
}

/** The work in this queue that waits for one piece, by name: removing it leaves them held. */
export function waitersOn(view, row) {
  return [...view.items, ...view.aside]
    .filter((one) => (one.row.queued.waitsOn ?? []).some((wait) => wait.task === row.id))
    .map((one) => one.row.name)
}

/** Where a drop puts a piece: before another, in the same queue, or nowhere it is not already. */
export function dropOf(view, key, over, below) {
  const from = view.items.findIndex((one) => one.key === key)
  const to = view.items.findIndex((one) => one.key === over)
  if (from === -1 || to === -1 || from === to) return null
  const before = view.items[below ? to + 1 : to] ?? null
  if (before?.key === key || (before === null && from === view.items.length - 1)) return null
  if (view.items[from + 1]?.key === before?.key && before !== null) return null
  return {
    item: view.items[from],
    typed: { from: view.items[from].row.queued.place, before: before?.row.id ?? '' },
  }
}

/**
 * Press one about the whole project, and say what came of it (`deliver`). `key`
 * is the press's own: the same press sent again keeps it, so work put in over a
 * bad connection is put in once.
 */
export const pressOn = (ctx, host, verb, typed = {}, key = undefined) =>
  act(ctx, host.row, verb, typed, key)

/** The first words of a sentence that does something to work already there, rather than ask for new work. */
const CONTROLS = new Set([
  'start',
  'stop',
  'restart',
  'resume',
  'pause',
  'unpause',
  'kill',
  'remove',
  'close',
  'cancel',
  'rerun',
  'relaunch',
  'reopen',
  'continue',
  'approve',
  'merge',
  'push',
  'park',
  'tell',
  'ask',
])

/** What such a sentence is about, when it is about work that is already there. */
const ABOUT = /\b(agents?|queue[ds]?|queued|tasks?|lanes?|tade|them|it|all|everything|now|again)\b/

/** Words in front of a request that say nothing about what it is. */
const POLITE = /^(?:(?:please|pls|ok|okay|so|and|now|can you|could you|would you)[\s,]+)+/

/**
 * Whether words typed where work is added read as something for Tade about
 * work already there — "Start lint and board agents now", "stop the board
 * agent", "Tade, remove the old agents" — rather than new work. On 6 Dec a
 * sentence like the first became a new agent told to start the others, which
 * could not, while the orchestrator that could never heard it. It only ever
 * asks once more before adding (the dock's own rule): a sentence it takes for
 * Tade's is one press from being new work all the same.
 */
export function meantForTade(words) {
  const said = words.trim().toLowerCase().replace(POLITE, '')
  if (said === '') return false
  if (/^(?:hey\s+)?@?tade\b/.test(said)) return true
  const first = said.match(/^[a-z]+/)?.[0] ?? ''
  return CONTROLS.has(first) && ABOUT.test(said.slice(first.length))
}
