import {
  type MakeTransport,
  McpError,
  type McpTransport,
  type OAuthStore,
  type TransportOptions,
} from '@tade/mcp-core'
import { makeHttpTransport } from '@tade/mcp-http'
import { makeScriptedTransport } from '@tade/mcp-scripted'
import { makeStdioTransport } from '@tade/mcp-stdio'
import {
  type MakeOAuthStore,
  makeConfigOAuthStore,
  makeFileOAuthStore,
  type OAuthStoreOptions,
} from './stores.ts'

// The transports there are, by name: the one registry every call site goes
// through, so adding a way of reaching a server is an implementation and a
// line here — never a `new` somewhere that assumed a server was always a
// program on this machine.
//
// It lives here rather than beside the port because a port must not import
// its own implementations, and the broker is the lowest thing that needs
// one: it is the only place that knows both vocabularies, and everything
// above it — the window, the CLI — reaches a server through it. That is
// where `status/src/forges.ts` puts the forges, for the same reason.
//
// `scripted` is registered and chosen for nobody: a server that answers
// whatever you wrote down is what the conformance suite, the broker's own
// tests and every harness test run on, so whoever wants it names it.

export const MCP_TRANSPORTS: Readonly<Record<string, MakeTransport>> = {
  stdio: makeStdioTransport,
  http: makeHttpTransport,
  // The older shape of the same conversation, under its own name rather than
  // worked out from an address: a server says which it speaks, and a guess
  // that is wrong is a server that does not answer.
  sse: (options) => makeHttpTransport({ ...options, legacy: true }),
  scripted: makeScriptedTransport,
}

/**
 * Where a person's sign-in with a server is kept, by name: the one registry
 * for the `OAuthStore` port, which is why no call site ever `new`s a store.
 *
 * `config` is one person's Tade — the grant in `config.yaml`, like every key.
 * `file` is a team server's — a person's grant under `users/<id>/`, theirs
 * alone — and on one person's machine, with no user, a file of its own.
 */
export const OAUTH_STORES: Readonly<Record<string, MakeOAuthStore>> = {
  config: makeConfigOAuthStore,
  file: makeFileOAuthStore,
}

/**
 * A store by name, or the reason there is none called that. The one lookup,
 * exactly as `makeTransport` is for transports.
 */
export function makeOAuthStore(
  name: string,
  options: OAuthStoreOptions,
  stores: Readonly<Record<string, MakeOAuthStore>> = OAUTH_STORES,
): OAuthStore {
  const make = stores[name]
  if (!make) {
    throw new McpError(
      'unsupported',
      `there is no sign-in store called ${name} (there is ${Object.keys(stores).join(', ')})`,
    )
  }
  return make(options)
}

/**
 * A transport by name, or the reason there is none called that. The one
 * lookup: nothing anywhere else turns a configured name into an
 * implementation, and nothing anywhere `new`s a concrete one.
 */
export function makeTransport(
  name: string,
  options: TransportOptions = {},
  transports: Readonly<Record<string, MakeTransport>> = MCP_TRANSPORTS,
): McpTransport {
  const make = transports[name]
  if (!make) {
    throw new McpError(
      'unsupported',
      `there is no transport called ${name} (there is ${Object.keys(transports).join(', ')})`,
    )
  }
  return make(options)
}
