import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { refusedName } from '@tade/core'
import type { Declared, RequiredProgram } from '@tade/core/programs'

// The address a server with no public name of its own is given (design
// §10.1 step 4, §10.2 step 3): a Cloudflare tunnel, run by cloudflared.
//
// **Two halves, split where root is.** Making a *named* tunnel needs the
// owner's Cloudflare token, which belongs on the desk and never on a command
// line: so the desk asks Cloudflare's API to make the tunnel, route the name
// to it and give the token cloudflared runs it with (`makeTunnel`), and keeps
// that token in the server's home, `0600` (`keepTunnel`). Putting cloudflared
// on the machine needs root, and moving the server to its new address is
// writing its units again: both are the install's (`--tunnel`), so the step
// says that command rather than half-doing it as `tade-server`.
//
// A *quick* tunnel (`--tunnel quick`, a `trycloudflare.com` name with no
// account) is the install's alone: its name is whatever cloudflared was given
// when it started, and a new one each time it starts again. A passkey is held
// to the name it was made at, so a quick tunnel is for setting up, and step 3
// stays unfinished until the server has a name that stays.
//
// **Nothing here overwrites what is there.** A DNS record already at the name
// is refused, in words, rather than replaced; a tunnel this server made
// before, under its own name, is used again, so a step that failed halfway
// can be pressed again.

/** cloudflared: declared by what needs it, as every program Tade runs is. */
export const CLOUDFLARED: RequiredProgram = {
  command: 'cloudflared',
  title: 'Cloudflare Tunnel (cloudflared)',
  why: 'giving a server with no public name of its own one, through a Cloudflare tunnel',
  versionArgs: ['--version'],
  optional: true,
  install: {
    instead: {
      linux:
        'the Tade Server install script puts a pinned cloudflared release in place with --tunnel',
    },
  },
}

/** What the tunnel step needs of the machine. */
export const TUNNEL_PROGRAMS: readonly RequiredProgram[] = [CLOUDFLARED]

/**
 * What the tunnel step needs, in the shape the ports' declarations are folded
 * in (`programsNeeded`, as `also`): so cloudflared is a row on the Programs
 * list a person reads rather than a declaration nothing folds in.
 *
 * In use where the server's home has a named tunnel the desk made — what the
 * install's `--tunnel` runs. A quick tunnel leaves nothing in the home, so it
 * reads as not in use; cloudflared is optional either way. A home this user
 * cannot read is a server that is not theirs to set up, which reads the same.
 */
export function tunnelDeclared(home: string): Declared[] {
  return [
    {
      what: 'the Cloudflare tunnel',
      inUse: existsSync(join(home, TUNNEL_MADE)),
      programs: TUNNEL_PROGRAMS,
    },
  ]
}

/** Where the token cloudflared runs a named tunnel with is kept, as `TUNNEL_TOKEN=…`: its unit's environment file. */
export const TUNNEL_ENV = 'tunnel.env'
/** What was made, without the token: the step's fold reads it. */
export const TUNNEL_MADE = 'tunnel.json'

/** A quick tunnel's name, as cloudflared prints it. */
const QUICK = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/

/** The quick tunnel's address in what cloudflared printed; null where it has not said one. */
export function quickTunnelIn(log: string): string | null {
  return QUICK.exec(log)?.[0] ?? null
}

/** Whether an origin is a quick tunnel's, whose name goes when cloudflared starts again. */
export function isQuickTunnel(origin: string): boolean {
  return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)
}

/** A name a tunnel may be made for: lower case, two labels at least, nothing after it. */
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** What a Cloudflare API token looks like: what the dashboard hands out. */
const CF_TOKEN = /^[A-Za-z0-9_-]{30,200}$/

/** Why a name cannot be a tunnel's, or null where it can. */
export function tunnelNameProblem(name: string): string | null {
  if (!HOSTNAME.test(name)) return `${name} is not a name like tade.example.com`
  if (name.endsWith('.trycloudflare.com')) return 'a trycloudflare.com name is a quick tunnel’s'
  return refusedName(name)
}

/** What a named tunnel was made as: everything but its token. */
export interface TunnelMade {
  /** The name it serves: `tade.example.com`. */
  name: string
  /** Cloudflare's id for the tunnel. */
  tunnel: string
  account: string
  zone: string
}

/** Cloudflare refused, or could not be reached: said in words, the token never in them. */
export class TunnelRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TunnelRefused'
  }
}

const API = 'https://api.cloudflare.com/client/v4'

interface Answer<T> {
  success: boolean
  errors?: Array<{ code?: number; message?: string }>
  result: T
}

/**
 * A named tunnel made on the owner's account with their zone-scoped token
 * (Zone › DNS › Edit and Account › Cloudflare Tunnel › Edit): the zone found
 * from the name, the tunnel made (or this server's from before, used again),
 * its one route — `name` → `service` — set, the name's CNAME made, and the
 * token cloudflared runs it with. Throws `TunnelRefused` in words.
 */
