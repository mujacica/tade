import type { Conversation, Submission } from '@earendil-works/pi-durable'
import { withoutSkill } from '@tade/harnesses-core'

// Words for a durable agent, from the moment its lane has them until they are in its conversation.
//
// A lane hears Tade before its conversation is open: the socket dials as the program starts, and
// opening the store, the Harness and the conversation — and checking a sign-in for up to fifteen
// seconds — comes after. Words that arrived then were dropped (`if (!root) return`), Tade was told
// nothing, and the agent finished its opening without them, twice in one evening. So they are
// held here and said once the conversation is open, after its opening; Tade is told the lane has
// them (`received`) at once and that they are in the conversation (`delivered`) once Pi Durable
// placed them, which is when its model reads them. Until then the agent is owed them, and it is
// not finished (`tools.ts`).

type Context = Parameters<Conversation['submit']>[1]

/**
 * What the lane tells Tade about words with an id; words a person typed here have none. Told as
 * they were said, without the skill that went with them (`withSkill`).
 */
export interface InboxSays {
  /** The lane has Tade's words: drawn at once, as not read yet, whatever the agent is doing. */
  received(id: string, words: string): void
  delivered(id: string, words: string): void
  lost(id: string | null, words: string, why: string): void
  /** A look at whether words landed failed: tried again at the next view, and said. */
  unsure?(why: string): void
}

interface Owed {
  id: string | null
  words: string
  whenBusy: 'steer' | 'followUp'
  /** Admitted to the store: null while it waits for the conversation, or is being admitted. */
  submission: Submission | null
  /** How many times it was taken back to make way for words said now (`now`). */
  again: number
}

export class Inbox {
  private root: Conversation | null = null
  private readonly owed = new Map<string, Owed>()
  private keys = 0
  /** Words are said in the order they came: one admission at a time. */
  private saying: Promise<void> = Promise.resolve()
  private looking: Promise<void> | null = null
  private again = false
  /** Words said now before the conversation was open: said first, its turn stopped, by `open`. */
  private pending: string | null = null

  private readonly says: InboxSays
  private readonly context: Context

  constructor(says: InboxSays, context: Context) {
    this.says = says
    this.context = context
  }

  /** Words for the agent: held until its conversation is open, then said there. */
  say(words: string, whenBusy: 'steer' | 'followUp', id?: string): void {
    if (!words.trim()) return
    const key = id ?? `here-${++this.keys}`
    const one: Owed = { id: id ?? null, words, whenBusy, submission: null, again: 0 }
    this.owed.set(key, one)
    if (id) this.says.received(id, withoutSkill(words))
    if (this.root) this.admit(key, one)
  }

  /**
   * Words the agent must read now, not at the turn's next boundary. A `steer` waits in
   * `pi.inbox` until the run reaches a boundary — the end of a model request or a tool call —
   * so behind a test run or a long stretch of thinking it sat unread for minutes. So the turn
   * is stopped, as Escape stops it (a running tool ends interrupted), and these words start the
   * next one. Stopping withdraws whatever else is queued in the store, so what this inbox still
   * owes is taken back first and said again after these words, in the order it came: nothing is
   * lost, and nothing jumps ahead of what came before it but these. Idle, it is a plain steer.
   */
  now(words: string, id?: string): void {
    if (!words.trim()) return
    const key = id ?? `here-${++this.keys}`
    const one: Owed = { id: id ?? null, words, whenBusy: 'steer', submission: null, again: 0 }
    // First in line: whatever else is owed is said after it.
    const rest = [...this.owed]
    this.owed.clear()
    this.owed.set(key, one)
    for (const [k, v] of rest) this.owed.set(k, v)
    if (id) this.says.received(id, withoutSkill(words))
    // Not open yet: `open` stops whatever its conversation is running, and says these first.
    if (this.root) this.first(this.root, key, one)
    else this.pending = key
  }

  /**
   * ctrl+enter with nothing typed: what is owed and still waiting for the turn's next boundary is
   * read now, as if it had been said with ctrl+enter. Each is taken back and the turn stopped, as
   * `now` does, then said again in the order it came — once: what the agent has placed already
   * stays where it is, and where nothing is still waiting the turn is left alone. Not open yet,
   * the oldest is said first and the turn stopped by `open`. False where nothing is owed.
   */
  hurry(): boolean {
    const oldest = this.owed.keys().next()
    if (oldest.done) return false
    if (!this.root) this.pending ??= oldest.value
    else this.first(this.root, null, null)
    return true
  }

