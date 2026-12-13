import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { type BoxExtras, Carried, type Carry, type NodeAnswer } from '@tade/protocol/node'
import { isMissing } from '@tade/sandboxes-core'

// What an agent is carried of the host's — a skill, a native extension —
// where it is too big to ride the launch it is for (`BoxExtras.stored`): put
// on this node first, a chunk at a time, by the hash of what it is (`tade/1`'s
// `carry`), and named in the launch after. Kept once, so every launch after
// that carries the same piece sends only its hash (`has`).
//
// **A piece is what its hash says, or it is nothing**: chunks are written in
// order to `<home>/c/.<sha>.part`, and the last one makes the piece only where
// the whole hashes to its name. A chunk out of order is refused in words, and
// one starting at 0 begins it again. A launch naming a piece this node does
// not have is refused, naming it, never launched without it.
//
// **Read as any carried piece is** — `Carried`'s own schema, the same paths
// and names a launch's own skills are held to — so a piece is never more
// trusted for having come a chunk at a time.
//
// **Kept while it is used**: reading one marks it, and one nobody has asked
// for in `PIECE_KEPT_MS` is removed when the node starts.

/** How long a piece nobody asked for is kept: a month. */
export const PIECE_KEPT_MS = 30 * 24 * 60 * 60_000

export class Pieces {
  private readonly dir: string
  /** What is being done to each piece now, one thing at a time. */
  private readonly busy = new Map<string, Promise<unknown>>()

  constructor(home: string) {
    this.dir = join(home, 'c')
  }

  private at(sha: string): string {
    return join(this.dir, sha)
  }

  /** One chunk of a piece written, in order; the piece made, and checked, with its last. */
  carry(chunk: Carry): Promise<NodeAnswer<'carry'>> {
    const was = this.busy.get(chunk.sha) ?? Promise.resolve()
    const now = was.catch(() => {}).then(() => this.write(chunk))
    this.busy.set(chunk.sha, now)
    return now.finally(() => {
      if (this.busy.get(chunk.sha) === now) this.busy.delete(chunk.sha)
    })
  }

  private async write(chunk: Carry): Promise<NodeAnswer<'carry'>> {
    const { sha, total, offset } = chunk
    if (await sizeOf(this.at(sha))) return { sha, have: total }
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const part = join(this.dir, `.${sha}.part`)
    if (offset === 0) await rm(part, { force: true })
    const have = (await sizeOf(part)) ?? 0
    if (offset !== have)
      throw new Error(
        `a piece's chunks are carried in order: this node has ${have} bytes of ${sha.slice(0, 12)}, not ${offset}`,
      )
    const bytes = Buffer.from(chunk.base64, 'base64')
    if (have + bytes.length > total) {
      await rm(part, { force: true })
      throw new Error(`${sha.slice(0, 12)} was carried past the ${total} bytes it said it was`)
    }
    await appendFile(part, bytes, { mode: 0o600 })
    const now = have + bytes.length
    if (now < total) return { sha, have: now }
    if ((await hashOf(part)) !== sha) {
      await rm(part, { force: true })
      throw new Error(
        `what was carried as ${sha.slice(0, 12)} is not what that hash names, so it was not kept`,
      )
    }
    await rename(part, this.at(sha))
    return { sha, have: total }
  }

  /** Which of these this node keeps. */
  async has(shas: readonly string[]): Promise<string[]> {
    const kept: string[] = []
    for (const sha of shas) if (await sizeOf(this.at(sha))) kept.push(sha)
    return kept
  }

  /**
   * A launch's extras with every stored piece read in beside its own skills
   * and extensions, and `stored` gone. Thrown, naming it, where a piece is
   * not here or is not a carried piece.
   */
  async resolve(extras: BoxExtras): Promise<BoxExtras> {
    const { stored, ...rest } = extras
    if (!stored?.length) return rest
    const skills = [...(rest.skills ?? [])]
    const extensions = [...(rest.extensions ?? [])]
    for (const one of stored) {
      const piece = await this.read(one.sha)
      ;(one.for === 'skills' ? skills : extensions).push(piece)
    }
    return {
      ...rest,
      ...(skills.length > 0 ? { skills } : {}),
      ...(extensions.length > 0 ? { extensions } : {}),
    }
  }

  private async read(sha: string): Promise<Carried> {
    let text: string
    try {
      text = await readFile(this.at(sha), 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error(
          `the launch names a piece this node does not have (${sha.slice(0, 12)}): carry it first`,
        )
      throw cause
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch (cause) {
      throw new Error(`the piece ${sha.slice(0, 12)} is not JSON: ${(cause as Error).message}`)
    }
    const read = Carried.safeParse(json)
    if (!read.success)
      throw new Error(
        `the piece ${sha.slice(0, 12)} is not a carried piece: ${read.error.issues[0]?.message ?? 'wrong shape'}`,
      )
    // Used now: kept another month from here.
    const now = new Date()
    await utimes(this.at(sha), now, now)
    return read.data
  }

  /** Every piece nobody asked for in `PIECE_KEPT_MS`, and every chunk left of one never finished, removed. Answers how many. */
  async sweep(now: number): Promise<number> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return 0
      throw cause
    }
    let gone = 0
    for (const name of names) {
      const at = join(this.dir, name)
      // One gone between the listing and the look is one fewer to remove.
      const info = await stat(at).catch((cause: Error) =>
        isMissing(cause) ? null : Promise.reject(cause),
      )
      if (!info || now - info.mtimeMs < PIECE_KEPT_MS) continue
      await rm(at, { force: true })
      gone++
    }
    return gone
  }
}

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw cause
  }
}

function hashOf(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('data', (data) => hash.update(data))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** For tests and the server's own: a piece as it is stored, and its hash. */
export function pieceOf(carried: Carried): { bytes: Buffer; sha: string } {
  const bytes = Buffer.from(JSON.stringify(carried), 'utf8')
  return { bytes, sha: createHash('sha256').update(bytes).digest('hex') }
}

/** Written whole, for tests that put a piece in place without carrying it. */
export async function putPiece(home: string, carried: Carried): Promise<string> {
  const { bytes, sha } = pieceOf(carried)
  await mkdir(join(home, 'c'), { recursive: true, mode: 0o700 })
  await writeFile(join(home, 'c', sha), bytes, { mode: 0o600 })
  return sha
}
