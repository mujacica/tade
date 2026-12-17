import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WAITING_GROUP_WORDS } from '@tade/core/waiting'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { waitingWordsModule } from '../src/desk.ts'
import { Server } from '../src/server.ts'

// What the server desk's Inbox reads beside the glance that only a server has:
// the nodes lost now (`/v1/nodes/lost`, for whoever manages it), and the words
// every surface heads its groups with (`/desk/waiting.js`, core's own), against
// a real server's desk routes.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close()
})

/** The owner, signed in with a software passkey at a server on loopback. */
async function signedIn() {
  const home = tmp('tade-server-desk-inbox-')
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  const url = `http://127.0.0.1:${server.port}`
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
  const post = async (path: string, body: unknown): Promise<any> =>
    (
      await fetch(new URL(path, url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    ).json()
  const passkey = new SoftAuthenticator(-7)
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const ceremony = (options: any) => ({
    challenge: options.challenge as string,
    origin: url,
    rpId: (options.rp?.id ?? options.rpId) as string,
  })
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const create = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: create.ceremony,
    credential: passkey.make(ceremony(create.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  passkey.counter++
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.options), counter: passkey.counter }),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  const token = signed.token as string
  expect(token).toBeTruthy()
  return { url, token }
}

describe('the server desk’s Inbox, for what only a server has', () => {
  it('lists the nodes lost now to a signed-in owner, and to nobody signed out', async () => {
    const { url, token } = await signedIn()
    const lost = async (as: string | null) => {
      const got = await fetch(`${url}/v1/nodes/lost`, {
        headers: as ? { authorization: `Bearer ${as}` } : {},
      })
      return { status: got.status, json: await got.json() }
    }
    // No node has gone silent: an answer, and an empty one, never a refusal the page draws as trouble.
    expect(await lost(token)).toEqual({ status: 200, json: { nodes: [] } })
    expect((await lost(null)).status).toBe(401)
  })

  it('heads its groups in core’s words, served whole as a module the page imports', async () => {
    const { url } = await signedIn()
    const got = await fetch(`${url}/desk/waiting.js`)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toMatch(/javascript/)
    expect(await got.text()).toBe(waitingWordsModule())
    const served = (await import(
      `data:text/javascript,${encodeURIComponent(waitingWordsModule())}`
    )) as { WAITING_GROUP_WORDS: typeof WAITING_GROUP_WORDS }
    expect(served.WAITING_GROUP_WORDS).toEqual(WAITING_GROUP_WORDS)
    expect(served.WAITING_GROUP_WORDS.asks).toBe('Needs you')
  })
})
