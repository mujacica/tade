// The machine rail (`places.ts`): this machine, then each Tade Server it is
// linked to, as the window's machine tabs list them. On a wide screen a column
// of tiles at the far left; on a phone a machine pill at the top and a sheet.
//
// **Everything else on the page is the chosen machine's.** Choosing one swaps
// the whole page to it — its project tabs, agents, queue, Work, notes and
// chats — drawn by the very parts this machine's is, from a projection of its
// own (`places.ts`: one page for every machine, `boot.js`'s `follow`), and
// pressed through the same verbs with `place` on the body (`ask.js`'s
// `placed`): the machine that holds the agents decides (`acted.ts`). The rail
// and the Inbox stay this machine's, which counts every machine.
//
// **One place is no rail**: a person with no linked Tade Server sees the Desk
// exactly as it was. Which place is chosen is in the address (`?m=`), so a
// reload and the back button land where you were.
//
// The rules are pure (`test/desk-rail.test.ts`); the four nodes are below them.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import {
  inboxCounts,
  inboxParts,
  MACHINE_SHOWN,
  machineCounts,
  machineParts,
  railText,
} from '../rail-said.js'
import { EVERY_TODO, HOME, pathOf } from './place.js'
import { agoSaid } from './words.js'

/** This machine's id on the rail: `places.ts`' `HERE`. */
export const HERE = 'here'

/** The rail's places: the snapshot's, or this machine alone from a Tade that sends none. */
export function placesIn(places) {
  return Array.isArray(places) && places.length > 0 ? places : []
}

/** This machine as the one place there is, where a Tade sends no rail: what the phone's drawer names. */
export const alone = (inbox) => ({
  id: HERE,
  name: 'This machine',
  kind: 'this',
  state: 'live',
  asOf: null,
  said: null,
  inbox,
  rev: null,
  verbs: [],
  projects: [],
})

/** Whether there is a rail at all: more than one place. */
export const railShown = (places) => placesIn(places).length > 1

/** The place an address chose: `?m=`, where it names one on the rail, else this machine. */
export function chosenOf(search, places) {
  const asked = new URLSearchParams(search).get('m') ?? ''
  return placesIn(places).some((one) => one.id === asked && one.id !== HERE) ? asked : HERE
}

/**
 * The address of a place: this machine's Desk, or `/?m=<place>`. An agent
 * carries its project and task too, so opening it moves the whole selection
 * rather than only the rail.
 */
export const placePath = (id, agent = null) => {
  const query = new URLSearchParams()
  if (id !== HERE) query.set('m', id)
  if (agent !== null) {
    query.set('v', 'agents')
    query.set('j', agent.project)
    query.set('t', agent.task)
  }
  const said = query.toString().replaceAll('%2F', '/').replaceAll('%3A', ':').replaceAll('%7E', '~')
  return said === '' ? '/' : `/?${said}`
}

/**
 * Two letters a tile is known by: the capitals of `MacBook`, the first letters
 * of `build-box`, else the name's first two as it is spelt (`ipax` is `ip`).
 */
export function monogramOf(name) {
  const said = String(name ?? '').trim()
  const parts = said.split(/[\s._-]+/).filter((one) => one !== '')
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  const caps = said.match(/[A-Z]/g) ?? []
  if (caps.length >= 2) return caps[0] + caps[1]
  return Array.from(said).slice(0, 2).join('') || '?'
}

const KIND_WORDS = { this: 'this machine', server: 'Tade Server' }

/**
 * The columns under a tile on the rail, which is 64px of 11px type: one count,
 * said short where it must be (`rail-said.js`, `@tade/core`'s `rail-said.ts`).
 */
export const TIP_ROOM = 9

/**
 * What a place's agents add up to (`machineCounts`): this machine's out of
 * its own rows (`hereAgents`), another's out of what it listed — queued work
 * counted as queued, set-aside work as parked, as the window counts them.
 */
export function countsOf(place, hereAgents = []) {
  if (place.id === HERE) return machineCounts(hereAgents)
  return machineCounts(
    place.projects.flatMap((one) =>
      one.agents.map((agent) => ({
        mark:
          agent.mark === 'needs-you' || agent.mark === 'failed'
            ? agent.mark
            : agent.queued
              ? 'queued'
              : agent.parked
                ? 'parked'
                : agent.mark,
      })),
    ),
  )
}

