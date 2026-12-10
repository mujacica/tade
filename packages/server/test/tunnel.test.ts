import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { declarationProblems } from '@tade/core/programs'
import { afterAll, describe, expect, it } from 'vitest'
import {
  isQuickTunnel,
  keepTunnel,
  makeTunnel,
  quickTunnelIn,
  readTunnel,
  TUNNEL_ENV,
  TUNNEL_PROGRAMS,
  TunnelRefused,
  tunnelDeclared,
  tunnelNameProblem,
} from '../src/tunnel.ts'

// A named Cloudflare tunnel made from the desk (design §10.2 step 3), against
// a fake of Cloudflare's v4 API that answers in its documented shapes — the
// `{ success, errors, result }` envelope, zones by name, `cfd_tunnel`, its
// configuration and token, and DNS records — and never the owner's account.

const dir = mkdtempSync(join(tmpdir(), 'tade-tunnel-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const TOKEN = 'cf-FAKE-token-0123456789abcdefghijklmn'
const RUN_WITH = 'eyJhIjoiRkFLRSIsInQiOiJGQUtFIiwicyI6IkZBS0UifQ=='

interface Heard {
  method: string
  path: string
  body: unknown
}

/** Cloudflare's API, as far as making a tunnel goes, holding one zone and whatever records it is given. */
function fakeCloudflare(
  opts: {
    records?: Array<{ type: string; name: string; content: string }>
    tunnels?: string[]
    /** What the token route answers with, where not a token cloudflared takes. */
    runWith?: unknown
  } = {},
) {
  const heard: Heard[] = []
  const records = [...(opts.records ?? [])]
  const tunnels = new Map((opts.tunnels ?? []).map((name, i) => [name, `existing-${i}`]))
  const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result })
  const no = (status: number, code: number, message: string) =>
    Response.json(
      { success: false, errors: [{ code, message }], messages: [], result: null },
      { status },
    )
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const path = url.pathname.replace('/client/v4', '')
    heard.push({
      method,
      path: `${path}${url.search}`,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    })
    if (url.origin !== 'https://api.cloudflare.com') return no(404, 0, 'not Cloudflare')
    if ((init?.headers as Record<string, string> | undefined)?.authorization !== `Bearer ${TOKEN}`)
      return no(403, 10000, 'Authentication error')
    if (method === 'GET' && path === '/zones')
      return ok(
        url.searchParams.get('name') === 'example.com'
          ? [{ id: 'zone-1', name: 'example.com', account: { id: 'acct-1', name: 'Fake' } }]
          : [],
      )
    if (method === 'GET' && path === '/zones/zone-1/dns_records')
      return ok(records.filter((one) => one.name === url.searchParams.get('name')))
    if (method === 'POST' && path === '/zones/zone-1/dns_records') {
      const body = JSON.parse(String(init?.body))
      records.push(body)
      return ok({ id: 'record-1', ...body })
    }
    if (method === 'GET' && path === '/accounts/acct-1/cfd_tunnel') {
      const id = tunnels.get(url.searchParams.get('name') ?? '')
      return ok(id ? [{ id, name: url.searchParams.get('name') }] : [])
    }
    if (method === 'POST' && path === '/accounts/acct-1/cfd_tunnel') {
      const body = JSON.parse(String(init?.body))
      tunnels.set(body.name, 'tunnel-1')
      return ok({ id: 'tunnel-1', name: body.name })
    }
    const configured = /^\/accounts\/acct-1\/cfd_tunnel\/([\w-]+)\/configurations$/.exec(path)
    if (method === 'PUT' && configured) return ok({ tunnel_id: configured[1], version: 1 })
    if (method === 'GET' && /^\/accounts\/acct-1\/cfd_tunnel\/[\w-]+\/token$/.test(path))
      return ok('runWith' in opts ? opts.runWith : RUN_WITH)
    return no(404, 7003, 'Could not route to that path')
  }
  return { fetch, heard, records }
}

