import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LINKED_COOKIE,
  type LinkedDoor,
  type LinkedSession,
  linkedCookie,
  linkedCsrf,
  linkedTokenIn,
} from '../src/linked-door.ts'
import { CSRF_HEADER } from '../src/request.ts'
import { routesFor } from '../src/routes.ts'
import { ask, BASE, closeAll, pair, type Running, start } from './harness.ts'

// **Away served by a Tade Server, one login** (`linked-door.ts`): the server's
// own device comes in by its tade/1 session in a cookie that `/api/session`
// alone sets. The decision's conditions, each a test: the cookie's attributes,
// no token in a body, a revoke or a lapse is a 401 at the next request, a
// stream ends, a cross-origin act is refused, and a node never reads Away.

afterEach(closeAll)

const HOUR = 60 * 60_000

/** A server's sessions, as `LinkServer` holds them: minted from a proof, revoked by device. */
function aServer(now: () => number) {
  const sessions = new Map<string, LinkedSession>()
  const minted: { ask: unknown; origin: string }[] = []
  let refusing: string | null = null
  const door: LinkedDoor = {
    sessionOf: (token) => {
      const one = sessions.get(token)
      return one === undefined || one.until <= now() || one.device.revoked ? null : one
    },
    mint: async (asked, origin) => {
      minted.push({ ask: asked, origin })
      if (refusing !== null) return { refused: refusing, status: 401 }
      const token = randomBytes(32).toString('base64url')
      const until = now() + HOUR
      sessions.set(token, {
        device: {
          id: 'phone-1',
          label: 'Amir’s phone',
          kind: 'browser',
          user: 'amir',
          revoked: false,
        },
        until,
      })
      return { token, until }
    },
    end: (token) => {
      sessions.delete(token)
    },
  }
  return {
    door,
    sessions,
    minted,
    refuse: (why: string | null) => {
      refusing = why
    },
    revoke: (device: string) => {
      for (const one of sessions.values()) if (one.device.id === device) one.device.revoked = true
    },
  }
}

async function served(at = () => Date.now()) {
  const server = aServer(at)
  const one = await start({}, { now: at, looking: () => {}, owned: { linked: server.door } })
  return { one, server }
}

async function loggedIn(one: Running) {
  const answer = await ask(one, '/api/session', {
    method: 'POST',
    headers: { origin: one.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ device: 'phone-1', nonce: 'n', signature: 's' }),
  })
  const set = answer.headers['set-cookie'] ?? ''
  const cookie = set.split(';')[0] ?? ''
  const token = cookie.split('=')[1] ?? ''
  return { answer, set, cookie, token }
}

