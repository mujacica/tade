import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lastingNode } from '@tade/core/lasting-node'
import { ask, socketPath } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'

// `tade server` as a service manager runs it: the real binary over a home of
// its own, and its questions asked beside it by the binary too.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

interface Ran {
  child: ChildProcess
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: Ran[] = []
afterEach(() => {
  for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})

function tade(args: string[], home: string, local: string = tmp('tade-local-')): Ran {
  // TADE_HOME points elsewhere on purpose: the server never reads a local Tade's home.
  const child = spawn(process.execPath, [bin, ...args], {
    env: {
      ...process.env,
      TADE_SERVER_HOME: home,
      TADE_HOME: local,
      NOTIFY_SOCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)))
  const ran = { child, out: () => out, err: () => err, exited }
  started.push(ran)
  return ran
}

async function until(what: string, ok: () => boolean, ran: Ran): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out waiting for ${what}; it printed:\n${ran.err()}`)
}

it('holds its own home, takes a line over its socket, is read beside, and stops on a signal', async () => {
  const home = tmp('tade-server-')
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  await until('the server to say what it serves', () => /Not served yet/.test(run.err()), run)
  expect(run.out()).toBe('')
  expect(run.err()).toMatch(/tade server on .*: the journal in sealed segments/)
  await until('its socket', () => existsSync(socketPath(home)), run)
  await ask(socketPath(home), {
    op: 'append',
    event: { type: 'task_created', task: 'pay/fix', actor: 'orchestrator:u_1', for: 'u_1' },
  })

  const second = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  expect(await second.exited).not.toBe(0)
  expect(second.err()).toMatch(/One server holds a home/)

  const status = tade(['server', 'status', '--json'], home)
  expect(await status.exited).toBe(0)
  expect(JSON.parse(status.out())).toMatchObject({
    running: run.child.pid,
    indexed: true,
    server: { mode: 'personal' },
  })

  // The project is read off the task where a line does not name one: found by it, never written into the line.
  const log = tade(['server', 'log', '--project', 'pay', '--json'], home)
  expect(await log.exited).toBe(0)
  const lines = log
    .out()
    .trim()
    .split('\n')
    .map((one) => JSON.parse(one))
  expect(lines).toEqual([
    expect.objectContaining({
      type: 'task_created',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      task: 'pay/fix',
    }),
  ])

  // Nothing has finished, so there is nothing to tune or estimate from, and it says so.
  const cost = tade(['server', 'cost'], home)
  expect(await cost.exited).toBe(0)
  expect(cost.out()).toContain('No finished task has model calls on record yet')
  expect(cost.out()).toContain('no task has finished yet')

  const notes = tade(['server', 'notes'], home)
  expect(await notes.exited).toBe(0)
  expect(notes.out()).toContain("u_1's own (0):")

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
  expect(run.err()).toMatch(/stopped\.$/m)
  expect(existsSync(socketPath(home))).toBe(false)

  const after = tade(['server', 'status'], home)
  expect(await after.exited).toBe(0)
  expect(after.out()).toMatch(/not running/)
})

it('says in words that its own trouble goes nowhere when its home’s config will not load', async () => {
  const home = tmp('tade-server-')
  writeFileSync(join(home, 'config.yaml'), 'telemetry: [not, a, map]\n')
  // No owner's Tade, so nothing else would ever say it.
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  await until('the server to say what it serves', () => /Not served yet/.test(run.err()), run)
  expect(run.err()).toContain(`${join(home, 'config.yaml')} will not load (telemetry:`)
  expect(run.err()).toContain("none of this home's own trouble is reported anywhere")
  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
})

it('refuses a page size that is not one, and says a home nobody opened has no journal', async () => {
  const home = tmp('tade-server-')
  const bad = tade(['server', 'log', '-n', 'lots'], home)
  expect(await bad.exited).not.toBe(0)
  expect(bad.err()).toMatch(/--limit is a whole number/)
  const none = tade(['server', 'log'], home)
  expect(await none.exited).not.toBe(0)
  expect(none.err()).toMatch(/no journal index yet/)
  const status = tade(['server', 'status'], home)
  expect(await status.exited).toBe(0)
  expect(status.out()).toMatch(/no server has opened this home/)
})

it('links a local Tade to it with a code the owner approves, and carries a conversation on from there', async () => {
  const home = tmp('tade-server-')
  const local = tmp('tade-local-')
  const run = tade(['server', 'run', '--listen', '127.0.0.1:0', '--no-orchestrator'], home)
  // The passkey's line is written after the port's: wait for it rather than read between them.
  await until('the server to listen', () => /owner has no passkey yet/.test(run.err()), run)
  const port = Number(/listening on port (\d+)/.exec(run.err())![1])
  const url = `http://127.0.0.1:${port}`
  expect(run.err()).toMatch(
    /The owner has no passkey yet: the one-time link that makes it is in .*setup-url/,
  )

  // The owner makes their passkey with the setup link (wizard step 1), as the desk does.
  const passkey = new SoftAuthenticator(-7)
  const post = async (path: string, body: unknown) => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
    return { status: response.status, json: (await response.json()) as any }
  }
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const made = await post('/v1/owner/passkey/options', { setup })
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  const ceremony = (options: any) => ({
    challenge: options.challenge,
    origin: url,
    rpId: options.rp?.id ?? options.rpId,
  })
  expect(
    (
      await post('/v1/owner/passkey', {
        setup,
        ceremony: made.json.ceremony,
        credential: passkey.make(ceremony(made.json.options)),
      })
    ).status,
  ).toBe(201)

