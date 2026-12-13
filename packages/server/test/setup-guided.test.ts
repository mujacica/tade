import { writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// The guided Setup as `Setup` answers it over HTTP (`GET /v1/setup`'s
// `wizard` and `restart`), and the owner's restart from the desk: what waits
// on one is what changed since the server started, and the restart is asked of
// the unit only with the passkey pressed for it. The unit is a stand-in that
// writes down that it was asked: no real service is touched.

const PROVED = { ceremony: 'proved', assertion: {} }

// biome-ignore lint/suspicious/noExplicitAny: JSON answers, read field by field as the test reads them
type Loose = any

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

async function desk(given: Partial<SetupOptions> = {}, config = '') {
  const home = tmp('tade-setup-guided-')
  // The config the server starts with, before `Setup` reads it.
  if (config !== '') writeFileSync(join(home, 'config.yaml'), config)
  const lines: EventInput[] = []
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    append: async (line) => lines.push(line),
    signedIn: () => 'u_owner',
    challengeFor: () => ({ ceremony: 'proved', options: {} }),
    proveFor: async (ceremony, _assertion, act) =>
      ceremony === 'proved' ? null : `not approved for ${act}`,
    passkey: () => true,
    mode: () => 'personal',
    restart: {
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    },
    ...given,
  })
  const http = createServer((req, res) => {
    void setup.route(req, res, new URL(req.url ?? '/', 'http://desk')).then((answered) => {
      if (!answered) res.writeHead(404).end()
    })
  })
  open.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const call = async (
    path: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; json: Loose }> => {
    const answer = await fetch(`${url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: answer.status, json: await answer.json() }
  }
  return { home, lines, call }
}

describe('the guided Setup’s answer', () => {
  it('walks six steps, with nothing waiting on a restart before anything is kept', async () => {
    const { call } = await desk({ restartSelf: async () => null })
    const { status, json } = await call('/v1/setup')
    expect(status).toBe(200)
    expect(json.wizard.steps.map((one: { id: string }) => one.id)).toEqual([
      'node',
      'models',
      'github',
      'address',
      'apps',
      'extras',
    ])
    expect(json.wizard).toMatchObject({ next: 'models', ready: false })
    expect(json.mode).toBe('personal')
    expect(json.restart).toEqual({
      pending: [],
      can: false,
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    })
    expect(json.githubInstall).toBeNull()
  })

  it('asks how many nodes are linked, and gives the line that links this machine’s', async () => {
    let linked = 0
    const why =
      'the node on this machine is not linked to this server, so there is no box to sign in from'
    const { home, call } = await desk({
      restartSelf: async () => null,
      nodes: async () => ({ linked, why: linked > 0 ? null : why }),
    })
    const before = (await call('/v1/setup')).json.wizard
    expect(before.node).toEqual({
      linked: 0,
      run: `tade node link --local ${home} --home ${join(home, 'node')}`,
    })
    expect(before.steps[0]).toMatchObject({ id: 'node', done: false, failed: null })
    expect(before.next).toBe('node')
    // Asked again on every read: a node that links is ticked with nothing remembered.
    linked = 1
    expect((await call('/v1/setup')).json.wizard.steps[0]).toMatchObject({
      done: true,
      summary: '1 node linked',
    })
  })

  it('says what waits on a restart once a key is kept, and nothing for one the server started with', async () => {
    const { call } = await desk(
      { restartSelf: async () => null },
      'extensions:\n  jev:\n    key: FAKE-jev-started-with-0123\n',
    )
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
    const kept = await call('/v1/setup/sentry', {
      ...PROVED,
      values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
    })
    expect(kept.status).toBe(200)
    expect((await call('/v1/setup')).json.restart.pending).toEqual(['Error reports'])
    // Taken back, there is nothing to restart for.
    await call('/v1/setup/sentry', { ...PROVED, values: { 'sentry.dsn': '' } })
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
  })
})

describe('restarting from the desk', () => {
  it('asks the unit with the owner’s passkey pressed for exactly it', async () => {
    let asked = 0
    const { call } = await desk({
      restartSelf: async () => async () => {
        asked++
      },
    })
    expect((await call('/v1/setup')).json.restart.can).toBe(true)
    expect((await call('/v1/setup/restart/challenge', {})).status).toBe(200)
    expect((await call('/v1/setup/restart', { ceremony: 'other', assertion: {} })).status).toBe(403)
    expect(asked).toBe(0)
    const done = await call('/v1/setup/restart', PROVED)
    expect(done).toEqual({ status: 202, json: { restarting: true } })
    expect(asked).toBe(1)
  })

  it('says the command where nothing here would restart it, and systemd’s words where it refused', async () => {
    const none = await desk({ restartSelf: async () => null })
    expect(await none.call('/v1/setup/restart', PROVED)).toEqual({
      status: 409,
      json: {
        why: 'To use it now, start the server again, as root on its machine: systemctl restart x',
      },
    })
    const refused = await desk({
      restartSelf: async () => async () => {
        throw new Error('systemd would not restart tade-server.service: Access denied')
      },
    })
    expect(await refused.call('/v1/setup/restart', PROVED)).toEqual({
      status: 502,
      json: { why: 'systemd would not restart tade-server.service: Access denied' },
    })
  })
})
