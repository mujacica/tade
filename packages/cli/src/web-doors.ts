// Where `tade web` says the away view listens, worked out from what it read.
// Apart from `commands/web.ts`, which only the binary runs (`UNSEEN` in
// `scripts/coverage-floors.ts`), so the sentence is measured where its test
// holds it.

/** What the sentence is made of: how it binds, and the doors beside that. */
export interface Doors {
  bind: 'loopback' | 'lan'
  /** The name the internet reaches it by through Caddy, or null. */
  publicName: string | null
  /** The home network's https door, or null where it is off. */
  network: { name: string } | null
}

/**
 * Where it listens, as the first line says it — every door, as the window's
 * panel draws them: this machine (or every interface, for `lan`), the home
 * network's https name, and the public name.
 *
 * "Alone" only where it is: the home network's door is a second listener on
 * every interface (on by default), and a public name is another, Caddy's — a
 * machine with either is reachable from more than itself.
 */
export function listening(said: Doors): string {
  const here = said.bind === 'lan' ? 'on, listening on the network' : 'on, on this machine'
  const also = [
    ...(said.network === null ? [] : [`on your home network over https as ${said.network.name}`]),
    ...(said.publicName === null ? [] : [`on the internet as ${said.publicName}`]),
  ]
  const last = also.pop()
  if (last === undefined) return said.bind === 'lan' ? here : `${here} alone`
  return `${[here, ...also].join(', ')} and ${last}`
}
