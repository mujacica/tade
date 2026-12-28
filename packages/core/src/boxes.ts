import { z } from 'zod'
import { refusedName } from './domain.ts'
import { publicName } from './public-listener.ts'

// What a Tade Server's boxes may reach and consume beyond their own route and
// their provider's defaults.
//
// A box's one way out is its node's egress proxy, and a tunnel through it is
// refused unless its `host:port` is on that box's allow-list
// (`@tade/egress`'s `tunnel`). The list a box's route gives it is fixed in code
// — a subscription box tunnels to its vendor (`SUBSCRIPTIONS`), a key route's
// box to nothing — so an agent in one could not reach GitHub or npm to run its
// checks or push. `boxes.allow` is the rest: written by a person in the
// server's config, read by the server at each box's start and sent with it
// (`BoxStart.allow` on the wire), and added by the node to what the route
// gives. Empty by default, so nothing is reachable that was not before.
//
// It widens what every agent on the server may reach, so the whole `boxes`
// section is `never` for the orchestrator (`settingReach`): a sentence an
// agent read must not be able to open a tunnel. The proxy's other checks still
// hold for a listed host — every address it resolves to public, the TLS
// server name the one asked for — and nothing is intercepted.

/**
 * A tunnel as the proxy compares one: a host name in lower case, a colon and a
 * port. A name and only a name — no scheme, path, wildcard or address range —
 * because the proxy matches it exactly, and an IP literal would skip the
 * public-address check's point, which is that a name is resolved and looked at.
 */
export const TUNNEL =
  /^(?=[^:]{1,253}:)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?:\d{1,5}$/

/** What one person's tasks may spend on a server in a UTC day, in dollars, unless `boxes.budgets` says. */
export const PERSON_DAY_USD = 40

/** What everything on a server may spend in a UTC month, in dollars, unless `boxes.budgets` says. */
export const ORG_MONTH_USD = 600

/** The most tunnels the list may name: far past any server's, and what `tade/1` carries. */
export const TUNNELS_MOST = 64

const Tunnel = z
  .string()
  .regex(
    TUNNEL,
    'a tunnel is a host name in lower case and its port, as github.com:443 — no scheme, path, wildcard or address',
  )
  .refine((tunnel) => {
    const port = Number(tunnel.slice(tunnel.lastIndexOf(':') + 1))
    return port >= 1 && port <= 65_535
  }, 'a port is from 1 to 65535')

/**
 * `boxes` in the config: what a server's boxes may reach beside their route's
 * own, and the resources each new one gets. Read only by a Tade Server.
 */
export const BoxesConfigSchema = z
  .strictObject({
    /**
     * Tunnels every box on this server may open through its node's proxy, as
     * `host:port`, beside its route's own: `github.com:443` and
     * `registry.npmjs.org:443` for an agent to push and install. A box takes
     * the list it was started with, so a change reaches the next box started.
     */
    allow: z.array(Tunnel).max(TUNNELS_MOST).default([]),
    /**
     * CPU and memory every new agent box on this server gets, read at its start
     * and sent as `BoxStart.limits`; a box keeps the limits it started with.
     * Memory is in gibibytes, as a blueprint's `limits.memory` is. The defaults
     * match the providers' own (`DEFAULT_LIMITS`). On ipax, which raises every
     * agent box to four CPUs and 8 GiB, the server's `config.yaml` says:
     *
     * ```yaml
     * boxes:
     *   limits: { cpus: 4, memory: 8 }
     * ```
     *
     * gVisor still sets `MemorySwapMax=0`: past its memory a box is ended, never
     * pushed into the machine's swap.
     */
    limits: z
      .strictObject({
        cpus: z.number().positive().max(256).default(2),
        /** Memory, in gibibytes. */
        memory: z.number().positive().max(1024).default(6),
      })
      .prefault({}),
    /**
     * The name a server's previews are served under (design §14.3 #9): a
     * preview of a port in a box is at `https://<id>.<previews>/`, its own
     * origin and never the desk's, so a page a box serves can read nothing
     * of the desk's. Empty is no previews. The name and every name under it
     * must reach this server — a wildcard DNS record and the tunnel's or
     * Caddy's route for `*.<previews>` — which is the person's to set up.
     * Read at each preview's opening and each request, so a change holds at
     * once; previews opened at the old name stop being served there.
     */
    previews: z
      .string()
      .refine((name) => name === '' || publicName(name), {
        message:
          'a host name such as preview.example.com: no scheme, port, path, wildcard or address',
      })
      .refine((name) => refusedName(name) === null, {
        message: 'tade.sh and the names under it are the installer’s, not a server’s previews',
      })
      .default(''),
    /**
     * Whether a node whose provider is hosted and billed by use (a cloud
     * sandbox, not your own hardware) may take a box, and how much it may cost
     * in a UTC month (design §11: "hosted burst only if allowed, every own node
     * is full, and the budget allows"). Never, unless a person says: it spends
     * money your own machines would not. Read at each box's start.
     */
    burst: z
      .strictObject({
        allowed: z.boolean().default(false),
        month_usd: z.number().min(0).max(100_000).default(0),
      })
      .prefault({}),
    /**
     * What a team's server's boxes may spend on models, beside each task's
     * own budget (design §12.4): one person's tasks in a UTC day, everything
     * on every node in a UTC month, and optionally one turn. Each node's
     * egress proxy refuses a call past any of them, and is handed these by
     * the server as its config reads on every node's report (`tade/1`'s
     * `limits`) — so a change holds within one report's time, on every node,
     * with nothing restarted. A node the server has not told yet holds the
     * defaults (`DEFAULT_LIMITS`). The turn ceiling is null until somebody
     * writes one: a cap nobody chose is a stop nobody asked for.
     */
    budgets: z
      .strictObject({
        person_day_usd: z.number().positive().max(100_000).default(PERSON_DAY_USD),
        month_usd: z.number().positive().max(1_000_000).default(ORG_MONTH_USD),
        turn_usd: z.number().positive().max(100_000).nullable().default(null),
      })
      .prefault({}),
  })
  .prefault({})

export type BoxesConfig = z.infer<typeof BoxesConfigSchema>
