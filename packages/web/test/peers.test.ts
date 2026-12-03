import { describe, expect, it } from 'vitest'
import { type CopyFrame, copyFrame } from '../src/copies.ts'
import type { Peer, Sink } from '../src/peers.ts'
import { Streams } from '../src/peers.ts'
import { type Delta, PROTOCOL_VERSION, type Snapshot } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import type { Told } from '../src/serving.ts'
import {
  HEARTBEAT_MS,
  idFor,
  PEER_BYTES,
  PEER_FRAMES,
  PER_DEVICE,
  STALL_MS,
  sseFrame,
  TOTAL,
} from '../src/stream.ts'
import { input, NOW, note, reach } from './fixtures.ts'

// Who is listening, and when one of them stops being worth writing to.
//
// Over a fake sink rather than twenty sockets, which is the whole reason
// `peers.ts` imports no `node:` and reads no clock: the caps, the fan-out, the
// backpressure, the stall, the expiry and the revocation are each asked once
// here, in a millisecond. `streaming.test.ts` then proves the same rules
// survive a real connection, which is a different question and a smaller one.

const EPOCH = '7f3a9c21-0000-4000-8000-000000000000'

/** A sink that remembers, and that can be told to stop keeping up. */
function fake(): Sink & { wrote: string[]; ended: boolean; keeping: boolean } {
  const one = {
    wrote: [] as string[],
    ended: false,
    keeping: true,
    write(text: string): boolean {
      one.wrote.push(text)
      return one.keeping
    },
    end(): void {
      one.ended = true
    },
  }
  return one
}

/** The events a sink was sent, in order, ignoring comments and `retry`. */
function events(sink: { wrote: string[] }): string[] {
  return sink.wrote
    .join('')
    .split('\n')
    .filter((line) => line.startsWith('event: '))
    .map((line) => line.slice('event: '.length))
}

const snapshotOf = (): Snapshot => projector(input({ reach: reach() }), NOW).snapshot()

function delta(rev: number): Delta {
  return { v: 1, rev, at: new Date(NOW).toISOString(), fresh: null, set: {}, del: {} }
}

function open(
  streams: Streams,
  over: {
    device?: string
    cursor?: { epoch: string; rev: number } | null
    rev?: number
    until?: number
    now?: number
  } = {},
) {
  const sink = fake()
  const opened = streams.open({
    device: over.device ?? 'aaaa0000bbbb1111',
    until: over.until ?? NOW + 86_400_000,
    cursor: over.cursor ?? null,
    sink,
    snapshot: snapshotOf,
    rev: over.rev ?? 0,
    now: over.now ?? NOW,
  })
  return { sink, opened }
}

function streams(over: ConstructorParameters<typeof Streams>[0] = {}): Streams {
  const made = new Streams(over)
  made.use(EPOCH)
  return made
}

describe('what a stream opens with', () => {
  it('hands a new tab the whole projection', () => {
    const live = streams()
    const { sink, opened } = open(live)
    expect(opened.kind).toBe('open')
    expect(events(sink)).toEqual(['snapshot'])
    expect(sink.wrote[0]?.startsWith('retry: 2000')).toBe(true)
  })

  it('hands a client that is level with us nothing at all', () => {
    // The tempting shape — always open with a snapshot — is a whole projection
    // down a phone's connection every time a tunnel blinks.
    const live = streams()
    const { sink } = open(live, { cursor: { epoch: EPOCH, rev: 7 }, rev: 7 })
    expect(events(sink)).toEqual([])
  })

  it('replays what the ring holds, and no snapshot', () => {
    const live = streams()
    const first = open(live)
    live.push('aaaa0000bbbb1111', delta(5), NOW)
    live.push('aaaa0000bbbb1111', delta(6), NOW)
    live.gone(first.opened.kind === 'open' ? first.opened.peer : (null as never))
    const back = open(live, { cursor: { epoch: EPOCH, rev: 4 }, rev: 6 })
    expect(events(back.sink)).toEqual(['delta', 'delta'])
    expect(back.sink.wrote.join('')).toContain(`id: ${idFor(EPOCH, 5)}`)
  })

  it('says it lost its place before redrawing, when there is a gap', () => {
    const live = streams({ ring: 2 })
    open(live)
    for (const rev of [5, 6, 7]) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    const back = open(live, { cursor: { epoch: EPOCH, rev: 1 }, rev: 7 })
    // `resync` first: the page can say it fell behind rather than blinking.
    expect(events(back.sink)).toEqual(['resync', 'snapshot'])
  })

  it('resnapshots a cursor from another server, which is what a restart is', () => {
    const live = streams()
    const { sink } = open(live, { cursor: { epoch: 'dead-0000-4000-8000-000000000000', rev: 3 } })
    expect(events(sink)).toEqual(['snapshot'])
  })

  it('builds no projection at all for a reconnection the ring can answer', () => {
    const live = streams()
    open(live)
    live.push('aaaa0000bbbb1111', delta(5), NOW)
    let built = 0
    const sink = fake()
    live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 1_000,
      cursor: { epoch: EPOCH, rev: 4 },
      sink,
      snapshot: () => {
        built++
        return snapshotOf()
      },
      rev: 5,
      now: NOW,
    })
    expect(built).toBe(0)
  })
})

