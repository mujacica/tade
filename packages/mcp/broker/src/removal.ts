import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type Config, credentialAt, heldSays, loadConfig, writeSetting } from '@tade/core'
import {
  type DeclaredServer,
  type DeclareOptions,
  declared,
  type OAuthGrant,
  type OAuthStore,
  type ServerDeclaration,
} from '@tade/mcp-core'

/** Where a per-user sign-in is kept, when the server is not one person's config. */
export interface RemovalFile {
  store: OAuthStore
  user?: string
}

export interface ServerRemovalOptions {
  configPath: string
  catalogue?: DeclareOptions['catalogue']
  file?: RemovalFile
}

export interface ServerRemovalWrite {
  key: string
  value: string | undefined
  secret?: boolean
}

/** What removing or resetting one server would delete, before anything is written. */
export interface ServerRemovalPlan {
  name: string
  title: string
  from: DeclaredServer['from']
  on: boolean
  custom: boolean
  rev: string
  /** The exact deletion, for the confirmation that precedes the act. */
  what: string
  said: string
  writes: readonly ServerRemovalWrite[]
}

/** A screen moved on, a server is not removable, or the act may not delete it. */
export class ServerRemovalRefused extends Error {
  readonly rev: string
  readonly kind: 'moved' | 'gone' | 'not-offered'

  constructor(kind: 'moved' | 'gone' | 'not-offered', said: string, rev = '') {
    super(said)
    this.name = 'ServerRemovalRefused'
    this.kind = kind
    this.rev = rev
  }
}

interface RemovalRead {
  plan: ServerRemovalPlan
  declaration: ServerDeclaration
  config: Config
  file?: RemovalFile
  grant?: OAuthGrant | null
}

function configOf(result: Awaited<ReturnType<typeof loadConfig>>): Config {
  if (!result.ok) {
    throw new ServerRemovalRefused(
      'not-offered',
      `the config could not be read: ${result.issues.map((one) => one.message).join('; ')}`,
    )
  }
  return result.config
}

