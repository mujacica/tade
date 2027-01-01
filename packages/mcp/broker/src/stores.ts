import { rmSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { findSecret, loadConfig, writeSetting } from '@tade/core'
import { narrow } from '@tade/core/private'
import { rename } from '@tade/core/rename'
import type {
  OAuthClient,
  OAuthGrant,
  OAuthServerMetadata,
  OAuthStore,
  OAuthTokens,
  ServerDeclaration,
} from '@tade/mcp-core'

// Where a person's sign-in with one server is kept: the two `OAuthStore`
// implementations, registered by name in `registry.ts` beside the transports.
//
//   **config** — one person's Tade. The access token goes into `config.yaml`
//   as the server's own key (`extensions.mcp-<name>.key`), read through
//   `findSecret` so the environment still wins, and written through
//   `writeSetting`, which keeps the file `0600` and keeps whoever's comments
//   in it. The rest of the grant — the refresh token, when the access token
//   expires, the client registration, what the authorization server
//   published — goes beside it as JSON under `extensions.mcp-<name>.oauth`, a
//   secret setting like the key is. Nothing is written twice.
//
//   **file** — a team server, where a person's token is theirs alone:
//   `users/<id>/mcp/<server>.json`, `0600`. On one person's machine the same
//   store, with no user, keeps it at `mcp/<server>.oauth.json`.
//
// Both read defensively: a file or a key that will not parse is no grant,
// never a throw, because a broken grant is a server that needs signing in
// again rather than a window that will not open.

/** What a store is made with. */
export interface OAuthStoreOptions {
  /** Tade's home — or a server's, which is where `users/<id>/` lives. */
  home: string
  /**
   * The extension settings as loaded, by extension name, for the config
   * store's reads. Left out, the config file is read again on every read, so
   * a sign-in that finished while the window was up is seen at once.
   */
  settings?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
  /** The environment the config store looks in first. */
  env?: Readonly<Record<string, string | undefined>> | undefined
  /** Where `config.yaml` is, for the config store. Default `<home>/config.yaml`. */
  configPath?: string | undefined
  /**
   * The one door a key is written by, for the config store. The default is
   * `writeSetting` on the config file; a window that also records
   * `config_changed` hands in its own door, because every change of a setting
   * is written down.
   */
  write?: ((path: string, key: string, value: string | undefined) => void) | undefined
}

/** How a store is made, by name, in the one registry every call site goes through. */
export type MakeOAuthStore = (options: OAuthStoreOptions) => OAuthStore

/** The key of a brokered server's grant beside its own key, under `extensions.mcp-<name>`. */
export const GRANT_KEY = 'oauth'

/** A user's id, as far as a path is concerned: no separators, no dots. */
const USER = /^[A-Za-z0-9_-]{1,64}$/

function grantPath(home: string, server: ServerDeclaration, user?: string): string {
  if (user !== undefined) {
    if (!USER.test(user)) throw new Error(`${JSON.stringify(user)} is not a user's id`)
    return join(home, 'users', user, 'mcp', `${server.name}.json`)
  }
  return join(home, 'mcp', `${server.name}.oauth.json`)
}

function objectOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function stringAt(read: Record<string, unknown>, key: string): string | undefined {
  const value = read[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function stringsAt(read: Record<string, unknown>, key: string): readonly string[] | undefined {
  const value = read[key]
  return Array.isArray(value) && value.every((one) => typeof one === 'string')
    ? (value as string[])
    : undefined
}

function clientOf(read: Record<string, unknown>): OAuthClient | undefined {
  const client = objectOf(read.client)
  const id = client ? stringAt(client, 'client_id') : undefined
  if (!client || !id) return undefined
  const secret = stringAt(client, 'client_secret')
  const redirects = stringsAt(client, 'redirect_uris')
  return {
    client_id: id,
    ...(secret ? { client_secret: secret } : {}),
    ...(redirects ? { redirect_uris: redirects } : {}),
  }
}

function metadataOf(read: Record<string, unknown>): OAuthServerMetadata | undefined {
  const issuer = stringAt(read, 'issuer')
  const authorization = stringAt(read, 'authorization_endpoint')
  const token = stringAt(read, 'token_endpoint')
  if (!issuer || !authorization || !token) return undefined
  const registration = stringAt(read, 'registration_endpoint')
  const scopes = stringsAt(read, 'scopes_supported')
  const challenges = stringsAt(read, 'code_challenge_methods_supported')
  const grants = stringsAt(read, 'grant_types_supported')
  return {
    issuer,
    authorization_endpoint: authorization,
    token_endpoint: token,
    ...(registration ? { registration_endpoint: registration } : {}),
    ...(scopes ? { scopes_supported: scopes } : {}),
    ...(challenges ? { code_challenge_methods_supported: challenges } : {}),
    ...(grants ? { grant_types_supported: grants } : {}),
  }
}

function pendingOf(read: Record<string, unknown>): OAuthGrant['pending'] {
  const pending = objectOf(read.pending)
  if (!pending) return undefined
  const state = stringAt(pending, 'state')
  const verifier = stringAt(pending, 'verifier')
  const redirect = stringAt(pending, 'redirect_uri')
  const at = pending.at
  return state && verifier && redirect && typeof at === 'number'
    ? { state, verifier, redirect_uri: redirect, at }
    : undefined
}

/**
 * A JSON document out of a file, or null. A file that will not parse is no
 * grant — a parser of what is on disk returns null on a shape it does not
 * know, never a throw, which is the rule `parseCache` and `eventOf` keep —
 * because a broken grant is a server that needs signing in again, not a
 * window that will not open. This is the one place the rule is kept, so the
 * ratchet (`test/swallowed.test.ts`) has one line to argue about rather than
 * one per reader.
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

/** A whole grant, as the file store keeps it, read defensively. */
function parseGrant(text: string): OAuthGrant | null {
  const one = objectOf(parseJson(text))
  if (!one) return null
  const client = clientOf(one)
  const metadata = objectOf(one.metadata)
  const found = metadata ? metadataOf(metadata) : undefined
  const pending = pendingOf(one)
  const tokens = objectOf(one.tokens)
  const access = tokens ? stringAt(tokens, 'access_token') : undefined
  const refresh = tokens ? stringAt(tokens, 'refresh_token') : undefined
  const expires = tokens?.expires_at
  const type = tokens ? stringAt(tokens, 'token_type') : undefined
  const scope = tokens ? stringAt(tokens, 'scope') : undefined
  const grant: OAuthGrant = {
    ...(client ? { client } : {}),
    ...(found ? { metadata: found } : {}),
    ...(access
      ? {
          tokens: {
            access_token: access,
            ...(refresh ? { refresh_token: refresh } : {}),
            ...(type ? { token_type: type } : {}),
            ...(scope ? { scope } : {}),
            ...(typeof expires === 'number' && Number.isFinite(expires)
              ? { expires_at: expires }
              : {}),
          },
        }
      : {}),
    ...(pending ? { pending } : {}),
  }
  return Object.keys(grant).length > 0 ? grant : null
}

/** Written whole beside the file and renamed over, `0600`, so a crash leaves the old grant. */
async function kept(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${process.pid}.tmp`
  // Removed synchronously, so a cleanup that failed could never replace the
  // error that mattered — the same shape `ownerOnly` keeps for the config.
  rmSync(temp, { force: true })
  try {
    await writeFile(temp, text, { mode: 0o600, flag: 'wx' })
    await narrow(temp)
    await rename(temp, path)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

/**
 * The file store: a grant per server, per user where there is one.
 *
 * Re-written for Tade from Junior's `auth-store.ts`
 * (getsentry/junior@f6836eb:packages/junior/src/chat/mcp/auth-store.ts), which
 * keeps the same shapes in Redis with TTLs. Here the file is the store and
 * there is no expiry to enforce — an expired token is refreshed, or signed in
 * again — and nothing is encrypted: the file is `0600`, kept from other people
 * rather than from the agents that run as you (`KEYS_AND_AGENTS`).
 */
export function makeFileOAuthStore(options: OAuthStoreOptions): OAuthStore {
  return {
    async read(server, user) {
      let text: string
      try {
        text = await readFile(grantPath(options.home, server, user), 'utf8')
      } catch (err) {
        // A file that is not there is no grant; one that could not be read is
        // not the same thing, and is said rather than read as an absent one.
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
      return parseGrant(text)
    },
    async write(server, grant, user) {
      await kept(grantPath(options.home, server, user), JSON.stringify(grant, null, 2))
    },
    async remove(server, user) {
      rmSync(grantPath(options.home, server, user), { force: true })
    },
  }
}

/**
 * What the config store keeps beside the key: everything about the sign-in
 * except the access token, which is the key itself.
 */
interface BesideGrant {
  client?: OAuthClient
  metadata?: OAuthServerMetadata
  refresh_token?: string
  expires_at?: number
  pending?: OAuthGrant['pending']
}

function parseBeside(text: string): BesideGrant | null {
  const one = objectOf(parseJson(text))
  if (!one) return null
  const client = clientOf(one)
  const metadata = objectOf(one.metadata)
  const found = metadata ? metadataOf(metadata) : undefined
  const pending = pendingOf(one)
  const refresh = stringAt(one, 'refresh_token')
  const expires = one.expires_at
  const beside: BesideGrant = {
    ...(client ? { client } : {}),
    ...(found ? { metadata: found } : {}),
    ...(refresh ? { refresh_token: refresh } : {}),
    ...(typeof expires === 'number' && Number.isFinite(expires) ? { expires_at: expires } : {}),
    ...(pending ? { pending } : {}),
  }
  return Object.keys(beside).length > 0 ? beside : null
}

/**
 * The config store: the grant in `config.yaml`, like every key.
 *
 * The access token is the server's ordinary key, so it is read through
 * `findSecret` — the environment wins, exactly as it does for a pasted token —
 * and a person who pastes an access token by hand gets a working server
 * without ever signing in. Everything else about the sign-in goes under
 * `oauth` beside it as JSON, because a refresh token is a key too and is kept
 * the way keys are kept.
 *
 * A user is refused rather than silently shared: on a team server a person's
 * token is theirs alone, under `users/<id>/`, which is the file store's job.
 */
export function makeConfigOAuthStore(options: OAuthStoreOptions): OAuthStore {
  const path = options.configPath ?? join(options.home, 'config.yaml')
  const write = options.write ?? writeSetting

  /** The server's settings block as it is now. */
  const block = async (
    server: ServerDeclaration,
  ): Promise<Readonly<Record<string, unknown>> | undefined> => {
    if (options.settings) return options.settings[`mcp-${server.name}`]
    const loaded = await loadConfig(path)
    return loaded.ok ? loaded.config.extensions[`mcp-${server.name}`] : undefined
  }

  const noUser = (user: string | undefined): void => {
    if (user !== undefined) {
      throw new Error(`a team server keeps a person's sign-in per user, not in config.yaml`)
    }
  }

  return {
    async read(server, user) {
      noUser(user)
      const settings = await block(server)
      const found = findSecret({
        settings,
        key: 'key',
        env: options.env ?? process.env,
        variables: server.variables,
      })
      const written = settings?.[GRANT_KEY]
      const beside = typeof written === 'string' ? parseBeside(written) : null
      if (!found && !beside) return null
      const tokens: OAuthTokens = {
        ...(found ? { access_token: found.value } : { access_token: '' }),
        ...(beside?.refresh_token ? { refresh_token: beside.refresh_token } : {}),
        ...(beside?.expires_at !== undefined ? { expires_at: beside.expires_at } : {}),
      }
      return {
        ...(beside?.client ? { client: beside.client } : {}),
        ...(beside?.metadata ? { metadata: beside.metadata } : {}),
        ...(beside?.pending ? { pending: beside.pending } : {}),
        tokens,
      }
    },
    async write(server, grant, user) {
      noUser(user)
      const at = `extensions.mcp-${server.name}`
      const { tokens, ...rest } = grant
      // The access token is written as the key itself; everything else about
      // the sign-in goes beside it as JSON, the refresh token among it.
      write(path, `${at}.key`, tokens?.access_token)
      const beside: BesideGrant = {
        ...(rest.client ? { client: rest.client } : {}),
        ...(rest.metadata ? { metadata: rest.metadata } : {}),
        ...(tokens?.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
        ...(tokens?.expires_at !== undefined ? { expires_at: tokens.expires_at } : {}),
        ...(rest.pending ? { pending: rest.pending } : {}),
      }
      write(
        path,
        `${at}.${GRANT_KEY}`,
        Object.keys(beside).length > 0 ? JSON.stringify(beside) : undefined,
      )
    },
    async remove(server, user) {
      noUser(user)
      const at = `extensions.mcp-${server.name}`
      write(path, `${at}.key`, undefined)
      write(path, `${at}.${GRANT_KEY}`, undefined)
    },
  }
}
