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
import { footOn } from './phone-drawer.js'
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
    // A Tade Server with nothing to count says what it is, so a server named `tade` is never read
    // as Tade the orchestrator, whose tile is round and at the rail's foot (`rail.css`).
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
      status: heard ? status : null,
      tip: heard || server ? railText(tip) : '',
      // Its tone: what its one count counts, quiet where it is not live (what it last said).
      tipTone: heard && place.state === 'live' ? (tip.parts[0]?.key ?? null) : null,
      said: tileSaid(place, need, now, heard ? status : null),
      href: placePath(place.id),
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

/** One orchestrator's tile: a machine's, with a dot for something new said in it. */
function tadeIn(node, one, on) {
  node.tadeTalk = one.id
  tileIn(node, { ...one, href: '/?v=tade', need: null, on })
  node.classList.add('rail-tade')
  node.children[1].hidden = !one.fresh
  classOn(node.children[1], 'is-dot', one.fresh)
}

/** Where this device keeps whether the orchestrators are folded on the rail. */
const TADES_FOLDED_KEY = 'tade.next.tades-folded'

/** Whether this device folded them; open where it keeps nothing. */
export function tadesFolded() {
  try {
    return globalThis.localStorage?.getItem(TADES_FOLDED_KEY) === 'true'
  } catch {
    // A private window keeps nothing: they start open.
    return false
  }
}

function keepFolded(on) {
  try {
    globalThis.localStorage?.setItem(TADES_FOLDED_KEY, String(on))
  } catch {
    // Not kept: it holds until the page closes.
  }
}

/**
 * The one mark a folded group keeps: the most urgent of what its orchestrators say —
 * something waiting, then one thinking, then something new said — none where all are quiet.
 */
export function tadesMark(tades) {
  if (tades.some((one) => one.tipTone === 'waiting' || one.tipTone === 'failing')) return 'need'
  if (tades.some((one) => one.busy)) return 'work'
  if (tades.some((one) => one.fresh)) return 'new'
  return null
}

const MARK_SAID = { need: 'something waiting', work: 'thinking', new: 'something new' }

/**
 * The rail, top to bottom: Tade's mark, the Inbox's tile — what waits on you on
 * every machine — Threads, under a rule each machine, this one first, and at its
 * foot the orchestrators, folded or open as this device left them, then ▦
 * Extensions and ≡ Settings, the same marks the foot bar and the TUI wear. It
 * runs the window's whole height (`frame.css`), as the window's rail does while
 * anything waits or a server is linked.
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
  const rule = el('span', { class: 'rail-rule', attrs: { 'aria-hidden': 'true' } })
  const tiles = el('div', { class: 'rail-tiles' })
  // The orchestrators, under the machines at the rail's foot, on every screen and whichever
  // project is open (`talks.js`'s `tadesOf`): a press on their word folds them to one mark.
  const crew = el('div', {
    class: 'rail-tades',
    attrs: { role: 'group', 'aria-label': 'Orchestrators' },
  })
  const over = el('span', { class: 'rail-rule', attrs: { 'aria-hidden': 'true' } })
  const fold = el('button', {
    class: 'rail-word',
    attrs: { type: 'button', 'aria-expanded': 'true' },
  })
  const mark = el('i', { class: 'rail-mark', attrs: { 'aria-hidden': 'true' } })
  into(fold, icon('chevron'), el('span', { text: 'Tades' }), mark)
  const tades = el('div', { class: 'rail-tiles' })
  into(crew, over, fold, tades)
  let folded = tadesFolded()
  let last = null
  fold.addEventListener('click', () => {
    folded = !folded
    keepFolded(folded)
    if (last !== null) drawTades(last)
  })
  function drawTades(talks) {
    last = talks
    crew.hidden = talks.tades.length === 0
    classOn(crew, 'folded', folded)
    tades.hidden = folded
    fold.setAttribute('aria-expanded', String(!folded))
    const urgent = folded ? tadesMark(talks.tades) : null
    mark.hidden = urgent === null
    if (mark.dataset.tone !== (urgent ?? '')) mark.dataset.tone = urgent ?? ''
    // The words shown first (WCAG 2.5.3), then what pressing it does.
    const said = `Tades${urgent === null ? '' : `, ${MARK_SAID[urgent]}`}: ${folded ? 'show' : 'fold'} the orchestrators`
    if (fold.getAttribute('aria-label') !== said) fold.setAttribute('aria-label', said)
    keyed(
      tades,
      talks.tades,
      (one) => one.id ?? 'own',
      () => tileNode(ctx, (tile) => ctx.talkWith(tile.tadeTalk)),
      (tile, one) => tadeIn(tile, one, talks.on && one.on),
    )
  }
  // The window's own two pages at the very foot, beside the orchestrators rather
  // than among the machines. Their marks are the TUI's ▦ and ≡, drawn by the
  // sprite so no browser needs a fallback font. No title: nothing pops up here.
  const pages = el('div', {
    class: 'rail-pages',
    attrs: { role: 'group', 'aria-label': 'Extensions and Settings' },
  })
  const pageLinks = ['extensions', 'settings'].map((view) => {
    const word = view === 'extensions' ? 'Extensions' : 'Settings'
    const link = el('a', {
      class: `rail-page rail-${view}`,
      attrs: { href: `/?v=${view}`, 'aria-label': word },
    })
    link.append(icon(view))
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      ctx.screen(view)
    })
    return { view, link }
  })
  into(pages, ...pageLinks.map((one) => one.link))
  into(node, brand, inbox, threads, rule, tiles, crew, pages)
  return {
    node,
    /**
     * The machines' tiles, the Inbox's face (`inboxFace`) with whether it is
     * the one shown, whether Threads is, and the orchestrators with whether
     * one's conversation is.
     */
    update(
      tilesNow,
      face = null,
      on = false,
      onThreads = false,
      talks = { tades: [], on: false },
      view = '',
    ) {
      drawTades(talks)
      rule.hidden = tilesNow.length === 0
      for (const one of pageLinks) {
        const lit = footOn(one.view, view)
        classOn(one.link, 'on', lit)
        if (lit) one.link.setAttribute('aria-current', 'page')
        else one.link.removeAttribute('aria-current')
      }
      classOn(threads, 'on', onThreads)
      if (onThreads) threads.setAttribute('aria-current', 'page')
      else threads.removeAttribute('aria-current')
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
