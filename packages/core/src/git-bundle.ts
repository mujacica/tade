import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { runProgram } from './run.ts'

// Work carried between two machines as git carries it (design §6.2, phase 5):
// a bundle — one file holding the commits one side has and the other lacks —
// cut into pieces small enough for a `tade/1` frame, put back together on the
// far side, checked against its hash, and fetched from as any repository is.
//
// Used both ways: a node on another machine is **seeded** with a project's
// repository before a box there is checked out from it (the master's path is
// not on the node's disk), and a box's branch is **brought back** to the
// master after a turn (the box's checkout is not on the master's disk). One
// shape for both, so each is held to the same checks: a piece out of order, a
// file whose hash is not what was said, or a bundle git will not verify is
// refused — never half-fetched.
//
// **Only commits the other side lacks**: the far side says what it has
// (`have`), and the bundle stops at whichever of those this side has too, so a
// second turn carries its own commits rather than the repository again.

/** How much of a bundle one piece carries, before base64 (under `tade/1`'s `CARRY_CHUNK` once encoded): a frame is 64 KiB whole. */
export const PIECE_BYTES = 29 * 1024

/** The most a bundle may be. A repository past this is said to be too large to carry, rather than tried. */
export const BUNDLE_MOST = 2 * 1024 ** 3

const GIT_MS = 10 * 60_000

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

async function git(args: string[], cwd: string): Promise<string> {
  const ran = await runProgram('git', args, { cwd, timeoutMs: GIT_MS, maxBuffer: 16 * 1024 * 1024 })
  if (ran.code !== 0)
    throw new Error(
      ran.timedOut
        ? `git ${args[0]} ran out of time`
        : ran.stderr.trim().split('\n').slice(-2).join(' ') || `git ${args[0]} failed`,
    )
  return ran.stdout
}

/** Which of `have` this repository holds as commits: what a bundle made here may stop at. */
export async function heldOf(repo: string, have: readonly string[]): Promise<string[]> {
  const held: string[] = []
  for (const sha of have) {
    if (!SHA.test(sha)) continue
    const ran = await runProgram('git', ['cat-file', '-e', `${sha}^{commit}`], {
      cwd: repo,
      timeoutMs: 10_000,
    })
    if (ran.code === 0) held.push(sha)
  }
  return held
}

/** The commits at the tips of `refs` in `repo`: what a far side says it has. */
export async function tipsOf(repo: string, refs = 'refs/heads/'): Promise<string[]> {
  const out = await git(['for-each-ref', '--format=%(objectname)', refs], repo)
  return [...new Set(out.split('\n').filter((line) => SHA.test(line)))].slice(0, 200)
}

export interface Made {
  /** Where the bundle is; the caller removes it. Null where there was nothing the far side lacks. */
  file: string | null
  size: number
  sha256: string
}

/**
 * A bundle of `refs` in `repo` — the commits the far side lacks of them — at
 * `file`. Null where it already has every one of them.
 */
export async function makeBundle(
  repo: string,
  refs: readonly string[],
  have: readonly string[],
  file: string,
): Promise<Made> {
  const not = await heldOf(repo, have)
  // Every tip the far side has already: nothing to carry, which git would refuse to bundle.
  // `rev-parse` names the tips of a ref and of `--branches` alike.
  const tips = (await git(['rev-parse', ...refs], repo))
    .split('\n')
    .filter((line) => SHA.test(line))
  if (tips.length === 0) throw new Error(`${refs.join(' ')} names no commit in ${repo}`)
  if (tips.every((tip) => not.includes(tip))) return { file: null, size: 0, sha256: '' }
  await git(['bundle', 'create', '--quiet', file, ...refs, ...not.map((sha) => `^${sha}`)], repo)
  const size = (await stat(file)).size
  if (size > BUNDLE_MOST) {
    await rm(file, { force: true })
    throw new Error(
      `what is to be carried is ${Math.round(size / 1024 ** 2)} MiB, past the ${BUNDLE_MOST / 1024 ** 3} GiB a bundle may be`,
    )
  }
  return { file, size, sha256: await hashOf(file) }
}

