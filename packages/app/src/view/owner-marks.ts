import { type ChannelOwner, printable, TADE } from '@tade/core/pure'
import type { ThreadsFacts } from '../frame.ts'
import type { Row } from '../ui.ts'
import { badgesOf } from './rail.ts'

// Whose a channel is, as the window draws it: the orchestrator's letter on its
// colour, as the rail draws a machine's, its name always somewhere beside it.
//
// Pure, like every region.

export interface OwnerShown extends ChannelOwner {
  letter: string
  /** Null for one that is gone: grey, and its letter a `?`. */
  tone: number | null
}

/** Every orchestrator a channel may belong to, with its mark; none where there is one. */
export function ownersShown(facts: Pick<ThreadsFacts, 'owners'>): OwnerShown[] {
  const all = facts.owners?.all ?? []
  return ownersMarked(all)
}

/** The letters and colours the page's own list of orchestrators gives them (`talks.js`). */
export function ownersMarked(all: readonly ChannelOwner[]): OwnerShown[] {
  const badges = badgesOf(all.map((one) => ({ name: one.name, here: false })))
  return all.map((one, i) => ({
    ...one,
    letter: one.gone ? '?' : (badges[i]?.letter ?? '?'),
    tone: one.gone ? null : (badges[i]?.tone ?? null),
  }))
}

/** The one with an id, and Tade's where nothing says; null where there is one orchestrator. */
export function ownerShown(
  facts: Pick<ThreadsFacts, 'owners'>,
  id: string | undefined,
): OwnerShown | null {
  if (facts.owners === undefined) return null
  return ownersShown(facts).find((one) => one.id === (id ?? TADE)) ?? null
}

/** Its mark, put on a row: `[N]`, three columns. */
export function markOwner(row: Row, owner: OwnerShown): Row {
  return row.ownerMark(owner.letter, owner.tone)
}

/** Its name, saying so where nobody answers for it. */
export const ownerName = (owner: ChannelOwner): string =>
  `${printable(owner.name)}${owner.gone ? ' · nobody answers' : ''}`
