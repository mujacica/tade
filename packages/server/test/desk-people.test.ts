import { readFileSync } from 'node:fs'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { passkeysPath, setupPath } from '../src/desk.ts'
import { ownKeys, ownSignIns } from '../src/desk-people.ts'
import { keysPath, keyVariable, writeNodeKey } from '../src/node-keys.ts'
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

async function teamServer(
  opts: { nodeHome?: string } = {},
): Promise<{ server: Server; url: string; home: string }> {
  const home = tmp('tade-server-people-')
  const server = await Server.open({
    home,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0, ...(opts.nodeHome ? { setup: { nodeHome: opts.nodeHome } } : {}) },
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

  /** An act of the signed-in session: no change asks for the passkey again (the two doors). */
  act(path: string, body: Record<string, unknown>) {
    return this.post(path, body)
  }
}

const secretOf = (url: string) => /#i=(.+)$/.exec(url)![1] as string

describe('the desk for many people', () => {
  it('takes an invitation up once: a user with a passkey and a signed-in browser', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.act('/v1/people/invite', { role: 'member', name: 'Bea' })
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
    expect((await bea.act('/v1/people/invite', { role: 'member' })).status).toBe(403)
    expect((await bea.call('GET', '/v1/people')).status).toBe(403)
    // Nor change the server's settings.
    expect((await bea.act('/v1/settings', { path: 'x', value: 'y' })).status).toBe(403)
  })

  it('lets an admin invite a member, and a passkey of somebody taken off signs in nowhere', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const asAdmin = await owner.act('/v1/people/invite', { role: 'admin' })
    const ada = new Person(url)
    expect(await ada.join(secretOf(asAdmin.json.url))).toBe(201)

    const invited = await ada.act('/v1/people/invite', { role: 'member' })
    expect(invited.status).toBe(201)
    // Only the owner makes an admin, in the team's own words.
    const refused = await ada.act('/v1/people/invite', { role: 'admin' })
    expect(refused.status).toBe(409)
    expect(refused.json.why).toBe('only the owner invites an admin')

    const max = new Person(url)
    expect(await max.join(secretOf(invited.json.url))).toBe(201)
    const people = await ada.call('GET', '/v1/people')
    expect(
      people.json.users.map((one: { id: string; role: string }) => `${one.id} ${one.role}`),
    ).toEqual(['u_1 owner', 'u_2 admin', 'u_3 member'])
    expect(JSON.stringify(people.json)).not.toContain('digest')

    expect((await ada.act('/v1/people/disable', { user: max.user })).status).toBe(200)
    expect(server.team.user('u_3')).toBeNull()
    // Their session reads nothing, and their passkey signs in nowhere.
    expect((await max.call('GET', '/v1/me')).status).toBe(401)
    expect(await max.signIn()).toBe(403)
    // Put back, it does again.
    expect((await ada.act('/v1/people/enable', { user: 'u_3' })).status).toBe(200)
    expect(await max.signIn()).toBe(201)
  })

  it('enrols a device a member approves as the member’s', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.act('/v1/people/invite', { role: 'member' })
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
    for (const path of [
      '/join',
      '/you',
      '/people',
      '/desk/people-view.js',
      '/desk/sign-in-view.js',
    ]) {
      const response = await fetch(new URL(path, url))
      expect(response.status, path).toBe(200)
      await response.text()
    }
    // Found from the desk's side nav, not only by typing the address: You for everybody,
    // People shown to whoever may see it.
    const desk = await (await fetch(new URL('/', url))).text()
    const nav = /<nav id="nav"[\s\S]*?<\/nav>/.exec(desk)?.[0]
    expect(nav).toContain('data-view="me"')
    expect(nav).toContain('data-view="people" hidden')
    // Setup is shown only to whoever may set the server up, once `/v1/me` says so: a member
    // keeps their own key on You, and a viewer nothing.
    expect(nav).toContain('data-view="setup" hidden')
    const sheet = /<dialog id="more"[\s\S]*?<\/dialog>/.exec(desk)?.[0] ?? ''
    expect(sheet).toContain('data-more="setup" hidden')
    // More holds one You, the same press as the sidebar's.
    expect(sheet.match(/>You</g)).toHaveLength(1)
    expect(sheet).not.toContain('href="/you"')
    const script = await (await fetch(new URL('/desk/desk.js', url))).text()
    expect(script).toMatch(
      /'\[data-view="setup"\], \[data-more="setup"\]'\)\)\s*at\.hidden = who\?\.may\?\.settings !== true/,
    )
    // A desk's modules are served by name, the words People and You are drawn in among them.
    expect((await fetch(new URL('/desk/people.js', url))).status).toBe(200)
  })

  it('lists in the history only the finished tasks of projects the person may see', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.act('/v1/people/invite', { role: 'member', name: 'Bea' })
    const bea = new Person(url)
    expect(await bea.join(secretOf(invited.json.url))).toBe(201)
    const cal = new Person(url)
    const more = await owner.act('/v1/people/invite', { role: 'member', name: 'Cal' })
    expect(await cal.join(secretOf(more.json.url))).toBe(201)
    // pay is restricted to Cal; web is everybody's by their role.
    await server.team.grant(server.owner, 'pay', cal.user!, 'start')
    await server.journal.append({ type: 'task_done', task: 'pay/fix-refunds', detail: {} })
    await server.journal.append({ type: 'task_done', task: 'web/login-page', detail: {} })
    const tasks = async (who: Person) =>
      ((await who.call('GET', '/v1/history')).json?.finished ?? []).map(
        (one: { task: string }) => one.task,
      )
    // Written in a batch: read once the owner sees both.
    for (let at = 0; at < 100 && (await tasks(owner)).length < 2; at++)
      await new Promise((done) => setTimeout(done, 20))
    expect(await tasks(owner)).toEqual(['web/login-page', 'pay/fix-refunds'])
    expect(await tasks(bea)).toEqual(['web/login-page'])
    expect(await tasks(cal)).toEqual(['web/login-page', 'pay/fix-refunds'])
  })

  it('takes nobody up while the server is personal', async () => {
    const { server, url, home } = await teamServer()
    const owner = new Person(url)
    await owner.ownerPasskey(home)
    const invited = await owner.act('/v1/people/invite', { role: 'member' })
    await server.team.setMode(server.owner, 'personal')
    expect(await new Person(url).join(secretOf(invited.json.url))).toBe(404)
  })
})

