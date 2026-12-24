import type { QueueHolds } from './config.ts'
import { duration } from './runtime.ts'

// "Nobody is here": what the orchestrator is told on a turn Tade starts itself,
// so a question put to the person waits on nobody. Pure: moments in, a
// sentence or null out.

/**
 * How long without a sign of the person before the orchestrator is told nobody
 * is here: past it, a question put to them waits on nobody.
 */
export const AWAY_MS = 15 * 60_000

/**
 * "Nobody is here", told to the orchestrator as a fact on a turn Tade starts
 * itself — or null where somebody has been, lately.
 *
 * **From this window's keyboard.** A key pressed here is a sign; a phone with
 * the page open is not one (`looking.ts` says why): it quiets that phone and
 * nothing else.
 *
 * **A window a person opened is a sign; one a service manager opened is not.**
 * Somebody typed `tade app`, so the opening counts as a key; on an always-on
 * box (`keptByService`) the window came up at three in the morning with nobody
 * there, and counting that would say somebody was.
 *
 * **Their own words are a sign, wherever they typed them.** On a Tade Server
 * nobody ever presses a key in the window: the person talks to it from their
 * laptop or its desk (`askRemote` with `theirs`), so a key alone would say
 * nobody is here a minute after they spoke. The orchestrator's wire holds
 * that back itself (`Orchestrator.tell`, `theirsAt`).
 *
 * **It carries its own rule**, because it is said every time it is true and
 * remembered never: decide what is yours exactly as with them here, park what
 * is theirs, and say what was decided and parked — they read it when they are
 * back. **A proposal is always yours** (`compose.ts`' rule): on ipax, "decide
 * only what was held, park the rest" read as parking two proposals with a
 * clear recommendation for hours, behind an Inbox question nobody saw.
 */
export function nobodyHere(req: {
  /** The newest key or click at this window, in this machine's clock, or null for none. */
  seen: number | null
  /** When this window opened. */
  opened: number
  /** What keeps the window open, or null where a person opened it. */
  keptBy: string | null
  holds: QueueHolds
  now: number
}): string | null {
  const since = req.seen ?? (req.keptBy === null ? req.opened : null)
  if (since !== null && req.now - since < AWAY_MS) return null
  const gone =
    since !== null
      ? `for ${duration(req.now - since)}`
      : `since ${req.keptBy} started this window, ${duration(req.now - req.opened)} ago`
  const held =
    req.holds === 'orchestrator'
      ? 'held queued work is yours too (queue.holds: orchestrator)'
      : 'held queued work is theirs (queue.holds: ask), so park it rather than wait on an answer nobody is there to give'
  return `Nobody has been at a keyboard of theirs or said anything to you ${gone}. Decide what is yours exactly as you would with them here: every proposal, with tade_proposal_decide and a sentence why, and ${held}. Put to them only a real taste, money or trade-off call, and say in a sentence what you decided and what you parked: they read it when they are back.`
}
