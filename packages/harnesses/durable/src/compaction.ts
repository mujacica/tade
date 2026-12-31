import type { CompactionSettings, HarnessSettings } from '@earendil-works/pi-durable'

// When an agent's conversation is summarised (`agents.compact_tokens`).
//
// Pi Durable compacts when the model's window is nearly full, which on a window of a million tokens
// is never: every request reads the whole conversation again, and one agent was reading 789k tokens
// of it twenty minutes into its work. So the limit is a size rather than a share of the window.

/** What Pi Durable keeps free of a window by itself: a limit this close to it changes nothing. */
const RESERVE = 16_384
/** How far past the limit it may go while the summary is written beside it, before it waits for it. */
export const COMPACT_ROOM = 32_768

/**
 * Compaction for a model with this window: started in the background at `at` tokens. Undefined —
 * Pi Durable's own — where nobody set a limit, the window is not known, or it is too small to reach one.
 */
export function compactionAt(
  at: number | null,
  window: number | null | undefined,
): Pick<CompactionSettings, 'reserveTokens' | 'backgroundTokens'> | undefined {
  if (!at || !window) return undefined
  const reserveTokens = window - at - COMPACT_ROOM
  if (reserveTokens <= RESERVE) return undefined
  return { reserveTokens, backgroundTokens: COMPACT_ROOM }
}

/**
 * The settings an agent's Harness reads at each use: its limit for the model it is on now, so a move
 * to one with another window is followed. `model` is spelled as `refName` spells it.
 */
export function compactionFor(
  at: number | null,
  model: string | null,
  windowOf: (provider: string, modelId: string) => number | null | undefined,
): HarnessSettings | undefined {
  const slash = model?.indexOf('/') ?? -1
  if (!model || slash < 1) return undefined
  const policy = compactionAt(at, windowOf(model.slice(0, slash), model.slice(slash + 1)))
  return policy && { compaction: { modelOverrides: { [model]: policy } } }
}
