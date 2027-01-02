import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sessionProof } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'

// `tade serve --parent` as the Mac app runs it: the real binary, started as a
// child with a pipe on each stream, in a home of its own — and the ways in
// that are not that pipe, each refused.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

type Line = { type: string; [what: string]: unknown }

interface App {
  child: ChildProcess
  lines: Line[]
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: App[] = []
const closing: Array<() => Promise<unknown>> = []

afterEach(async () => {
  for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

function app(home: string, args: string[] = [], env: NodeJS.ProcessEnv = {}): App {
  const child = spawn(process.execPath, [bin, 'serve', '--parent', ...args], {
    env: { ...process.env, TADE_HOME: home, HOME: home, SHELL: '/bin/sh', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const lines: Line[] = []
  let out = ''
  let rest = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
    const all = (rest + chunk).split('\n')
    rest = all.pop() ?? ''
    for (const line of all) lines.push(JSON.parse(line) as Line)
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  const exited = new Promise<number | null>((done) => child.on('close', (code) => done(code)))
  const running = { child, lines, out: () => out, err: () => err, exited }
  started.push(running)
  return running
}

async function line(from: App, what: string, ok: (line: Line) => boolean): Promise<Line> {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const found = from.lines.find(ok)
    if (found) return found
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error(`timed out waiting for ${what}:\n${from.out()}\n${from.err().slice(-4_000)}`)
}

let asked = 0
/** One thing asked, and its answer. */
async function ask(of: App, what: Record<string, unknown>): Promise<Line> {
  const id = `a${++asked}`
  of.child.stdin?.write(`${JSON.stringify({ id, ...what })}\n`)
  return line(
    of,
    `the answer to ${JSON.stringify(what)}`,
    (l) => l.type === 'answer' && l.id === id,
  )
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const address = server.address()
  await new Promise<void>((done) => server.close(() => done()))
  return typeof address === 'object' && address !== null ? address.port : 0
}

/** A home with a config saying only which port, as a first run has. */
async function aHome(): Promise<{ home: string; port: number }> {
  const repo = await mkrepo()
  const port = await freePort()
  mkdirSync(repo.home, { recursive: true })
  writeFileSync(
    join(repo.home, 'config.yaml'),
    `surfaces:\n  web:\n    port: ${port}\n    network: false\norchestrator:\n  start: false\n  provider: claude-code\n  model: claude-opus-5-5\n`,
  )
  return { home: repo.home, port }
}

/** The status a session is answered with on this key at `address`, asked for as the app asks. */
async function opens(
  address: string,
  device: string,
  key: ReturnType<typeof makeDeviceKey>,
): Promise<number> {
  const post = (path: string, body: unknown) =>
    fetch(address + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const { nonce } = (await (await post('/v1/sessions/challenge', { device })).json()) as {
    nonce: string
  }
  const signature = signWith(key.privateKey, sessionProof(address, device, nonce))
  return (await post('/v1/sessions', { device, nonce, signature })).status
}

it('tells the app it is up and where, lets it in by its key, and stops when told', async () => {
  const { home, port } = await aHome()
  const mac = app(home)
  expect(await line(mac, 'starting', (l) => l.type === 'starting')).toMatchObject({
    protocol: 1,
    home,
    pid: mac.child.pid,
  })
  const address = `http://127.0.0.1:${port}`
  expect(await line(mac, 'ready', (l) => l.type === 'ready')).toMatchObject({ address, why: null })

  const key = makeDeviceKey()
  // Twice at once, as an app opened twice in a hurry asks: one device.
  const [first, again] = await Promise.all([
    ask(mac, { do: 'pair', key: key.publicKey, label: 'This Mac' }),
    ask(mac, { do: 'pair', key: key.publicKey, label: 'This Mac' }),
  ])
  expect(first).toEqual({
    type: 'answer',
    id: first.id,
    ok: true,
    device: first.device,
    address,
    why: null,
  })
  expect(again.device).toBe(first.device)
  expect(await opens(address, String(first.device), key)).toBe(201)
  expect(readFileSync(join(home, 'link-devices.jsonl'), 'utf8')).toContain(key.publicKey)
  // The device's id is no secret, and opens nothing for a key it is not.
  expect(await opens(address, String(first.device), makeDeviceKey())).toBe(401)

  const needs = await ask(mac, { do: 'needs' })
  expect((needs.needs as { id: string }[]).map((one) => one.id)).toEqual([
    'git',
    'harness',
    'sign-in',
  ])

  const stop = await ask(mac, { do: 'stop' })
  expect(stop.ok).toBe(true)
  expect(await mac.exited).toBe(0)
  expect(mac.lines.slice(-2)).toEqual([{ type: 'stopping', again: false }, { type: 'stopped' }])
  expect(existsSync(join(home, 'lock'))).toBe(false)
  // Nothing of it went in the log, which other programs may read.
  expect(mac.err()).not.toContain(key.publicKey)
}, 180_000)

it('refuses every way in but the pipe, and everything malformed on it', async () => {
  const { home, port } = await aHome()
  const mac = app(home)
  await line(mac, 'ready', (l) => l.type === 'ready')
  const address = `http://127.0.0.1:${port}`
  const key = makeDeviceKey()
  const body = JSON.stringify({ id: '1', do: 'pair', key: key.publicKey, label: 'not the app' })

  // The same words over HTTP, from a program here and from a page somebody has open.
  const from: Record<string, string>[] = [
    {},
    { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    { origin: address, 'sec-fetch-site': 'same-origin' },
  ]
  for (const headers of from)
    for (const path of [
      '/',
      '/api/pair',
      '/api/parent',
      '/v1/pair',
      '/v1/parent',
      '/v1/devices',
      '/v1/sessions',
    ])
      for (const type of ['application/json', 'text/plain']) {
        const got = await fetch(address + path, {
          method: 'POST',
          headers: { ...headers, 'content-type': type },
          body,
        }).catch(() => null)
        expect([path, headers, got?.ok ?? false]).toEqual([path, headers, false])
      }

  // A key that is none, a field nobody offered, a thing nobody can ask, and no JSON.
  expect(await ask(mac, { do: 'pair', key: 'x'.repeat(60), label: 'a' })).toMatchObject({
    ok: false,
  })
  expect(
    await ask(mac, { do: 'pair', key: key.publicKey, label: 'a', kind: 'browser' }),
  ).toMatchObject({ ok: false, code: 'malformed' })
  expect(await ask(mac, { do: 'run', command: 'true' })).toMatchObject({
    ok: false,
    code: 'malformed',
  })
  expect(await ask(mac, { do: 'sign-in', press: { do: 'sudo' } })).toMatchObject({
    ok: false,
    code: 'malformed',
  })
  mac.child.stdin?.write('not json\n')
  await line(mac, 'that line refused', (l) => l.type === 'answer' && l.id === null)
  // Longer than any line taken, and the next one is still heard.
  mac.child.stdin?.write(`${'x'.repeat(200_000)}\n`)
  expect(await ask(mac, { do: 'where' })).toMatchObject({ ok: true, address })

  // Nobody was let in by any of it.
  const devices = join(home, 'link-devices.jsonl')
  expect(existsSync(devices) ? readFileSync(devices, 'utf8') : '').not.toContain(key.publicKey)

  // The app gone, without a word: the pipe closes, and so does Tade.
  mac.child.stdin?.end()
  expect(await mac.exited).toBe(0)
}, 180_000)

it('says which Tade has the home, changes nothing in it, and leaves it running', async () => {
  const { home, port } = await aHome()
  const first = app(home)
  await line(first, 'ready', (l) => l.type === 'ready')
  const config = readFileSync(join(home, 'config.yaml'), 'utf8')
  const second = app(home)
  expect(await line(second, 'failed', (l) => l.type === 'failed')).toMatchObject({
    code: 'home_held',
    held: {
      pid: first.child.pid,
      version: expect.any(String),
      address: `http://127.0.0.1:${port}`,
    },
  })
  expect(await second.exited).toBe(1)
  expect(second.lines.map((l) => l.type)).toEqual(['starting', 'failed'])
  expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(config)
  expect(await ask(first, { do: 'where' })).toMatchObject({ ok: true })
  first.child.kill('SIGTERM')
  expect(await first.exited).toBe(0)
  expect(first.lines.at(-1)).toEqual({ type: 'stopped' })
}, 180_000)

it('finds a port of its own on a first run, where another program has the usual one', async () => {
  const { home, port } = await aHome()
  const other = createServer()
  await new Promise<void>((done) => other.listen(port, '127.0.0.1', () => done()))
  closing.push(() => new Promise((done) => other.close(done)))
  const mac = app(home)
  const ready = await line(mac, 'ready', (l) => l.type === 'ready')
  expect(ready).toMatchObject({ address: expect.stringMatching(/^http:/), why: null })
  expect(ready.address).not.toBe(`http://127.0.0.1:${port}`)
  // Kept, so a phone linked later finds it there the next time.
  const kept = String(ready.address).split(':').at(-1)
  expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain(`port: ${kept}`)
  await ask(mac, { do: 'stop' })
  expect(await mac.exited).toBe(0)
}, 180_000)

it.skipIf(!process.execve)(
  'says it is coming back when it reloads, on the same pipes',
  async () => {
    const { home, port } = await aHome()
    const mac = app(home)
    const { address } = await line(mac, 'ready', (l) => l.type === 'ready')
    const key = makeDeviceKey()
    const first = await ask(mac, { do: 'pair', key: key.publicKey, label: 'This Mac' })

    // Reloaded from a browser paired with a code, as a person's phone does it.
    const host = `127.0.0.1:${port}`
    const code = JSON.parse(
      execFileSync(process.execPath, [bin, 'web', 'pair', '--json', '--label', 'phone'], {
        env: { ...process.env, TADE_HOME: home, HOME: home },
        encoding: 'utf8',
      }),
    ) as { url: string; host: string }
    const claimed = await fetch(`http://${code.host}/api/pair`, {
      method: 'POST',
      headers: { origin: `http://${code.host}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: new URL(code.url).hash.slice(3), label: 'phone' }),
    })
    expect([claimed.status, code.host.endsWith(String(port)), address]).toEqual([
      201,
      true,
      `http://${host}`,
    ])
    const { csrf } = (await claimed.json()) as { csrf: string }
    const restarted = await fetch(`http://${code.host}/api/restart`, {
      method: 'POST',
      headers: {
        cookie: (claimed.headers.get('set-cookie') ?? '').split(';')[0] ?? '',
        origin: `http://${code.host}`,
        'content-type': 'application/json',
        'x-tade-csrf': csrf,
      },
      body: JSON.stringify({ stops: 0 }),
    })
    expect(restarted.status).toBe(200)

    const readies = () => mac.lines.filter((l) => l.type === 'ready').length
    await line(mac, 'ready again', () => readies() === 2)
    expect(mac.lines.filter((l) => l.type !== 'answer')).toMatchObject([
      { type: 'starting', pid: mac.child.pid },
      { type: 'ready' },
      { type: 'stopping', again: true },
      { type: 'starting', pid: mac.child.pid },
      { type: 'ready', address },
    ])
    // The same pipes, the same device, and a stop that is a stop.
    const again = await ask(mac, { do: 'pair', key: key.publicKey, label: 'This Mac' })
    expect(again.device).toBe(first.device)
    await ask(mac, { do: 'stop' })
    expect(await mac.exited).toBe(0)
    expect(mac.lines.at(-1)).toEqual({ type: 'stopped' })
  },
  180_000,
)

it('leaves an agent working when it is told to stop', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = repo.home
  let release: () => void = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  const model = await startFakeModel({ finalText: 'Done after Tade closed.', hold: () => held })
  closing.push(() => model.close())
  const pi = join(home, '.pi', 'agent')
  mkdirSync(pi, { recursive: true })
  writeFileSync(
    join(pi, 'models.json'),
    JSON.stringify({
      providers: {
        'tade-test': {
          baseUrl: model.url,
          api: 'openai-completions',
          apiKey: 'test-key',
          models: [{ id: 'fake', name: 'Fake', contextWindow: 128000, maxTokens: 4096 }],
        },
      },
    }),
  )
  writeFileSync(
    join(home, 'config.yaml'),
    `projects:\n  app:\n    root: ${repo.root}\norchestrator:\n  start: false\nsurfaces:\n  web:\n    network: false\n    port: ${await freePort()}\n`,
  )
  const env = { PI_CODING_AGENT_DIR: pi }
  const was = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = pi
  const before = await Workbench.open({ home })
  try {
    const task = await before.createTask({ project: 'app', slug: 'long', intent: 'a long job' })
    await before.startAgent({
      task: task.id,
      cwd: task.worktree,
      prompt: 'a long job',
      model: { id: 'tade-test/fake' },
    })
    const asked = () => model.requests.some((one) => JSON.stringify(one).includes('a long job'))
    await expect.poll(asked, { timeout: 60_000 }).toBe(true)
  } finally {
    await before.close()
    if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = was
  }
  // The app opens on it, in the middle of its turn.
  const mac = app(home, [], env)
  await line(mac, 'ready', (l) => l.type === 'ready')

  const host = Number(readFileSync(join(home, 'runs/durable/host.lock'), 'utf8').match(/\d+/)?.[0])
  closing.push(async () => process.kill(host, 'SIGTERM'))
  await ask(mac, { do: 'stop' })
  expect(await mac.exited).toBe(0)
  // Tade is gone, the agent's turn is not: it is answered, and written down.
  expect(() => process.kill(host, 0)).not.toThrow()
  release()
  const runs = join(home, 'runs')
  const written = () =>
    readdirSync(runs, { recursive: true, withFileTypes: true }).some(
      (one) =>
        one.isFile() &&
        readFileSync(join(one.parentPath, one.name)).includes('Done after Tade closed'),
    )
  await expect.poll(written, { timeout: 60_000 }).toBe(true)
}, 180_000)

describe('what it does not start for', () => {
  it('a config that does not load is said as that', async () => {
    const { home } = await aHome()
    writeFileSync(join(home, 'config.yaml'), 'surfaces: [')
    const mac = app(home)
    expect(await line(mac, 'failed', (l) => l.type === 'failed')).toMatchObject({ code: 'config' })
    expect(await mac.exited).not.toBe(0)
  }, 60_000)

  // What happens as the window is loaded, in a process something else keeps from ending by itself.
  // As its own code asks for a package from outside: its own it loads from what it kept as it
  // started (`kept-code.ts`), which no hook put in before it is asked about.
  it.each([
    ['thrown where it starts', "throw new Error('no window here')"],
    ['thrown where nobody catches it', "setImmediate(() => { throw new Error('no window here') })"],
  ])(
    'an error %s is said to the app, and ends it',
    async (_, happens) => {
      const { home } = await aHome()
      const first = join(home, 'first.mjs')
      writeFileSync(
        first,
        `import { registerHooks } from 'node:module'
setInterval(() => {}, 1_000)
let happened = false
registerHooks({
  resolve(what, from, next) {
    if (!happened && what === '@earendil-works/pi-tui' && from.parentURL?.includes('/packages/app/src/')) {
      happened = true
      ${happens}
    }
    return next(what, from)
  },
})
`,
      )
      const mac = app(home, [], { NODE_OPTIONS: `--import=${pathToFileURL(first)}` })
      expect(await mac.exited).toBe(1)
      expect(mac.lines).toMatchObject([
        { type: 'starting' },
        { type: 'failed', code: 'error', said: 'no window here', held: null },
      ])
      expect(mac.err()).toContain('no window here')
    },
    60_000,
  )

  it('input with a name another program could open', async () => {
    const { home } = await aHome()
    const fifo = join(home, 'in')
    execFileSync('mkfifo', [fifo])
    for (const path of [fifo, join(home, 'config.yaml')]) {
      const child = spawn(process.execPath, [bin, 'serve', '--parent'], {
        env: { ...process.env, TADE_HOME: home, HOME: home },
        stdio: [openSync(path, 'r+'), 'pipe', 'pipe'],
      })
      let out = ''
      let err = ''
      child.stdout?.on('data', (chunk) => {
        out += chunk
      })
      child.stderr?.on('data', (chunk) => {
        err += chunk
      })
      expect(await new Promise((done) => child.on('close', done))).toBe(2)
      expect(out).toBe('')
      expect(err).toContain("its standard input is not a pipe of that app's")
    }
  }, 60_000)
})