export async function makeTunnel(opts: {
  token: string
  name: string
  /** Where the tunnel delivers to on this machine: the server's own listener. */
  service: string
  fetch?: typeof fetch
}): Promise<TunnelMade & { runWith: string }> {
  const problem = tunnelNameProblem(opts.name)
  if (problem) throw new TunnelRefused(problem)
  if (!CF_TOKEN.test(opts.token))
    throw new TunnelRefused('that is not the shape of a Cloudflare API token')
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  const ask = async <T>(what: string, path: string, init?: RequestInit): Promise<T> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    let status = 0
    let text = ''
    try {
      const answer = await doFetch(`${API}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
        signal: controller.signal,
      })
      status = answer.status
      text = await answer.text()
    } catch (cause) {
      throw new TunnelRefused(
        `Cloudflare could not be reached to ${what}: ${
          controller.signal.aborted ? 'no answer within 15 seconds' : (cause as Error).message
        }`,
      )
    } finally {
      clearTimeout(timer)
    }
    let body: Answer<T> | null
    try {
      body = JSON.parse(text) as Answer<T>
    } catch (cause) {
      // Cloudflare's API answers JSON; anything else is somebody else's page, said as such.
      throw new TunnelRefused(
        `Cloudflare's answer to ${what} was not its API's (${status}): ${(cause as Error).message}`,
      )
    }
    if (body?.success) return body.result
    const said = (body?.errors ?? [])
      .map((one) => `${String(one.message ?? '').slice(0, 200)}${one.code ? ` (${one.code})` : ''}`)
      .join('; ')
    throw new TunnelRefused(
      `Cloudflare would not ${what}: ${said || `it answered ${status}`}${
        status === 401 || status === 403
          ? '. The token needs Zone › DNS › Edit on the zone and Account › Cloudflare Tunnel › Edit'
          : ''
      }`,
    )
  }

  // The zone is the longest suffix of the name the token can see.
  const labels = opts.name.split('.')
  let zone: { id: string; name: string; account: { id: string } } | null = null
  for (let i = 0; i < labels.length - 1 && zone === null; i++) {
    const tried = labels.slice(i).join('.')
    const found = await ask<Array<{ id: string; name: string; account: { id: string } }>>(
      `find the zone ${tried}`,
      `/zones?name=${encodeURIComponent(tried)}`,
    )
    zone = found[0] ?? null
  }
  if (zone === null)
    throw new TunnelRefused(
      `no zone this token can see holds ${opts.name}: the token is scoped to the zone the name is in`,
    )
  const account = zone.account.id

  const records = await ask<Array<{ type: string; content: string }>>(
    `read the records at ${opts.name}`,
    `/zones/${zone.id}/dns_records?name=${encodeURIComponent(opts.name)}`,
  )
  const tunnelName = `tade-${opts.name}`
  const before = await ask<Array<{ id: string }>>(
    'look for a tunnel this server made before',
    `/accounts/${account}/cfd_tunnel?is_deleted=false&name=${encodeURIComponent(tunnelName)}`,
  )
  let tunnel = before[0]?.id ?? null
  const ours = (record: { type: string; content: string }) =>
    tunnel !== null && record.type === 'CNAME' && record.content === `${tunnel}.cfargotunnel.com`
  const theirs = records.filter((record) => !ours(record))
  if (theirs.length > 0)
    throw new TunnelRefused(
      `${opts.name} already has a ${theirs[0]?.type} record in Cloudflare, which this would replace: take it away there, or choose another name`,
    )
  if (tunnel === null) {
    const made = await ask<{ id: string }>('make the tunnel', `/accounts/${account}/cfd_tunnel`, {
      method: 'POST',
      body: JSON.stringify({ name: tunnelName, config_src: 'cloudflare' }),
    })
    tunnel = made.id
  }
  await ask(
    'route the name to this server',
    `/accounts/${account}/cfd_tunnel/${tunnel}/configurations`,
    {
      method: 'PUT',
      body: JSON.stringify({
        config: {
          ingress: [{ hostname: opts.name, service: opts.service }, { service: 'http_status:404' }],
        },
      }),
    },
  )
  if (records.length === 0)
    await ask(`point ${opts.name} at the tunnel`, `/zones/${zone.id}/dns_records`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'CNAME',
        name: opts.name,
        content: `${tunnel}.cfargotunnel.com`,
        proxied: true,
        comment: 'Tade Server',
      }),
    })
  const runWith = await ask<string>(
    'give the token the tunnel runs with',
    `/accounts/${account}/cfd_tunnel/${tunnel}/token`,
  )
  if (typeof runWith !== 'string' || !/^[A-Za-z0-9+/=_-]{20,}$/.test(runWith))
    throw new TunnelRefused('Cloudflare gave a tunnel token of a shape cloudflared would not take')
  return { name: opts.name, tunnel, account, zone: zone.id, runWith }
}

/**
 * The tunnel's token kept for cloudflared's unit, `0600` before it holds
 * anything, and what was made beside it without the token.
 */
export function keepTunnel(home: string, made: TunnelMade & { runWith: string }): void {
  const env = join(home, TUNNEL_ENV)
  const beside = `${env}.new`
  writeFileSync(beside, '', { mode: 0o600 })
  chmodSync(beside, 0o600)
  writeFileSync(beside, `TUNNEL_TOKEN=${made.runWith}\n`)
  renameSync(beside, env)
  const { runWith: _token, ...kept } = made
  writeFileSync(join(home, TUNNEL_MADE), `${JSON.stringify(kept, null, 2)}\n`)
}

/** The named tunnel made here, as kept; null where none was, or it does not say one. Throws where it cannot be read. */
export function readTunnel(home: string): TunnelMade | null {
  let text: string
  try {
    text = readFileSync(join(home, TUNNEL_MADE), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  let read: Partial<TunnelMade> | null
  try {
    read = JSON.parse(text) as Partial<TunnelMade> | null
  } catch (cause) {
    // Not a file nobody made: one that cannot be read is said, never read as no tunnel.
    throw new Error(
      `${join(home, TUNNEL_MADE)} is not what the desk wrote: ${(cause as Error).message}`,
    )
  }
  return typeof read?.name === 'string' &&
    typeof read.tunnel === 'string' &&
    typeof read.account === 'string' &&
    typeof read.zone === 'string'
    ? { name: read.name, tunnel: read.tunnel, account: read.account, zone: read.zone }
    : null
}
