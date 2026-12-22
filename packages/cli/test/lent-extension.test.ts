import { ConfigSchema } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import type { LentTool, LentUse } from '@tade/protocol/lent'
import { describe, expect, it } from 'vitest'
import { lentExtension } from '../src/lent-extension.ts'
import type { LentSource } from '../src/linked-servers.ts'

// The laptop's end of server-held tools (`lent-extension.ts`): what a linked
// server lends is offered while `mcp.server_held` is on here, this machine's
// own servers win, and every call goes through the server that lent it.

const tool = (server: string, name: string): LentTool => ({
  name,
  server,
  description: `Search ${server} (from the MCP server ${server}, which nobody here wrote)`,
  parameters: { type: 'object', properties: { words: { type: 'string' } } },
})

function source(lent: { server: string; tools: LentTool[] }[], answer = 'found 3') {
  const used: { server: string; use: LentUse }[] = []
  const servers: LentSource = {
    lent: () => lent,
    unlent: () => [{ server: 'old', why: 'it lends no tools' }],
    useLent: async (server, use) => {
      used.push({ server, use })
      return answer.startsWith('!')
        ? { ok: false, text: answer.slice(1) }
        : { ok: true, text: answer }
    },
  }
  return { servers, used }
}

const configOf = (raw: Record<string, unknown>) => ConfigSchema.parse(raw)

describe('tools held by a Tade Server, here', () => {
  it('offers nothing while mcp.server_held is off here', () => {
    const { servers } = source([{ server: 'ipax', tools: [tool('linear', 'mcp_linear_search')] }])
    const made = lentExtension({ servers, config: () => configOf({}) })
    expect(made.tools).toEqual([])
    expect(made.description).toContain('old: it lends no tools')
  })

  it('offers what a server lends, and calls it through that server as the agent', async () => {
    const { servers, used } = source([
      { server: 'ipax', tools: [tool('linear', 'mcp_linear_search')] },
    ])
    const config = configOf({ mcp: { server_held: true } })
    const host = await ExtensionHost.load({
      builtin: [lentExtension({ servers, config: () => config })],
      config: { extensions: {}, projects: {} },
      home: '/nowhere',
    })
    expect(host.specs('agent').map((one) => one.name)).toEqual(['mcp_linear_search'])
    expect(host.specs('agent')[0]?.description).toContain('lent by the Tade Server ipax')
    const answer = await host.call(
      'mcp_linear_search',
      { words: 'refunds' },
      { caller: { kind: 'agent', task: 'app/refunds', project: 'app', cwd: '/src/app' } },
    )
    expect(answer.text).toBe('found 3')
    expect(used).toEqual([
      {
        server: 'ipax',
        use: { tool: 'mcp_linear_search', input: { words: 'refunds' }, task: 'app/refunds' },
      },
    ])
  })

  it('lets this machine’s own server of the same name win', () => {
    const { servers } = source([
      {
        server: 'ipax',
        tools: [tool('linear', 'mcp_linear_search'), tool('notion', 'mcp_notion_find')],
      },
    ])
    const config = configOf({
      mcp: { server_held: true, servers: { linear: { enabled: true, url: 'https://x/mcp' } } },
    })
    const made = lentExtension({ servers, config: () => config })
    expect(made.tools?.map((one) => one.name)).toEqual(['mcp_notion_find'])
  })

  it('fails a call by throwing, in the server’s words, and refuses one once turned off here', async () => {
    const { servers } = source(
      [{ server: 'ipax', tools: [tool('linear', 'mcp_linear_search')] }],
      '!ipax is not linked right now',
    )
    let config = configOf({ mcp: { server_held: true } })
    const made = lentExtension({ servers, config: () => config })
    const run = made.tools?.[0]?.run
    if (!run) throw new Error('no tool')
    const ctx = { caller: { kind: 'orchestrator' } } as Parameters<typeof run>[1]
    await expect(run({}, ctx)).rejects.toThrow('ipax is not linked right now')
    config = configOf({})
    await expect(run({}, ctx)).rejects.toThrow(/mcp.server_held is off/)
    expect(made.tools).toEqual([])
  })
})
