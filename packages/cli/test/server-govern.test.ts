import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { socketPath } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade server grant`, `grants`, `channel`, `audit`, `export`, `erase` and
// `retention`, by the real binary over a home of its own, with a member put in
// people.yaml before it starts. No forge and no platform is reached.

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

it('grants, audits, exports and erases on a team’s server, refusing what it must', async () => {
  const home = tmp('tade-server-')
  writeFileSync(
    join(home, 'people.yaml'),
    'users:\n  - id: u_1\n    role: owner\n  - id: u_2\n    role: member\n    name: Bea\n',
  )
  const run = tade(['server', 'run', '--no-listen', '--no-orchestrator'], home)
  await until('its socket', () => existsSync(socketPath(home)), run)
  const ok = async (args: string[]) => {
    const ran = tade(['server', ...args], home)
    const code = await ran.exited
    if (code !== 0) throw new Error(`tade server ${args.join(' ')} exited ${code}: ${ran.err()}`)
    return ran.out()
  }
  const refused = async (args: string[]) => {
    const ran = tade(['server', ...args], home)
    expect(await ran.exited).not.toBe(0)
    return ran.err()
  }

  expect(await refused(['grant', 'pay', 'u_2', 'read'])).toContain('this server is personal')
  await ok(['mode', 'team'])
  expect(await refused(['grant', 'pay', 'u_2', 'everything'])).toContain(
    'a level is read, start or none',
  )
  expect(await ok(['grant', 'pay', 'u_2', 'read'])).toContain('u_2 may read in pay now')
  expect(await ok(['channel', 'slack:C0123', 'pay'])).toContain('slack:C0123 starts work in pay')
  const grants = await ok(['grants'])
  expect(grants).toContain('pay: the owner, admins, u_2 read')
  expect(grants).toContain('slack:C0123 starts work in pay')

  const out = join(tmp('tade-export-'), 'u_2')
  expect(await ok(['export', 'u_2', '--to', out])).toMatch(
    /u_2’s \d+ journal lines and 2 files are in/,
  )
  expect(readdirSync(out).sort()).toEqual(['journal.jsonl', 'person.json'])

  expect(await refused(['erase', 'u_2'])).toContain('cannot be undone')
  expect(await refused(['erase', 'u_2', '--yes'])).toContain('take them off first')
  await ok(['people', 'disable', 'u_2'])
  expect(await ok(['erase', 'u_2', '--yes'])).toContain('u_2 is erased')

  const audit = await ok(['audit'])
  expect(audit).toMatch(/u_1 → u_2 {2}u_2 on pay: none → read/)
  expect(audit).toContain('channel slack:C0123 starts work in pay')
  expect(audit).toMatch(/u_1 → u_2 {2}erased: 0 lines blanked/)
  expect(audit).not.toContain('Bea')
  expect(await ok(['audit', '--verify'])).toMatch(/All \d+ segments walk to the chain they say/)
  expect(await ok(['retention'])).toContain('Nothing has outlived transcripts.keep_days')

  run.child.kill('SIGTERM')
  expect(await run.exited).toBe(0)
})
