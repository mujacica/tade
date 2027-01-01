import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveCommand } from './which.ts'

// Tade's own program for what Windows has no other way to be asked (`native/windows`): holding a
// command and all it starts in a job object, and listing processes and ports where there is no `ps`
// or `lsof`. GitHub builds it (`.github/workflows/windows.yml`); nowhere else has one or needs it.

/** Where its build is put. */
export const WINDOWS_HELPER = fileURLToPath(
  new URL('../../../native/windows/bin/tade-windows.exe', import.meta.url),
)

/** What a look that it could not make calls it. */
export const WINDOWS_HELPER_NAME = 'tade-windows.exe'

export const NO_WINDOWS_HELPER = `there is no ${WINDOWS_HELPER} on this machine, which holds what an agent runs so that it can be stopped. In a checkout, run cargo build --release in native/windows and copy it there from target/release`

/** The machine, and where its files are: this one, unless a test says another. */
export interface HelpedOn {
  platform?: NodeJS.Platform
  exists?: (path: string) => boolean
  /** The environment a bare name is looked for in: this one's. */
  env?: Readonly<Record<string, string | undefined>> | undefined
}

/**
 * A program and its arguments, run so that ending it ends everything it started. A process group
 * does that everywhere but on Windows, which has none: there the program runs under the helper, in
 * a job that ends with it. What the helper cannot start is left as it is, to fail in Node's own
 * words; and with no helper a stop reaches the program alone.
 */
export function inJob(
  file: string,
  args: readonly string[],
  on: HelpedOn = {},
): { file: string; args: string[] } {
  const asked = { file, args: [...args] }
  if ((on.platform ?? process.platform) !== 'win32') return asked
  const exists = on.exists ?? existsSync
  const at = win32.isAbsolute(file) ? file : resolveCommand(file, on.env ?? process.env)
  const held = at !== null && /\.(?:exe|com)$/i.test(at) && exists(at) && exists(WINDOWS_HELPER)
  return held ? { file: WINDOWS_HELPER, args: ['run', at, ...args] } : asked
}
