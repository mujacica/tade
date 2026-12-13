import { join } from 'node:path'
import { LinkClient, type LinkState } from '@tade/protocol/client'
import { signWith } from '@tade/protocol/keys'
import { type LinkedServer, readLinked } from '@tade/protocol/linked'
import { KEYS_FILE, secretsFrom, writeNodeKey } from '@tade/server/node-keys'
import type { Reporter } from '@tade/telemetry'
import { nodeHandler } from './link.ts'
import { NodeAgent, type NodeOptions } from './node.ts'
import { FeedPush } from './push.ts'

// The node's process (`tade node run`, under `tade-node.service`): its agent
// opened on its home, and its link to the master — a device of kind `node`,
// dialled out, kept and redialled by `LinkClient` — answering what the master
// asks. It listens for nobody.
//
// **Its keys are a file of its own** (`KEYS_FILE`, `0600`, in the node's
// home), one `TADE_NODE_KEY_<NAME>` line each, a variable of that name in its
// environment winning: the credential the proxy attaches for a route, and an
// owner's subscription token. A box never sees one; the node reads each at the
// moment a call needs it, **from the file as it is then**, so a key the
// server's wizard keeps is used by the next call with no restart.

/** Where a node keeps its link to its master: `<home>/master/device.json`. */
export const masterDir = (home: string) => join(home, 'master')

// The node's keys (`KEYS_FILE` in its home), one reader and one writer for
// the node and the server's wizard alike.
export { KEYS_FILE, keyVariable, secretsFrom } from '@tade/server/node-keys'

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
  node?: Pick<
    NodeOptions,
    | 'routes'
    | 'relayPort'
    | 'harnesses'
    | 'makeIndex'
    | 'limits'
    | 'reportMs'
    | 'labels'
    | 'maxBoxes'
  >
  /** The Tade it runs, as its reports say. */
  version?: string
  /** What it is labelled, and the most boxes it takes (`NodeOptions`). */
  labels?: readonly string[]
  maxBoxes?: number
}): Promise<RunningNode> {
  const master = await readLinked(masterDir(opts.home))
  if (!master)
    throw new Error(
      `this node is linked to no server: run tade node link <url> --home ${opts.home} first`,
    )
  const secret = secretsFrom(opts.env ?? process.env, join(opts.home, KEYS_FILE))
  const agent = await NodeAgent.open({
    home: opts.home,
    name: master.name,
    provider: opts.provider,
    secret,
    // What it signs its owner in to in a box, kept where it reads its keys.
    keep: (name, value) => writeNodeKey(join(opts.home, KEYS_FILE), name, value),
    ...(opts.trouble ? { trouble: opts.trouble } : {}),
    ...(opts.report ? { report: opts.report } : {}),
    ...(opts.version ? { version: opts.version } : {}),
    ...(opts.labels ? { labels: opts.labels } : {}),
    ...(opts.maxBoxes ? { maxBoxes: opts.maxBoxes } : {}),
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
    node: nodeHandler(agent),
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
