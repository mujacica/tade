import { hostname } from 'node:os'
import { type RunResult, runProgram } from '@tade/core'
import { localNameOf } from './surface.ts'

/** Long enough for `scutil` on a loaded machine; past it, the host name is the answer. */
export const LOCAL_NAME_MS = 2_000

export interface LocalNameDeps {
  run: (
    command: string,
    args: readonly string[],
    options: { timeoutMs: number },
  ) => Promise<RunResult>
  platform: NodeJS.Platform
  hostname: () => string
}

const HERE: LocalNameDeps = { run: runProgram, platform: process.platform, hostname }

/**
 * This machine's `.local` name before `localNameHere` has answered: the host
 * name's first label, read here so this file stays the one that reads it for
 * the door (`test/hostname.test.ts`).
 */
export function localNameAtOnce(deps: Pick<LocalNameDeps, 'hostname'> = HERE): string | null {
  return localNameOf(deps.hostname())
}

/**
 * This machine's `.local` name as its own responder answers it, or null where
 * it has none a certificate can carry (`localNameOf`).
 *
 * On a Mac that is Bonjour's local host name (`scutil --get LocalHostName`),
 * which Sharing sets, and which the host name need not be: the host name may
 * be one DHCP handed out, or one somebody set apart from it. A certificate for
 * the host name's first label would then be for a name nothing answers. Where
 * `scutil` is missing, fails, says nothing usable or runs out of time, the
 * host name's first label is the answer — as it is everywhere else, where
 * Avahi answers the host name itself. Never throws, and waits at most
 * `LOCAL_NAME_MS`.
 */
export async function localNameHere(deps: LocalNameDeps = HERE): Promise<string | null> {
  const fallback = () => localNameOf(deps.hostname())
  if (deps.platform !== 'darwin') return fallback()
  const said = await deps.run('scutil', ['--get', 'LocalHostName'], { timeoutMs: LOCAL_NAME_MS })
  if (said.code !== 0 || said.timedOut || said.missing) return fallback()
  return localNameOf(said.stdout.trim()) ?? fallback()
}