/**
 * This machine's agents out of the page's rows, as the window counts them:
 * queued work as queued, a stalled agent as stuck (`machineCounts`).
 */
export const hereAgentsOf = (rows) =>
  rows
    .filter((row) => row.kind === 'task' || row.kind === 'queue')
    .map((row) => ({
      mark: row.group === 'queue' ? 'queued' : (row.task?.mark ?? null),
      stalled: row.task?.stalled === true,
    }))

/**
 * The line under a tile's name — what is going on there, as the window's rail
 * says it — fitted to `room`: `3 running · 1 waiting`, `idle`, `all done`.
 * Each part keyed by what it counts, so it is painted in that state's tone.
 */
export const statusOf = (counts, room) => machineParts(counts, room)

/**
 * How a place stands, part by part and the first to keep first, for a line one row high drops
 * whole parts from its end (`partsIn`): how its link stands where it is not live and when it was
 * last heard, then what is going on there (`status`, as its tile says it) — after when, so it is
 * never said as if it were now. `rest` is what goes sooner: what needs you, which the tile's badge
 * counts, then its kind. A machine's free disk is said between the two (`phone-drawer.js`).
 */
export function placeParts(place, need, now, status = null) {
  const parts = []
  const going = status === null ? [] : status.parts.map((one) => one.text)
  if (place.state === 'live') parts.push(...(status === null ? ['up'] : going))
  else {
    const at = place.asOf === null ? null : Date.parse(place.asOf)
    const ago = at === null || Number.isNaN(at) ? '' : agoSaid(at, now)
    parts.push(place.state === 'stale' ? 'reconnecting' : (place.said ?? 'down'))
    if (ago !== '') parts.push(ago === 'now' ? 'last heard just now' : `last heard ${ago} ago`)
    if (place.projects.length > 0) parts.push(...going)
  }
  const rest = []
  if (need === null) rest.push('cannot count what needs you')
  else if (need > 0) rest.push(`${need} ${need === 1 ? 'needs' : 'need'} you`)
  rest.push(KIND_WORDS[place.kind] ?? place.kind)
  return { parts, rest }
}

/** All of it in one line: a tile's spoken name, and a row's title. */
export function placeLine(place, need, now, status = null) {
  const { parts, rest } = placeParts(place, need, now, status)
  return [...parts, ...rest].join(' · ')
}

/** How many tones the machines are painted in: `skin.ts`' `MACHINE_TONES`, `--m-0`…`--m-7`. */
export const MACHINE_TONE_COUNT = 8

/** A name's place on the wheel of tones, as the window's `hashOf` (`view/rail.ts`): the same every day. */
export function hashOf(name) {
  let hash = 0
  for (const ch of String(name)) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return hash
}

/**
 * Each place's letter and tone, in the rail's order, as the window's
 * `badgesOf` gives them: the name's first letter no place before it has (this
 * machine's, its last word's), and this machine the first tone, every other
 * the one its name falls on, or the next free one.
 */
export function badgesOf(places) {
  const letters = new Set()
  const taken = new Set()
  return places.map((place) => {
    const here = place.id === HERE
    const name = String(place.name ?? '')
    const word = here ? (name.split(' ').at(-1) ?? name) : name
    const candidates = [...word.toUpperCase()].filter((ch) => /[A-Z0-9]/.test(ch))
    const letter = candidates.find((ch) => !letters.has(ch)) ?? candidates[0] ?? '?'
    letters.add(letter)
    const first = here ? 0 : hashOf(name) % MACHINE_TONE_COUNT
    let tone = first
    for (let step = 0; step < MACHINE_TONE_COUNT; step++) {
      const next = (first + step) % MACHINE_TONE_COUNT
      if (!taken.has(next)) {
        tone = next
        break
      }
    }
    taken.add(tone)
    return { letter, tone }
  })
}

/**
 * The edge a tile wears, as the window's `edgeOf`: the most severe of what is
 * on that machine — what waits on you, what failed, what is going — and
 * nothing where nothing is, or where it is not reached.
 */
export function edgeOf(marks, reached = true) {
  if (!reached) return null
  if (marks.includes('needs-you')) return 'need'
  if (marks.includes('failed')) return 'fail'
  if (marks.includes('working')) return 'work'
  return null
}