export async function hashOf(file: string): Promise<string> {
  const hash = createHash('sha256')
  // The stream closes the file itself, read to its end or failed.
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The piece of `file` at `offset`, as base64; empty past its end. */
export async function pieceOf(file: string, offset: number): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(PIECE_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, PIECE_BYTES, offset)
    return buffer.subarray(0, bytesRead).toString('base64')
  } finally {
    await handle.close()
  }
}

/**
 * A bundle being put back together from its pieces, in order. `add` refuses a
 * piece that is not the next one; `done` checks the whole against its hash.
 */
export class Assembly {
  private at = 0
  private readonly hash = createHash('sha256')
  private handle: Awaited<ReturnType<typeof open>> | null = null
  readonly file: string
  readonly size: number
  readonly sha256: string

  constructor(file: string, size: number, sha256: string) {
    this.file = file
    this.size = size
    this.sha256 = sha256
    if (!Number.isSafeInteger(size) || size < 0 || size > BUNDLE_MOST)
      throw new Error(`a bundle of ${size} bytes is not one that is taken`)
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('a bundle is said with its sha256')
  }

  get received(): number {
    return this.at
  }

  async add(offset: number, base64: string): Promise<void> {
    if (offset !== this.at) throw new Error(`a piece at ${offset} where ${this.at} was next`)
    const bytes = Buffer.from(base64, 'base64')
    if (bytes.length === 0 || this.at + bytes.length > this.size)
      throw new Error(
        `a piece of ${bytes.length} bytes at ${offset} runs past the ${this.size} said`,
      )
    this.handle ??= await open(this.file, 'w', 0o600)
    await this.handle.write(bytes, 0, bytes.length, offset)
    this.hash.update(bytes)
    this.at += bytes.length
  }

  /** The bundle whole: closed, and its hash checked. Throws, and removes the file, where it is not what was said. */
  async done(): Promise<string> {
    await this.handle?.close()
    this.handle = null
    const sha = this.hash.digest('hex')
    if (this.at !== this.size || sha !== this.sha256) {
      await rm(this.file, { force: true })
      throw new Error(
        this.at !== this.size
          ? `the bundle ended at ${this.at} of the ${this.size} bytes said`
          : 'the bundle is not what its sha256 said',
      )
    }
    return this.file
  }

  async abandon(): Promise<void> {
    const handle = this.handle
    this.handle = null
    try {
      await handle?.close()
    } finally {
      await rm(this.file, { force: true })
    }
  }
}

/** Fetches `refspecs` from a bundle git first verifies against `repo`. */
export async function fetchBundle(
  repo: string,
  file: string,
  refspecs: readonly string[],
): Promise<void> {
  await git(['bundle', 'verify', '--quiet', file], repo)
  await git(['fetch', '--quiet', '--no-tags', file, ...refspecs], repo)
}

/** Reads a whole bundle from a far side, a piece at a time, into `file`. */
export async function receive(
  made: { size: number; sha256: string },
  file: string,
  piece: (offset: number) => Promise<string>,
): Promise<string> {
  const assembly = new Assembly(file, made.size, made.sha256)
  try {
    while (assembly.received < made.size)
      await assembly.add(assembly.received, await piece(assembly.received))
    return await assembly.done()
  } catch (cause) {
    await assembly.abandon().catch((also: unknown) => {
      throw alsoFailed(cause, also)
    })
    throw cause
  }
}

/** What went wrong first, and that putting it away went wrong too: the first is what is said first. */
export function alsoFailed(cause: unknown, also: unknown): Error {
  const what = (one: unknown) => (one instanceof Error ? one.message : String(one))
  return new Error(`${what(cause)} (and the bundle could not be put away: ${what(also)})`, {
    cause,
  })
}
