import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import {
  DEFAULT_INDEX,
  type FeedHeld,
  MANIFEST,
  Manifest,
  NODE_NAME,
  openIndex,
  readBeside,
  SegmentReader,
} from '@tade/journal'
import { OWN, type RangeQuery } from '@tade/journal-index-core'
import { heldBy } from '@tade/workbench/lock'
import { indexPath, journalDir, machinesDir, USER_ID, usersDir } from './home.ts'

// Questions about a server's home, asked beside it: what `tade server status`
// and `tade server log` read. Like local Tade's `status` and `logs`, they read
// the files and never ask the process holding the home, so a question works
// whether or not the server is running and never waits on it. The index is
// opened to read, and a line is read where it says.

/** What a server's home holds, from its files. Unknown is said as null, never as nought. */
export interface ServerState {
  home: string
  /** The pid holding the home, or null where nothing is. */
  running: number | null
  server: { id: string; epoch: { id: string; at: string }; mode: string } | null
  journal: {
    segments: number
    sealed: number
    /** The highest seq the manifest has written down; the open segment's newest lines are past it. */
    seq: number
    bytes: number
  } | null
  /** Whether the index is there to read through. */
  indexed: boolean
  nodes: FeedHeld[]
  users: string[]
  /** What would not read: a question about the home never throws, and never passes a failed look off as nothing there. */
  warnings: string[]
}

export async function serverState(home: string): Promise<ServerState> {
  const warnings: string[] = []
  // Not there is an answer (null); there and unreadable is said, never passed off as not there.
  const missing = (cause: unknown) => (cause as NodeJS.ErrnoException | null)?.code === 'ENOENT'
  const text = async (path: string): Promise<string | null> => {
    try {
      return await readFile(path, 'utf8')
    } catch (cause) {
      if (missing(cause)) return null
      warnings.push(`${path} would not read: ${words(cause)}`)
      return null
    }
  }
  const list = async (dir: string): Promise<string[]> => {
    try {
      return (await readdir(dir)).sort()
    } catch (cause) {
      if (missing(cause)) return []
      warnings.push(`${dir} would not list: ${words(cause)}`)
      return []
    }
  }
  const json = (path: string, one: string | null): unknown => {
    if (one === null) return null
    try {
      return JSON.parse(one)
    } catch (cause) {
      warnings.push(`${path} is not JSON: ${words(cause)}`)
      return null
    }
  }
  const serverPath = join(home, 'server.json')
  const server = json(serverPath, await text(serverPath)) as ServerState['server']
  const manifestPath = join(journalDir(home), MANIFEST)
  const manifestRaw = json(manifestPath, await text(manifestPath))
  const parsed = manifestRaw === null ? null : Manifest.safeParse(manifestRaw)
  if (parsed && !parsed.success)
    warnings.push(`${manifestPath} does not read as a journal's manifest`)
  const manifest = parsed?.success ? parsed.data : null
  const nodes: FeedHeld[] = []
  for (const name of await list(machinesDir(home))) {
    if (!NODE_NAME.test(name)) continue
    const path = join(machinesDir(home), name, 'feed.json')
    const held = json(path, await text(path))
    if (held !== null) nodes.push(held as FeedHeld)
  }
  const users = (await list(usersDir(home))).filter((one) => USER_ID.test(one))
  return {
    home,
    running: await heldBy(home),
    server,
    journal: manifest
      ? {
          segments: manifest.segments.length,
          sealed: manifest.segments.filter((one) => one.sealed !== null).length,
          seq: Math.max(manifest.seq, ...manifest.segments.map((one) => one.last ?? 0)),
          bytes: manifest.segments.reduce((sum, one) => sum + one.bytes, 0),
        }
      : null,
    indexed: existsSync(indexPath(home)),
    nodes,
    users,
    warnings,
  }
}

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/**
 * One page of the journal, read beside the server: through its index opened to
 * read, each line where the index says. A home with no index yet is one the
 * server has not opened, and is said so.
 */
export async function readServerJournal(
  home: string,
  query: RangeQuery,
  index: string = DEFAULT_INDEX,
): Promise<TadeEvent[]> {
  if (!existsSync(indexPath(home))) {
    throw new Error(`${home} has no journal index yet: \`tade server run\` builds it`)
  }
  const reading = openIndex(index, { path: indexPath(home), readonly: true })
  try {
    return await readBeside({
      index: reading,
      own: new SegmentReader(journalDir(home)),
      held: (origin) =>
        origin !== OWN && NODE_NAME.test(origin)
          ? new SegmentReader(join(machinesDir(home), origin, 'journal'))
          : null,
      query,
    })
  } finally {
    await reading.close()
  }
}