/** The marks of every agent a place listed. */
const marksAt = (place) => place.projects.flatMap((one) => one.agents.map((agent) => agent.mark))

/**
 * The Inbox's tile, as the window's `inboxFace` draws it: amber while nothing
 * waits on you (`✓`, or `◆` while Tade is deciding something), violet with the
 * count the moment something does — the bright one while any of it is new, a
 * step deeper once all of it was seen.
 *
 * `said` is the tile's name, and it holds the words the tile shows in the
 * order it shows them — `Inbox`, then the count — because a name that
 * reorders what is on screen fails WCAG 2.5.3 (axe's
 * `label-content-name-mismatch`, serious): somebody speaking "click 9 Inbox"
 * reaches nothing.
 */
export function inboxFace({ total, unseen, tade }, groups = null) {
  // What is in it, by kind (`inboxParts`): the line under it, and what its name goes on to say.
  const status = groups === null ? null : inboxParts(inboxCounts(groups))
  const short = groups === null ? null : inboxParts(inboxCounts(groups), TIP_ROOM)
  // Under its tile: one count, in the tone of what it counts.
  const tip = short === null ? null : railText(short)
  const tipTone = short?.parts[0]?.key ?? null
  if (total > 0) {
    const mood = unseen > 0 ? 'new' : 'seen'
    const label = total > 99 ? '99' : String(total)
    const line =
      status === null ? (mood === 'new' ? `${unseen} new` : `${total} seen`) : railText(status)
    const fresh = status !== null && unseen > 0 ? ` · ${unseen} new` : ''
    const said = `Inbox, ${total > 99 ? '99+' : label} waiting · ${line}${fresh}`
    return { mood, label, edge: 'need', line, tip, tipTone, status, said }
  }
  if (tade > 0) {
    const line = status === null ? `${tade} with Tade` : railText(status)
    return {
      mood: 'tade',
      label: '◆',
      edge: 'work',
      line,
      tip,
      tipTone,
      status,
      said: `Inbox · ${line}`,
    }
  }
  const line = status === null ? 'all clear' : railText(status)
  return {
    mood: 'clear',
    label: '✓',
    edge: null,
    line,
    tip,
    tipTone,
    status,
    said: `Inbox · ${line}`,
  }
}

/** What one place's tile says to whoever cannot see it: its name, then its line. */
export const tileSaid = (place, need, now, status = null) =>
  `${place.name} · ${placeLine(place, need, now, status)}`

/** A badge's words: the count, or nothing past 99, where the badge is a dot. */
export const badgeSaid = (need) => (need === null || need <= 0 ? '' : need > 99 ? '' : String(need))

/**
 * The tiles, in the rail's order. This machine's badge is the page's own Inbox
 * count (`hereNeed`), so its tile and its Inbox never disagree; another's is
 * what that place said waits there, unless `needThere` supplies the page's
 * effective projection for it. `hereAgents` is this machine's agents as
 * `{ mark, stalled }` — `mark` `queued` for work the queue holds — or their
 * marks alone.
 */
export function tilesOf(places, chosen, hereNeed, now, hereAgents = [], needThere = null) {
  const all = placesIn(places)
  const badges = badgesOf(all)
  const agents = hereAgents.map((one) => (typeof one === 'string' ? { mark: one } : one))
  const hereMarks = agents.map((one) => one.mark)
  return all.map((place, at) => {
    const here = place.id === HERE
    const need = here ? hereNeed : needThere === null ? place.inbox : needThere(place)
    const badge = badges[at] ?? { letter: '?', tone: 0 }
    const counts = countsOf(place, agents)
    const status = statusOf(counts)
    const heard = here || place.projects.length > 0
    // A Tade Server with nothing to count says what it is, so a server named `tade` is never read
    // as Tade the orchestrator.
    const server = quietServer(place, counts)
    const tip = server ? SERVER_TIP : statusOf(counts, TIP_ROOM)
    return {
      id: place.id,
      name: place.name,
      mono: badge.letter,
      tone: place.state === 'down' ? null : badge.tone,
      edge: edgeOf(here ? hereMarks : marksAt(place), here || place.state === 'live'),
      state: place.state,
      kind: place.kind,
      need,
      on: place.id === chosen,
      line: placeLine(place, need, now, heard ? status : null),
      ...placeParts(place, need, now, heard ? status : null),
      status: heard ? status : null,
      tip: heard || server ? railText(tip) : '',
      // Its tone: what its one count counts, quiet where it is not live (what it last said).
      tipTone: heard && place.state === 'live' ? (tip.parts[0]?.key ?? null) : null,
      said: tileSaid(place, need, now, heard ? status : null),
      // What the press does (`chosenPlace`), for a new tab: that machine's agents.
      href: pathOf({ ...HOME, view: 'agents', machine: place.id }),
    }
  })
}

