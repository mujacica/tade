// The orchestrators to choose between (`src/talks.ts`), where the machine has several: each is a
// conversation of its own, with its own lines, box and messages waiting to go (`talk.js`), and one
// of them is in front. With one there is no list, and nothing here is drawn.
//
// The one in front follows the project that is opened. Another than Tade's is read on a stream of
// its own (`?o=`) while it is in front; Tade's is on the page's own, as it always was.

import { classOn, el } from '../dom.js'
import { emptyStore, talkOf } from '../store.js'
import { talksList } from './frame.js'
import { sayTo } from './hand.js'
import { sheetRead } from './pane-later.js'
import { badgesOf, countsOf, HERE, hereAgentsOf, statusOf, TIP_ROOM } from './rail.js'
import { talkScreen } from './talk.js'

/** The orchestrators as this machine last said them; none where there is one. */
export const talksOf = (store) => store.you?.talks ?? []

/** Whose a project is: the orchestrator that lists it, by its id, and Tade's where none does. */
export function talkOfProject(talks, project) {
  return talks.find((one) => one.id !== null && one.projects.includes(project))?.id ?? null
}

/** The rows that are one orchestrator's: every one of them where there is only one. */
export const rowsOfTalk = (rows, talks, id) =>
  talks.length === 0 ? rows : rows.filter((row) => talkOfProject(talks, row.project) === id)

/**
 * Every orchestrator as the navbar names it: its letter and tone, and what its agents add up to, as
 * a machine's tile says it. `shown` is `talksIn`'s; where the machine has the one, it is Tade's.
 */
export function tadesOf(shown, rows, busy = false) {
  const all =
    shown.length > 0
      ? shown
      : [{ id: null, name: 'Tade', busy, on: true, fresh: false, projects: [] }]
  const badges = badgesOf(all.map((one) => ({ id: `talk:${one.id ?? ''}`, name: one.name })))
  return all.map((one, at) => {
    const agents = hereAgentsOf(rowsOfTalk(rows, shown, one.id))
    const tip = statusOf(countsOf({ id: HERE }, agents), TIP_ROOM).parts[0]
    const said = `${one.name} ${tip.text}${one.busy ? ', answering' : one.fresh ? ', something new' : ''}`
    return { ...one, ...badges[at], mono: badges[at].letter, tip: tip.text, tipTone: tip.key, said }
  })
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

  /** By name at the head of the conversation, where a wide page has no list of screens. */
  const names = talksList(ctx)
  names.node.classList.add('talk-names')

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
      project = ctx.place().project ?? project
      choose(id)
    },
    chosen: () => chosen,
    front,
    /** What the panel is moved by, and what moves it (`dock.js`): the one in front's. */
    get head() {
      return front().head
    },
    through: (does) => front().through(does),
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
      names.update({ place: ctx.place(), talks: here ? api.shown() : [] })
      const head = front().head
      if (names.node.parentNode !== head) head.append(names.node)
      classOn(head, 'has-names', here && talks.length > 0)
    },
    restore: () => own.restore(),
    back() {
      own.back()
      for (const one of others.values()) one.screen.back()
      others.get(chosen)?.link?.now()
    },
    type: () => front().type(),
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
