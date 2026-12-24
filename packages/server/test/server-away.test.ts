import { sessionProof } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { awayScreensStyle } from '../src/desk.ts'
import { awayAt, awayListener, Server } from '../src/server.ts'

// **Away at a Tade Server's own address** (Amir, 23 Dec: Away replaces the
// desk at `/`): a user's Tade hands the server its Away (`holdAway`), the
// server routes Away's paths to the one whose session asks, and the door it is
// handed (`awayDoor`) is the server's own sessions — minted by the checks
// `/v1/sessions` asks, theirs alone, ended by a revoke at the next request.

let server: Server | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

async function opened(awayTimeoutMs?: number): Promise<Server> {
  server = await Server.open({
    home: tmp('tade-server-away-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0, ...(awayTimeoutMs === undefined ? {} : { awayTimeoutMs }) },
  })
  return server
}

const base = (one: Server) => one.linked?.originNow ?? ''

async function owned(one: Server, user = one.owner) {
  const device = await one.linked!.enrol(user, {
    key: makeDeviceKey().publicKey,
    label: 'Amir’s laptop browser',
    kind: 'local',
  })
  return one.linked!.sessionFor(device.id).token
}

const cookieFor = async (one: Server, user = one.owner) => `tade_session=${await owned(one, user)}`

describe('Away’s paths on a server', () => {
  it('are its page, files and its own api — never the server’s api, the desk’s or its old pages', () => {
    for (const path of ['/', '/sw.js', '/next', '/draw/', '/assets/next/boot.js', '/api/snapshot'])
      expect(awayAt(path), path).toBe(true)
    for (const path of [
      '/api/v1/tasks',
      '/v1/me',
      // The server's own sign-in: one way in.
      '/pair',
      '/desk/desk.js',
      '/setup',
      '/people',
      '/hooks/github',
      '/mcp',
    ])
      expect(awayAt(path), path).toBe(false)
  })

  it('go to the desk while no Tade serves an Away, and to the asking user’s once one does', async () => {
    const one = await opened()
    // Nothing holds it: the desk's own page answers `/`, as before.
    const before = await fetch(`${base(one)}/`)
    expect(before.status).toBe(200)
    expect(await before.text()).toContain('desk')

    const asked: string[] = []
    const unheld = one.holdAway(one.owner, async (req, res) => {
      asked.push(req.url ?? '')
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('away')
    })
    const page = await fetch(`${base(one)}/`)
    expect(await page.text()).toBe('away')
    expect((await fetch(`${base(one)}/api/snapshot`)).status).toBe(200)
    // The server's own API and the desk's routes are theirs still.
    expect(await (await fetch(`${base(one)}/v1/me`)).text()).not.toBe('away')
    expect(asked).toEqual(['/', '/api/snapshot'])

    unheld()
    expect(await (await fetch(`${base(one)}/`)).text()).not.toBe('away')
  })
})

describe('Away when the held Tade is down', () => {
  it('answers a throw with a plain unavailable response, and keeps the server up', async () => {
    const one = await opened(25)
    const cookie = await cookieFor(one)
    one.holdAway(one.owner, async () => {
      throw new Error('the held Tade threw')
    })
    const response = await fetch(`${base(one)}/`, {
      headers: { cookie },
      signal: AbortSignal.timeout(2_000),
    })
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toContain('text/plain')
    expect(await response.text()).toContain('unavailable')
    expect((await fetch(`${base(one)}/v1/me`)).status).toBe(401)
    await expect
      .poll(async () =>
        (await one.journal.read({ types: ['warning'] })).some(
          (one) => one.detail.message === "Away's held Tade failed: Error: the held Tade threw",
        ),
      )
      .toBe(true)
  })

  it('passes through the held Tade’s own error answer', async () => {
    const one = await opened(25)
    const cookie = await cookieFor(one)
    one.holdAway(one.owner, async (_req, res) => {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('the held Tade failed')
    })
    const response = await fetch(`${base(one)}/`, {
      headers: { cookie },
      signal: AbortSignal.timeout(2_000),
    })
    expect(response.status).toBe(500)
    expect(await response.text()).toBe('the held Tade failed')
  })

  it('answers unavailable when the held Tade hangs past the deadline', async () => {
    const one = await opened(25)
    const cookie = await cookieFor(one)
    one.holdAway(one.owner, () => new Promise<void>(() => {}))
    const response = await fetch(`${base(one)}/`, {
      headers: { cookie },
      signal: AbortSignal.timeout(2_000),
    })
    expect(response.status).toBe(503)
    expect(await response.text()).toContain('unavailable')
    await expect
      .poll(async () =>
        (await one.journal.read({ types: ['warning'] })).some(
          (one) => one.detail.message === "Away's held Tade did not answer within 25ms",
        ),
      )
      .toBe(true)
  })

  it('answers unavailable to a signed-in user whose Tade was released', async () => {
    const one = await opened(25)
    const cookie = await cookieFor(one)
    const unheld = one.holdAway(one.owner, async (_req, res) => {
      res.end('away')
    })
    unheld()
    const response = await fetch(`${base(one)}/`, {
      headers: { cookie },
      signal: AbortSignal.timeout(2_000),
    })
    expect(response.status).toBe(503)
    expect(await response.text()).toContain('unavailable')
  })

  it('serves only the owner’s shell to a member whose Tade let go, then refuses their data', async () => {
    const one = await opened(25)
    await one.team.setMode(one.owner, 'team')
    const invited = await one.team.invite(one.owner, { role: 'member', name: 'Mia' })
    const member = await one.team.accept(invited.secret, { name: 'Mia' })
    const cookie = await cookieFor(one, member.id)
    const unheld = one.holdAway(member.id, async (_req, res) => {
      res.end('member data')
    })
    expect(await (await fetch(`${base(one)}/api/snapshot`, { headers: { cookie } })).text()).toBe(
      'member data',
    )
    unheld()

    const ownerAsked: string[] = []
    one.holdAway(one.owner, async (req, res) => {
      ownerAsked.push(req.url ?? '')
      res.end(req.url === '/' ? 'owner shell' : 'owner data')
    })
    const shell = await fetch(`${base(one)}/`, { headers: { cookie } })
    expect(shell.status).toBe(200)
    expect(await shell.text()).toBe('owner shell')
    const data = await fetch(`${base(one)}/api/snapshot`, {
      headers: { cookie },
      signal: AbortSignal.timeout(2_000),
    })
    expect(data.status).toBe(503)
    expect(await data.text()).toContain('unavailable')
    expect(ownerAsked).toEqual(['/'])
  })
})

describe('the door a server hands its Away', () => {
  async function linkedBrowser(one: Server, user: string, kind: 'browser' | 'local' = 'browser') {
    const key = makeDeviceKey()
    const device = await one.linked!.enrol(user, {
      key: key.publicKey,
      label: 'Amir’s phone',
      kind,
    })
    const proof = async () => {
      const asked = await fetch(`${base(one)}/v1/sessions/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ device: device.id }),
      })
      const { nonce } = (await asked.json()) as { nonce: string }
      return {
        device: device.id,
        nonce,
        signature: signWith(key.privateKey, sessionProof(base(one), device.id, nonce)),
      }
    }
    return { device, proof }
  }

  it('mints only from a fresh signed proof of the user’s own device, and lasts the passkey login', async () => {
    const one = await opened()
    const door = one.awayDoor(one.owner)
    expect(door).not.toBeNull()
    if (door === null) return
    expect(door.origin).toBe(base(one))
    const phone = await linkedBrowser(one, one.owner)
    // No passkey login yet: a browser's key alone mints nothing.
    const refused = await door.door.mint(await phone.proof(), door.origin)
    expect(refused).toEqual({ refused: 'login_lapsed', status: 401 })
  })

  it('answers who a session is, theirs alone, and nothing once its device is revoked', async () => {
    const one = await opened()
    const door = one.awayDoor(one.owner)
    if (door === null) throw new Error('no door')
    // A device whose key needs no passkey login, so a session holds without one.
    const phone = await linkedBrowser(one, one.owner, 'local')
    const { token, until } = one.linked!.sessionFor(phone.device.id)
    const held = door.door.sessionOf(token)
    expect(held?.device).toMatchObject({ id: phone.device.id, kind: 'local', revoked: false })
    expect(held?.until).toBe(Date.parse(until))
    expect(door.devices().map((d) => d.id)).toEqual([phone.device.id])
    // Somebody else's door never answers for it.
    expect(one.awayDoor('u_someone')?.door.sessionOf(token)).toBeNull()

    await one.linked!.revoke(phone.device.id)
    expect(door.door.sessionOf(token)).toBeNull()
    expect(door.devices()).toEqual([])
  })

  it('refuses a node, and a device that is not theirs, before a nonce is spent', async () => {
    const one = await opened()
    const door = one.awayDoor(one.owner)
    if (door === null) throw new Error('no door')
    const node = await one.linked!.enrol(one.owner, {
      key: makeDeviceKey().publicKey,
      label: 'box',
      kind: 'node',
    })
    expect(
      await door.door.mint({ device: node.id, nonce: 'n', signature: 's' }, door.origin),
    ).toEqual({
      refused: 'device',
      status: 404,
    })
    expect(
      await door.door.mint({ device: 'nobody', nonce: 'n', signature: 's' }, door.origin),
    ).toEqual({
      refused: 'device',
      status: 404,
    })
  })

  it('ends one session, the device keeping its link', async () => {
    const one = await opened()
    const door = one.awayDoor(one.owner)
    if (door === null) throw new Error('no door')
    const phone = await linkedBrowser(one, one.owner, 'local')
    const { token } = one.linked!.sessionFor(phone.device.id)
    expect(door.door.sessionOf(token)).not.toBeNull()
    door.door.end(token)
    expect(door.door.sessionOf(token)).toBeNull()
    expect(one.linked!.devicesOf(one.owner).find((d) => d.id === phone.device.id)?.revoked).toBe(
      false,
    )
  })

  it('routes a request to the Away of the user whose session it carries', async () => {
    const one = await opened()
    const phone = await linkedBrowser(one, one.owner)
    const { token } = one.linked!.sessionFor(phone.device.id)
    const whose: string[] = []
    one.holdAway(one.owner, async (_req, res) => {
      whose.push('owner')
      res.end('')
    })
    await fetch(`${base(one)}/api/snapshot`, { headers: { cookie: `tade_session=${token}` } })
    expect(whose).toEqual(['owner'])
  })
})

describe('the server’s own screens, asked by Away’s page', () => {
  it('take the session in Away’s cookie from this origin’s own page alone', async () => {
    const one = await opened()
    const token = await owned(one)
    const cookie = `tade_session=${token}`
    const me = (headers: Record<string, string>) => fetch(`${base(one)}/v1/me`, { headers })
    expect((await me({ cookie, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    // Another site's page, or one that says nothing of where it is, spends none of it.
    expect((await me({ cookie, 'sec-fetch-site': 'cross-site' })).status).toBe(401)
    expect((await me({ cookie })).status).toBe(401)
  })

  it('refuse a press carrying the cookie from another origin', async () => {
    const one = await opened()
    const token = await owned(one)
    const press = (origin: string) =>
      fetch(`${base(one)}/v1/proposals/answer`, {
        method: 'POST',
        headers: {
          cookie: `tade_session=${token}`,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          origin,
        },
        body: JSON.stringify({ id: 'p-1', yes: true }),
      })
    expect((await press('https://evil.example')).status).toBe(401)
    // Its own origin is signed in, and the server answers the press itself.
    expect((await press(base(one))).status).not.toBe(401)
  })
})

describe('which of Away’s doors a request on the server’s port is', () => {
  const req = (remoteAddress: string, host: string) =>
    ({ socket: { remoteAddress }, headers: { host } }) as never

  it('is this machine’s own only from a loopback socket naming a loopback host', () => {
    expect(awayListener(req('127.0.0.1', '127.0.0.1:7480'))).toBe('loopback')
    expect(awayListener(req('::1', '[::1]:7480'))).toBe('loopback')
    expect(awayListener(req('::ffff:127.0.0.1', 'localhost:7480'))).toBe('loopback')
    // Caddy on the same box: a loopback socket naming the public host is the public door.
    expect(awayListener(req('127.0.0.1', 'ipax.example'))).toBe('public')
    // Another machine saying loopback is believed by nobody.
    expect(awayListener(req('192.168.1.9', 'localhost:7480'))).toBe('public')
  })
})

describe('the desk’s rules for its screens inside Away', () => {
  it('are scoped to the server box, leave the desk page’s own frame out, and keep its keyframes outside', async () => {
    const css = await awayScreensStyle()
    const [outside, inside = ''] = css.split('@scope (.server-box) {')
    expect(outside).toContain('@keyframes')
    // The desk page's own frame is left out at the top level; inside `@media` a
    // rule of it may stay, matching nothing, since the box holds none of it.
    expect(inside).not.toMatch(/^(\.side|\.nav|\.tabbar|main)\b/m)
    expect(inside).toContain('.split')
    // The desk's columns shown inside Away, whose own page rules would hide them.
    expect(css).toContain('.server-box .split > .list')
  })
})
