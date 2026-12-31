import { type ChildProcess, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { type AddressInfo, connect, createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WHILE_STARTING } from '@tade/app/heart'
import { ConfigSchema } from '@tade/core'
import { storePath } from '@tade/harnesses-durable'
import { ORCHESTRATOR_TASK } from '@tade/orchestrator'
import type { PlainPage, PlainPress } from '@tade/web'
import { Workbench } from '@tade/workbench'
import { afterEach, expect, it } from 'vitest'
import { type FakeModel, startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { calling, stored } from '../../harnesses/durable/test/stored.ts'
import { NOT_SERVED, SERVES } from '../src/commands/serve.ts'
import { recordAt } from '../src/record-search.ts'

// `tade serve` as somebody's service manager runs it: the real binary, with
// no terminal on any of its streams, over a home with a project in it — and
// a real Pi Durable orchestrator, on a scripted model, so what it is told and
// what it decides with nobody at a screen is the real thing.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

/** A process and everything it has printed so far, on each stream. */
interface Running {
  child: ChildProcess
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: Running[] = []
const closing: Array<() => Promise<unknown>> = []
let model: FakeModel | null = null

afterEach(async () => {
  for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
  await model?.close()
  model = null
})

function tade(args: string[], home: string, env: NodeJS.ProcessEnv = {}): Running {
  const child = spawn(process.execPath, [bin, ...args], {
    env: { ...process.env, TADE_HOME: home, HOME: home, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  // `close`, not `exit`: only then has everything it printed been read.
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)))
  const running = { child, out: () => out, err: () => err, exited }
  started.push(running)
  return running
}

/**
 * Why a wait ran out: what each `tade` it started had printed, and what the
 * model was asked, since "timed out" alone says nothing about which half was
 * slow — the command, pi starting, or the turn.
 */
function why(what: string): string {
  const said = started.map(
    ({ child, err }, at) =>
      `tade ${at} (${child.exitCode === null ? 'running' : `exited ${child.exitCode}`}) printed:\n${err().slice(-4_000) || '(nothing)'}`,
  )
  const asked = `the model was asked ${model?.requests.length ?? 0} times`
  return [`timed out waiting for ${what}`, ...said, asked].join('\n\n')
}

async function until(what: string, ok: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (await ok()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(why(what))
}

/**
 * pi-ai's faux answer in words, as `fauxAssistantMessage` makes one — this package has no pi-ai of
 * its own — stamped when it is given rather than when the list of them is made.
 */
const answered = (text: string) =>
  (() => ({
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'faux',
    provider: 'faux',
    model: 'm',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  })) as unknown as ReturnType<typeof calling>

/** Once the clock has moved past `at`. */
async function laterThan(at: number): Promise<void> {
  while (Date.now() <= at) await new Promise((resolve) => setImmediate(resolve))
}

/** pi's `models.json` in `dir`, naming the scripted model at `url` as `tade-test/fake`. */
function writeModels(dir: string, url: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        'tade-test': {
          baseUrl: url,
          api: 'openai-completions',
          apiKey: 'test-key',
          models: [{ id: 'fake', name: 'Fake', contextWindow: 128000, maxTokens: 4096 }],
        },
      },
    }),
  )
}

