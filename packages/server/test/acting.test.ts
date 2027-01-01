import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '@tade/core'
import type { EventInput, TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import {
  makeOAuthStore,
  planServerRemoval,
  type ServerRemovalPlan,
  ServerRemovalRefused,
} from '@tade/mcp-broker'
import { declared, type OAuthGrant } from '@tade/mcp-core'
import type { WebActing } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  NOT_ON_THE_SERVER_YET,
  ServerActs,
  type SignInDoor,
  serverTaskRev,
  signInDoor,
} from '../src/acting.ts'

// The acts a device may ask of the server, in process: park and a tool
// server's browser sign-in are the ones that run; every other verb is answered
// in words while no Tade of the user's holds the server. No verb asks for a
// passkey of its own (the two doors, held over `tade/1` in `link.test.ts`).

const me = { user: 'u_1', device: '0123456789abcdef' }
let n = 0
const key = () => `k${String(++n).padStart(16, '0')}`

async function acts(
  signIn?: SignInDoor,
  owner?: (user: string) => boolean,
): Promise<{ home: string; acts: ServerActs; lines: EventInput[] }> {
  const home = tmp('tade-server-acts-')
  const dir = taskDir(home, 'pay/fix')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    'id: pay/fix\nproject: pay\nintent_spoken: fix it\ncreated: 2026-12-09T08:00:00.000Z\nparked: false\n',
  )
  const lines: EventInput[] = []
  const append = async (line: EventInput) => {
    lines.push(line)
    return { ...line, seq: lines.length } as unknown as TadeEvent
  }
  const opened = await ServerActs.open({ home, epoch: 'e1', append, tell: () => {}, signIn, owner })
  return { home, acts: opened, lines }
}

