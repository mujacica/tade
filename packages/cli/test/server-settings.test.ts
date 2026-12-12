import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '@tade/core'
import { makeDeviceKey } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import type { DeskGroup } from '@tade/server/settings'
import type { BoxedAgents } from '@tade/workbench/boxed'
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

// A Tade Server's desk Settings, written through its own Tade's one write: the
// held Tade's `heart.settings` (`server-tade.ts`, `holdSettings`), so a change
// made on the desk is made as one made at a window is — the file rewritten,
// the Tade using it, and `config_changed` written by `desk`. Real: the server,
// its journal, the desk's routes, a software passkey and the server's Tade;
// the model is the stand-in, and nothing here starts an agent.
// `packages/server/test/settings.test.ts` holds the routes and the passkey.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until<T>(what: string, check: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const found = await check()
    if (found !== null) return found
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

it('writes a desk change through the held Tade’s own Settings, as a window’s is written', async () => {
  const home = tmp('tade-server-settings-')
  const configPath = join(home, 'config.yaml')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-settings-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    configPath,
    [
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
      'boxes:',
      '  allow:',
      '    - github.com:443',
      '',
    ].join('\n'),
  )
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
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
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const press = (options: any) => {
    passkey.counter++
    return passkey.prove({ ...ceremony(options), counter: passkey.counter })
  }
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const made = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: made.json.ceremony,
    credential: passkey.make(ceremony(made.json.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.json.ceremony,
    assertion: press(asked.json.options),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  expect(signed.status).toBe(201)
  const token = signed.json.token as string
  const read = async (): Promise<Answer> => {
    const response = await fetch(`${url}/v1/settings`, {
      headers: { authorization: `Bearer ${token}` },
    })
    return { status: response.status, json: await response.json() }
  }
  const allow = (answer: Answer) =>
    (answer.json.groups as DeskGroup[])
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'boxes.allow')

  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())

  // Held: the desk reads its Tade's own rows, not the file beside it.
  const now = await read()
  expect(now.json).toMatchObject({ held: true, problem: null })
  expect(allow(now)).toMatchObject({ value: 'github.com:443' })

  const value = 'github.com:443 registry.npmjs.org:443'
  const challenge = await post('/v1/settings/challenge', { path: 'boxes.allow', value }, token)
  expect(challenge.status).toBe(200)
  const done = await post(
    '/v1/settings',
    {
      path: 'boxes.allow',
      value,
      ceremony: challenge.json.ceremony,
      assertion: press(challenge.json.options),
    },
    token,
  )
  // What its Tade's write said, in its words.
  expect(done).toMatchObject({ status: 200, json: { path: 'boxes.allow' } })
  expect(done.json.told).toMatch(/^Saved\./)
  // The file rewritten, its Tade using it, and the page reading it back.
  const after = await loadConfig(configPath)
  expect(after.ok && after.config.boxes.allow).toEqual(['github.com:443', 'registry.npmjs.org:443'])
  const row = tade.heart.settings
    .rows()
    .flatMap((group) => group.settings)
    .find((one) => one.path === 'boxes.allow')
  expect(row?.value).toBe(value)
  expect(allow(await read())?.value).toBe(value)
  // Written down as the window's write writes it, by the desk.
  const changed = await until('the change written down', async () => {
    const lines = await tade.client.events({ types: ['config_changed'] })
    return lines.find((one) => one.detail?.path === 'boxes.allow') ?? null
  })
  expect(changed.detail).toMatchObject({ path: 'boxes.allow', by: 'desk' })

  // What its Tade's write refuses is refused on the desk, and nothing is written.
  const bad = 'https://github.com'
  const again = await post('/v1/settings/challenge', { path: 'boxes.allow', value: bad }, token)
  const refused = await post(
    '/v1/settings',
    {
      path: 'boxes.allow',
      value: bad,
      ceremony: again.json.ceremony,
      assertion: press(again.json.options),
    },
    token,
  )
  expect(refused.status).toBe(422)
  const still = await loadConfig(configPath)
  expect(still.ok && still.config.boxes.allow).toEqual(['github.com:443', 'registry.npmjs.org:443'])
}, 120_000)
