// The orchestrators to choose between (`src/talks.ts`), where the machine has several: each is a
// conversation of its own, with its own lines, box and messages waiting to go (`talk.js`), and one
// of them is in front. With one there is no list here; the top bar still draws its one tab.
//
// The one in front follows the project that is opened. Another than Tade's is read on a stream of
// its own (`?o=`) while it is in front; Tade's is on the page's own, as it always was.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { MACHINE_SHOWN } from '../rail-said.js'
import { emptyStore, talkOf } from '../store.js'
import { sayTo } from './hand.js'
import { markIn, markOf } from './make.js'
import { sheetRead } from './pane-later.js'
import { badgesOf, countsOf, HERE, hereAgentsOf, statusOf, TIP_ROOM } from './rail.js'
import { compactTalk, panelHere, talkScreen } from './talk.js'

/** The orchestrators as this machine last said them; none where there is one. */
export const talksOf = (store) => store.you?.talks ?? []

/** Whose a project is: the orchestrator that lists it, by its id, and Tade's where none does. */
export function talkOfProject(talks, project) {
  return talks.find((one) => one.id !== null && one.projects.includes(project))?.id ?? null
}

/** The rows that are one orchestrator's: every one of them where there is only one. */
export const rowsOfTalk = (rows, talks, id) =>
  talks.length === 0 ? rows : rows.filter((row) => talkOfProject(talks, row.project) === id)

/** Under an orchestrator's name: its count where it is not the machine's, else its state. */
export function tadeTip(counts, whole, busy) {
  const part = statusOf(counts, TIP_ROOM).parts[0]
  const same = MACHINE_SHOWN.every((key) => counts[key] === whole[key])
  if (!same && MACHINE_SHOWN.includes(part.key)) return part
  if (busy) return { key: 'running', text: 'thinking' }
  if (counts.waiting > 0) return { key: 'waiting', text: 'waiting' }
  return { key: null, text: 'idle' }
}

/** Every orchestrator as the navbar names it, and the machine it runs on. */
export function tadesOf(shown, rows, busy = false, machine = 'this machine') {
  const all =
    shown.length > 0
      ? shown
      : [{ id: null, name: 'Tade', busy, on: true, fresh: false, projects: [] }]
  const badges = badgesOf(all.map((one) => ({ id: `talk:${one.id ?? ''}`, name: one.name })))
  const whole = countsOf({ id: HERE }, hereAgentsOf(rows))
  return all.map((one, at) => {
    const counts = countsOf({ id: HERE }, hereAgentsOf(rowsOfTalk(rows, shown, one.id)))
    const tip = tadeTip(counts, whole, one.busy)
    const said = `${one.name} ${tip.text}, orchestrator on ${machine}${one.fresh ? ', something new' : ''}`
    return {
      ...one,
      ...badges[at],
      mono: badges[at].letter,
      tip: tip.text,
      tipTone: tip.key,
      running: counts.running,
      waiting: counts.waiting,
      said,
    }
  })
}

/**
 * The machines' tiles, each with what the rail and the drawer say of its orchestrators: this
 * machine's own, and the one a Tade Server has for whoever is linked to it. `chosen` is the
 * machine the conversation is of.
 *
 * Counted for each machine: `tades` lists them only where there are several to choose between, as
 * one alone is the machine said twice (Amir, 1 Jan). One alone is `talk` instead, a press on the
 * machine itself, so another machine's conversation is no further than it was in the list; the
 * machine you are on has none, since the page's own Tade is that conversation. `on` is where the
 * conversation is in front: in the panel, or on the page Tade has where there is no panel.
 */
export function machineTades(tiles, tades, chosen, on) {
  return tiles.map((tile) => {
    const here = tile.id === HERE
    const [server] = badgesOf([{ id: 'talk:', name: 'Tade' }])
    const its = here
      ? tades
      : tile.kind === 'server'
        ? [
            {
              ...server,
              id: null,
              name: 'Tade',
              mono: server.letter,
              fresh: false,
              on: true,
              said: `Tade, orchestrator on ${tile.name}`,
            },
          ]
        : []
    const all = its.map((one) => ({
      ...one,
      place: tile.id,
      on: on && chosen === tile.id && one.on,
      href: here ? '/?v=tade' : `/?m=${encodeURIComponent(tile.id)}&v=tade`,
    }))
    return {
      ...tile,
      tades: all.length > 1 ? all : [],
      talk: all.length === 1 && chosen !== tile.id ? all[0] : null,
    }
  })
}

/**
 * The orchestrator tabs at the head of the conversation, as the window's `orchestrator` row: one
 * per orchestrator while a desk or tablet panel is docked or folded, and only the chosen one on its
 * whole page, where the top bar is the switcher, and in a compact layout. Each has a mark for what
 * it is doing (turning while it thinks, `!` while something of its waits) and how many wait only
 * where any do — never a 0. The top bar chooses through the same `pick`, and the rail and the drawer
 * have each one under the machine it runs on (`machineTades`).
 */
