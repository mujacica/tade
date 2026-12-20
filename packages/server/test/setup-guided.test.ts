import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// The guided Setup as `Setup` answers it over HTTP (`GET /v1/setup`'s
// `wizard` and `restart`), and the owner's restart from the desk: what waits
// on one is what changed since the server started, and the restart is asked of
// the unit only with the passkey pressed for it. The unit is a stand-in that
// writes down that it was asked: no real service is touched.

// biome-ignore lint/suspicious/noExplicitAny: JSON answers, read field by field as the test reads them
type Loose = any

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

async function desk(given: Partial<SetupOptions> = {}, config = '') {
  const home = tmp('tade-setup-guided-')
  // The config the server starts with, before `Setup` reads it.
  if (config !== '') writeFileSync(join(home, 'config.yaml'), config)
  const lines: EventInput[] = []
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    append: async (line) => lines.push(line),
    signedIn: () => 'u_owner',
    passkey: () => true,
    mode: () => 'personal',
    restart: {
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    },
    ...given,
  })
  const http = createServer((req, res) => {
    void setup.route(req, res, new URL(req.url ?? '/', 'http://desk')).then((answered) => {
      if (!answered) res.writeHead(404).end()
    })
  })
  open.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const call = async (
    path: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; json: Loose }> => {
    const answer = await fetch(`${url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: answer.status, json: await answer.json() }
  }
  return { home, lines, call }
}

describe('the guided Setup’s answer', () => {
  it('is one board, with nothing waiting on a restart before anything is kept', async () => {
    const { call } = await desk({ restartSelf: async () => null })
    const { status, json } = await call('/v1/setup')
    expect(status).toBe(200)
    expect(json.wizard.rows.map((one: { id: string }) => one.id)).toEqual([
      'node',
      'models',
      'github',
      'address',
      'slack',
      'linear',
      'sentry',
      'notion',
      'jira',
      'errors',
      'jev',
    ])
    // One fold of the facts: the old list of steps and its webhook guides are gone.
    expect(json.steps).toBeUndefined()
    expect(json.hooks).toBeUndefined()
    expect(json.wizard).toMatchObject({ next: 'models', ready: false })
    expect(json.mode).toBe('personal')
    expect(json.restart).toEqual({
      pending: [],
      can: false,
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    })
    expect(json.githubInstall).toBeNull()
    // Which start this is, the same on every read of it: the desk sees a restart as another (`restartSeen`).
    expect(json.boot).toMatch(/^[\w-]{12}$/)
    expect((await call('/v1/setup')).json.boot).toBe(json.boot)
  })

  it('asks how many nodes are linked, and gives the line that links this machine’s', async () => {
    let linked = 0
    const why =
      'the node on this machine is not linked to this server, so there is no box to sign in from'
    const { home, call } = await desk({
      restartSelf: async () => null,
      nodes: async () => ({ linked, why: linked > 0 ? null : why }),
    })
    const before = (await call('/v1/setup')).json.wizard
    expect(before.node).toEqual({
      linked: 0,
      run: `tade node link --local ${home} --home ${join(home, 'node')}`,
    })
    expect(before.rows[0]).toMatchObject({ id: 'node', done: false, failed: null })
    expect(before.next).toBe('node')
    // Asked again on every read: a node that links is ticked with nothing remembered.
    linked = 1
    expect((await call('/v1/setup')).json.wizard.rows[0]).toMatchObject({
      done: true,
      summary: '1 node linked',
    })
  })

  it('says what waits on a restart once a key is kept, and nothing for one the server started with', async () => {
    const { call } = await desk(
      { restartSelf: async () => null },
      'extensions:\n  jev:\n    key: FAKE-jev-started-with-0123\n',
    )
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
    const kept = await call('/v1/setup/sentry', {
      values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
    })
    expect(kept.status).toBe(200)
    expect((await call('/v1/setup')).json.restart.pending).toEqual(['Error reports'])
    // Taken back, there is nothing to restart for.
    await call('/v1/setup/sentry', { values: { 'sentry.dsn': '' } })
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
  })
})

describe('a key kept, used without a restart', () => {
  it('is in use at once for everything but where error reports go', async () => {
    let asked = 0
    const { call } = await desk({
      restartSelf: async () => async () => {
        asked++
      },
    })
    for (const [step, values] of [
      ['jev', { 'jev.key': 'FAKE-typesafe-key-123' }],
      ['hooks', { 'hooks.slack': '8f742231b10e8888abcd99eeeeee85a5' }],
      ['hooks', { 'slack.bot': 'xoxb-1111-2222-FAKEFAKEFAKE' }],
      ['sentry', { 'sentry.token': 'sntrys_FAKEFAKEFAKEFAKEFAKE' }],
    ] as const) {
      const kept = await call(`/v1/setup/${step}`, { values })
      expect(kept).toMatchObject({ status: 200, json: { applies: 'now' } })
      expect(kept.json.restart).toBeUndefined()
    }
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
    expect(asked).toBe(0)
    // There is no press to restart the server from the desk any more.
    await expect(call('/v1/setup/restart', {})).rejects.toThrow()
    expect(asked).toBe(0)
  })

  it('starts itself again, quietly and once, a few seconds after where error reports go is kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let asked = 0
      const { call } = await desk({
        restartSelf: async () => async () => {
          asked++
        },
      })
      const once = await call('/v1/setup/sentry', {
        values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
      })
      expect(once.json.applies).toBe('after a quiet restart, by itself')
      // Kept again before it settles: still one restart.
      await call('/v1/setup/sentry', { values: { 'sentry.dsn': 'https://FAKE@sentry.example/2' } })
      expect(asked).toBe(0)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(asked).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says the command where nothing here would start it again', async () => {
    const { call } = await desk({ restartSelf: async () => null })
    const kept = await call('/v1/setup/sentry', {
      values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
    })
    expect(kept.json).toMatchObject({
      applies: 'the next time the server starts',
      restart: { run: 'systemctl restart x' },
    })
  })
})

describe('Add to Slack, from the desk', () => {
  it('makes the app with the one token, keeps its secrets, and on the way back keeps the bot token and links who allowed it', async () => {
    const { FakeSlack, PERSON, TEAM } = await import('@tade/integrations-slack/fake')
    const slack = await new FakeSlack().start()
    try {
      const linked: Array<[string, string, string]> = []
      const { home, lines, call } = await desk({
        origin: () => 'https://tade.example',
        slackApi: slack.api,
        link: async (user, identity, actor) => linked.push([user, identity, actor]),
      })
      // A token of another kind is refused under the press, and nothing is made.
      const wrong = await call('/v1/setup/slack/make', { token: 'xoxb-1-wrong-kind-000000' })
      expect(wrong).toMatchObject({
        status: 422,
        json: { why: expect.stringContaining('App Configuration Token') },
      })
      expect(slack.made).toEqual([])

      const made = await call('/v1/setup/slack/make', { token: slack.configuration })
      expect(made.status).toBe(201)
      const allow = new URL(made.json.allow)
      expect(allow.searchParams.get('redirect_uri')).toBe('https://tade.example/hooks/slack/oauth')
      // What Slack handed back is kept through the one write path, written down without its value.
      const config = readFileSync(join(home, 'config.yaml'), 'utf8')
      expect(config).toContain(`slack_signing_secret: ${slack.made[0]?.signing}`)
      expect(config).toContain(`slack_client_id: ${slack.made[0]?.client}`)
      const said = JSON.stringify(lines)
      expect(said).toContain('extensions.intake.slack_signing_secret')
      expect(said).not.toContain(slack.made[0]?.signing ?? 'missing')
      expect(said).not.toContain(slack.made[0]?.secret ?? 'missing')

      const code = slack.allow(slack.made[0]?.client ?? '', PERSON)
      const back = await call('/v1/setup/slack/allowed', {
        state: allow.searchParams.get('state'),
        code,
      })
      expect(back).toEqual({
        status: 201,
        json: {
          team: TEAM,
          workspace: 'Fake workspace',
          linked: `slack:${TEAM}:${PERSON}`,
          proved: { token: true, dm: true, unproved: null },
        },
      })
      expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain(`slack_token: ${slack.bot}`)
      // Linked as themselves: the desk session is one end, Slack's Allow the other.
      expect(linked).toEqual([['u_owner', `slack:${TEAM}:${PERSON}`, 'u_owner']])
      expect(JSON.stringify(lines)).not.toContain(slack.bot)
    } finally {
      await slack.stop()
    }
  })
})