/** A port the machine has just said is free. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const address = server.address()
  await new Promise<void>((done) => server.close(() => done()))
  return typeof address === 'object' && address !== null ? address.port : 0
}

/** A fake authorization server on loopback: discovery and registration. */
async function fakeAuthorization(): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const body = (): Promise<string> =>
      new Promise((resolve) => {
        let read = ''
        req.on('data', (chunk) => (read += chunk))
        req.on('end', () => resolve(read))
      })
    void (async () => {
      if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return json({ resource: `${origin}/mcp`, authorization_servers: [origin] })
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
        })
      }
      if (url.pathname === '/register' && req.method === 'POST') {
        const sent = JSON.parse(await body()) as { redirect_uris?: string[] }
        return json({ client_id: 'client-1', redirect_uris: sent.redirect_uris })
      }
      return json({ error: 'not here' }, 404)
    })().catch(() => json({ error: 'broke' }, 500))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const at = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${at.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

it('says it runs neither intake nor links to other machines, which are a Tade Server’s', () => {
  expect(SERVES).toBe(
    'the beat, the queue, schedules and watches, the batched full checks, the orchestrator, and the away view with its notifications',
  )
})

it('answers Tool servers and a Connect URL for an oauth server turned on after it opened', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = repo.home
  const fake = await fakeAuthorization()
  closing.push(() => fake.close())
  const port = await freePort()
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'mcp:',
      '  servers:',
      '    hosted:',
      '      enabled: false',
      '      transport: http',
      `      url: ${fake.origin}/mcp`,
      '      auth: oauth',
      'surfaces:',
      '  web:',
      '    enabled: true',
      '    network: false',
      `    port: ${port}`,
      '',
    ].join('\n'),
  )
  const serving = tade(['serve'], home)
  await until('it says what it runs', () => serving.err().includes(`${SERVES}, with no screen.`))

  // The server was off when the window opened: the door must still be there
  // when a person turns it on later, not only at startup.
  const enabling = tade(['mcp', 'enable', 'hosted'], home)
  expect(await enabling.exited).toBe(0)
  const phone = await paired(home)
  const readPage = async (): Promise<PlainPage> => {
    const read = await fetch(`http://${phone.host}/api/plain/extensions?at=one/server/hosted`, {
      headers: { cookie: phone.cookie },
    })
    expect(read.status).toBe(200)
    return (await read.json()) as PlainPage
  }
  // Wait for the fold's own event before asking for the page. Polling the page
  // every 50ms rebuilds the rows and reads the sign-in store each time, which
  // can starve the beat that takes the terminal's change on a loaded runner.
  // This line is written after takeConfig has used the new config, so one read
  // now is the answer rather than another race with the beat.
  await until('the turned-on server was taken', () =>
    serving.err().includes('hosted was turned on from a terminal'),
  )
  const page = await readPage()
  const connect: PlainPress | undefined = page.parts
    .flatMap((part) => part.presses)
    .find((one) => one.words === 'Connect')
  if (!connect) throw new Error('Connect was not offered')
  const answered = await fetch(`http://${phone.host}/api/act/connect`, {
    method: 'POST',
    headers: {
      cookie: phone.cookie,
      origin: `http://${phone.host}`,
      'content-type': 'application/json',
      'x-tade-csrf': phone.csrf,
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify({
      machine: 'here',
      name: 'hosted',
      was: connect.was,
      key: 'serveconnect0001',
      rev: 0,
    }),
  })
  expect(answered.status).toBe(200)
  const outcome = (await answered.json()) as { did?: boolean; said?: string }
  expect(outcome.did).toBe(true)
  expect(outcome.said).toContain(`${fake.origin}/authorize`)
  expect(outcome.said).toContain('hosted')

  serving.child.kill('SIGTERM')
  expect(await serving.exited).toBe(0)
}, 120_000)

