// What was typed on the Desk, to Tade or to an agent, and is not sent: a draft,
// and the messages still waiting to go, kept in this browser so closing the page
// loses none. Each agent's, on each machine, is a conversation of its own here.
//
// **The one thing a page keeps that is somebody's own words**, decided by the
// person (2 Dec): anyone who can open this browser could read them. So it is
// the least there can be. Words, and never a picture or a file: only how many
// there were. One message goes the moment it is sent or cleared. All of it goes
// when the device is signed out, and what another pairing kept is never read.
//
// Every change reads what is there now and writes only its own part, so two
// tabs never drop each other's. Deleting all of it is `../unsent.js`, which
// today's page does too.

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
  return { key, words, at, files, maybe, state, said }
}

/** What is kept, by conversation, for this pairing. Null where it is another's, or no such thing. */
export function keptIn(text, device) {
  let read = null
  try {
    read = JSON.parse(text)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    // Not something this page wrote, or half of it: kept by nobody.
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
  // Another pairing's words, or nothing this reads: never shown, and not left there.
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

/** What one conversation keeps. `device()` is this pairing, or null before it is known. */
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
    /** All of this conversation: whoever it was with is gone. */
    forget: () => change(() => ({ draft: NO_DRAFT, waiting: [] })),
  }
}
