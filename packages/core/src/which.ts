import { accessSync, constants, statSync } from 'node:fs'
import { posix, win32 } from 'node:path'

/** The machine a command is looked up on: this one, unless a test says another. */
export interface LookedOn {
  platform?: NodeJS.Platform
  cwd?: string
  /** Whether a file is there to be run. */
  runs?: (path: string) => boolean
}

/** What Windows runs by name where `PATHEXT` does not say. */
const PATHEXT = '.COM;.EXE;.BAT;.CMD'
/** Endings a process can be started from; a batch file needs `cmd.exe`, and Node refuses one. */
const STARTS = new Set(['.com', '.exe'])
const BATCH = new Set(['.bat', '.cmd'])

/** A variable by its name: on Windows in any case, where `PATH` is mostly `Path`. */
export function envNamed(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== 'win32' || env[name] !== undefined) return env[name]
  const key = Object.keys(env).find((one) => one.toUpperCase() === name.toUpperCase())
  return key === undefined ? undefined : env[key]
}

/** Whether a command names its own file rather than one to be looked up on `PATH`. */
export const namesFile = (command: string, platform: NodeJS.Platform = process.platform): boolean =>
  (platform === 'win32' ? /[\\/]|^[a-z]:/i : /\//).test(command)

function runsHere(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    // Windows calls everything that is there executable, a folder included.
    return process.platform !== 'win32' || statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Resolve a command the way exec would, so a missing binary is discovered
 * before anything is started. Both drivers need this for the same reason: a
 * backend that reports a failed launch asynchronously would otherwise leave a
 * phantom lane behind.
 *
 * On Windows a program has an ending, which `PATHEXT` lists. One that can be
 * started (`.exe`) is taken from anywhere on `PATH` before a `.cmd`, and a file
 * with no ending is never the answer: npm puts a shell script there.
 */
export function resolveCommand(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  on: LookedOn = {},
): string | null {
  const platform = on.platform ?? process.platform
  const windows = platform === 'win32'
  const { isAbsolute, join, delimiter } = windows ? win32 : posix
  const runs = on.runs ?? runsHere
  const cwd = on.cwd ?? process.cwd()
  const named = namesFile(command, platform)
  let places: string[]
  if (named) {
    places = [isAbsolute(command) ? command : join(cwd, command)]
  } else {
    places = (envNamed(env, 'PATH', platform) ?? '')
      .split(delimiter)
      // A folder with a `;` in its name is quoted there.
      .map((dir) => (windows ? dir.replaceAll('"', '') : dir))
      // One relative to where Tade stands would run whatever a checkout holds.
      .filter((dir) => dir !== '' && (!windows || isAbsolute(dir)))
      .map((dir) => join(dir, command))
  }
  if (!windows) return places.find(runs) ?? null
  const own = win32.extname(command).toLowerCase()
  const endings = (envNamed(env, 'PATHEXT', platform) || PATHEXT).toLowerCase().split(';')
  const rounds =
    STARTS.has(own) || BATCH.has(own)
      ? [['']]
      : [STARTS, BATCH].map((kind) => endings.filter((one) => kind.has(one)))
  for (const round of rounds)
    for (const place of places)
      for (const ending of round) if (runs(place + ending)) return place + ending
  return null
}

/** Environment as exec wants it: test runners inject non-string values. */
export function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') out[k] = v
  return out
}