export function tabsOf(pick) {
  const node = el('div', {
    class: 'talk-tabs',
    attrs: { role: 'tablist', 'aria-label': 'Orchestrators' },
  })
  return {
    node,
    update(tades) {
      keyed(
        node,
        tades,
        (one) => one.id ?? 'own',
        () => {
          const tab = el('button', { class: 'talk-tab-h', attrs: { type: 'button', role: 'tab' } })
          tab.addEventListener('click', () => pick(tab.dataset.id === '' ? null : tab.dataset.id))
          return into(tab, into(el('span'), markOf('idle'), el('span'), el('b')))
        },
        (tab, one) => {
          tab.dataset.id = one.id ?? ''
          const [mark, name, n] = tab.firstChild.children
          markIn(mark, one.busy ? 'work' : one.waiting > 0 ? 'need' : 'idle')
          textIn(name, one.name)
          textIn(n, one.waiting > 0 ? String(one.waiting) : '')
          classOn(tab, 'on', one.on)
          classOn(tab, 'fresh', one.fresh)
          tab.setAttribute('aria-selected', String(one.on))
          const said = `${one.name}${one.waiting > 0 ? ` ${one.waiting}` : ''}, ${one.busy ? 'thinking' : one.waiting > 0 ? 'waiting' : 'idle'}${one.fresh ? ', something new' : ''}`
          if (tab.title !== said) tab.title = said
        },
      )
    },
  }
}

/** Whether something was said in one since it was looked at here, `seen` being when each was. */
export function isNew(one, seen, on) {
  if (on || one.last === null) return false
  const at = seen.get(one.id)
  return at === undefined ? one.fresh === true : one.last > at
}

/**
 * `deps`: `held` the page's stores, and `follow(store, on)`, a stream into one of them.
 * The page has the node of whichever is in front (`front().node`), and no other.
 */
