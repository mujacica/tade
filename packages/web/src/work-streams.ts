import type { Peer, Sink } from './peers.ts'
import type { Told } from './serving.ts'
import {
  HEARTBEAT_MS,
  KEEP_ALIVE,
  NOTICES,
  REVOKED,
  STALL_MS,
  STREAM_OPENING,
  sseFrame,
} from './stream.ts'

// The streams of agents' own work (`work-follow.ts`), and when one ends.
//
// Beside `Streams`, which carries the projection: these have no ring, no
// revision and no snapshot. **Nothing is ever dropped for a page that reads
// slowly**: the next events are only read once it has taken the last ones
// (`ready`), so what waits for it is one frame, and where it got to is a number
// in the record rather than anything kept here.
//
// Pure: no `node:`, no clock, no timer — the beat is the window's.

/** How many of these one device gets, and how many there are altogether. */
export const WORK_PER_DEVICE = 4
export const WORK_TOTAL = 16

/** One page following one agent. */
export class WorkPeer implements Peer {
  readonly device: string
  /** It follows no projection: its own device's, which nothing pushes to. */
  get key(): string {
    return this.device
  }
  until: number
  open = true
  wroteAt: number
  private readonly sink: Sink
  private slowSince: number | null = null
  private readonly waiting: (() => void)[] = []
  private readonly over = new AbortController()

  constructor(device: string, until: number, sink: Sink, now: number) {
    this.device = device
    this.until = until
    this.sink = sink
    this.wroteAt = now
  }

  /** Nobody is reading any more: what is being read for it can stop. */
  get gone(): AbortSignal {
    return this.over.signal
  }

  write(text: string, now: number): void {
    if (!this.open) return
    this.wroteAt = now
    if (!this.sink.write(text)) this.slowSince ??= now
  }

  /** Until it has taken what it was handed, or is over. */
  ready(): Promise<void> {
    if (this.slowSince === null || !this.open) return Promise.resolve()
    return new Promise((resolve) => this.waiting.push(resolve))
  }

  drained(): void {
    this.slowSince = null
    for (const one of this.waiting.splice(0)) one()
  }

  stalledFor(now: number): number {
    return this.slowSince === null ? 0 : now - this.slowSince
  }

  /** Only while it keeps up: a keep-alive behind a frame nobody took says nothing. */
  keepAlive(now: number): void {
    if (this.slowSince === null && now - this.wroteAt >= HEARTBEAT_MS) this.write(KEEP_ALIVE, now)
  }

  close(): void {
    if (!this.open) return
    this.open = false
    this.over.abort()
    for (const one of this.waiting.splice(0)) one()
    this.sink.end()
  }
}

export class WorkStreams {
  private readonly peers: WorkPeer[] = []
  private readonly perDevice: number
  private readonly most: number
  private readonly what: string
  private readonly tell: (told: Told) => void

  constructor(
    opts: {
      perDevice?: number
      total?: number
      /** What one of these follows, for somebody reading. */
      what?: 'agent' | 'terminal'
      tell?: (told: Told) => void
    } = {},
  ) {
    this.perDevice = opts.perDevice ?? WORK_PER_DEVICE
    this.most = opts.total ?? WORK_TOTAL
    this.what = opts.what ?? 'agent'
    this.tell = opts.tell ?? (() => {})
  }

  get count(): number {
    return this.peers.length
  }

  get full(): boolean {
    return this.peers.length >= this.most
  }

  listening(): string[] {
    return this.peers.map((peer) => peer.device)
  }

  /** Open one, or say it is one too many and end it, as `Streams.open` does. */
  open(req: { device: string; until: number; sink: Sink; now: number }): WorkPeer | null {
    const mine = this.peers.filter((peer) => peer.device === req.device)
    if (mine.length >= this.perDevice) {
      const said = `this device already follows ${this.perDevice} ${this.what}s`
      req.sink.write(STREAM_OPENING)
      req.sink.write(sseFrame({ event: 'too_many', data: { said } }))
      req.sink.end()
      return null
    }
    const peer = new WorkPeer(req.device, req.until, req.sink, req.now)
    this.peers.push(peer)
    peer.write(STREAM_OPENING, req.now)
    return peer
  }

  beat(now: number): void {
    for (const peer of [...this.peers]) {
      if (now >= peer.until) {
        this.end(peer, sseFrame({ event: 'revoked', data: { why: REVOKED.expired } }))
      } else if (peer.stalledFor(now) > STALL_MS) {
        const message = `a page following ${this.what === 'agent' ? 'an agent' : 'a terminal'} stopped reading, so its stream was closed`
        this.tell({ type: 'warning', detail: { message, device: peer.device } })
        this.end(peer, null)
      } else peer.keepAlive(now)
    }
  }

  renewed(device: string, until: number): void {
    for (const peer of this.peers) {
      if (peer.device === device) peer.until = Math.max(peer.until, until)
    }
  }

  revoke(device: string, why: keyof typeof REVOKED): void {
    const frame = sseFrame({ event: 'revoked', data: { why: REVOKED[why] } })
    for (const peer of [...this.peers]) if (peer.device === device) this.end(peer, frame)
  }

  endQuietly(): void {
    for (const peer of [...this.peers]) this.end(peer, null)
  }

  closeAll(notice: keyof typeof NOTICES): void {
    const frame = sseFrame({ event: 'notice', data: { kind: notice, said: NOTICES[notice] } })
    for (const peer of [...this.peers]) this.end(peer, frame)
  }

  /** End one, having said why where there is anything to say. */
  end(peer: WorkPeer, frame: string | null): void {
    if (frame !== null) peer.write(frame, peer.wroteAt)
    this.gone(peer)
  }

  gone(peer: WorkPeer): void {
    peer.close()
    const at = this.peers.indexOf(peer)
    if (at >= 0) this.peers.splice(at, 1)
  }
}