describe('the caps', () => {
  it('tells the fifth stream of one device why, rather than hanging', () => {
    const live = streams()
    for (let at = 0; at < PER_DEVICE; at++) expect(open(live).opened.kind).toBe('open')
    const fifth = open(live)
    expect(fifth.opened.kind).toBe('too_many')
    expect(events(fifth.sink)).toEqual(['too_many'])
    expect(fifth.sink.ended).toBe(true)
    expect(live.count).toBe(PER_DEVICE)
  })

  it('counts per device, so one phone cannot shut another out', () => {
    const live = streams()
    for (let at = 0; at < PER_DEVICE; at++) open(live, { device: 'aaaa0000bbbb1111' })
    expect(open(live, { device: 'cccc2222dddd3333' }).opened.kind).toBe('open')
  })

  it('is full at the total, which the server answers before writing anything', () => {
    const live = streams({ perDevice: TOTAL })
    for (let at = 0; at < TOTAL; at++) open(live)
    expect(live.full).toBe(true)
  })

  it('keeps the ring bounded however long a device stays connected', () => {
    const live = streams({ ring: 8 })
    open(live)
    for (let rev = 1; rev <= 400; rev++) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    // The oldest replayable revision is the proof: the ring dropped 392.
    const back = open(live, { cursor: { epoch: EPOCH, rev: 100 }, rev: 400 })
    expect(events(back.sink)).toEqual(['resync', 'snapshot'])
  })
})

describe('who gets what', () => {
  it('sends one device’s delta to that device only', () => {
    const live = streams()
    const mine = open(live, {
      device: 'aaaa0000bbbb1111',
      cursor: { epoch: EPOCH, rev: 0 },
      rev: 0,
    })
    const yours = open(live, {
      device: 'cccc2222dddd3333',
      cursor: { epoch: EPOCH, rev: 0 },
      rev: 0,
    })
    live.push('aaaa0000bbbb1111', delta(1), NOW)
    expect(events(mine.sink)).toEqual(['delta'])
    expect(events(yours.sink)).toEqual([])
  })

  it('says who is listening, and says nobody when nobody is', () => {
    const live = streams()
    expect(live.listening()).toEqual([])
    const one = open(live, { device: 'aaaa0000bbbb1111' })
    open(live, { device: 'aaaa0000bbbb1111' })
    open(live, { device: 'cccc2222dddd3333' })
    expect(live.listening().sort()).toEqual(['aaaa0000bbbb1111', 'cccc2222dddd3333'])
    live.gone(one.opened.kind === 'open' ? one.opened.peer : (null as never))
    expect(live.listening().sort()).toEqual(['aaaa0000bbbb1111', 'cccc2222dddd3333'])
  })

  it('wakes every stream of the machine link whose outbox holds something, and nobody else', () => {
    const live = streams()
    const mac = [
      open(live, { device: 'aaaa0000bbbb1111' }),
      open(live, { device: 'aaaa0000bbbb1111' }),
    ]
    const phone = open(live, { device: 'cccc2222dddd3333' })
    live.wake('aaaa0000bbbb1111')
    for (const one of mac) expect(events(one.sink)).toEqual(['snapshot', 'outbox'])
    expect(events(phone.sink)).toEqual(['snapshot'])
    for (const one of [...mac, phone]) expect(one.sink.ended).toBe(false)
  })
})

