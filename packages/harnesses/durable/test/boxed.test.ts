import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterEach, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../../test/fixtures/fake-anthropic.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { installBoxEnv } from '../src/box-env.ts'
import {
  BOX_ENV,
  type Boxed,
  boxedFallback,
  boxedModel,
  lentModels,
  throughEgress,
} from '../src/boxed.ts'
import { HostToLane, hostPaths, wireLine } from '../src/host-wire.ts'
import { HOST_PATH, reachHost, tellHost } from '../src/lane-view.ts'
import { refName, refusalMove } from '../src/models.ts'

// A Tade Server's durable agent (`boxed.ts`): its Harness held by the agent host on the node, and
// everything its tools do inside its box. A real host, a real box (`none`'s, which contains
// nothing but is a folder of its own), and a scripted Anthropic model reached only through a
// socket standing where the node's egress proxy does — so the test sees what left for the model,
// and that no command the model asked for ran on the node. No key, no network.

const hosts: number[] = []
const servers: http.Server[] = []
let model: FakeAnthropic | null = null
afterEach(async () => {
  for (const pid of hosts.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
  for (const one of servers.splice(0)) one.close()
  await model?.close()
  model = null
})

async function until(what: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/**
 * The node's way out, as far as this test needs it: a socket that carries `/anthropic/...` to the
 * scripted model, writing down every call's path and its key, which must be the placeholder.
 */
async function egress(at: string, upstream: string): Promise<{ path: string; keys: string[] }[]> {
  const seen: { path: string; keys: string[] }[] = []
  const server = http.createServer((req, res) => {
    const keys = [req.headers['x-api-key'], req.headers.authorization].filter(
      (one): one is string => typeof one === 'string',
    )
    seen.push({ path: req.url ?? '', keys })
    const path = (req.url ?? '').replace(/^\/anthropic/, '')
    const out = http.request(`${upstream}${path}`, { method: req.method, headers: {} }, (back) => {
      res.writeHead(back.statusCode ?? 502, back.headers)
      back.pipe(res)
    })
    req.pipe(out)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(at, resolve))
  return seen
}

describe('a durable agent in a box', () => {
  it('runs the command its model asks for in the box, never on the node, and reaches its model only through its way out', async () => {
    const root = tmp('tade-boxed-')
    const box = await new NoneProvider({ root: join(root, 'boxes') }).create({
      id: `boxed-${process.pid}`,
      task: 'tade/boxed',
      env: {},
      egress: null,
    })
    try {
      const line = await installBoxEnv(box)
      // The node's folder the host would run commands in, were it ever to: it must stay empty.
      const node = tmp('tade-boxed-node-')
      model = await startFakeAnthropic({
        tool: {
          name: 'bash',
          input: { command: 'echo inside > made.txt; pwd', description: 'Write a file' },
        },
        finalText: 'Written.',
      })
      const socket = join(tmp('tade-eg-'), 'e.sock')
      const calls = await egress(socket, model.url)

      const dir = tmp('tade-boxed-host-')
      mkdirSync(join(dir, 'plans'), { recursive: true })
      const launch = join(dir, 'a.launch.json')
      writeFileSync(
        launch,
        JSON.stringify({
          store: join(dir, 'a.sqlite'),
          record: join(dir, 'a.jsonl'),
          limits: join(dir, 'plans', 'own.json'),
          // A model of the Claude Code plan's family: on this box's route it is Anthropic's own.
          model: { provider: 'claude-code', modelId: 'claude-opus-5-5' },
        }),
      )
      const boxed: Boxed = { line, egress: socket, route: 'anthropic' }
      const start = () => {
        const host = spawn(process.execPath, [HOST_PATH, dir], {
          stdio: 'ignore',
          detached: true,
          env: { PATH: process.env.PATH ?? '' },
        })
        host.unref()
        if (host.pid) hosts.push(host.pid)
      }
      const lane = (await reachHost(hostPaths(dir), { start })) as Socket
      const heard: HostToLane[] = []
      let buffer = ''
      lane.setEncoding('utf8')
      lane.on('data', (chunk: string) => {
        buffer += chunk
        let at = buffer.indexOf('\n')
        while (at >= 0) {
          const one = wireLine(HostToLane, buffer.slice(0, at))
          buffer = buffer.slice(at + 1)
          at = buffer.indexOf('\n')
          if (one) heard.push(one)
        }
      })
      tellHost(lane, {
        type: 'open',
        launch,
        cwd: box.info.workdir,
        env: { PATH: process.env.PATH ?? '', [BOX_ENV]: JSON.stringify(boxed) },
        opening: 'write the file',
      })
      const said = (type: string) =>
        heard.filter(
          (one) => one.type === 'said' && (one.said as { type?: string }).type === type,
        ) as { said: Record<string, unknown> }[]
      await until(() => said('tool_result').length > 0 || heard.some((one) => one.type === 'ended'))
      const result = said('tool_result')[0]?.said as { ok: boolean; summary: string } | undefined
      expect(result?.ok).toBe(true)
      // It ran in the box's folder, and what it wrote is there and not on the node.
      expect(result?.summary).toContain(box.info.workdir.split('/').at(-1) as string)
      expect(new TextDecoder().decode(await box.read('made.txt'))).toBe('inside\n')
      expect(readdirSync(node)).toEqual([])
      expect(existsSync(join(dir, 'made.txt'))).toBe(false)
      // Not held by a keeper on the node: no command folder was ever made.
      expect(
        existsSync(hostPaths(dir).calls) && readdirSync(hostPaths(dir).calls).length,
      ).toBeFalsy()
      // Its model was reached through its way out, on its route, with nothing but the placeholder.
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) {
        expect(call.path.startsWith('/anthropic/v1/messages')).toBe(true)
        expect(call.keys).toEqual(['tade-egress-placeholder'])
      }
      expect(model.requests[0]?.model).toBe('claude-opus-5-5')
      lane.destroy()
    } finally {
      await box.destroy()
    }
  }, 120_000)
})

describe('the model a boxed agent is lent', () => {
  it('is the asked-for model on its route’s one provider, or none', () => {
    const models = lentModels({ egress: '/nowhere.sock', route: 'openrouter' })
    expect(
      boxedModel({ provider: 'claude-code', modelId: 'claude-opus-5-5' }, 'openrouter', models),
    ).toEqual({ provider: 'openrouter', modelId: 'anthropic/claude-opus-5.5' })
    expect(boxedModel({ provider: 'x', modelId: 'no-such-model' }, 'openrouter', models)).toBeNull()
    // Nothing else is signed in: not Claude Code, not the node's own pi sign-ins.
    expect(models.getModel('claude-code', 'claude-opus-5-5')).toBeUndefined()
    expect(throughEgress('https://openrouter.ai/api/v1', 'openrouter')).toBe(
      'http://egress.tade/openrouter/api/v1',
    )
  })

  it('maps a refusal’s fallback onto the route’s provider as it maps the starting model', () => {
    const models = lentModels({ egress: '/nowhere.sock', route: 'openrouter' })
    const fallback = { provider: 'claude-code', modelId: 'claude-opus-5-5' }
    const there = boxedFallback(fallback, 'openrouter', models)
    expect(there).toEqual({ provider: 'openrouter', modelId: 'anthropic/claude-opus-5.5' })
    // Already on it, as the box names it: a refusal there moves nothing.
    const started = boxedModel(fallback, 'openrouter', models)
    expect(refusalMove(started ? refName(started) : null, there)).toBeNull()
    // Off a box, and with none named, it is as written.
    expect(boxedFallback(fallback, null, models)).toEqual(fallback)
    expect(boxedFallback(null, 'openrouter', models)).toBeNull()
    // One the route has nothing like is said, never configured.
    expect(() =>
      boxedFallback({ provider: 'x', modelId: 'no-such-model' }, 'openrouter', models),
    ).toThrow(/openrouter route/)
  })

  it('on a subscription, is its vendor’s own model by the proxy’s route for it', () => {
    const claude = lentModels({ egress: '/nowhere.sock', route: 'claude' })
    expect(
      boxedModel({ provider: 'claude-code', modelId: 'claude-opus-5-5' }, 'claude', claude),
    ).toEqual({ provider: 'anthropic', modelId: 'claude-opus-5-5' })
    const chatgpt = lentModels({ egress: '/nowhere.sock', route: 'chatgpt' })
    expect(
      boxedModel({ provider: 'openai-codex', modelId: 'gpt-6-astra' }, 'chatgpt', chatgpt),
    ).toEqual({ provider: 'openai-codex', modelId: 'gpt-6-astra' })
    // A model one plan has is not reached on the other.
    expect(
      boxedModel({ provider: 'openai-codex', modelId: 'gpt-6-astra' }, 'claude', claude),
    ).toBeNull()
    expect(throughEgress('https://chatgpt.com/backend-api', 'chatgpt')).toBe(
      'http://egress.tade/chatgpt/backend-api',
    )
  })
})

describe('a boxed agent’s call on a subscription', () => {
  /** The box's way out, writing down each call's path and headers, and answering nothing useful. */
  async function heard(route: 'claude' | 'chatgpt') {
    const at = join(tmp('tade-boxed-sub-'), 'e.sock')
    const seen: { path: string; headers: http.IncomingHttpHeaders }[] = []
    const server = http.createServer((req, res) => {
      seen.push({ path: req.url ?? '', headers: req.headers })
      req.resume()
      req.on('end', () => {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end('{"error":{"type":"authentication_error","message":"no"}}')
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(at, resolve))
    const models = lentModels({ egress: at, route })
    const model = boxedModel(
      route === 'claude'
        ? { provider: 'anthropic', modelId: 'claude-opus-5-5' }
        : { provider: 'openai-codex', modelId: 'gpt-6-astra' },
      route,
      models,
    )
    if (!model) throw new Error(`no model on ${route}`)
    const found = models.getModel(model.provider, model.modelId)
    const stream = models.streamSimple(
      found as never,
      { messages: [{ role: 'user', content: 'say ok', timestamp: 0 }] } as never,
      { maxRetries: 0 } as never,
    )
    for await (const _ of stream as AsyncIterable<unknown>) {
      // Drained: what matters is what reached the way out.
    }
    return seen
  }

  it('goes to the claude route as Claude Code on a plan, its token a placeholder the proxy replaces', async () => {
    const seen = await heard('claude')
    expect(seen[0]?.path).toMatch(/^\/claude\/v1\/messages/)
    expect(seen[0]?.headers.authorization).toBe('Bearer sk-ant-oat01-tade-egress-placeholder')
    expect(String(seen[0]?.headers['anthropic-beta'])).toContain('oauth-2025-04-20')
  })

  it('goes to the chatgpt route over plain HTTP, as Codex’s backend is reached', async () => {
    const seen = await heard('chatgpt')
    expect(seen[0]?.path).toBe('/chatgpt/backend-api/codex/responses')
    expect(String(seen[0]?.headers.authorization)).toMatch(/^Bearer eyJ/)
    expect(seen[0]?.headers['chatgpt-account-id']).toBe('tade-egress-placeholder')
  })
})
