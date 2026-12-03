import { type CopyFrame, copyFrame } from './copies.ts'
import type { Part } from './parts.ts'
import type { Delta, Snapshot } from './protocol.ts'
import type { Told } from './serving.ts'
import {
  type Cursor,
  deltaFrame,
  epochFrame,
  HEARTBEAT_MS,
  KEEP_ALIVE,
  NOTICES,
  overBudget,
  PER_DEVICE,
  type Pending,
  REVOKED,
  Ring,
  resumeFrom,
  STALL_MS,
  STREAM_OPENING,
  snapshotFrame,
  sseFrame,
  TOTAL,
} from './stream.ts'
import { WorkStreams } from './work-streams.ts'

// Who is listening, what each of them has had, and when one of them stops
// being worth writing to.
//
// Pure, like `stream.ts`: **no clock and no timer.** The moment arrives as an
// argument and the beat belongs to the window, which is the same decision
// `reading.ts` already made and for the same reason — the window draws four
// times a second and already has a beat, so a second one here would be a timer
// nobody can see the cost of. A heartbeat is therefore *"has this stream been
// silent for fifteen seconds"* asked on a beat, not an interval per connection:
// one of those is bounded by the number of peers and the other is bounded by
// nothing.
//
// What writes bytes is `Sink`, which `server.ts` makes out of a
// `ServerResponse`. Nothing here imports `node:`, so the whole of the
// behaviour below — the caps, the fan-out, the backpressure, the stall, the
// revocation — is a table test over a fake sink rather than twenty sockets.
//
// **A ring per device, not per server.** Each device has a projector of its
// own (`readingFor`), with its own revisions, so one ring would replay one
// device's deltas into a page whose cursor is another's.

/** Where a frame's bytes go. One line of it per peer, and nothing else. */
export interface Sink {
  /**
   * Hand bytes over.
   *
   * `false` is Node's own answer when the socket's buffer is past its mark —
   * the bytes are still accepted, so this is "the peer is not keeping up"
   * rather than "that was not written". What is done about it is to **stop
   * handing it deltas**, which is the only bound that actually holds when the
   * thing underneath buffers for you.
   */
  write(text: string): boolean
  end(): void
}

/** What one stream is, as the window has it to count and to close. */
export interface Peer {
  readonly device: string
  /** Whether anything more will be written to it. */
  readonly open: boolean
}

export interface OpenRequest {
  device: string
  /** When this device's session runs out, as a moment. */
  until: number
  /** Where the client says it got to. Null for a new tab. */
  cursor: Cursor | null
  sink: Sink
  /**
   * The whole projection, built **only if a snapshot is what gets sent**.
   *
   * A function and not a value, so a reconnection that can be answered out of
   * the ring costs no projection at all — which is the common case and the
   * one worth being cheap.
   */
  snapshot: () => Snapshot
  /**
   * The other machines' copies, as the frames a stream opens with
   * (`Copies.opening`) — written after the door's own projection, and again
   * after a snapshot owed to a page that fell behind. Handed what the page
   * said it holds (`held`) on opening, and null after a resync, when every
   * copy goes whole. Absent is none: only the person's own device is sent
   * any (`sentCopies`, `wire/web.ts`).
   */
  copies?: (held: ReadonlyMap<string, Cursor> | null) => readonly string[]
  /** Which revision of each copy the page says it holds (`copiesHeldOf`), so one it has is not sent again. */
  held?: ReadonlyMap<string, Cursor>
  /**
   * Whether the page asked for the window and nothing else (`windowOnlyOf`):
   * the full view, which reads none of the projection's frames. Such a stream
   * is sent no snapshot, delta, resync or copy — `snapshot` is never called for
   * it — and everything else a stream is told.
   */
  windowOnly?: boolean
  /** Whether the page asked to be sent what is being written between beats (`parts.ts`). */
  parts?: boolean
  /**
   * The revision this device's projection has reached.
   *
   * The window's, out of its own projector, and **not** read off the ring: a
   * server that has been up for an hour with nobody connected has advanced
   * its revision many times and kept no delta, so a ring's newest entry is a
   * lower number than the truth — and comparing a client's cursor against it
   * would answer "from the future" to a perfectly good reconnection.
   */
  rev: number
  now: number
}

