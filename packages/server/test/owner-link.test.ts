import { existsSync, readFileSync } from 'node:fs'
import { until } from '@tade/integrations-core/conformance'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { passkeysPath, setupPath } from '../src/desk.ts'
import { socketPath } from '../src/home.ts'
import { OWNER_LINK_MS } from '../src/owner-link.ts'
import { Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'

// A server whose address moved: the owner's passkey is held to the old name,
// and the desk writes the setup link only where there are none. An owner link
// asked of the server's own socket (`tade server owner-link`) makes another at
// the name it serves now, once, for fifteen minutes, and the old one is kept.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function openServer(
  home: string,
  link: { port: number; origin?: string },
  clock?: () => number,
) {
  const server = await Server.open({
    home,
    journal: { batch: { events: 64, ms: 1 } },
    link,
    ...(clock ? { clock } : {}),
  })
  running.push(server)
  return server
}

/** The person at the desk, its address `url`, with a passkey for the name `origin` (which a real authenticator is held to). */
class Person {
  readonly passkey = new SoftAuthenticator(-7)
  readonly url: string
  readonly origin: string
  constructor(url: string, origin: string) {
    this.url = url
    this.origin = origin
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  async post(path: string, body: unknown): Promise<{ status: number; json: any }> {
    const response = await fetch(new URL(path, this.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }

  /** Make a passkey with a link's secret: the page at `/setup#k=…`. */
  async makePasskey(setup: string): Promise<number> {
    const asked = await this.post('/v1/owner/passkey/options', { setup })
    if (asked.status !== 200) return asked.status
    expect(asked.json.options.rp.id).toBe(new URL(this.origin).hostname)
    const made = await this.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: this.passkey.make({
        challenge: asked.json.options.challenge,
        origin: this.origin,
        rpId: asked.json.options.rp.id,
      }),
    })
    return made.status
  }

  /** The device and the session the last sign-in got. */
  device: string | null = null
  token: string | null = null

  /** Sign a browser in at the desk with this passkey. */
  async signIn(): Promise<number> {
    const asked = await this.post('/v1/desk/passkey/options', {})
    if (asked.status !== 200) return asked.status
    this.passkey.counter++
    const done = await this.post('/v1/desk/passkey', {
      key: makeDeviceKey().publicKey,
      label: 'a browser',
      ceremony: asked.json.ceremony,
      assertion: this.passkey.prove({
        challenge: asked.json.options.challenge,
        origin: this.origin,
        rpId: asked.json.options.rpId,
        counter: this.passkey.counter,
      }),
    })
    if (done.status === 201) {
      this.device = done.json.device
      this.token = done.json.token
    }
    return done.status
  }

  /** The owner's passkey as Setup says it to a signed-in desk. */
  async ownerStep(): Promise<{ done: boolean; says: string }> {
    const response = await fetch(new URL('/v1/setup', this.url), {
      headers: { authorization: `Bearer ${this.token}` },
    })
    expect(response.status).toBe(200)
    const json = (await response.json()) as { wizard: { owner: { done: boolean; says: string } } }
    return json.wizard.owner
  }
}

const secretOf = (url: string) => /#k=(.+)$/.exec(url)![1] as string

describe('an owner link', () => {
  it('makes the owner another passkey at the name a moved server serves now, and keeps the old', async () => {
    const home = tmp('tade-server-owner-link-')
    const first = await openServer(home, { port: 0 })
    const port = first.port as number
    const before = new Person(`http://127.0.0.1:${port}`, `http://127.0.0.1:${port}`)
    const setup = secretOf(readFileSync(setupPath(home), 'utf8').trim())
    expect(await before.makePasskey(setup)).toBe(201)
    expect(await before.signIn()).toBe(201)
    expect(await before.ownerStep()).toEqual({ done: true, says: 'your passkey is made' })
    await first.close()
    running.splice(running.indexOf(first), 1)

    // The same server at another name: the owner has a passkey, so no setup link is written.
    const moved = `http://localhost:${port}`
    const server = await openServer(home, { port, origin: moved })
    expect(server.setupWaiting).toBeNull()
    expect(existsSync(setupPath(home))).toBe(false)
    // The browser signed in before the move is still a device of the owner's, and its
    // new session (`/v1/sessions`, by its own key) reads the wizard: step 1 is not done,
    // because a passkey held to 127.0.0.1 is no way in at localhost.
    const owner = new Person(`http://127.0.0.1:${port}`, moved)
    owner.token = server.linked!.sessionFor(before.device!).token
    expect(await owner.ownerStep()).toEqual({
      done: false,
      says: 'your passkeys are held to 127.0.0.1, not localhost: make one here with tade server owner-link, on the server',
    })

    const asked = await ask(socketPath(home), { op: 'owner-link' })
    expect(asked.url).toMatch(new RegExp(`^${moved}/setup#k=[A-Za-z0-9_-]{20,}$`))
    const secret = secretOf(String(asked.url))

    const after = new Person(`http://127.0.0.1:${port}`, moved)
    // A wrong secret is refused and spends nothing.
    expect((await after.post('/v1/owner/passkey', { setup: 'not-it' })).status).toBe(403)
    expect(await after.makePasskey(secret)).toBe(201)
    // Once: the same link again is refused.
    expect(await new Person(after.url, moved).makePasskey(secret)).toBe(403)
    expect(await after.signIn()).toBe(201)
    expect(await after.ownerStep()).toEqual({ done: true, says: 'your passkey is made' })

    const made = readFileSync(passkeysPath(home, 'u_1'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { kind: string; rpId?: string })
      .filter((line) => line.kind === 'made')
    expect(made.map((line) => line.rpId)).toEqual(['127.0.0.1', 'localhost'])
    // The desk answers without waiting for its journal line, so the line may land after the reply.
    await until('the new passkey journalled', async () =>
      (await server.journal.read({ types: ['web_proved'] })).some(
        (line) =>
          line.detail.what === 'the owner made another passkey, at localhost, with an owner link',
      ),
    )
  })

  it('holds fifteen minutes, gives way to a newer one, and is spent by a claim that fails', async () => {
    const home = tmp('tade-server-owner-link-')
    let now = Date.parse('2026-12-10T09:00:00.000Z')
    const server = await openServer(home, { port: 0 }, () => now)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url, url)
    const options = (setup: string) => person.post('/v1/owner/passkey/options', { setup })

    const one = await ask(socketPath(home), { op: 'owner-link' })
    expect(one.until).toBe(new Date(now + OWNER_LINK_MS).toISOString())
    const two = await ask(socketPath(home), { op: 'owner-link' })
    expect((await options(secretOf(String(one.url)))).status).toBe(403)
    expect((await options(secretOf(String(two.url)))).status).toBe(200)
    now += OWNER_LINK_MS
    expect((await options(secretOf(String(two.url)))).status).toBe(403)

    const three = secretOf(String((await ask(socketPath(home), { op: 'owner-link' })).url))
    // A claim with no ceremony behind it is refused, and the link is gone with it.
    expect((await person.post('/v1/owner/passkey', { setup: three })).status).toBe(409)
    expect((await options(three)).status).toBe(403)
  })

  it('is refused by a server that serves no desk', async () => {
    const home = tmp('tade-server-owner-link-')
    running.push(await Server.open({ home, journal: { batch: { events: 64, ms: 1 } } }))
    await expect(ask(socketPath(home), { op: 'owner-link' })).rejects.toThrow(/no desk/)
  })
})
