import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EndpointAccess } from '@tade/core'
import type { AccountModels } from '@tade/core/account-models'
import { SignalChannel, WORKER_ENV, type WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { askEndpoint, endpointStatus, placeEndpoint, sentWith } from '../src/endpoint.ts'
import { hostPaths } from '../src/host-wire.ts'
import { HOST_PATH, reachHost, tellHost } from '../src/lane-view.ts'

// An account that is an OpenAI-compatible server, against one on this machine: what it is asked
// and with what, what an agent on it is answered, and that its key is in nothing but the config
// and the request. Every name and key is made up.

const LANE = fileURLToPath(new URL('../src/lane.ts', import.meta.url))
const KEY = 'sk-made-up-key-1234'
const HEADER = 'made-up-team-header'
const WAIT = 20_000

interface Asked {
  url: string
  headers: IncomingHttpHeaders
  body: Record<string, unknown> | null
}

const servers: Server[] = []
const pids: number[] = []
const channels: SignalChannel[] = []
afterEach(async () => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
  for (const one of channels.splice(0)) await one.close()
  for (const one of servers.splice(0)) {
    one.closeAllConnections()
    await new Promise((done) => one.close(done))
  }
})

async function until(what: () => boolean, name = 'it'): Promise<void> {
  const end = Date.now() + WAIT
  while (!what()) {
    if (Date.now() > end) throw new Error(`${name} never happened`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** A server that lists two models and answers every completion with `hello there`. */
async function serving(over: { models?: unknown; status?: number; completion?: number } = {}) {
  const asked: Asked[] = []
  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part))
    req.on('end', () => {
      const text = Buffer.concat(parts).toString()
      asked.push({
        url: req.url ?? '',
        headers: req.headers,
        body: text === '' ? null : JSON.parse(text),
      })
      if (req.url === '/v1/models') {
        res.writeHead(over.status ?? 200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify(
            over.models ?? { data: [{ id: 'qwen3', context_length: 32_768 }, { id: 'glm-5' }] },
          ),
        )
        return
      }
      if (over.completion) {
        res.writeHead(over.completion, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'no' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const line = (delta: object, finish: string | null = null, usage?: object) =>
        `data: ${JSON.stringify({
          id: 'c1',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'qwen3',
          choices: [{ index: 0, delta, finish_reason: finish }],
          ...(usage ? { usage } : {}),
        })}\n\n`
      res.write(line({ role: 'assistant', content: 'hello there' }))
      res.write(
        line({}, 'stop', { prompt_tokens: 1200, completion_tokens: 34, total_tokens: 1234 }),
      )
      res.end('data: [DONE]\n\n')
    })
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  return { at, asked, sent: () => asked.filter((one) => one.url === '/v1/chat/completions') }
}

const access = (over: Partial<EndpointAccess> = {}): EndpointAccess => ({
  endpoint: 'https://llm.example.com/v1',
  headers: {},
  key: null,
  model: null,
  models: [],
  ...over,
})
const list = (over: Partial<AccountModels> = {}): AccountModels =>
  ({
    account: 'local',
    who: null,
    readAt: 1,
    triedAt: 1,
    problem: null,
    models: [],
    ...over,
  }) as AccountModels

describe('what is sent with a request', () => {
  it('is the key as a bearer, the person’s headers, and theirs over ours', () => {
    expect(sentWith(access({ key: 'k' }))).toEqual({ Authorization: 'Bearer k' })
    expect(sentWith(access())).toEqual({ Authorization: null })
    expect(
      sentWith(access({ key: 'k', headers: { authorization: 'Basic x', team: 'a' } })),
    ).toEqual({ authorization: 'Basic x', team: 'a' })
  })
})

describe('the models of an endpoint', () => {
  it('are what it lists, asked with the key and the headers, and how much each holds', async () => {
    const at = await serving()
    const models = await askEndpoint(
      access({ endpoint: at.at, key: KEY, headers: { 'x-team': HEADER }, model: 'glm-5' }),
    )
    expect(models.map((one) => [one.id, one.contextWindow, one.default])).toEqual([
      ['endpoint/qwen3', 32_768, undefined],
      ['endpoint/glm-5', undefined, true],
    ])
    expect(at.asked[0]?.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      'x-team': HEADER,
    })
  })

  it('are what the person wrote where they did, asking nobody, and the chosen one though unlisted', async () => {
    const asks = () => Promise.reject(new Error('asked'))
    expect(
      (await askEndpoint(access({ models: ['a', 'b'], model: 'c' }), { fetch: asks })).map(
        (one) => [one.name, one.default ?? false],
      ),
    ).toEqual([
      ['c', true],
      ['a', false],
      ['b', false],
    ])
    // The only one there is needs no choosing.
    expect((await askEndpoint(access({ models: ['a'] }), { fetch: asks }))[0]?.default).toBe(true)
  })

  it('say why not in words, never with what was answered or sent', async () => {
    const refusing = await serving({ status: 401, models: { error: `bad key ${KEY}` } })
    const why = await askEndpoint(access({ endpoint: refusing.at, key: KEY })).catch(
      (err: Error) => err.message,
    )
    expect(why).toContain('answered 401')
    expect(why).not.toContain(KEY)
    const none = await serving({ models: { data: [] } })
    await expect(askEndpoint(access({ endpoint: none.at }))).rejects.toThrow('lists no models')
    await expect(askEndpoint(access({ endpoint: 'http://127.0.0.1:1/v1' }))).rejects.toThrow(
      'could not be reached',
    )
  })

  it('are placed by name, by part of one, or by default, and never guessed at', () => {
    const models = [
      { id: 'endpoint/qwen3-coder', provider: 'endpoint', name: 'qwen3-coder' },
      { id: 'endpoint/qwen3-mini', provider: 'endpoint', name: 'qwen3-mini' },
    ] as AccountModels['models']
    const two = list({ models })
    expect(placeEndpoint(two, 'endpoint/qwen3-mini', 2)).toMatchObject({
      ok: true,
      id: 'qwen3-mini',
    })
    expect(placeEndpoint(two, 'coder', 2)).toMatchObject({ ok: true, id: 'qwen3-coder' })
    expect(placeEndpoint(two, 'qwen3', 2)).toMatchObject({ ok: false })
    expect(placeEndpoint(two, 'opus', 2)).toMatchObject({ ok: false, gone: true })
    expect(placeEndpoint(two, null, 2)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('tade accounts endpoint local --model'),
    })
    // Never read: a name is taken at its word, and no default is made up.
    expect(placeEndpoint(list({ readAt: null }), 'x', 2)).toMatchObject({ ok: true, id: 'x' })
    expect(placeEndpoint(list({ readAt: null }), null, 2)).toMatchObject({ ok: false })
  })
})

function homeOn(at: string, key = KEY): string {
  const home = tmp('tade-endpoint-')
  writeFileSync(join(home, 'config.yaml'), configOn(at, key))
  return home
}
const configOn = (at: string, key: string) =>
  [
    'accounts:',
    '  local:',
    '    harness: durable',
    '    kind: endpoint',
    `    endpoint: ${at}`,
    `    key: ${key}`,
    `    headers: { x-team: ${HEADER} }`,
    'projects:',
    '  ledger: { root: /src/ledger, links: [{ account: local }] }',
    '  tides: { root: /src/tides, links: [{ account: default }] }',
    '',
  ].join('\n')

/** Every file under a folder, for a value that must be in none of them. */
function holding(dir: string, value: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((one) => join(dir, one))
    .filter((one) => statSync(one).isFile() && readFileSync(one).includes(value))
}

async function agentOn(home: string, how: 'host' | 'lane', task = 'ledger/fix') {
  const durable = join(home, 'runs', 'durable')
  mkdirSync(durable, { recursive: true })
  const launch = join(durable, 'one.launch.json')
  writeFileSync(
    launch,
    JSON.stringify({
      store: join(durable, 'one.sqlite'),
      limits: join(durable, 'plans', 'one.json'),
      account: 'local',
      endpoint: true,
      model: { provider: 'endpoint', modelId: 'qwen3' },
      modelGiven: true,
    }),
  )
  const heard: WorkerSignal[] = []
  const run = `${task}/agent`
  const path = join(tmp('tade-endpoint-s-'), 's')
  const channel = await SignalChannel.listen({ path, run, onSignal: (one) => heard.push(one) })
  channels.push(channel)
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: tmp('tade-endpoint-home-'),
    // What another provider would be reached with: an endpoint's agent never does.
    OPENAI_API_KEY: 'sk-somebody-elses',
    [WORKER_ENV.socket]: path,
    [WORKER_ENV.run]: run,
    [WORKER_ENV.task]: task,
  }
  const cwd = tmp('tade-endpoint-cwd-')
  const kept = (child: ChildProcess) => {
    if (child.pid) pids.push(child.pid)
  }
  if (how === 'lane')
    kept(spawn(process.execPath, [LANE, launch, 'say hello'], { cwd, env, stdio: 'ignore' }))
  else {
    const host = await reachHost(hostPaths(durable), {
      start: () => kept(spawn(process.execPath, [HOST_PATH, durable], { stdio: 'ignore' })),
    })
    if (!host) throw new Error('no host')
    tellHost(host, { type: 'open', launch, cwd, env, opening: 'say hello' })
  }
  return { heard, channel }
}

