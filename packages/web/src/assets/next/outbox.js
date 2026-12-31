// What was typed here and is not in the conversation yet. A message is drawn
// the moment it is sent, sent one at a time in the order they were typed, and
// taken down when the conversation has it.
//
// **Never lost and never said twice.** Each carries one key for as long as it
// is here, so one sent again after a lost signal is the same message to the
// machine (`receipts.ts`). One that was refused keeps its words, with a press
// to send it again and one to change it.
//
// **Kept past the page** (`unsent.js`): what is not sent yet is there when the
// page opens again, and goes from there the moment it is sent or cleared. One
// the machine may have already is shown as that and waits for a press. Its
// pictures and files are never kept, so one that had any waits for them.
//
// Nothing here touches the page: what asks, what the clock says and what waits
// are handed in (`test/desk-outbox.test.ts`).

import { unheard } from '../trouble.js'

/** Answers that mean *not now*: the same message goes again by itself. */
const AGAIN = new Set(['stale', 'slow_down', 'busy', 'closing', 'starting', 'unread'])

/** Answers that mean the machine cannot say whether it has it. */
const UNSURE = new Set(['unsure', 'broke'])

/** How long before it is sent again by itself, and the longest that gets. */
export const AGAIN_MS = 2_000
export const AGAIN_MOST_MS = 30_000
/** How much earlier than the press a line may be dated: two clocks are never one. */
const CLOCKS_MS = 120_000

/**
 * `deps`: `ask(method, path, body)`, `sentence(answer)`, `rev()` the newest
 * revision held, `was()` the conversation's own, `now()`, `key()` a new key,
 * `later(does, ms)` and `unlater(timer)`, `changed()`, and `kept`, where this
 * conversation's are kept (`unsentOf`).
 */
export function outboxOf(deps) {
  let held = []
  let going = false
  let timer = null
  let tries = 0

  const put = (one, over) => {
    Object.assign(one, over)
    if (one.state === 'sent') deps.kept.drop(one.key)
    else if (one.kept) one.kept = deps.kept.mark(recordOf(one))
    deps.changed()
  }
  const inAir = (one) => one.state === 'sending' || one.state === 'sent'

  /** Take down what another tab sent or cleared: it must not go from here too. */
  function sync() {
    const keys = deps.kept.keys()
    if (keys === null) return
    const left = held.filter((one) => !one.kept || inAir(one) || keys.has(one.key))
    if (left.length === held.length) return
    held = left
    deps.changed()
  }

  async function go() {
    if (going) return
    sync()
    const one = held.find((each) => each.state === 'waiting')
    if (one === undefined) return
    going = true
    deps.unlater(timer)
    timer = null
    put(one, { state: 'sending' })
    const came = await deliver(one)
    going = false
    one.air = false
    // Taken down while it was in the air: the conversation already has it.
    if (!held.includes(one)) return go()
    if (came.kind === 'sent') {
      tries = 0
      put(one, { state: 'sent', said: '' })
      return go()
    }
    if (came.kind === 'again') {
      put(one, { state: 'waiting', said: came.said, maybe: one.maybe || came.maybe === true })
      timer = deps.later(() => void go(), Math.min(AGAIN_MOST_MS, AGAIN_MS * 2 ** tries))
      tries += 1
      return
    }
    // Refused now is not refused before: an answer that was lost may have been a yes.
    const maybe =
      came.kind === 'unsure' || came.kind === 'maybe' || (one.maybe && came.kind === 'refused')
    put(one, { state: maybe ? 'maybe' : came.kind, said: came.said, maybe })
    one.unsure = came.kind === 'unsure'
    // What was typed after it may not depend on it: each is its own message.
    return go()
  }

  /** Its files, then its words; what came of it. */
  async function deliver(one) {
    const ids = []
    for (const file of one.files) {
      if (file.id === null) {
        const answer = await deps.ask('POST', '/api/ask/file', { name: file.name, data: file.data })
        if (answer.status !== 200) return notYes(answer)
        file.id = answer.body?.id ?? null
        if (file.id === null) return { kind: 'refused', said: `${file.name} was not taken.` }
      }
      ids.push(file.id)
    }
    // From here the machine may have it, whatever comes back or does not.
    one.air = true
    put(one, {})
    const answer = await deps.ask('POST', '/api/ask/ask', {
      was: deps.was(),
      key: one.key,
      rev: deps.rev(),
      said: one.words,
      ...(ids.length === 0 ? {} : { files: ids }),
      ...(one.inbox?.length > 0 ? { inbox: one.inbox } : {}),
    })
    return askedIn(answer)
  }

  /** What the answer to a message means. */
  function askedIn(answer) {
    const { status, body } = answer
    // Tade answered it itself, as it does `/settings`: no message was taken.
    if (status === 200 && body?.did === false)
      return { kind: 'answered', said: typeof body.said === 'string' ? body.said : '' }
    if (status === 200 && body !== null) return { kind: 'sent' }
    if (status === 0)
      return { kind: 'again', maybe: true, said: 'No connection. It is tried when there is.' }
    // A yes cut short, or something in between answering for Tade.
    if (status === 200 || (status >= 500 && typeof body?.error !== 'string'))
      return { kind: 'again', maybe: true, said: 'No answer came back. It is tried again.' }
    if (UNSURE.has(body?.error)) return { kind: 'unsure', said: deps.sentence(answer) }
    // No word of Tade's: the same message again, on a press.
    if (unheard(answer)) return { kind: 'maybe', said: 'No answer came from Tade.' }
    return notYes(answer)
  }

  function notYes(answer) {
    if (answer.status === 0) return { kind: 'again', said: 'No connection. It goes when there is.' }
    if (AGAIN.has(answer.body?.error)) return { kind: 'again', said: deps.sentence(answer) }
    return { kind: 'refused', said: deps.sentence(answer) }
  }

  const find = (key) => held.find((one) => one.key === key)

  return {
    all: () => held,
    /** Whether leaving the page would lose something: a file, or words this browser would not keep. */
    losing: () => held.some((one) => one.state !== 'sent' && (!one.kept || one.files.length > 0)),
    /** Send one, and its key: what the conversation knows it by. */
    send(words, files = [], inbox = []) {
      const one = { ...NEW, key: deps.key(), words, files, inbox, at: deps.now() }
      one.kept = deps.kept.add(recordOf(one))
      held = [...held, one]
      deps.changed()
      void go()
      return one.key
    },
    /** What was kept when the page was last closed. It goes once there is a connection (`back`). */
    restore() {
      const back = deps.kept.waiting().filter((each) => find(each.key) === undefined)
      if (back.length === 0) return
      held = [...back.map(backFrom), ...held]
      deps.changed()
    },
    /** Another tab sent or cleared something. */
    sync,
    /** The connection is back: what waits goes now rather than on its clock. */
    back() {
      tries = 0
      if (held.some((one) => one.state === 'waiting')) void go()
    },
    /**
     * Send one again, on a press. One the machine may have keeps its key, so it
     * is the same message there; a new key is for one it said no to, or one it
     * cannot tell about itself.
     */
    again(key) {
      const one = find(key)
      if (one === undefined || one.lost > 0) return
      if (one.state !== 'refused' && one.state !== 'maybe') return
      if (one.state === 'refused' || one.unsure) {
        deps.kept.drop(one.key)
        Object.assign(one, { key: deps.key(), maybe: false, unsure: false })
        one.kept = deps.kept.add(recordOf(one))
      }
      put(one, { state: 'waiting', said: '' })
      void go()
    },
    /** Take one down for good, on a press. Never one in the air. */
    clear(key) {
      const one = find(key)
      if (one === undefined || inAir(one)) return
      deps.kept.drop(key)
      held = held.filter((each) => each !== one)
      deps.changed()
    },
    /** Take one back out, for its words to be changed. Only one the machine cannot have. */
    take(key) {
      const one = find(key)
      if (one === undefined || inAir(one)) return null
      // Changed and sent, it would be said twice: as it was, and as it is now.
      if (one.state === 'waiting' && one.maybe) return null
      held = held.filter((each) => each !== one)
      deps.kept.drop(key)
      deps.changed()
      return one
    },
    /**
     * What the conversation now has, taken down: by the key, or, from a Tade
     * that sends none, by the same words from this device since the press.
     */
    seen(lines, device) {
      if (held.length === 0) return false
      const used = new Set()
      const left = held.filter((one) => {
        const line = lines.find(
          (each) => each.kind === 'asked' && !used.has(each.id) && saidBy(each, one, device),
        )
        if (line === undefined) return true
        used.add(line.id)
        deps.kept.drop(one.key)
        return false
      })
      if (left.length === held.length) return false
      held = left
      return true
    },
  }
}

