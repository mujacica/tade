import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isMissing } from './collect.ts'
import { SANDBOX_ID, type Sandbox, type SnapshotInfo } from './port.ts'

// What a box can be kept as and started from again (design §14.2, phase 4):
// an environment's dependencies installed once, then every task's box made
// from it rather than installing them again.
//
// **Two kinds, declared, never sniffed** (`capabilities.snapshot`):
//
// - `filesystem` — the box's own files: its home and its workdir, as they were.
//   A box made from one has them and nothing that was running. This is what a
//   provider with no memory to keep can give (gVisor rootless, `none`), and it
//   is given here the same way for each: `tar` inside the box, read out, and
//   written in again (`TarSnapshots`), so the files a box made from it has are
//   the box's own user's, as if it had written them.
// - `memory` — the whole box, processes included, as a VM's snapshot is
//   (Firecracker). A box made from one carries on what was running.
//
// **Never a shared folder** (`SandboxSpec.shared`): those are the node's —
// supervision, a checkout — and a node keeps the checkout half of an
// environment itself (`@tade/node`'s environments). Never a secret either: a
// box's secrets are in its processes' environments, which a filesystem
// snapshot does not hold; a memory snapshot does, so a provider that keeps one
// keeps it as a key is kept (`writeKept`), and a node never snapshots a box a
// subscription's token was handed to.

/** Where a filesystem snapshot is written inside the box while it is read out. */
const SCRATCH = 'tade-snapshot.tar'

/** What a snapshot of each kind of folder is kept as. */
const PARTS = ['home', 'work'] as const

/**
 * Filesystem snapshots kept in one folder of a provider's: `<dir>/<id>/`
 * holding `home.tar`, `work.tar` and `snapshot.json`. Written to a folder
 * beside it and renamed into place, so a snapshot half written is never listed.
 */
export class TarSnapshots {
  readonly dir: string
  private readonly provider: string
  /** Where the box can write a file of its own that is in neither its home nor its workdir. */
  private readonly scratch: (box: Sandbox) => string

  constructor(opts: { dir: string; provider: string; scratch: (box: Sandbox) => string }) {
    this.dir = opts.dir
    this.provider = opts.provider
    this.scratch = opts.scratch
  }

  /** The box's home and workdir kept as `id`; thrown, in tar's words, where it could not be. */
  async take(box: Sandbox, id: string): Promise<SnapshotInfo> {
    checkSnapshotId(id)
    const at = join(this.dir, id)
    if (await this.read(id)) throw new Error(`there is already a snapshot called ${id}`)
    const writing = join(this.dir, `.${id}.${process.pid}.${Date.now()}`)
    await mkdir(writing, { recursive: true, mode: 0o700 })
    try {
      let bytes = 0
      for (const part of PARTS) {
        const from = part === 'home' ? box.info.user.home : box.info.workdir
        const tar = await this.readOut(box, from)
        bytes += tar.byteLength
        await writeFile(join(writing, `${part}.tar`), tar, { mode: 0o600 })
      }
      const info: SnapshotInfo = {
        id,
        provider: this.provider,
        kind: 'filesystem',
        box: box.info.id,
        task: box.info.task,
        created: new Date().toISOString(),
        bytes,
      }
      await writeFile(join(writing, 'snapshot.json'), `${JSON.stringify(info, null, 2)}\n`)
      await rename(writing, at)
      return info
    } catch (cause) {
      await rm(writing, { recursive: true, force: true }).catch((err: Error) => {
        ;(cause as Error).message +=
          ` (and what was begun of it could not be taken away: ${err.message})`
      })
      throw cause
    }
  }

  /** What `id` put back into a box just made: its home and workdir as the snapshot's box had them. */
  async restore(box: Sandbox, id: string): Promise<void> {
    if (!(await this.read(id))) throw new Error(`there is no snapshot called ${id}`)
    for (const part of PARTS) {
      const into = part === 'home' ? box.info.user.home : box.info.workdir
      const tar = await readFile(join(this.dir, id, `${part}.tar`))
      const scratch = this.scratch(box)
      await box.write(scratch, tar)
      try {
        const ran = await box.exec(['tar', '-x', '-f', scratch, '-C', into])
        if (ran.code !== 0) {
          throw new Error(`the snapshot ${id} could not be put back: ${said(ran.stderr, ran.code)}`)
        }
      } catch (cause) {
        await box.exec(['rm', '-f', scratch]).catch(alsoSaid(cause, scratch))
        throw cause
      }
      await box.exec(['rm', '-f', scratch])
    }
  }

  async read(id: string): Promise<SnapshotInfo | null> {
    if (!SANDBOX_ID.test(id)) return null
    try {
      return JSON.parse(await readFile(join(this.dir, id, 'snapshot.json'), 'utf8')) as SnapshotInfo
    } catch (cause) {
      if (isMissing(cause)) return null
      throw cause
    }
  }

  async list(): Promise<SnapshotInfo[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    const found: SnapshotInfo[] = []
    for (const name of names) {
      const one = await this.read(name)
      if (one) found.push(one)
    }
    return found.sort((a, b) => a.created.localeCompare(b.created))
  }

  /** Gone; one that is not there is left so. */
  async forget(id: string): Promise<void> {
    if (!SANDBOX_ID.test(id)) return
    await rm(join(this.dir, id), { recursive: true, force: true })
  }

  /** One folder of the box's, as a tar of what is in it, read out of the box. */
  private async readOut(box: Sandbox, from: string): Promise<Uint8Array> {
    const scratch = this.scratch(box)
    let tar: Uint8Array
    try {
      const ran = await box.exec(['tar', '-c', '-f', scratch, '-C', from, '.'])
      if (ran.code !== 0) {
        throw new Error(
          `a snapshot of ${box.info.id} could not be taken: ${said(ran.stderr, ran.code)}`,
        )
      }
      tar = await box.read(scratch)
    } catch (cause) {
      await box.exec(['rm', '-f', scratch]).catch(alsoSaid(cause, scratch))
      throw cause
    }
    await box.exec(['rm', '-f', scratch])
    return tar
  }
}

/**
 * What a failed `rm` of `scratch` adds to `cause`, which stays what is thrown:
 * a box that can no longer run programs cannot run `rm` either, and its
 * `spawn rm ENOENT` must not stand in for tar's own words.
 */
const alsoSaid = (cause: unknown, scratch: string) => (err: unknown) => {
  if (cause instanceof Error) {
    cause.message += ` (and ${scratch} could not be taken away: ${err instanceof Error ? err.message : String(err)})`
  }
}

/** Where `TarSnapshots` writes inside a box that has a `/tmp` of its own. */
export const tmpScratch = () => `/tmp/${SCRATCH}`

/** What a snapshot may be called: as a box may. */
export function checkSnapshotId(id: string): void {
  if (!SANDBOX_ID.test(id)) {
    throw new Error(`a snapshot may be called lower case letters, digits and dashes, not "${id}"`)
  }
}

const said = (stderr: string, code: number | null) =>
  stderr.trim().split('\n').slice(-2).join(' ') || `tar exited ${code}`