/** An owner signed in, and a member and an admin who joined, on a team's server. */
async function threeOf(opts: { nodeHome?: string } = {}) {
  const { server, url, home } = await teamServer(opts)
  const owner = new Person(url)
  await owner.ownerPasskey(home)
  const admin = new Person(url)
  expect(
    await admin.join(
      secretOf((await owner.act('/v1/people/invite', { role: 'admin', name: 'Ada' })).json.url),
    ),
  ).toBe(201)
  const member = new Person(url)
  expect(
    await member.join(
      secretOf(
        (await owner.act('/v1/people/invite', { role: 'member', name: 'Mia Kovač' })).json.url,
      ),
    ),
  ).toBe(201)
  return { server, url, owner, admin, member }
}

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
const whoIn = (people: any, id: string) =>
  people.json.users.find((one: { id: string }) => one.id === id)

describe('People and You in the frame (the Server spike’s piece 5)', () => {
  it('gives admin and takes it away, by the owner alone, and says why in the rule’s words', async () => {
    const { server, owner, admin, member } = await threeOf()
    // The owner may set any role on anybody but themselves.
    const seen = await owner.call('GET', '/v1/people')
    expect(whoIn(seen, 'u_1').roles).toEqual([])
    expect(whoIn(seen, 'u_3').roles).toEqual([
      { role: 'viewer', refused: null },
      { role: 'member', refused: null },
      { role: 'admin', refused: null },
    ])
    expect(seen.json.invites).toEqual(['admin', 'member', 'viewer'])

    // An admin is offered member and viewer, and admin refused in `setRole`'s words;
    // another admin, nothing; and may invite no admin.
    const asAdmin = await admin.call('GET', '/v1/people')
    expect(whoIn(asAdmin, 'u_3').roles).toEqual([
      { role: 'viewer', refused: null },
      { role: 'member', refused: null },
      { role: 'admin', refused: 'only the owner makes an admin' },
    ])
    expect(asAdmin.json.invites).toEqual(['member', 'viewer'])
    expect(whoIn(asAdmin, 'u_1').locked).toBe('the owner is nobody’s to change')
    expect(whoIn(asAdmin, 'u_2').locked).toBe('nobody takes themselves off')

    // Given: Mia is an admin, and may now see who uses the server.
    expect((await member.call('GET', '/v1/people')).status).toBe(403)
    expect((await owner.act('/v1/people/role', { user: 'u_3', role: 'admin' })).status).toBe(200)
    expect(server.team.user('u_3')?.role).toBe('admin')
    expect((await member.call('GET', '/v1/me')).json.may).toMatchObject({
      manage: true,
      invite: true,
    })
    expect((await member.call('GET', '/v1/people')).status).toBe(200)
    // An admin may not take it from another admin…
    const refused = await admin.act('/v1/people/role', { user: 'u_3', role: 'member' })
    expect(refused.status).toBe(409)
    expect(refused.json.why).toBe('only the owner changes an admin')
    // …and the owner may.
    expect((await owner.act('/v1/people/role', { user: 'u_3', role: 'member' })).status).toBe(200)
    expect(server.team.user('u_3')?.role).toBe('member')
    expect((await member.call('GET', '/v1/people')).status).toBe(403)
  })

  it('reads each person’s devices, their seat by name and never its key, and their Tade', async () => {
    const nodeHome = tmp('tade-people-node-')
    const { url, owner, admin, member } = await threeOf({ nodeHome })
    writeNodeKey(keysPath(nodeHome), 'subscription', 'sk-ant-oat01-ownersownersownersowners')
    writeNodeKey(keysPath(nodeHome), 'subscription:u_3', 'sk-ant-oat01-miasmiasmiasmiasmiasmias')
    writeNodeKey(keysPath(nodeHome), 'anthropic', 'sk-ant-api03-teamteamteamteamteamteam')

    const people = await owner.call('GET', '/v1/people')
    expect(JSON.stringify(people.json)).not.toMatch(/sk-ant|"key"/)
    expect(whoIn(people, 'u_1').seat).toEqual({
      kept: ['Claude subscription', 'Anthropic API key'],
      said: 'the server’s own',
      unread: null,
    })
    expect(whoIn(people, 'u_3').seat).toEqual({
      kept: ['Claude subscription'],
      said: 'their own, used only for work they ask for',
      unread: null,
    })
    expect(whoIn(people, 'u_2').seat.said).toBe(
      'none of their own: their work uses the server’s keys, and never the owner’s subscription',
    )
    expect(whoIn(people, 'u_3').devices).toEqual([
      expect.objectContaining({ label: 'a browser', kind: 'browser', revoked: false }),
    ])
    expect(whoIn(people, 'u_3').devices[0].login).toMatch(/^\d{4}-/)
    // No Tade runs in this test's server, and nothing here starts one again.
    expect(whoIn(people, 'u_3').tade).toEqual({
      running: false,
      again: 'nothing here starts a Tade again',
    })
    expect(whoIn(people, 'u_1').tade.again).toBe(
      'the owner’s Tade is the server’s own: it starts again with the server',
    )

    // You: your own seat, Tade and reach, read by anybody signed in.
    const me = await member.call('GET', '/v1/me')
    expect(me.json.seat.kept).toEqual(['Claude subscription'])
    // …said to them, where People says it about them.
    expect(me.json.seat.said).toBe('your own, used only for work you ask for')
    expect((await admin.call('GET', '/v1/me')).json.seat.said).toBe(
      'none of your own: your work uses the server’s keys, and never the owner’s subscription',
    )
    // The keys a member may keep as their own, on You rather than in Setup.
    expect(me.json.keys.map((one: { route: string }) => one.route)).toEqual([
      'anthropic',
      'openrouter',
      'openai',
      'subscription',
    ])
    // …and the subscriptions they may sign in to in a box, theirs alone, on You too.
    expect(me.json.signIns).toEqual([
      { account: 'claude', title: 'Claude', kept: true },
      { account: 'chatgpt', title: 'ChatGPT', kept: false },
    ])
    expect(me.json.tade.running).toBe(false)
    expect(me.json.asked).toEqual([])
    expect(Array.isArray(me.json.reach)).toBe(true)
    void admin
    void url
  })

  it('says nothing of seats where the server knows no node on its machine', async () => {
    const { owner } = await threeOf()
    expect(whoIn(await owner.call('GET', '/v1/people'), 'u_3').seat.unread).toMatch(/no node/)
  })

  it('asks somebody to link rather than making them a code, and their own code answers it', async () => {
    const { server, owner, admin, member } = await threeOf()
    // Nobody is asked for the owner, nor for themselves.
    expect((await admin.act('/v1/people/link-ask', { user: 'u_1' })).status).toBe(403)
    expect((await member.act('/v1/people/link-ask', { user: 'u_3' })).json.why).toBe(
      'take a link code yourself, on You',
    )
    const asked = await admin.act('/v1/people/link-ask', { user: 'u_3' })
    expect(asked.status).toBe(200)
    expect(JSON.stringify(asked.json)).not.toMatch(/[B-Z]{4}-[B-Z]{4}/)
    expect(whoIn(await owner.call('GET', '/v1/people'), 'u_3').asked).toBe(true)
    expect((await member.call('GET', '/v1/me')).json.asked).toEqual([
      { by: 'Ada', at: expect.any(String) },
    ])
    // She takes a code of her own, and says it: the ask is answered.
    const code = await member.post('/v1/me/link-code')
    expect((await member.call('GET', '/v1/me')).json.asked).toEqual([])
    await server.team.redeem(code.json.code, 'slack:T1:U3')

    // An admin takes the account off her, in the confirm sheet's words.
    expect(
      (await owner.act('/v1/people/unlink', { user: 'u_3', identity: 'slack:T1:U9' })).status,
    ).toBe(404)
    const unlinked = await admin.act('/v1/people/unlink', { user: 'u_3', identity: 'slack:T1:U3' })
    expect(unlinked.status).toBe(200)
    expect(server.team.user('u_3')?.linked ?? []).toEqual([])
  })

  it('revokes somebody else’s device for whoever may change them, and nobody else’s', async () => {
    const { server, owner, admin, member } = await threeOf()
    const mias = server.linked!.devicesOf('u_3')[0]!.id
    const owners = server.linked!.devicesOf('u_1')[0]!.id
    // A member may not; an admin may not touch the owner's.
    expect((await member.act('/v1/people/revoke', { user: 'u_2', device: owners })).status).toBe(
      403,
    )
    const refused = await admin.act('/v1/people/revoke', { user: 'u_1', device: owners })
    expect(refused.json.why).toBe('the owner is nobody’s to change')
    // A device must be that person's.
    expect((await admin.act('/v1/people/revoke', { user: 'u_3', device: owners })).status).toBe(404)
    expect((await admin.act('/v1/people/revoke', { user: 'u_3', device: mias })).status).toBe(200)
    expect(server.linked!.devicesOf('u_3')[0]!.revoked).toBe(true)
    // Her session goes with it.
    expect((await member.call('GET', '/v1/me')).status).toBe(401)
    expect(server.linked!.devicesOf('u_1')[0]!.revoked).toBe(false)
    void owner
  })

  it('starts somebody’s Tade again through whatever holds the Tades, for them or whoever may change them', async () => {
    const { server, owner, admin, member } = await threeOf()
    const again: string[] = []
    const unheld = server.holdTades(async (user) => {
      again.push(user)
    })
    // Their own, by themselves.
    expect((await member.act('/v1/people/tade', { user: 'u_3' })).status).toBe(200)
    // Another's, by whoever may change them, and never the owner's.
    expect((await member.act('/v1/people/tade', { user: 'u_2' })).json.why).toBe(
      'a member may not change who uses the server',
    )
    expect((await admin.act('/v1/people/tade', { user: 'u_3' })).status).toBe(200)
    expect((await owner.act('/v1/people/tade', { user: 'u_1' })).status).toBe(409)
    expect(again).toEqual(['u_3', 'u_3'])
    // What would not start is said.
    unheld()
    server.holdTades(async () => {
      throw new Error('pi would not start')
    })
    const failed = await admin.act('/v1/people/tade', { user: 'u_3' })
    expect(failed.status).toBe(409)
    expect(failed.json.why).toBe('it did not start again: pi would not start')
    // Somebody taken off has no Tade to start.
    await owner.act('/v1/people/disable', { user: 'u_3' })
    expect((await owner.act('/v1/people/tade', { user: 'u_3' })).json.why).toBe(
      'they do not use the server now',
    )
  })
})

