import type { Conversation, Submission } from '@earendil-works/pi-durable'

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

/** What the lane tells Tade about words with an id; words a person typed here have none. */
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
}

export class Inbox {
  private root: Conversation | null = null
  private readonly owed = new Map<string, Owed>()
  private keys = 0
  /** Words are said in the order they came: one admission at a time. */
  private saying: Promise<void> = Promise.resolve()
  private looking: Promise<void> | null = null
  private again = false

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
    const one: Owed = { id: id ?? null, words, whenBusy, submission: null }
    this.owed.set(key, one)
    if (id) this.says.received(id, words)
    if (this.root) this.admit(key, one)
  }

  /** The conversation is open, and its opening said: what waited goes now, in order. */
  open(root: Conversation): void {
    if (this.root) return
    this.root = root
    for (const [key, one] of this.owed) if (!one.submission) this.admit(key, one)
  }

  /** The ids of what is still owed, to say again to a Tade that connects. */
  ids(): string[] {
    return [...this.owed.values()].flatMap((one) => (one.id ? [one.id] : []))
  }

  /** Tade's words the lane has and the agent has not read yet, oldest first: for a lane opening. */
  waiting(): string[] {
    return [...this.owed.values()].flatMap((one) => (one.id ? [one.words] : []))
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
    this.saying = this.saying.then(async () => {
      if (this.owed.get(key) !== one) return
      try {
        one.submission = await root.submit(
          {
            type: 'input',
            content: one.words,
            whenBusy: one.whenBusy,
            // Said once, whatever says it again: the same request finds the same input.
            ...(one.id ? { requestId: `tade-${one.id}` } : {}),
          },
          this.context,
        )
      } catch (err) {
        this.owed.delete(key)
        this.says.lost(one.id, one.words, (err as Error).message)
        return
      }
      await this.check(key, one)
    })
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
      if (one.id) this.says.delivered(one.id, one.words)
      return
    }
    this.says.lost(one.id, one.words, 'reason' in status ? String(status.reason) : 'it was dropped')
  }
}
