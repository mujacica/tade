import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { envNamed, type LookedOn } from './which.ts'

// Where Git for Windows is when `PATH` does not say. A program keeps the PATH it
// was started with, so a Git installed while Tade runs is on nobody's until the
// next sign-in. Its installer puts it in one of these, for everybody or for one
// person, or where somebody chose, which it writes in the registry (`askForGit`).

export interface GitOn extends LookedOn {
  env?: Readonly<Record<string, string | undefined>>
  exists?: (path: string) => boolean
}

/** The folders the registry named, the last time it was asked. */
let told: readonly string[] = []
export const gitToldAt = (folders: readonly string[]): void => {
  told = folders
}

/** Every folder Git for Windows may be in, whether or not it is. */
export function gitPlaces(env: Readonly<Record<string, string | undefined>>): string[] {
  const under = (name: string, ...more: string[]) => {
    const at = envNamed(env, name, 'win32')
    return at ? [win32.join(at, ...more, 'Git')] : []
  }
  return [
    ...new Set([
      ...under('ProgramFiles'),
      ...under('ProgramW6432'),
      ...under('ProgramFiles(x86)'),
      ...under('LOCALAPPDATA', 'Programs'),
      ...told,
    ]),
  ]
}

/** The `git.exe` of an installed Git for Windows; null on any other system. */
export function installedGit(on: GitOn = {}): string | null {
  if ((on.platform ?? process.platform) !== 'win32') return null
  const exists = on.exists ?? existsSync
  const all = gitPlaces(on.env ?? process.env).map((root) => win32.join(root, 'cmd', 'git.exe'))
  return all.find((one) => exists(one)) ?? null
}

/** The PowerShell every Windows has. */
export const windowsPowerShell = (env: Readonly<Record<string, string | undefined>>): string =>
  win32.join(
    envNamed(env, 'SystemRoot', 'win32') || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