describe('the beat', () => {
  it('keeps a stream alive on which nothing has changed', () => {
    // The case the whole heartbeat exists for: a quiet morning is a stream
    // with no deltas, and a page that has heard nothing for a minute cannot
    // tell that from a laptop that went to sleep.
    const live = streams()
    const { sink } = open(live, { cursor: { epoch: EPOCH, rev: 0 }, rev: 0 })
    live.beat(NOW + HEARTBEAT_MS - 1)
    expect(sink.wrote.join('')).not.toContain(': keep-alive')
    live.beat(NOW + HEARTBEAT_MS)
    expect(sink.wrote.join('')).toContain(': keep-alive')
  })

  it('does not keep alive a stream that has just been written to', () => {
    const live = streams()
    const { sink } = open(live, { cursor: { epoch: EPOCH, rev: 0 }, rev: 0 })
    live.push('aaaa0000bbbb1111', delta(1), NOW + HEARTBEAT_MS)
    live.beat(NOW + HEARTBEAT_MS + 1)
    expect(sink.wrote.join('')).not.toContain(': keep-alive')
  })

  it('ends a stream whose session ran out while it was open', () => {
    const live = streams()
    const { sink } = open(live, { until: NOW + 1_000 })
    live.beat(NOW + 1_000)
    expect(events(sink)).toEqual(['snapshot', 'revoked'])
    expect(sink.ended).toBe(true)
    expect(live.count).toBe(0)
  })

  it('keeps a stream whose session was pushed forward', () => {
    const live = streams()
    const { sink } = open(live, { until: NOW + 1_000 })
    live.renewed('aaaa0000bbbb1111', NOW + 86_400_000)
    live.beat(NOW + 2_000)
    expect(events(sink)).toEqual(['snapshot'])
    expect(sink.ended).toBe(false)
  })

  it('does nothing at all when nobody is connected', () => {
    const live = streams()
    expect(() => live.beat(NOW + 10 * HEARTBEAT_MS)).not.toThrow()
    expect(live.count).toBe(0)
  })
})

describe('a client that stops reading', () => {
  it('stops being handed deltas once it is past the budget', () => {
    const live = streams()
    const { sink } = open(live, { cursor: { epoch: EPOCH, rev: 0 }, rev: 0 })
    sink.keeping = false
    // Each delta is small, so the frame count is what trips first — which is
    // the bound that matters when the layer underneath buffers for you.
    for (let rev = 1; rev <= 200; rev++) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    const sent = events(sink).filter((name) => name === 'delta').length
    expect(sent).toBeGreaterThan(0)
    expect(sent).toBeLessThanOrEqual(PEER_FRAMES + 1)
  })

  it('sends the one resync it owes as soon as it drains', () => {
    const live = streams()
    const sink = fake()
    const opened = live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 86_400_000,
      cursor: { epoch: EPOCH, rev: 0 },
      sink,
      snapshot: snapshotOf,
      rev: 0,
      now: NOW,
    })
    if (opened.kind !== 'open') throw new Error('it should have opened')
    sink.keeping = false
    for (let rev = 1; rev <= 200; rev++) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    sink.keeping = true
    live.drained(opened.peer, NOW)
    // The resync and the snapshot it promises: without that snapshot, the
    // deltas after it would be applied to a tree that missed the dropped ones.
    expect(events(sink).slice(-2)).toEqual(['resync', 'snapshot'])
    // Exactly one, however many deltas were dropped.
    expect(events(sink).filter((name) => name === 'resync')).toHaveLength(1)
  })

  it('is bounded by frames or by bytes, whichever comes first', () => {
    const live = streams()
    const sink = fake()
    live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 86_400_000,
      cursor: { epoch: EPOCH, rev: 0 },
      sink,
      snapshot: snapshotOf,
      rev: 0,
      now: NOW,
    })
    sink.keeping = false
    // One enormous delta per push, so bytes trip before frames do.
    const fat: Delta = {
      ...delta(1),
      set: { notes: { big: { id: 'big', text: { words: 'x'.repeat(40_000), more: true } } } },
    }
    for (let rev = 1; rev <= 10; rev++) live.push('aaaa0000bbbb1111', { ...fat, rev }, NOW)
    const written = sink.wrote.join('').length
    // The opening padding is two kilobytes, so the ceiling is the budget plus
    // the frame that crossed it plus that.
    expect(written).toBeLessThan(PEER_BYTES + 60_000)
  })

  it('is closed when it has not read for thirty seconds, with no frame', () => {
    const told: Told[] = []
    const live = streams({ tell: (one) => told.push(one) })
    const { sink } = open(live, { cursor: { epoch: EPOCH, rev: 0 }, rev: 0 })
    sink.keeping = false
    live.push('aaaa0000bbbb1111', delta(1), NOW)
    live.beat(NOW + STALL_MS)
    expect(sink.ended).toBe(false)
    live.beat(NOW + STALL_MS + 1)
    expect(sink.ended).toBe(true)
    // No sentence on the way out: a client that has not read for thirty
    // seconds is not going to read the one explaining why it was closed, so
    // the last thing it was sent is the delta it never read.
    expect(events(sink)).toEqual(['delta'])
    // The journal is told, in `message`: the key telemetry sends as the
    // issue's title. Under any other this line reached Sentry as
    // `tade: something` (TADE-3).
    expect(told).toEqual([
      {
        type: 'warning',
        detail: { message: 'a stream that stopped reading was closed', device: 'aaaa0000bbbb1111' },
      },
    ])
  })

  it('leaves every other client correct', () => {
    const live = streams()
    const slow = open(live, {
      device: 'aaaa0000bbbb1111',
      cursor: { epoch: EPOCH, rev: 0 },
      rev: 0,
    })
    const fast = open(live, {
      device: 'cccc2222dddd3333',
      cursor: { epoch: EPOCH, rev: 0 },
      rev: 0,
    })
    slow.sink.keeping = false
    for (let rev = 1; rev <= 200; rev++) {
      live.push('aaaa0000bbbb1111', delta(rev), NOW)
      live.push('cccc2222dddd3333', delta(rev), NOW)
    }
    live.beat(NOW + STALL_MS + 1)
    expect(slow.sink.ended).toBe(true)
    expect(fast.sink.ended).toBe(false)
    expect(events(fast.sink).filter((name) => name === 'delta')).toHaveLength(200)
  })
})

