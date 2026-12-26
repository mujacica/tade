import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { MCP_CALLBACK, mcpCallbackUrl, routeMcpCallback } from '../src/mcp-oauth.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// The server's door for a browser sign-in, end to end against a fake
// authorization server that is really listening: a signed-in user posts Connect
// (`POST /v1/setup/mcp/<server>/connect`, `setup.ts`), the answer is the
// address their browser is sent to, the fake server redirects it back to the
// callback route (`routeMcpCallback`, dispatched as `desk.ts` dispatches it),
// and the grant is kept under that user's own `users/<id>/` — another user's
// sign-in is theirs alone, and a state that matches nobody changes nothing.
//
// The PKCE check is real: the token endpoint hashes the verifier and compares
// it with the challenge the authorization endpoint was given.

/** A fake authorization server on loopback, issuing a fresh token per sign-in. */
async function fakeAuthorization(): Promise<{
  origin: string
  close: () => Promise<void>
  registrations: number
}> {
  let registrations = 0
  let issued = 0
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const server = createServer((req, res) => {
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
        registrations += 1
        const sent = JSON.parse(await body()) as { redirect_uris?: string[] }
        return json({ client_id: `client-${registrations}`, redirect_uris: sent.redirect_uris })
      }
      if (url.pathname === '/authorize') {
        const redirect = url.searchParams.get('redirect_uri') ?? ''
        const state = url.searchParams.get('state') ?? ''
        const challenge = url.searchParams.get('code_challenge') ?? ''
        if (!redirect || !state || !challenge) return json({ error: 'invalid_request' }, 400)
        const code = `code-${codes.size + 1}`
        codes.set(code, { challenge, redirect })
        res.writeHead(302, { location: `${redirect}?code=${code}&state=${state}` })
        return res.end()
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const params = new URLSearchParams(await body())
        const code = params.get('code') ?? ''
        const kept = codes.get(code)
        const verifier = params.get('code_verifier') ?? ''
        const sent = Buffer.from(createHash('sha256').update(verifier).digest()).toString(
          'base64url',
        )
        if (params.get('grant_type') !== 'authorization_code' || !kept || kept.challenge !== sent) {
          return json({ error: 'invalid_grant' }, 400)
        }
        codes.delete(code)
        issued += 1
        return json({
          access_token: `access-${issued}`,
          refresh_token: `refresh-${issued}`,
          expires_in: 3600,
        })
      }
      res.writeHead(404)
      res.end()
    })().catch(() => {
      res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const at = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${at.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    get registrations() {
      return registrations
    },
  }
}

const open: HttpServer[] = []
let fake: Awaited<ReturnType<typeof fakeAuthorization>>
let home: string

beforeEach(async () => {
  fake = await fakeAuthorization()
  home = tmp('tade-mcp-oauth-')
  await writeFile(
    join(home, 'config.yaml'),
    `mcp:\n  servers:\n    hosted:\n      enabled: true\n      transport: http\n      url: ${fake.origin}/mcp\n      auth: oauth\n`,
  )
})

afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
  await fake.close()
})

/**
 * A `Setup` behind a listener, dispatching the callback route exactly as
 * `desk.ts` does, signed in as whoever the request names in `x-test-user`.
 */
async function desk(given: Partial<SetupOptions> = {}) {
  const lines: EventInput[] = []
  let origin = ''
  const setup = new Setup({
    home,
    origin: () => origin,
    nodeHome: null,
    append: async (line) => lines.push(line),
    signedIn: (req) => {
      const user = req.headers['x-test-user']
      return typeof user === 'string' ? user : null
    },
    passkey: () => true,
    mode: () => 'team',
    roleOf: (user) => (user === 'u_viewer' ? 'viewer' : 'member'),
    ...given,
  })
  /** What the door said it finished, as `<user> <server>`. */
  const finished: string[] = []
  const http = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://desk')
    void (async () => {
      // The dispatch `desk.ts` makes, in the same order.
      if (url.pathname.startsWith('/v1/setup')) {
        if (await setup.route(req, res, url)) return
      }
      if (url.pathname.startsWith(`${MCP_CALLBACK}/`)) {
        if (
          await routeMcpCallback(req, res, url, {
            home,
            finished: (user, server) => finished.push(`${user} ${server}`),
          })
        )
          return
      }
      res.writeHead(404).end()
    })().catch(() => {
      res.writeHead(500).end()
    })
  })
  open.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const post = async (path: string, user: string) => {
    const answer = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': user },
      body: '{}',
    })
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
  }
  return { origin, lines, post, finished }
}

