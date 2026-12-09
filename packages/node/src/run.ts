import { join } from 'node:path'
import { LinkClient, type LinkState } from '@tade/protocol/client'
import { signWith } from '@tade/protocol/keys'
import { type LinkedServer, readLinked } from '@tade/protocol/linked'
import type { Reporter } from '@tade/telemetry'
import { nodeHandler } from './link.ts'
import { NodeAgent, type NodeOptions } from './node.ts'
import { FeedPush } from './push.ts'

// The node's process (`tade node run`, under `tade-node.service`): its agent
// opened on its home, and its link to the master — a device of kind `node`,
// dialled out, kept and redialled by `LinkClient` — answering what the master
// asks. It listens for nobody.
//
// **Its keys come from its environment**, one variable each, which the unit
// reads from a file of its own (`KEYS_FILE`, `0600`, beside the node's home):
// the credential the proxy attaches for a route, and an owner's subscription
// token. A box never sees one; the node reads each at the moment a call needs it.

/** Where a node keeps its link to its master: `<home>/master/device.json`. */
export const masterDir = (home: string) => join(home, 'master')

/** The node's keys, one `TADE_NODE_KEY_<NAME>=…` line each, read by its unit. */
export const KEYS_FILE = 'keys.env'

/** The variable a credential is read from: `anthropic` → `TADE_NODE_KEY_ANTHROPIC`. */
export function keyVariable(name: string): string {
  return `TADE_NODE_KEY_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
}

/** A credential by name, out of the environment the node was started with. */
export function secretsFrom(env: NodeJS.ProcessEnv): (name: string) => string | undefined {
  return (name) => {
    const value = env[keyVariable(name)]
    return value === undefined || value === '' ? undefined : value
  }
}

/** The node's home unless said: `TADE_NODE_HOME`, else beside the server's. */
export function nodeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TADE_NODE_HOME || '/var/lib/tade-node'
}

export interface RunningNode {
  readonly agent: NodeAgent
  readonly link: LinkClient
  readonly master: LinkedServer
  /** The node's journal, given to the master over the link (`push.ts`). */
  readonly push: FeedPush
  /** The link closed and the node's own things with it; its boxes are left as they are. */
  stop(): Promise<void>
}

export async function runNode(opts: {
  home: string
  provider: string
  env?: NodeJS.ProcessEnv
  onState?: (state: LinkState, why: string | null) => void
  trouble?: (message: string) => void
  /** Where the node's own trouble goes and its work is timed (`NodeOptions.report`). */
  report?: Reporter
  /** What a test hands the node agent: its routes' upstreams, its relay's port, its harnesses. */
  node?: Pick<NodeOptions, 'routes' | 'relayPort' | 'harnesses' | 'makeIndex' | 'limits'>
}): Promise<RunningNode> {
  const master = await readLinked(masterDir(opts.home))
  if (!master)
    throw new Error(
      `this node is linked to no server: run tade node link <url> --home ${opts.home} first`,
    )
  const secret = secretsFrom(opts.env ?? process.env)
  const agent = await NodeAgent.open({
    home: opts.home,
    name: master.name,
    provider: opts.provider,
    secret,
    ...(opts.trouble ? { trouble: opts.trouble } : {}),
    ...(opts.report ? { report: opts.report } : {}),
    ...opts.node,
  })
  const probe = await agent.provider.probe()
  if (!probe.ok) {
    await agent.close()
    throw new Error(`the ${opts.provider} sandbox provider cannot make boxes here: ${probe.reason}`)
  }
  // Its journal goes to the master as soon as the link is up and whenever it
  // takes a line: the proxy's `usage` is what the server's budgets add up.
  let push: FeedPush | null = null
  const link = new LinkClient({
    url: master.url,
    device: master.device,
    ...(master.origin ? { origin: master.origin } : {}),
    sign: (text) => signWith(master.key.privateKey, text),
    // A node reads no streams and says nothing: it is asked, and gives its journal.
    caps: { streams: false, says: false, acts: false, terminal: false },
    why: {
      streams: 'a node is asked, and reads nothing',
      terminal: 'a node carries its own lanes, and opens nobody else’s',
    },
    node: nodeHandler(agent, secret),
    onState: (state, why) => {
      opts.onState?.(state, why)
      if (state === 'open') void push?.kick()
    },
  })
  const pushing = new FeedPush({
    agent,
    give: (batch) => link.give(batch),
    linked: () => link.status === 'open',
  })
  push = pushing
  const unwatch = agent.onWritten(() => void pushing.kick())
  link.connect()
  return {
    agent,
    link,
    master,
    push: pushing,
    stop: async () => {
      unwatch()
      await pushing.stop()
      await link.close()
      await agent.close()
    },
  }
}
