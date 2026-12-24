import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { type ConversationId, TURN_TYPE } from '@tade/protocol/frames'

// Each user's orchestrator's turn, as the server says it (design §8.4): a
// line on the person's orchestrator conversation as a turn begins and as it
// ends (`TURN_TYPE`), so every device draws it thinking, and a device's stop
// for the turn a line began (`interrupt`). The turn itself is the user's own
// Tade's, which tells this when its orchestrator's turn moved (`hold`), and
// stops it as the window's Escape does — the conversation carries on.
//
// **A stop names the turn it was pressed on**: the `seq` of the line that
// began it. A turn that ended since, or one that began after, is refused, so
// a press made on a screen that drew one turn never stops the next.
//
// **A turn the server cannot have finished is ended in words**: one still
// open when its Tade closed, or when the server stopped, is closed by a line
// saying so as that Tade lets go or the next one holds the conversation, so
// no device draws a turn nobody is on.

/** Why a turn is not stopped while no Tade of the user's holds the conversation. */
export const NOBODY_THINKING =
  'your Tade on the server is not running, so no turn of its orchestrator is in flight'

/** What stops a user's orchestrator's turn: false where its harness cannot mid-turn. */
export type StopTurn = () => Promise<boolean>

/** What a user's Tade tells of its orchestrator's turns, while it holds them. */
export interface TurnsHeld {
  /** Its orchestrator is on a turn now, or is not. Said again with no change, it writes nothing. */
  moved(busy: boolean): void
  /** It closed: a turn still open is ended in words, and nothing more is stopped. */
  release(): Promise<void>
}

export class Turns {
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  private readonly trouble: (message: string) => void
  /** The turn open in each conversation, by the `seq` of its line: what a stop must name. */
  private readonly open = new Map<ConversationId, number>()
  /** What stops each user's turn, while their Tade holds it. */
  private readonly held = new Map<string, { stop: StopTurn }>()
  /** One line at a time, in the order its turns moved. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    append: (input: EventInput) => Promise<TadeEvent>,
    trouble: (message: string) => void,
  ) {
    this.append = append
    this.trouble = trouble
  }

  /** Learn which turns the journal left open, from its own lines, oldest first. */
  remember(events: Iterable<TadeEvent>): void {
    for (const event of events) {
      if (event.type !== TURN_TYPE) continue
      const conversation = event.detail.conversation
      if (typeof conversation !== 'string') continue
      if (event.detail.busy === true) this.open.set(conversation as ConversationId, event.seq)
      else this.open.delete(conversation as ConversationId)
    }
  }

  /** The conversations with a turn in flight now: what a restart of the server would cut off. */
  busy(): ConversationId[] {
    return [...this.open.keys()]
  }

  /** The turn in flight in a conversation, by its line's `seq`; null for none. */
  inFlight(conversation: ConversationId): number | null {
    return this.open.get(conversation) ?? null
  }

  /**
   * A user's Tade holds their orchestrator's turns: what it says of them is
   * written down, and a device's stop is its `stop`. A turn left open before
   * it — the server stopped mid-turn — is ended first, said as that.
   */
  hold(user: string, stop: StopTurn): TurnsHeld {
    const one = { stop }
    this.held.set(user, one)
    const conversation = `orchestrator:${user}` as ConversationId
    if (this.open.has(conversation)) this.write(user, false, 'the server started again')
    return {
      moved: (busy) => {
        if (this.held.get(user) !== one) return
        if (busy === this.open.has(conversation)) return
        this.write(user, busy, null)
      },
      release: async () => {
        if (this.held.get(user) === one) this.held.delete(user)
        if (this.open.has(conversation)) this.write(user, false, 'your Tade on the server closed')
        await this.tail
      },
    }
  }

  /**
   * A device's stop for the turn begun at `turn`, in `conversation`: null where
   * it stopped, or why not in words. Its end is the line the turn's own end
   * writes, as the orchestrator says it went idle.
   */
  async interrupt(
    user: string,
    conversation: ConversationId,
    turn: number,
  ): Promise<string | null> {
    if (conversation !== `orchestrator:${user}`)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    const now = this.open.get(conversation)
    if (now === undefined) return 'nothing is in flight to stop'
    if (now !== turn) return 'that turn is over, and another has begun'
    const held = this.held.get(user)
    if (!held) return NOBODY_THINKING
    const stopped = await held.stop()
    if (!stopped) return 'its harness cannot stop a turn once it has started'
    return null
  }

  /** One line, after the ones before it; the turn is open or closed here before it is written. */
  private write(user: string, busy: boolean, why: string | null): void {
    const conversation = `orchestrator:${user}` as ConversationId
    // Marked now, so a stop asked meanwhile is held to the turn as it will be.
    const mark = { seq: -1 }
    if (busy) this.open.set(conversation, mark.seq)
    else this.open.delete(conversation)
    this.tail = this.tail
      .then(() =>
        this.append({
          type: TURN_TYPE,
          actor: `orchestrator:${user}`,
          for: user,
          task: null,
          detail: { conversation, busy, ...(why === null ? {} : { why }) },
        }),
      )
      .then(
        (event) => {
          if (busy && this.open.get(conversation) === mark.seq)
            this.open.set(conversation, event.seq)
        },
        (cause: unknown) => {
          // Not written: a device keeps what it last drew, and the next turn says again.
          if (busy && this.open.get(conversation) === mark.seq) this.open.delete(conversation)
          this.trouble(
            `that ${user}'s orchestrator ${busy ? 'began' : 'ended'} a turn was not written down: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        },
      )
  }
}