/** A user's kept grant, as the file store wrote it. */
async function grantOf(user: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(join(home, 'users', user, 'mcp', 'hosted.json'), 'utf8'))
  } catch {
    return null
  }
}

describe('the server’s sign-in door', () => {
  it('signs a user in end to end and keeps the grant under their own name', async () => {
    const { origin, post, finished } = await desk()
    const connect = await post('/v1/setup/mcp/hosted/connect', 'u_1')
    expect(connect.status).toBe(200)
    const url = String(connect.json.url)
    expect(url).toContain(`${fake.origin}/authorize`)
    // The address the flow will come back to is the server's own callback route.
    expect(new URL(url).searchParams.get('redirect_uri')).toBe(mcpCallbackUrl(origin, 'hosted'))

    // The browser goes to the authorization address and is redirected back.
    const answered = await fetch(url)
    expect(answered.status).toBe(200)
    expect(await answered.text()).toContain('hosted is connected')
    // Told once it is kept, for whatever waited on it (a paused turn's Connect button).
    expect(finished).toEqual(['u_1 hosted'])

    const kept = await grantOf('u_1')
    expect(kept?.tokens).toMatchObject({ access_token: 'access-1', refresh_token: 'refresh-1' })
    expect(kept?.pending).toBeUndefined()
    // Nobody else's: the grant is under the user who signed in, and theirs alone.
    expect(await grantOf('u_2')).toBeNull()
  })

  it('keeps a second user’s sign-in beside the first, not over it', async () => {
    const { post } = await desk()
    const first = await post('/v1/setup/mcp/hosted/connect', 'u_1')
    await fetch(String(first.json.url))
    const second = await post('/v1/setup/mcp/hosted/connect', 'u_2')
    await fetch(String(second.json.url))
    expect((await grantOf('u_1'))?.tokens).toMatchObject({ access_token: 'access-1' })
    expect((await grantOf('u_2'))?.tokens).toMatchObject({ access_token: 'access-2' })
  })

  it('answers a state that matches nobody and changes nothing', async () => {
    const { origin } = await desk()
    const answered = await fetch(`${origin}${MCP_CALLBACK}/hosted?code=code-1&state=not-a-state`)
    expect(answered.status).toBe(400)
    expect(await grantOf('u_1')).toBeNull()
  })

  it('says where the authorization server refused', async () => {
    const { origin } = await desk()
    const answered = await fetch(
      `${origin}${MCP_CALLBACK}/hosted?error=access_denied&error_description=No+thanks`,
    )
    expect(answered.status).toBe(200)
    expect(await answered.text()).toContain('would not sign in')
    expect(await grantOf('u_1')).toBeNull()
  })

  it('refuses a server that does not sign in through a browser', async () => {
    const { post } = await desk()
    const connect = await post('/v1/setup/mcp/nope/connect', 'u_1')
    expect(connect.status).toBe(409)
  })

  it('lets a member begin their own sign-in and a viewer none', async () => {
    const { post } = await desk()
    expect((await post('/v1/setup/mcp/hosted/connect', 'u_1')).status).toBe(200)
    expect((await post('/v1/setup/mcp/hosted/connect', 'u_viewer')).status).toBe(403)
  })

  it('draws a Connections row with Connect until this user signs in, and connected after', async () => {
    const { origin, post } = await desk({ roleOf: () => 'owner' })
    const rowOf = async (user: string) => {
      const answer = await fetch(`${origin}/v1/setup`, { headers: { 'x-test-user': user } })
      const { wizard } = (await answer.json()) as {
        wizard: { rows: Array<{ id: string; group: string; done: boolean; signIn?: string }> }
      }
      return wizard.rows.find((one) => one.id === 'mcp:hosted')
    }
    expect(await rowOf('u_1')).toMatchObject({
      group: 'connections',
      done: false,
      signIn: 'hosted',
    })
    const connect = await post('/v1/setup/mcp/hosted/connect', 'u_1')
    const answered = await fetch(String(connect.json.url))
    // The page the browser is left on leads back to Setup.
    expect(await answered.text()).toContain('href="/?v=setup"')
    expect(await rowOf('u_1')).toMatchObject({ done: true })
    // A sign-in is theirs alone: another owner's row still offers Connect.
    expect(await rowOf('u_2')).toMatchObject({ done: false })
  })

  it('answers nothing where the path is not a callback’s', async () => {
    const { origin } = await desk()
    const answered = await fetch(`${origin}/mcp/oauth/elsewhere`)
    expect(answered.status).toBe(404)
  })
})