describe('revoking', () => {
  it('closes every stream of that device now, not on the next beat', () => {
    const live = streams()
    const one = open(live, { device: 'aaaa0000bbbb1111' })
    const two = open(live, { device: 'aaaa0000bbbb1111' })
    const other = open(live, { device: 'cccc2222dddd3333' })
    live.revoke('aaaa0000bbbb1111')
    expect(one.sink.ended).toBe(true)
    expect(two.sink.ended).toBe(true)
    expect(other.sink.ended).toBe(false)
    expect(events(one.sink).at(-1)).toBe('revoked')
    expect(live.count).toBe(1)
  })

  it('forgets that device’s ring, so nothing of it is replayed to a new pairing', () => {
    const live = streams()
    open(live)
    live.push('aaaa0000bbbb1111', delta(5), NOW)
    live.revoke('aaaa0000bbbb1111')
    const back = open(live, { cursor: { epoch: EPOCH, rev: 4 }, rev: 5 })
    expect(events(back.sink)).toEqual(['resync', 'snapshot'])
  })
})

describe('ending quietly', () => {
  it('ends every stream of every kind with nothing said, and keeps what a page carries on from', () => {
    const live = streams()
    const one = open(live)
    const work = fake()
    const shell = fake()
    live.work.open({ device: 'aaaa0000bbbb1111', until: NOW + 1_000, sink: work, now: NOW })
    live.shells.open({ device: 'aaaa0000bbbb1111', until: NOW + 1_000, sink: shell, now: NOW })
    live.push('aaaa0000bbbb1111', delta(5), NOW)
    const before = [one.sink, work, shell].map((sink) => sink.wrote.length)
    live.endQuietly()
    for (const sink of [one.sink, work, shell]) expect(sink.ended).toBe(true)
    expect([one.sink, work, shell].map((sink) => sink.wrote.length)).toEqual(before)
    expect(live.listening()).toEqual([])
    const back = open(live, { cursor: { epoch: EPOCH, rev: 4 }, rev: 5 })
    expect(events(back.sink)).toEqual(['delta'])
  })
})

