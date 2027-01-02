// Find, ⌘K: type, and go to anything there is. Read the first time it opens (`boot.js`'s
// `openFind`, `later.js`'s reason) — never with the first visit, which a phone pays for.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { dateSaid } from '../figures.js'
import { icon } from '../icons.js'
import { docPath } from './docs.js'
import { askInTime } from './in-time.js'
import { button, kbd } from './make.js'
import { dialogOf } from './over.js'
import { docIdOf, HOME } from './place.js'
import { plainPath } from './plain.js'
import { whereOn } from './rail-there.js'
import { isPage } from './words.js'

export { dateSaid }

/** How many results Find draws before it is asked for more. */
export const FIND_PAGE = 40

/**
 * Which kinds come first among results that match as well: work, then projects,
 * documents, settings and screens, then the rest. Something said in a
 * conversation is after all of them, and only when asked for (`findOf`).
 */
export const KIND_RANK = {
  Agent: 0,
  Queue: 0,
  Request: 0,
  Review: 0,
  Question: 0,
  Persona: 0,
  Project: 1,
  Thread: 2,
  Document: 2,
  Setting: 3,
  Screen: 4,
  Machine: 5,
  Do: 6,
}
const rankOf = (item) => KIND_RANK[item.group] ?? 7

/**
 * The results for what was typed, best first: every word somewhere in it, a
 * name that starts with the first word before one that only holds it, and
 * among those as good, by kind (`KIND_RANK`). An item with `words` is something
 * said: found by all of them, after everything that has a name, shown by the
 * passage that was found, and only once something is typed.
 */
export function findIn(items, typed) {
  const words = typed
    .toLowerCase()
    .split(/\s+/)
    .filter((one) => one !== '')
  if (words.length === 0) return items.filter((item) => item.words === undefined)
  const scored = []
  for (const [at, item] of items.entries()) {
    if (item.words !== undefined) {
      const low = item.words.toLowerCase()
      if (!words.every((word) => low.includes(word))) continue
      scored.push({ item: { ...item, said: passageOf(item.words, words[0]) }, at, score: 3 })
      continue
    }
    const name = item.name.toLowerCase()
    const all = `${name} ${item.said.toLowerCase()} ${item.group.toLowerCase()}`
    if (!words.every((word) => all.includes(word))) continue
    const score = name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2
    scored.push({ item, at, score })
  }
  return scored
    .sort((a, b) => a.score - b.score || rankOf(a.item) - rankOf(b.item) || a.at - b.at)
    .map((one) => one.item)
}

/** How much of something said a result shows, around what was found. */
const PASSAGE = 160

/** Whole words around the first place one was said, on one line. The press opens all of it. */
export function passageOf(words, found) {
  const line = words.replace(/\s+/g, ' ').trim()
  if (line.length <= PASSAGE) return line
  const at = Math.max(0, line.toLowerCase().indexOf(found))
  const start = at < PASSAGE / 2 ? 0 : line.indexOf(' ', Math.floor(at - PASSAGE / 2)) + 1
  const end = line.lastIndexOf(' ', start + PASSAGE)
  return line.slice(Math.min(start, at), Math.max(end, at + found.length))
}

/** How long after the last letter the whole conversation is looked through. */
const DEEP_MS = 300

/** How the look through the conversation is going, in words. */
export function lookedSaid(far) {
  if (far === null) return ''
  const to = far.to === null ? '' : ` Back to ${dateSaid(far.to)}.`
  if (far.agents) return 'What agents said could not be read just now.'
  if (far.failed) return `The conversation could not be read further back.${to}`
  if (far.done) return 'That is the whole conversation.'
  return `${far.going ? 'Looking through the conversation…' : 'There is more of the conversation.'}${to}`
}

/** How long after the last letter settings are looked through, and the fewest letters. */
const SETTINGS_MS = 250
const SETTINGS_FROM = 2

/** Settings found by the machine's own search over them, as things to go to. */
export function settingsFound(page) {
  const groups = new Map((page?.tabs ?? []).map((tab) => [tab.words, tab.at]))
  return (page?.parts ?? []).flatMap((part) =>
    part.rows.map((row) => ({
      key: `setting:${row.key}`,
      name: row.name,
      said: part.title,
      where: part.title,
      group: 'Setting',
      at: groups.get(part.title) ?? '',
    })),
  )
}

