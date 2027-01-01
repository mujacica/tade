import { ExtensionHost } from '@tade/extensions-core'
import type {
  McpTransport,
  ServerDeclaration,
  ServerSession,
  TransportContext,
} from '@tade/mcp-core'
import { McpError } from '@tade/mcp-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { brokered } from '../src/index.ts'

// The broker's half of a sign-in: an `oauth` server is handed the reach it was
// given — the store, who it is kept for, and the address the sign-in comes
// back to — and its credential is never the pasted key, because the store is
// the only holder of the token. The transport here is a written-down one that
// says what it was handed; no server is dialled.

const _SERVER: ServerDeclaration = {
  name: 'hosted',
  transport: 'http',
  enabled: true,
  about: 'A hosted server.',
  command: null,
  args: [],
  url: 'https://mcp.invalid/mcp',
  env: {},
  header: {},
  auth: 'oauth',
  authName: null,
  variables: [],
  tools: [],
  scope: 'window',
  install: null,
}

/** A transport that says what it was handed, and opens a session that offers one tool. */
function saying(held: { ctx?: TransportContext; server?: ServerDeclaration }): McpTransport {
  const session: ServerSession = {
    about: { title: 'hosted', version: '1' },
    async listTools() {
      return [{ name: 'search', description: 'Find.', input: { type: 'object' } }]
    },
    async callTool() {
      return { text: 'ran', failed: false }
    },
    onToolsChanged() {
      return () => {}
    },
    onGone() {
      return () => {}
    },
    async close() {},
  }
  return {
    id: 'http',
    capabilities: { spawns: false, network: true, announces: false, cancel: true },
    async ready(server, ctx) {
      held.server = server
      held.ctx = ctx
      return ctx.oauth ? null : 'no reach'
    },
    async open(server, ctx) {
      held.server = server
      held.ctx = ctx
      if (!ctx.oauth) throw new McpError('unavailable', 'no reach')
      return session
    },
  }
}

const catalogue = [
  {
    name: 'hosted',
    title: 'Hosted',
    description: 'A hosted server.',
    workflow: [],
    transport: 'http',
    url: 'https://mcp.invalid/mcp',
    auth: 'oauth' as const,
  },
]

function made(
  over: Partial<Parameters<typeof brokered>[0]> = {},
  held: { ctx?: TransportContext } = {},
) {
  return brokered({
    servers: { hosted: { enabled: true } },
    home: '/nonexistent',
    catalogue,
    transports: { http: () => saying(held) },
    cache: () => ({
      about: { title: 'hosted', version: '1' },
      tools: [{ name: 'search', description: 'Find.', input: { type: 'object' } }],
      asked: '2026-12-20T08:00:00.000Z',
    }),
    ...over,
  })
}

describe('a server that signs in through a browser', () => {
  it('is handed the reach: the store, the user and the callback address', async () => {
    const held: { ctx?: TransportContext } = {}
    const store = {
      async read() {
        return null
      },
      async write() {},
      async remove() {},
    }
    const brokered_ = made(
      {
        oauth: {
          store: 'file',
          user: 'u_1',
          callbackUrl: 'https://server.invalid/oauth/callback/mcp/hosted',
          stores: { file: () => store },
        },
      },
      held,
    )
    const extension = brokered_.extensions.find((one) => one.name === 'mcp-hosted')
    expect(extension).toBeTruthy()
    // The reach arrives with the context the transport is opened with.
    await extension?.ready?.({
      env: {},
      secret: () => null,
    } as never)
    expect(held.ctx?.oauth?.callbackUrl).toBe('https://server.invalid/oauth/callback/mcp/hosted')
    expect(held.ctx?.oauth?.user).toBe('u_1')
    expect(held.ctx?.oauth?.store).toBe(store)
    // And the pasted key is not the credential: the store holds the token.
    expect(held.ctx?.credential).toBeNull()
  })

  it('declares the key and the rest of the sign-in as the secrets they are', () => {
    const brokered_ = made()
    const extension = brokered_.extensions.find((one) => one.name === 'mcp-hosted')
    expect(extension?.settings?.map((one) => one.key)).toEqual(['key', 'oauth'])
    for (const setting of extension?.settings ?? []) {
      expect(setting.kind).toBe('secret')
    }
  })

  it('says it has no sign-in door where nobody wired one', async () => {
    const held: { ctx?: TransportContext } = {}
    const brokered_ = made({}, held)
    const extension = brokered_.extensions.find((one) => one.name === 'mcp-hosted')
    const said = await extension?.ready?.({ env: {}, secret: () => null } as never)
    expect(said).toBe('no reach')
    expect(held.ctx?.oauth).toBeUndefined()
  })

  // Just in time (account-linking design §4.7): the call still throws, so the turn hears why,
  // and whoever wired the door is told where the person signs in — a Tade Server's Connect button.
  it('tells whoever wired the door where to sign in, when a call finds the sign-in missing', async () => {
    const told: { server: string; signin: string }[] = []
    const needing: McpTransport = {
      ...saying({}),
      async open() {
        throw new McpError(
          'unavailable',
          'hosted needs you to sign in first',
          undefined,
          'https://auth.invalid/authorize?state=s',
        )
      },
    }
    const brokered_ = made({
      transports: { http: () => needing },
      oauth: {
        store: 'file',
        user: 'u_2',
        callbackUrl: 'https://server.invalid/mcp/oauth/callback/hosted',
        stores: {
          file: () => ({
            async read() {
              return null
            },
            async write() {},
            async remove() {},
          }),
        },
        onSignIn: (server, signin) => told.push({ server, signin }),
      },
    })
    const host = await ExtensionHost.load({
      brokered: brokered_.extensions,
      config: { extensions: {}, projects: {} },
      home: tmp('mcp-broker-signin-'),
      env: {},
    })
    await expect(
      host.call('mcp_hosted_search', {}, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow('needs you to sign in first')
    expect(told).toEqual([{ server: 'hosted', signin: 'https://auth.invalid/authorize?state=s' }])
  })
})
