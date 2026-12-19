import type { WorkerSignal } from '@tade/harnesses-core'
import type { z } from 'zod'

// What a durable agent's lane is told, in the three shapes the drawing reads: a signal as the
// agent host says it (`Said`), what the lane draws beside the signals (`Drawn`), and a line of a
// conversation replayed into a lane that opens on one already under way (`RecordLine`).
//
// They were the ACP harness's, whose lane this drawing was first made for; the ACP harness is gone,
// and the shapes stayed with what draws them. `RecordLine` is the shape a replay is handed in, read
// out of the Pi Durable store (`store-history.ts`): nothing writes it to a file any more.

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A signal as the agent says it: the run and the moment are the lane's to add. */
export type Said = DistributiveOmit<z.input<typeof WorkerSignal>, 'run' | 'at'>

/**
 * What the lane draws, beside the signals: what was sent (`you`), what a person typed on the
 * lane's own line before the agent has it (`typed`), Tade's words the lane has and the agent
 * has not read yet (`sending`), words that will never reach it (`unsent`), the newest of what it
 * is thinking (`thought`), and the lane's own words.
 */
export type Drawn =
  | { kind: 'you'; text: string }
  | { kind: 'typed'; text: string }
  | { kind: 'sending'; text: string }
  | { kind: 'unsent'; text: string }
  | { kind: 'thought'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'problem'; text: string }

/** One thing that happened in a conversation, as a lane replays it. */
export type RecordLine =
  /** The conversation the lane is in: started, or come back to. */
  | { type: 'session'; at: number; agent: string; sessionId: string; resumed: boolean }
  /** The model chosen within the agent, where one was. */
  | { type: 'model'; at: number; model: string }
  | { type: 'sent'; at: number; text: string }
  | { type: 'reply'; at: number; text: string }
  | { type: 'tool'; at: number; id: string; tool: string; title: string; input: unknown }
  | { type: 'tool_result'; at: number; id: string; ok: boolean; result: string }
  /** How full the context is, and what the session has cost so far, as the agent said. */
  | {
      type: 'usage'
      at: number
      sessionId: string
      used: number
      size: number
      cost: { amount: number; currency: string } | null
    }
  | { type: 'turn'; at: number; stop: string; reason?: string }
  /** What it thought. */
  | { type: 'thought'; at: number; text: string }
  /** Its list of what there is to do: the whole of it, each time it changes. */
  | { type: 'plan'; at: number; entries: { content: string; status: string }[] }
  /** The head of a record whose oldest lines are gone. Its id makes it another record. */
  | { type: 'kept'; at: number; id: string }
