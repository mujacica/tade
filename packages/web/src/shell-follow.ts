import { SHELL_WHYS, type ShellCursor, shellId, type WebShells } from './shells.ts'
import { sseFrame } from './stream.ts'
import type { WorkPeer, WorkStreams } from './work-streams.ts'

// One page following one terminal: what of it changed since a revision, then
// what changed since that, for as long as the page is there.
//
// The frames: `shell`, a look (`ShellFrame`), whose id is what to carry on from,
// so a page that lost the connection is sent what changed while it was away and
// nothing twice; and `over`, why there is no more. The next is asked for only
// once the last was taken, so a slow phone is sent fewer looks and never a
// queue of old ones.

/** How long a browser waits before it asks again, where asking again may help. */
const AGAIN = 'retry: 5000\n\n'

export interface ShellFollowing {
  peer: WorkPeer
  streams: WorkStreams
  id: string
  since: number
  from: ShellCursor | null
  shells: WebShells
  now(): number
}

export async function followShell(one: ShellFollowing): Promise<void> {
  const { peer, shells } = one
  let cursor = one.from
  while (peer.open) {
    let got: Awaited<ReturnType<WebShells['follow']>>
    try {
      got = await shells.follow(one.id, one.since, cursor, peer.gone, peer.device)
    } catch (err) {
      // The window's half says what went wrong and never throws: one that did is reported.
      over(one, 'unread')
      throw err
    }
    if (!peer.open) return
    if (got.why !== null) return over(one, got.why)
    cursor = { record: got.record, rev: got.rev }
    peer.write(sseFrame({ event: 'shell', id: shellId(cursor), data: got }), one.now())
    await peer.ready()
  }
}

function over({ peer, streams }: ShellFollowing, why: keyof typeof SHELL_WHYS): void {
  streams.end(peer, AGAIN + sseFrame({ event: 'over', data: { why, said: SHELL_WHYS[why] } }))
}
