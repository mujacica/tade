import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// Tade's own tools, run.
//
// `tools.test.ts` proves the surface works against a real pi and a real
// workbench, which is the question a fake cannot answer — and it reaches four
// of the sixty tools. The rest of the file is the *bodies*: what each tool asks
// Tade for, what it refuses before asking, and the JSON-RPC client every one of
// them goes through, which was written here rather than imported because pi
// loads this file inside the orchestrator's own process.
//
// So both ends are real and only Tade is scripted: a unix socket speaking the
// framing the `ToolHost` speaks, and a `tade` on disk that prints what a real
// one would. Nothing here mocks a module.

const servers: Server[] = []
const open: Socket[] = []

afterEach(async () => {
  for (const socket of open.splice(0)) socket.destroy()
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done))
  for (const key of [
    'TADE_SOCKET',
    'TADE_CLI',
    'TADE_CLI_ARGS',
    'TADE_EXTENSIONS',
    'TADE_EXTENSION_TOOLS',
    'TADE_HOME',
    'TADE_SCOPED',
  ])
    delete process.env[key]
  vi.resetModules()
})

/** One call that reached Tade. */
interface Call {
  method: string
  params: Record<string, unknown>
}

interface Host {
  path: string
  calls: Call[]
}

/**
 * The window's end: `Content-Length` framed JSON-RPC over a unix socket, which
 * is what `ToolHost` speaks and what this file implements its own client for.
 */
async function hostListening(
  answer: (call: Call) => unknown | { error: string } = () => ({ ok: true }),
): Promise<Host> {
  const host: Host = { path: join(tmp('tade-tools-'), 's'), calls: [] }
  const server = createServer((socket) => {
    open.push(socket)
    let buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      const split = buffer.indexOf('\r\n\r\n')
      if (split < 0) return
      const length = Number(
        /content-length:\s*(\d+)/i.exec(buffer.subarray(0, split).toString('utf8'))?.[1] ?? 0,
      )
      const start = split + 4
      if (buffer.byteLength < start + length) return
      const request = JSON.parse(buffer.subarray(start, start + length).toString('utf8')) as {
        id: number
        method: string
        params: Record<string, unknown>
      }
      buffer = buffer.subarray(start + length)
      const call = { method: request.method, params: request.params }
      host.calls.push(call)
      const said = answer(call)
      const body = Buffer.from(
        JSON.stringify(
          said && typeof said === 'object' && 'error' in said
            ? {
                jsonrpc: '2.0',
                id: request.id,
                error: { message: (said as { error: string }).error },
              }
            : { jsonrpc: '2.0', id: request.id, result: said },
        ),
        'utf8',
      )
      socket.write(`Content-Length: ${body.byteLength}\r\n\r\n`)
      socket.write(body)
    })
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(host.path, done))
  return host
}

