import {
  type EndedTurn,
  quietTurns,
  type TadeEvent,
  type TurnFacts,
  type TurnWords,
  turnEndedTell,
  turnEndStep,
} from '@tade/core'
import type { HistoryItem, HistoryPage } from '@tade/harnesses-core'
import { inTime, withoutCredentials } from '@tade/web'
import { type Wiring, why } from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { wireAbout } from './talk-wire.ts'
import { knownHere } from './web-lanes.ts'

// An agent that ended its turn and told nobody, told to the orchestrator with
// its last words (core's `turn-ended.ts` has the why).
//
// The heart hands every journal line in (`heard`) and beats it on the look; a
// turn that settled with nothing reaching anybody is checked once more against
// what can only be seen now — still between turns, nothing up for approval, no
// work of its own still running that wakes it — and its last words are read
// out of its harness's own record, with a deadline, so a record that will not
// answer is said as unread rather than holding anything up. Every harness the
// same way: `agentHistory` asks the adapter that ran it.

/** How long reading an agent's last words may take before it is said without them. */
export const LAST_WORDS_MS = 5_000

/** How many items of its conversation are read back to find them. */
const PAGE = 12

export class TurnsEnded {
  private readonly wire: Wiring
  private readonly told: (about: string) => Tellable
  private readonly turns = new Map<string, TurnFacts>()

  constructor(wire: Wiring, told: (about: string) => Tellable) {
    this.wire = wire
    this.told = told
  }

  heard(event: TadeEvent): void {
    turnEndStep(this.turns, event)
  }

  /** Each settled turn, said once. Returns at once: the reading is not waited on. */
  beat(now: number): void {
    for (const turn of quietTurns(this.turns, now)) {
      void this.say(turn).catch((err: unknown) => this.wire.note(err))
    }
  }

  /** Every saying under way, finished: for tests. */
  async settled(): Promise<void> {
    await Promise.all(this.saying)
  }

  private readonly saying = new Set<Promise<void>>()

  private say(turn: EndedTurn): Promise<void> {
    const one = this.tell(turn).finally(() => this.saying.delete(one))
    this.saying.add(one)
    return one
  }

  private async tell(turn: EndedTurn): Promise<void> {
    const client = this.wire.opts.client
    // What can only be seen now: another turn begun, a yes/no up in its lane
    // (told by itself), or work it left running that wakes it.
    if (client.turnOf(turn.run) === 'running') return
    if (client.pendingApprovals(turn.task).length > 0) return
    if ((client.backgroundOf(turn.run)?.length ?? 0) > 0) return
    const words = await this.lastWords(turn)
    tellOrKeep(
      wireAbout(this.wire, turn.task),
      this.told(turn.task),
      turnEndedTell(turn.task, words),
      `${turn.task} ended its turn without telling anybody`,
      { about: [{ kind: 'task', task: turn.task }] },
    )
  }

  private async lastWords(turn: EndedTurn): Promise<TurnWords> {
    let page: HistoryPage | null
    try {
      page = await inTime(
        this.wire.opts.client.agentHistory(turn.task, { limit: PAGE }),
        LAST_WORDS_MS,
        null,
      )
    } catch (err) {
      return { kind: 'unread', why: why(err) }
    }
    if (!page)
      return { kind: 'unread', why: `its record did not answer in ${LAST_WORDS_MS / 1000}s` }
    // An empty page is a record this machine does not hold — an agent in a
    // box, one whose lane is gone — never an agent that said nothing.
    if (page.items.length === 0) return { kind: 'unread', why: 'no record of it is kept here' }
    const said = lastWordsIn(page.items, turn)
    if (said === null) return { kind: 'nothing' }
    return {
      kind: 'said',
      text: withoutCredentials(said, knownHere(this.wire, this.wire.opts.config)),
    }
  }
}

/**
 * What it said at the end of a turn: the replies after its last tool call in
 * that turn, or null where it ended on a tool call or said nothing in it.
 */
export function lastWordsIn(items: readonly HistoryItem[], turn: EndedTurn): string | null {
  // A little past its end: a record and the journal are written a moment apart.
  const inTurn = items.filter(
    (item) =>
      item.at <= turn.ended + 2_000 && (turn.began === null || item.at >= turn.began - 2_000),
  )
  const tail: string[] = []
  for (let at = inTurn.length - 1; at >= 0; at--) {
    const item = inTurn[at]
    if (item?.kind !== 'reply') break
    if (item.text.trim()) tail.unshift(item.text.trim())
  }
  return tail.length > 0 ? tail.join('\n\n') : null
}
