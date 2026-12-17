// The machine rail on the server's own page (the Away spike's R2, "the Server
// as hub"): this server, then each of your own linked local Tades, as
// `GET /v1/places` sends them (`desk-places.ts`, the `hub` source). Choosing a
// laptop's tile shows that laptop's Inbox and agents from its last report, and
// a press there is relayed down to it, which runs it by its own verb table,
// `was` check and receipts.
//
// What is here is pure — the words, the order, the bodies — so it is tested
// without a page (`desk-rail.test.ts`); `rail-view.js` draws it.

/** The place a verb with no `place`, or this one, is about: this server. */
export const HERE = 'here'

/** What a mark is called, and its glyph and tone: the desk's own (`for-you-view.js`). */
const MARK = {
  working: ['working', '⠿', 'work'],
  idle: ['idle', '·', 'idle'],
  'needs-you': ['needs you', '!', 'need'],
  failed: ['failed', '✗', 'fail'],
  done: ['finished', '✓', 'done'],
  stopped: ['not running', '–', 'idle'],
  parked: ['set aside', '‖', 'idle'],
}

/** A mark's words, glyph and tone; a mark it does not know is said as it came. */
export function markOf(mark) {
  const known = MARK[mark]
  return known
    ? { words: known[0], glyph: known[1], tone: known[2] }
    : { words: String(mark), glyph: '·', tone: 'idle' }
}

/** Two letters for a tile: the first of two words, or the first two of one. */
export function monogram(name) {
  const words = String(name)
    .split(/[\s._-]+/)
    .filter((one) => /\p{L}|\p{N}/u.test(one))
  const first = (word) => Array.from(word)[0] ?? ''
  if (words.length >= 2) return (first(words[0]) + first(words[1])).toUpperCase()
  return (
    Array.from(words[0] ?? '?')
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  )
}

/** A badge's words: the count, or a dot past 99; null for nothing to draw. */
export function badgeOf(n) {
  if (n === null || n === undefined || n <= 0) return null
  return n > 99 ? { dot: true, text: '' } : { dot: false, text: String(n) }
}

/**
 * Each tile as it is drawn: this server's badge is the page's own Inbox
 * count (`here`), another's is what it reported. Its accessible name says
 * the place, how it stands and what waits there.
 */
export function tilesOf(places, chosen, here, now = Date.now()) {
  return places.map((place) => {
    const inbox = place.id === HERE ? here : place.inbox
    const stands =
      place.state === 'live'
        ? 'up'
        : place.state === 'stale'
          ? `last heard ${heardAt(place.asOf, now)}`
          : 'not linked'
    const waits = inbox === null || inbox === undefined ? 'not counted' : `${inbox} waiting`
    return {
      id: place.id,
      name: place.name,
      mono: monogram(place.name),
      state: place.state,
      on: place.id === chosen,
      badge: badgeOf(inbox),
      label: `${place.name}, ${stands}, ${waits}`,
    }
  })
}

/** What needs you on every place but the chosen one: the phone pill's count. */
export function elsewhere(places, chosen, here) {
  let n = 0
  for (const place of places) {
    if (place.id === chosen) continue
    const inbox = place.id === HERE ? here : place.inbox
    if (typeof inbox === 'number') n += inbox
  }
  return n
}

/** When a place was last heard from, as a clock today and a date before; 'a while ago' where it never said. */
export function heardAt(asOf, now = Date.now()) {
  if (!asOf) return 'a while ago'
  const at = new Date(asOf)
  if (Number.isNaN(at.getTime())) return 'a while ago'
  const today = new Date(now).toDateString() === at.toDateString()
  return today
    ? at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

/** How a place stands, in the line under its name. */
export function standingOf(place, now = Date.now()) {
  if (place.state === 'live') return 'Linked now'
  if (place.state === 'stale')
    return `Asleep or away: drawn from what it said at ${heardAt(place.asOf, now)}`
  return place.said ?? 'Not linked'
}

/** The order rows are drawn in: what needs you first. */
const ORDER = ['needs-you', 'failed', 'working', 'idle', 'parked', 'stopped', 'done']

/** A place's projects with their agents, each project's needs-you first, and projects with nothing left out. */
export function projectsOf(place) {
  const rank = (agent) => {
    if (agent.queued) return ORDER.length
    const at = ORDER.indexOf(agent.mark)
    return at < 0 ? ORDER.length + 1 : at
  }
  return place.projects
    .filter((project) => project.agents.length > 0)
    .map((project) => ({
      name: project.title ?? project.name,
      agents: [...project.agents].sort((a, b) => rank(a) - rank(b)),
    }))
}

/** The presses an agent there offers, where it said they may be asked now. */
const PRESSES = ['start', 'park', 'stop']

export function pressesOf(agent) {
  const can = new Set(agent.can)
  return PRESSES.filter((verb) => can.has(verb)).map((verb) => ({
    verb,
    word:
      verb === 'start'
        ? 'Start'
        : verb === 'stop'
          ? 'Stop'
          : agent.parked
            ? 'Pick up again'
            : 'Set aside',
    // Stopping cannot be undone from here: one more press, in the confirm sheet.
    sure: verb === 'stop',
  }))
}

/**
 * A verb's body for another place: its target and `was` as that place said
 * them, its projection `rev`, a key, and `place`. Null where the place has not
 * said enough to act on it — a `was` or a `rev` it never sent.
 */
export function bodyOf(verb, place, agent, key) {
  if (agent.rev === null || place.rev === null) return null
  const every = { place: place.id, task: agent.task, was: agent.rev, key, rev: place.rev }
  if (verb === 'park') return { ...every, parked: !agent.parked }
  if (verb === 'stop') return { ...every, confirm: true }
  return every
}

/** What a press came to, in the words the page says under it. */
export function answerOf(acted) {
  if (acted.refused) return { ok: false, said: acted.refused }
  if (!acted.outcome) return { ok: false, said: 'Nothing said what came of it.' }
  return {
    ok: acted.outcome.did,
    said: acted.outcome.said || (acted.outcome.did ? 'Done.' : 'Nothing to do.'),
  }
}
