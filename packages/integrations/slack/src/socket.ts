import type { ConnectionNews } from '@tade/integrations-core'

// Slack's Socket Mode, held open: a WebSocket to the URL `apps.connections.open`
// hands out, which says `hello`, then delivers envelopes, each acknowledged
// with its `envelope_id` (https://docs.slack.dev/apis/events-api/using-socket-mode).
//
// **Acknowledged as it arrives, before anything reads it.** Slack sends again
// an envelope not acknowledged within 3 s, so an acknowledgement that waits on
// Tade's own work would turn a slow turn into a repeat; what keeps a repeat
// from being heard twice is the reader's (`seen`, in `index.ts`).
//
// **A refresh loses nothing and repeats nothing.** Slack refreshes a socket
// every few hours: a `disconnect` envelope (`refresh_requested`, or `warning`
// some seconds before) says this one is going. A new one is opened at once,
// and the old one is kept — and what it still delivers is still acknowledged
// and read — until the new one has said `hello`; only then is the old one
// closed. An envelope the old socket took and never acknowledged is sent again
// by Slack on the new one, and read once. A socket that drops without warning
// is opened again with a growing wait. `link_disabled` — Socket Mode turned off
// for the app — is given up on, and said.

/** The waits between tries to open a socket again after one drops, in ms; the last repeats. */
export const BACKOFF_MS = [250, 1_000, 2_000, 5_000, 15_000, 30_000] as const

/** How long a socket may take to say hello before it is given up on and tried again. */
export const HELLO_MS = 10_000

export interface SocketModeOptions {
  /** A fresh socket URL: `apps.connections.open`, with the app-level token. */
  open: () => Promise<string>
  /** Each envelope's payload and type, after it was acknowledged. */
  envelope: (type: string, payload: Record<string, unknown>) => void
  news?: (news: ConnectionNews) => void
  /** The waits after a drop, for a test. */
  backoff?: readonly number[]
}

type Socket = WebSocket

export class SocketMode {
  private readonly opts: SocketModeOptions
  /** The socket envelopes are expected on: the newest that said hello. */
  private live: Socket | null = null
  /** Every socket still open, the one being replaced included. */
  private readonly sockets = new Set<Socket>()
  private closed = false
  private tries = 0
  private retry: NodeJS.Timeout | null = null
  /** A socket being opened: only one at a time. */
  private opening: Promise<void> | null = null

  constructor(opts: SocketModeOptions) {
    this.opts = opts
  }

  /** Open the first socket; resolves once it said hello, and rejects where it never could. */
  start(): Promise<void> {
    return this.openOne()
  }

  private say(kind: ConnectionNews['kind'], said: string): void {
    this.opts.news?.({ kind, said })
  }

  /** Open a socket and resolve once it said hello; what it replaces is closed then. */
  private openOne(): Promise<void> {
    this.opening ??= (async () => {
      const url = await this.opts.open()
      if (this.closed) return
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(url)
        this.sockets.add(socket)
        let hello = false
        const late = setTimeout(() => {
          if (hello) return
          socket.close()
          reject(new Error(`Slack's socket did not say hello within ${HELLO_MS} ms`))
        }, HELLO_MS)
        late.unref?.()
        socket.addEventListener('message', (event) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data)
          let frame: Record<string, unknown>
          try {
            frame = JSON.parse(text) as Record<string, unknown>
          } catch (cause) {
            this.say(
              'unreadable',
              `Slack sent a frame that is not JSON (${String(cause)}); passed over`,
            )
            return
          }
          if (frame.type === 'hello') {
            hello = true
            clearTimeout(late)
            const before = [...this.sockets].filter((one) => one !== socket)
            const refreshed = this.live !== null
            this.live = socket
            this.tries = 0
            for (const old of before) old.close(1000, 'refreshed')
            this.say(
              refreshed ? 'refreshed' : 'up',
              refreshed ? 'Slack’s socket was refreshed' : 'connected to Slack',
            )
            resolve()
            return
          }
          if (frame.type === 'disconnect') {
            if (frame.reason === 'link_disabled') {
              this.say('gave_up', 'Slack turned Socket Mode off for this app (link_disabled)')
              void this.close()
              return
            }
            // A refresh: the next socket now, this one kept until it said hello.
            if (socket === this.live) this.again(0)
            return
          }
          const id = typeof frame.envelope_id === 'string' ? frame.envelope_id : null
          if (id !== null) socket.send(JSON.stringify({ envelope_id: id }))
          const payload = frame.payload
          if (typeof frame.type === 'string' && typeof payload === 'object' && payload !== null)
            this.opts.envelope(frame.type, payload as Record<string, unknown>)
        })
        socket.addEventListener('close', () => {
          clearTimeout(late)
          this.sockets.delete(socket)
          if (!hello) reject(new Error('Slack’s socket closed before it said hello'))
          if (socket !== this.live) return
          this.live = null
          if (this.closed) return
          this.say('down', 'Slack’s socket closed; opening another')
          this.again(this.wait())
        })
        socket.addEventListener('error', () => {
          // A close follows every error, and the close is what is acted on.
        })
      })
    })().finally(() => {
      this.opening = null
    })
    return this.opening
  }

  private wait(): number {
    const backoff = this.opts.backoff ?? BACKOFF_MS
    const ms = backoff[Math.min(this.tries, backoff.length - 1)] ?? 0
    this.tries += 1
    return ms
  }

  /** Open another socket after `ms`, and keep trying while nothing holds. */
  private again(ms: number): void {
    if (this.closed || this.retry !== null) return
    this.retry = setTimeout(() => {
      this.retry = null
      if (this.closed) return
      this.openOne().catch((cause: unknown) => {
        this.say(
          'down',
          `could not open Slack’s socket: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
        if (this.live === null || this.live.readyState !== WebSocket.OPEN) this.again(this.wait())
      })
    }, ms)
    this.retry.unref?.()
  }

  /** Close every socket for good. */
  async close(): Promise<void> {
    this.closed = true
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const closing = [...this.sockets].map(
      (socket) =>
        new Promise<void>((resolve) => {
          if (socket.readyState === WebSocket.CLOSED) return resolve()
          socket.addEventListener('close', () => resolve())
          socket.close(1000, 'closed by Tade')
          setTimeout(resolve, 1_000).unref?.()
        }),
    )
    await Promise.all(closing)
    this.sockets.clear()
    this.live = null
  }
}