/** Under a Tade Server's tile where nothing there is going: what it is. */
const SERVER_TIP = { parts: [{ key: null, text: 'server' }], sep: '' }

/** Whether a place is a live Tade Server with nothing running, waiting, failing or queued. */
const quietServer = (place, counts) =>
  place.kind === 'server' &&
  place.state === 'live' &&
  MACHINE_SHOWN.every((key) => counts[key] === 0)

/** What needs you on every place but the chosen one: the pill's count. */
export function elsewhereNeed(tiles) {
  return tiles.reduce((sum, one) => sum + (!one.on && one.need !== null ? one.need : 0), 0)
}

/**
 * The body of a verb carried to another place: its target and `was` as that
 * place said them, its projection `rev`, a key, and `place`. Null where the
 * place has not said enough to act on it — a `was` or a `rev` it never sent.
 */
export function bodyThere(verb, place, agent, key) {
  if (agent.rev === null || place.rev === null) return null
  const every = { place: place.id, task: agent.task, was: agent.rev, key, rev: place.rev }
  if (verb === 'park') return { ...every, parked: !agent.parked }
  if (verb === 'stop') return { ...every, confirm: true }
  return every
}

/**
 * The place ⌘1…⌘9 (or `g` then 1…9) chooses: the rail's `n`th tile, in the
 * rail's order, or null where there is no rail or no such tile. In a browser
 * tab the browser keeps ⌘1…⌘9 for its own tabs; an installed app's window and
 * `g` then a digit reach the page everywhere.
 */
export function nthPlace(places, n) {
  if (!railShown(places) || !Number.isInteger(n) || n < 1 || n > 9) return null
  return placesIn(places)[n - 1]?.id ?? null
}

// ── The nodes ─────────────────────────────────────────────────────────────────

/** One tile: its letter on its tone, its edge, its badge, and its name under it. */
function tileNode(ctx, does = (node) => ctx.choose(node.dataset.place ?? HERE)) {
  const node = el('a', { class: 'rail-tile' })
  const mono = el('span', { class: 'rail-letter', attrs: { 'aria-hidden': 'true' } })
  const badge = el('span', { class: 'rail-badge', attrs: { 'aria-hidden': 'true' } })
  const tip = el('span', { class: 'rail-tip', attrs: { 'aria-hidden': 'true' } })
  const status = el('span', { class: 'rail-status', attrs: { 'aria-hidden': 'true' } })
  into(node, mono, badge, tip, status)
  node.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    does(node)
  })
  return node
}

/**
 * A tile's letter or badge, drawn rather than written (`[data-drawn]::before`):
 * it is a picture of the name, not words of it, and as text it began the words a
 * tile shows with `L` or `9`, which its name must start with (WCAG 2.5.3, axe's
 * `label-content-name-mismatch`): somebody saying "click laptop" reached nothing.
 */
export function drawnIn(node, words) {
  if (node.dataset.drawn !== words) node.dataset.drawn = words
}

/**
 * The line under a tile's name: its one count, in the tone of what it counts
 * (`data-tone`: `running`, `waiting`, …), or a quiet `idle`; nothing where
 * nothing was heard. Quiet too where the place is not live: it is what it last
 * said. Drawn, as the letter is (`drawnIn`): its name already says it whole.
 */
export function statusIn(node, text, tone) {
  drawnIn(node, text)
  node.hidden = text === ''
  const said = tone ?? 'quiet'
  if (node.dataset.tone !== said) node.dataset.tone = said
}

/**
 * The line under a name in a list of machines, a node a part, each with the dot before it: the
 * stylesheet keeps one row and what does not fit goes whole (`.m-words .sub`), while every part
 * stays in the row's own words, which are its name to a screen reader.
 */
export function partsIn(node, parts) {
  while (node.children.length > parts.length) node.lastChild.remove()
  parts.forEach((text, at) => {
    if (node.children[at] === undefined) node.append(el('span', { class: 'line-part' }))
    textIn(node.children[at], at === 0 ? text : ` · ${text}`)
  })
}

