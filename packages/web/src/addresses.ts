import { type Addressed, addressedBy, findingAbout } from '@tade/core/addresses'

// Where an address (`@tade/core`'s `addresses.ts`) leads on this machine: the
// Desk's own place for it, written as the page writes one (`next/place.js`'s
// `pathOf`), so a link, a notification and a bookmark land on the screen the
// page would have put there itself — and every door is the Desk's, which asks
// a route with a session for anything it draws. Made out of the path alone:
// nothing is looked up, so a name that is not here leads to a Desk with
// nothing open, the same answer whether it was ever here or not.
//
// Pure: a path in, a place on the Desk out (`test/addresses.test.ts` holds it
// to `placeOf`).

/** The fold's kinds of item whose key names one task, and the Inbox's row for it is that task's. */
const TASK_ITEMS = ['approval', 'held', 'blocked', 'stuck', 'red', 'proposal']

/** A task's id at the head of `rest`: `<project>/<task>`, neither with a `:` or `/` in it. */
const taskAtHead = (rest: string): string | null => /^[^:/]+\/[^:/]+/.exec(rest)?.[0] ?? null

/**
 * The Inbox row an item's key is drawn as on the Desk (`inbox.js`, `folds.js`):
 * the task's own row for what waits on one task, a request from outside as
 * `ask:`, and a question, a persona or the Desk's own row id as itself.
 */
export function inboxItemOf(key: string): string {
  const colon = key.indexOf(':')
  const kind = colon < 0 ? '' : key.slice(0, colon)
  const rest = key.slice(colon + 1)
  if (TASK_ITEMS.includes(kind)) return taskAtHead(rest) ?? key
  if (kind === 'request') return `ask:${rest}`
  return key
}

/** The Desk's address for a place, with the page's own spelling of `/` and `:`. */
function desk(query: URLSearchParams, fragment = ''): string {
  const said = query.toString().replaceAll('%2F', '/').replaceAll('%3A', ':')
  return `/${said === '' ? '' : `?${said}`}${fragment}`
}

/** Where an address leads on the Desk. */
export function deskOf(of: Addressed): string {
  switch (of.kind) {
    case 'task':
      return desk(new URLSearchParams({ t: of.task }))
    case 'document':
      // `docIdOf`: how a document is named in the address, beside agents.
      return desk(new URLSearchParams({ t: `doc:${of.task}:${of.name}` }))
    case 'inbox':
      return desk(new URLSearchParams({ i: inboxItemOf(of.key) }))
    case 'thread':
      return desk(new URLSearchParams({ v: 'threads', at: of.key }))
    case 'finding': {
      // Its task's checks, where the automatic review is drawn, with the
      // finding named after `#` so its row is the one shown (`tree-findings.js`).
      const about = findingAbout(of.key)
      if (about === null) return desk(new URLSearchParams())
      const query = new URLSearchParams({ v: 'checks', j: about.project })
      if (about.task !== '') query.set('w', about.task)
      return desk(query, `#${encodeURIComponent(of.key)}`)
    }
  }
}

/** Where a request's path leads, or the Desk with nothing open where it names nothing. */
export function deskAt(path: string): string {
  const of = addressedBy(path)
  return of === null ? '/' : deskOf(of)
}
