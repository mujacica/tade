import {
  carriedLeftOut,
  FRESH_FIRST_ASK,
  type FreshStart,
  handOverAsk,
  megabytes,
  nextConversation,
  writeFreshStart,
} from '@tade/core'
import type { Told } from '@tade/core/telling'
import { type Alone, NotAsked, type Orchestrator } from '@tade/orchestrator'

// The orchestrator going on in a fresh conversation (`@tade/core`'s
// `fresh.ts`), for whatever holds the home (`orchestrating.ts`): the one
// ending hands over, what it wrote is written down, and it is started again on
// the next.

/** How long the conversation that is ending has to write what carries over. */
export const HAND_OVER_MS = 10 * 60_000

export interface GoingFresh {
  home: string
  /** The folder its conversations are kept in (`orchestratorFolder`). */
  folder?: () => string
  /** The orchestrator running here now, looked at again after every wait. */
  current: () => Orchestrator | null
  /** Start it again on what the home says now: the conversation `conversations.jsonl` names. */
  restart: () => Promise<void>
  /** A fresh start written down, where Tade's record of what happened is (`orchestrator_fresh`). */
  said: (start: FreshStart) => void
  /**
   * A paired device's words, taken while it went on fresh or started again,
   * that could not be sent to whichever ran after: whoever asked had their
   * answer long before, so it is said here instead.
   */
  unsent?: (err: unknown) => void
  now?: () => number
  handOverMs?: number
}

/**
 * Its record passed the size: the conversation it talks in writes what
 * carries over, between turns, and it is started again on the next. Nothing is
 * written down until the summary has a heading for everything it may never
 * drop (`MUST_CARRY`); short of that it throws why, and goes on as it was.
 * Answers what was done, in a line.
 */
export async function goFresh(g: GoingFresh): Promise<string> {
  const on = g.current()
  if (!on) throw new Error('it is not running here')
  const bytes = await on.recordBytes()
  const summary = await on.handOver(handOverAsk(bytes), g.handOverMs ?? HAND_OVER_MS)
  const left = carriedLeftOut(summary)
  if (left.length > 0) {
    throw new Error(
      `what it wrote to carry over has no heading for ${left.map((one) => `"${one}"`).join(', ')}, which may never be dropped, so it goes on in the conversation it has`,
    )
  }
  if (g.current() !== on) throw new Error('it was started again while it wrote what carries over')
  const from = on.session
  const start: FreshStart = {
    session: nextConversation(from),
    from,
    began: new Date(g.now?.() ?? Date.now()).toISOString(),
    why: 'size',
    ...(bytes === null ? {} : { bytes }),
    summary,
  }
  // Written before it starts again: a start that never got as far as telling
  // it tells it at the next (`carried`).
  await writeFreshStart(g.home, start, g.folder?.())
  g.said(start)
  await g.restart()
  // Its first turn, so what was carried over is in the conversation at once —
  // and on every other machine, before any of them takes a turn in it.
  const next = g.current()
  if (next?.session === start.session) await next.tell(FRESH_FIRST_ASK)
  const size = bytes === null ? '' : `, whose record was ${megabytes(bytes)}`
  return `the orchestrator went on in a fresh conversation, told what the one before carried over, every note and the briefing; the one before (${from}${size}) is kept and still readable`
}

/**
 * `goFresh`, and starting it again for a model or an account, with what is
 * typed meanwhile kept out of the one that is stopping. Words typed while the
 * summary is written wait for it, as for a compaction — but the one they
 * waited on is stopped once it is written; and words typed while it starts
 * again go to the one stopped, as the window still holds it. Sent to it, they
 * fail with *not running*. Here they wait for the whole of either, the start
 * again included, and go to whichever orchestrator is running here then.
 */
export class Fresh {
  private readonly g: GoingFresh
  private readonly going = new Set<Promise<unknown>>()

  constructor(g: GoingFresh) {
    this.g = g
  }

  /** `goFresh`; how it failed is thrown to whoever asked, as there. */
  go(): Promise<string> {
    return this.holding(goFresh(this.g))
  }

  /** Start it again on what the home says (`GoingFresh.restart`), for a new model or account. */
  restart(): Promise<void> {
    return this.holding(this.g.restart())
  }

  private async holding<T>(work: Promise<T>): Promise<T> {
    this.going.add(work)
    try {
      return await work
    } finally {
      this.going.delete(work)
    }
  }

  /**
   * The window's words, for the orchestrator `started` it was handed: to it
   * as ever, and to the one after it where it went on fresh or was started
   * again meanwhile — or to itself, stopped, where nothing started after it,
   * which says so.
   */
  async askFor(started: Orchestrator, ...ask: Parameters<Orchestrator['askFor']>): Promise<string> {
    await this.settled()
    return (this.g.current() ?? started).askFor(...ask)
  }

  /**
   * What a thread asks (`Orchestrator.askAlone`): it may wait behind other
   * turns for a long time, so it goes to whichever runs when its turn comes.
   * Words still waiting as one stops were never asked, and are asked of the
   * one after it.
   */
  async askAlone(
    started: Orchestrator,
    text: () => string | Promise<string>,
    images: Parameters<Orchestrator['askAlone']>[1],
    opts: Alone = {},
  ): Promise<string> {
    for (;;) {
      await this.settled()
      const on = this.g.current() ?? started
      let held = false
      const may = () => {
        held = this.going.size > 0
        return !held
      }
      try {
        return await on.askAlone(text, images, { ...opts, may })
      } catch (err) {
        if (!(err instanceof NotAsked)) throw err
        await this.settled().catch((also: unknown) => {
          throw new Error(`${err.message}, and what is starting could not be waited for: ${also}`)
        })
        const now = this.g.current()
        if (!held && (now === null || now === on)) throw err
      }
    }
  }

  /**
   * What Tade tells it unasked (`Orchestrator.tell`), held as the window's
   * words are: told to the one stopping after its summary was taken, it would
   * never be carried over.
   */
  async tell(started: Orchestrator, text: Told): Promise<void> {
    await this.settled()
    return (this.g.current() ?? started).tell(text)
  }

  /**
   * A paired device's words (`Orchestrator.askFrom`). Meanwhile they are taken
   * at once, as the one ending takes words behind a turn — a phone's request
   * held open for minutes is one it gives up on — and sent to whichever runs
   * after, where what failed is said (`GoingFresh.unsent`). Words whose caller
   * hears they were not sent (`FromAway.unsent`) go as ever, to `started`:
   * another machine's, whose inbox asks again after a stop, and which listens
   * for its turn on `started` alone.
   */
  async askFrom(started: Orchestrator, ...ask: Parameters<Orchestrator['askFrom']>): Promise<void> {
    if (ask[4]?.unsent) return started.askFrom(...ask)
    if (this.going.size === 0) return (this.g.current() ?? started).askFrom(...ask)
    void (async () => {
      await this.settled()
      await (this.g.current() ?? started).askFrom(...ask)
    })().catch((err: unknown) => this.g.unsent?.(err))
  }

  private async settled(): Promise<void> {
    while (this.going.size > 0) await Promise.allSettled([...this.going])
  }
}
