import { existsSync, realpathSync } from 'node:fs'
import { connect, createServer, type Server } from 'node:net'
import { fileURLToPath } from 'node:url'

// Runs inside a box, whose network namespace has only loopback: listens on
// 127.0.0.1 and carries each connection to the egress socket bound into the
// box, which is its one way out. Harnesses are pointed at it by their own
// base-URL settings and `HTTPS_PROXY` (`env.ts`); a client that ignores those
// has no route anywhere.
//
// The node writes this very file into the box and runs it with the Node the
// box has (the node's own, bound in read-only) as `node relay.ts <socket>
// <port>`: Node strips its types, so nothing is built and nothing of it is in
// the image.

export const RELAY_PORT = 8080

export function relay(socket: string, port = RELAY_PORT, host = '127.0.0.1'): Promise<Server> {
  const server = createServer((client) => {
    const out = connect(socket)
    client.pipe(out).pipe(client)
    client.on('error', () => out.destroy())
    out.on('error', () => client.destroy())
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve(server))
  })
}

// Run as a program (Node 22 has no `import.meta.main`). Node resolves this
// module's URL through symlinks and leaves argv[1] as it was given, so both are
// compared resolved: on macOS a box's home is under /tmp, which is /private/tmp.
// An argv[1] that is no file (`node -`) is not this module run as a program.
const self = process.argv[1]
if (self && existsSync(self) && realpathSync(self) === fileURLToPath(import.meta.url)) {
  const [socket, port] = process.argv.slice(2)
  if (!socket) throw new Error('usage: relay.ts <egress socket> [port]')
  await relay(socket, port ? Number(port) : RELAY_PORT)
}
