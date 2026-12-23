// The machine rail (`places.ts`): this machine, then each Tade Server it is
// linked to, as the window's machine tabs list them. On a wide screen a column
// of tiles at the far left; on a phone a machine pill at the top and a sheet.
//
// **Everything else on the page is the chosen machine's.** This machine is the
// Desk as it always was; another place is its own screen of its projects and
// agents, pressed through the same verbs with `place` on the body — the machine
// that holds the agents decides (`acted.ts`). Nothing of another place is drawn
// but its tile, its badge and its state, until it is chosen.
//
// **One place is no rail**: a person with no linked Tade Server sees the Desk
// exactly as it was. Which place is chosen is in the address (`?m=`), so a
// reload and the back button land where you were.
//
// The rules are pure (`test/desk-rail.test.ts`); the four nodes are below them.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { inboxCounts, inboxParts, machineCounts, machineParts, railText } from '../rail-said.js'
import { deliver } from './acts.js'
import { groupOf, MARK_WORDS, rowMark } from './folds.js'
import { inboxGroupOf, needCount, thereRows } from './inbox.js'
import { button, markIn, markOf, sheetGestures, sureButton } from './make.js'
import { agoSaid } from './words.js'

/** This machine's id on the rail: `places.ts`' `HERE`. */
export const HERE = 'here'

/** The rail's places: the snapshot's, or this machine alone from a Tade that sends none. */
export function placesIn(places) {
  return Array.isArray(places) && places.length > 0 ? places : []
}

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
 * How a place stands, after its name: kind, what is going on there (`status`,
 * as its tile says it), how its link stands where it is not live — what is
 * said is then what it last said — and what needs you there.
 */
export function placeLine(place, need, now, status = null) {
  const parts = [KIND_WORDS[place.kind] ?? place.kind]
  if (place.state === 'live') parts.push(status === null ? 'up' : railText(status))
  else {
    const at = place.asOf === null ? null : Date.parse(place.asOf)
    const ago = at === null || Number.isNaN(at) ? '' : agoSaid(at, now)
    const heard =
      ago === '' ? '' : ago === 'now' ? ', last heard just now' : `, last heard ${ago} ago`
    parts.push(`${place.state === 'stale' ? 'reconnecting' : (place.said ?? 'down')}${heard}`)
    // What it last said, after when it said it: never as if it were now.
    if (status !== null && place.projects.length > 0) parts.push(railText(status))
  }
  if (need === null) parts.push('cannot count what needs you')
  else if (need > 0) parts.push(`${need} ${need === 1 ? 'needs' : 'need'} you`)
  return parts.join(' · ')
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
 * what that place said waits there. `hereAgents` is this machine's agents as
 * `{ mark, stalled }` — `mark` `queued` for work the queue holds — or their
 * marks alone.
 */
export function tilesOf(places, chosen, hereNeed, now, hereAgents = []) {
  const all = placesIn(places)
  const badges = badgesOf(all)
  const agents = hereAgents.map((one) => (typeof one === 'string' ? { mark: one } : one))
  const hereMarks = agents.map((one) => one.mark)
  return all.map((place, at) => {
    const here = place.id === HERE
    const need = here ? hereNeed : place.inbox
    const badge = badges[at] ?? { letter: '?', tone: 0 }
    const counts = countsOf(place, agents)
    const status = statusOf(counts)
    const heard = here || place.projects.length > 0
    const tip = statusOf(counts, TIP_ROOM)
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
      status: heard ? status : null,
      tip: heard ? railText(tip) : '',
      // Its tone: what its one count counts, quiet where it is not live (what it last said).
      tipTone: heard && place.state === 'live' ? (tip.parts[0]?.key ?? null) : null,
      said: tileSaid(place, need, now, heard ? status : null),
      href: placePath(place.id),
    }
  })
}