/** What opening came to. */
export type Opened =
  /** It is open; the opening frames have already been written. */
  | { kind: 'open'; peer: Peer }
  /**
   * This device already has its allowance, and has been **told so and closed**
   * — the frame and the `end()` have happened, because the stream was opened
   * far enough to say why. A hang would be the alternative, and a named error
   * is the whole point.
   */
  | { kind: 'too_many' }

export interface StreamOptions {
  perDevice?: number
  total?: number
  /** How many deltas each device's ring keeps. */
  ring?: number
  /**
   * Where a line about a stream goes: a journal line, as the server's are, so
   * there is one shape from this subsystem to the journal and the type holds
   * it. Never throws, never blocks.
   */
  tell?: (told: Told) => void
}

/**
 * Every live stream, grouped by the device it belongs to.
 *
 * The one object the window holds and the server opens into. Everything it
 * decides is bounded: the number of peers, the number of deltas kept, and how
 * much may be outstanding for one of them before its deltas stop being worth
 * sending.
 */
export class Streams {
  /** The pages following an agent's own work: theirs to end when these are (`work-streams.ts`). */
  readonly work: WorkStreams
  /** The pages with a terminal open, ended the same way (`shell-follow.ts`). */
  readonly shells: WorkStreams
  private readonly peers: Held[] = []
  private readonly rings = new Map<string, Ring>()
  private readonly perDevice: number
  private readonly most: number
  private readonly ringSize: number
  private readonly tell: (told: Told) => void
  /** The epoch every frame is stamped with. Set once, by the window. */
  private epoch = ''
  private stopping = false
  /** The frame saying this listener's own code changed since it started, once it has. */
  private restart: string | null = null

  constructor(opts: StreamOptions = {}) {
    this.perDevice = Math.max(1, opts.perDevice ?? PER_DEVICE)
    this.most = Math.max(1, opts.total ?? TOTAL)
    this.ringSize = opts.ring ?? 0
    const tell = opts.tell
    this.tell = (told) => {
      try {
        tell?.(told)
      } catch {
        // A reporter that throws is not a reason a stream dies. The same rule
        // the server already holds for `tell`.
      }
    }
    this.work = new WorkStreams({ tell: this.tell })
    this.shells = new WorkStreams({ tell: this.tell, what: 'terminal' })
  }

  /** The streams that are not the projection's, which live and end as these do. */
  private get beside(): readonly WorkStreams[] {
    return [this.work, this.shells]
  }

  /** The server lifetime every frame belongs to. Minted once, per start. */
  use(epoch: string): void {
    this.epoch = epoch
  }

  get count(): number {
    return this.peers.length
  }

  /** Whether the total cap is reached, which the server answers `503` to. */
  get full(): boolean {
    return this.peers.length >= this.most
  }

  /**
   * The devices somebody is listening for, on any stream — the full view's
   * too: who is reading, which the strip counts and a session's end is
   * decided against. Which projections to build is `projected`.
   */
  listening(): string[] {
    return [
      ...new Set([
        ...this.peers.map((peer) => peer.device),
        ...this.beside.flatMap((one) => one.listening()),
      ]),
    ]
  }

  /**
   * The devices with a stream that is sent the projection: what the window
   * reads to decide which projections to build on a beat. A device nobody has
   * such a stream open for is a projection nobody asked for — one whose only
   * stream is the full view's (`windowOnly`) included, since nothing of a
   * projection is ever sent down it. Its overview opening later is brought
   * level first (`WebReading.level`), so skipping it here costs that page
   * nothing.
   */
  projected(): string[] {
    return [...new Set(this.peers.filter((peer) => peer.projection).map((peer) => peer.device))]
  }