describe('closing', () => {
  it('tells every stream why, and ends them', () => {
    const live = streams()
    const one = open(live, { device: 'aaaa0000bbbb1111' })
    const two = open(live, { device: 'cccc2222dddd3333' })
    live.closeAll('closing')
    for (const sink of [one.sink, two.sink]) {
      expect(sink.ended).toBe(true)
      expect(events(sink).at(-1)).toBe('notice')
      expect(sink.wrote.join('')).toContain('Tade is closing')
    }
    expect(live.count).toBe(0)
  })

  it('is safe twice', () => {
    const live = streams()
    open(live)
    live.closeAll('closing')
    expect(() => live.closeAll('off')).not.toThrow()
  })

  it('has its own sentence for being turned off at the machine', () => {
    const live = streams()
    const { sink } = open(live)
    live.closeAll('off')
    expect(sink.wrote.join('')).toContain('turned off at the machine')
  })
})

describe('a sink that throws on the way out', () => {
  it('does not stop the others being closed', () => {
    const live = streams()
    const angry = fake()
    angry.end = () => {
      throw new Error('the socket has gone')
    }
    live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 1_000,
      cursor: null,
      sink: angry,
      snapshot: snapshotOf,
      rev: 0,
      now: NOW,
    })
    const other = open(live, { device: 'cccc2222dddd3333' })
    expect(() => live.closeAll('closing')).not.toThrow()
    expect(other.sink.ended).toBe(true)
  })
})

describe('the other machines’ copies', () => {
  const COPY = 'event: machine\ndata: {"machine":"ipax"}\n\n'
  const PUSHED: CopyFrame = { v: PROTOCOL_VERSION, machine: 'ipax', kind: 'gone' }

  function openWith(live: Streams, device: string, copies: () => readonly string[]) {
    const sink = fake()
    const opened = live.open({
      device,
      until: NOW + 86_400_000,
      cursor: null,
      sink,
      snapshot: snapshotOf,
      copies,
      rev: 0,
      now: NOW,
    })
    return { sink, opened }
  }

  it('opens with every copy whole, after the door’s own snapshot', () => {
    const live = streams()
    const { sink } = openWith(live, 'aaaa0000bbbb1111', () => [COPY])
    expect(events(sink)).toEqual(['snapshot', 'machine'])
  })

  it('sends them whole after a replay too, because they are not in the ring', () => {
    const live = streams()
    open(live)
    live.push('aaaa0000bbbb1111', delta(5), NOW)
    const sink = fake()
    live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 86_400_000,
      cursor: { epoch: EPOCH, rev: 4 },
      sink,
      snapshot: snapshotOf,
      copies: () => [COPY],
      rev: 5,
      now: NOW,
    })
    expect(events(sink)).toEqual(['delta', 'machine'])
  })

  it('pushes a change only to the devices named', () => {
    const live = streams()
    const mine = openWith(live, 'aaaa0000bbbb1111', () => [])
    const theirs = openWith(live, 'cccc2222dddd3333', () => [])
    live.pushCopies(new Set(['aaaa0000bbbb1111']), [PUSHED], NOW)
    expect(events(mine.sink)).toEqual(['snapshot', 'machine'])
    expect(events(theirs.sink)).toEqual(['snapshot'])
  })

  it('sends them again with the snapshot a page that fell behind is owed', () => {
    const live = streams()
    const { sink, opened } = openWith(live, 'aaaa0000bbbb1111', () => [COPY])
    if (opened.kind !== 'open') throw new Error('it should have opened')
    sink.keeping = false
    for (let rev = 1; rev <= 200; rev++) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    sink.keeping = true
    live.drained(opened.peer, NOW)
    expect(events(sink).slice(-3)).toEqual(['resync', 'snapshot', 'machine'])
  })

  it('is handed what the page holds on opening, and nothing held after a resync', () => {
    const live = streams()
    const asked: (ReadonlyMap<string, { epoch: string; rev: number }> | null)[] = []
    const held = new Map([['ipax', { epoch: EPOCH, rev: 7 }]])
    const sink = fake()
    const opened = live.open({
      device: 'aaaa0000bbbb1111',
      until: NOW + 86_400_000,
      cursor: null,
      sink,
      snapshot: snapshotOf,
      copies: (said) => {
        asked.push(said)
        return [COPY]
      },
      held,
      rev: 0,
      now: NOW,
    })
    if (opened.kind !== 'open') throw new Error('it should have opened')
    expect(asked).toEqual([held])
    sink.keeping = false
    for (let rev = 1; rev <= 200; rev++) live.push('aaaa0000bbbb1111', delta(rev), NOW)
    sink.keeping = true
    live.drained(opened.peer, NOW)
    expect(asked).toEqual([held, null])
  })
})

