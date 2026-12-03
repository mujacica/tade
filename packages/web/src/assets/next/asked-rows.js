// Work another machine was asked to start: a word on a row it already has, and
// a row of its own for work that machine has not reported yet.
//
// Read only once there is some (`boot.js`), and where that failed, again on the
// next paint and never at once, which would be every frame. A row made here leads nowhere, is
// in no count, and has the key and the place in the list the reported one will
// have, so that one takes its place. It says it was asked and never more: what
// its machine is doing is that machine's to say.

import { storesDrawn } from '../machines.js'
import { keyOf, nameOf } from './folds.js'
import { machineNamed as named } from './place.js'

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

/** The rows of what no machine has reported, with the word put on those in `rows` that were. */
export function askedRows(store, rows) {
  const held = new Map(rows.map((row) => [row.key, row]))
  const made = []
  for (const { machine, up, store: copy } of storesDrawn(store, null)) {
    for (const [id, { said, how }] of Object.entries(copy.starting ?? {})) {
      const row = held.get(keyOf(machine, id))
      if (row !== undefined) {
        // What it is drawn as stays its own machine's word, and a machine that is not heard from is asked nothing.
        if (how !== 'asked' || !up) continue
        row.starting = said
        row.what = capital(said)
        continue
      }
      made.push({
        kind: 'asked',
        key: keyOf(machine, id),
        id,
        machine,
        up,
        project: id.slice(0, id.indexOf('/')),
        name: nameOf(id),
        group: 'queue',
        mark: how === 'no' ? 'fail' : 'asked',
        task: null,
        queued: null,
        at: null,
        what:
          how !== 'asked' || up
            ? capital(said)
            : `Asked to start, but ${named(machine)} is not answering`,
      })
    }
  }
  return made
}