export function talksIn(ctx, deps) {
  const own = talkScreen(ctx, { id: null })
  const others = new Map()
  /** Which is in front, and whose project last moved it. */
  let chosen = null
  let project
  const seen = new Map()
  /** The terminals beside it, on a desk (`shell-beside.js`): one of them may be in front. */
  let beside = null

  /** The tabs at its head: a press puts that one in front without moving the page behind, and a
   * folded line comes back with it. */
  const tabs = tabsOf(pick)

  function pick(id) {
    // Where the one terminal rule leaves only its line, a tab opens that one's page; where the
    // terminals are beside it, the choice stays in front and a folded line comes back with it.
    if (compactTalk()) return ctx.talkWith(id)
    api.choose(id)
    front().toFoot()
    if (document.body.classList.contains('tade-folded')) ctx.foldTade()
    ctx.paint()
  }

  const front = () => others.get(chosen)?.screen ?? own
  const listed = () => talksOf(deps.held.own)

  function made(id) {
    const found = others.get(id)
    if (found !== undefined) return found
    const store = emptyStore()
    const name = () => listed().find((one) => one.id === id)?.name ?? 'Tade'
    const mine = {
      ...ctx,
      store: () => store,
      ask: (method, path, body, signal) =>
        ctx.ask(method, ...askedOf(id, method, path, body), signal),
    }
    const one = { store, screen: talkScreen(mine, { id, name }), link: null }
    one.screen.restore()
    others.set(id, one)
    return one
  }

  /** Follow the one in front, and only it: a stream is held open for nothing nobody reads. */
  function followed() {
    for (const [id, one] of others) {
      if (id === chosen) {
        if (one.link !== null) continue
        one.link = deps.follow(one.store, { talk: id })
        one.link.open()
      } else {
        one.link?.close()
        one.link = null
      }
    }
  }

  function choose(id) {
    if (id === chosen) return
    const next = id === null ? own : made(id).screen
    front().node.replaceWith(next.node)
    chosen = id
    followed()
    ctx.paint()
  }

  const api = {
    /** Pressed by name: it stays in front until another project is opened. */
    choose(id) {
      beside?.leave()
      project = ctx.place().project ?? project
      choose(id)
    },
    pick,
    beside(one) {
      beside = one
    },
    chosen: () => chosen,
    front,
    /** What the panel is moved by, and what moves it (`dock.js`): the one in front's. */
    get head() {
      return front().head
    },
    through: (does) => front().through(does),
    /** The one in front at its newest line: it was opened by somebody's press. */
    toFoot: () => front().toFoot(),
    /** Whose it is, by the project; Tade's where the machine has one. */
    of: (name) => (name === null || name === '' ? null : talkOfProject(listed(), name)),
    /** The conversation words about a project go to, in front. */
    opened(name) {
      choose(api.of(name))
      return front()
    },
    /** Whether a store is this machine's own, whose orchestrators these are. */
    here: (store) => store === deps.held.own,
    /** The store the conversation in front is in, where `store` is the machine's drawn. */
    store: (store) => (chosen === null ? store : others.get(chosen).store),
    /** For the lists: `{ id, name, on, busy, fresh, projects }` each, none where there is one. */
    shown: () =>
      listed().map((one) => ({
        id: one.id,
        name: one.name,
        busy: one.busy,
        on: one.id === chosen,
        fresh: isNew(one, seen, false),
        projects: one.projects,
      })),
    /** `open` is the row in the pane, whose project counts where none is chosen. */
    update(view) {
      const about = ctx.place().project ?? view.open?.project
      const talks = listed()
      // On its own screen, or in the strip a wide page has under the work.
      const looking = view.on || !view.alone
      // Another machine is drawn with its own conversation, and it has the one.
      const here = view.store === deps.held.own
      if (!here || (chosen !== null && !talks.some((one) => one.id === chosen))) choose(null)
      else if (about && about !== project) choose(talkOfProject(talks, about))
      if (here && about) project = about
      const now = talks.find((one) => one.id === chosen)
      if (looking && now !== undefined && now.last !== null) seen.set(chosen, now.last)
      const store = chosen === null ? view.store : others.get(chosen).store
      front().update({ ...view, store, talks })
      // Where the panel has room, docked or folded, this machine's head is a switcher too: every
      // orchestrator has a tab, before a terminal in front clears its lit state, then the terminals
      // and `+`. The whole page's top bar and a compact layout keep only the chosen tab here. Another
      // machine's conversation has its one tab, including when no terminal is open.
      const busy = talkOf(store)?.busy === true
      const shown = here ? api.shown() : []
      const one = shown.length === 0
      const listedTabs = tadesOf(shown, view.rows, busy, '')
      const selected = listedTabs.find((each) => each.on) ?? listedTabs[0]
      const atTabs =
        shown.length > 1 && !view.on && panelHere()
          ? listedTabs
          : selected === undefined
            ? listedTabs
            : [selected]
      tabs.update(
        atTabs.map((each) =>
          one
            ? { ...each, name: 'orchestrator', on: !beside?.on() }
            : { ...each, on: each.on && !beside?.on() },
        ),
      )
      const at = front().tabsAt
      if (tabs.node.parentNode !== at) at.prepend(tabs.node)
    },
    restore: () => own.restore(),
    back() {
      own.back()
      for (const one of others.values()) one.screen.back()
      others.get(chosen)?.link?.now()
    },
    type: () => (beside?.on() ? beside.type() : front().type()),
    say: (words) => front().say(words),
    findable: (does) => front().findable(does),
    reveal: (id) => front().reveal(id),
    search: (typed, heard) => front().search(typed, heard),
  }
  sayTo((name) => api.opened(name))
  return api
}

/**
 * Who works for the orchestrator in front, from a press in the top bar (`slot`) that opens it over
 * the page, never beside the conversation: read when that screen is first opened (`team-screen.js`),
 * and again the next time where it could not be.
 */
export function teamBeside(ctx, talk, slot = null, pane = null) {
  const node = el('aside', { class: 'team', attrs: { 'aria-label': 'Who is working' } })
  node.hidden = true
  let team = null
  let asked = false
  return {
    node,
    update(view) {
      if (team !== null) return team.look(view)
      if (view.on && !asked)
        void Promise.all([
          import('./team-screen.js'),
          import('./team.js'),
          import('./team-kept.js'),
          sheetRead('team-sheet', 'team.css'),
        ]).then(
          ([{ teamOn }]) => {
            team = teamOn(ctx, node, talk, slot, pane)
            ctx.paint()
          },
          (err) => ctx.announce(`Who is working could not be shown (${err?.message ?? err}).`),
        )
      asked = view.on
    },
  }
}

/** The revision of a conversation this page has not read: nothing in flight (`chatRev`). */
const UNREAD = 'b0'

/**
 * What a page asks about one orchestrator's conversation: words and a stop say whom they are to,
 * and a read says whose it is. Anything else is the machine's, whichever is in front.
 */
export function askedOf(id, method, path, body) {
  if (method === 'POST' && /^\/api\/ask\/(ask|stop)$/.test(path)) {
    // The revision is a line of the conversation's own state, and it may not have been read yet.
    return [path, { ...body, was: body.was || UNREAD, to: id }]
  }
  if (method === 'GET' && /^\/api\/(chat|talk\/skills)\b/.test(path))
    return [`${path}${path.includes('?') ? '&' : '?'}o=${encodeURIComponent(id)}`, body]
  return [path, body]
}
