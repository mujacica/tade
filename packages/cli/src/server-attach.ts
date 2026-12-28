import { NO_NODE } from '@tade/core/queue'
import { type LinkClient, type Terminal, TerminalRefused } from '@tade/protocol/client'

// `tade server attach` (design §8.4: "a server agent opens as a lane … and `t`
// attaches its terminal"): this terminal, as a lane on a linked server — its
// screen what that lane shows, over `tade/1`'s binary channel, and with
// `take`, what is typed here its keyboard. The window runs it in a lane of its
// own (`remote-terminals.ts`), the way an ssh line to another machine's agent
// is run, so it is drawn, scrolled and typed into as any terminal here is.
//
// **One way out, whatever ends it**: the lane ended there, the link dropped,
// ctrl+] let go, or a signal — every one runs the same `restore`, which is
// safe to run twice, so the terminal is never left raw.

/** The key that lets go of the lane, as telnet's: ctrl+]. */
export const LET_GO = 0x1d

/**
 * The exit status of `tade server attach` whose link dropped under it — the
 * lane there very likely still running — as ssh's 255 is its own: the window
 * runs a terminal that ended by it again when the link is back
 * (`TerminalThere.lost`). EX_TEMPFAIL, "try again later".
 */
export const LOST = 75

/** How it ended: why, in words, and whether it was the link dropping rather than anything there. */
export interface Ended {
  why: string
  lost: boolean
}

/**
 * What an agent's own lane is asked once it is attached: ctrl+L, which its
 * Pi Durable view answers by clearing the terminal and printing its whole
 * conversation again from its own record — what a lane opened on a local
 * agent shows. Without it the screen is the node's replay of raw bytes, the
 * newest 256 KiB of the live area drawn over and over, and the conversation
 * above it is gone (ipax, 23 Dec: "older history is not loaded").
 */
export const REPRINT = 0x0c

/** How long the server may take to answer before it is said it did not. */
export const READY_MS = 20_000

/** How often a lane is asked for again while its server has no node to carry it. */
export const NODE_AGAIN_MS = 500

/**
 * The lane opened, asked for again until `by` while the server says no node is
 * linked. A server back from a restart is linked to this machine before its
 * node has dialled in again, and the window reopens a terminal the moment its
 * server is linked (`server-terminals.ts`): refused then, it ended as an
 * error and stayed shut, though its box ran on.
 */
async function openWhenCarried(
  client: LinkClient,
  lane: string,
  mode: 'watch' | 'take',
  reader: Parameters<LinkClient['open']>[2],
  by: number,
): Promise<Terminal> {
  for (;;) {
    try {
      return await client.open(lane, mode, reader)
    } catch (err) {
      const nodeless = noNodeYet(err)
      if (!nodeless || Date.now() + NODE_AGAIN_MS > by) throw err
    }
    await new Promise((resolve) => setTimeout(resolve, NODE_AGAIN_MS))
  }
}

/**
 * Whether a refusal was for want of a node: by its code, and only from a
 * server older than codes, which sends none, by its words (`NO_NODE`).
 */
function noNodeYet(err: unknown): boolean {
  if (err instanceof TerminalRefused && err.code !== undefined) return err.code === 'no_node'
  return err instanceof Error && err.message === NO_NODE
}

/** The terminal this runs in, as much of it as attaching needs. */
export interface AttachIo {
  /** What is typed: handed on to the lane with `take`, and read for ctrl+] either way. */
  typed(fn: (bytes: Uint8Array) => void): () => void
  /** What the lane shows. */
  show(bytes: Uint8Array): void
  /** Its size now, where it is a terminal. */
  size(): { cols: number; rows: number } | null
  /** Told each time it is resized; the way to stop being told. */
  resized(fn: () => void): () => void
  /** Raw, so every key reaches the lane as it was pressed; false puts it back. */
  raw(on: boolean): void
}

/**
 * A lane on the server, attached until it ends, the link drops or ctrl+] lets
 * go: how it ended. Throws where it was never attached — the server
 * not answering in time, or refusing the lane — with why.
 */
export async function attachLane(
  client: LinkClient,
  lane: string,
  mode: 'watch' | 'take',
  io: AttachIo,
  opts: {
    within?: number
    server?: string
    stop?: Promise<string>
    /** Ask its view to print its conversation again once attached (`REPRINT`): an agent's own lane. */
    reprint?: boolean
  } = {},
): Promise<Ended> {
  const within = opts.within ?? READY_MS
  const named = opts.server ?? 'the server'
  const by = Date.now() + within
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), within)
  })
  try {
    const ready = await Promise.race([client.ready().then(() => 'ready' as const), late])
    if (ready === 'late') {
      throw new Error(`${named} did not answer within ${Math.ceil(within / 1000)} s`)
    }
  } finally {
    clearTimeout(timer)
  }
  let end: (why: string, lost?: boolean) => void = () => {}
  /** It ended there, so there is nothing left to close. */
  let closedThere = false
  const ended = new Promise<Ended>((resolve) => {
    end = (why, lost = false) => resolve({ why, lost })
  })
  const reader = {
    bytes: (data: Uint8Array) => io.show(data),
    closed: (why: string, dropped?: boolean) => {
      closedThere = true
      end(why, dropped === true)
    },
  }
  const terminal: Terminal = await openWhenCarried(client, lane, mode, reader, by)

  const undo: Array<() => void> = []
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    for (const one of undo.splice(0)) one()
    io.raw(false)
  }
  try {
    io.raw(true)
    const size = () => {
      const now = io.size()
      if (now) terminal.resize(now.cols, now.rows)
    }
    size()
    // Sized first, so what it prints again is laid out at this terminal's width.
    if (opts.reprint === true && mode === 'take') terminal.write(new Uint8Array([REPRINT]))
    undo.push(io.resized(size))
    undo.push(
      io.typed((bytes) => {
        const at = bytes.indexOf(LET_GO)
        if (at < 0) {
          if (mode === 'take') terminal.write(bytes)
          return
        }
        if (mode === 'take' && at > 0) terminal.write(bytes.subarray(0, at))
        end('let go')
      }),
    )
    if (opts.stop) void opts.stop.then((why) => end(why))
    const how = await ended
    // Only a lane still open is closed: one that ended there has nothing to close.
    if (!closedThere) terminal.close()
    return how
  } finally {
    restore()
  }
}
