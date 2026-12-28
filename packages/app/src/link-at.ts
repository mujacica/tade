import { type Addressed, linkTo } from '@tade/core/pure'

// Where a link handed out by this window goes (roam P1): **the linked Tade
// Server's address where there is one**, since that is the door that answers
// from anywhere — with this machine named after `?m=` for work that is here,
// so the Server's desk opens it on this machine's tile — and otherwise this
// machine's own away view, the phone's https door before this laptop's own.
// With neither, there is no link that would open, and that is said rather
// than a link copied to nowhere.
//
// Pure: what is linked and where the away view answers, in; a link or why
// not, out. The window's half is `wire/links.ts`.

/** A linked server as a link needs it: what it is called, where, and this machine's id there. */
export interface LinkServer {
  name: string
  url?: string
  device?: string
  /** Whether it keeps this machine's shares (its welcome said `shares`). */
  keepsShares?: boolean
  /** Whether it hands this machine's shares to its people (its welcome said `picks`). */
  takesPicks?: boolean
  /** How its link stands now: `live` while it is up. */
  link?: string
}

/** Where links to this machine's work go. */
export interface LinkAt {
  base: string
  /** This machine's id at `base`, where `base` is a Server's: its `?m=`. */
  machine: string | null
  /** The Server's name, where it is one; null for this machine's own away view. */
  server: string | null
}

/** Said where nothing would answer a link. */
export const NO_LINK =
  'nothing would open a link: turn the away view on (/away) or link a Tade Server'

/** Where links to work here go: the first linked server with an address, else the away view. */
export function linkAtOf(servers: readonly LinkServer[], away: string | null): LinkAt | null {
  const server = servers.find((one) => one.url !== undefined && one.url !== '')
  if (server?.url !== undefined)
    return { base: server.url, machine: server.device ?? null, server: server.name }
  return away === null || away === '' ? null : { base: away, machine: null, server: null }
}

/**
 * Where a share link made here opens (the server half of shares): **the first
 * linked Tade Server with an address that keeps this machine's shares and is
 * linked now**, since it holds them and answers from anywhere; null where none
 * is, and the link opens at this machine's own away view as it always did.
 */
export function shareAtOf(servers: readonly LinkServer[]): string | null {
  const server = sharingServer(servers)
  return server?.url === undefined ? null : new URL(server.url).origin
}

/**
 * The linked Tade Server whose people a share made here may be handed to: the
 * one a link opens at (`shareAtOf`), where its welcome said `picks`; null where
 * none is, and the Share sheet offers links alone.
 */
export function pickAtOf(servers: readonly LinkServer[]): string | null {
  const server = sharingServer(servers)
  return server?.takesPicks === true ? server.name : null
}

function sharingServer(servers: readonly LinkServer[]): LinkServer | undefined {
  return servers.find(
    (one) =>
      one.url !== undefined && one.url !== '' && one.keepsShares === true && one.link === 'live',
  )
}

/** The link to something on this machine, or null where nothing would answer one. */
export function linkHere(at: LinkAt | null, of: Addressed): string | null {
  return at === null ? null : linkTo(at.base, of, at.machine)
}

/** The link to something on a linked server, at its own address; null where it has none. */
export function linkThere(
  servers: readonly LinkServer[],
  server: string,
  of: Addressed,
): string | null {
  const url = servers.find((one) => one.name === server)?.url
  return url === undefined || url === '' ? null : linkTo(url, of)
}
