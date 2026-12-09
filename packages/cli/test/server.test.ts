import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ask, socketPath } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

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

function tade(args: string[], home: string): Ran {
  // TADE_HOME points elsewhere on purpose: the server never reads a local Tade's home.
  const child = spawn(process.execPath, [bin, ...args], {
    env: {
      ...process.env,
      TADE_SERVER_HOME: home,
      TADE_HOME: tmp('tade-local-'),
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
  const run = tade(['server', 'run'], home)
  await until('the server to say what it serves', () => /Not served yet/.test(run.err()), run)
  expect(run.out()).toBe('')
  expect(run.err()).toMatch(/tade server on .*: the journal in sealed segments/)
  await until('its socket', () => existsSync(socketPath(home)), run)
  await ask(socketPath(home), {
    op: 'append',
    event: { type: 'task_created', task: 'pay/fix', actor: 'orchestrator:u_1', for: 'u_1' },
  })

  const second = tade(['server', 'run'], home)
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
