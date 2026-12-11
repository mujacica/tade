import { type ChildProcess, spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'

// `tade server run` with the owner's Tade on, as a service manager runs it: the
// real binary in a child process over a home of its own, its orchestrator pi on
// the stand-in model (the home's `config.yaml` names it, pi's `models.json` in
// PI_CODING_AGENT_DIR says where it is), a device linked with a code the owner
// approves, one thing said on `orchestrator:u_1` over tade/1 and the
// orchestrator's answer read back off that conversation. `server-turns.test.ts`
// proves the same in-process; this proves the binary starts it.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

interface Ran {
  child: ChildProcess
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: Ran[] = []
const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

function tade(args: string[], env: Record<string, string>): Ran {
  const child = spawn(process.execPath, [bin, ...args], {
    env: { ...process.env, NOTIFY_SOCKET: '', ...env },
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

async function until(what: string, ok: () => boolean, ran: Ran, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (ok()) return
    if (ran.child.exitCode !== null) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(
    `${ran.child.exitCode === null ? 'timed out' : `it exited ${ran.child.exitCode}`} waiting for ${what}; it printed:\n${ran.err()}\n${ran.out()}`,
  )
}

it('starts its orchestrator in the binary, and answers what a linked device says', async () => {
  const home = tmp('tade-server-')
  const local = tmp('tade-local-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-pi-')
  writeStandInModels(piDir, standIn.url)
  writeFileSync(
    join(home, 'config.yaml'),
    ['orchestrator:', `  model: ${STAND_IN.provider}/${STAND_IN.model}`, ''].join('\n'),
  )
  // TADE_HOME points elsewhere on purpose: the server never reads a local Tade's home.
  const env = { TADE_SERVER_HOME: home, TADE_HOME: local, PI_CODING_AGENT_DIR: piDir }

  const run = tade(['server', 'run', '--listen', '127.0.0.1:0'], env)
  await until('the server to listen', () => /listening on port \d+/.test(run.err()), run)
  expect(run.err()).toMatch(/The owner’s Tade runs here: its orchestrator/)
  expect(run.err()).not.toMatch(/did not start/)
  const port = Number(/listening on port (\d+)/.exec(run.err())![1])
  const url = `http://127.0.0.1:${port}`

  // The owner makes their passkey with the setup link, as the desk does.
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

  const link = tade(['server', 'link', url, '--name', 'dev', '--label', 'the laptop'], env)
  await until('a code to approve', () => /code [B-Z]{4}-[B-Z]{4}/.test(link.err()), link)
  const code = /code ([B-Z]{4}-[B-Z]{4})/.exec(link.err())![1]
  const asked = await post(`/v1/devices/link/${code}/challenge`, {})
  passkey.counter++
  const approved = await post(`/v1/devices/link/${code}/approve`, {
    ceremony: asked.json.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.json.options), counter: passkey.counter }),
  })
  expect(approved.status).toBe(201)
  // With what it printed, so a link that gave up says why.
  expect({ code: await link.exited, err: link.err() }).toMatchObject({ code: 0 })

  // Read as it is written, so the answer is waited on by its arriving, never by a sleep.
  const read = tade(['server', 'read', 'conversation/orchestrator:u_1', '--follow'], env)
  const said = tade(['server', 'say', 'orchestrator:u_1', 'what', 'is', 'running?'], env)
  expect({ code: await said.exited, err: said.err() }).toEqual({ code: 0, err: '' })
  expect(said.out()).toMatch(/^said, at \d+/)
  await until('the orchestrator’s answer', () => /: Noted\.$/m.test(read.out()), read, 90_000)
  expect(read.out()).toMatch(/u_1 \(local\): what is running\?/)
  expect(standIn.asked.orchestrator).toBeGreaterThanOrEqual(1)
  read.child.kill('SIGINT')
  expect(await read.exited).toBe(0)

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
  expect(run.err()).not.toMatch(/did not close cleanly/)
  expect(run.err()).toMatch(/stopped\.$/m)
}, 180_000)
