// Where a node keeps its things, on its own: whether this machine is one is asked by every window,
// and the package's index loads the whole node to answer it.

/** The node's home unless said: `TADE_NODE_HOME`, else beside the server's. */
export function nodeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TADE_NODE_HOME || '/var/lib/tade-node'
}
