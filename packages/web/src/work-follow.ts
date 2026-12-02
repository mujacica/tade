import { sseFrame } from './stream.ts'
import { WORK_WHYS, type WorkBatch, type WorkCursor, workId } from './work.ts'
import type { WorkPeer, WorkStreams } from './work-streams.ts'

// One page following one agent: what came after a number, then what came after
// that, for as long as the page is there.
//
// The frames:
//
// - `start` — where the stream starts, when it was asked for no number or for
//   one that is not this record's: `{ record, next, why }`.
// - `work` — events after the last number, oldest first: `{ record, events }`.
//   Its id is the number to carry on from, so a browser that lost the
//   connection asks for exactly what comes next.
// - `unread` — the record could not be read: `{ why, said }`. The stream ends,
//   and the browser asks again from the same number in a while.
//
// Each is written whole, and the next is read only once the last was taken.

/** How long a browser waits before it asks again after `unread`. */
const AGAIN = 'retry: 10000\n\n'

export interface Following {
  peer: WorkPeer
  streams: WorkStreams
  /** Where the page says it got to; null for the end as it is now. */
  from: WorkCursor | null
  /** What comes after a cursor (`WebWork.follow`). */
  next(cursor: WorkCursor | null, signal: AbortSignal): Promise<WorkBatch>
  now(): number
}

function unread({ peer, streams }: Following, why: keyof typeof WORK_WHYS): void {
  const data = { why, said: WORK_WHYS[why] }
  streams.end(peer, AGAIN + sseFrame({ event: 'unread', data }))
}

export async function followWork(one: Following): Promise<void> {
  const { peer } = one
  let cursor = one.from
  while (peer.open) {
    let got: WorkBatch
    try {
      got = await one.next(cursor, peer.gone)
    } catch (err) {
      // The window's half says what went wrong and never throws: one that did is reported.
      unread(one, 'unread')
      throw err
    }
    if (!peer.open) return
    if (got.why !== null) return unread(one, got.why)
    const at: WorkCursor = { record: got.record, after: got.next }
    if (cursor === null || got.reset) {
      const why = cursor === null ? 'new' : 'reset'
      const data = { record: at.record, next: at.after, why }
      peer.write(sseFrame({ event: 'start', id: workId(at), data }), one.now())
    } else if (got.json !== null) {
      peer.write(`event: work\nid: ${workId(at)}\ndata: ${got.json}\n\n`, one.now())
    }
    cursor = at
    await peer.ready()
  }
}
