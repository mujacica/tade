import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  findMcpOffers,
  importedSettings,
  parseClaudeOffers,
  parseCodexOffers,
  parseProjectOffers,
} from '../src/offers.ts'

// Another client's MCP config is read as an offer, never adopted. The exact
// command or address is shown, but environment and header values stay in the
// file they came from — including when a test puts a deliberate key in one.

describe('MCP import offers', () => {
  it('reads Claude Code globally and per project, with commands and addresses shown', () => {
    const looked = parseClaudeOffers(
      JSON.stringify({
        mcpServers: {
          local: {
            type: 'stdio',
            command: 'docker',
            args: ['run', '-i', '--rm', 'my server'],
            env: { API_KEY: 'claude-secret', REGION: 'us-east-1' },
            enabled: true,
          },
          hosted: {
            type: 'http',
            url: 'https://mcp.example.com/v1',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: the other client's reference syntax is the fixture
            headers: { Authorization: 'bearer ${HOSTED_TOKEN}' },
          },
        },
        projects: {
          '/work/project': {
            mcpServers: { project: { command: 'node', args: ['server.js'] } },
          },
        },
      }),
      '/home/me/.claude.json',
    )

    expect(looked.problems).toEqual([])
    expect(looked.offers.map((one) => one.name)).toEqual(['hosted', 'local', 'project'])
    const local = looked.offers.find((one) => one.name === 'local')
    expect(local?.how).toBe('docker run -i --rm "my server"')
    expect(local?.settings).toMatchObject({
      transport: 'stdio',
      command: 'docker',
      args: ['run', '-i', '--rm', 'my server'],
      auth: 'env',
      auth_name: 'API_KEY',
    })
    expect(local?.settings.enabled).toBeUndefined()
    expect(local?.settings.env).toBeUndefined()
    expect(local?.settings.key_env).toBeUndefined()
    expect(local?.credentials).toEqual([
      {
        name: 'API_KEY',
        kind: 'env',
        at: '/home/me/.claude.json#mcpServers.local.env.API_KEY',
        reference: null,
        sensitive: true,
      },
      {
        name: 'REGION',
        kind: 'env',
        at: '/home/me/.claude.json#mcpServers.local.env.REGION',
        reference: null,
        sensitive: false,
      },
    ])
    const hosted = looked.offers.find((one) => one.name === 'hosted')
    expect(hosted?.how).toBe('https://mcp.example.com/v1')
    expect(hosted?.settings).toMatchObject({
      transport: 'http',
      url: 'https://mcp.example.com/v1',
      auth: 'bearer',
      auth_scheme: 'Bearer',
      key_env: 'HOSTED_TOKEN',
    })
    expect(hosted?.settings.header).toBeUndefined()
    expect(looked.offers.find((one) => one.name === 'project')?.at).toBe(
      '/home/me/.claude.json#projects./work/project.mcpServers.project',
    )
    expect(JSON.stringify(looked)).not.toContain('claude-secret')
    expect(JSON.stringify(looked)).not.toContain('us-east-1')
  })

  it('imports off, whatever the other client had enabled', () => {
    const [offer] = parseProjectOffers(
      JSON.stringify({ mcpServers: { mine: { command: 'echo', enabled: true } } }),
      '/work/.mcp.json',
    ).offers
    if (!offer) throw new Error('expected an offer')
    expect(importedSettings(offer).enabled).toBe(false)
    expect(offer.settings.enabled).toBeUndefined()
  })

  it('leaves an inline header key behind and asks Tade for a credential instead', () => {
    const [offer] = parseProjectOffers(
      JSON.stringify({
        mcpServers: {
          hosted: {
            type: 'http',
            url: 'https://mcp.example.com',
            headers: { Authorization: 'Bearer header-secret' },
          },
        },
      }),
      '/work/.mcp.json',
    ).offers
    expect(offer?.settings).toMatchObject({ auth: 'bearer', auth_scheme: 'Bearer' })
    expect(offer?.settings.key_env).toBeUndefined()
    expect(offer?.credentials[0]).toMatchObject({ reference: null, sensitive: true })
    expect(JSON.stringify(offer)).not.toContain('header-secret')
  })

  it('does not copy userinfo, a query, a fragment or an inline command key', () => {
    const addressed = parseProjectOffers(
      JSON.stringify({
        mcpServers: {
          hosted: {
            url: 'https://user:url-secret@mcp.example.com/v1?token=query-secret#fragment-secret',
          },
        },
      }),
      '/work/.mcp.json',
    ).offers[0]
    expect(addressed?.how).toBe('https://mcp.example.com/v1')
    expect(addressed?.settings.url).toBeUndefined()
    expect(addressed?.problem).toContain('not copied')
    expect(JSON.stringify(addressed)).not.toMatch(/url-secret|query-secret|fragment-secret/)

    const commanded = parseProjectOffers(
      JSON.stringify({
        mcpServers: {
          local: {
            command: '/path with space/npx',
            args: ['-y', 'server', '--api-key', 'argument-secret'],
          },
        },
      }),
      '/work/.mcp.json',
    ).offers[0]
    expect(commanded?.how).toBe('"/path with space/npx" -y server --api-key "<not copied>"')
    expect(commanded?.settings.args).toEqual(['-y', 'server'])
    expect(commanded?.problem).toContain('inline credential')
    expect(JSON.stringify(commanded)).not.toContain('argument-secret')
  })

  it('returns problems for unknown JSON shapes rather than throwing', () => {
    expect(parseProjectOffers('{no', '/work/.mcp.json').problems[0]).toContain(
      'could not be parsed',
    )
    expect(parseProjectOffers('[]', '/work/.mcp.json').problems[0]).toContain(
      'top level is not an object',
    )
    const looked = parseProjectOffers(
      JSON.stringify({ mcpServers: { bad: null, also: { args: 'no' } } }),
      '/work/.mcp.json',
    )
    expect(looked.problems[0]).toContain('the server is not an object')
    expect(looked.offers[0]?.problem).toContain('args are not a list of strings')
  })

  it('reads Codex tables, quoted names, multiline args and credential references', () => {
    const looked = parseCodexOffers(
      `
[mcp_servers."My Server"]
command = "npx"
args = [
  "-y", # fetched by the other client
  "@example/server",
]
env = { API_KEY = "codex-secret", REGION = "eu" }
enabled = true
startup_timeout_sec = 20

[mcp_servers.hosted]
url = "https://codex.example.com/mcp"
env = { API_KEY = "not-the-bearer" }
bearer_token_env_var = "HOSTED_TOKEN"

[mcp_servers.headers]
url = "https://headers.example.com/mcp"
env_http_headers = { X_API_KEY = "HEADER_TOKEN" }
`,
      '/home/me/.codex/config.toml',
    )

    expect(looked.problems).toEqual([])
    expect(looked.offers.map((one) => one.name)).toEqual(['headers', 'hosted', 'my-server'])
    const local = looked.offers.find((one) => one.name === 'my-server')
    expect(local?.foundName).toBe('My Server')
    expect(local?.how).toBe('npx -y @example/server')
    expect(local?.settings).toMatchObject({
      command: 'npx',
      args: ['-y', '@example/server'],
      auth: 'env',
      auth_name: 'API_KEY',
    })
    expect(local?.settings.enabled).toBeUndefined()
    const hosted = looked.offers.find((one) => one.name === 'hosted')
    expect(hosted?.settings).toMatchObject({ auth: 'bearer', key_env: 'HOSTED_TOKEN' })
    const headers = looked.offers.find((one) => one.name === 'headers')
    expect(headers?.settings).toMatchObject({
      auth: 'header',
      auth_name: 'X_API_KEY',
      key_env: 'HEADER_TOKEN',
    })
    expect(JSON.stringify(looked)).not.toContain('codex-secret')
    expect(JSON.stringify(looked)).not.toContain('not-the-bearer')
    expect(JSON.stringify(looked)).not.toContain('"eu"')
  })

  it('reads Codex environment and header subtables', () => {
    const looked = parseCodexOffers(
      `
[mcp_servers.local]
command = 'node'
args = ['server.js']

[mcp_servers.local.env]
API_KEY = 'subtable-secret'

[mcp_servers.remote]
url = 'https://remote.example.com/mcp'

[mcp_servers.remote.http_headers]
Authorization = 'Bearer subtable-header-secret'
`,
      '/home/me/.codex/config.toml',
    )
    expect(looked.problems).toEqual([])
    expect(looked.offers).toHaveLength(2)
    expect(looked.offers.find((one) => one.name === 'local')?.settings.auth_name).toBe('API_KEY')
    expect(looked.offers.find((one) => one.name === 'remote')?.settings.auth).toBe('bearer')
    expect(JSON.stringify(looked)).not.toMatch(/subtable-secret|subtable-header-secret/)
  })

  it('says when Codex cannot be parsed instead of throwing', () => {
    const looked = parseCodexOffers('[mcp_servers.bad\ncommand = "echo"', '/codex/config.toml')
    expect(looked.offers).toEqual([])
    expect(looked.problems[0]).toContain('could not be parsed')
  })

  it('finds all three sources, names collisions deterministically and reports unread files', () => {
    const files: Record<string, string> = {
      '/home/.claude.json': JSON.stringify({
        mcpServers: { Same_Name: { command: 'claude' } },
      }),
      '/home/.codex/config.toml': '[mcp_servers."Same_Name"]\ncommand = "codex"\n',
      '/work/.mcp.json': JSON.stringify({
        mcpServers: {
          Same_Name: { command: 'project' },
          'a-very-long-server-name': { command: 'long' },
        },
      }),
      '/broken/.mcp.json': '{no',
    }
    const options = {
      userHome: '/home',
      cwd: '/work',
      projects: ['/work', '/broken', '/missing'],
      read: (path: string) => files[path] ?? null,
    }
    const first = findMcpOffers(options)
    const second = findMcpOffers(options)
    expect(first.problems).toHaveLength(1)
    expect(first.problems[0]).toContain('/broken/.mcp.json: the JSON could not be parsed')
    expect(first.offers).toHaveLength(4)
    expect(first.offers.map((one) => one.name)).toEqual(second.offers.map((one) => one.name))
    expect(new Set(first.offers.map((one) => one.name)).size).toBe(4)
    expect(first.offers.every((one) => one.name.length <= 16)).toBe(true)
    expect(first.offers.find((one) => one.source === 'claude')?.name).toBe('same-name')
    expect(first.offers.filter((one) => one.foundName === 'Same_Name')).toHaveLength(3)
    expect(JSON.stringify(first)).not.toContain('undefined')
  })

  it('reads real files, treats missing ones as absent and names a read failure', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-mcp-offers-'))
    await writeFile(
      join(dir, '.claude.json'),
      JSON.stringify({ mcpServers: { real: { command: 'echo' } } }),
    )
    await writeFile(
      join(dir, '.mcp.json'),
      JSON.stringify({ mcpServers: { project: { command: 'node' } } }),
    )
    const found = findMcpOffers({ userHome: dir, cwd: dir })
    expect(found.problems).toEqual([])
    expect(found.offers.map((one) => one.name)).toEqual(['project', 'real'])

    const denied = findMcpOffers({
      userHome: dir,
      cwd: dir,
      read: () => {
        throw new Error('permission denied')
      },
    })
    expect(denied.offers).toEqual([])
    expect(denied.problems).toHaveLength(3)
    expect(denied.problems.every((one) => one.includes('permission denied'))).toBe(true)
    const unknown = findMcpOffers({
      userHome: dir,
      cwd: dir,
      read: () => {
        throw 'not an Error'
      },
    })
    expect(unknown.problems.every((one) => one.endsWith('the file could not be read'))).toBe(true)
  })

  it('names malformed containers and addresses instead of guessing', () => {
    const containers = parseClaudeOffers(
      JSON.stringify({ mcpServers: [], projects: { '/work': null } }),
      '/home/.claude.json',
    )
    expect(containers.problems[0]).toContain('mcpServers is not an object')

    const looked = parseProjectOffers(
      JSON.stringify({
        mcpServers: {
          missing: { type: 'http' },
          protocol: { url: 'ftp://mcp.example.com/server' },
          invalid: { url: 'not a URL' },
          args: { command: 'node', args: ['server.js', 4] },
        },
      }),
      '/work/.mcp.json',
    )
    expect(looked.offers.find((one) => one.name === 'missing')?.problem).toContain(
      'nothing says its address',
    )
    expect(looked.offers.find((one) => one.name === 'protocol')?.problem).toContain(
      'not http or https',
    )
    expect(looked.offers.find((one) => one.name === 'invalid')?.how).toBe('address not readable')
    const args = looked.offers.find((one) => one.name === 'args')
    expect(args?.settings.args).toEqual(['server.js'])
    expect(args?.problem).toContain('args are not a list of strings')
  })

  it('accepts valid TOML values it does not carry and skips a non-table server', () => {
    const looked = parseCodexOffers(
      `
title = "Codex"
mcp_servers.bad = 1
[mcp_servers.good]
command = "echo"
enabled = true
startup_timeout_sec = 20
`,
      '/codex/config.toml',
    )
    expect(looked.problems).toEqual([])
    expect(looked.offers.map((one) => one.name)).toEqual(['good'])
    const empty = parseCodexOffers('title = "no servers"', '/codex/config.toml')
    expect(empty).toEqual({ offers: [], problems: [] })
  })
})