describe('the keys somebody keeps as their own from You', () => {
  const kept = new Set<string>()

  it('are offered to a member or an admin on a team’s server with a node here', () => {
    expect(ownKeys(kept, { role: 'member' }, 'team').map((one) => one.route)).toEqual([
      'anthropic',
      'openrouter',
      'openai',
      'subscription',
    ])
    expect(ownKeys(kept, { role: 'admin' }, 'team')[0]).toEqual({
      route: 'anthropic',
      title: 'Anthropic API key',
    })
  })

  it('are offered to nobody else: the owner keeps the server’s own in Setup, a viewer nothing', () => {
    expect(ownKeys(kept, { role: 'owner' }, 'team')).toEqual([])
    expect(ownKeys(kept, { role: 'viewer' }, 'team')).toEqual([])
    expect(ownKeys(kept, { role: 'member' }, 'personal')).toEqual([])
    expect(ownKeys(null, { role: 'member' }, 'team')).toEqual([])
  })
})

describe('the subscriptions somebody signs in to from You', () => {
  const kept = new Set([keyVariable('subscription'), keyVariable('subscription.openai:u_3')])

  it('are offered to whoever may start work, each said kept where the node keeps theirs', () => {
    expect(ownSignIns(kept, { id: 'u_3', role: 'member' }, 'team')).toEqual([
      { account: 'claude', title: 'Claude', kept: false },
      { account: 'chatgpt', title: 'ChatGPT', kept: true },
    ])
    expect(ownSignIns(kept, { id: 'u_2', role: 'admin' }, 'team').map((one) => one.kept)).toEqual([
      false,
      false,
    ])
    // The owner's is the server's own, on a team's server and on a personal one.
    for (const mode of ['team', 'personal'] as const)
      expect(ownSignIns(kept, { id: 'u_1', role: 'owner' }, mode).map((one) => one.kept)).toEqual([
        true,
        false,
      ])
  })

  it('are offered to nobody the sign-in route refuses: a viewer, anybody but the owner while personal, and with no node here', () => {
    expect(ownSignIns(kept, { id: 'u_4', role: 'viewer' }, 'team')).toEqual([])
    expect(ownSignIns(kept, { id: 'u_3', role: 'member' }, 'personal')).toEqual([])
    expect(ownSignIns(null, { id: 'u_1', role: 'owner' }, 'team')).toEqual([])
  })

  it('are begun, followed and finished by one module, which Setup and You both draw', () => {
    const desk = (name: string) =>
      readFileSync(new URL(`../src/desk/${name}`, import.meta.url), 'utf8')
    const shared = desk('sign-in-view.js')
    for (const route of ['/v1/setup/models/sign-in', '/sign-in/state', '/sign-in/code'])
      expect(shared).toContain(route)
    for (const view of ['setup-view.js', 'people-view.js']) {
      expect(desk(view), view).toMatch(
        /import \{[^}]*\bsignInFlow\b[^}]*\} from '\/desk\/sign-in-view\.js'/,
      )
      // Not a copy of its own: no sign-in route, countdown or stage list but the shared one's.
      expect(desk(view), view).not.toMatch(/models\/sign-in|waitsSaid|signInStages/)
    }
  })
})
