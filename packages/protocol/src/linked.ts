import {
  appendFile,
  mkdir,
  rename as nodeRename,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { LinkClient, type LinkState } from './client.ts'
import type { Cursor, Item } from './frames.ts'
import { type DeviceKey, signWith } from './keys.ts'
import {
  fitPlaceReport,
  fitPlaceView,
  type PlaceHandler,
  type ReadAsk,
  type ShareAsk,
  withoutLabels,
  withoutWaiting,
} from './place.ts'

// What local Tade keeps of a server it is linked to (design §8.4, §8.5), under
// `<TADE_HOME>/servers/<name>/` (`serverDir`):
//
// - `device.json` (0600): which server, this machine's device there, and its
//   key pair. The private half never leaves this machine — but it is a file
//   that anything running as you here can read, agents included
//   (`KEYS_AND_AGENTS`), which `tade server link` says where it is being
//   decided. A lost machine is revoked from the desk.
// - `streams/<name>.jsonl`: a read-only copy of each stream read, with the
//   cursor to resume it from, so a conversation shows while offline. **A copy,
//   never a second truth**: the server is the only writer, a `resync` throws
//   the copy away, and the folder is always safe to delete.
//
// Nothing else crosses the link but one thing, where the window offers it: what
// this machine says of itself as a place on that server's rail (`place.ts`'s
// `PlaceReport`, the Server as hub) — no journal feed, no notes, no projection.

export interface LinkedServer {
  /** What this machine calls it: `ipax`, `next`. */
  name: string
  url: string
  /** The origin its proofs name, where it is not the URL's own. */
  origin?: string
  device: string
  user: string
  key: DeviceKey
  linked: string
}

/** Where every linked server is kept: `serverDir`'s parent, by name. */
const deviceFile = (dir: string) => join(dir, 'device.json')

/**
 * How a file written beside another is put in its place. Node's own unless the caller says:
 * Windows refuses that one while anybody has the file open, and this package depends on nothing
 * of Tade's, so what waits that out (`@tade/core/rename`) is handed in by whoever has it.
 */
export interface Renaming {
  rename?: (from: string, to: string) => Promise<void>
}

/** Keep a newly linked server, its key readable by its owner alone. */
export async function keepLinked(
  dir: string,
  server: LinkedServer,
  { rename = nodeRename }: Renaming = {},
): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = deviceFile(dir)
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(server, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, path)
}

/** One linked server, or null where this machine is linked to none by that name. */
export async function readLinked(dir: string): Promise<LinkedServer | null> {
  const text = await readFile(deviceFile(dir), 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw cause
  })
  if (text === null) return null
  const got = JSON.parse(text) as LinkedServer
  if (
    typeof got.url !== 'string' ||
    typeof got.device !== 'string' ||
    typeof got.key?.privateKey !== 'string'
  )
    throw new Error(`${deviceFile(dir)} does not say which server and device this is`)
  return got
}

/** Every server this machine is linked to, by the folder each is kept in. */
export async function listLinked(serversDir: string): Promise<LinkedServer[]> {
  const names = await readdir(serversDir).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return [] as string[]
    throw cause
  })
  const out: LinkedServer[] = []
  for (const name of names.sort()) {
    const one = await readLinked(join(serversDir, name))
    if (one) out.push(one)
  }
  return out
}

/** A client for a linked server, signing with this machine's key. */
export function clientOf(
  server: LinkedServer,
  opts: {
    onState?: (state: LinkState, why: string | null) => void
    /** How it asks over HTTPS: `fetch`'s own unless said, as a deadline wraps it. */
    fetch?: typeof fetch
    /** This machine as a place on that server's rail: what the window offers (`place.ts`). */
    place?: PlaceHandler
  } = {},
): LinkClient {
  return new LinkClient({
    ...(opts.place ? { place: fittedPlace(opts.place) } : {}),
    url: server.url,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    device: server.device,
    ...(server.origin ? { origin: server.origin } : {}),
    sign: (text) => signWith(server.key.privateKey, text),
    // And what each option of a question changes: the window draws it under
    // the option and answers at its revision (`setsThere`).
    caps: { streams: true, says: true, acts: true, terminal: true, asksSets: true },
    ...(opts.onState ? { onState: opts.onState } : {}),
  })
}