const done = (heard: readonly WorkerSignal[]) => heard.filter((one) => one.type === 'turn_done')
const problems = (heard: readonly WorkerSignal[]) =>
  heard.flatMap((one) => (one.type === 'problem' ? [one.text] : [])).join('\n')

describe.each(['host', 'lane'] as const)('an agent on an endpoint, in the %s', (how) => {
  it('is answered by it, sent its key and headers, which are in the config and nowhere else', async () => {
    const at = await serving()
    const home = homeOn(at.at)
    const { heard } = await agentOn(home, how)
    await until(() => done(heard).length > 0, 'the turn’s end')
    expect(problems(heard)).toBe('')
    expect(done(heard)[0]).not.toMatchObject({ status: 'error' })
    const [sent] = at.sent()
    expect(sent?.headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'x-team': HEADER })
    expect(sent?.body).toMatchObject({ model: 'qwen3', stream: true })
    expect(sent?.body).not.toHaveProperty('store')
    expect(JSON.stringify(sent?.body)).toContain('say hello')
    // Nobody here knows what it charges, so no figure is claimed.
    const usage = heard.find((one) => one.type === 'usage')
    expect(usage).toMatchObject({ priced: 'none' })
    for (const value of [KEY, HEADER]) {
      expect(JSON.stringify(heard)).not.toContain(value)
      expect(holding(join(home, 'runs'), value)).toEqual([])
    }
  }, 90_000)

  it('sends nothing of a project that does not link it', async () => {
    const at = await serving()
    const { heard } = await agentOn(homeOn(at.at), how, 'tides/fix')
    await until(() => done(heard).length > 0, 'the turn’s end')
    expect(at.sent()).toEqual([])
    expect(problems(heard)).toContain('Not sent. tides is linked to')
  }, 90_000)
})