  /**
   * The turn stopped, and `one` said before everything else owed (`now`). With no `one`
   * (`hurry`), the turn is stopped only where something owed was still waiting to be placed.
   */
  private first(root: Conversation, key: string | null, one: Owed | null): void {
    const rest = [...this.owed].filter(([k]) => k !== key)
    this.saying = this.saying.then(async () => {
      const taken: [string, Owed][] = []
      let withdrew = false
      for (const [k, v] of rest) {
        const submission = v.submission
        if (!submission || this.owed.get(k) !== v) continue
        // Out of `check`'s reach while it is taken back: withdrawn is not lost.
        v.submission = null
        let took: Awaited<ReturnType<Submission['abort']>> | null = null
        try {
          took = await submission.abort(this.context)
        } catch (err) {
          this.says.unsure?.((err as Error).message)
        }
        if (took === 'aborted') {
          v.again++
          withdrew = true
        }
        // Placed already, or settled: `check` says which.
        else v.submission = submission
      }
      // Nothing was still waiting: the agent has it all, and its turn goes on.
      if (!one && !withdrew) return
      try {
        await root.abort(this.context)
      } catch (err) {
        // Said anyway, as a steer into the turn that would not stop.
        this.says.unsure?.(`could not stop the turn: ${(err as Error).message}`)
      }
      if (key && one) await this.submit(root, key, one)
      for (const [k, v] of rest) if (!v.submission) taken.push([k, v])
      for (const [k, v] of taken) await this.submit(root, k, v)
    })
  }

  /** The conversation is open, and its opening said: what waited goes now, in order. */
  open(root: Conversation): void {
    if (this.root) return
    this.root = root
    const pending = this.pending
    this.pending = null
    const said = pending ? this.owed.get(pending) : undefined
    if (pending && said) {
      this.first(root, pending, said)
      return
    }
    for (const [key, one] of this.owed) if (!one.submission) this.admit(key, one)
  }

  /** The ids of what is still owed, to say again to a Tade that connects. */
  ids(): string[] {
    return [...this.owed.values()].flatMap((one) => (one.id ? [one.id] : []))
  }

  /** Tade's words the lane has and the agent has not read yet, oldest first: for a lane opening. */
  waiting(): string[] {
    return [...this.owed.values()].flatMap((one) => (one.id ? [withoutSkill(one.words)] : []))
  }

  /** How many messages are not in the conversation yet, looked at now. */
  async count(): Promise<number> {
    await this.saying
    await this.look()
    return this.owed.size
  }

  /** Whether what was admitted is in the conversation yet: on every view, and before `count`. */
  look(): Promise<void> {
    if (this.looking) {
      this.again = true
      return this.looking
    }
    this.looking = (async () => {
      do {
        this.again = false
        for (const [key, one] of [...this.owed]) await this.check(key, one)
      } while (this.again)
    })().finally(() => {
      this.looking = null
    })
    return this.looking
  }

  private admit(key: string, one: Owed): void {
    const root = this.root
    if (!root) return
    this.saying = this.saying.then(() => this.submit(root, key, one))
  }

  private async submit(root: Conversation, key: string, one: Owed): Promise<void> {
    if (this.owed.get(key) !== one) return
    try {
      one.submission = await root.submit(
        {
          type: 'input',
          content: one.words,
          whenBusy: one.whenBusy,
          // Said once, whatever says it again: the same request finds the same input. Taken
          // back for words said now (`now`), it is a new request: the old one is settled.
          ...(one.id ? { requestId: `tade-${one.id}${one.again > 0 ? `~${one.again}` : ''}` } : {}),
        },
        this.context,
      )
    } catch (err) {
      this.owed.delete(key)
      this.says.lost(one.id, withoutSkill(one.words), (err as Error).message)
      return
    }
    await this.check(key, one)
  }

  private async check(key: string, one: Owed): Promise<void> {
    if (!one.submission || this.owed.get(key) !== one) return
    let status: Awaited<ReturnType<Submission['status']>>
    try {
      status = await one.submission.status(this.context)
    } catch (err) {
      // Asked again at the next view: a read that failed says nothing about the words.
      this.says.unsure?.((err as Error).message)
      return
    }
    if (this.owed.get(key) !== one) return
    if (status.status === 'queued') return
    this.owed.delete(key)
    // Placed, answered, or ended with its entry in the conversation: its model has it.
    if (status.status === 'placed' || status.status === 'done' || status.entry) {
      if (one.id) this.says.delivered(one.id, withoutSkill(one.words))
      return
    }
    this.says.lost(
      one.id,
      withoutSkill(one.words),
      'reason' in status ? String(status.reason) : 'it was dropped',
    )
  }
}