/** This machine's documents, decided ones too, as things to go to. */
export function documentsFound(page) {
  return (page?.documents ?? []).map((doc) => ({
    key: `doc:${doc.task}:${doc.name}`,
    name: (isPage(doc.name) && doc.title?.words) || doc.name,
    said: isPage(doc.name) && doc.title?.words ? `${doc.task} · ${doc.name}` : doc.task,
    where: doc.task.slice(0, doc.task.indexOf('/')),
    group: 'Document',
    id: docIdOf(doc.task, doc.name),
  }))
}

/**
 * Every thread there is, by its name, as things to go to (⌘K): each channel's
 * own, archived ones too, and what was recent, once each — never one project's.
 */
export function threadsFound(places, lists, recent) {
  const named = new Map((places?.channels ?? []).map((one) => [one.key, `#${one.name}`]))
  const seen = new Map()
  for (const thread of [
    ...(recent?.threads ?? []).map((one) => one.thread),
    ...lists.flatMap((one) => [...(one?.threads ?? []), ...(one?.archived ?? [])]),
  ])
    if (thread?.key && !seen.has(thread.key))
      seen.set(thread.key, {
        key: `thread:${thread.key}`,
        name: thread.title || thread.key,
        said: '',
        where: named.get(thread.home) ?? '',
        group: 'Thread',
        thread: thread.key,
        home: thread.home ?? '',
      })
  return [...seen.values()]
}

/**
 * Find: type, and go to an agent, a project, a document, a setting, a machine,
 * a screen or an action. One compact row each — its name, where it is, what it
 * is — so a screen holds many, as the window's own ctrl+k does. What was said
 * in the conversations is behind one row of its own.
 */
