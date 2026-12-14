import { readFileSync } from 'node:fs'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { passkeysPath, setupPath } from '../src/desk.ts'
import { Server } from '../src/server.ts'

// The desk for many people (design §7.1, §7.2, §8.4): every user has their own
// passkeys, an invitation is taken up once at `/join`, a person reads
// themselves at `/v1/me`, the owner and admins change who uses the server with
// their passkey for exactly that, and a device a link code enrols is whoever
// approved it. A software authenticator stands in for each person's.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function teamServer(): Promise<{ server: Server; url: string; home: string }> {
  const home = tmp('tade-server-people-')
  const server = await Server.open({
    home,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  await server.team.setMode(server.owner, 'team')
  return { server, url: `http://127.0.0.1:${server.port}`, home }
}

/** Somebody at the desk with a passkey of their own, signed in or not. */
class Person {
  readonly passkey = new SoftAuthenticator(-7)
  token: string | null = null
  device: string | null = null
  user: string | null = null
  /** The WebAuthn handle their passkey was made with, as the desk gave it. */
  handle: string | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const response = await fetch(new URL(path, this.url), {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }

  post(path: string, body: unknown = {}) {
    return this.call('POST', path, body)
  }

  // biome-ignore lint/suspicious/noExplicitAny: the options a desk sent
  assertion(asked: any, opts: { userHandle?: string } = {}) {
    this.passkey.counter++
    return this.passkey.prove(
      {
        challenge: asked.options.challenge,
        origin: this.url,
        rpId: asked.options.rpId,
        counter: this.passkey.counter,
      },
      opts.userHandle ? { userHandle: opts.userHandle } : {},
    )
  }

  async ownerPasskey(home: string): Promise<void> {
    const setup = /#k=(.+)$/.exec(readFileSync(setupPath(home), 'utf8').trim())![1]
    const asked = await this.post('/v1/owner/passkey/options', { setup })
    const made = await this.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: this.passkey.make({
        challenge: asked.json.options.challenge,
        origin: this.url,
        rpId: asked.json.options.rp.id,
      }),
      key: makeDeviceKey().publicKey,
      label: 'the owner’s browser',
    })
    expect(made.status).toBe(201)
    this.token = made.json.token
    this.user = made.json.user
  }

  /** Take an invitation up at `/join#i=…`: the status, and the user made. */
  async join(secret: string, said: { name?: string } = {}): Promise<number> {
    const asked = await this.post('/v1/join/passkey/options', { invite: secret })
    if (asked.status !== 200) return asked.status
    this.handle = asked.json.options.user.id
    const done = await this.post('/v1/join/passkey', {
      invite: secret,
      ceremony: asked.json.ceremony,
      credential: this.passkey.make({
        challenge: asked.json.options.challenge,
        origin: this.url,
        rpId: asked.json.options.rp.id,
      }),
      key: makeDeviceKey().publicKey,
      label: 'a browser',
      ...said,
    })
    if (done.status === 201) {
      this.token = done.json.token
      this.device = done.json.device
      this.user = done.json.user
    }
    return done.status
  }

  async signIn(): Promise<number> {
    this.token = null
    const asked = await this.post('/v1/desk/passkey/options')
    if (asked.status !== 200) return asked.status
    const done = await this.post('/v1/desk/passkey', {
      key: makeDeviceKey().publicKey,
      label: 'a browser',
      ceremony: asked.json.ceremony,
      assertion: this.assertion(asked.json, this.handle ? { userHandle: this.handle } : {}),
    })
    if (done.status === 201) {
      this.token = done.json.token
      this.user = done.json.user
    }
    return done.status
  }

  /** An act proved with the passkey for exactly it: `<path>/challenge`, then `<path>`. */
  async proved(path: string, body: Record<string, unknown>) {
    const asked = await this.post(`${path}/challenge`, body)
    if (asked.status !== 200) return asked
    return this.post(path, {
      ...body,
      ceremony: asked.json.ceremony,
      assertion: this.assertion(asked.json),
    })
  }
}

const secretOf = (url: string) => /#i=(.+)$/.exec(url)![1] as string

