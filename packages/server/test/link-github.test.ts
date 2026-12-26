import { createServer, type Server as HttpServer } from 'node:http'
import { join } from 'node:path'
import { writeSetting } from '@tade/core/config-file'
import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { githubConnect, linearConnect } from '../src/link-github.ts'
import { Server } from '../src/server.ts'

// Connect GitHub and Connect Linear (account-linking design §4.3, phase 2): one sign-in with the
// server's own app, who they are read once and the token dropped, the identity linked; and the
// start gate's refusal of a member with no GitHub account turned into a Connect GitHub button on
// their thread, the task starting again once they have connected, with no second message.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** GitHub's token and user endpoints, and Linear's, as far as a sign-in asks them. */
async function fakeServices() {
  const asked: { path: string; body: string; auth: string }[] = []
  const login = { github: 'bea-gh', linear: { org: 'org-1', user: 'usr-9' } }
  const http: HttpServer = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      asked.push({ path: req.url ?? '', body, auth: String(req.headers.authorization ?? '') })
      const send = (value: unknown) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      if (req.url === '/github/token')
        return send(
          body.includes('"code":"good"')
            ? { access_token: 'ghu_short', token_type: 'bearer' }
            : { error: 'bad_verification_code' },
        )
      if (req.url === '/github/user')
        return req.headers.authorization === 'Bearer ghu_short'
          ? send({ login: login.github, id: 7 })
          : send({})
      if (req.url === '/linear/token') return send({ access_token: 'lin_user' })
      if (req.url === '/linear/graphql')
        return send({
          data: { viewer: { id: login.linear.user, organization: { id: login.linear.org } } },
        })
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', () => resolve()))
  const address = http.address()
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  open.push({ close: () => new Promise((resolve) => http.close(resolve)) })
  return { base, asked, login }
}

const keys: Record<string, string> = {
  'extensions.intake.github_app_client_id': 'Iv1.client',
  'extensions.intake.github_app_client_secret': 'gh-client-secret',
  'extensions.intake.linear_agent_client_id': 'lin-client',
  'extensions.intake.linear_agent_client_secret': 'lin-secret',
}
const ctxOf = () => ({
  origin: () => 'https://tade.example',
  secret: async (path: string) => keys[path] ?? null,
  fetch,
})
const back = 'https://tade.example/link/github/back'

describe('Connect GitHub', () => {
  it('signs in with the server’s own App, reads the login once and keeps nothing else', async () => {
    const { base, asked } = await fakeServices()
    const github = githubConnect(ctxOf(), {
      token: `${base}/github/token`,
      api: `${base}/github`,
    })
    expect(await github.ready()).toBeNull()
    const url = new URL(
      await github.begin({ state: 's1', nonce: 'n', back, for: { user: 'u_2' }, user: 'u_2' }),
    )
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('Iv1.client')
    expect(url.searchParams.get('state')).toBe('s1')
    expect(url.searchParams.get('redirect_uri')).toBe(back)
    expect(
      await github.finish({
        code: 'good',
        state: 's1',
        nonce: 'n',
        back,
        for: { user: 'u_2' },
        user: 'u_2',
      }),
    ).toEqual({ identity: 'github:bea-gh', confirmed: true })
    expect(asked.map((one) => one.path)).toEqual(['/github/token', '/github/user'])
    await expect(
      github.finish({
        code: 'bad',
        state: 's1',
        nonce: 'n',
        back,
        for: { user: 'u_2' },
        user: 'u_2',
      }),
    ).rejects.toThrow('bad_verification_code')
  })

  it('says what the owner must set up where the App’s client is not kept', async () => {
    const github = githubConnect({ ...ctxOf(), secret: async () => null })
    expect(await github.ready()).toContain('Setup › GitHub')
  })
})

describe('Connect Linear', () => {
  it('signs in as the user with the agent app, and names them as Linear’s own integration does', async () => {
    const { base, asked } = await fakeServices()
    const linear = linearConnect(ctxOf(), {
      token: `${base}/linear/token`,
      api: `${base}/linear/graphql`,
    })
    const url = new URL(
      await linear.begin({ state: 's2', nonce: 'n', back, for: { user: 'u_2' }, user: 'u_2' }),
    )
    expect(url.searchParams.get('actor')).toBe('user')
    expect(url.searchParams.get('scope')).toBe('read')
    expect(
      await linear.finish({
        code: 'c',
        state: 's2',
        nonce: 'n',
        back,
        for: { user: 'u_2' },
        user: 'u_2',
      }),
    ).toEqual({ identity: 'linear:org-1:usr-9', confirmed: true })
    expect(asked.at(-1)?.auth).toBe('Bearer lin_user')
  })
})