describe('the full view’s stream, which asks for the window alone', () => {
  const COPY = 'event: machine\ndata: {"machine":"ipax"}\n\n'
  const DEVICE = 'aaaa0000bbbb1111'

  function full(live: Streams, cursor: { epoch: string; rev: number } | null = null) {
    const sink = fake()
    let built = 0
    let copied = 0
    const opened = live.open({
      device: DEVICE,
      until: NOW + 86_400_000,
      cursor,
      sink,
      snapshot: () => {
        built += 1
        return snapshotOf()
      },
      copies: () => {
        copied += 1
        return [COPY]
      },
      windowOnly: true,
      rev: 3,
      now: NOW,
    })
    return { sink, opened, built: () => built, copied: () => copied }
  }

  it('opens with no snapshot and no copy, and builds no projection to send one', () => {
    const live = streams()
    const page = full(live)
    expect(page.opened.kind).toBe('open')
    expect(events(page.sink)).toEqual(['epoch'])
    expect(page.sink.wrote[0]?.startsWith('retry: 2000')).toBe(true)
    expect(page.built()).toBe(0)
    expect(page.copied()).toBe(0)
  })

  it('is sent no resync for a cursor the ring cannot answer', () => {
    const page = full(streams(), { epoch: EPOCH, rev: 1 })
    expect(events(page.sink)).toEqual(['epoch'])
  })

  it('is told first which start of the server it is from, and the overview is not', () => {
    const live = streams()
    const page = full(live)
    expect(page.sink.wrote.join('')).toContain(`event: epoch\ndata: {"epoch":"${EPOCH}"}\n\n`)
    const overview = open(live, { device: 'cccc2222dddd3333' })
    expect(events(overview.sink)).not.toContain('epoch')
    // A restart owed is told after it, so the page knows whose restart it is.
    live.restartAll()
    const later = full(live)
    expect(events(later.sink)).toEqual(['epoch', 'restart'])
  })

  it('is sent the window, and none of the deltas or copies the overview of the same device is', () => {
    const live = streams()
    const overview = open(live, { device: DEVICE })
    const page = full(live)
    live.push(DEVICE, delta(1), NOW)
    live.pushCopies(
      new Set([DEVICE]),
      [{ v: PROTOCOL_VERSION, machine: 'ipax', kind: 'gone' }],
      NOW,
    )
    live.window(DEVICE, { kind: 'whole' }, NOW)
    expect(events(page.sink)).toEqual(['epoch', 'window'])
    // The overview reads no `window` frame, so it is handed none: each one
    // would only use up its budget beside an open full view.
    expect(events(overview.sink)).toEqual(['snapshot', 'delta', 'machine'])
  })

  it('is sent to the overview’s stream only where no full view asked for the window alone', () => {
    // A full view from before `?only=window` reads them off the one stream it opened.
    const live = streams()
    const older = open(live, { device: DEVICE })
    live.window(DEVICE, { kind: 'whole' }, NOW)
    expect(events(older.sink)).toEqual(['snapshot', 'window'])
  })

  it('still feeds the ring, so the overview reopening later replays what it missed', () => {
    const live = streams()
    full(live)
    live.push(DEVICE, delta(4), NOW)
    const { sink } = open(live, { device: DEVICE, cursor: { epoch: EPOCH, rev: 3 }, rev: 4 })
    expect(events(sink)).toEqual(['delta'])
  })

  it('is still told everything else a stream is told', () => {
    const live = streams()
    live.restartAll()
    const page = full(live)
    live.reloadAll()
    live.revoke(DEVICE)
    expect(events(page.sink)).toEqual(['epoch', 'restart', 'reload', 'revoked'])
    expect(page.sink.ended).toBe(true)
  })

  it('owes no resync or snapshot after it fell behind, since it reads neither', () => {
    const live = streams()
    const page = full(live)
    if (page.opened.kind !== 'open') throw new Error('it should have opened')
    page.sink.keeping = false
    for (let one = 0; one < 200; one++) live.window(DEVICE, { kind: 'change', one }, NOW)
    page.sink.keeping = true
    live.drained(page.opened.peer, NOW)
    expect(events(page.sink).filter((name) => name !== 'window')).toEqual(['epoch'])
    expect(page.built()).toBe(0)
    // And it is written to again once it keeps up.
    live.window(DEVICE, { kind: 'whole' }, NOW)
    expect(page.sink.wrote.at(-1)).toContain('"whole"')
  })

  it('counts as listening, so the strip still says somebody is reading', () => {
    const live = streams()
    full(live)
    expect(live.listening()).toEqual([DEVICE])
  })

  it('is projected for by no beat until the same device opens a stream that is sent the projection', () => {
    const live = streams()
    full(live)
    expect(live.projected()).toEqual([])
    const { opened } = open(live, { device: DEVICE })
    expect(live.projected()).toEqual([DEVICE])
    if (opened.kind !== 'open') throw new Error('it should have opened')
    live.gone(opened.peer)
    expect(live.projected()).toEqual([])
    expect(live.listening()).toEqual([DEVICE])
  })
})

