// The machine rail on the server's own page (the Away spike's R2, "the Server
// as hub"): this server, then each of your own linked local Tades, as
// `GET /v1/places` sends them (`desk-places.ts`, the `hub` source). Choosing a
// laptop's tile shows that laptop's Inbox and agents from its last report, and
// a press there is relayed down to it, which runs it by its own verb table,
// `was` check and receipts. What an agent waits on is answered there — Allow
// only for a command shown whole, Deny, an option it put up — words are said
// to an agent (`steer`) or to that laptop's Tade (`tell`, as the person), and
// the laptop chosen is in the address (`?m=`), as the away view's is.
// Several questions, or one that takes several picks, are picked in a sheet and
// sent as one `reply` (Away's `lane-reply.js`). An agent there is opened in
// the away view's own work view, whose asks go down as reads (`readOfPath`)
// and, for a harness with no events, a look (`lookOfPath`), answered there.
// What a report did not carry is counted, never drawn as all of it.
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
    const left = leftOutOf(place)
    return {
      id: place.id,
      name: place.name,
      mono: monogram(place.name),
      state: place.state,
      on: place.id === chosen,
      badge: badgeOf(inbox),
      label: `${place.name}, ${stands}, ${waits}${left.length > 0 ? `, ${left.join(', ')} not sent` : ''}`,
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

/**
 * A place's projects with their agents, each project's needs-you first, and
 * projects with nothing listed left out — but never one whose agents the
 * report did not carry (`more`, its `agentsMore`), which is not nothing.
 */
export function projectsOf(place) {
  const rank = (agent) => {
    if (agent.queued) return ORDER.length
    const at = ORDER.indexOf(agent.mark)
    return at < 0 ? ORDER.length + 1 : at
  }
  return place.projects
    .filter((project) => project.agents.length > 0 || (project.agentsMore ?? 0) > 0)
    .map((project) => ({
      name: project.title ?? project.name,
      agents: [...project.agents].sort((a, b) => rank(a) - rank(b)),
      more: project.agentsMore ?? 0,
    }))
}

/** `+N more <one or many>`, or null for none. */
const moreOf = (n, one, many) => (n > 0 ? `+${n} more ${n === 1 ? one : many}` : null)

/**
 * What a laptop's report did not carry, as counts in words — its projects and
 * agents past what one report holds — so its tile never reads as all of it.
 * Empty where it sent everything.
 */
export function leftOutOf(place) {
  let agents = 0
  for (const project of place.projects ?? []) agents += project.agentsMore ?? 0
  return [
    moreOf(place.projectsMore ?? 0, 'project', 'projects'),
    moreOf(agents, 'agent', 'agents'),
  ].filter((one) => one !== null)
}

/** The line over a laptop's conversation where older lines were not sent; null where none were left out. */
export function talkMoreOf(place) {
  const n = place.talkMore ?? 0
  return n > 0
    ? `+${n} earlier ${n === 1 ? 'line' : 'lines'} not sent: the whole is on that machine`
    : null
}

/** The line under a project whose agents were not all sent; null where all were. */
export const agentsMoreOf = (project) => {
  const said = moreOf(project.more ?? 0, 'agent', 'agents')
  return said === null ? null : `${said} not sent: the rest is on that machine`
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
 * Whether one press of an option answers all of what is up: a yes/no, or one
 * question with one choice — Away's `answeredByOne` (`lane-reply.js`).
 */
export const answeredByOne = (asked) =>
  asked.kind === 'permission' || (asked.questions.length === 1 && !asked.questions[0].many)

/** The picks with option `n` of question `at` pressed: one of one, or on and off of many (Away's `pickedWith`). */
export function pickedWith(picks, asked, at, n) {
  return asked.questions.map((question, q) => {
    const on = picks[q] ?? []
    if (q !== at) return on
    if (!question.many) return on.includes(n) ? [] : [n]
    return on.includes(n) ? on.filter((one) => one !== n) : [...on, n].sort((a, b) => a - b)
  })
}

/** Whether every question has something picked, so the answer can be sent (Away's `picksReady`). */
export const picksReady = (asked, picks) =>
  asked.questions.length > 0 && asked.questions.every((_, at) => (picks[at] ?? []).length > 0)

/**
 * The options an agent put up that one press answers: a yes/no, or one
 * question with one pick, and the laptop said it may be answered from away
 * (`reply`, the option by its place). Empty where none is — several are
 * picked in the sheet (`sheetOf`).
 */
export function choicesOf(agent) {
  const asked = agent.asked ?? null
  if (asked === null || choicesWhy(agent) !== null || !answeredByOne(asked)) return []
  return asked.questions[0].options.map((option, at) => ({
    verb: 'reply',
    word: option.label,
    detail: option.detail,
    picks: asked.questions.map((_, q) => (q === 0 ? [at] : [])),
  }))
}

/**
 * What an agent put up that is answered by picking in a sheet: several
 * questions, or one that takes several picks — each picked, then sent together
 * as one `reply`. Null where one press answers it, or it is not answered here.
 */
export function sheetOf(agent) {
  const asked = agent.asked ?? null
  if (asked === null || choicesWhy(agent) !== null || answeredByOne(asked)) return null
  return asked
}

/** Why what an agent put up is not answered by a press here, in words; null where it is or nothing is up. */
export function choicesWhy(agent) {
  const asked = agent.asked ?? null
  if (asked === null) return null
  if (!agent.can.includes('reply'))
    return agent.cannot.find((one) => one.verb === 'reply')?.why ?? 'it is answered on that machine'
  if (!asked.pressable) return asked.why ?? 'it is answered on that machine'
  if (asked.questions.length === 0 || asked.questions.some((one) => one.options.length === 0))
    return 'it asks for words, not a pick: tell it in words, or answer it on that machine'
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

/**
 * What the Desk's own work view asks (`agent-work.js`, by `ask(method, path)`)
 * as a read relayed to the laptop it is about: the route's name, the agent's
 * task, the event a piece names, and the query as it was — or null for
 * anything else, which is never carried. The view asks only its work routes
 * (`/api/agent/:project/:task/work`, `…/work/at/:n`, `…/work/find`), each
 * a `READS` name on the laptop (`@tade/protocol`'s `place.ts`).
 */
export function readOfPath(method, path) {
  if (method !== 'GET' || typeof path !== 'string') return null
  const at = path.indexOf('?')
  const route = at < 0 ? path : path.slice(0, at)
  const query = at < 0 ? '' : path.slice(at + 1)
  const parts = route.split('/')
  // '', 'api', 'agent', project, task, 'work', …
  if (parts.length < 6 || parts[0] !== '' || parts[1] !== 'api' || parts[2] !== 'agent') return null
  if (parts[5] !== 'work') return null
  if (parts[3] === '' || parts[4] === '') return null
  const task = taskOfParts(parts[3], parts[4])
  if (task === null) return null
  const rest = parts.slice(6)
  if (rest.length === 0) return { name: 'work', task, n: null, query }
  if (rest.length === 1 && rest[0] === 'find') return { name: 'work find', task, n: null, query }
  if (rest.length === 2 && rest[0] === 'at' && /^\d{1,15}$/.test(rest[1]))
    return { name: 'work text', task, n: Number(rest[1]), query }
  return null
}

/**
 * A read's answer as the work view takes one from its `ask`: the route's JSON
 * as its body; a refusal is the view's own "could not be read" (`unread`),
 * with the laptop's words beside it, a laptop that is not linked `down`, and
 * one running a Tade that sends no reads `older`.
 */
export function readAnswer(readed) {
  if (readed && typeof readed.body === 'string') {
    try {
      return { status: 200, body: JSON.parse(readed.body) }
    } catch (error) {
      // Not JSON is not a page: said as the view's "could not be read", with what failed beside it.
      if (!(error instanceof SyntaxError)) throw error
      const said = `that machine's answer did not read: ${error.message}`
      return { status: 200, body: { why: 'unread', said, events: [] } }
    }
  }
  const said = readed?.refused ?? null
  const words = typeof said === 'string' ? said : ''
  // The view's own words for each (`agent-held.js`'s `WHY`): asleep, too old to send it, or not read.
  const why = /not linked/.test(words)
    ? 'down'
    : /older Tade|no read/.test(words)
      ? 'older'
      : 'unread'
  return { status: 200, body: { why, said, events: [] } }
}

/**
 * The agent's conversation the work view asks for where its harness gives no
 * events (`/api/agent/:project/:task?seen=`): the task and the revision held,
 * which go to the laptop as a look (`view`); null for any other path.
 */
export function lookOfPath(method, path) {
  if (method !== 'GET' || typeof path !== 'string') return null
  const at = path.indexOf('?')
  const parts = (at < 0 ? path : path.slice(0, at)).split('/')
  if (parts.length !== 5 || parts[0] !== '' || parts[1] !== 'api' || parts[2] !== 'agent')
    return null
  if (parts[3] === '' || parts[4] === '') return null
  const task = taskOfParts(parts[3], parts[4])
  if (task === null) return null
  const seen = new URLSearchParams(at < 0 ? '' : path.slice(at + 1)).get('seen')
  return { task, seen: seen || null }
}

/**
 * A look's answer as the work view reads `/api/agent`'s: the conversation's
 * turns in the away view's own shape (`TurnRow`), from the laptop's `PlaceView`.
 */
export function lookAnswer(viewed) {
  const talk = viewed?.agent?.conversation ?? null
  if (talk === null) return { status: 200, body: { conversation: null } }
  const turns =
    talk.turns === null
      ? null
      : talk.turns.map((turn) => ({
          id: turn.id,
          at: turn.at,
          kind: turn.kind,
          text: turn.text === null ? null : { words: turn.text, more: turn.more },
          tool: turn.tool,
          outcome: turn.outcome,
          call:
            turn.kind === 'tool'
              ? { brief: turn.brief, input: null, answered: 'none', id: null, answer: null }
              : null,
        }))
  return {
    status: 200,
    body: { conversation: { rev: talk.rev, turns, before: talk.earlier ? '' : null } },
  }
}

/**
 * A task id out of a path's project and task, or null where either is not
 * one: a `%` that encodes nothing is a path the work view never makes, and a
 * read of it is never carried — anything else that throws is a fault, not a path.
 */
function taskOfParts(project, task) {
  try {
    return `${decodeURIComponent(project)}/${decodeURIComponent(task)}`
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
}