  /**
   * Open one, having already decided it is allowed in.
   *
   * The opening frames are written here rather than by the caller, because
   * what they are is a property of the cursor and the ring: a client that can
   * be caught up gets its deltas and no snapshot, and a client that cannot
   * gets told `resync` *before* the snapshot so the page can say it lost its
   * place rather than redrawing with no explanation.
   */
  open(req: OpenRequest): Opened {
    const mine = this.peers.filter((peer) => peer.device === req.device)
    if (mine.length >= this.perDevice) {
      req.sink.write(STREAM_OPENING)
      req.sink.write(
        sseFrame({
          event: 'too_many',
          data: { said: `this device already has ${this.perDevice} live connections` },
        }),
      )
      req.sink.end()
      this.warn('a fifth stream for one device was refused', req.device)
      return { kind: 'too_many' }
    }

    const ring = this.ringFor(req.device)
    const held = new Held(req.device, req.until, req.sink, req.now, {
      snapshot: req.snapshot,
      copies: req.copies ?? (() => []),
      held: req.held ?? null,
      projection: req.windowOnly !== true,
      parts: req.parts === true && req.windowOnly !== true,
    })
    this.peers.push(held)
    held.send(STREAM_OPENING, req.now)
    // The full view's first word: which start of this server it is talking
    // to, which its drawing was built by or was not (`full.js`).
    if (!held.projection) held.send(epochFrame(this.epoch), req.now)
    // A page that opens after the code changed is told too: it is the one
    // most likely to be the new screen asking for the new route.
    if (this.restart !== null) held.send(this.restart, req.now)
    // The full view: its frames are the window's (`window`), sent as they come.
    if (!held.projection) return { kind: 'open', peer: held }

    const resume = resumeFrom(req.cursor, this.epoch, req.rev, ring.held)
    if (resume.kind === 'replay') {
      for (const delta of ring.since(resume.from)) {
        held.send(sseFrame(deltaFrame(this.epoch, delta)), req.now)
      }
      // A client that was already level gets nothing but the keep-alive
      // rhythm, which is correct and is the case a test has to cover: the
      // tempting shape — always open with a snapshot — is a whole projection
      // down a phone's connection every time a tunnel blinks. The other
      // machines' copies are not in the ring, so they go whole.
      held.sendCopies(req.now, true)
      return { kind: 'open', peer: held }
    }
    if (resume.kind === 'resync') {
      held.sendWhole(
        sseFrame({
          event: 'resync',
          data: { why: 'behind', said: 'this page was too far behind to catch up' },
        }),
        req.now,
      )
      this.warn(`a stream resynced: ${resume.why}`, req.device)
    }
    held.sendWhole(sseFrame(snapshotFrame(req.snapshot())), req.now)
    held.sendCopies(req.now, resume.kind !== 'resync')
    return { kind: 'open', peer: held }
  }

  /**
   * The other machines' copies moved: each frame to every stream of the
   * devices named, which are the ones sent copies at all. Not in a ring — a
   * stream that opens is sent every copy whole — and not to anybody else.
   *
   * A copy sent whole (a machine first heard, restarted, or the first beat
   * after a page opened) replaces what the page held of it, so it goes as a
   * snapshot does (`sendWhole`); a change is counted like a delta.
   */
  pushCopies(devices: ReadonlySet<string>, frames: readonly CopyFrame[], now: number): void {
    if (this.stopping || frames.length === 0) return
    const written = frames.map((frame) => ({
      text: sseFrame(copyFrame(frame)),
      whole: frame.kind !== 'change',
    }))
    for (const peer of this.peers) {
      if (!devices.has(peer.device) || !peer.projection) continue
      for (const { text, whole } of written) {
        if (whole) peer.sendWhole(text, now)
        else peer.send(text, now)
      }
    }
  }

  /**
   * One device's projection moved on.
   *
   * The ring is fed whether or not anybody is behind, because the ring is what
   * a reconnection is answered out of — a delta nobody was connected for is
   * still the delta the next reconnection needs.
   */
  push(device: string, delta: Delta, now: number): void {
    if (this.stopping) return
    this.ringFor(device).add(delta)
    const text = sseFrame(deltaFrame(this.epoch, delta))
    for (const peer of this.peers) {
      if (peer.device !== device || !peer.projection) continue
      peer.send(text, now)
    }
  }