describe('the desk for many people', () => {
  it('takes an invitation up once: a user with a passkey and a signed-in browser', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.proved('/v1/people/invite', { role: 'member', name: 'Bea' })
    expect(invited.status).toBe(201)
    expect(invited.json.url).toMatch(new RegExp(`^${url}/join#i=ti_`))
    const secret = secretOf(invited.json.url)

    const bea = new Person(url)
    expect((await bea.post('/v1/join/look', { invite: secret })).json).toEqual({
      role: 'member',
      name: 'Bea',
    })
    expect(await bea.join(secret)).toBe(201)
    expect(bea.user).toBe('u_2')
    expect(server.users.users.find((one) => one.id === 'u_2')?.role).toBe('member')
    expect(readFileSync(passkeysPath(home, 'u_2'), 'utf8')).toContain('"handle"')
    expect(server.linked!.devicesOf('u_2').map((one) => one.label)).toEqual(['a browser'])

    // Spent: the same secret takes nobody up again.
    const again = new Person(url)
    expect(await again.join(secret)).toBe(404)
    expect((await again.post('/v1/join/look', { invite: secret })).status).toBe(404)

    // Bea signs in again with her own passkey, its handle hers, and reads herself.
    expect(await bea.signIn()).toBe(201)
    expect(bea.user).toBe('u_2')
    const me = await bea.call('GET', '/v1/me')
    expect(me.status).toBe(200)
    expect(me.json).toMatchObject({
      user: 'u_2',
      role: 'member',
      name: 'Bea',
      mode: 'team',
      may: { invite: false, manage: false, settings: false },
    })
    // A link code to say back on Slack, Linear or GitHub.
    const code = await bea.post('/v1/me/link-code')
    expect(code.status).toBe(200)
    expect(code.json.code).toMatch(/^[B-Z]{4}-[B-Z]{4}$/)
    expect(await server.team.redeem(code.json.code, 'slack:T1:U2')).toContain('linked to you')
    expect((await bea.call('GET', '/v1/me')).json.linked).toEqual(['slack:T1:U2'])

    // A member may not invite, nor see who uses the server.
    expect((await bea.post('/v1/people/invite/challenge', { role: 'member' })).status).toBe(403)
    expect((await bea.call('GET', '/v1/people')).status).toBe(403)
    // Nor change the server's settings.
    expect((await bea.post('/v1/settings/challenge', { path: 'x', value: 'y' })).status).toBe(403)
  })

  it('lets an admin invite a member, and a passkey of somebody taken off signs in nowhere', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const asAdmin = await owner.proved('/v1/people/invite', { role: 'admin' })
    const ada = new Person(url)
    expect(await ada.join(secretOf(asAdmin.json.url))).toBe(201)

    const invited = await ada.proved('/v1/people/invite', { role: 'member' })
    expect(invited.status).toBe(201)
    // Only the owner makes an admin, in the team's own words.
    const refused = await ada.proved('/v1/people/invite', { role: 'admin' })
    expect(refused.status).toBe(409)
    expect(refused.json.why).toBe('only the owner invites an admin')

    const max = new Person(url)
    expect(await max.join(secretOf(invited.json.url))).toBe(201)
    const people = await ada.call('GET', '/v1/people')
    expect(
      people.json.users.map((one: { id: string; role: string }) => `${one.id} ${one.role}`),
    ).toEqual(['u_1 owner', 'u_2 admin', 'u_3 member'])
    expect(JSON.stringify(people.json)).not.toContain('digest')

    expect((await ada.proved('/v1/people/disable', { user: max.user })).status).toBe(200)
    expect(server.team.user('u_3')).toBeNull()
    // Their session reads nothing, and their passkey signs in nowhere.
    expect((await max.call('GET', '/v1/me')).status).toBe(401)
    expect(await max.signIn()).toBe(403)
    // Put back, it does again.
    expect((await ada.proved('/v1/people/enable', { user: 'u_3' })).status).toBe(200)
    expect(await max.signIn()).toBe(201)
  })

  it('enrols a device a member approves as the member’s', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.proved('/v1/people/invite', { role: 'member' })
    const bea = new Person(url)
    expect(await bea.join(secretOf(invited.json.url))).toBe(201)

    const asked = await new Person(url).post('/v1/devices/link', {
      key: makeDeviceKey().publicKey,
      label: 'bea-laptop',
      kind: 'local',
    })
    expect(asked.status).toBe(201)
    const code = asked.json.user_code as string
    const challenge = await bea.post(`/v1/devices/link/${code}/challenge`)
    expect(challenge.status).toBe(200)
    const approved = await bea.post(`/v1/devices/link/${code}/approve`, {
      ceremony: challenge.json.ceremony,
      assertion: bea.assertion(challenge.json),
    })
    expect(approved.status).toBe(201)
    expect(server.linked!.devicesOf('u_2').map((one) => one.label)).toContain('bea-laptop')
    expect(server.linked!.devicesOf('u_1').map((one) => one.label)).not.toContain('bea-laptop')
  })

  it('serves the pages about people and their module', async () => {
    const { url } = await teamServer()
    for (const path of ['/join', '/you', '/people', '/desk/people-view.js']) {
      const response = await fetch(new URL(path, url))
      expect(response.status, path).toBe(200)
      await response.text()
    }
  })

  it('keeps the desk’s nav on a signed-in person’s own pages, each tab leaving for the desk at its view', async () => {
    const page = readFileSync(new URL('../src/desk/desk.js', import.meta.url), 'utf8')
    const source = page.slice(
      page.indexOf('function navAway('),
      page.indexOf('const page = location.pathname'),
    )
    const { searchOf } = await import('../src/desk/for-you.js')
    const navAway = new Function('searchOf', `${source}; return navAway`)(searchOf) as (
      nav: unknown,
      leave: (to: string) => void,
    ) => void
    const buttons = ['you', 'tasks', 'history'].map((view) => {
      const current: Record<string, string> = { 'aria-current': view === 'you' ? 'page' : 'false' }
      return {
        dataset: { view },
        current,
        setAttribute: (name: string, value: string) => {
          current[name] = value
        },
      }
    })
    const nav = {
      hidden: true,
      querySelectorAll: () => buttons,
      onclick: null as null | ((event: unknown) => void),
    }
    const left: string[] = []
    navAway(nav, (to) => left.push(to))
    expect(nav.hidden).toBe(false)
    expect(buttons.map((one) => one.current['aria-current'])).toEqual(['false', 'false', 'false'])
    for (const button of buttons) nav.onclick!({ target: button })
    nav.onclick!({ target: { dataset: {} } })
    expect(left).toEqual(['/', '/?v=tasks', '/?v=history'])
    // Shown on /you and /people for somebody signed in, and never at /join.
    expect(page).toContain("if (page !== '/join')")
    expect(page).toContain('navAway(nav, (to) => location.assign(to))')
  })

  it('takes nobody up while the server is personal', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.proved('/v1/people/invite', { role: 'member' })
    await server.team.setMode(server.owner, 'personal')
    expect(await new Person(url).join(secretOf(invited.json.url))).toBe(404)
  })
})