it('runs what came due with no screen, tells the orchestrator, which decides, and lets go of the home when stopped', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = repo.home
  // It looks at the queue when asked, and says so: a tool the heart answers.
  model = await startFakeModel({
    tool: { name: 'tade_queue', arguments: {} },
    finalText: 'Nothing is waiting on you.',
  })
  // The scripted model is an endpoint in pi's own `models.json`, as a
  // person's is: nothing of Tade's is told about it.
  const piDir = join(home, '.pi', 'agent')
  writeModels(piDir, model.url)
  const port = await freePort()
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      '  app:',
      `    root: ${repo.root}`,
      'orchestrator:',
      '  harness: durable',
      '  model: tade-test/fake',
      'surfaces:',
      '  web:',
      '    enabled: true',
      // On this machine alone, so a code is claimed at its plain door.
      '    network: false',
      `    port: ${port}`,
      '',
    ].join('\n'),
  )
  // Written before, and let go of: the command opens the home itself.
  const before = await Workbench.open({ home })
  await before.setSchedule(
    {
      id: 'morning-brief',
      name: 'Morning brief',
      project: 'app',
      said: 'in a moment, tell me what happened',
      when: { at: new Date(Date.now() + 1_000).toISOString() },
      does: { kind: 'ask', prompt: 'Say what the agents did, and what needs the person first.' },
      missed: 'once',
      by: 'you',
      created: new Date().toISOString(),
    },
    'you',
  )
  await before.close()

  const serving = tade(['serve'], home, { PI_CODING_AGENT_DIR: piDir })
  await until('it says what it runs', () => serving.err().includes(`${SERVES}, with no screen.`))
  // Its own line, written after that one: a pipe may hand them over apart.
  await until('it says what it does not serve', () => serving.err().includes(NOT_SERVED))
  await until('the schedule ran, and the log says so', () =>
    /\d\d:\d\d Morning brief ran: the orchestrator is asked/.test(serving.err()),
  )
  await until('the orchestrator came up', () => /\d\d:\d\d orchestrator ready/.test(serving.err()))
  // It was told what came due — then and there, or, where that was before it
  // had started, the moment it had, since nobody types here to carry it.
  await until('it was told', () =>
    (model?.requests ?? []).some((request) =>
      JSON.stringify(request).includes('Say what the agents did, and what needs the person first.'),
    ),
  )
  const told = JSON.stringify(model.requests[0])
  if (serving.err().includes('for the orchestrator, which is not running: It is time for')) {
    expect(told).toContain(WHILE_STARTING.slice(0, 40))
  }
  // And it decided with nobody at a screen: it looked at the queue, the heart
  // answered, and what it did and said is in the log where a window draws it.
  await until('it answered', () => (model?.requests.length ?? 0) >= 2)
  expect(JSON.stringify(model.requests[1])).toContain('Morning brief')
  await until('the log has what it did and said', () =>
    /\d\d:\d\d orchestrator: Nothing is waiting on you\./.test(serving.err()),
  )
  expect(serving.err()).toMatch(/\d\d:\d\d orchestrator ran tade_queue: done/)

  // It is a window: a second one on the same home is refused, and says why.
  const second = tade(['serve'], home)
  expect(await second.exited).toBe(1)
  expect(second.err()).toContain('Only one window at a time')

  serving.child.kill('SIGTERM')
  expect(await serving.exited).toBe(0)
  expect(serving.err()).toContain(`tade serve on ${home} stopped.`)
  // Nothing is drawn, so nothing is written where a screen would be.
  expect(serving.out()).toBe('')
  // And the home is let go of: the next window opens it.
  const after = await Workbench.open({ home })
  expect(await after.events({ types: ['schedule_fired'] })).toHaveLength(1)
  // The away view listened while it ran, with no window to have opened it,
  // and stopped with it.
  const listened = await after.events({ types: ['web_enabled'] })
  expect(listened.map((one) => (one.detail as { enabled: boolean }).enabled)).toEqual([true, false])
  expect(String(listened[0]?.detail?.bound)).toContain(String(port))
  await after.close()
}, 120_000)

/** Whether anything answers a TCP connection on this port. */
function answers(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      done(true)
    })
    socket.once('error', () => done(false))
  })
}

// Under the unit `tade host service` writes, systemd counts it started only
// once it says so: a `systemd-notify` that writes down what it was asked to
// say, and where, stands in for systemd's own.
it('tells its service manager it is ready once its away view listens, and that it is stopping', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = repo.home
  const port = await freePort()
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      '  app:',
      `    root: ${repo.root}`,
      'surfaces:',
      '  web:',
      '    enabled: true',
      // On this machine alone, so a code is claimed at its plain door.
      '    network: false',
      `    port: ${port}`,
      '',
    ].join('\n'),
  )
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const told = join(home, 'told')
  writeFileSync(
    join(bin, 'systemd-notify'),
    `#!/bin/sh\nprintf '%s %s\\n' "$NOTIFY_SOCKET" "$*" >> '${told}'\n`,
  )
  chmodSync(join(bin, 'systemd-notify'), 0o755)
  const said = () => (existsSync(told) ? readFileSync(told, 'utf8') : '')
  const socket = '/run/user/1001/systemd/notify'

  const serving = tade(['serve'], home, {
    NOTIFY_SOCKET: socket,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
  })
  await until('it said it is ready', () => said().includes('READY=1'))
  expect(said().trim().split('\n')).toEqual([
    `${socket} READY=1 STATUS=holding ${home} with no screen`,
  ])
  // Ready is reachable: the away view a phone goes to already answers.
  expect(await answers(port)).toBe(true)
  // And what it reads is answered to a device that is paired.
  const phone = await paired(home)
  const read = await fetch(`http://${phone.host}/api/snapshot`, {
    headers: { cookie: phone.cookie },
  })
  expect(read.status).toBe(200)
  // Said before systemd was told, but over a pipe that need not have delivered it yet.
  await until('it says what it runs', () => serving.err().includes(`${SERVES}, with no screen.`))

  serving.child.kill('SIGTERM')
  expect(await serving.exited).toBe(0)
  expect(said().trim().split('\n').at(-1)).toBe(`${socket} STOPPING=1`)
  expect(serving.err()).not.toContain('systemd was not told')
}, 120_000)