/** The most bytes a place's report is as JSON: a frame's `MAX_FRAME`, less room for the frame around it. */
const PLACE_REPORT_MOST = 64 * 1024 - 512

/**
 * The place handler with every report cut to fit a frame (`fitPlaceReport`)
 * before the client sends it. Here rather than in `client.ts`, which imports
 * types only because the desk's browser loads it alone: `place.ts` is zod.
 */
function fittedPlace(place: PlaceHandler): PlaceHandler {
  if (!place.linked && !place.view) return place
  const { tell, view, read, share } = place
  return {
    act: (verb, body, by, owner) => place.act(verb, body, by, owner),
    ...(tell ? { tell: (text: string, key: string, by: string) => tell(text, key, by) } : {}),
    // A read is cut to a frame where it is made (`@tade/web`'s `reads.ts`) and refused past one by the client.
    ...(read ? { read: (ask: ReadAsk, by: string) => read(ask, by) } : {}),
    // A reader's read of a share is cut to a frame where it is made, and refused past one by the client.
    ...(share ? { share: (ask: ShareAsk, by: string) => share(ask, by) } : {}),
    // A look answered here is cut to a frame, oldest turns and top rows first, and counted.
    ...(view
      ? {
          view: async (task: string, seen: string | null, by: string) => {
            const viewed = await view(task, seen, by)
            return viewed.agent === null
              ? viewed
              : { ...viewed, agent: fitPlaceView(viewed.agent, PLACE_REPORT_MOST) }
          },
        }
      : {}),
    linked: (up) =>
      place.linked?.({
        // What an agent waits on goes only to a server that reads it (`tells`),
        // and what this machine is labelled with only to one that reads that (`machines`).
        report: (report) => {
          const waits = up.tells === true ? report : withoutWaiting(report)
          up.report(
            fitPlaceReport(up.machines === true ? waits : withoutLabels(waits), PLACE_REPORT_MOST),
          )
        },
        ...(up.shares === undefined ? {} : { shares: up.shares }),
        ...(up.picks === undefined ? {} : { picks: up.picks }),
        ...(up.tells === undefined ? {} : { tells: up.tells }),
        ...(up.machines === undefined ? {} : { machines: up.machines }),
      }),
  }
}

/**
 * What forgetting a linked server came to at the server: it let this device
 * go (`left`), it already knew no such device (`gone`), or it could not be
 * asked or would not answer, and may know this machine still (`unsure`, why).
 */
export type LetGo = { at: 'left' } | { at: 'gone' } | { at: 'unsure'; why: string }

/** How long forgetting a server waits on it before forgetting it here all the same. */
export const FORGET_MS = 8_000

/**
 * Forget a linked server on this machine (`tade server unlink`, and the
 * window's Forget on its name): first ask it to let this device go, where it
 * answers within `ms` (`LinkClient.leave`), then remove everything kept of it
 * here — `dir`, its key and its streams' copies. **Nothing on the server is
 * deleted**: its journal, its tasks and its projects stay where they are.
 * Removed here whatever the server said, because the person asked for it
 * gone; what it said is handed back, to be said.
 */