export function findOf(ctx) {
  // Find is a full-screen page on a phone, not a bottom sheet: its Close stays.
  const node = dialogOf('find', 'Find', { swipe: false })
  const line = el('div', { class: 'find-line' })
  const input = el('input', {
    class: 'find-in',
    attrs: {
      type: 'text',
      placeholder: 'Find or do anything',
      'aria-label': 'Find',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'found',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'go',
    },
  })
  const close = button('Close', {
    icon: 'close',
    kind: 'bare',
    label: 'Close',
    does: () => node.close(),
  })
  // Tab in it looks on every machine on the rail, and this press does the same by touch.
  const every = button('Every machine', { kind: 'quiet', key: '⇥', does: () => widen(!wide) })
  every.classList.add('find-every')
  every.setAttribute('aria-pressed', 'false')
  every.hidden = true
  into(line, icon('search'), input, every, kbd('Esc'), close)
  const list = el('ul', {
    class: 'found',
    attrs: { id: 'found', role: 'listbox', 'aria-label': 'Results' },
  })
  const none = el('p', { class: 'empty', text: 'Nothing here is called that.' })
  const looked = el('p', { class: 'looked', attrs: { role: 'status' } })
  const more = el('button', { class: 'more', attrs: { type: 'button' } })
  // Reached with a key where it is longer than the screen: nothing in it may be.
  const body = el('div', {
    class: 'over-body',
    attrs: { tabindex: '0', role: 'group', 'aria-label': 'What was found' },
  })
  into(body, list, none, looked, more)
  into(node, line, body)

  let items = []
  /** Settings the machine found for what is typed, and this machine's documents. */
  let settings = []
  let documents = []
  let threads = []
  /** Whether what is shown is what was said in the conversations, rather than names. */
  let saying = false
  /** What is on this page, and what was said before it. */
  let here = []
  let found = []
  let at = 0
  let shown = FIND_PAGE
  /** The look back through the conversation, and what it has come to. */
  let deep = null
  let far = null
  let due = 0
  let settingsDue = 0
  let asked = 0
  /** Its own items are still being read (`ctx.findable` is null): an Enter waits for them. */
  let reading = false
  let entered = false
  /** Whether Tab widened it to every machine's acts, and the rail it is about (`ctx.findScope`). */
  let wide = false
  let scope = { many: false, here: true, name: '' }

  const go = (place) => () => ctx.go(place, 'push')
  /** This machine's settings and documents: under its name once every machine is looked at. */
  const ours = (one) =>
    wide && scope.many ? { ...one, where: whereOn(scope.name, one.where) } : one
  const named = () =>
    items
      .filter((one) => one.words === undefined)
      .concat(
        ...(scope.here || wide
          ? [
              settings.map((one) =>
                ours({ ...one, does: go({ ...HOME, view: 'settings', at: one.at }) }),
              ),
              documents
                .filter((one) => !items.some((held) => held.id === one.id))
                .map((one) => ours({ ...one, does: go({ ...HOME, task: one.id }) })),
              threads.map((one) =>
                ours({
                  ...one,
                  does: go({ ...HOME, view: 'threads', of: one.home, at: one.thread }),
                }),
              ),
            ]
          : []),
      )

  /** Look on every machine, or back on the chosen one: what is typed stays. */
  function widen(to) {
    wide = to && scope.many
    const now = ctx.findable(wide)
    reading = now === null
    items = now ?? []
    every.setAttribute('aria-pressed', wide ? 'true' : 'false')
    input.setAttribute(
      'placeholder',
      wide ? 'Find or do anything on every machine' : 'Find or do anything',
    )
    textIn(
      none,
      wide
        ? 'Nothing on any machine is called that.'
        : scope.many
          ? 'Nothing here is called that. Tab looks on every machine.'
          : 'Nothing here is called that.',
    )
    search()
  }

  /** What was found further back, under what is here. */
  const heard = (said) => {
    far = said
    const keys = new Set(here.map((one) => one.key))
    found = [...here, ...said.rows.filter((one) => !keys.has(one.key)).map(dated)]
    draw(false)
  }
  const dated = (one) => ({
    ...one,
    where: dateSaid(one.at),
    group: 'Said',
    does: () => ctx.openSaid(one),
  })
  const stop = () => {
    clearTimeout(due)
    clearTimeout(settingsDue)
    deep?.stop()
    deep = null
    far = null
  }

  /** The row that looks through the conversations, and the one that comes back from them. */
  const intoSaid = (typed) => ({
    key: 'go:said',
    name: `Search the conversations for “${typed}”`,
    where: '',
    group: 'Conversation',
    stays: true,
    does: () => {
      saying = true
      search()
    },
  })
  const outOfSaid = (typed) => ({
    key: 'go:names',
    name: `Back to everything called “${typed}”`,
    where: '',
    group: '',
    stays: true,
    does: () => {
      saying = false
      search()
    },
  })

  const draw = (scrolls = true) => {
    const rows = found.slice(0, shown)
    keyed(
      list,
      rows,
      (one) => one.key,
      () => {
        const item = el('li', { class: 'hit', attrs: { role: 'option' } })
        into(item, el('b'), el('span', { class: 'hit-said' }), el('span', { class: 'hit-group' }))
        item.addEventListener('click', () => {
          const key = item.getAttribute('data-key')
          choose(found.find((one) => one.key === key))
        })
        return item
      },
      (item, one) => {
        const on = rows[at]?.key === one.key
        item.id = `hit-${rows.indexOf(one)}`
        classOn(item, 'on', on)
        classOn(item, 'is-said', one.words !== undefined)
        classOn(item, 'is-turn', one.stays === true)
        item.setAttribute('aria-selected', on ? 'true' : 'false')
        textIn(item.children[0], one.name)
        // Where it is, never what it says: a passage only for something said.
        textIn(item.children[1], one.words === undefined ? (one.where ?? '') : one.said)
        // What kind of thing it is, once at the head of each run of them: the
        // same word down every row of a list is a column of noise.
        const before = rows[rows.indexOf(one) - 1]
        textIn(item.children[2], before?.group === one.group ? '' : one.group)
      },
    )
    input.setAttribute('aria-activedescendant', rows.length === 0 ? '' : `hit-${at}`)
    none.hidden = rows.length > 0 || (far !== null && !far.done)
    textIn(looked, lookedSaid(far))
    looked.hidden = far === null
    const rest = found.length - shown
    more.hidden = rest <= 0 && (far === null || far.going || far.done)
    textIn(more, rest > 0 ? `Show ${rest} more` : far?.failed ? 'Try again' : 'Look further back')
    if (scrolls) list.children[at]?.scrollIntoView({ block: 'nearest' })
  }

  const search = () => {
    stop()
    const typed = input.value.trim()
    if (saying && typed !== '') {
      here = [
        outOfSaid(typed),
        ...findIn(
          items.filter((one) => one.words !== undefined),
          typed,
        ),
      ]
      // Once the typing has stopped for a moment: every letter would be a search.
      due = setTimeout(() => (deep = ctx.deep(typed, heard)), DEEP_MS)
    } else {
      saying = false
      here = findIn(named(), typed)
      if (typed !== '') here.push(intoSaid(typed))
      if (typed.length >= SETTINGS_FROM)
        settingsDue = setTimeout(() => lookSettings(typed), SETTINGS_MS)
    }
    found = here
    at = 0
    shown = FIND_PAGE
    draw()
  }

  /** Settings, by the machine's own search over them: added when they come. Only on its own page. */
  async function lookSettings(typed) {
    if (!scope.here) return
    const mine = ++asked
    const answer = await askInTime(ctx.ask, plainPath('settings', { find: typed }))
    if (mine !== asked || !node.open || saying) return
    settings = answer.status === 200 ? settingsFound(answer.body) : []
    const was = found[at]?.key
    here = findIn(named(), input.value.trim())
    if (input.value.trim() !== '') here.push(intoSaid(input.value.trim()))
    found = here
    at = Math.max(
      0,
      found.findIndex((one) => one.key === was),
    )
    draw(false)
  }

  /** This machine's documents, decided ones too: once each time Find opens. */
  async function lookDocuments() {
    // They are listed under this machine's name: never the ones of the machine chosen on the rail.
    if (!scope.here) return
    const answer = await askInTime(ctx.ask, docPath('list', { from: '0' }))
    if (!node.open || answer.status !== 200) return
    documents = documentsFound(answer.body)
    if (!saying) search()
  }

  /** Every thread by its name: the channels, then each one's threads and what was recent. */
  async function lookThreads() {
    const path = (of, query = {}) => `/api/threads?${new URLSearchParams({ of, ...query })}`
    const places = await askInTime(ctx.ask, path('places'))
    if (!node.open || places.status !== 200 || !Array.isArray(places.body?.channels)) return
    const answers = await Promise.all([
      askInTime(ctx.ask, path('recent threads')),
      ...places.body.channels.map((one) =>
        askInTime(ctx.ask, path('threads', { channel: one.key })),
      ),
    ])
    if (!node.open) return
    const bodies = answers.map((one) => (one.status === 200 ? one.body : null))
    threads = threadsFound(places.body, bodies.slice(1), bodies[0])
    if (!saying) search()
  }

  const choose = (one) => {
    if (one === undefined) return
    if (one.stays !== true) node.close()
    one.does()
    if (one.stays === true) input.focus()
  }

  input.addEventListener('input', search)
  // Closed is nobody asking any more, however it was closed.
  node.addEventListener('close', () => {
    stop()
    asked++
  })
  more.addEventListener('click', () => {
    if (found.length > shown) shown += FIND_PAGE
    else deep?.more()
    draw(false)
    input.focus()
  })
  input.addEventListener('keydown', (event) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (by !== 0) {
      event.preventDefault()
      at = Math.max(0, Math.min(Math.min(found.length, shown) - 1, at + by))
      draw()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (reading) entered = true
      else choose(found[at])
    } else if (event.key === 'Tab' && scope.many && !event.shiftKey) {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      widen(!wide)
    }
  })

  return {
    node,
    /** Open it, with what was typed while it was on its way, and Enter if that was pressed too. */
    open(typed = '', enter = false) {
      if (node.open) return
      scope = ctx.findScope()
      every.hidden = !scope.many
      settings = []
      saying = false
      entered = false
      input.value = typed
      node.showModal()
      widen(false)
      input.focus()
      void lookDocuments()
      void lookThreads()
      if (typed !== '') search()
      if (enter) entered = true
    },
    /** Its own items came after it opened: looked through again, and an Enter pressed meanwhile is pressed. */
    arrived() {
      if (!node.open) return
      widen(wide)
      if (!entered) return
      entered = false
      choose(found[at])
    },
  }
}