// Started again, what was said before is still in the orchestrator's Pi Durable
// store: the Talk page is sent its newest page, and reads back to the first line of it.
it('serves the conversation from before it started, a page at a time, to a paired device', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = repo.home
  const port = await freePort()
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'orchestrator:',
      '  harness: durable',
      'projects:',
      '  app:',
      `    root: ${repo.root}`,
      'surfaces:',
      '  web:',
      '    enabled: true',
      '    network: false',
      '    talking: true',
      `    port: ${port}`,
      '',
    ].join('\n'),
  )
  // The orchestrator's own Pi Durable store, where it keeps it, written by a
  // real Harness on a faux model: 200 questions and answers, then one call
  // whose answer is longer than a page of the record keeps of it.
  const key = `sk-ant-${'a1B2c3D4'.repeat(6)}`
  const long = Array.from({ length: 1_000 }, (_, n) => `row ${n} at /srv/deep/vault/file`)
  writeFileSync(
    join(home, 'disk.txt'),
    `${[`the key is ${key}`, ...long, 'the last row'].join('\n')}\n`,
  )
  const record = await stored(
    storePath(recordAt(home, ConfigSchema.parse({})).runDir, ORCHESTRATOR_TASK),
    home,
    [
      ...Array.from({ length: 200 }, (_, n) => answered(`answer ${n}`)),
      // Made when it is given, as each answer is, so it is stamped after what came before it.
      (() =>
        calling({
          type: 'toolCall',
          id: 'toolu_disk',
          name: 'bash',
          arguments: { command: 'cat disk.txt' },
        } as Parameters<typeof calling>[0])) as unknown as ReturnType<typeof calling>,
      answered('That is the disk.'),
    ],
  )
  for (let n = 0; n < 200; n++) {
    await record.turn(`What they said:\nquestion ${n}`)
    // Each turn on a millisecond of its own, as anything typed is: a line's id
    // is its millisecond and its place among the lines of that millisecond a
    // page holds, so two pages that split one millisecond name its lines apart.
    await laterThan(Date.now())
  }
  await record.turn('What they said:\nlook at the disk')
  // Let go of, as a host that ended does: `tade serve` reads what it left.
  await record.close()
  // No Claude Code is started: the record is read whether or not one could be.
  const none = join(home, 'no-claude')
  mkdirSync(none)
  for (const program of ['claude']) {
    writeFileSync(join(none, program), '#!/bin/sh\nexit 1\n')
    chmodSync(join(none, program), 0o755)
  }
  const serving = tade(['serve'], home, { PATH: `${none}:${process.env.PATH ?? ''}` })
  await until('it says what it runs', () => serving.err().includes(`${SERVES}, with no screen.`))
  await until('its away view answers', () => answers(port))
  const phone = await paired(home)
  const read = async (path: string) => {
    const got = await fetch(`http://${phone.host}${path}`, {
      headers: { cookie: phone.cookie, 'sec-fetch-site': 'same-origin' },
    })
    expect(got.status).toBe(200)
    return (await got.json()) as {
      chat: { id: string; text: { words: string } | null }[]
      rows: { id: string; text: { words: string } | null }[]
      earlier: boolean
      why: string | null
    }
  }
  let newest = await read('/api/snapshot')
  await until('its newest page is there', async () => {
    newest = await read('/api/snapshot')
    return newest.chat.some((row) => row.text?.words === 'answer 199')
  })
  // Only lines of the conversation: what Tade says of starting is not in the record.
  const recorded = newest.chat.filter((row) => /^(question|answer) \d/.test(row.text?.words ?? ''))
  const said = recorded.map((row) => row.text?.words ?? '')
  expect(said.length).toBeLessThan(400)
  let before = recorded[0]?.id ?? ''
  for (let more = true, pages = 0; more; pages += 1) {
    expect(pages).toBeLessThan(40)
    const page = await read(`/api/chat?before=${encodeURIComponent(before)}`)
    expect(page.why).toBeNull()
    said.unshift(...page.rows.map((row) => row.text?.words ?? ''))
    before = page.rows[0]?.id ?? before
    more = page.earlier
  }
  expect(said).toEqual(
    Array.from({ length: 200 }, (_, n) => [`question ${n}`, `answer ${n}`]).flat(),
  )
  // A call that is opened is answered whole, with keys taken out. Paths stay:
  // a local Tade's away view is read by the person's own devices (`shownUnder`).
  const opened = (await read('/api/talk/answer/toolu_disk')) as unknown as {
    says: string
    text: string
  }
  expect(opened.says).toBe('words')
  expect(opened.text.split('\n')).toHaveLength(1_002)
  expect(opened.text).toContain('the last row')
  expect(opened.text).not.toContain('a1B2c3D4')
  expect(opened.text).toContain('row 999 at /srv/deep/vault/file')
  expect(await read('/api/talk/answer/toolu_none')).toMatchObject({ says: 'unrecorded' })
  // And nobody else: no session is no conversation.
  expect((await fetch(`http://${phone.host}/api/talk/answer/toolu_disk`)).status).toBe(401)
  const stranger = await fetch(`http://${phone.host}/api/chat?before=z`)
  expect(stranger.status).toBe(401)

  serving.child.kill('SIGTERM')
  expect(await serving.exited).toBe(0)
}, 120_000)