  const link = tade(['server', 'link', url, '--name', 'dev', '--label', 'the laptop'], home, local)
  await until('a code to approve', () => /code [B-Z]{4}-[B-Z]{4}/.test(link.err()), link)
  const code = /code ([B-Z]{4}-[B-Z]{4})/.exec(link.err())![1]
  const fingerprint = /key ([0-9a-f ]{19})/.exec(link.err())![1]
  const asked = await post(`/v1/devices/link/${code}/challenge`, {})
  // The desk shows what is being approved: the label and the same key the terminal printed.
  expect(asked.json).toMatchObject({ label: 'the laptop', kind: 'local', fingerprint })
  passkey.counter++
  const approved = await post(`/v1/devices/link/${code}/approve`, {
    ceremony: asked.json.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.json.options), counter: passkey.counter }),
  })
  expect(approved.status).toBe(201)
  expect(await link.exited).toBe(0)
  expect(link.out()).toMatch(/Linked to http:\/\/127\.0\.0\.1:\d+ as dev: device [0-9a-f]{16}\./)
  expect(link.err()).toMatch(/readable by anything that runs as you here/)
  expect(statSync(join(local, 'servers', 'dev', 'device.json')).mode & 0o777).toBe(0o600)

  const said = tade(['server', 'say', 'orchestrator:u_1', 'what', 'is', 'running?'], home, local)
  expect(await said.exited).toBe(0)
  expect(said.out()).toMatch(/^said, at \d+/)

  const read = tade(['server', 'read', 'conversation/orchestrator:u_1'], home, local)
  expect(await read.exited).toBe(0)
  expect(read.out()).toMatch(/u_1 \(local\): what is running\?/)
  // A copy is kept here, so the next read resumes after it rather than reading it again.
  const again = tade(['server', 'read', 'conversation/orchestrator:u_1'], home, local)
  expect(await again.exited).toBe(0)
  expect(again.out()).toBe('')

  const linked = tade(['server', 'linked', '--json'], home, local)
  expect(await linked.exited).toBe(0)
  expect(JSON.parse(linked.out())).toEqual([
    expect.objectContaining({ name: 'dev', url, user: 'u_1' }),
  ])
  expect(linked.out()).not.toContain('privateKey')

  // Forgetting it asks the server to let this machine go, then takes the link away here alone.
  const unknown = tade(['server', 'unlink', 'elsewhere'], home, local)
  expect(await unknown.exited).not.toBe(0)
  expect(unknown.err()).toContain('linked to no server called elsewhere: dev')
  const unlink = tade(['server', 'unlink', 'dev'], home, local)
  expect(await unlink.exited).toBe(0)
  expect(unlink.out()).toContain(`Forgot dev (${url}) on this machine: it let this machine go.`)
  expect(unlink.err()).toContain('Nothing on the server was deleted')
  expect(existsSync(join(local, 'servers', 'dev'))).toBe(false)
  const journal = readFileSync(join(local, 'events.jsonl'), 'utf8')
  expect(journal).toMatch(/"type":"server_unlinked".*"server":"dev".*"by":"cli","letGo":"left"/)
  // Its device is revoked there, so the session it held is refused.
  const devices = await post('/v1/sessions/challenge', {
    device: JSON.parse(linked.out())[0].device,
  })
  expect(devices.status).toBe(404)
  const none = tade(['server', 'linked'], home, local)
  expect(await none.exited).toBe(0)
  expect(none.out()).toContain('Linked to no server')

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
})

it('prints the unit it runs under, with its home and its origin, and writes nothing', async () => {
  const home = tmp('tade-server-unit-')
  const ran = tade(
    ['server', 'unit', '--home', '/var/lib/tade-server', '--origin', 'https://next.tade.example'],
    home,
  )
  expect(await ran.exited).toBe(0)
  expect(ran.out()).toContain('Type=notify')
  // systemd-notify is another process: `main` would never hear it.
  expect(ran.out()).toContain('NotifyAccess=all')
  expect(ran.out()).toMatch(
    /^ExecStart=.* server run --home \/var\/lib\/tade-server --origin https:\/\/next\.tade\.example$/m,
  )
  // systemd runs it for months: a Node a `brew upgrade` leaves, never the versioned file.
  expect(ran.out()).toContain(`ExecStart=${lastingNode()} `)
  expect(ran.out()).toContain('Environment=TADE_SERVER_HOME=/var/lib/tade-server')
  // Its node's home where it is said, which is where the desk's setup keeps model keys.
  expect(ran.out()).not.toContain('TADE_NODE_HOME')
  const withNode = tade(['server', 'unit', '--node-home', '/var/lib/tade-node'], home)
  expect(await withNode.exited).toBe(0)
  expect(withNode.out()).toContain('Environment=TADE_NODE_HOME=/var/lib/tade-node')
  const wrong = tade(['server', 'unit', '--origin', 'https://next.tade.example/desk'], home)
  expect(await wrong.exited).not.toBe(0)
  expect(wrong.err()).toContain('nothing after its name')
})
