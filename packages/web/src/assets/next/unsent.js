// What was typed on the Desk and is not sent, kept in this browser past the page: a
// draft and the messages waiting to go, by conversation. Each agent's is one, and each
// question of its and each line of its work is one under that. **They are somebody's
// own words**: the least there can be, and when it goes, is in `add-away-surface`.
//
// Every change reads what is there and writes its own part, so two tabs never drop
// each other's. Deleting all of it is `../unsent.js`.

import { isOver, removeUnsent, UNSENT_KEY } from '../unsent.js'

const STATES = new Set(['waiting', 'refused', 'answered', 'maybe'])

const isText = (value) => typeof value === 'string'
const isCount = (value) => Number.isInteger(value) && value >= 0

/** One message as it is kept, or null where it is not one. */
function messageIn(one) {
  const ok =
    isText(one?.key) &&
    isText(one.words) &&
    isCount(one.at) &&
    isCount(one.files) &&
    typeof one.maybe === 'boolean' &&
    STATES.has(one.state) &&
    isText(one.said)
  if (!ok) return null
  const { key, words, at, files, maybe, state, said } = one
  // The Inbox items handed with it, by their keys: kept only where each is a key.
  const inbox = Array.isArray(one.inbox)
    ? one.inbox.filter((item) => isText(item) && item !== '').slice(0, INBOX_MOST)
    : []
  return { key, words, at, files, maybe, state, said, ...(inbox.length > 0 ? { inbox } : {}) }
}

/** The most Inbox items one message keeps handed with it. */
const INBOX_MOST = 50

/** What this pairing keeps, by conversation. Null where it is another's, or no such thing. */
export function keptIn(text, device) {
  let read = null
  try {
    read = JSON.parse(text)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    // Not something this page wrote, or half of it.
    return null
  }
  if (read?.v !== 1 || read.device !== device || typeof read.talks !== 'object') return null
  const talks = new Map()
  for (const [name, talk] of Object.entries(read.talks ?? {})) {
    const draft = talk?.draft
    const waiting = Array.isArray(talk?.waiting) ? talk.waiting : []
    talks.set(name, {
      draft:
        isText(draft?.words) && isCount(draft.files)
          ? { words: draft.words, files: draft.files }
          : NO_DRAFT,
      waiting: waiting.map(messageIn).filter((one) => one !== null),
    })
  }
  return talks
}
const NO_DRAFT = { words: '', files: 0 }

/** What is there now. Null where this browser will not say. */
function readNow(device) {
  let text = null
  try {
    if (globalThis.localStorage === undefined) return null
    text = globalThis.localStorage?.getItem(UNSENT_KEY)
  } catch {
    return null
  }
  if (text === null) return new Map()
  const talks = keptIn(text, device)
  if (talks !== null) return talks
  // Another pairing's, or nothing this reads: never shown, and not left there.
  removeUnsent()
  return new Map()
}

/** Whether it is written: a browser may be full, or keep nothing. */
function write(device, talks) {
  const full = [...talks].filter(
    ([, talk]) => talk.waiting.length > 0 || talk.draft.words !== '' || talk.draft.files > 0,
  )
  if (full.length === 0) {
    removeUnsent()
    return true
  }
  const text = JSON.stringify({ v: 1, device, talks: Object.fromEntries(full) })
  try {
    globalThis.localStorage?.setItem(UNSENT_KEY, text)
    return true
  } catch {
    return false
  }
}

/** What one keeps. `device()` is this pairing, or null before it is known. */
export function unsentOf(name, device) {
  const look = () => {
    const mine = device()
    if (isOver() || mine === null) return null
    const talks = readNow(mine)
    if (talks === null) return null
    return { talks, talk: talks.get(name) ?? { draft: NO_DRAFT, waiting: [] } }
  }
  const change = (does) => {
    const now = look()
    if (now === null) return false
    now.talks.set(name, does(now.talk))
    return write(device(), now.talks)
  }
  const without = (key) =>
    change((talk) => ({ ...talk, waiting: talk.waiting.filter((each) => each.key !== key) }))

  return {
    /** `{ words, files }`, where `files` is how many went with it. */
    draft: () => look()?.talk.draft ?? NO_DRAFT,
    /** Whether the draft is kept: false is a browser that keeps nothing. */
    setDraft: (words, files) => change((talk) => ({ ...talk, draft: { words, files } })),
    waiting: () => look()?.talk.waiting ?? [],
    /** The keys there are, or null where this browser will not say. */
    keys: () => {
      const now = look()
      return now === null ? null : new Set(now.talk.waiting.map((each) => each.key))
    },
    add: (one) => change((talk) => ({ ...talk, waiting: [...talk.waiting, one] })),
    /** Write over one that is there. One cleared in another tab is not put back. */
    mark(one) {
      const wrote = change((talk) => ({
        ...talk,
        waiting: talk.waiting.map((each) => (each.key === one.key ? one : each)),
      }))
      // Better not kept than kept as it was: it may have been sent since.
      if (!wrote) without(one.key)
      return wrote
    },
    drop: without,
    /** This and what is under it, but `but`: what it was about is gone. */
    forget(but) {
      const now = look()
      if (now === null) return false
      for (const key of now.talks.keys()) if (isOf(key, name, but)) now.talks.delete(key)
      return write(device(), now.talks)
    },
  }
}

export const boxName = (key, ...under) => [`agent:${key}`, ...under].join('\u001f')
const isOf = (key, name, but) => key !== but && (key === name || key.startsWith(`${name}\u001f`))

/**
 * Boxes whose words are kept, by name. What this browser would not keep is there
 * while the page is open, which asks before it closes. `changed()` is another tab's
 * doing: its box is the same one.
 */
export function boxesOf(ctx, changed) {
  const loose = new Map()
  const of = (name) => unsentOf(name, () => ctx.session()?.device ?? null)
  globalThis.addEventListener('beforeunload', (event) => {
    if ([...loose.values()].some((words) => words.trim() !== '')) event.preventDefault()
  })
  globalThis.addEventListener('storage', (event) => {
    if ((event.key === null || event.key === UNSENT_KEY) && !isOver()) changed()
  })
  return {
    of,
    words: (name) => loose.get(name) ?? of(name).draft().words,
    isLoose: (name) => [...loose.keys()].some((key) => isOf(key, name)),
    keep(name, words) {
      const there = of(name)
      if (there.setDraft(words, 0) || words === '') loose.delete(name)
      else loose.set(name, words)
      // Cleared, one that may have gone is cleared with it.
      if (words === '') for (const one of there.waiting()) there.drop(one.key)
    },
    forget(name, but) {
      for (const key of loose.keys()) if (isOf(key, name, but)) loose.delete(key)
      of(name).forget(but)
    },
    /** The boxes under `name` that have words in them, oldest first: `{ name, words }`. */
    under(name) {
      const mine = ctx.session()?.device ?? null
      const talks = mine === null || isOver() ? null : readNow(mine)
      const found = new Map()
      for (const [key, talk] of talks ?? []) found.set(key, talk.draft.words)
      for (const [key, words] of loose) found.set(key, words)
      return [...found]
        .filter(([key, words]) => key !== name && isOf(key, name) && words.trim() !== '')
        .map(([key, words]) => ({ name: key, words }))
    },
  }
}