describe('making a named tunnel', () => {
  it('finds the zone, makes the tunnel, routes the name to this server and keeps its token apart', async () => {
    const cf = fakeCloudflare()
    const made = await makeTunnel({
      token: TOKEN,
      name: 'tade.example.com',
      service: 'http://127.0.0.1:7480',
      fetch: cf.fetch,
    })
    expect(made).toEqual({
      name: 'tade.example.com',
      tunnel: 'tunnel-1',
      account: 'acct-1',
      zone: 'zone-1',
      runWith: RUN_WITH,
    })
    // The zone is the longest suffix the token sees: tade.example.com first, then example.com.
    expect(cf.heard.filter((one) => one.path.startsWith('/zones?')).map((one) => one.path)).toEqual(
      ['/zones?name=tade.example.com', '/zones?name=example.com'],
    )
    expect(
      cf.heard.find((one) => one.method === 'POST' && one.path.endsWith('cfd_tunnel'))?.body,
    ).toEqual({
      name: 'tade-tade.example.com',
      config_src: 'cloudflare',
    })
    expect(cf.heard.find((one) => one.method === 'PUT')?.body).toEqual({
      config: {
        ingress: [
          { hostname: 'tade.example.com', service: 'http://127.0.0.1:7480' },
          { service: 'http_status:404' },
        ],
      },
    })
    expect(cf.records).toEqual([
      expect.objectContaining({
        type: 'CNAME',
        name: 'tade.example.com',
        content: 'tunnel-1.cfargotunnel.com',
        proxied: true,
      }),
    ])

    keepTunnel(dir, made)
    expect(readFileSync(join(dir, TUNNEL_ENV), 'utf8')).toBe(`TUNNEL_TOKEN=${RUN_WITH}\n`)
    expect(statSync(join(dir, TUNNEL_ENV)).mode & 0o777).toBe(0o600)
    expect(readTunnel(dir)).toEqual({
      name: 'tade.example.com',
      tunnel: 'tunnel-1',
      account: 'acct-1',
      zone: 'zone-1',
    })
    // The token is in the environment file only.
    expect(readFileSync(join(dir, 'tunnel.json'), 'utf8')).not.toContain(RUN_WITH)
  })

  it('uses its own tunnel again when pressed twice, and never replaces somebody else’s record', async () => {
    const again = fakeCloudflare({
      tunnels: ['tade-tade.example.com'],
      records: [
        { type: 'CNAME', name: 'tade.example.com', content: 'existing-0.cfargotunnel.com' },
      ],
    })
    const made = await makeTunnel({
      token: TOKEN,
      name: 'tade.example.com',
      service: 'http://127.0.0.1:7480',
      fetch: again.fetch,
    })
    expect(made.tunnel).toBe('existing-0')
    expect(again.heard.some((one) => one.method === 'POST')).toBe(false)

    const taken = fakeCloudflare({
      records: [{ type: 'A', name: 'tade.example.com', content: '203.0.113.9' }],
    })
    await expect(
      makeTunnel({
        token: TOKEN,
        name: 'tade.example.com',
        service: 'http://127.0.0.1:7480',
        fetch: taken.fetch,
      }),
    ).rejects.toThrow('tade.example.com already has a A record in Cloudflare')
    // Nothing was made or changed.
    expect(taken.heard.filter((one) => one.method !== 'GET')).toEqual([])
  })

  it('says why in words, and never with the token in them', async () => {
    const cf = fakeCloudflare()
    const wrong = makeTunnel({
      token: 'cf-WRONG-token-0123456789abcdefghijklmn',
      name: 'tade.example.com',
      service: 'http://127.0.0.1:7480',
      fetch: cf.fetch,
    })
    await expect(wrong).rejects.toThrow(TunnelRefused)
    await expect(wrong).rejects.toThrow(
      /Authentication error \(10000\)\. The token needs Zone › DNS › Edit/,
    )
    await expect(
      makeTunnel({ token: TOKEN, name: 'tade.elsewhere.org', service: 'x', fetch: cf.fetch }),
    ).rejects.toThrow('no zone this token can see holds tade.elsewhere.org')
    await expect(
      makeTunnel({
        token: TOKEN,
        name: 'tade.example.com',
        service: 'x',
        fetch: async () => {
          throw new Error('getaddrinfo ENOTFOUND api.cloudflare.com')
        },
      }),
    ).rejects.toThrow(
      'Cloudflare could not be reached to find the zone tade.example.com: getaddrinfo',
    )
    await expect(
      makeTunnel({
        token: TOKEN,
        name: 'tade.example.com',
        service: 'x',
        fetch: async () => new Response('<html>502 Bad Gateway</html>', { status: 502 }),
      }),
    ).rejects.toThrow(
      "Cloudflare's answer to find the zone tade.example.com was not its API's (502)",
    )
    await expect(
      makeTunnel({ token: 'short', name: 'tade.example.com', service: 'x', fetch: cf.fetch }),
    ).rejects.toThrow('not the shape of a Cloudflare API token')
    for (const call of cf.heard) expect(JSON.stringify(call)).not.toContain(TOKEN)
  })

  it('asks Cloudflare nothing for a name that does not stay', async () => {
    const cf = fakeCloudflare()
    const quick = makeTunnel({
      token: TOKEN,
      name: 'abc.trycloudflare.com',
      service: 'x',
      fetch: cf.fetch,
    })
    await expect(quick).rejects.toThrow(TunnelRefused)
    await expect(quick).rejects.toThrow('quick tunnel')
    expect(cf.heard).toEqual([])
  })

  it('keeps nothing when Cloudflare hands back a token cloudflared would not run with', async () => {
    for (const runWith of ['short', null, { token: RUN_WITH }]) {
      const cf = fakeCloudflare({ runWith })
      await expect(
        makeTunnel({
          token: TOKEN,
          name: 'tade.example.com',
          service: 'http://127.0.0.1:7480',
          fetch: cf.fetch,
        }),
      ).rejects.toThrow('Cloudflare gave a tunnel token of a shape cloudflared would not take')
    }
  })

  it('takes a name that stays, and nothing else', () => {
    expect(tunnelNameProblem('tade.example.com')).toBeNull()
    expect(tunnelNameProblem('Tade.Example.com')).toContain('is not a name like')
    expect(tunnelNameProblem('https://tade.example.com')).toContain('is not a name like')
    expect(tunnelNameProblem('localhost')).toContain('is not a name like')
    expect(tunnelNameProblem('abc.trycloudflare.com')).toContain('quick tunnel')
    expect(tunnelNameProblem('next.tade.sh')).not.toBeNull()
  })
})