export async function forgetLinked(
  dir: string,
  server: LinkedServer,
  opts: { ms?: number; fetch?: typeof fetch } = {},
): Promise<LetGo> {
  const ms = opts.ms ?? FORGET_MS
  const asks = opts.fetch ?? globalThis.fetch
  const deadline = AbortSignal.timeout(ms)
  const client = clientOf(server, {
    fetch: (input, init) => asks(input, { ...init, signal: deadline }),
  })
  let letGo: LetGo
  try {
    letGo = { at: await client.leave() }
  } catch (cause) {
    letGo = {
      at: 'unsure',
      why: deadline.aborted
        ? `it did not answer in ${ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`}`
        : wordsOf(cause),
    }
  } finally {
    await client.close()
  }
  await rm(dir, { recursive: true, force: true })
  return letGo
}

/** An error as a sentence, with the reason a network one carries underneath. */
function wordsOf(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause)
  const under = (cause.cause as { code?: unknown } | undefined)?.code
  return typeof under === 'string' ? `${cause.message} (${under})` : cause.message
}

/** Whether a copy at `kept` already holds the line at `at`: the same epoch, and as far or further. */
function past(kept: Cursor | null, at: Cursor): boolean {
  return kept !== null && kept.epoch === at.epoch && kept.seq >= at.seq
}

const fileOf = (stream: string) => `${stream.replace(/[^A-Za-z0-9._-]/g, '_')}.jsonl`

/**
 * The copy of one stream kept on this machine: every line it has read, and
 * where to resume. Appended as lines arrive; thrown away on a resync.
 *
 * **Each line once.** More than one reader here may follow the same stream —
 * the window, and `tade server read` beside it — and one read from the start
 * is handed every line again: so a line the copy's cursor is already past is
 * not appended, the cursor never moves back, and `read` keeps only lines
 * newer than the one before them. A copy of ipax's `tasks` once held each of
 * its 21,434 lines eight times, 71 MB read whole every time the window
 * opened, because each `tade server read tasks --from-start` appended the
 * stream again; `repeated` counts what `read` dropped, which `compact` writes
 * away.
 */
export class StreamCopy {
  private readonly path: string
  private readonly cursorPath: string
  private readonly rename: NonNullable<Renaming['rename']>

  constructor(dir: string, stream: string, { rename = nodeRename }: Renaming = {}) {
    this.rename = rename
    this.path = join(dir, 'streams', fileOf(stream))
    this.cursorPath = `${this.path}.cursor`
  }

  /**
   * What was read before, oldest first, each line once, and where to resume;
   * nothing where this machine never read it. `repeated` is how many lines
   * were dropped as ones already read.
   */
  async read(): Promise<{ items: Item[]; cursor: Cursor | null; repeated: number }> {
    const text = await readFile(this.path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return ''
      throw cause
    })
    const items: Item[] = []
    let repeated = 0
    for (const one of text.split('\n')) {
      if (one.trim() === '') continue
      let item: Item
      try {
        item = JSON.parse(one) as Item
      } catch {
        // A torn last line: read again from the server next time, by the cursor before it.
        continue
      }
      // A stream's lines come in order of seq, so one no newer than the last kept was kept already.
      const last = items.at(-1)
      if (last !== undefined && item.seq <= last.seq) {
        repeated++
        continue
      }
      items.push(item)
    }
    return { items, cursor: await this.cursor(), repeated }
  }

  async add(item: Item, at: Cursor): Promise<void> {
    if (past(await this.cursor(), at)) return
    await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 })
    await appendFile(this.path, `${JSON.stringify(item)}\n`, { mode: 0o600 })
    await this.at(at)
  }

  async at(cursor: Cursor): Promise<void> {
    const kept = await this.cursor()
    // Never back: another reader here may have taken the copy further already.
    if (kept !== null && kept.epoch === cursor.epoch && kept.seq > cursor.seq) return
    await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 })
    await writeFile(this.cursorPath, JSON.stringify(cursor), { mode: 0o600 })
  }

  /**
   * The copy written again as exactly these lines — what `read` handed back,
   * where it dropped repeats — whole or not at all, so a crash leaves the old one.
   */
  async compact(items: readonly Item[]): Promise<void> {
    await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 })
    const next = `${this.path}.compacting`
    await writeFile(next, items.map((item) => `${JSON.stringify(item)}\n`).join(''), {
      mode: 0o600,
    })
    await this.rename(next, this.path)
  }

  /** Where the copy resumes from, as its cursor file says; null where it says nothing readable. */
  private async cursor(): Promise<Cursor | null> {
    const raw = await readFile(this.cursorPath, 'utf8').catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return 'null'
      throw cause
    })
    // A cursor torn by a crash is read again from the start, which the server answers by seq.
    return /^\{.*\}$/s.test(raw.trim()) ? (JSON.parse(raw) as Cursor) : null
  }

  /** The server lost what this was a copy of. */
  async forget(): Promise<void> {
    await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 })
    await writeFile(this.path, '', { mode: 0o600 })
    await writeFile(this.cursorPath, 'null', { mode: 0o600 })
  }
}