/**
 * A phone paired the way a person pairs one: `tade web pair` writes a code,
 * and the page claims it at the address it printed.
 */
async function paired(home: string): Promise<{ cookie: string; host: string; csrf: string }> {
  const pairing = tade(['web', 'pair', '--json', '--label', 'phone'], home)
  expect(await pairing.exited).toBe(0)
  const code = JSON.parse(pairing.out()) as { url: string; host: string }
  const ticket = new URL(code.url).hash.replace(/^#t=/, '')
  const claimed = await fetch(`http://${code.host}/api/pair`, {
    method: 'POST',
    headers: { origin: `http://${code.host}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket, label: 'phone' }),
  })
  expect(claimed.status).toBe(201)
  const cookie = (claimed.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const claimedBody = (await claimed.json()) as { csrf: string }
  return { cookie, host: code.host, csrf: claimedBody.csrf }
}

it.skipIf(!process.execve)(
  'started by hand, reloads itself from a phone: the same process, address and device, and a signal still ends it',
  async () => {
    const repo = mkrepo()
    repo.commit('first')
    const home = repo.home
    const port = await freePort()
    const config = join(home, 'config.yaml')
    const good = `surfaces:\n  web:\n    enabled: true\n    network: false\n    port: ${port}\n`
    writeFileSync(config, good)
    const serving = tade(['serve'], home)
    const ups = () => serving.err().split(`${SERVES}, with no screen.`).length - 1
    await until('it is up', () => ups() === 1)
    const phone = await paired(home)
    const restart = async () => {
      const res = await fetch(`http://${phone.host}/api/restart`, {
        method: 'POST',
        headers: {
          cookie: phone.cookie,
          origin: `http://${phone.host}`,
          'content-type': 'application/json',
          'x-tade-csrf': phone.csrf,
        },
        body: JSON.stringify({ stops: 0 }),
      })
      return { status: res.status, body: await res.json() }
    }

    // What would not start is refused while this one still answers.
    writeFileSync(config, 'surfaces: nonsense\n')
    expect(await restart()).toMatchObject({ status: 200, body: { restarting: true } })
    await until('it said why not', () => serving.err().includes('the new Tade would not start'))
    expect(await answers(port)).toBe(true)
    writeFileSync(config, good)

    expect(await restart()).toMatchObject({ status: 200, body: { restarting: true } })
    await until('it is up again', () => ups() === 2)
    expect(serving.child.exitCode).toBeNull()
    const read = await fetch(`http://${phone.host}/api/snapshot`, {
      headers: { cookie: phone.cookie },
    })
    expect(read.status).toBe(200)
    // Settled, so the end that is asked for is the end.
    serving.child.kill('SIGINT')
    expect(await serving.exited).toBe(0)
    expect(serving.err()).toContain('stopped.')
  },
  120_000,
)