describe('a quick tunnel', () => {
  it('is read out of what cloudflared prints, and known by its name', () => {
    const log = [
      '2026-12-09T10:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...',
      '2026-12-09T10:00:01Z INF |  https://bright-lake-word-four.trycloudflare.com  |',
    ].join('\n')
    expect(quickTunnelIn(log)).toBe('https://bright-lake-word-four.trycloudflare.com')
    expect(quickTunnelIn('INF Requesting new quick Tunnel')).toBeNull()
    expect(isQuickTunnel('https://bright-lake-word-four.trycloudflare.com')).toBe(true)
    expect(isQuickTunnel('https://tade.example.com')).toBe(false)
  })
})

describe('what is kept', () => {
  it('reads nothing where nothing was made, and says so where its file cannot be read', () => {
    const empty = mkdtempSync(join(dir, 'none-'))
    expect(readTunnel(empty)).toBeNull()
    writeFileSync(join(empty, 'tunnel.json'), '{"name": 1}')
    expect(readTunnel(empty)).toBeNull()
    writeFileSync(join(empty, 'tunnel.json'), 'not json')
    expect(() => readTunnel(empty)).toThrow('is not what the desk wrote')
    // A file that is there and cannot be read is not one that was never made.
    const unreadable = mkdtempSync(join(dir, 'unreadable-'))
    mkdirSync(join(unreadable, 'tunnel.json'))
    expect(() => readTunnel(unreadable)).toThrow(/EISDIR/)
  })

  it('declares cloudflared as Tade declares every program it runs', () => {
    expect(declarationProblems(TUNNEL_PROGRAMS)).toEqual([])
  })

  it('folds cloudflared in as needed once a named tunnel is made in the home', () => {
    const home = mkdtempSync(join(dir, 'declared-'))
    const before = tunnelDeclared(home)
    expect(before.map((one) => one.programs.map((p) => p.command))).toEqual([['cloudflared']])
    expect(before[0]?.inUse).toBe(false)
    writeFileSync(join(home, 'tunnel.json'), '{}')
    expect(tunnelDeclared(home)[0]?.inUse).toBe(true)
  })
})
