import { chmodSync, realpathSync, statSync } from 'node:fs'
import { chmod } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { isBelow } from './paths.ts'

// Whether a file is its owner's alone, and making it so.
//
// On macOS and Linux that is the file's mode. Windows has none: Node makes one up
// (0666, or 0444 for read-only) and `chmod` only moves the read-only mark, so a mode
// read there says nothing. What keeps a file private there is where it is: a person's
// profile folder is theirs, the system's and the administrators', and what is made in
// it inherits that. So there, narrowing does nothing, and the question is answered by place.

/** The machine asked about: this one, unless a test says another. */
export interface PrivateOn {
  platform?: NodeJS.Platform
  /** The person's profile folder. */
  profile?: string
  real?: (path: string) => string
}

/** Make a file its owner's alone (`0600`), or a folder with `0700`. Nothing to do on Windows. */
export async function narrow(path: string, mode = 0o600, on: PrivateOn = {}): Promise<void> {
  if ((on.platform ?? process.platform) !== 'win32') await chmod(path, mode)
}

export function narrowSync(path: string, mode = 0o600, on: PrivateOn = {}): void {
  if ((on.platform ?? process.platform) !== 'win32') chmodSync(path, mode)
}

/**
 * Whether only its owner can read what is at `path`, which has to be there. On Windows:
 * whether it is in the person's profile, as the system knows it rather than `USERPROFILE`,
 * both with their links and short names (`RUNNER~1`) followed.
 */
export function ownersAlone(path: string, on: PrivateOn = {}): boolean {
  if ((on.platform ?? process.platform) !== 'win32') return (statSync(path).mode & 0o077) === 0
  const real = on.real ?? realpathSync.native
  return isBelow(real(path), real(on.profile ?? userInfo().homedir), 'windows')
}
