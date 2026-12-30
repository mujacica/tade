import { TADE } from './tade-id.ts'

// What the drawing needs of a channel's owner (`thread-owners.ts`): who there is to choose
// from, and whom a channel's name says. Apart from the rest because that reads the config.

/** One a channel may belong to, as every surface lists them. */
export interface ChannelOwner {
  id: string
  name: string
  /** There is none any more: only a channel still names it. */
  gone?: true
}

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/**
 * The owner a channel's name says, of those there are: `northwind`, `Northwind` and
 * `northwind-refunds` are Northwind's, by its id or what it is called. The longest that
 * fits; null for none, which is Tade's.
 */
export function ownerNamed(
  owners: readonly { id: string | null; name: string }[],
  name: string,
): string | null {
  const said = slug(name)
  let best: { id: string; size: number } | null = null
  for (const { id, name: called } of owners) {
    if (id === null || id === TADE) continue
    for (const word of [slug(id), slug(called)])
      if (word !== '' && (said === word || said.startsWith(`${word}-`)))
        if (best === null || word.length > best.size) best = { id, size: word.length }
  }
  return best?.id ?? null
}