/** What needs you on every place but the chosen one: the pill's count. */
export function elsewhereNeed(tiles) {
  return tiles.reduce((sum, one) => sum + (!one.on && one.need !== null ? one.need : 0), 0)
}

/** The presses an agent at another place offers, in order, as that place said it may be asked. */
const PRESSES = ['start', 'park', 'stop']

/** The presses one agent there offers: each a verb its place said may be asked now. */
export function pressesThere(agent) {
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
    sure: verb === 'stop',
  }))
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
 * A place's projects with the agents it listed, as the screen draws them: what
 * needs you first. `selected` is the address's project and task, marked on the
 * section and row so an agent opened from the Inbox is the one stood on.
 */
export function placeView(place, now, selected = null) {
  const ORDER = ['need', 'fail', 'work', 'idle', 'queue', 'review', 'done', 'off']
  return place.projects
    .map((project) => {
      const chosen = selected?.project === project.name
      return {
        key: project.name,
        name: project.title ?? project.name,
        selected: chosen,
        rows: project.agents
          .map((agent) => {
            const group = groupOf({
              mark: agent.mark,
              state: agent.queued ? 'queued' : '',
              parked: agent.parked,
            })
            const at = agent.movedAt === null ? null : Date.parse(agent.movedAt)
            return {
              key: agent.task,
              agent,
              group,
              name: agent.title ?? agent.task.slice(agent.task.indexOf('/') + 1),
              what: agent.reason,
              ago: at === null || Number.isNaN(at) ? '' : agoSaid(at, now),
              presses: pressesThere(agent),
              selected: chosen && selected?.task === agent.task,
            }
          })
          .sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group)),
      }
    })
    .filter((project) => project.rows.length > 0)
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

/** Where a result in ⌘K is, with the machine it is on in front: Tab's results say which machine. */
export function whereOn(machine, where) {
  const at = where ?? ''
  if (machine === '') return at
  return at === '' ? machine : `${machine} · ${at}`
}

/**
 * ⌘K's acts on other places: each agent's presses there, as its place said it
 * may be asked, and where each is with the machine first. The chosen place's
 * alone, or with `every` (Tab in ⌘K) every place's but this machine's.
 */
export function actsThere(places, chosen, every) {
  return placesIn(places)
    .filter((place) => place.id !== HERE && (every || place.id === chosen))
    .flatMap((place) =>
      place.projects.flatMap((project) =>
        project.agents.flatMap((agent) =>
          pressesThere(agent).map((one) => ({
            key: `there:${place.id}:${agent.task}:${one.verb}`,
            name: `${one.word}: ${agent.title ?? agent.task.slice(agent.task.indexOf('/') + 1)}`,
            said: agent.reason,
            where: whereOn(place.name, project.title ?? project.name),
            group: 'Do',
            place: place.id,
            task: agent.task,
            verb: one.verb,
            word: one.word,
            sure: one.sure,
          })),
        ),
      ),
    )
}

// ── The nodes ─────────────────────────────────────────────────────────────────

/**
 * Press a verb on one agent at another place, from its screen or from ⌘K:
 * the sentence that says what came of it, never nothing.
 */
export async function pressThere(ctx, place, task, verb) {
  const agent = place?.projects.flatMap((one) => one.agents).find((one) => one.task === task)
  if (place === undefined || agent === undefined)
    return `${place?.name ?? 'That machine'} no longer lists ${task}.`
  const body = bodyThere(verb, place, agent, keyOf())
  if (body === null) return `${place.name} has not said enough about ${task} to act on it yet.`
  if (verb === 'start' && place.kind === 'server') {
    if (agent.startSizes) {
      const { sizeForThere } = await import('./start-size.js')
      const picked = await sizeForThere(agent.startSizes)
      if (picked.cancelled) return ''
      if (picked.size) body.size = picked.size
    }
    if (agent.queued && agent.can.includes('queue'))
      return (await deliver(ctx, 'queue', { ...body, change: 'start' })).said
  }
  return (await deliver(ctx, verb, body)).said
}

