import { spawn as spawnChild } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { type AddressInfo, createServer as createNetServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type IPty, spawn as inTerminal } from '@lydell/node-pty'
import { digestOf, type PlainPage, type PlainPress, writeDevices } from '@tade/web'
import { afterEach, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'

// The window edge: an oauth server turned on after `tade app` opened still has
// its Connect door. The real window runs in a real pty, with a real away
// listener and authorization server; the machine's browser opener is a script
// that writes the address it was given, so no browser or model is reached.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const DEVICE = '00112233445566aa'
const SECRET = 'A'.repeat(43)
const CSRF = 'x'.repeat(43)
const COOKIE = `tade_away=${DEVICE}.${SECRET}`

let terminal: IPty | undefined
const closing: Array<() => Promise<unknown>> = []
const homes: string[] = []
afterEach(async () => {
  terminal?.kill('SIGKILL')
  terminal = undefined
  for (const home of homes.splice(0)) endDurableHost(home)
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, ok: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 30_000
  while (Date.now() < end) {
    if (await ok()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out waiting for ${what}`)
}

async function freePort(): Promise<number> {
  const server = createNetServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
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

async function tade(args: string[], home: string, env: NodeJS.ProcessEnv): Promise<void> {
  const child = spawnChild(process.execPath, [bin, ...args], { env: { ...env, TADE_HOME: home } })
  let err = ''
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  const code = await new Promise<number | null>((resolve) => child.on('close', resolve))
  if (code !== 0) throw new Error(`tade ${args.join(' ')} exited ${code}: ${err}`)
}

it.skipIf(process.platform === 'win32')(
  'Connect still has its door on an oauth server turned on after the window opened',
  async () => {
    const home = tmp('tade-app-connect-')
    homes.push(home)
    const repo = mkrepo()
    repo.commit('first')
    const fake = await fakeAuthorization()
    closing.push(() => fake.close())
    const standIn: StandIn = await startStandIn()
    closing.push(() => standIn.close())
    const piDir = join(home, 'pi')
    writeStandInModels(piDir, standIn.url)
    const port = await freePort()
    const opened = join(home, 'opened')
    const programs = join(home, 'bin')
    mkdirSync(programs)
    // Both names the machine's opener uses on the platforms this test runs.
    for (const name of ['open', 'xdg-open']) {
      const path = join(programs, name)
      writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${opened}'\n`)
      chmodSync(path, 0o755)
    }
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'projects:',
        '  app:',
        `    root: ${repo.root}`,
        'orchestrator:',
        `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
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
    await writeDevices(home, [
      {
        kind: 'paired',
        device: DEVICE,
        at: new Date().toISOString(),
        label: 'the phone',
        digest: digestOf(SECRET),
        host: `127.0.0.1:${port}`,
        csrf: CSRF,
        until: new Date(Date.now() + 86_400_000).toISOString(),
        from: '127.0.0.1',
      },
    ])
    const env = {
      ...process.env,
      TADE_HOME: home,
      HOME: home,
      PI_CODING_AGENT_DIR: piDir,
      ANTHROPIC_API_KEY: 'test-key',
      PATH: `${programs}:${process.env.PATH ?? ''}`,
      TERM: 'xterm-256color',
    }
    let screen = ''
    terminal = inTerminal(process.execPath, [bin, 'app'], { cols: 120, rows: 40, env })
    terminal.onData((data) => (screen += data))
    const exited = new Promise<number>((resolve) =>
      terminal!.onExit(({ exitCode }) => resolve(exitCode)),
    )
    const origin = `http://127.0.0.1:${port}`
    const readPage = async (): Promise<PlainPage | null> => {
      try {
        const read = await fetch(`${origin}/api/plain/extensions?at=servers`, {
          headers: { cookie: COOKIE },
        })
        return read.status === 200 ? ((await read.json()) as PlainPage) : null
      } catch {
        return null
      }
    }
    await until('the window’s away listener', async () => (await readPage()) !== null).catch(
      (err: unknown) => {
        throw new Error(`${String(err)}; the window showed ${screen.slice(-2_000)}`)
      },
    )

    // Off when the window opened, turned on through the terminal's own door.
    await tade(['mcp', 'enable', 'hosted'], home, env)
    let connect: PlainPress | undefined
    await until('the turned-on server offers Connect', async () => {
      const page = await readPage()
      const row = page?.parts.flatMap((part) => part.rows).find((one) => one.key === 'hosted')
      connect = row?.presses.find((one) => one.words === 'Connect')
      return connect !== undefined
    })
    if (!connect)
      throw new Error(`Connect was not offered; the window showed ${screen.slice(-500)}`)
    const answered = await fetch(`${origin}/api/act/connect`, {
      method: 'POST',
      headers: {
        cookie: COOKIE,
        origin,
        'content-type': 'application/json',
        'x-tade-csrf': CSRF,
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({
        machine: 'here',
        name: 'hosted',
        was: connect.was,
        key: 'appconnect00001',
        rev: 0,
      }),
    })
    expect(answered.status).toBe(200)
    expect(((await answered.json()) as { did?: boolean }).did).toBe(true)
    await until('the browser opener was given the authorization address', () => {
      return existsSync(opened) && readFileSync(opened, 'utf8').includes(`${fake.origin}/authorize`)
    })

    terminal.kill('SIGTERM')
    expect(await exited).toBe(0)
    terminal = undefined
  },
  120_000,
)
