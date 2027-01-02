import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { parseConfig } from './config-file.ts'
import { endpointAt } from './endpoint.ts'

// A custom endpoint as what runs on it needs it: its address, its headers and
// its key, read out of the config at the moment something is sent, by the
// account's name. So none of them is ever in a launch file, a lane's spec or an
// environment, and one that is changed or taken away is at the next request.
//
// Everything thrown here is words a person can act on, and never a value.

/** Where a request goes and what goes with it. */
export interface EndpointAccess {
  endpoint: string
  headers: Readonly<Record<string, string>>
  key: string | null
  /** What it runs where nothing names a model. */
  model: string | null
  /** What the person says it has, for one that does not list its own. */
  models: readonly string[]
}

/** An endpoint account as the config has it, or null where the name is none. */
export function endpointIn(config: Pick<Config, 'accounts'>, name: string): EndpointAccess | null {
  const account = config.accounts[name]
  if (account?.kind !== 'endpoint' || account.endpoint === undefined) return null
  return {
    endpoint: endpointAt(account.endpoint),
    headers: account.headers ?? {},
    key: account.key?.trim() || null,
    model: account.model ?? null,
    models: account.models ?? [],
  }
}

/** The same out of a home's config as it is on the disk now. Throws where it is not there. */
export function endpointAccount(home: string, name: string): EndpointAccess {
  const path = join(home, 'config.yaml')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    throw new Error(`${name}'s endpoint could not be read out of ${path}: ${code ?? 'it failed'}`)
  }
  const parsed = parseConfig(text, path)
  if (!parsed.ok)
    throw new Error(
      `${name}'s endpoint could not be read: ${path} does not load. \`tade config --check\` says why`,
    )
  const found = endpointIn(parsed.config, name)
  if (!found) throw new Error(`${name} is no custom endpoint here any more`)
  return found
}
