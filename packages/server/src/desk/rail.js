// The machine rail on the server's own page (the Away spike's R2, "the Server
// as hub"): this server, then each of your own linked local Tades, as
// `GET /v1/places` sends them (`desk-places.ts`, the `hub` source). Choosing a
// laptop's tile shows that laptop's Inbox and agents from its last report, and
// a press there is relayed down to it, which runs it by its own verb table,
// `was` check and receipts. What an agent waits on is answered there — Allow
// only for a command shown whole, Deny, an option it put up — words are said
// to an agent (`steer`) or to that laptop's Tade (`tell`, as the person), and
// the laptop chosen is in the address (`?m=`), as the away view's is.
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

/**
 * Whether a command is shown whole, so it may be allowed from here: the away
 * view's `shownWhole`, over what the laptop let out (`notShown` counts what it
 * did not). Denying is never refused for it.
 */
export const shownWhole = (approval) =>
  approval !== null &&
  approval !== undefined &&
  approval.command !== null &&
  approval.command.trim() !== '' &&
  approval.notShown === 0

/**
 * Its presses: Allow and Deny first where it waits on an approval and said
 * `answer` may be asked — Allow only for a command shown whole — then Start,
 * Set aside and Stop where it said they may.
 */
export function pressesOf(agent) {
  const can = new Set(agent.can)
  const approval = agent.approval ?? null
  const answers =
    approval !== null && can.has('answer')
      ? [
          ...(shownWhole(approval)
            ? [{ verb: 'answer', word: 'Allow', sure: false, allow: true }]
            : []),
          { verb: 'answer', word: 'Deny', sure: false, allow: false },
        ]
      : []
  return answers.concat(
    PRESSES.filter((verb) => can.has(verb)).map((verb) => ({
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
    })),
  )
}

/** What an agent there waits on, in a line for its row; null where nothing. */
export function waitsOn(agent) {
  const approval = agent.approval ?? null
  if (approval !== null) {
    if (approval.command === null) return { tool: approval.tool, command: null, whole: false }
    return { tool: approval.tool, command: approval.command, whole: shownWhole(approval) }
  }
  return null
}

/**
 * The options an agent put up that one press answers: one question, one
 * pick, and the laptop said it may be answered from away (`reply`, the
 * option by its place). Empty where none is.
 */
export function choicesOf(agent) {
  const asked = agent.asked ?? null
  if (asked === null || !agent.can.includes('reply') || choicesWhy(agent) !== null) return []
  return asked.questions[0].options.map((option, at) => ({
    verb: 'reply',
    word: option.label,
    detail: option.detail,
    picks: [[at]],
  }))
}

/** Why what an agent put up is not answered by a press here, in words; null where it is or nothing is up. */
export function choicesWhy(agent) {
  const asked = agent.asked ?? null
  if (asked === null) return null
  if (!agent.can.includes('reply'))
    return agent.cannot.find((one) => one.verb === 'reply')?.why ?? 'it is answered on that machine'
  if (!asked.pressable) return asked.why ?? 'it is answered on that machine'
  const [only, ...more] = asked.questions
  if (only === undefined || more.length > 0 || only.many || only.options.length === 0)
    return 'it asks more than one press can answer: tell it in words, or answer it on that machine'
  return null
}

/** Whether words may be said to an agent there (`steer`), as it said. */
export const steerable = (agent) => agent.can.includes('steer')

/** The most a message to an agent may be: the away view's `BOUNDS.said`. */
export const STEER_MOST = 2_000

/** The most words for a laptop's Tade: `@tade/protocol`'s `TELL_MOST`. */
export const TELL_MOST = 4_000

/** Why these words are not sent, or null where they may be: nothing said, or too many. */
export function wordsRefusal(text, most) {
  if (String(text).trim() === '') return 'Say something first.'
  if (text.length > most)
    return `That is ${text.length.toLocaleString()} characters: ${most.toLocaleString()} at most.`
  return null
}

/**
 * A verb's body for another place: its target and `was` as that place said
 * them, its projection `rev`, a key, and `place`. Null where the place has not
 * said enough to act on it — a `was` or a `rev` it never sent.
 */
export function bodyOf(verb, place, agent, key, press = {}) {
  if (agent.rev === null || place.rev === null) return null
  const every = { place: place.id, task: agent.task, was: agent.rev, key, rev: place.rev }
  if (verb === 'park') return { ...every, parked: !agent.parked }
  if (verb === 'stop') return { ...every, confirm: true }
  // The approval it waits on, by its own id: a key that allowed one call never allows the next.
  if (verb === 'answer')
    return agent.approval
      ? { ...every, approval: agent.approval.id, allow: press.allow === true }
      : null
  // What it put up, by its own id, and the options by their place: never words.
  if (verb === 'reply')
    return agent.asked && Array.isArray(press.picks)
      ? { ...every, asked: agent.asked.id, picks: press.picks }
      : null
  // The words as they were typed: never trimmed into meaning.
  if (verb === 'steer')
    return typeof press.said === 'string' && press.said.trim() !== ''
      ? { ...every, said: press.said }
      : null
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