describe('an agent on an endpoint', () => {
  it('follows no redirect, which would take its headers somewhere else', async () => {
    const elsewhere = await serving()
    const moved = createServer((_req, res) => {
      res.writeHead(307, { location: `${elsewhere.at}/chat/completions` })
      res.end()
    })
    servers.push(moved)
    await new Promise<void>((ready) => moved.listen(0, '127.0.0.1', ready))
    const at = `http://127.0.0.1:${(moved.address() as AddressInfo).port}/v1`
    const { heard } = await agentOn(homeOn(at), 'host')
    await until(() => problems(heard) !== '', 'it being said')
    expect(elsewhere.asked).toEqual([])
  }, 90_000)

  it('sends a key changed meanwhile with its next request', async () => {
    const at = await serving()
    const home = homeOn(at.at)
    const { heard, channel } = await agentOn(home, 'host')
    await until(() => done(heard).length > 0, 'the first turn’s end')
    writeFileSync(join(home, 'config.yaml'), configOn(at.at, 'sk-the-next-one'))
    channel.send({ type: 'steer', message: 'and again' } as never)
    await until(() => at.sent().length > 1, 'a second request')
    expect(at.sent().at(-1)?.headers.authorization).toBe('Bearer sk-the-next-one')
  }, 90_000)
})

describe('the harness on an endpoint account', () => {
  it('has its models and no other’s, nothing to sign in to, and says where it is', async () => {
    const at = await serving()
    const home = homeOn(at.at)
    // The suite asks nobody anything; this server is the test's own.
    const offline = process.env.PI_OFFLINE
    delete process.env.PI_OFFLINE
    const adapter = new DurableAdapter({
      runDir: join(home, 'runs'),
      modelsDir: join(home, 'models'),
      account: { name: 'local', kind: 'endpoint', dir: join(home, 'accounts', 'local'), home },
    } as never)
    try {
      expect(adapter.ownModelsOnly).toBe(true)
      expect(await adapter.account()).toMatchObject({ signedIn: true, who: at.at, problem: null })
      expect(adapter.signIn()).toBeNull()
      expect(adapter.limits()).toBeNull()
      expect(await adapter.resolveModel('qwen3')).toMatchObject({
        ok: true,
        provider: 'endpoint',
        id: 'qwen3',
      })
      expect(await adapter.resolveModel('opus')).toMatchObject({ ok: false })
      expect((await adapter.models()).map((one) => one.id)).toEqual([
        'endpoint/qwen3',
        'endpoint/glm-5',
      ])
    } finally {
      if (offline !== undefined) process.env.PI_OFFLINE = offline
      await adapter.shutdown()
    }
    expect(endpointStatus(home, 'gone').problem).toContain('no custom endpoint here any more')
  }, 60_000)
})