describe('what a device may ask the server to do', () => {
  it('passes the chosen first-start size to the same acting half as Away', async () => {
    const { acts: server } = await acts()
    const started: Parameters<WebActing['start']>[0][] = []
    const acting = {} as WebActing
    acting.start = async (call) => {
      started.push(call)
      return { did: true, rev: 'r2', said: 'started' }
    }
    server.hold(me.user, acting)
    const body = { task: 'pay/fix', was: 'r1', key: key(), rev: 0 }
    expect(await server.act(me, 'start', { ...body, size: 'giant' })).toMatchObject({
      refused: 'malformed',
    })
    expect(await server.act(me, 'start', { ...body, size: 'small' })).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    expect(await server.act(me, 'start', { ...body, key: key() })).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    expect(started).toEqual([
      { task: body.task, was: body.was, size: 'small' },
      { task: body.task, was: body.was },
    ])
  })

  it('parks a task once, says so in the journal, and refuses a screen that is out of date', async () => {
    const { home, acts: server, lines } = await acts()
    const was = (await serverTaskRev(home, 'pay/fix'))!
    const parked = await server.act(me, 'park', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      parked: true,
    })
    expect(parked).toMatchObject({ refused: null, again: false, outcome: { did: true } })
    expect(lines).toEqual([
      expect.objectContaining({
        type: 'web_did',
        task: 'pay/fix',
        detail: expect.objectContaining({ verb: 'park', parked: true }),
      }),
    ])
    const stale = await server.act(me, 'park', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      parked: false,
    })
    expect(stale.outcome).toMatchObject({ did: false })
    const gone = await server.act(me, 'park', {
      task: 'pay/gone',
      was,
      key: key(),
      rev: 0,
      parked: true,
    })
    expect(gone.outcome).toMatchObject({ did: false })
  })

  it('refuses in words a verb it has not got, one it does not run yet, one that needs a passkey, and a reused key', async () => {
    const { home, acts: server } = await acts()
    const was = (await serverTaskRev(home, 'pay/fix'))!
    expect(await server.act(me, 'fly', {})).toMatchObject({ refused: 'there is no verb fly' })
    expect(await server.act(me, 'park', { nonsense: true })).toMatchObject({ refused: 'malformed' })
    const stop = await server.act(me, 'stop', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      confirm: true,
    })
    expect(stop.outcome).toMatchObject({ did: false, said: NOT_ON_THE_SERVER_YET })
    const comment = await server.act(me, 'comment', {
      project: 'pay',
      was,
      key: key(),
      rev: 0,
      review: 12,
      thread: 't1',
      as: 'a-reviewer',
      words: 'looks right',
    })
    // No verb asks a passkey of its own: one a server once asked it for is answered like the rest.
    expect(comment).toMatchObject({ refused: null, outcome: { said: NOT_ON_THE_SERVER_YET } })
    const once = key()
    await server.act(me, 'park', { task: 'pay/fix', was, key: once, rev: 0, parked: true })
    expect(
      await server.act(me, 'park', { task: 'pay/fix', was, key: once, rev: 0, parked: false }),
    ).toMatchObject({
      refused: 'that key was used for a different act',
    })
  })

  it('runs what the away view once asked a passkey on the press for, on the device’s session alone', async () => {
    const home = tmp('tade-server-acts-')
    const server = await ServerActs.open({
      home,
      epoch: 'e1',
      append: async (line) => ({ ...line, seq: 1 }) as unknown as TadeEvent,
      tell: () => {},
    })
    const ran: string[] = []
    const acting = new Proxy({} as WebActing, {
      get: (_target, name) => async () => {
        ran.push(String(name))
        return { did: true, rev: 'r2', said: 'done' }
      },
    })
    server.hold(me.user, acting)
    const set = { machine: 'here', was: 'r1', rev: 0, setting: 'agents.commit', value: 'never' }
    const update = { machine: 'here', was: 'r1', rev: 0, what: 'check' }
    expect(await server.act(me, 'set', { ...set, key: key() })).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    expect(await server.act(me, 'update', { ...update, key: key() })).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    expect(ran).toEqual(['set', 'update'])
  })

  it('allows the reload verb for the owner and refuses it for a paired guest', async () => {
    const { acts: server } = await acts(undefined, (user) => user === me.user)
    const ran: string[] = []
    const acting = new Proxy({} as WebActing, {
      get: (_target, name) => async () => {
        ran.push(String(name))
        return { did: true, rev: 'r2', said: 'done' }
      },
    })
    server.hold(me.user, acting)
    const body = { machine: 'here', was: '0', rev: 0, stops: 0, confirm: true }
    expect(await server.act(me, 'reload', { ...body, key: key() })).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    expect(
      await server.act({ user: 'u_2', device: 'fedcba9876543210' }, 'reload', {
        ...body,
        key: key(),
      }),
    ).toMatchObject({ refused: 'only the owner may reload Tade from Away' })
    expect(await server.act(me, 'reload', { ...body, key: key(), place: 'laptop' })).toMatchObject({
      outcome: null,
      refused: 'only a proven owner device may reload Tade',
    })
    expect(ran).toEqual(['reload'])
  })

  it('begins a tool server’s browser sign-in on the server’s own door, and refuses in words where it cannot', async () => {
    const begun: string[] = []
    const door: SignInDoor = {
      rows: async () => [
        { name: 'figma', title: 'Figma', about: 'Designs', signedIn: false, problem: null },
        { name: 'linear', title: 'Linear', about: 'Issues', signedIn: true, problem: null },
        {
          name: 'broken',
          title: 'Broken',
          about: '',
          signedIn: null,
          problem: 'the grant store could not be read',
        },
      ],
      begin: async (user, server) => {
        begun.push(`${user}:${server}`)
        return 'https://figma.com/oauth/authorize?state=abc123'
      },
    }
    const { acts: server } = await acts(door)
    const connect = (name: string, was: string) =>
      server.act(me, 'connect', { machine: 'here', name, was, key: key(), rev: 0 })
    // Begun for the asking user, and answered with the address their browser is sent to.
    const did = await connect('figma', 'unsigned')
    expect(did).toMatchObject({
      refused: null,
      again: false,
      outcome: { did: true, rev: 'unsigned' },
    })
    expect(did.outcome?.said).toContain('https://figma.com/oauth/authorize?state=abc123')
    expect(begun).toEqual(['u_1:figma'])
    // A screen that moved on is an answer, kept by its key like any other.
    const stale = await connect('figma', 'signed')
    expect(stale).toMatchObject({ refused: null, outcome: { did: false, rev: 'unsigned' } })
    expect(begun).toEqual(['u_1:figma'])
    // Connected already is an answer, not a second sign-in.
    const already = await connect('linear', 'signed')
    expect(already.outcome).toMatchObject({ did: false, said: 'It is connected already.' })
    // No such server that is on and signs in through a browser.
    const none = await connect('nope', 'unsigned')
    expect(none.outcome?.did).toBe(false)
    expect(begun).toEqual(['u_1:figma'])
    // A grant that could not be read is refused in words, never read as no sign-in.
    const unread = await connect('broken', 'unsigned')
    expect(unread.outcome).toBeNull()
    expect(unread.refused).toContain('could not be read')
    // Every other verb but park is still refused as before.
    const stop = await server.act(me, 'stop', {
      task: 'pay/fix',
      was: 'r1',
      key: key(),
      rev: 0,
      confirm: true,
    })
    expect(stop.outcome).toMatchObject({ did: false, said: NOT_ON_THE_SERVER_YET })
  })

  it('refuses connect in words where the server begins no browser sign-in', async () => {
    const { acts: server } = await acts()
    const refused = await server.act(me, 'connect', {
      machine: 'here',
      name: 'figma',
      was: 'unsigned',
      key: key(),
      rev: 0,
    })
    expect(refused.outcome).toBeNull()
    expect(refused.refused).toContain('begins no browser sign-in')
  })

  it('removes a tool server for the owner alone, and journals the deletion without its key', async () => {
    const removed: string[] = []
    const plan: ServerRemovalPlan = {
      name: 'unsampled',
      title: 'Unsampled',
      from: 'yours',
      on: false,
      custom: true,
      rev: 'r1',
      what: 'the whole mcp.servers.unsampled entry and the kept key',
      said: 'Unsampled and any kept credentials were removed.',
      writes: [
        { key: 'mcp.servers.unsampled', value: undefined },
        { key: 'extensions.mcp-unsampled.key', value: undefined, secret: true },
      ],
    }
    const door: SignInDoor = {
      rows: async () => [],
      begin: async () => '',
      remove: async (user, server, was) => {
        removed.push(`${user}:${server}:${was}`)
        return plan
      },
    }
    const { home, acts: server, lines } = await acts(door, (user) => user === me.user)
    writeFileSync(
      join(home, 'config.yaml'),
      'mcp:\n  servers:\n    unsampled:\n      enabled: false\nextensions:\n  mcp-unsampled:\n    key: never-journal-this\n',
    )
    const body = {
      machine: 'here',
      name: 'unsampled',
      was: 'r1',
      confirm: true,
      key: key(),
      rev: 0,
    }
    const guest = { user: 'u_2', device: 'fedcba9876543210' }
    expect(await server.act(guest, 'delete', { ...body, key: key() })).toMatchObject({
      outcome: null,
      refused: 'only the owner may delete a tool server from Away',
    })
    expect(await server.act(me, 'delete', { ...body, key: key(), confirm: false })).toMatchObject({
      outcome: null,
      refused: 'malformed',
    })
    expect(removed).toEqual([])
    const once = key()
    const did = await server.act(me, 'delete', { ...body, key: once })
    expect(did).toMatchObject({
      refused: null,
      outcome: { did: true, rev: 'gone', said: plan.said },
    })
    expect(await server.act(me, 'delete', { ...body, key: once })).toMatchObject({
      again: true,
      outcome: { did: true },
    })
    expect(removed).toEqual(['u_1:unsampled:r1'])
    const changes = lines.filter((line) => line.type === 'config_changed')
    expect(changes).toHaveLength(2)
    expect(changes.map((line) => line.detail)).toEqual([
      {
        path: 'mcp.servers.unsampled',
        was: 'set',
        now: '',
        by: `device ${me.device}`,
      },
      {
        path: 'extensions.mcp-unsampled.key',
        was: 'set',
        now: 'not set',
        by: `device ${me.device}`,
      },
    ])
    expect(JSON.stringify(lines)).not.toContain('never-journal-this')
  })

  it('answers a removal screen that moved on, and refuses one with no door', async () => {
    const moved: SignInDoor = {
      rows: async () => [],
      begin: async () => '',
      remove: async () => {
        throw new ServerRemovalRefused(
          'moved',
          'Unsampled changed since this screen showed it',
          'r2',
        )
      },
    }
    const { acts: server } = await acts(moved, (user) => user === me.user)
    const body = {
      machine: 'here',
      name: 'unsampled',
      was: 'r1',
      confirm: true,
      key: key(),
      rev: 0,
    }
    expect(await server.act(me, 'delete', body)).toMatchObject({
      refused: null,
      outcome: { did: false, rev: 'r2', said: 'Unsampled changed since this screen showed it' },
    })
    const { acts: without } = await acts(undefined, (user) => user === me.user)
    expect(await without.act(me, 'delete', { ...body, key: key() })).toMatchObject({
      outcome: null,
      refused: 'this server has no door for removing a tool server',
    })
  })

  it('uses the real config path and removes only the asking user’s kept grant', async () => {
    const home = tmp('tade-server-remove-')
    const configPath = join(home, 'config.yaml')
    writeFileSync(
      configPath,
      'mcp:\n  servers:\n    unsampled:\n      url: https://mcp.invalid/mcp\n      enabled: false\nextensions:\n  mcp-unsampled:\n    key: never-journal-this\n',
    )
    const loaded = await loadConfig(configPath)
    if (!loaded.ok) throw new Error('the test config would not load')
    const declaration = declared({ servers: loaded.config.mcp.servers }).find(
      (one) => one.declaration.name === 'unsampled',
    )?.declaration
    if (!declaration) throw new Error('the test server would not be declared')
    const store = makeOAuthStore('file', { home })
    const grant: OAuthGrant = {
      client: { client_id: 'client-1', redirect_uris: ['http://127.0.0.1/cb'] },
      tokens: { access_token: 'access-secret', refresh_token: 'refresh-secret' },
    }
    await store.write(declaration, grant, me.user)
    await store.write(declaration, grant, 'u_2')
    const plan = await planServerRemoval(
      { configPath, file: { store, user: me.user } },
      'unsampled',
    )
    if (!plan) throw new Error('the test server has no removal plan')
    const lines: EventInput[] = []
    const server = await ServerActs.open({
      home,
      epoch: 'e1',
      append: async (line) => {
        lines.push(line)
        return { ...line, seq: lines.length } as unknown as TadeEvent
      },
      tell: () => {},
      signIn: signInDoor(home, () => null),
      owner: (user) => user === me.user,
    })
    const did = await server.act(me, 'delete', {
      machine: 'here',
      name: 'unsampled',
      was: plan.rev,
      confirm: true,
      key: key(),
      rev: 0,
    })
    expect(did).toMatchObject({ refused: null, outcome: { did: true, rev: 'gone' } })
    const after = await loadConfig(configPath)
    if (!after.ok) throw new Error('the config after removal would not load')
    expect(after.config.mcp.servers.unsampled).toBeUndefined()
    expect(after.config.extensions['mcp-unsampled']?.key).toBeUndefined()
    expect(await store.read(declaration, me.user)).toBeNull()
    expect(await store.read(declaration, 'u_2')).toEqual(grant)
    expect(lines.filter((line) => line.type === 'config_changed')).toHaveLength(2)
    expect(JSON.stringify(lines)).not.toContain('never-journal-this')
    expect(JSON.stringify(lines)).not.toContain('access-secret')
    expect(JSON.stringify(lines)).not.toContain('refresh-secret')
  })
})
