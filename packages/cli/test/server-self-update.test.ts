import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunResult } from '@tade/core'
import { makeDeviceKey } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import type { BoxedAgents } from '@tade/workbench/boxed'
import type { TadeLook } from '@tade/workbench/programs'
import { afterEach, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// ipax, 24 Dec: `tade_updates_run` refused on a Tade Server for want of a
// screen. A server now updates itself (`@tade/server`'s `self-update.ts`):
// from the desk's Settings › Updates and from its own Tade's tools, both
// through the server's one `SelfUpdate`. Real: the server, its desk's routes,
// a software passkey and the server's Tade; the install's command, the look at
// how Tade was installed and systemd are stand-ins that write down what they
// were asked, so nothing installs and nothing restarts.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

const COMMAND = "npm install --global --prefix='/opt/tade-server/node' tade-sh@latest"

function lookAt(version: string): TadeLook {
  return {
    version,
    from: 'install',
    where: '/opt/tade-server/node/lib/node_modules/tade-sh',
    branch: null,
    commit: null,
    install: null,
    newer: null,
    cannotTell: 'nobody has been asked what is current',
    update: { command: COMMAND },
  }
}

it('updates and restarts itself from the desk, and its own Tade reaches the same door', async () => {
  const home = tmp('tade-server-update-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-update-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    `orchestrator:\n  model: ${STAND_IN.provider}/${STAND_IN.model}\n`,
  )
  let version = '0.9.0'
  const ran: string[] = []
  const restarted: string[] = []
  let finish: (result: RunResult) => void = () => {}
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
    selfUpdate: {
      look: async () => lookAt(version),
      run: (command, onOutput) => {
        ran.push(command)
        onOutput('added 1 package in 3s\n')
        return new Promise((done) => {
          finish = done
        })
      },
      restarter: async () => async () => {
        restarted.push('server')
      },
      restartNode: async () => {
        restarted.push('node')
      },
      wait: async () => {},
    },
  })
  closing.push(() => server.close())
  const url = `http://127.0.0.1:${server.port}`

  // The owner's passkey, made with the setup link, and a desk signed in with it.
  const passkey = new SoftAuthenticator(-7)
  const post = async (path: string, body: unknown, token?: string): Promise<Answer> => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const ceremony = (options: any) => ({
    challenge: options.challenge as string,
    origin: url,
    rpId: (options.rp?.id ?? options.rpId) as string,
  })
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const made = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: made.json.ceremony,
    credential: passkey.make(ceremony(made.json.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  passkey.counter++
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.json.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.json.options), counter: passkey.counter }),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  const token = signed.json.token as string
  const read = async (): Promise<Answer> => {
    const response = await fetch(`${url}/v1/updates`, {
      headers: { authorization: `Bearer ${token}` },
    })
    return { status: response.status, json: await response.json() }
  }

  // Signed in nowhere, nothing.
  expect((await post('/v1/updates/update', {})).status).toBe(401)
  // The page: what runs, the one command, and nothing a restart would interrupt yet.
  const before = await read()
  expect(before.json).toMatchObject({
    version: '0.9.0',
    command: COMMAND,
    restart: { can: true },
    interrupts: [],
    running: null,
  })

  // The desk's Update: started at once, its output followed while it runs.
  const pressed = await post('/v1/updates/update', { shown: 0 }, token)
  expect(pressed.status).toBe(202)
  expect(ran).toEqual([COMMAND])
  expect((await read()).json.running.output).toContain('added 1 package')
  // A second press, from the desk or its Tade, is refused while it runs.
  expect((await post('/v1/updates/update', { shown: 0 }, token)).status).toBe(409)
  version = '0.9.1'
  finish({ code: 0, stdout: '', stderr: '', timedOut: false, missing: false })
  const ended = async () => {
    for (let i = 0; i < 200; i++) {
      if (restarted.length === 2) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('the restart was never asked for')
  }
  await ended()
  expect(restarted).toEqual(['node', 'server'])
  const last = (await read()).json.last
  expect(last).toMatchObject({ ok: true, from: '0.9.0', to: '0.9.1', command: COMMAND })

  // Its own Tade: `tade_updates_run` goes to the same door, on the owner's own words.
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  await tade.client.log.append({
    type: 'said',
    actor: tade.user,
    task: null,
    detail: { text: 'restart tade please' },
  })
  const tools = tade.heart.updateTools()
  // The same door as the desk's: its restart is already asked for, and a
  // process that asked is one systemd is about to stop, so a second is refused.
  await expect(tools.reload({ said: 'restart tade please' })).rejects.toThrow(
    'The server is starting again already.',
  )
  await expect(tools.run({ which: [], said: 'restart tade please' })).rejects.toThrow(
    'Nothing they have said asks for an update',
  )
  expect(restarted).toEqual(['node', 'server'])
  // Written down, and said to everyone in their conversation with their Tade.
  const lines = await tade.client.events({ types: ['server_updated', 'server_restarted'] })
  expect(lines.map((one) => one.type)).toEqual(['server_updated', 'server_restarted'])
}, 120_000)