describe('a page that keeps up, over many beats', () => {
  // The away page blinked "This page fell behind." several times a second: a
  // snapshot over `PEER_BYTES` was counted as behind by itself, so the copies
  // written after it were dropped, a resync was owed, and every `drain` sent
  // another snapshot that was behind again. These count resyncs beat by beat
  // over a socket that pushes back as Node's `res` does, read by a client that
  // keeps up: nothing about a page keeping up is ever behind.
  const DEVICE = 'aaaa0000bbbb1111'
  const BEATS = 120
  const BEAT_MS = 1_000
  /** Node's default for a writable stream: `write` says false past this. */
  const HIGH_WATER = 16 * 1024

  /** A response as Node's is: `write` says whether its buffer is under the mark, and a refusal owes a `drain`. */
  function socket() {
    const one = {
      wrote: [] as string[],
      ended: false,
      waiting: 0,
      owesDrain: false,
      write(text: string): boolean {
        one.wrote.push(text)
        one.waiting += text.length
        const kept = one.waiting < HIGH_WATER
        if (!kept) one.owesDrain = true
        return kept
      },
      end(): void {
        one.ended = true
      },
    }
    return one
  }

  type Socket = ReturnType<typeof socket>

  /**
   * The client reads everything waiting, which is keeping up, and Node says
   * `drain` where a write was refused. Whatever the drain hands over is read
   * too — bounded, because the loop this guards against never ends by itself.
   */
  function readAll(live: Streams, peer: Peer, sock: Socket, now: number): void {
    for (let round = 0; round < 10; round++) {
      sock.waiting = 0
      if (!sock.owesDrain) return
      sock.owesDrain = false
      live.drained(peer, now)
    }
  }

  /** A projection over the budget, as one with every note whole is. */
  const fat = (): Snapshot =>
    projector(
      input({
        reach: reach(),
        notes: Array.from({ length: 120 }, (_, at) =>
          note({ at: new Date(NOW + at).toISOString(), text: `${at} ${'w'.repeat(1_000)}` }),
        ),
      }),
      NOW,
    ).snapshot()

  const copyWhole = (): CopyFrame => ({
    v: PROTOCOL_VERSION,
    machine: 'mac',
    kind: 'whole',
    snapshot: fat(),
  })

  function overview(live: Streams) {
    const sock = socket()
    const opened = live.open({
      device: DEVICE,
      until: NOW + 86_400_000,
      cursor: null,
      sink: sock,
      snapshot: fat,
      copies: () => [sseFrame(copyFrame(copyWhole()))],
      rev: 0,
      now: NOW,
    })
    if (opened.kind !== 'open') throw new Error('it should have opened')
    return { sock, peer: opened.peer }
  }

  function fullView(live: Streams) {
    const sock = socket()
    const opened = live.open({
      device: DEVICE,
      until: NOW + 86_400_000,
      cursor: null,
      sink: sock,
      snapshot: fat,
      windowOnly: true,
      rev: 0,
      now: NOW,
    })
    if (opened.kind !== 'open') throw new Error('it should have opened')
    return { sock, peer: opened.peer }
  }

  /** One of the window's beats, as `Away.beat` runs it: the projection, the copies, then the streams. */
  function beat(live: Streams, at: number, window: boolean): number {
    const now = NOW + at * BEAT_MS
    live.push(DEVICE, delta(at), now)
    // A whole copy every tenth beat (a machine restarting there), a change on the rest.
    const copy: CopyFrame =
      at % 10 === 0
        ? copyWhole()
        : { v: PROTOCOL_VERSION, machine: 'mac', kind: 'change', from: at - 1, delta: delta(at) }
    live.pushCopies(new Set([DEVICE]), [copy], now)
    // The full view's face, four times a second, each a screenful of what moved.
    if (window) {
      for (let frame = 0; frame < 4; frame++) {
        live.window(DEVICE, { kind: 'change', rows: 'r'.repeat(12_000), frame }, now)
      }
    }
    live.beat(now)
    return now
  }

  const resyncs = (sock: Socket) => events(sock).filter((name) => name === 'resync').length

  it('is never resynced, though its snapshot and copies are each over the budget', () => {
    expect(JSON.stringify(fat()).length).toBeGreaterThan(PEER_BYTES)
    const live = streams()
    const page = overview(live)
    readAll(live, page.peer, page.sock, NOW)
    for (let at = 1; at <= BEATS; at++) {
      const now = beat(live, at, false)
      readAll(live, page.peer, page.sock, now)
    }
    expect(resyncs(page.sock)).toBe(0)
    // And it was sent every beat's delta, not a snapshot in place of them.
    expect(events(page.sock).filter((name) => name === 'delta')).toHaveLength(BEATS)
    expect(events(page.sock).filter((name) => name === 'snapshot')).toHaveLength(1)
  })

  it('is never resynced with the full view open beside it', () => {
    const live = streams()
    const page = overview(live)
    const full = fullView(live)
    readAll(live, page.peer, page.sock, NOW)
    readAll(live, full.peer, full.sock, NOW)
    for (let at = 1; at <= BEATS; at++) {
      const now = beat(live, at, true)
      readAll(live, page.peer, page.sock, now)
      readAll(live, full.peer, full.sock, now)
    }
    expect(resyncs(page.sock)).toBe(0)
    expect(events(page.sock)).not.toContain('window')
    expect(events(full.sock).filter((name) => name === 'window')).toHaveLength(BEATS * 4)
    expect(resyncs(full.sock)).toBe(0)
  })

  it('still owes one resync where it really stopped reading, and is redrawn once it reads again', () => {
    const live = streams()
    const page = overview(live)
    readAll(live, page.peer, page.sock, NOW)
    // Not read for a stretch of beats: the deltas pile up past the budget.
    let now = NOW
    for (let at = 1; at <= PEER_FRAMES + 5; at++) {
      now = NOW + at * 100
      const heavy: Delta = {
        ...delta(at),
        set: { notes: { [at]: { id: `${at}`, text: { words: 'h'.repeat(2_000), more: false } } } },
      }
      live.push(DEVICE, heavy, now)
    }
    readAll(live, page.peer, page.sock, now)
    expect(resyncs(page.sock)).toBe(1)
    // Keeping up from there on, it is never owed another.
    for (let at = PEER_FRAMES + 6; at <= PEER_FRAMES + 6 + BEATS; at++) {
      now = beat(live, at, false)
      readAll(live, page.peer, page.sock, now)
    }
    expect(resyncs(page.sock)).toBe(1)
  })

  it('is not pushed a copy whole while it owes a resync, which sends every copy whole again', () => {
    const live = streams()
    const page = overview(live)
    page.sock.waiting = HIGH_WATER
    for (let at = 1; at <= PEER_FRAMES + 5; at++) live.push(DEVICE, delta(at), NOW)
    const before = page.sock.wrote.length
    live.pushCopies(new Set([DEVICE]), [copyWhole()], NOW)
    expect(page.sock.wrote.length).toBe(before)
    readAll(live, page.peer, page.sock, NOW)
    expect(events(page.sock).slice(-3)).toEqual(['resync', 'snapshot', 'machine'])
  })

  it('is closed if it reads none of a snapshot, which is not counted but still starts the stall', () => {
    const live = streams()
    const page = overview(live)
    live.beat(NOW + STALL_MS + 1)
    expect(page.sock.ended).toBe(true)
  })
})