  /** Whether any page asked to be sent what is being written between beats. */
  get partial(): boolean {
    return this.peers.some((peer) => peer.parts)
  }

  /**
   * Part of something being written, to every page that asked. No cursor and no
   * ring: the next delta carries what this is part of whole, so a page that
   * lost one, or is behind, is owed nothing for it.
   */
  part(parts: readonly Part[], now: number): void {
    if (this.stopping || parts.length === 0) return
    const frame = sseFrame({ event: 'part', data: parts })
    for (const peer of this.peers) if (peer.parts) peer.spare(frame, now)
  }

  /**
   * The beat: heartbeats, clients that stopped reading, sessions that ran out.
   *
   * Everything time-based about a stream happens here and nowhere else, which
   * is what "no unbounded timers" means mechanically rather than as a claim.
   */
  beat(now: number): void {
    for (const one of this.beside) one.beat(now)
    for (const peer of [...this.peers]) {
      if (now >= peer.until) {
        this.end(peer, sseFrame({ event: 'revoked', data: { why: REVOKED.expired } }))
        continue
      }
      if (peer.stalledFor(now) > STALL_MS) {
        // No frame: a client that has not read for thirty seconds is not going
        // to read the sentence explaining why it was closed. The browser
        // reconnects and resyncs, which is the recovery.
        this.warn('a stream that stopped reading was closed', peer.device)
        this.end(peer, null)
        continue
      }
      peer.catchUp(now)
      if (now - peer.wroteAt >= HEARTBEAT_MS) peer.send(KEEP_ALIVE, now)
    }
  }

  /** This device's session was pushed forward, so its streams live longer. */
  renewed(device: string, until: number): void {
    for (const one of this.beside) one.renewed(device, until)
    for (const peer of this.peers) {
      if (peer.device === device) peer.renew(until)
    }
  }

  /**
   * This device lost its access: every stream it has ends now.
   *
   * Promptly and not at the next beat, because revoking a device at the
   * machine is a person deciding something, and a stream that kept delivering
   * for two more seconds would be the one thing "Disconnect everything" must
   * never mean.
   */
  revoke(device: string, why: keyof typeof REVOKED = 'signed out'): void {
    const frame = sseFrame({ event: 'revoked', data: { why: REVOKED[why] } })
    for (const one of this.beside) one.revoke(device, why)
    for (const peer of [...this.peers]) {
      if (peer.device === device) this.end(peer, frame)
    }
    this.rings.delete(device)
  }

  /**
   * Every stream ends with nothing said, so each page opens its own again: what
   * is done while nobody can say whose session holds (`DevicesUnread`). Rings
   * stay, so a page still paired carries on from where it got to.
   */
  endQuietly(): void {
    for (const one of this.beside) one.endQuietly()
    for (const peer of [...this.peers]) this.end(peer, null)
  }

  /** The socket drained: this peer is keeping up again. */
  drained(peer: Peer, now: number): void {
    if (peer instanceof Held) peer.drained(now)
  }

  /** The client went away. Nothing is written and nothing is ended. */
  gone(peer: Peer): void {
    if (peer instanceof Held) {
      peer.close()
      this.forget(peer)
    }
  }

  /**
   * A machine that links here is told its outbox holds something, on the
   * streams its owner link follows, so it collects at once rather than on its
   * next beat (ONE-AWAY-VIEW §2.5). Only a nudge: what it takes is still asked
   * for and read as text (`shared-acts.ts`), and an older Tade ignores it.
   */
  wake(device: string): void {
    const frame = sseFrame({ event: 'outbox', data: {} })
    for (const peer of [...this.peers]) if (peer.device === device) peer.send(frame, peer.wroteAt)
  }

