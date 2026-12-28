import { orchestratorConversation, TURN_TYPE } from '@tade/protocol/frames'
import type { Entry, Transcript } from '../transcript.ts'
import type { AwayBackend } from './away-link.ts'

// A company orchestrator's conversation as `tade/1` says it (`orchestrator:u_1~acme`): its turn
// lines as a turn begins and ends, and its settled replies and tool calls, each once — what
// `Away.turnLine` and `Away.repliesSaid` write for Tade's own, kept apart per orchestrator so
// one's turn never reads as another's. Written only while the protocol is open here.

/** What it reads of one orchestrator, and where it writes. */
export interface TalkLinesDeps {
  /** Its conversation as the window holds it now. */
  transcript(): Transcript
  /** Whether it is on a turn now. */
  busy(): boolean
  /** Write a journal line: its turn lines. */
  append(input: {
    type: typeof TURN_TYPE
    actor: string
    task: null
    detail: Record<string, unknown>
  }): Promise<unknown>
  /** The newest turn lines, oldest first, to find one the journal left open. */
  turns(): Promise<readonly { detail: Record<string, unknown> }[]>
  /** What is said back over `tade/1`, and how a tool is cut and cleaned. */
  backend: AwayBackend
  known(): readonly string[]
  places: { work: null; tade: string; home: string }
  /** Something went wrong writing: said, never thrown. */
  news(words: string): void
}

/** How many tool ids it remembers having said before it forgets those the transcript let go. */
const TOOLS_SEEN_MOST = 1_024

/** One company orchestrator's `tade/1` lines. */
export class TalkLines {
  private readonly talk: string
  private readonly user: string
  private readonly deps: TalkLinesDeps
  private told: boolean | null = null
  private tail: Promise<unknown> = Promise.resolve()
  private readonly repliesSeen: WeakSet<object>
  private readonly toolsSeen: Set<string>

  /** What it held before the protocol opened is the record's, never said again. */
  constructor(talk: string, user: string, deps: TalkLinesDeps) {
    this.talk = talk
    this.user = user
    this.deps = deps
    const entries = deps.transcript().entries
    this.repliesSeen = new WeakSet(entries)
    this.toolsSeen = new Set(entries.flatMap((entry) => (entry.kind === 'tool' ? [entry.id] : [])))
  }

  private get conversation(): string {
    return orchestratorConversation(this.user, this.talk)
  }

  /** Its conversation moved: what is new of it said, then where its turn stands. */
  moved(): void {
    this.replies()
    this.turn(null)
  }

  /** The protocol is closing: a turn still open is ended in words. */
  async close(why: string): Promise<void> {
    this.turn(why, true)
    await this.tail
  }

  private turn(why: string | null, closing = false): void {
    const conversation = this.conversation
    this.tail = this.tail
      .then(async () => {
        const line = (busy: boolean, ended: string | null) =>
          this.deps.append({
            type: TURN_TYPE,
            actor: `orchestrator:${this.user}`,
            task: null,
            detail: { conversation, busy, ...(ended === null ? {} : { why: ended }) },
          })
        if (this.told === null) {
          const newest = (await this.deps.turns()).findLast(
            (one) => one.detail.conversation === conversation,
          )
          // A turn the journal left open is nobody's now: ended, so no stop names it.
          if (newest?.detail.busy === true) await line(false, 'Tade closed during the turn')
          this.told = false
        }
        const busy = closing ? false : this.deps.busy()
        if (busy === this.told) return
        await line(busy, busy ? null : why)
        this.told = busy
      })
      .catch((err: unknown) =>
        this.deps.news(
          `that ${this.talk}'s turn moved was not written down for tade/1: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }

  private replies(): void {
    type Fresh = Extract<Entry, { kind: 'said' }> | Extract<Entry, { kind: 'tool' }>
    const entries = this.deps.transcript().entries
    const fresh = entries.filter((entry): entry is Fresh => {
      if (entry.kind === 'said')
        return entry.by === 'orchestrator' && !entry.streaming && !this.repliesSeen.has(entry)
      return (
        entry.kind === 'tool' &&
        entry.state !== 'running' &&
        entry.read !== true &&
        entry.yours !== true &&
        !this.toolsSeen.has(entry.id)
      )
    })
    if (fresh.length === 0) return
    for (const entry of fresh) {
      if (entry.kind === 'said') this.repliesSeen.add(entry)
      else this.toolsSeen.add(entry.id)
    }
    if (this.toolsSeen.size > TOOLS_SEEN_MOST) {
      const held = new Set(entries.flatMap((one) => (one.kind === 'tool' ? [one.id] : [])))
      for (const id of this.toolsSeen) if (!held.has(id)) this.toolsSeen.delete(id)
    }
    const known = this.deps.known()
    this.tail = this.tail
      .then(async () => {
        for (const entry of fresh) {
          if (entry.kind === 'said') await this.deps.backend.reply(entry.text, known, this.talk)
          else await this.deps.backend.tool(entry, known, this.deps.places, this.talk)
        }
      })
      .catch((err: unknown) =>
        this.deps.news(
          `${this.talk}'s reply was not written down for tade/1: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }
}
