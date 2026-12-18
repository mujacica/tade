import { WorkerCommand, WorkerSignal } from '@tade/harnesses-core'
import { z } from 'zod'

// What the adapter and a headless durable agent (`headless.ts`) say to each other over the agent's
// own standard streams, one JSON object a line: the thing you talk to, which runs as Tade's child
// rather than in a lane.
//
// Private to this package, like pi's `--mode rpc`: the signals it carries up are Tade's own
// (`WorkerSignal`) and so are the commands it takes down (`WorkerCommand`), and beside them are the
// two things a lane is never asked and a headless agent has to answer — words said to it, which
// it either took or refused, and a compaction, which finished or failed. An answer that never
// comes would be an orchestrator that looks busy for ever, so both are requests with a reply.

/** Down: the adapter to the agent. */
export const HeadlessIn = z.discriminatedUnion('type', [
  z.object({ type: z.literal('command'), command: WorkerCommand }),
  /** Words for it: a turn of their own when it is free, else into the turn (`steer`) or after it. */
  z.object({
    type: z.literal('say'),
    id: z.number(),
    message: z.string(),
    whenBusy: z.enum(['steer', 'followUp']),
  }),
  /** Summarise its conversation so far, Pi Durable's way, between turns. */
  z.object({ type: z.literal('compact'), id: z.number() }),
])
export type HeadlessIn = z.infer<typeof HeadlessIn>

/** Up: the agent to the adapter. */
export const HeadlessOut = z.discriminatedUnion('type', [
  z.object({ type: z.literal('signal'), signal: WorkerSignal }),
  z.object({
    type: z.literal('reply'),
    id: z.number(),
    ok: z.boolean(),
    error: z.string().optional(),
  }),
  /** Open: its conversation is there and anything said now is heard. */
  z.object({ type: z.literal('ready') }),
])
export type HeadlessOut = z.infer<typeof HeadlessOut>

/** One line of either, read; null for a line that is neither. */
export function lineOf<T>(schema: z.ZodType<T>, line: string): T | null {
  if (!line.trim()) return null
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch (err) {
    // A line that is not JSON is not one of ours: anything else is a fault, and thrown.
    if (err instanceof SyntaxError) return null
    throw err
  }
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
