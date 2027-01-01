import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT } from './repo.ts'

/** Something its makers publish, pinned here by what is in it. */
export interface Archive {
  url: string
  sha256: string
}

/** An archive's path on this machine: downloaded once and checked every time. */
export async function fetched(
  { url, sha256 }: Archive,
  dir = join(ROOT, 'dist/archives'),
): Promise<string> {
  const name = url.slice(url.lastIndexOf('/') + 1)
  const path = join(dir, name)
  if (!existsSync(path)) {
    const got = await fetch(url, { signal: AbortSignal.timeout(900_000) })
    if (!got.ok) throw new Error(`${url} answered ${got.status}`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(`${path}.part`, Buffer.from(await got.arrayBuffer()))
    renameSync(`${path}.part`, path)
  }
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (sha !== sha256) {
    rmSync(path)
    throw new Error(`${name} is not the one pinned here: its SHA-256 is ${sha}`)
  }
  return path
}

/**
 * The `tar` that opens all of them, zip files too: a Mac's own, and Windows'
 * own, by path because Git Bash has another one that reads `C:` as a machine.
 */
export const TAR =
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar'