/** One tile: its letter on its tone, its edge, its badge, and its name under it. */
function tileNode(ctx) {
  const node = el('a', { class: 'rail-tile' })
  const mono = el('span', { class: 'rail-letter', attrs: { 'aria-hidden': 'true' } })
  const badge = el('span', { class: 'rail-badge', attrs: { 'aria-hidden': 'true' } })
  const tip = el('span', { class: 'rail-tip', attrs: { 'aria-hidden': 'true' } })
  const status = el('span', { class: 'rail-status', attrs: { 'aria-hidden': 'true' } })
  into(node, mono, badge, tip, status)
  node.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.choose(node.dataset.place ?? HERE)
  })
  return node
}

/**
 * A tile's letter or badge, drawn rather than written (`[data-drawn]::before`):
 * it is a picture of the name, not words of it, and as text it began the words a
 * tile shows with `L` or `9`, which its name must start with (WCAG 2.5.3, axe's
 * `label-content-name-mismatch`): somebody saying "click laptop" reached nothing.
 */
function drawnIn(node, words) {
  if (node.dataset.drawn !== words) node.dataset.drawn = words
}

/**
 * The line under a tile's name: its one count, in the tone of what it counts
 * (`data-tone`: `running`, `waiting`, …), or a quiet `idle`; nothing where
 * nothing was heard. Quiet too where the place is not live: it is what it last
 * said. Drawn, as the letter is (`drawnIn`): its name already says it whole.
 */
function statusIn(node, text, tone) {
  drawnIn(node, text)
  node.hidden = text === ''
  const said = tone ?? 'quiet'
  if (node.dataset.tone !== said) node.dataset.tone = said
}

/** The class a tile's tone and edge are drawn with. */
const toneClass = (tile) => `tone-${tile.tone === null ? 'off' : tile.tone}`