/** The class a tile's tone and edge are drawn with. */
const toneClass = (tile) => `tone-${tile.tone === null ? 'off' : tile.tone}`

export function tileIn(node, tile) {
  node.dataset.place = tile.id
  drawnIn(node.firstChild, tile.mono)
  for (const one of [...node.classList])
    if (one.startsWith('tone-') || one.startsWith('edge-')) node.classList.remove(one)
  node.classList.add(toneClass(tile))
  if (tile.edge) node.classList.add(`edge-${tile.edge}`)
  if (node.children[2] !== undefined) textIn(node.children[2], tile.name)
  if (node.children[3] !== undefined) statusIn(node.children[3], tile.tip, tile.tipTone)
  const words = badgeSaid(tile.need)
  const badge = node.children[1]
  drawnIn(badge, words)
  badge.hidden = tile.need === null || tile.need <= 0
  classOn(badge, 'is-dot', words === '' && (tile.need ?? 0) > 0)
  classOn(node, 'on', tile.on)
  classOn(node, 'stale', tile.state === 'stale')
  classOn(node, 'down', tile.state === 'down')
  if (node.getAttribute('href') !== tile.href) node.setAttribute('href', tile.href)
  if (node.getAttribute('aria-label') !== tile.said) node.setAttribute('aria-label', tile.said)
  if (node.title !== tile.said) node.title = tile.said
  if (tile.on) node.setAttribute('aria-current', 'page')
  else node.removeAttribute('aria-current')
}

/**
 * One orchestrator's tile, a small rounded square under its machine: its letter, a dot where
 * something new was said in it, and its name. Its machine's tile over it says what waits there.
 */
function tadeIn(node, one) {
  node.tadeTalk = one
  tileIn(node, { ...one, href: one.href, need: null, state: 'live', edge: null, tip: '' })
  node.classList.add('rail-tade')
  // Its machine's address, never a machine's own tile: nothing counts it as one.
  delete node.dataset.place
  const badge = node.children[1]
  badge.hidden = !one.fresh
  classOn(badge, 'is-dot', one.fresh)
}

/** A machine's only orchestrator, one press from the machine: its conversation (`machineTades`).
 * `first` is what a drawer does before it is opened: close. */
export function talkPress(ctx, first = () => {}) {
  const node = el('a', { class: 'machine-talk' })
  node.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    first()
    ctx.talkOn(node.tadeTalk.place, node.tadeTalk.id)
  })
  return into(node, icon('talk'))
}

/** The press, named by whose it is; none on the machine you are on, or where several are listed. */
export function talkPressIn(node, tile) {
  const talk = tile.talk ?? null
  node.hidden = talk === null
  if (talk === null) return
  node.tadeTalk = talk
  const said = `Talk to ${talk.name} on ${tile.name}`
  if (node.getAttribute('href') !== talk.href) node.setAttribute('href', talk.href)
  if (node.getAttribute('aria-label') !== said) node.setAttribute('aria-label', said)
  if (node.title !== said) node.title = said
}

/**
 * One machine and what belongs to it, one box: its tile, name and state, then the orchestrators
 * that run on it where it has several (`machineTades`). Being chosen is drawn on the box.
 */
function groupNode(ctx) {
  const tades = el('div', {
    class: 'rail-tades',
    attrs: { role: 'group' },
  })
  return into(el('div', { class: 'machine rail-group' }), tileNode(ctx), talkPress(ctx), tades)
}

function groupIn(ctx, node, tile) {
  const [machine, talk, tades] = node.children
  tileIn(machine, tile)
  talkPressIn(talk, tile)
  classOn(node, 'on', tile.on)
  const its = tile.tades ?? []
  tades.hidden = its.length === 0
  tades.setAttribute('aria-label', `Orchestrators on ${tile.name}`)
  keyed(
    tades,
    its,
    (one) => one.id ?? 'own',
    () => tileNode(ctx, (one) => ctx.talkOn(one.tadeTalk.place, one.tadeTalk.id)),
    tadeIn,
  )
}

