import { LEFTOVERS_KEY, type Waiting } from '@tade/core'
import { withTranscript } from '../model.ts'
import { problem } from '../transcript.ts'
import { clockOf, type Wiring, why } from './context.ts'
import type { Tellable } from './handed.ts'

// What waits on the orchestrator, told again until it is decided.
//
// A proposal, what an agent left, an agent's question, an item the person
// handed over: each is put to the orchestrator once, in a message, as it
// comes. On 26 December five leftovers sat "WITH TADE" for 54 minutes because
// a compaction folded that one message into a summary and nothing ever said
// them again. So the message is not the record — the Inbox's own fold is
// (`Decisions.forOrchestrator`, `owner: 'orchestrator'`) — and this says the whole of
// it again after every compaction, and an item again whenever it has waited
// `AGAIN_MS` since it was last said.
//
// Told (`Tellable.tell`), so it waits behind the person's own words and goes
// with whatever else Tade held back meanwhile (`Orchestrator.flushHeld`).

/** How long an item put to the orchestrator may sit undecided before it is said again. */
export const AGAIN_MS = 5 * 60_000

/** How many items one message names; the rest are counted, and `tade_inbox` lists them. */
const MOST = 30

/** What deciding each kind takes, as the orchestrator's tools name it. */
function howToDecide(item: Waiting): string {
  if (item.handed) return 'the person handed it to you: settle it on their words'
  if (item.key.startsWith(LEFTOVERS_KEY)) return 'tade_leftovers_decide, the whole list at once'
  if (item.kind === 'proposal') return 'tade_proposal_decide'
  if (item.kind === 'asked') return 'tade_answer, or tade_ask with pass if it is theirs'
  if (item.kind === 'document') return 'act on their answer and record it with tade_document_triage'
  return 'tade_inbox says what it needs'
}

/** The message naming what still waits on it, or null for nothing. */
export function undecidedSays(
  items: readonly Waiting[],
  why: 'compacted' | 'waiting',
  clock: (at: number) => string,
): string | null {
  if (items.length === 0) return null
  const head =
    why === 'compacted'
      ? `Your conversation was just summarised, so here again is everything still waiting on you to decide (${items.length}) — whatever the summary says about them, none is decided yet:`
      : `Still waiting on you to decide, and told again because nothing has settled ${items.length === 1 ? 'it' : 'them'}:`
  const lines = items.slice(0, MOST).map((item) => {
    const since = item.since !== null ? `, since ${clock(item.since)}` : ''
    return `- ${item.task ?? item.key}: ${item.says} (${howToDecide(item)}${since})`
  })
  const left = items.length - MOST
  return [
    head,
    ...lines,
    ...(left > 0 ? [`- and ${left} more: tade_inbox lists them all`] : []),
    'Decide each now, with a sentence why; never leave one undecided or park it behind a question to the person.',
  ].join('\n')
}

export interface UndecidedDeps {
  /**
   * What the Inbox holds now for the orchestrator (`Decisions.forOrchestrator`): asked
   * every beat, so never a fold that builds the away view's collections.
   */
  waiting(): readonly Waiting[]
  orchestrator(): Tellable
  /** Whether a turn is in flight: a reminder by the clock waits for none to be. */
  busy(): boolean
}

export class Undecided {
  private readonly wire: Wiring
  private readonly deps: UndecidedDeps
  /** When each item was last said to it here, by its key. */
  private readonly toldAt = new Map<string, number>()

  constructor(wire: Wiring, deps: UndecidedDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** What waits on the orchestrator now. */
  private mine(): Waiting[] {
    return this.deps.waiting().filter((item) => item.owner === 'orchestrator')
  }

  /** Its conversation was summarised: everything still waiting on it is said again, whole. */
  compacted(): void {
    this.send(this.mine(), 'compacted')
  }

  /** On the beat: what has waited `AGAIN_MS` since it was last said is said again. */
  beat(now: number): void {
    const mine = this.mine()
    const keys = new Set(mine.map((item) => item.key))
    for (const key of this.toldAt.keys()) if (!keys.has(key)) this.toldAt.delete(key)
    if (this.deps.busy() || !this.deps.orchestrator().started) return
    // First seen is taken as told: it was put to it as it came, or the
    // briefing it opened with listed it.
    for (const item of mine) if (!this.toldAt.has(item.key)) this.toldAt.set(item.key, now)
    const due = mine.filter((item) => now - (this.toldAt.get(item.key) ?? now) >= AGAIN_MS)
    this.send(due, 'waiting')
  }

  private send(items: readonly Waiting[], because: 'compacted' | 'waiting'): void {
    const text = undecidedSays(items, because, clockOf)
    if (text === null) return
    const now = this.wire.now()
    for (const item of items) this.toldAt.set(item.key, now)
    const orchestrator = this.deps.orchestrator()
    if (!orchestrator.started) {
      orchestrator.note(text)
      return
    }
    void orchestrator.tell(text).catch((err: unknown) => {
      // Kept as news, and said: the clock says it again in `AGAIN_MS` either way.
      orchestrator.note(text)
      const said = `Could not tell the orchestrator what still waits on it (${why(err)}), so it goes with the next thing you say.`
      this.wire.put(withTranscript(this.wire.state, problem(this.wire.state.transcript, said, now)))
      this.wire.draw()
    })
  }
}
