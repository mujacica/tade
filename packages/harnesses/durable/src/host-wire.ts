import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'

// What a durable agent's lane and the agent host (`host.ts`) say to each other over the host's
// socket, one JSON object a line.
//
// The lane is a view: it says which agent it is for (`open`), what a person typed and when they
// pressed Escape, and draws what the host tells it. The agent is the host's, so a lane that ends —
// the window closed under `pty`, a terminal shut — ends nothing but the view, and a lane opened
// again on the same agent picks it up where it is. Only Tade ends an agent: `shutdown` over the
// run's own supervision socket, which the host dials itself.
//
// Private to this package: the signals the host says to Tade are Tade's own (`WorkerSignal`) and
// go over the run's socket, never this one.

/** Down: the lane to the host. */
export const LaneToHost = z.discriminatedUnion('type', [
  /**
   * Be this agent's view: open it from its launch file when the host does not hold it, else
   * take it up as it is. Said again after every reconnection, so a host that restarted opens
   * it again from its store. The environment is the lane's own, which the agent's commands and
   * its Claude Code account run under; the host never writes it down.
   */
  z.object({
    type: z.literal('open'),
    launch: z.string().min(1),
    cwd: z.string().min(1),
    env: z.record(z.string(), z.string()),
    /** The opening instruction: said once, whatever opens the agent again (`openingId`). */
    opening: z.string(),
  }),
  /** Words a person typed on the lane's own line; `now`, to be read now (`Inbox.now`). */
  z.object({ type: z.literal('typed'), text: z.string(), now: z.boolean().optional() }),
  /** ctrl+enter with nothing typed: what was sent and is not read yet, read now (`Inbox.hurry`). */
  z.object({ type: z.literal('hurry') }),
  /** Escape: stop the turn under way. */
  z.object({ type: z.literal('stop') }),
  /**
   * End this agent: Tade stopped it while its run's socket was not connected, so `shutdown`
   * could not reach it there (`DurableAdapter.stop`). Said by the adapter, not by a lane.
   */
  z.object({ type: z.literal('end'), launch: z.string().min(1) }),
  /**
   * Which agents it holds: asked by a Tade that opened the home after the lane that started one
   * ended (`DurableAdapter.holding`). Said by the adapter, not by a lane.
   */
  z.object({ type: z.literal('held') }),
])
export type LaneToHost = z.infer<typeof LaneToHost>

/** Up: the host to the lane, as the lane draws it (`draw.ts`). */
export const HostToLane = z.discriminatedUnion('type', [
  /**
   * What was said before, from the record, drawn as a lane opened again draws it (`replayed`):
   * the first thing a lane is sent, and the whole of what it shows of the past.
   */
  z.object({ type: z.literal('replay'), lines: z.array(z.record(z.string(), z.unknown())) }),
  /** A signal the agent said: drawn as the lane drew its own (`signalled`). */
  z.object({ type: z.literal('said'), said: z.record(z.string(), z.unknown()) }),
  /** What the lane draws beside the signals (`Drawn`). */
  z.object({
    type: z.literal('drawn'),
    kind: z.enum(['you', 'typed', 'sending', 'unsent', 'thought', 'note', 'problem']),
    text: z.string(),
  }),
  /** The status line, said over what it said before. */
  z.object({ type: z.literal('status'), status: z.record(z.string(), z.unknown()) }),
  /** What it is doing now, replaced whole. */
  z.object({ type: z.literal('doing'), doing: z.record(z.string(), z.unknown()).nullable() }),
  /** The banner has what it waited for: print it. */
  z.object({ type: z.literal('settled') }),
  /** Whether Tade's window is round the agent: its run's socket is connected. */
  z.object({ type: z.literal('framed'), framed: z.boolean() }),
  /** The agent is gone: Tade stopped it, or it could not start. The lane ends with `code`. */
  z.object({ type: z.literal('ended'), code: z.number(), why: z.string().nullable() }),
  /** The answer to `held`: the run of every agent it holds and is not ending. */
  z.object({ type: z.literal('holding'), runs: z.array(z.string()) }),
])
export type HostToLane = z.infer<typeof HostToLane>

/** One line of either, read; null for a line that is neither. */
export function wireLine<T>(schema: z.ZodType<T>, line: string): T | null {
  if (!line.trim()) return null
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** Where a home's agent host is: its socket, the lock that makes it one, its log and its calls. */
export interface HostPaths {
  dir: string
  socket: string
  lock: string
  log: string
  /**
   * Left by a host that stopped handing its agents on (`HANDED_AT_MOST`), for the adapter to say
   * once as a warning (`gaveUpSaid`): the log is read by nobody, and its agents wait for Tade.
   */
  gaveUp: string
  /** Where the commands its agents run keep their output and exit (`calls.ts`). */
  calls: string
}

/**
 * Everything beside the stores (`<home>/runs/durable`), so every lane of one home finds the same
 * host untold, whoever started it. The socket goes to `/tmp` under a hash of the folder only where
 * the folder's path is too long to bind one in.
 */
export function hostPaths(dir: string): HostPaths {
  const near = join(dir, 'host.sock')
  const socket =
    Buffer.byteLength(near) <= 100
      ? near
      : join(
          '/tmp',
          `tade-durable-${createHash('sha1').update(dir).digest('hex').slice(0, 12)}.sock`,
        )
  return {
    dir,
    socket,
    lock: join(dir, 'host.lock'),
    log: join(dir, 'host.log'),
    gaveUp: join(dir, 'host.gave-up'),
    calls: join(dir, 'calls'),
  }
}

/**
 * The request id an opening instruction is submitted under: the same words are said once,
 * however many times a lane opens the agent again, and new words — a task started over — are said.
 */
export function openingId(opening: string): string {
  return `tade-opening-${createHash('sha1').update(opening).digest('hex').slice(0, 16)}`
}