/** A tile's quiet count, drawn and said only where it is known and not nought. */
function countIn(tile, badge, word, count) {
  const n = count ?? 0
  badge.hidden = n === 0
  textIn(badge, n === 0 ? '' : String(n))
  const named = n === 0 ? word : `${word} ${n}`
  if (tile.getAttribute('aria-label') !== named) tile.setAttribute('aria-label', named)
  if (tile.title !== named) tile.title = named
}

/**
 * The rail, top to bottom: Tade's mark, the Inbox's tile — what waits on you on
 * every machine — Threads, every To-do and Agents, then under a rule each machine, this one first, with its
 * orchestrators in the same box where it has several, which the top bar's tabs choose between too.
 * Extensions and Settings are the foot bar's pair on a desk and the drawer's on a phone. It runs
 * the window's whole height (`frame.css`), as the window's rail does while anything
 * waits or a server is linked.
 */
export function railOf(ctx) {
  const node = el('nav', { class: 'rail', attrs: { 'aria-label': 'Screens and machines' } })
  const brand = el('span', { class: 'rail-brand', attrs: { 'aria-hidden': 'true' } })
  const inbox = el('a', { class: 'rail-tile rail-inbox', attrs: { href: '/' } })
  // The word before the count, with a space between, so the text a name is
  // checked against reads `Inbox 9` as `said` does (`inboxFace`). The tip is
  // placed absolutely, so the order moves nothing on screen.
  const count = el('span', { class: 'rail-letter', attrs: { 'aria-hidden': 'true' } })
  const status = el('span', { class: 'rail-status', attrs: { 'aria-hidden': 'true' } })
  into(
    inbox,
    el('span', { class: 'rail-tip', text: 'Inbox', attrs: { 'aria-hidden': 'true' } }),
    ' ',
    count,
    status,
  )
  inbox.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.inbox()
  })
  // Threads, under the Inbox: on a desk the screens down the right are hidden,
  // so without this tile Threads was reachable only through the drawer.
  const threads = el('a', {
    class: 'rail-tile rail-threads',
    attrs: { href: '/?v=threads', 'aria-label': 'Threads', title: 'Threads' },
  })
  into(threads, icon('hash'), el('span', { class: 'rail-tip', text: 'Threads' }))
  threads.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.screen('threads')
  })
  const todos = el('a', {
    class: 'rail-tile rail-todos',
    attrs: { href: pathOf({ ...HOME, view: 'todos', at: EVERY_TODO }) },
  })
  const open = el('span', { class: 'rail-badge is-quiet' })
  into(todos, icon('todo'), el('span', { class: 'rail-tip', text: 'To-do' }), ' ', open)
  todos.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.screen('todos')
  })
  // Agents too, where they were left: the four places stand together at every size (2 Jan).
  const agents = el('a', { class: 'rail-tile rail-agents' })
  const running = el('span', { class: 'rail-badge is-quiet' })
  into(agents, icon('queue'), el('span', { class: 'rail-tip', text: 'Agents' }), ' ', running)
  agents.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.screen('agents')
  })
  const rule = el('span', { class: 'rail-rule', attrs: { 'aria-hidden': 'true' } })
  const tiles = el('div', { class: 'rail-tiles' })
  into(node, brand, inbox, threads, todos, agents, rule, tiles)
  return {
    node,
    /**
     * The machines' tiles, the Inbox's face (`inboxFace`), and whether each is shown. `todo` is
     * every open to-do, `open` null where how many is not known, and whether that page is shown;
     * `work` the agents: how many run, whether they are shown, and where they were left.
     */
    update(
      tilesNow,
      face = null,
      on = false,
      onThreads = false,
      todo = { open: null, on: false },
      work = { running: null, on: false, href: null },
    ) {
      rule.hidden = tilesNow.length === 0
      classOn(threads, 'on', onThreads)
      if (onThreads) threads.setAttribute('aria-current', 'page')
      else threads.removeAttribute('aria-current')
      classOn(todos, 'on', todo.on)
      if (todo.on) todos.setAttribute('aria-current', 'page')
      else todos.removeAttribute('aria-current')
      countIn(todos, open, 'To-do', todo.open)
      classOn(agents, 'on', work.on)
      if (work.on) agents.setAttribute('aria-current', 'page')
      else agents.removeAttribute('aria-current')
      const href = work.href ?? pathOf({ ...HOME, view: 'agents' })
      if (agents.getAttribute('href') !== href) agents.setAttribute('href', href)
      countIn(agents, running, 'Agents', work.running)
      keyed(
        tiles,
        tilesNow,
        (one) => one.id,
        () => groupNode(ctx),
        (node, tile) => groupIn(ctx, node, tile),
      )
      inbox.hidden = face === null
      if (face === null) return
      textIn(count, face.label)
      statusIn(status, face.tip ?? '', face.tipTone ?? null)
      for (const one of [...inbox.classList])
        if (one.startsWith('mood-') || one.startsWith('edge-')) inbox.classList.remove(one)
      inbox.classList.add(`mood-${face.mood}`)
      if (face.edge) inbox.classList.add(`edge-${face.edge}`)
      classOn(inbox, 'on', on)
      const { said } = face
      if (inbox.getAttribute('aria-label') !== said) inbox.setAttribute('aria-label', said)
      if (inbox.title !== said) inbox.title = said
      if (on) inbox.setAttribute('aria-current', 'page')
      else inbox.removeAttribute('aria-current')
    },
  }
}

