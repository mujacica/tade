import { AsyncLocalStorage } from 'node:async_hooks'
import { type Config, orchestratorAbout, orchestratorFor, perCompany } from '@tade/core'
import { putBackAs, seenAs } from '../talks.ts'
import type { Wiring } from './context.ts'

// The window as one orchestrator's own (`orchestrators.ts`): its conversation, whichever is
// in front. What writes a line in a conversation writes it through one of these.

/** The window as one orchestrator's subject sees it: its own conversation, whichever is in front. */
export function talkWire(wire: Wiring, id: string): Wiring {
  // Read many times a frame, so it is made again only where the state moved.
  let kept: { from: Wiring['state']; seen: Wiring['state'] } | null = null
  const seen = () => {
    const from = wire.state
    if (kept?.from !== from) kept = { from, seen: seenAs(from, id) }
    return kept.seen
  }
  return Object.create(wire, {
    state: { get: seen },
    put: { value: (next: Wiring['state']) => wire.put(putBackAs(wire.state, next, id)) },
  }) as Wiring
}

/**
 * The window with the conversation of whoever's this project or task is, for a line Tade
 * says about it. The window itself where there is one orchestrator.
 */
export function wireAbout(wire: Wiring, about: string | null): Wiring {
  if (!perCompany(wire.opts.config)) return wire
  return talkWire(wire, orchestratorAbout(wire.opts.config, about, wire.opts.client.owners))
}

/** Things about projects, apart by whose each is: one list where there is one orchestrator. */
export function byOrchestrator<T extends { project: string }>(
  config: Config,
  all: readonly T[],
): T[][] {
  const apart = new Map<string, T[]>()
  for (const one of all) {
    const id = orchestratorFor(config, one.project)
    apart.set(id, [...(apart.get(id) ?? []), one])
  }
  return [...apart.values()]
}

/** Whom words being handled now were said to, whichever conversation is in front by the time they are answered. */
export const saidTo = new AsyncLocalStorage<string>()

/** Handle something said to one orchestrator: what it asks on the way asks that one (`Orchestrators.spokenTo`). */
export function sayingTo<T>(id: string, fn: () => T): T {
  return saidTo.run(id, fn)
}