  /**
   * The window's state, for the device that has the full view open
   * (`windowed.ts`): to that device's streams and nobody else's, and never in a
   * ring — a phone that lost one says so with its next look and is sent the
   * window whole, which is also what follows a resync.
   *
   * **Only to the streams that read it**: the full view's (`windowOnly`).
   * The overview's stream reads no `window` frame, and every one it was
   * handed beside an open full view used up its budget for nothing: a burst
   * of them was "behind" and a resync. An overview stream is sent them only
   * while this device has no full-view stream, which is a full view from
   * before it asked for the window alone (`?only=window`) and reads them off
   * the one stream it has.
   */
  window(device: string, data: unknown, now: number): void {
    if (this.stopping) return
    const frame = sseFrame({ event: 'window', data })
    const mine = this.peers.filter((peer) => peer.device === device)
    const asked = mine.some((peer) => !peer.projection)
    for (const peer of mine) if (!asked || !peer.projection) peer.send(frame, now)
  }

  /**
   * Every open page is told its own files changed, and goes on streaming.
   *
   * Only ever called by a listener running from the repository, when the
   * folder it serves changes on disk (`reloading.ts`): the page decides what
   * to do about it, and never reloads over something somebody typed.
   */
  reloadAll(): void {
    const frame = sseFrame({ event: 'reload', data: {} })
    for (const peer of [...this.peers]) peer.send(frame, peer.wroteAt)
  }

  /**
   * Every open page, and every one opened from now on, is told that the
   * listener's own code changed since it started.
   *
   * Only ever called by a listener running from the repository
   * (`reloading.ts`). Node does not load a module twice, so whatever the page
   * reloads into may ask a route this listener does not have until Tade is
   * restarted — and there is nothing the page can do about that but say so.
   */
  restartAll(): void {
    const frame = sseFrame({ event: 'restart', data: {} })
    this.restart = frame
    for (const peer of [...this.peers]) peer.send(frame, peer.wroteAt)
  }

  /**
   * Every stream ends, having been told why.
   *
   * Synchronous and with nothing to await: there is no acknowledgement worth
   * waiting for from a client that may be a phone in a drawer, and `App.stop()`
   * must not be able to hang on one.
   */
  closeAll(notice: keyof typeof NOTICES): void {
    this.stopping = true
    for (const one of this.beside) one.closeAll(notice)
    const frame = sseFrame({ event: 'notice', data: { kind: notice, said: NOTICES[notice] } })
    for (const peer of [...this.peers]) this.end(peer, frame)
    this.rings.clear()
    this.stopping = false
  }

  private end(peer: Held, frame: string | null): void {
    if (frame !== null) peer.send(frame, peer.wroteAt)
    peer.close()
    this.forget(peer)
  }

  private forget(peer: Held): void {
    const at = this.peers.indexOf(peer)
    if (at >= 0) this.peers.splice(at, 1)
    // The ring outlives the last stream on purpose: a phone whose tunnel drops
    // and comes back four seconds later is the case replay exists for, and a
    // ring thrown away on disconnect would answer it with a whole projection
    // every time. It is dropped when the device is revoked, and with the
    // window.
  }

  private ringFor(device: string): Ring {
    const held = this.rings.get(device)
    if (held !== undefined) return held
    const made = new Ring(this.ringSize <= 0 ? undefined : this.ringSize)
    this.rings.set(device, made)
    return made
  }

  private warn(message: string, device: string): void {
    this.tell({ type: 'warning', detail: { message, device } })
  }
}

/** One connection, and everything known about how well it is keeping up. */
/** What a peer is sent whole: the door's projection, the other machines' copies, and which the page held. */
interface Whole {
  snapshot: () => Snapshot
  copies: (held: ReadonlyMap<string, Cursor> | null) => readonly string[]
  held: ReadonlyMap<string, Cursor> | null
  /** Whether it is sent the projection at all, which the full view's stream is not. */
  projection: boolean
  /** Whether it is sent what is being written between beats. */
  parts: boolean
}

class Held implements Peer {
  readonly device: string
  until: number
  open = true
  /** When anything was last written to it, for the heartbeat. */
  wroteAt: number
  private readonly sink: Sink
  /** Since when it has not been keeping up, or null while it is. */
  private slowSince: number | null = null
  private pending: Pending = { frames: 0, bytes: 0 }
  /** Whether it owes a `resync` once it catches up. */
  private owed = false
  /** What it is sent whole: the door's projection, and the other machines' copies. */
  private readonly whole: Whole
  /** Whether it is sent the projection's frames, which the full view's stream is not. */
  readonly projection: boolean
  /** Whether it is sent what is being written between beats (`parts.ts`). */
  readonly parts: boolean

