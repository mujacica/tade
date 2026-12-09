import { MAX_FRAME } from '@tade/protocol/frames'
import type { FeedBatch, FeedTaken } from '@tade/protocol/node'
import type { NodeAgent } from './node.ts'

// A node's journal, given to its master over `tade/1` (design §6.3: nodes are
// feeds). The proxy's `usage` and refusals are written here, on the node, and
// the server's Spend and its $10 / $40 / $600 budgets are folds over the
// server's journal — so a boxed agent's spend counts only once its lines are
// held there.
//
// **When**: as soon as the link is up (from wherever the master's copy ends,
// which a refusal tells the node), and whenever the node's journal takes a
// line. Gives never overlap: one asked for while one runs makes one more run
// after it, so a burst of lines goes in a few batches.
//
// **A give that fails is never dropped and never silent**: the node's cursor
// moves only on what the master says it took, so the same lines are given
// again on the next connect, and why it failed is said once in the node's own
// journal — which is given with the rest once the link is back.

/** Room in a frame for everything but the lines: the frame, the node, the epoch and the chain. */
const ENVELOPE = 2_048

/** The most bytes of lines one batch carries, so the whole `give` fits a frame. */
export const BATCH_BYTES = MAX_FRAME - ENVELOPE

export interface FeedPushOptions {
  agent: Pick<NodeAgent, 'pushWith' | 'pushed' | 'say'>
  /** Give one batch over the link (`LinkClient.give`). */
  give: (batch: FeedBatch) => Promise<FeedTaken>
  /** Whether the link is up now: nothing is given while it is not. */
  linked: () => boolean
}

export class FeedPush {
  private readonly opts: FeedPushOptions
  private running: Promise<void> | null = null
  private again = false
  private stopped = false
  /** What was last said about a give that failed, so a run of the same failure is said once. */
  private said: string | null = null
  /**
   * Why giving cannot go on whatever is tried: a line too large for a frame.
   * Said, and given up on. The node's journal cuts every line to a batch as it
   * is written (`maxLineBytes`), so only one written before it did is.
   */
  private stuck: string | null = null

  constructor(opts: FeedPushOptions) {
    this.opts = opts
  }

  /** Give whatever the master does not hold yet. Settles when this run is over. */
  kick(): Promise<void> {
    if (this.stopped || this.stuck) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    const run = this.drain().finally(() => {
      this.running = null
      if (this.again && !this.stopped) {
        this.again = false
        void this.kick()
      }
    })
    this.running = run
    return run
  }

  /** Give no more; one under way finishes. */
  async stop(): Promise<void> {
    this.stopped = true
    await this.running
  }

  private trouble(message: string): void {
    if (this.said === message) return
    this.said = message
    this.opts.agent.say(message)
  }

  private async drain(): Promise<void> {
    const agent = this.opts.agent
    // A refusal moves the cursor to where the master's copy ends; refused there
    // again is something giving from elsewhere will not fix.
    let refusedAt: number | null = null
    for (;;) {
      if (this.stopped || !this.opts.linked()) return
      let outcome: { took: number; refused: string | null }
      try {
        outcome = await agent.pushWith((given) => this.give(given), { maxBytes: BATCH_BYTES })
      } catch (cause) {
        const why = cause instanceof Error ? cause.message : String(cause)
        if (this.stuck) return this.trouble(this.stuck)
        return this.trouble(
          `the node's journal was not given to its server (${why}); it is given again, from where the server's copy ends, once the link is up`,
        )
      }
      if (outcome.refused !== null) {
        const at = agent.pushed.after
        if (refusedAt === at)
          return this.trouble(
            `the server refused the node's journal from line ${at} (${outcome.refused}); it is given again on the next connect`,
          )
        refusedAt = at
        continue
      }
      this.said = null
      if (outcome.took === 0) return
    }
  }

  /** One batch over the link, refused here where it is larger than a frame: the server would close the socket on it. */
  private give(batch: FeedBatch): Promise<FeedTaken> {
    const size = Buffer.byteLength(JSON.stringify({ t: 'give', id: 'g0000000000', batch }))
    if (size > MAX_FRAME) {
      this.stuck = `line ${batch.to.seq} of the node's journal is ${size} bytes, more than a tade/1 frame carries (${MAX_FRAME}), so the node's journal is given no further than line ${batch.after}`
      return Promise.reject(new Error(this.stuck))
    }
    return this.opts.give(batch)
  }
}