describe('the door a Tade Server’s own login comes in by', () => {
  it('is no path at all on a machine that hands over no door', async () => {
    expect(routesFor(BASE).some((one) => one.path === '/api/session')).toBe(false)
    expect(routesFor(BASE, { linked: true }).some((one) => one.path === '/api/session')).toBe(true)
    const one = await start()
    const answer = await ask(one, '/api/session', {
      method: 'POST',
      headers: { origin: one.origin, 'content-type': 'application/json' },
      body: '{}',
    })
    expect(answer.status).toBe(404)
  })

  it('sets the session in a cookie only the server reads, and never says it in a body', async () => {
    const { one, server } = await served()
    const { answer, set, token } = await loggedIn(one)
    expect(answer.status).toBe(204)
    expect(answer.text).toBe('')
    expect(server.minted).toEqual([
      { ask: { device: 'phone-1', nonce: 'n', signature: 's' }, origin: one.origin },
    ])
    // Plain http on loopback: the plain name, since `Secure` could not be.
    expect(set).toMatch(/^tade_session=[A-Za-z0-9_-]{43}; /)
    expect(set).toContain('HttpOnly')
    expect(set).toContain('SameSite=Strict')
    expect(set).toContain('Path=/')
    const age = Number(/Max-Age=(\d+)/.exec(set)?.[1])
    expect(age).toBeGreaterThan(HOUR / 1000 - 5)
    expect(age).toBeLessThanOrEqual(HOUR / 1000)
    expect(server.sessions.has(token)).toBe(true)
  })

  it('is `__Host-` and Secure over https, and never outlives its session', () => {
    const line = linkedCookie('t'.repeat(43), 1_000_000 + 90_000, 1_000_000, true)
    expect(line).toBe(
      `${LINKED_COOKIE}=${'t'.repeat(43)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=90; Secure`,
    )
    expect(linkedCookie('t'.repeat(43), 0, 1_000_000, true)).toContain('Max-Age=0')
    expect(linkedTokenIn(`a=b; ${LINKED_COOKIE}=${'t'.repeat(43)}`)).toBe('t'.repeat(43))
    expect(linkedTokenIn(`${LINKED_COOKIE}=short`)).toBeNull()
  })

  it('says why it minted nothing, and sets nothing', async () => {
    const { one, server } = await served()
    server.refuse('login_lapsed')
    const { answer, set } = await loggedIn(one)
    expect(answer.status).toBe(401)
    expect(set).toBe('')
    expect(JSON.parse(answer.text)).toMatchObject({ error: 'no_session', said: 'login_lapsed' })
  })

  it('refuses a mint from another origin', async () => {
    const { one, server } = await served()
    const answer = await ask(one, '/api/session', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(answer.status).toBe(403)
    expect(server.minted).toEqual([])
  })

  it('reads the work for a session, and a revoke or a lapse is a 401 at the next request', async () => {
    let clock = Date.now()
    const { one, server } = await served(() => clock)
    const { cookie } = await loggedIn(one)
    const devices = await ask(one, '/api/devices', { headers: { cookie } })
    expect(devices.status).toBe(200)
    expect(JSON.parse(devices.text).you.device).toBe('phone-1')
    expect((await ask(one, '/api/snapshot', { headers: { cookie } })).status).toBe(200)

    server.revoke('phone-1')
    expect((await ask(one, '/api/snapshot', { headers: { cookie } })).status).toBe(401)

    const again = await loggedIn(one)
    server.refuse(null)
    expect((await ask(one, '/api/snapshot', { headers: { cookie: again.cookie } })).status).toBe(
      200,
    )
    clock += HOUR + 1
    expect((await ask(one, '/api/snapshot', { headers: { cookie: again.cookie } })).status).toBe(
      401,
    )
  })

  it('ends a stream whose session was revoked', async () => {
    const { one, server } = await served()
    const { cookie } = await loggedIn(one)
    expect((await ask(one, '/api/snapshot', { headers: { cookie } })).status).toBe(200)
    server.revoke('phone-1')
    // A stream asked for after the revoke is `204`: the one answer that stops
    // an EventSource for good, where a 401 is retried every two seconds.
    const stream = await ask(one, '/api/stream', {
      headers: { cookie, accept: 'text/event-stream' },
    })
    expect(stream.status).toBe(204)
    expect(stream.text).toBe('')
  })

  it('asks the session’s own CSRF value on an act, and refuses an act from another origin', async () => {
    const { one } = await served()
    const { cookie, token } = await loggedIn(one)
    const csrf = JSON.parse((await ask(one, '/api/devices', { headers: { cookie } })).text).you.csrf
    expect(csrf).toBe(linkedCsrf(token))
    const looking = (headers: Record<string, string>) =>
      ask(one, '/api/looking', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', ...headers },
        body: '{}',
      })
    expect((await looking({ origin: one.origin, [CSRF_HEADER]: csrf })).status).toBeLessThan(300)
    expect((await looking({ origin: one.origin })).status).toBe(403)
    expect((await looking({ origin: 'https://evil.example', [CSRF_HEADER]: csrf })).status).toBe(
      403,
    )
  })

  it('never lets a node’s session read Away', async () => {
    const { one, server } = await served()
    const { cookie, token } = await loggedIn(one)
    const held = server.sessions.get(token)
    if (held !== undefined) held.device.kind = 'node'
    expect((await ask(one, '/api/snapshot', { headers: { cookie } })).status).toBe(401)
  })

  it('signs out: the session is dropped and the cookie cleared', async () => {
    const { one, server } = await served()
    const { cookie, token } = await loggedIn(one)
    const end = await ask(one, '/api/session/end', {
      method: 'POST',
      headers: {
        cookie,
        origin: one.origin,
        'content-type': 'application/json',
        [CSRF_HEADER]: linkedCsrf(token),
      },
      body: '{}',
    })
    expect(end.status).toBe(204)
    expect(end.headers['set-cookie']).toContain('Max-Age=0')
    expect(server.sessions.has(token)).toBe(false)
    expect((await ask(one, '/api/snapshot', { headers: { cookie } })).status).toBe(401)
  })

  it('has one way in, the server’s login: no pairing page and no pairing route', async () => {
    const { one } = await served()
    const phone = await pair(one)
    expect(phone.answer.status).toBe(404)
    expect((await ask(one, '/pair', { headers: { 'sec-fetch-site': 'none' } })).status).toBe(404)
  })
})