/** The words the pill says while the Inbox is shown, which is every machine's (`thereRows`). */
export const ALL_MACHINES = 'All machines'

/**
 * What the pill says: on this machine's Inbox, every machine — its items are
 * already in the list, so nothing is counted as elsewhere; anywhere else, the
 * chosen machine and what needs you on the others.
 */
export function pillSaid(tilesNow, inbox) {
  const on = tilesNow.find((one) => one.on) ?? tilesNow[0]
  if (on === undefined) return null
  const all = inbox && on.id === HERE
  const name = all ? ALL_MACHINES : on.name
  const n = all ? 0 : elsewhereNeed(tilesNow)
  // Spoken beginning with what is shown, the name and its count, so a reader and a voice agree.
  const said = `${name}${n > 0 ? ` ${n} ${n === 1 ? 'needs' : 'need'} you elsewhere` : ''}: choose a machine`
  return { mono: on.mono, name, n, said }
}

/** The phone's machine pill: the chosen machine, and what needs you elsewhere. */
export function pillOf(ctx) {
  const node = el('button', {
    class: 'machine-pill',
    attrs: { type: 'button', 'aria-haspopup': 'dialog' },
  })
  const mono = el('span', { class: 'mono-tile', attrs: { 'aria-hidden': 'true' } })
  const name = el('span', { class: 'pill-name' })
  const elsewhere = el('span', { class: 'else' })
  // A space between the name and its count, so its words read `laptop 9` as its
  // name says them, and never `laptop9` (WCAG 2.5.3). The gap is the pill's own.
  into(node, mono, name, ' ', elsewhere)
  node.addEventListener('click', () => (ctx.openMachines ?? ctx.openSheet)())
  return {
    node,
    /** `inbox`: this machine's Inbox is what is shown, so the pill says every machine. */
    update(tilesNow, inbox = false) {
      const is = pillSaid(tilesNow, inbox)
      node.hidden = tilesNow.length < 2 || is === null
      if (is === null) return
      drawnIn(mono, is.mono)
      textIn(name, is.name)
      textIn(elsewhere, is.n > 0 ? String(is.n) : '')
      elsewhere.hidden = is.n === 0
      if (node.getAttribute('aria-label') !== is.said) node.setAttribute('aria-label', is.said)
    },
  }
}

/**
 * The phone's Machines sheet, read the first time the pill opens it (`rail-sheet.js`): a
 * stand-in until then that keeps the last update, so it opens drawn. Its node is a
 * `<dialog>` from the start, so it is placed in the page and closed like any other sheet.
 */
export function sheetLater(ctx) {
  const node = el('dialog', { class: 'over places-sheet', attrs: { 'aria-label': 'Machines' } })
  node.hidden = true
  let real = null
  let last = null
  const read = () =>
    (real ??= import('./rail-sheet.js').then(({ sheetOf }) => {
      const made = sheetOf(ctx)
      node.replaceWith(made.node)
      stand.node = made.node
      if (last !== null) made.update(...last)
      return made
    }))
  const stand = {
    node,
    open() {
      read().then(
        (made) => made.open(),
        (err) => ctx.announce(`The machines could not be shown (${err?.message ?? err}).`),
      )
    },
    close() {
      real?.then((made) => made.close())
    },
    update(...args) {
      last = args
      real?.then((made) => made.update(...args))
    },
  }
  return stand
}
