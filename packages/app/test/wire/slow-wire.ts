import { connect, createServer, type Server, type Socket } from 'node:net'

// A connection between two Tades on this machine that is as far away as one
// over ssh: every byte arrives `oneWayMs` after it was sent, in the order it
// was sent, and a new connection is open a whole round trip after it was asked
// for, as a channel of ssh's is.

export interface SlowWire {
  readonly port: number
  /** Nothing gets through and nothing new connects, until it is joined again. */
  cut(): void
  join(): void
  close(): Promise<void>
}

export function slowWireTo(port: number, oneWayMs: number): Promise<SlowWire> {
  const open = new Set<Socket>()
  let down = false
  const server: Server = createServer((near) => {
    near.on('error', () => {})
    if (down) return void near.destroy()
    const openAt = Date.now() + 2 * oneWayMs
    const far = connect({ host: '127.0.0.1', port })
    for (const one of [near, far]) {
      open.add(one)
      one.on('error', () => {})
      one.on('close', () => {
        open.delete(one)
        // What was on its way when one end closed still arrives.
        setTimeout(() => {
          near.destroy()
          far.destroy()
        }, oneWayMs)
      })
    }
    // Equal delays, so bytes come out in the order they went in.
    near.on('data', (bytes) => {
      const wait = Math.max(0, openAt - Date.now()) + oneWayMs
      setTimeout(() => far.write(bytes), wait)
    })
    far.on('data', (bytes) => {
      setTimeout(() => near.write(bytes), oneWayMs)
    })
  })
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const at = server.address()
      done({
        port: typeof at === 'object' && at !== null ? at.port : 0,
        cut: () => {
          down = true
          for (const one of open) one.destroy()
        },
        join: () => {
          down = false
        },
        close: async () => {
          for (const one of open) one.destroy()
          await new Promise<void>((closed) => server.close(() => closed()))
        },
      })
    }),
  )
}
