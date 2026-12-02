// What was typed here and is not in the conversation yet. A message is drawn
// the moment it is sent, sent one at a time in the order they were typed, and
// taken down when the conversation has it.
//
// **Never lost and never said twice.** Each carries one key for as long as it
// is here, so one sent again after a lost signal is the same message to the
// machine (`receipts.ts`). One that was refused keeps its words, with a press
// to send it again and one to change it.
//
// Nothing here touches the page: what asks, what the clock says and what waits
// are handed in (`test/desk-outbox.test.ts`).

/** Answers that mean *not now*: the same message goes again by itself. */
const AGAIN = new Set(['stale', 'slow_down', 'busy', 'closing', 'starting'])

/** How long before it is sent again by itself, and the longest that gets. */
export const AGAIN_MS = 2_000
export const AGAIN_MOST_MS = 30_000
/** How much earlier than the press a line may be dated: two clocks are never one. */
const CLOCKS_MS = 120_000

/**
 * `deps`: `ask(method, path, body)`, `sentence(answer)`, `rev()` the newest
 * revision held, `was()` the conversation's own, `now()`, `key()` a new key,
 * `later(does, ms)` and `unlater(timer)`, and `changed()`.
 */
export function outboxOf(deps) {
  let held = []
  let going = false
  let timer = null
  let tries = 0

  const put = (one, over) => {
    Object.assign(one, over)
    deps.changed()
  }

  async function go() {
    if (going) return
    const one = held.find((each) => each.state !== 'sent' && each.state !== 'refused')
    if (one === undefined) return
    going = true
    deps.unlater(timer)
    timer = null
    put(one, { state: 'sending' })
    const came = await deliver(one)
    going = false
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
    put(one, { state: 'refused', said: came.said })
    // What was typed after it may not depend on it: each is its own message.
    return go()
  }

  /** Its files, then its words; what came of it. */
  async function deliver(one) {
    const ids = []
    for (const file of one.files) {
      if (file.id === null) {
        const answer = await deps.ask('POST', '/api/ask/file', { name: file.name, data: file.data })
        const read = readIn(answer)
        if (read !== null) return read
        file.id = answer.body?.id ?? null
        if (file.id === null) return { kind: 'refused', said: `${file.name} was not taken.` }
      }
      ids.push(file.id)
    }
    // From here the machine may have it, whatever comes back or does not.
    const answer = await deps.ask('POST', '/api/ask/ask', {
      was: deps.was(),
      key: one.key,
      rev: deps.rev(),
      said: one.words,
      ...(ids.length === 0 ? {} : { files: ids }),
    })
    const came = readIn(answer) ?? { kind: 'sent' }
    return answer.status === 0 ? { ...came, maybe: true } : came
  }

  /** What an answer means, or null where it was a yes. */
  function readIn(answer) {
    if (answer.status === 200) return null
    if (answer.status === 0) return { kind: 'again', said: 'No connection. It goes when there is.' }
    if (AGAIN.has(answer.body?.error)) return { kind: 'again', said: deps.sentence(answer) }
    return { kind: 'refused', said: deps.sentence(answer) }
  }

  const find = (key) => held.find((one) => one.key === key)

  return {
    all: () => held,
    /** Whether anything here is still only here, so leaving the page would lose it. */
    unsent: () => held.some((one) => one.state !== 'sent'),
    send(words, files = []) {
      held = [
        ...held,
        {
          key: deps.key(),
          words,
          files,
          at: deps.now(),
          state: 'waiting',
          said: '',
          /** Whether the machine may have it already: its answer was lost. */
          maybe: false,
        },
      ]
      deps.changed()
      void go()
    },
    /** The connection is back: what waits goes now rather than on its clock. */
    back() {
      tries = 0
      if (held.some((one) => one.state === 'waiting')) void go()
    },
    /** Send a refused one again. It may have been taken after all, so the key is new only on a press. */
    again(key) {
      const one = find(key)
      if (one === undefined || one.state !== 'refused') return
      one.key = deps.key()
      put(one, { state: 'waiting', said: '' })
      void go()
    },
    /** Take one back out, for its words to be changed. Only one the machine cannot have. */
    take(key) {
      const one = find(key)
      if (one === undefined || one.state === 'sent' || one.state === 'sending') return null
      // Changed and sent, it would be said twice: as it was, and as it is now.
      if (one.state === 'waiting' && one.maybe) return null
      held = held.filter((each) => each !== one)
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
        return false
      })
      if (left.length === held.length) return false
      held = left
      return true
    },
  }
}

function saidBy(line, one, device) {
  if (typeof line.key === 'string') return line.key === one.key
  if (one.state !== 'sent') return false
  const mine = line.from === device || line.from === `device ${device}`
  return (
    mine &&
    (line.text?.words ?? '').trim() === one.words.trim() &&
    Date.parse(line.at) >= one.at - CLOCKS_MS
  )
}
