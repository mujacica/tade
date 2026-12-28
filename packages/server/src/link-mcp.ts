import type { Begin, Finished, LinkProvider } from './link-providers.ts'
import { connectMcpSignIn, mcpSignIns } from './mcp-oauth.ts'

// A tool server that signs in through a browser (`auth: 'oauth'`) as a provider of the one
// Connect mechanism (account-linking design §4.7): a credential, not an identity. Pressing its
// button begins the server's own per-user sign-in (`mcp-oauth.ts`, PKCE, the grant kept under
// `users/<id>/mcp/<server>.json`), so its address is the authorization server's and its return
// is that door's callback, which says when it is done (`McpOAuthOptions.finished`): `finish`
// is never reached here. An MCP server the owner turns on is a provider with no new code: one
// is made per server, by its name, where the providers are read.

/** The provider's name for a tool server: `mcp:<server>`. */
export function mcpProviderName(server: string): string {
  return `mcp:${server}`
}

export interface McpProviderOptions {
  home: string
  origin(): string | null
  fetch?: typeof fetch
}

/** One tool server's sign-in, as a provider. */
export function mcpProvider(server: string, title: string, opts: McpProviderOptions): LinkProvider {
  return {
    name: mcpProviderName(server),
    kind: 'credential',
    label: `Connect ${title}`,
    async ready() {
      return opts.origin() === null
        ? 'the server has no public address for a tool server to send a browser back to'
        : null
    },
    async begin(ask: Begin) {
      const origin = opts.origin()
      if (origin === null || ask.user === null)
        throw new Error('only somebody signed in to this server can connect a tool server')
      return connectMcpSignIn({
        home: opts.home,
        origin,
        user: ask.user,
        server,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      })
    },
    async finish(): Promise<Finished> {
      // Its return is the tool server door's own callback, never `/link/<provider>/back`.
      throw new Error(`${title}'s sign-in finishes at its own door`)
    },
  }
}

/** Every tool server on that signs in through a browser, as providers, for one user's view of them. */
export async function mcpProviders(
  opts: McpProviderOptions & { user: string },
): Promise<LinkProvider[]> {
  const rows = await mcpSignIns({ home: opts.home, user: opts.user })
  return rows.map((one) => mcpProvider(one.name, one.title, opts))
}