function tileIn(node, tile) {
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
 * The rail: Tade's mark, the Inbox's tile — what waits on you on every machine —
 * then under a rule each machine, this one first. Always there on a wide
 * screen, as the window's rail is while anything waits or a server is linked.
 */
export function railOf(ctx) {
  const node = el('nav', { class: 'rail', attrs: { 'aria-label': 'Inbox and machines' } })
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
  const rule = el('span', { class: 'rail-rule', attrs: { 'aria-hidden': 'true' } })
  const tiles = el('div', { class: 'rail-tiles' })
  into(node, brand, inbox, rule, tiles)
  return {
    node,
    /** The machines' tiles, and the Inbox's face (`inboxFace`) with whether it is the one shown. */
    update(tilesNow, face = null, on = false) {
      keyed(
        tiles,
        tilesNow,
        (one) => one.id,
        () => tileNode(ctx),
        tileIn,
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
 * The Inbox face the sheet draws, from the same rows and waiting fold as the
 * rail. Keeping the projection here means the sheet has no second count rule
 * and needs no extra wiring in the page's boot module.
 */
export function sheetFace(ctx) {
  const store = ctx.store?.() ?? {}
  const places = placesIn(store.places)
  const rows = [...(ctx.rows?.() ?? []), ...thereRows(places, (key) => key, monogramOf)]
  const total = needCount(rows)
  const waiting = Array.isArray(store.inbox?.waiting) ? store.inbox.waiting : null
  const people = (waiting ?? []).filter((one) => one.owner === 'person')
  const unseen =
    waiting === null
      ? total
      : people.filter((one) => !one.seen).length + Math.max(0, total - people.length)
  const tade = (waiting ?? []).filter((one) => one.owner === 'orchestrator').length
  const groups = rows.map((row) => ({ group: inboxGroupOf(row) })).filter((one) => one.group)
  return inboxFace({ total, unseen: Math.min(total, unseen), tade }, groups)
}

/** Whether the sheet's Inbox row is the screen already on show. */
export function sheetOnInbox(ctx) {
  const places = placesIn(ctx.store?.()?.places)
  return (
    ctx.place?.().view === 'you' && chosenOf(globalThis.location?.search ?? '', places) === HERE
  )
}

/** The phone's sheet: the Inbox first, then the rail's machines, one row each. */
export function sheetOf(ctx) {
  const node = el('dialog', {
    class: 'over places-sheet',
    attrs: { 'aria-label': 'Machines' },
  })
  const head = el('h2', { text: 'Machines' })
  const inboxRow = el('a', { class: 'm-row inbox-row', attrs: { href: '/' } })
  const inboxTile = el('span', { class: 'rail-tile rail-inbox', attrs: { 'aria-hidden': 'true' } })
  const inboxCount = el('span', { class: 'rail-letter' })
  const inboxStatus = el('span', { class: 'rail-status' })
  into(inboxTile, el('span', { class: 'rail-tip', text: 'Inbox' }), ' ', inboxCount, inboxStatus)
  const inboxWords = el('span', { class: 'm-words' })
  into(inboxWords, el('b', { text: 'Inbox' }), el('span', { class: 'sub' }))
  into(inboxRow, inboxTile, inboxWords)
  const rows = el('div', { class: 'm-rows' })
  into(node, head, inboxRow, rows)
  node.hidden = true
  inboxRow.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.closeSheet()
    ctx.inbox()
  })
  sheetGestures(node, () => ctx.closeSheet())
  node.addEventListener('close', () => {
    if (!node.open) node.hidden = true
  })

  function inboxIn(face, on) {
    inboxRow.hidden = face === null
    if (face === null) return
    drawnIn(inboxCount, face.label)
    statusIn(inboxStatus, face.tip ?? '', face.tipTone ?? null)
    for (const one of [...inboxTile.classList])
      if (one.startsWith('mood-') || one.startsWith('edge-')) inboxTile.classList.remove(one)
    inboxTile.classList.add(`mood-${face.mood}`)
    if (face.edge) inboxTile.classList.add(`edge-${face.edge}`)
    textIn(inboxWords.lastChild, face.line)
    classOn(inboxRow, 'on', on)
    if (inboxRow.getAttribute('aria-label') !== face.said)
      inboxRow.setAttribute('aria-label', face.said)
    if (inboxRow.title !== face.said) inboxRow.title = face.said
    if (on) inboxRow.setAttribute('aria-current', 'page')
    else inboxRow.removeAttribute('aria-current')
  }

  return {
    node,
    open() {
      node.hidden = false
      if (!node.open) node.showModal()
      ;(node.querySelector('.m-row.on') ?? rows.querySelector('.m-row'))?.focus()
    },
    close() {
      if (node.open) node.close()
      node.hidden = true
    },
    update(tilesNow, face = undefined, onInbox = undefined) {
      keyed(
        rows,
        tilesNow,
        (one) => one.id,
        () => {
          const row = el('a', { class: 'm-row' })
          const tile = el('span', { class: 'rail-tile', attrs: { 'aria-hidden': 'true' } })
          into(tile, el('span'), el('span', { class: 'rail-badge' }))
          const words = el('span', { class: 'm-words' })
          into(words, el('b'), el('span', { class: 'sub' }))
          into(row, tile, words)
          row.addEventListener('click', (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            ctx.closeSheet()
            ctx.choose(row.dataset.place ?? HERE)
          })
          return row
        },
        (row, one) => {
          row.dataset.place = one.id
          const [tile, words] = row.children
          tileIn(tile, one)
          tile.removeAttribute('href')
          tile.removeAttribute('title')
          tile.removeAttribute('aria-label')
          textIn(words.firstChild, one.name)
          textIn(words.lastChild, one.line)
          classOn(row, 'on', one.on)
          if (row.getAttribute('href') !== one.href) row.setAttribute('href', one.href)
          if (one.on) row.setAttribute('aria-current', 'page')
          else row.removeAttribute('aria-current')
        },
      )
      inboxIn(
        face === undefined ? sheetFace(ctx) : face,
        onInbox === undefined ? sheetOnInbox(ctx) : onInbox,
      )
    },
  }
}

/**
 * Another place's screen: its name and how it stands, then its projects with
 * the agents it listed, each with the presses its place said it may be asked.
 * What came of a press is said under the press that made it.
 */
export function placeScreenOf(ctx) {
  const node = el('main', { class: 'place-screen', attrs: { 'aria-labelledby': 'place-name' } })
  const head = el('header', { class: 'place-head' })
  const title = el('h1', { attrs: { id: 'place-name' } })
  const line = el('p', { class: 'quiet' })
  into(head, title, line)
  const said = el('p', { class: 'place-said', attrs: { role: 'status' } })
  const none = el('p', { class: 'empty' })
  const projects = el('div', { class: 'place-projects' })
  into(node, head, said, none, projects)
  node.hidden = true
  let drawn = null
  let selectedKey = ''

  async function pressOn(verb, key) {
    if (drawn === null) return
    textIn(said, await pressThere(ctx, drawn.place, key, verb))
  }

  return {
    node,
    /** Its heading, where the phone's pill goes while it is shown. */
    head,
    /** `{ place, tile, now, selected }`: the chosen place, tile and address. */
    update(view) {
      drawn = view
      const { place, tile, now, selected } = view
      const nextKey = `${selected?.project ?? ''}\0${selected?.task ?? ''}`
      const moved = nextKey !== selectedKey
      selectedKey = nextKey
      textIn(title, place.name)
      textIn(line, tile.line)
      const sections = placeView(place, now, selected)
      none.hidden = sections.length > 0
      textIn(
        none,
        place.projects.length === 0 && place.state !== 'live'
          ? `Nothing heard from ${place.name} yet.`
          : `Nothing is running on ${place.name}, and nothing there needs you.`,
      )
      keyed(
        projects,
        sections,
        (one) => one.key,
        () => {
          const sec = el('section', { class: 'sec place-project' })
          into(sec, el('h2', { class: 'grp-word' }), el('ol', { class: 'grp-rows' }))
          return sec
        },
        (sec, section) => {
          textIn(sec.firstChild, section.name)
          classOn(sec, 'on', section.selected)
          keyed(
            sec.lastChild,
            section.rows,
            (row) => row.key,
            () => {
              const item = el('li', { class: 'place-row' })
              const first = el('span', { class: 'row-1' })
              into(first, el('b'), el('span', { class: 't' }))
              into(
                item,
                markOf('off'),
                first,
                el('span', { class: 's' }),
                el('div', { class: 'presses' }),
              )
              return item
            },
            (item, row) => {
              const [mark, first, what, presses] = item.children
              classOn(item, 'on', row.selected)
              if (row.selected) item.setAttribute('aria-current', 'true')
              else item.removeAttribute('aria-current')
              if (row.selected && moved) item.scrollIntoView?.({ block: 'nearest' })
              markIn(mark, rowMark(row))
              textIn(first.firstChild, row.name)
              textIn(first.lastChild, row.ago)
              textIn(what, row.what === MARK_WORDS[row.group] ? '' : row.what)
              const words = row.presses.map((one) => one.word).join('|')
              if (presses.dataset.words === words) return
              presses.dataset.words = words
              presses.replaceChildren(
                ...row.presses.map((one) =>
                  one.sure
                    ? sureButton(one.word, () => void pressOn(one.verb, row.key), { kind: 'quiet' })
                    : button(one.word, {
                        kind: 'quiet',
                        does: () => void pressOn(one.verb, row.key),
                      }),
                ),
              )
            },
          )
        },
      )
    },
    rest() {
      drawn = null
      selectedKey = ''
      textIn(said, '')
    },
  }
}
