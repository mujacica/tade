import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { NodeAnswer } from '@tade/protocol/node'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Environments } from '../src/environments.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// What the desk draws of the projects' environments and the presses under
// it: each project's state in Setup (`setup-view.js`), and in the Inbox
// (`for-you-view.js`) a row per proposal drawn
// against the applied blueprint written the same way, Apply and Dismiss with
// the owner's passkey and the `was` the card was drawn against, and the press
// that puts an agent to work on a project with none. A real `Environments`
// over a real repository; the node is a fake that builds whatever it is asked.

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

async function desk(given: Partial<SetupOptions> = {}) {
  const repo = mkrepo()
  const home = tmp('tade-setup-env-')
  const events: TadeEvent[] = []
  let seq = 0
  const append = async (input: EventInput) => {
    const event = { seq: ++seq, ts: new Date().toISOString(), detail: {}, ...input } as TadeEvent
    events.push(event)
    return event
  }
  const environments = new Environments({
    home,
    append,
    read: async (types) => events.filter((event) => types.includes(event.type)),
    projects: () => ({ shop: { root: repo.root } }),
    nodes: {
      builder: () => 'ipax',
      prepare: async (_device, body): Promise<NodeAnswer<'prepare'>> => ({
        environment: body.environment,
        ok: true,
        failed: null,
        code: 0,
        timedOut: false,
        output: '',
        cut: 0,
        held: null,
        ms: 1,
      }),
      forgetEnvironment: async () => {},
    },
  })
  const started: string[] = []
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    append,
    signedIn: () => 'u_owner',
    passkey: () => true,
    mode: () => 'personal',
    restartSelf: async () => null,
    environments,
    projects: () => ['shop'],
    setupAgent: async (project) => {
      started.push(project)
      return `${project}/work-out-its-environment`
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
  const post = async (path: string, body: Record<string, unknown>) => {
    const answer = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
  }
  const read = async () =>
    (await (await fetch(`${url}/v1/setup`)).json()) as {
      wizard: { projects: { list: Array<{ project: string; state: string }> } }
      blueprints: Array<{
        project: string
        applied: string | null
        was: string
        open: Array<{ id: string; text: string; by: string }>
      }>
    }
  return { environments, events, started, post, read }
}

describe('the desk’s Setup, for each project’s environment', () => {
  it('draws a proposal written as its card diffs it, and applies it only where the card still holds', async () => {
    const { environments, events, post, read } = await desk()
    expect((await read()).wizard.projects.list).toEqual([
      expect.objectContaining({ project: 'shop', state: 'none' }),
    ])
    // Spelled with a flow list and no newline at the end: the card reads it as it is kept.
    await environments.propose('shop', 'test: pnpm test\ninstall: [pnpm install]', {
      by: 'shop/work-out',
      why: 'pnpm test passed in the box',
    })
    const first = await read()
    expect(first.wizard.projects.list[0]?.state).toBe('proposed')
    const card = first.blueprints[0]
    expect(card?.applied).toBeNull()
    expect(card?.open[0]?.text).toMatch(/^install:\n {2}- pnpm install\n/m)
    const id = card?.open[0]?.id as string

    // Drawn against something that no longer stands, refused in words.
    const stale = await post('/v1/setup/environments/apply', {
      project: 'shop',
      id,
      was: 'not-what-is-applied',
    })
    expect(stale.status).toBe(409)
    expect(String(stale.json.why)).toMatch(/changed since that card was drawn/)

    const applied = await post('/v1/setup/environments/apply', {
      project: 'shop',
      id,
      was: card?.was,
    })
    expect(applied).toEqual({ status: 200, json: { applied: id } })
    expect(events.some((one) => one.type === 'blueprint_applied')).toBe(true)
    expect((await read()).blueprints).toEqual([])
  })

  it('sets a proposal aside with the owner’s press', async () => {
    const { environments, events, post, read } = await desk()
    const one = await environments.propose('shop', 'test: make test\n', {
      by: 'orchestrator',
      why: '',
    })
    const done = await post('/v1/setup/environments/dismiss', {
      project: 'shop',
      id: one.id,
    })
    expect(done).toEqual({ status: 200, json: { dismissed: one.id } })
    expect(events.some((event) => event.type === 'blueprint_dismissed')).toBe(true)
    expect((await read()).blueprints).toEqual([])
  })

  it('shows a waiting blueprint only to a role that may apply it, and refuses anybody else’s Apply', async () => {
    const roles: Record<string, 'owner' | 'admin' | 'member'> = { u_owner: 'member' }
    const { environments, post, read } = await desk({ roleOf: (user) => roles[user] ?? null })
    const one = await environments.propose('shop', 'test: make test\n', { by: 'mia', why: '' })
    // The Inbox draws `blueprints` as rows with Apply: a member has none to see,
    // and no wizard either, so their Inbox offers no Setup that is not theirs.
    expect((await read()).blueprints).toEqual([])
    expect((await read()).wizard).toBeNull()
    const refused = await post('/v1/setup/environments/apply', {
      project: 'shop',
      id: one.id,
      was: '',
    })
    expect(refused.status).toBe(403)
    roles.u_owner = 'admin'
    expect((await read()).blueprints.map((project) => project.open[0]?.id)).toEqual([one.id])
    expect((await read()).wizard).not.toBeNull()
  })

  it('puts an agent to work on a project with the owner’s press, and only on one of the server’s projects', async () => {
    const { started, post } = await desk()
    const other = await post('/v1/setup/environments/setup', { project: 'elsewhere' })
    expect(other.status).toBe(400)
    const ok = await post('/v1/setup/environments/setup', { project: 'shop' })
    expect(ok).toEqual({ status: 200, json: { task: 'shop/work-out-its-environment' } })
    expect(started).toEqual(['shop'])
  })

  it('says why no agent can be put to work, where the owner’s Tade cannot start one', async () => {
    const { post } = await desk({
      setupAgent: async () => {
        throw new Error('your Tade on the server is not running to put an agent to work')
      },
    })
    const refused = await post('/v1/setup/environments/setup', { project: 'shop' })
    expect(refused.status).toBe(409)
    expect(String(refused.json.why)).toMatch(/not running/)
  })
})
