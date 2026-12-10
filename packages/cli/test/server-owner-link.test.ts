import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { socketPath } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade server owner-link`, by the real binary beside a server it asks over
// that server's own socket: a link for the name the server serves now, and a
// refusal in words where it serves no desk or does not run.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

interface Ran {
  child: ChildProcess
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: ChildProcess[] = []
afterEach(() => {
  for (const child of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})

function tade(args: string[], home: string): Ran {
  const child = spawn(process.execPath, [bin, ...args], {
    env: {
      ...process.env,
      TADE_SERVER_HOME: home,
      TADE_HOME: tmp('tade-local-'),
      NOTIFY_SOCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  started.push(child)
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)))
  return { child, out: () => out, err: () => err, exited }
}

async function until(what: string, ok: () => boolean, ran: Ran): Promise<void> {
  const deadline = Date.now() + 30_000
  while (!ok()) {
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for ${what}; it printed:\n${ran.err()}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

it('prints a one-time link for the name the server serves now, and says why not where there is none', async () => {
  const home = tmp('tade-server-')
  const nothing = tade(['server', 'owner-link'], home)
  expect(await nothing.exited).not.toBe(0)
  expect(nothing.err()).toMatch(/no server is listening at .*server\.sock/)

  const run = tade(
    [
      'server',
      'run',
      '--listen',
      '127.0.0.1:0',
      '--origin',
      'https://moved.tade.example',
      '--no-orchestrator',
    ],
    home,
  )
  await until('its socket', () => existsSync(socketPath(home)), run)
  const json = tade(['server', 'owner-link', '--json'], home)
  expect(await json.exited).toBe(0)
  const link = JSON.parse(json.out()) as { url: string; until: string }
  expect(link.url).toMatch(/^https:\/\/moved\.tade\.example\/setup#k=[A-Za-z0-9_-]{20,}$/)
  expect(Date.parse(link.until)).toBeGreaterThan(Date.now())

  const said = tade(['server', 'owner-link'], home)
  expect(await said.exited).toBe(0)
  expect(said.out()).toMatch(/^ {2}https:\/\/moved\.tade\.example\/setup#k=/m)
  expect(said.out()).toMatch(/asking for another makes this one no good/)
})

it('is refused by a server that takes no devices', async () => {
  const home = tmp('tade-server-')
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  await until('its socket', () => existsSync(socketPath(home)), run)
  const refused = tade(['server', 'owner-link'], home)
  expect(await refused.exited).not.toBe(0)
  expect(refused.err()).toMatch(/serves no desk/)
})