  constructor(device: string, until: number, sink: Sink, now: number, whole: Whole) {
    this.device = device
    this.until = until
    this.sink = sink
    this.wroteAt = now
    this.whole = whole
    this.projection = whole.projection
    this.parts = whole.parts
  }

  /**
   * Every other machine's copy: on opening, the ones the page does not hold
   * at the revision they were last sent; after a resync, every one whole —
   * what it held was said before it fell behind.
   */
  sendCopies(now: number, opening = false): void {
    for (const frame of this.whole.copies(opening ? this.whole.held : null)) {
      this.sendWhole(frame, now)
    }
  }

  renew(until: number): void {
    this.until = Math.max(this.until, until)
  }

  /**
   * Write, unless this peer is so far behind that a delta is worth nothing.
   *
   * Over the budget, **nothing more is handed over and one `resync` is owed** —
   * which is the bound that holds when the layer underneath buffers whatever
   * it is given. A snapshot replaces anything, so a client that comes back
   * from this has a correct projection and not a half-applied one.
   */
  send(text: string, now: number): void {
    this.hand(text, now, false)
  }

  /**
   * Write a frame that replaces what the page holds — a snapshot, the
   * `resync` before it, a copy whole — whatever the budget, and without
   * counting it. Everything queued before it is what it replaces, so it is
   * never "behind"; and counted, a snapshot over the budget was behind by
   * itself, and every `drain` owed the next one (`PEER_BYTES`). It still
   * starts the stall clock, so a page that reads none of it is closed.
   */
  sendWhole(text: string, now: number): void {
    this.hand(text, now, true)
  }

  /** Write it only while this peer is keeping up: a part is never worth being behind for. */
  spare(text: string, now: number): void {
    if (this.slowSince === null && !this.owed) this.hand(text, now, false)
  }

  private hand(text: string, now: number, whole: boolean): void {
    if (!this.open) return
    // A copy pushed whole while a resync is owed is one that resync sends
    // again, so a page that stopped reading is not handed it twice, uncounted.
    if (whole && this.owed) return
    if (!whole && overBudget(this.pending)) {
      this.owed = true
      return
    }
    const kept = this.sink.write(text)
    this.wroteAt = Math.max(this.wroteAt, now)
    if (kept) {
      this.slowSince = null
      this.pending = { frames: 0, bytes: 0 }
      return
    }
    this.slowSince ??= now
    if (whole) return
    this.pending = {
      frames: this.pending.frames + 1,
      bytes: this.pending.bytes + text.length,
    }
  }

  /** The socket drained, so what was outstanding is not any more. */
  drained(now: number): void {
    this.slowSince = null
    this.pending = { frames: 0, bytes: 0 }
    this.catchUp(now)
  }

  /**
   * Hand over the `resync` a dropped run of deltas owes, once it can be sent —
   * and the snapshot it promises, then every copy whole. A `resync` says a
   * snapshot follows (`boot.js` waits for it): without one, the deltas after
   * it would be applied to a tree that missed the ones dropped.
   */
  catchUp(now: number): void {
    if (!this.owed || !this.open || overBudget(this.pending)) return
    this.owed = false
    // What the full view's stream dropped is `window` frames, which it
    // recovers by itself: the next one that does not apply makes it look again.
    if (!this.projection) return
    this.sendWhole(
      sseFrame({
        event: 'resync',
        data: { why: 'behind', said: 'this page fell behind, so it is being redrawn' },
      }),
      now,
    )
    this.sendWhole(sseFrame(snapshotFrame(this.whole.snapshot())), now)
    this.sendCopies(now)
  }

  /** How long it has not been keeping up, which is nought while it is. */
  stalledFor(now: number): number {
    return this.slowSince === null ? 0 : now - this.slowSince
  }

  close(): void {
    if (!this.open) return
    this.open = false
    try {
      this.sink.end()
    } catch {
      // A socket that has already gone is not a failure worth a line: the
      // peer is being forgotten either way.
    }
  }
}
