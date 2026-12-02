import { chmodSync, chownSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { chmod, chown, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'vitest'

// The folder Caddy reaches Tade's socket through has the setgid bit
// (`publicDirCommand`), and the tests of that socket make a real one. Not every
// machine lets them: Tade's own service takes the bit away from everything
// under it (`RestrictSUIDSGID`, `core/src/service.ts`), agents and their tests
// included, and that setting stays.
//
// So whether this machine allows one is **tried, once, here**, and a test that
// needs one is skipped with the reason in its own name where it does not. In CI
// nothing is skipped: the test runs, and fails for the folder it could not have.

/** What such a folder is, as the command makes it: this user's, its group's to enter. */
const PUBLIC_MODE = 0o2750

/** Make one for real and look at it: why it could not be had, or null where it was. */
function refused(): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'tade-setgid-'))
  try {
    chownSync(dir, process.getuid?.() ?? 0, process.getgid?.() ?? 0)
    chmodSync(dir, PUBLIC_MODE)
    const mode = statSync(dir).mode & 0o7777
    return mode === PUBLIC_MODE
      ? null
      : `this machine dropped the setgid bit: ${mode.toString(8)} for ${PUBLIC_MODE.toString(8)}`
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? String(err)
    return `this machine refuses a setgid folder: ${code}, as under Tade’s own service`
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Why a test that needs one is skipped, or null to run it: never skipped in CI. */
export function skipFor(why: string | null, ci: string | undefined): string | null {
  return ci ? null : why
}

/** Why this machine cannot have one, whether or not that skips anything. */
const REFUSED = refused()
const SKIPPED = skipFor(REFUSED, process.env.CI)

/** A test that needs a setgid folder. */
export const itSetgid: (name: string, fn: () => Promise<void>) => void =
  SKIPPED === null ? it : (name, fn) => it.skip(`${name} (skipped: ${SKIPPED})`, fn)

/** The mode for a test that has a public folder and is about something else: the real one wherever it can be had. */
export const PUBLIC_OR_PLAIN = SKIPPED === null ? PUBLIC_MODE : 0o750

/** A folder like the one `publicDirCommand` makes, or of another mode. */
export async function publicDir(mode = PUBLIC_MODE): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tade-pub-'))
  // This user's own group first: a folder in `/tmp` is `wheel`'s, and a setgid
  // bit on a group its owner is not in is dropped without a word.
  await chown(dir, process.getuid?.() ?? 0, process.getgid?.() ?? 0)
  await chmod(dir, mode)
  return dir
}
