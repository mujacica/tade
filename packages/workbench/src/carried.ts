import { isUtf8 } from 'node:buffer'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { BoxedCarried } from './boxed.ts'

// What an agent on the host is given by path — skills, native extension
// modules, MCP configs (`WorkerExtras`) — read here so an agent in a box is
// given the same (design §6.2). A box sees nothing of this machine's, and its
// node may be another machine, so the files themselves ride its `launch`, and
// the node writes them where the box sees them read-only.
//
// **Never a key.** A skill or a module is what an extension ships, and is
// carried as it is, but for what is hidden in it (`.env`, `.git`) and
// `node_modules`, which are never the piece itself. An MCP config is where a
// key would be — a server's `env` and `headers` — so each server is carried
// without them, and what was taken out is said (`mcpForBox`).
//
// **Bounded, but not by a frame.** What fits rides the launch; what does not
// is put on the node first by its content's hash and named in the launch
// (`@tade/server`'s `carry.ts`, `tade/1`'s `carry`), so a big skill no longer
// refuses an agent's start. A piece is still bounded — by what one piece
// carried to a node may be (`CARRY_MOST`, 64 MiB, of which base64 takes a
// third) and the files `Carried` holds — and one past it is refused in words,
// which refuses the start, rather than carried in part.

/** The most files one piece may hold: what a `Carried` holds. */
export const CARRIED_FILES_MOST = 500

/** The most bytes one piece may hold, before it is written out: room under `CARRY_MOST` once in base64 and JSON. */
export const CARRIED_BYTES_MOST = 32 * 1024 ** 2

/** How deep a piece's folders may go. */
const DEPTH_MOST = 8

/** Never part of a piece: what is hidden, and what was installed beside it. */
const left = (name: string) => name.startsWith('.') || name === 'node_modules'

/** One file or folder of the host's, read to be carried into a box. Thrown, in words, where it cannot be. */
export async function carryPiece(path: string): Promise<BoxedCarried> {
  const name = basename(path)
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(name))
    throw new Error(`${path} cannot be carried into a box: its name is not one a box can be given`)
  const top = await stat(path)
  const files: BoxedCarried['files'] = []
  let bytes = 0
  const add = async (at: string, inside: string) => {
    const data = await readFile(at)
    bytes += data.length
    if (files.length >= CARRIED_FILES_MOST || bytes > CARRIED_BYTES_MOST)
      throw new Error(
        `${path} is too big to carry into a box: past ${CARRIED_FILES_MOST} files or ${CARRIED_BYTES_MOST / 1024 ** 2} MiB`,
      )
    files.push({ path: inside, ...asText(data) })
  }
  if (top.isFile()) {
    await add(path, name)
    return { name, kind: 'file', files }
  }
  if (!top.isDirectory())
    throw new Error(`${path} is neither a file nor a folder to carry into a box`)
  const walk = async (dir: string, inside: string, depth: number): Promise<void> => {
    if (depth > DEPTH_MOST) throw new Error(`${path} is too deep to carry into a box`)
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (left(entry.name)) continue
      const at = join(dir, entry.name)
      const rel = inside ? `${inside}/${entry.name}` : entry.name
      // Followed, as its harness on the host would follow it.
      const what = entry.isSymbolicLink() ? await stat(at) : entry
      if (what.isDirectory()) await walk(at, rel, depth + 1)
      else if (what.isFile()) await add(at, rel)
    }
  }
  await walk(path, '', 0)
  return { name, kind: 'folder', files }
}

/** A file's bytes as text where they are UTF-8, and as base64 where they are not. */
function asText(data: Buffer): { text: string } | { base64: string } {
  return isUtf8(data) ? { text: data.toString('utf8') } : { base64: data.toString('base64') }
}

/**
 * An MCP config, as a box is given it: each server without its `env` and
 * `headers`, where a key would be, and the servers that lost them named so
 * that can be said. Thrown where it is not a config.
 */
export function mcpForBox(text: string, from: string): { text: string; stripped: string[] } {
  let config: unknown
  try {
    config = JSON.parse(text)
  } catch (cause) {
    throw new Error(`${from} is not an MCP config: ${(cause as Error).message}`)
  }
  const servers = (config as { mcpServers?: unknown } | null)?.mcpServers
  if (!servers || typeof servers !== 'object' || Array.isArray(servers))
    throw new Error(`${from} is not an MCP config: it has no mcpServers`)
  const stripped: string[] = []
  const kept: Record<string, unknown> = {}
  for (const [name, server] of Object.entries(servers as Record<string, unknown>)) {
    if (!server || typeof server !== 'object') continue
    const { env, headers, ...rest } = server as Record<string, unknown>
    if (env !== undefined || headers !== undefined) stripped.push(name)
    kept[name] = rest
  }
  return {
    text: `${JSON.stringify({ ...(config as object), mcpServers: kept }, null, 2)}\n`,
    stripped,
  }
}