/** A `tade` on the PATH that prints this and exits with that. */
function fakeCli(prints: string, code = 0): { path: string; argv: string } {
  const dir = tmp('tade-cli-')
  const argv = join(dir, 'argv')
  const path = join(dir, 'tade')
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> ${argv}\n${code === 0 ? `cat <<'JSON'\n${prints}\nJSON` : `echo '${prints}' >&2`}\nexit ${code}\n`,
  )
  chmodSync(path, 0o755)
  return { path, argv }
}

const ranWith = (argv: string): string[] =>
  readFileSync(argv, 'utf8')
    .split('\n')
    .filter((line) => line !== '')

interface Tool {
  name: string
  label: string
  description: string
  parameters: Record<string, unknown>
  run(params: Record<string, unknown>, callId: string, ctx: unknown): Promise<unknown>
}

/** The tool list, with the world the orchestrator's process was launched into. */
async function tools(env: Record<string, string> = {}, opts: Record<string, unknown> = {}) {
  vi.resetModules()
  for (const [key, value] of Object.entries(env)) process.env[key] = value
  const loaded = (await import('../src/tools-extension.ts')) as {
    orchestratorTools(o?: unknown): Tool[]
    default(pi: unknown): void
  }
  return {
    list: loaded.orchestratorTools(opts),
    register: loaded.default,
    by: (name: string): Tool => {
      const found = loaded.orchestratorTools(opts).find((tool) => tool.name === name)
      if (!found) throw new Error(`no tool called ${name}`)
      return found
    },
  }
}

describe('the way back to Tade', () => {
  it('asks over the socket and gives back what the window answered', async () => {
    const host = await hostListening(() => ({ opened: 'shop/refunds' }))
    const { by } = await tools({ TADE_SOCKET: host.path })

    expect(await by('tade_terminal_list').run({ project: 'shop' }, 'c1', {})).toEqual({
      opened: 'shop/refunds',
    })
    expect(host.calls).toEqual([{ method: 'terminal/list', params: { project: 'shop' } }])
  })

  it('fails with what Tade said, not with a number', async () => {
    const host = await hostListening(() => ({ error: 'there is no project called shop' }))
    const { by } = await tools({ TADE_SOCKET: host.path })
    // A tool fails by throwing, and the model picks its next move from the
    // words: "rejected" tells it nothing it can act on.
    await expect(by('tade_terminal_list').run({}, 'c1', {})).rejects.toThrow(
      'there is no project called shop',
    )
  })

  it('says there is no way back rather than hanging, with no socket at all', async () => {
    const { by } = await tools({})
    await expect(by('tade_terminal_list').run({}, 'c1', {})).rejects.toThrow(
      'TADE_SOCKET is not set',
    )
  })

  it('takes an answer that reads as nothing as having worked', async () => {
    const host = await hostListening(() => undefined)
    const { by } = await tools({ TADE_SOCKET: host.path })
    expect(await by('tade_terminal_list').run({}, 'c1', {})).toEqual({ ok: true })
  })
})

describe('where everything stands', () => {
  it('asks the window first, because only it knows who is between turns', async () => {
    const host = await hostListening(() => ({ projects: [] }))
    const cli = fakeCli('{"projects":[]}')
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path })

    await by('tade_status').run({}, 'c1', {})
    expect(host.calls.map((call) => call.method)).toEqual(['status/read'])
    // The CLI would call every agent between turns "working", because it has
    // no way to know otherwise.
    expect(() => ranWith(cli.argv)).toThrow()
  })

  it('carries why the window would not say to one with something kept from it', async () => {
    const host = await hostListening(() => ({ error: 'it was held back' }))
    const cli = fakeCli('{"projects":[]}')
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path, TADE_SCOPED: '1' })
    await expect(by('tade_status').run({}, 'c1', {})).rejects.toThrow('it was held back')
    expect(() => ranWith(cli.argv)).toThrow()
  })

  it('falls back to the CLI when there is no window to ask', async () => {
    const cli = fakeCli('{"projects":[{"name":"shop","tasks":[]}]}')
    const { by } = await tools({ TADE_CLI: cli.path })
    const said = await by('tade_status').run({}, 'c1', {})
    expect(String(said)).toContain('shop')
    expect(ranWith(cli.argv)).toEqual(['status --json --no-pr'])
  })

  it('runs the CLI the way a source checkout needs it run', async () => {
    const cli = fakeCli('{}')
    // `node path/to/bin.ts status` — the arguments in front of the command.
    const { by } = await tools({ TADE_CLI: cli.path, TADE_CLI_ARGS: '--safe -x' })
    await by('tade_status').run({}, 'c1', {})
    expect(ranWith(cli.argv)).toEqual(['--safe -x status --json --no-pr'])
  })

  it('carries what the CLI complained about, rather than its exit code', async () => {
    const cli = fakeCli('config.yaml: invalid config', 2)
    const { by } = await tools({ TADE_CLI: cli.path })
    await expect(by('tade_status').run({}, 'c1', {})).rejects.toThrow('invalid config')
  })
})

describe('a tool that needs to know where a task works', () => {
  const status = JSON.stringify({
    projects: [{ tasks: [{ id: 'shop/refunds', worktree: '/tmp/wt/refunds' }] }],
  })
  /** A window that knows where shop/refunds works, and nothing else. */
  const knowing = (call: Call) =>
    call.method === 'task/worktree'
      ? call.params.task === 'shop/refunds'
        ? '/tmp/wt/refunds'
        : null
      : { ok: true }
  const started = (host: Host) => host.calls.filter((call) => call.method !== 'task/worktree')

  it('asks the window where the task works, and runs no `tade status` to find out', async () => {
    const host = await hostListening(knowing)
    const cli = fakeCli(status)
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path })

    await by('tade_run_start').run(
      { task: 'shop/refunds', prompt: 'cover the wire', model: 'opus' },
      'c1',
      {},
    )
    expect(host.calls).toEqual([
      { method: 'task/worktree', params: { task: 'shop/refunds' } },
      {
        method: 'worker/start',
        params: {
          task: 'shop/refunds',
          cwd: '/tmp/wt/refunds',
          prompt: 'cover the wire',
          model: 'opus',
        },
      },
    ])
    // Seconds of every project's git, for one folder the window already knew.
    expect(() => ranWith(cli.argv)).toThrow()
  })

  it('asks `tade status` where the window cannot say, or will not answer that one question', async () => {
    for (const said of [
      null,
      // A window older than this file.
      { error: 'no such method: task/worktree' },
      // A paired device's turn, which is never handed a path.
      { error: '`task/worktree`: what it answers carries more than this device may read' },
    ]) {
      const host = await hostListening((call) =>
        call.method === 'task/worktree' ? said : { ok: true },
      )
      const cli = fakeCli(status)
      const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path })

      await by('tade_run_start').run({ task: 'shop/refunds', prompt: 'go' }, 'c1', {})
      expect(ranWith(cli.argv)).toEqual(['status --json --no-pr'])
      expect(started(host)[0]).toMatchObject({
        method: 'worker/start',
        params: { cwd: '/tmp/wt/refunds' },
      })
    }
  })

  it('carries any other failure of the window, rather than starting from a guess', async () => {
    const host = await hostListening((call) =>
      call.method === 'task/worktree' ? { error: 'the journal would not read' } : { ok: true },
    )
    const cli = fakeCli(status)
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path })
    await expect(by('tade_run_start').run({ task: 'shop/refunds' }, 'c1', {})).rejects.toThrow(
      'the journal would not read',
    )
    expect(started(host)).toEqual([])
  })

  it('says what is wrong to one with something kept from it, and never to ask again in a moment', async () => {
    for (const [said, why] of [
      [null, 'found no folder for shop/refunds'],
      [{ error: 'task/worktree: there is no such thing here' }, 'there is no such thing here'],
    ] as const) {
      const host = await hostListening((call) =>
        call.method === 'task/worktree' ? said : { ok: true },
      )
      const cli = fakeCli(status)
      const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path, TADE_SCOPED: '1' })
      await expect(by('tade_run_start').run({ task: 'shop/refunds' }, 'c1', {})).rejects.toThrow(
        why,
      )
      expect(started(host)).toEqual([])
      // The command line reads every project there is.
      expect(() => ranWith(cli.argv)).toThrow()
    }
  })

  it('leaves the model out where nobody named one', async () => {
    const host = await hostListening(knowing)
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: fakeCli(status).path })
    await by('tade_run_start').run({ task: 'shop/refunds' }, 'c1', {})
    // Not `model: ''`, which is a model nobody can find.
    expect(started(host)[0]?.params).not.toHaveProperty('model')
    expect(started(host)[0]?.params).toMatchObject({ prompt: '' })
  })

  it('refuses a task nothing knows about, naming it', async () => {
    const host = await hostListening(knowing)
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: fakeCli(status).path })
    await expect(by('tade_run_start').run({ task: 'shop/vat' }, 'c1', {})).rejects.toThrow(
      'no such task: shop/vat',
    )
    // Refused before anything started, rather than started somewhere wrong.
    expect(started(host)).toEqual([])
  })
})

describe('cleaning up the agents that are done', () => {
  const status = JSON.stringify({
    projects: [
      {
        tasks: [
          // Stopped before it finished: its turn is over, which is `review`.
          { id: 'shop/stopped', state: 'review' },
          { id: 'shop/said-so', state: 'blocked', finished: { by: 'agent', summary: 'x' } },
          { id: 'shop/landed', state: 'review', finished: { by: 'rule', summary: '' } },
          // Finished, then put back to work: working, so not done.
          { id: 'shop/again', state: 'working', finished: { by: 'agent', summary: '' } },
          { id: 'shop/broke', state: 'failed' },
        ],
      },
    ],
  })

  async function cleaning(answers: readonly (string | null)[], looked = status) {
    const host = await hostListening((call) =>
      call.method === 'worker/remove' ? answers : { ok: true },
    )
    const cli = fakeCli(looked)
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: cli.path })
    return { host, run: () => by('tade_run_cleanup').run({ filter: 'done' }, 'c1', {}) }
  }

  it('removes only the ones the journal says are finished, in one batch', async () => {
    const { host, run } = await cleaning([null, null])
    const said = await run()
    expect(host.calls).toEqual([
      { method: 'worker/remove', params: { tasks: ['shop/said-so', 'shop/landed'] } },
    ])
    expect(String(said)).toBe('Removed 2 agents: shop/said-so, shop/landed')
  })

  it('says which one could not be removed beside the ones that went', async () => {
    const { run } = await cleaning([null, 'git said no'])
    expect(String(await run())).toBe(
      'Removed 1 agent: shop/said-so\nCould not remove 1: shop/landed: git said no',
    )
  })

  it('fails when none of them could be removed', async () => {
    const { run } = await cleaning(['busy', 'git said no'])
    await expect(run()).rejects.toThrow(
      'Could not remove any agents: shop/said-so: busy; shop/landed: git said no',
    )
  })

  it('asks the window for nothing when no agent matches', async () => {
    const { host, run } = await cleaning(
      [],
      JSON.stringify({
        projects: [
          {
            tasks: [
              { id: 'shop/working', state: 'working', finished: { by: 'agent', summary: '' } },
            ],
          },
        ],
      }),
    )
    expect(await run()).toBe('No agents matched filter "done"')
    expect(host.calls).toEqual([])
  })
})

describe('steering an agent', () => {
  it('sends `now` on worker/steer only when it was asked to be read now', async () => {
    const host = await hostListening()
    const { by } = await tools({ TADE_SOCKET: host.path })
    await by('tade_steer').run({ task: 'shop/refunds', message: 'stop', now: true }, 'c1', {})
    await by('tade_steer').run({ task: 'shop/refunds', message: 'then this' }, 'c2', {})
    await by('tade_steer').run({ task: 'shop/refunds', message: 'and', now: false }, 'c3', {})
    expect(host.calls).toEqual([
      { method: 'worker/steer', params: { task: 'shop/refunds', message: 'stop', now: true } },
      { method: 'worker/steer', params: { task: 'shop/refunds', message: 'then this' } },
      { method: 'worker/steer', params: { task: 'shop/refunds', message: 'and' } },
    ])
  })
})

describe('moving an agent to another model or thinking level', () => {
  it('moves that agent alone, and says new agents keep the default, which is a setting', async () => {
    const host = await hostListening((call) =>
      call.method === 'worker/model' ? { provider: 'openai', id: 'gpt-5' } : { level: 'high' },
    )
    const { by } = await tools({ TADE_SOCKET: host.path })
    expect(
      await by('tade_agent_model').run({ task: 'shop/refunds', model: 'gpt 5' }, 'c1', {}),
    ).toBe(
      "shop/refunds is switching to openai/gpt-5. Only it: new agents keep the project's default model, which is a setting — tade_settings says what it is.",
    )
    expect(
      await by('tade_agent_thinking').run({ task: 'shop/refunds', level: 'high' }, 'c2', {}),
    ).toBe(
      "shop/refunds thinks at high from its next turn. Only it: new agents keep the project's default thinking, which is a setting — tade_settings says what it is.",
    )
    // Nothing but the switch is asked of the window: no default is written on the side.
    expect(host.calls.map((one) => one.method)).toEqual(['worker/model', 'worker/thinking'])
  })

  it('says the own sign-in by the name it was given, and as its own sign-in only where it has none', async () => {
    const status = JSON.stringify({
      projects: [{ tasks: [{ id: 'shop/refunds', worktree: '/tmp/wt/refunds' }] }],
    })
    let ownName: string | null = 'sentry'
    const host = await hostListening(() => ({
      account: null,
      restarted: false,
      carried: true,
      ownName,
    }))
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_CLI: fakeCli(status).path })
    const move = () =>
      by('tade_agent_account').run({ task: 'shop/refunds', account: 'default' }, 'c1', {})
    expect(await move()).toMatch(/^shop\/refunds runs as sentry, its conversation with it/)
    ownName = null
    expect(await move()).toMatch(/^shop\/refunds runs as its own sign-in, /)
  })
})

describe('writing something down for a person to read', () => {
  it('saves an extension turned off, saying why it was written', async () => {
    const where = tmp('tade-ext-')
    const { by } = await tools({ TADE_EXTENSIONS: where })

    const said = await by('tade_write_extension').run(
      { name: 'weather', source: 'export default () => {}', why: 'the forecast, for standups' },
      'c1',
      {},
    )
    const written = readFileSync(join(where, 'weather.ts'), 'utf8')
    // The reason goes in the file: it is the first line the panel shows of
    // something nobody has read, and a tool with no stated purpose never gets
    // turned on.
    expect(written).toContain('// the forecast, for standups')
    expect(written).toContain('export default () => {}')
    // And the answer says it is not running, so nothing assumes it is.
    expect(String(said)).toContain('turned off')
    expect(String(said)).toContain('tade extensions enable weather')
  })

  it('refuses a name that would not be a filename', async () => {
    const { by } = await tools({ TADE_EXTENSIONS: tmp('tade-ext-') })
    for (const name of ['../escape', 'Weather', 'with spaces', '']) {
      await expect(
        by('tade_write_extension').run({ name, source: 'x', why: 'y' }, 'c1', {}),
      ).rejects.toThrow('not a usable name')
    }
  })
})

describe('the extension tools Tade listed for this orchestrator', () => {
  it('offers each one, and calls it back through Tade', async () => {
    const list = join(tmp('tade-extlist-'), 'tools.json')
    writeFileSync(
      list,
      JSON.stringify([
        { name: 'deps_check', label: 'Deps', description: 'what is behind', parameters: {} },
      ]),
    )
    const host = await hostListening(() => ({ text: 'two are behind' }))
    const { by } = await tools({ TADE_SOCKET: host.path, TADE_EXTENSION_TOOLS: list })

    await by('deps_check').run({ project: 'shop' }, 'call-7', {})
    // Run in the window, where the extension's settings and credentials are.
    expect(host.calls[0]).toEqual({
      method: 'extension/call',
      params: { tool: 'deps_check', input: { project: 'shop' }, callId: 'call-7' },
    })
  })

  it('offers none where the list is missing, unreadable, or not a list', async () => {
    const bad = join(tmp('tade-extlist-'), 'tools.json')
    writeFileSync(bad, 'not json')
    const names = async (env: Record<string, string>) =>
      (await tools(env)).list.map((tool) => tool.name)

    expect(await names({})).not.toContain('deps_check')
    expect(await names({ TADE_EXTENSION_TOOLS: bad })).not.toContain('deps_check')
    expect(
      await names({ TADE_EXTENSION_TOOLS: join(tmp('tade-tools-'), 'gone.json') }),
    ).not.toContain('deps_check')
  })
})

describe('handing the list to pi', () => {
  /** A `pi` that keeps what was registered. */
  function fakePi() {
    const registered = new Map<string, { execute(...args: unknown[]): Promise<unknown> }>()
    const switched: unknown[] = []
    return {
      registered,
      switched,
      api: {
        registerTool(tool: { name: string; execute(...args: unknown[]): Promise<unknown> }) {
          registered.set(tool.name, tool)
        },
        async setModel(model: unknown) {
          switched.push(model)
          return true
        },
      },
    }
  }

  it('answers in `content`, which is the only field pi reads', async () => {
    const host = await hostListening(() => ({ opened: 1 }))
    const { register } = await tools({ TADE_SOCKET: host.path })
    const pi = fakePi()
    register(pi.api)

    const answer = (await pi.registered
      .get('tade_terminal_list')
      ?.execute('c1', {}, undefined, undefined, {})) as { content: { text: string }[] }
    // Returning `output` instead — as these tools once did — gave the model an
    // empty answer from every one of them, which reads as success.
    expect(JSON.parse(answer.content[0]?.text ?? '')).toEqual({ opened: 1 })
  })

  it('answers a picture as a picture, and offers opening one only to it that has no shell', async () => {
    const picture = { mimeType: 'image/png', data: 'AAAA' }
    const host = await hostListening(() => ({ picture }))
    const { list, register } = await tools({ TADE_SOCKET: host.path })
    expect(list.map((one) => one.name)).not.toContain('tade_file_read')
    const pi = fakePi()
    process.env.TADE_SCOPED = '1'
    register(pi.api)
    delete process.env.TADE_SCOPED
    expect(
      await pi.registered.get('tade_file_read')?.execute('c1', { path: '/a.png' }, null, null, {}),
    ).toMatchObject({ content: [{ type: 'image', ...picture }] })
  })

  it('lets a failure through as a throw, so pi marks the call failed', async () => {
    const host = await hostListening(() => ({ error: 'no such terminal' }))
    const { register } = await tools({ TADE_SOCKET: host.path })
    const pi = fakePi()
    register(pi.api)

    await expect(
      pi.registered.get('tade_terminal_list')?.execute('c1', {}, undefined, undefined, {}),
    ).rejects.toThrow('no such terminal')
  })

  it('registers every tool the list has, under its own name', async () => {
    const { list, register } = await tools({})
    const pi = fakePi()
    register(pi.api)
    expect([...pi.registered.keys()].sort()).toEqual(list.map((tool) => tool.name).sort())
    expect(pi.registered.size).toBeGreaterThan(20)
  })
})
