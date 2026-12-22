import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const server = fileURLToPath(new URL('../../mcp/stdio/test/fixtures/server.ts', import.meta.url))
const run = promisify(execFile)

// The MCP servers from a terminal, through the real binary: listed and off,
// turned on by a person and nobody else, and one probe that actually starts a
// program and asks it what it offers.

async function tade(args: string[], env: Record<string, string> = {}) {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], {
      // An offer lookup must never read the developer's real Claude or Codex config.
      env: { ...process.env, HOME: env.TADE_HOME ?? process.env.HOME, ...env },
    })
    return { code: 0, stdout, stderr }
  } catch (err) {
    const said = err as { code?: number; stdout?: string; stderr?: string }
    return { code: said.code ?? 1, stdout: said.stdout ?? '', stderr: said.stderr ?? '' }
  }
}

async function home(): Promise<{ home: string; config: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'tade-mcp-cli-'))
  return { home: dir, config: join(dir, 'config.yaml') }
}

describe('tade mcp', () => {
  it('lists what Tade knows about, with every one of them off', async () => {
    const { home: dir, config } = await home()
    const listed = await tade(['mcp', 'list', '--json', '-c', config], { TADE_HOME: dir })
    expect(listed.code).toBe(0)
    const servers = JSON.parse(listed.stdout) as { name: string; on: boolean }[]
    expect(servers.length).toBeGreaterThan(5)
    // The popular ones included: a server is somebody else's code with tools
    // your agents will call.
    expect(servers.every((one) => one.on === false)).toBe(true)
    expect(servers.map((one) => one.name)).toContain('github')
  })

  it('writes one of your own down, off, and says how to turn it on', async () => {
    const { home: dir, config } = await home()
    const added = await tade(
      ['mcp', 'add', 'mine', '--transport', 'stdio', '--command', 'echo', '-c', config],
      { TADE_HOME: dir },
    )
    expect(added.code).toBe(0)
    expect(added.stdout).toContain('off')
    expect(await readFile(config, 'utf8')).toContain('command: echo')
    const listed = await tade(['mcp', 'list', '--json', '-c', config], { TADE_HOME: dir })
    const mine = (JSON.parse(listed.stdout) as { name: string; on: boolean }[]).find(
      (one) => one.name === 'mine',
    )
    expect(mine?.on).toBe(false)
  })

  it('refuses a declaration that cannot work, rather than writing it down', async () => {
    const { home: dir, config } = await home()
    const added = await tade(['mcp', 'add', 'mine', '--transport', 'stdio', '-c', config], {
      TADE_HOME: dir,
    })
    expect(added.code).toBe(2)
    expect(added.stderr).toContain('nothing says which')
    await expect(readFile(config, 'utf8')).rejects.toThrow()
  })

  it('turns one on as a setting, and says when it takes effect', async () => {
    const { home: dir, config } = await home()
    await writeFile(
      config,
      'mcp:\n  servers:\n    mine:\n      transport: stdio\n      command: echo\n',
    )
    const on = await tade(['mcp', 'enable', 'mine', '-c', config], { TADE_HOME: dir })
    expect(on.code).toBe(0)
    expect(on.stdout).toContain('next time Tade starts')
    // Nothing in Tade holds somebody else's program to anything, and this is
    // the moment the decision is made, so this is where that is said.
    expect(on.stdout).toContain('runs as you')
    expect(on.stdout).toContain('nothing here holds it')
    expect(await readFile(config, 'utf8')).toContain('enabled: true')
    const off = await tade(['mcp', 'disable', 'mine', '-c', config], { TADE_HOME: dir })
    expect(off.code).toBe(0)
    // Said where somebody is turning one on, and nowhere else.
    expect(off.stdout).not.toContain('runs as you')
    expect(await readFile(config, 'utf8')).toContain('enabled: false')
  })

  it('says there is no such server rather than writing a setting for a typo', async () => {
    const { home: dir, config } = await home()
    const said = await tade(['mcp', 'enable', 'githbu', '-c', config], { TADE_HOME: dir })
    expect(said.code).toBe(2)
    expect(said.stderr).toContain('there is no server called githbu')
  })

  it('offers what three other clients have, with commands and hosts but no key values', async () => {
    const { home: dir, config } = await home()
    await mkdir(join(dir, '.codex'))
    await writeFile(
      join(dir, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          claude: { command: 'claude-command', args: ['--flag'], env: { API_KEY: 'claude-key' } },
        },
      }),
    )
    await writeFile(
      join(dir, '.codex', 'config.toml'),
      '[mcp_servers.codex]\ncommand = "codex-command"\n',
    )
    await writeFile(
      join(dir, '.mcp.json'),
      JSON.stringify({
        mcpServers: { project: { url: 'https://project.example.com/mcp' } },
      }),
    )
    const listed = await tade(
      ['mcp', 'offers', '--json', '--user-home', dir, '--cwd', dir, '-c', config],
      { TADE_HOME: dir },
    )
    expect(listed.code).toBe(0)
    expect(listed.stderr).toBe('')
    const offers = JSON.parse(listed.stdout) as {
      name: string
      how: string
      written: boolean
      settings: { enabled?: boolean }
    }[]
    expect(offers.map((one) => one.name)).toEqual(['claude', 'codex', 'project'])
    expect(offers.map((one) => one.how)).toEqual([
      'claude-command --flag',
      'codex-command',
      'https://project.example.com/mcp',
    ])
    expect(offers.every((one) => !one.written && one.settings.enabled === undefined)).toBe(true)
    expect(listed.stdout).not.toContain('claude-key')
  })

  it('draws another client’s words as text, never as terminal instructions', async () => {
    const { home: dir, config } = await home()
    await writeFile(
      join(dir, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          'bad\u001b[31m': {
            command: 'node',
            args: ['\u001b]0;title\u0007'],
            env: { API_KEY: 'terminal-secret-value' },
          },
        },
      }),
    )
    const listed = await tade(['mcp', 'offers', '--user-home', dir, '--cwd', dir, '-c', config], {
      TADE_HOME: dir,
    })
    expect(listed.code).toBe(0)
    expect(listed.stdout).not.toContain('\u001b')
    expect(listed.stdout).not.toContain('\u0007')
    expect(listed.stdout).toContain('␛')
    expect(listed.stdout).not.toContain('terminal-secret-value')
  })

  it('imports an offer off, through the config writer, without copying its key', async () => {
    const { home: dir, config } = await home()
    await writeFile(
      join(dir, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          local: { command: 'echo', args: ['hello'], env: { API_KEY: 'never-copy-this' } },
        },
      }),
    )
    const args = ['--user-home', dir, '--cwd', dir, '-c', config]
    const imported = await tade(['mcp', 'import', 'local', ...args], { TADE_HOME: dir })
    expect(imported.code).toBe(0)
    expect(imported.stdout).toContain('and off')
    expect(imported.stdout).toContain('.claude.json#mcpServers.local.env.API_KEY')
    expect(imported.stdout).not.toContain('never-copy-this')
    const text = await readFile(config, 'utf8')
    expect(text).not.toContain('never-copy-this')
    const written = parse(text) as {
      mcp: { servers: { local: { enabled: boolean; command: string; auth_name: string } } }
    }
    expect(written.mcp.servers.local).toMatchObject({
      enabled: false,
      command: 'echo',
      auth_name: 'API_KEY',
    })
    const again = await tade(['mcp', 'import', 'local', ...args], { TADE_HOME: dir })
    expect(again.code).toBe(2)
    expect(again.stderr).toContain('already written')
    expect(await readFile(config, 'utf8')).toBe(text)
  })

  it('does not adopt an offer until it is imported off and a person enables it', async () => {
    const { home: dir, config } = await home()
    await writeFile(
      join(dir, '.mcp.json'),
      JSON.stringify({ mcpServers: { project: { command: 'node', args: ['server.js'] } } }),
    )
    const before = await tade(['mcp', 'enable', 'project', '-c', config], { TADE_HOME: dir })
    expect(before.code).toBe(2)
    await expect(readFile(config, 'utf8')).rejects.toThrow()

    const imported = await tade(
      ['mcp', 'import', 'project', '--user-home', dir, '--cwd', dir, '-c', config],
      { TADE_HOME: dir },
    )
    expect(imported.code).toBe(0)
    const on = await tade(['mcp', 'enable', 'project', '-c', config], { TADE_HOME: dir })
    expect(on.code).toBe(0)
    expect(on.stdout).toContain('runs as you')
    const written = parse(await readFile(config, 'utf8')) as {
      mcp: { servers: { project: { enabled: boolean; command: string; args: string[] } } }
    }
    expect(written.mcp.servers.project).toMatchObject({
      enabled: true,
      command: 'node',
      args: ['server.js'],
    })
  })

  it('probes one, which is the only thing here that dials', async () => {
    const { home: dir, config } = await home()
    await writeFile(
      config,
      `mcp:\n  servers:\n    fixture:\n      transport: stdio\n      command: ${process.execPath}\n      args:\n        - ${server}\n        - works\n`,
    )
    const probed = await tade(['mcp', 'probe', 'fixture', '-c', config], { TADE_HOME: dir })
    expect(probed.code).toBe(0)
    expect(probed.stdout).toContain('a works server')
    expect(probed.stdout).toContain('echo')
    // What it offered is written down, which is what the first agent after a
    // restart is given.
    const cache = JSON.parse(await readFile(join(dir, 'mcp', 'fixture.json'), 'utf8')) as {
      tools: { name: string }[]
    }
    expect(cache.tools.map((one) => one.name)).toContain('told')
  })

  it('sends somebody who tried to turn a server on the extensions way to the right command', async () => {
    const { home: dir, config } = await home()
    const said = await tade(['extensions', 'enable', 'mcp-github', '-c', config], {
      TADE_HOME: dir,
    })
    expect(said.code).toBe(2)
    expect(said.stderr).toContain('tade mcp enable github')
    // A name nothing answers to takes the same redirect: the server is what
    // somebody reaching for `github` meant, and there is no extension of it.
    const bare = await tade(['extensions', 'enable', 'github', '-c', config], { TADE_HOME: dir })
    expect(bare.code).toBe(2)
    expect(bare.stderr).toContain('tade mcp enable github')
  })

  it('turns the extension on when a name is an extension and a server alike', async () => {
    const { home: dir, config } = await home()
    // `sentry` is Tade's own extension and the catalogue's server both, and
    // answering with the server left the extension with no way to be turned
    // on at all — the name somebody said is the extension's when there is one.
    const said = await tade(['extensions', 'enable', 'sentry', '-c', config], { TADE_HOME: dir })
    expect(said.code).toBe(0)
    expect(said.stdout).toContain('sentry is on')
    const written = parse(await readFile(config, 'utf8')) as {
      extensions?: Record<string, { enabled?: boolean }>
      mcp?: unknown
    }
    expect(written.extensions?.sentry?.enabled).toBe(true)
    expect(written.mcp).toBeUndefined()
  })
})