function objectAt(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function kept(block: Record<string, unknown> | null, key: string): boolean {
  return heldSays(block?.[key]) === 'set'
}

/**
 * What a revision may hash: the shape and ordinary settings, never a
 * credential's value. A key changed for another key leaves the confirmation
 * unchanged—one is still kept—so its presence, not its material, is the mark.
 */
function revisionValue(path: string, value: unknown): unknown {
  if (credentialAt(path) || /(?:^|\.)oauth$/.test(path)) return heldSays(value)
  if (Array.isArray(value)) {
    return value.map((one, at) => revisionValue(`${path}.${at}`, one))
  }
  const object = objectAt(value)
  if (object) {
    return Object.fromEntries(
      Object.entries(object).map(([key, one]) => [key, revisionValue(`${path}.${key}`, one)]),
    )
  }
  return value
}

async function readRemoval(
  options: ServerRemovalOptions,
  name: string,
): Promise<RemovalRead | null> {
  const config = configOf(await loadConfig(options.configPath))
  const one = declared({ servers: config.mcp.servers, catalogue: options.catalogue }).find(
    (each) => each.declaration.name === name,
  )
  if (!one) return null
  const at = `mcp.servers.${name}`
  const block = objectAt(config.extensions[`mcp-${name}`])
  const pasted = kept(block, 'key')
  const oauth = kept(block, 'oauth')
  const custom = one.from !== 'catalogue'
  // Kept inside this read, never in the plan a page or an act could serialize.
  const grant =
    custom && options.file
      ? await options.file.store.read(one.declaration, options.file.user)
      : null
  const writes: ServerRemovalWrite[] = [{ key: at, value: undefined }]
  let what: string
  let said: string
  if (one.from === 'catalogue') {
    what = [
      `the ${at} decision in ${options.configPath}, returning ${one.title} to undecided`,
      'its catalogue entry and any kept sign-in or pasted key, which stay',
      'no environment variable, which is never deleted',
    ].join('; ')
    said = `${one.title} returned to undecided; its catalogue entry and kept credentials remain.`
  } else {
    const deleted = [
      `the whole ${at} entry in ${options.configPath}`,
      ...(pasted ? [`the pasted key at extensions.mcp-${name}.key`] : []),
      ...(oauth ? [`the kept OAuth grant at extensions.mcp-${name}.oauth`] : []),
      ...(options.file
        ? [
            grant
              ? `the kept OAuth sign-in for ${options.file.user ? `user ${options.file.user}` : 'this user'}`
              : 'no per-user OAuth sign-in, because none is kept',
          ]
        : []),
      ...(one.from === 'both' ? ['its catalogue entry, which stays'] : []),
      'no environment variable, which is never deleted',
    ]
    what = deleted.join('; ')
    said =
      one.from === 'both'
        ? `${one.title} custom settings and any kept credentials were removed; its catalogue entry remains.`
        : `${one.title} and any kept credentials were removed.`
  }
  if (custom) {
    writes.push(
      ...(pasted ? [{ key: `extensions.mcp-${name}.key`, value: undefined, secret: true }] : []),
      ...(oauth ? [{ key: `extensions.mcp-${name}.oauth`, value: undefined, secret: true }] : []),
    )
  }
  const marked = JSON.stringify({
    servers: config.mcp.servers,
    extensions: revisionValue('extensions', config.extensions),
    grant: grant !== null && grant !== undefined,
    user: options.file?.user ?? '',
  })
  const rev = createHash('sha256').update(marked).digest('hex').slice(0, 16)
  return {
    plan: {
      name,
      title: one.title,
      from: one.from,
      on: one.declaration.enabled,
      custom,
      rev,
      what: `${what}.`,
      said,
      writes,
    },
    declaration: one.declaration,
    config,
    ...(options.file ? { file: options.file, grant } : {}),
  }
}

/**
 * Read one server and say exactly what its removal would delete. A custom
 * entry is deleted whole, with the credentials kept for it; where the
 * catalogue declares the same server too, that declaration stays. A
 * catalogue-only server loses only its decision, and its kept credentials
 * stay. No environment variable is ever a write or a deletion here.
 */
export async function planServerRemoval(
  options: ServerRemovalOptions,
  name: string,
): Promise<ServerRemovalPlan | null> {
  return (await readRemoval(options, name))?.plan ?? null
}

/** Where one removal is: sessions still closing, or the final config being taken. */
export type ServerRemovalPhase = 'sessions' | 'written'

/**
 * Remove or reset one server through the one config write path. The entry goes
 * first and `sessions` applies it while every kept credential is still there,
 * so the caller can finish closing sessions before any is deleted. Config
 * credentials and a per-user grant go only after that; `written` then takes
 * the final config without ending sessions a second time. The expected `was`
 * and current kind are checked again at the act. Any failure puts back the
 * config bytes, in-memory config and grant.
 */
export async function removeServer(
  options: ServerRemovalOptions,
  name: string,
  apply: (config: Config, phase: ServerRemovalPhase) => Promise<void>,
  asked: { was?: string; customOnly?: boolean } = {},
): Promise<ServerRemovalPlan> {
  const read = await readRemoval(options, name)
  if (!read) throw new ServerRemovalRefused('gone', `there is no tool server called ${name}`)
  const { plan } = read
  if (asked.was !== undefined && asked.was !== plan.rev) {
    throw new ServerRemovalRefused('moved', `${name} changed since your screen showed it`, plan.rev)
  }
  if (plan.on) {
    throw new ServerRemovalRefused(
      'not-offered',
      `${plan.title} is on; turn it off before removing it`,
      plan.rev,
    )
  }
  if (asked.customOnly === true && !plan.custom) {
    throw new ServerRemovalRefused(
      'not-offered',
      `${plan.title} has no custom entry or credentials to remove`,
      plan.rev,
    )
  }

  let before: string | null = null
  try {
    before = readFileSync(options.configPath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let applying = false
  let sessionsApplied = false
  let fileRemoved = false
  try {
    const [entry, ...credentials] = plan.writes
    if (entry) writeSetting(options.configPath, entry.key, entry.value)
    let config = configOf(await loadConfig(options.configPath))
    applying = true
    await apply(config, 'sessions')
    sessionsApplied = true
    for (const one of credentials) writeSetting(options.configPath, one.key, one.value)
    if (credentials.length > 0) {
      config = configOf(await loadConfig(options.configPath))
      await apply(config, 'written')
    }
    if (read.file && plan.custom) {
      // Restore the grant even when the store deletes and then reports a failure.
      fileRemoved = true
      await read.file.store.remove(read.declaration, read.file.user)
    }
    return plan
  } catch (error) {
    if (before === null) rmSync(options.configPath, { force: true })
    else writeFileSync(options.configPath, before, { mode: 0o600 })
    const puttingBack: Promise<void>[] = []
    if (applying) {
      puttingBack.push(apply(read.config, sessionsApplied ? 'written' : 'sessions'))
    }
    if (fileRemoved && read.file && read.grant) {
      puttingBack.push(read.file.store.write(read.declaration, read.grant, read.file.user))
    }
    const restored = await Promise.allSettled(puttingBack)
    const failures = restored.flatMap((one) => (one.status === 'rejected' ? [one.reason] : []))
    // The first failure stays the cause; a failed rollback is never hidden behind it.
    if (failures.length > 0) {
      throw new AggregateError(
        [error, ...failures],
        `removing ${name} failed, and putting back its config or grant failed too`,
      )
    }
    throw error
  }
}