describe('the start gate, refusing a member with no GitHub account', () => {
  it('shows them a Connect GitHub button on their thread, and starts the task again once they connect', async () => {
    const { base } = await fakeServices()
    const home = tmp('tade-connect-github-')
    const configPath = join(home, 'config.yaml')
    for (const [path, value] of Object.entries(keys)) writeSetting(configPath, path, value)
    const s = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      links: {
        providers: [
          githubConnect(
            {
              origin: () => s.linked?.originNow ?? null,
              secret: async (path) => keys[path] ?? null,
              fetch,
            },
            { token: `${base}/github/token`, api: `${base}/github` },
          ),
        ],
      },
    })
    open.push(s)
    await s.team.setMode('u_1', 'team')
    const bea = await s.team.accept(
      (await s.team.invite('u_1', { role: 'member', name: 'Bea' })).secret,
      { name: 'Bea' },
    )
    await s.linkIdentity(bea.id, 'scripted:P2')
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    // Bea asks on the platform: her turn, on her thread (her orchestrator is not under test).
    const at = platform.direct('fix the refund test', 'P2')
    await until('her turn', async () => (await s.journal.read({ types: ['said'] })).length === 1)
    // Her Tade starts the change; the gate asks GitHub about her and finds nobody to ask.
    const started: string[] = []
    const unheld = s.holdStarts(bea.id, async (task) => {
      started.push(task)
    })
    open.push({ close: async () => unheld() })
    const repo = async () => ({
      name: 'acme/pay',
      rights: async () => ({ kind: 'known' as const, can: 'write' as const }),
    })
    const refused = await s.startRefused(bea.id, 'pay/refunds', repo)
    expect(refused).toMatch(/no GitHub account linked/)
    // A Connect GitHub button, to her alone, and a quiet line for everybody.
    const [card] = await until('the Connect card', () => {
      const shown = platform.shownTo(at, 'P2')
      return shown.length > 0 ? shown : null
    })
    expect(card?.text).toContain('Connect GitHub to go on')
    expect(card?.buttons?.[0]).toMatchObject({ label: 'Connect GitHub' })
    await until('the quiet line', () =>
      platform.shown(at).some((one) => one.text.includes('waits for Bea to connect GitHub')),
    )
    // She signs in on the desk with her passkey, presses on, and GitHub sends her back.
    const secret = /#t=(lk_[A-Za-z0-9_-]+)$/.exec(card?.buttons?.[0]?.url ?? '')?.[1] ?? ''
    // A browser's session is minted from its passkey login; a script's stands in for it here.
    const local = await s.linked!.enrol(bea.id, {
      key: makeDeviceKey().publicKey,
      label: 'Bea’s script',
      kind: 'local',
    })
    const token = s.linked!.sessionFor(local.id).token
    const begun = await fetch(`http://127.0.0.1:${s.port}/v1/link/begin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ t: secret }),
    }).then((r) => r.json() as Promise<{ go: string }>)
    const state = new URL(begun.go).searchParams.get('state') ?? ''
    const returned = await fetch(
      `http://127.0.0.1:${s.port}/link/github/back?${new URLSearchParams({ code: 'good', state })}`,
      { redirect: 'manual' },
    )
    expect(returned.headers.get('location')).toBe('/link#done=Connect%20GitHub')
    // Linked as herself, said how, and the task started again — nobody asked twice.
    expect(s.team.user(bea.id)?.linked).toContain('github:bea-gh')
    const linked = (await s.journal.read({ types: ['identity_linked'] })).find(
      (one) => one.for === bea.id && one.detail.integration === 'github',
    )
    expect(linked?.detail).toMatchObject({ external: 'bea-gh', how: 'github' })
    await until('started again', () => started.length === 1)
    expect(started).toEqual(['pay/refunds'])
    // And now the gate lets it through.
    expect(await s.startRefused(bea.id, 'pay/refunds', repo)).toBeNull()
  })
})
