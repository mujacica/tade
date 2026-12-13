import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { socketPath } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade server people link` and the integrations `tade server run` starts from
// its environment, by the real binary over a home of its own. No Slack is
// reached: a token of the wrong kind is said and the server serves the rest.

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

function tade(args: string[], home: string, env: Record<string, string> = {}): Ran {
  const child = spawn(process.execPath, [bin, ...args], {
    env: {
      ...process.env,
      TADE_SERVER_HOME: home,
      TADE_HOME: tmp('tade-local-'),
      NOTIFY_SOCKET: '',
      TADE_SLACK_BOT_TOKEN: '',
      TADE_SLACK_APP_TOKEN: '',
      ...env,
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

it('says a Slack token of the wrong kind, and links somebody on Slack to the owner once', async () => {
  const home = tmp('tade-server-')
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home, {
    TADE_SLACK_BOT_TOKEN: 'xapp-not-a-bot-token',
  })
  await until('the token said', () => /slack was not started: .*xoxb-/.test(run.err()), run)
  await until('its socket', () => existsSync(socketPath(home)), run)

  const linked = tade(['server', 'people', 'link', 'slack', 'T0123:U0456'], home)
  expect(await linked.exited).toBe(0)
  expect(linked.out()).toContain('slack T0123:U0456 is the owner on this server now')
  expect(readFileSync(join(home, 'people.yaml'), 'utf8')).toContain('slack:T0123:U0456')

  const again = tade(['server', 'people', 'link', 'slack', 'T0123:U0456'], home)
  expect(await again.exited).toBe(0)
  expect(again.out()).toContain('was linked already')

  const nobody = tade(['server', 'people', 'link', 'slack', 'T0123:U0456', '--user', 'u_9'], home)
  expect(await nobody.exited).not.toBe(0)
  expect(nobody.err()).toContain('"u_9" does not use this server')

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
})

it('switches a server to team, invites somebody, lists them, and back to personal', async () => {
  const home = tmp('tade-server-')
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  await until('its socket', () => existsSync(socketPath(home)), run)

  const early = tade(['server', 'people', 'invite', 'member'], home)
  expect(await early.exited).not.toBe(0)
  expect(early.err()).toContain('this server is personal')

  const team = tade(['server', 'mode', 'team'], home)
  expect(await team.exited).toBe(0)
  expect(team.out()).toContain('This server is a team’s now')

  const invited = tade(['server', 'people', 'invite', 'viewer', '--name', 'Bea'], home)
  expect(await invited.exited).toBe(0)
  expect(invited.out()).toContain('there is no desk to join at')
  expect(invited.out()).toMatch(/tade server people withdraw i_[0-9a-f]{8}/)

  const listed = tade(['server', 'people', 'list'], home)
  expect(await listed.exited).toBe(0)
  expect(listed.out()).toContain('This server is a team’s.')
  expect(listed.out()).toMatch(/u_1 {2}owner/)
  expect(listed.out()).toMatch(/invited as viewer \(Bea\) by u_1/)

  const wrong = tade(['server', 'people', 'role', 'u_1', 'boss'], home)
  expect(await wrong.exited).not.toBe(0)
  expect(wrong.err()).toContain('a role is admin, member or viewer')

  const personal = tade(['server', 'mode', 'personal'], home)
  expect(await personal.exited).toBe(0)
  expect(personal.out()).toContain('This server is personal now')

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
})
