// The machine's list of documents by date, held once for the gallery (`docs-screen.js`) and for
// what is newer or older than the one that is open (`docs-pane.js`).

import { docPath } from './docs.js'
import { askInTime } from './in-time.js'
import { docIdOf, machineOf } from './place.js'

const empty = (on, of, only, q) => ({
  /** The machine it is of. */
  on,
  of,
  only,
  q,
  documents: [],
  all: 0,
  waiting: 0,
  why: null,
  reading: false,
  read: false,
})

let held = { ...empty('here', '', 'all', '') }
let scopes = []

/** What is held, and whose lists there are. */
export const docsHeld = () => ({ ...held, scopes })

/** How many the machine has that are not read yet. */
export const docsLeft = () =>
  held.why === null ? Math.max(0, held.all - held.documents.length) : 0

/** Ask for a list: from its start, or `on` past what is held of it. */
export async function readDocsList(ctx, { of, only = 'all', q = '', on = false }) {
  const machine = machineOf(ctx)
  if (held.on !== machine) scopes = []
  if (held.on !== machine || held.of !== of || held.only !== only || held.q !== q)
    held = empty(machine, of, only, q)
  if (held.reading) return
  const asked = held
  held.reading = true
  const from = on ? held.documents.length : 0
  const answer = await askInTime(
    ctx.ask,
    docPath('list', {
      by: 'date',
      only,
      from: String(from),
      ...(of === '' ? {} : { of }),
      ...(q === '' ? {} : { q }),
    }),
  )
  asked.reading = false
  // Another was chosen meanwhile: this answer is not its.
  if (asked !== held) return
  held.read = true
  const body = answer.status === 200 ? answer.body : null
  held.why = answer.late === true ? 'late' : body === null ? 'unread' : body.why
  if (held.why === null) {
    held.documents = from === 0 ? body.documents : [...held.documents, ...body.documents]
    held.all = body.all
    held.waiting = body.waiting
    scopes = body.scopes ?? []
  }
  ctx.paint()
}

/** The addresses of what is before and after one in the list, null at an end or where it is not in it. */
export function besideIn(documents, id) {
  const at = documents.findIndex((doc) => docIdOf(doc.task, doc.name) === id)
  const idAt = (n) =>
    documents[n] === undefined ? null : docIdOf(documents[n].task, documents[n].name)
  return at < 0 ? { newer: null, older: null } : { newer: idAt(at - 1), older: idAt(at + 1) }
}