const NEW = {
  state: 'waiting',
  said: '',
  /** Whether the machine may have it already: its answer was lost. */
  maybe: false,
  /** Whether the machine itself said it cannot tell. */
  unsure: false,
  /** Whether it is being handed over now. */
  air: false,
  /** Whether this browser keeps it past the page. */
  kept: false,
  /** How many pictures and files it had when the page was closed. */
  lost: 0,
}

/**
 * One as it is kept: its words, of its files only how many there were, and
 * the Inbox items handed to Tade with it, so a reload before it goes keeps
 * them handed (`inbox_handed` is written when it is sent).
 */
const recordOf = (one) => ({
  key: one.key,
  words: one.words,
  at: one.at,
  files: one.files.length + one.lost,
  maybe: one.maybe || one.air,
  state: one.state === 'sending' ? 'waiting' : one.state,
  said: one.said,
  ...(one.inbox?.length > 0 ? { inbox: [...one.inbox] } : {}),
})

/** One that was kept, here again. What may have been sent, or lost its files, waits for a press. */
function backFrom({ key, words, at, files, maybe, state, said, inbox = [] }) {
  const one = {
    ...NEW,
    key,
    words,
    at,
    files: [],
    inbox,
    lost: files,
    maybe,
    state,
    said,
    kept: true,
  }
  // What was said then, that it is tried again, is not so now.
  if (maybe) return { ...one, state: 'maybe', said: '' }
  return files > 0 && state === 'waiting' ? { ...one, state: 'refused', said: '' } : one
}

/** That pictures and files were not kept, in words. */
export const lostSaid = (n) =>
  n === 1
    ? 'The picture or file with it was not kept. Add it again.'
    : `The ${n} pictures or files with it were not kept. Add them again.`

function saidBy(line, one, device) {
  // Asked in a thread, never from this box.
  if (line.inThread) return false
  if (typeof line.key === 'string') return line.key === one.key
  if (one.state !== 'sent') return false
  const mine = line.from === device || line.from === `device ${device}`
  return (
    mine &&
    (line.text?.words ?? '').trim() === one.words.trim() &&
    Date.parse(line.at) >= one.at - CLOCKS_MS
  )
}
