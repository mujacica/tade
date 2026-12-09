import { join } from 'node:path'
import { serverMachine } from '@tade/app/servers'
import { actOnServer, addOnServer, noteOnServer } from '@tade/app/wire/server-acts'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { SCRIPTED_PAGE, ScriptedServer } from '@tade/protocol/scripted'
import { Server } from '@tade/server'
import { NOT_ON_THE_SERVER_YET } from '@tade/server/acting'
import type { WebActing } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { linkedServers } from '../src/linked-servers.ts'
import { LOST } from '../src/server-attach.ts'

// The window's linked servers, read over `tade/1` from the protocol's scripted
// server — live, then from the copy kept here once the server has gone — and
// acted on, there and on a real Tade Server whose Tade says on every line it
// sends where each task and project stands; the person's orchestrator
// conversation read and said into, and a lane's terminal handed over as the
// command that takes it.

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

async function linkedTo(server: ScriptedServer, home: string, name: string): Promise<void> {
  const key = makeDeviceKey()
  const given = await askToLink({
    url: server.url,
    key: key.publicKey,
    label: 'laptop',
    kind: 'local',
  })
  await server.link.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(server.url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  await keepLinked(join(home, 'servers', name), {
    name,
    url: server.url,
    ...polled.linked,
    key,
    linked: '2026-12-09T12:00:00.000Z',
  })
}

describe('the linked servers the window reads', () => {
  it('reads each one’s tasks live, then shows the copy kept here once it has gone', async () => {
    const server = new ScriptedServer()
    await server.start()
    let up = true
    stops.push(async () => {
      if (up) await server.stop()
    })
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')

    const source = linkedServers(home)
    stops.push(() => source.close())
    let told = 0
    source.open(() => told++)
    await vi.waitFor(() => {
      const [one] = source.held()
      expect(one?.link).toBe('live')
      expect(one?.lines.map((line) => line.task)).toEqual(['demo/one', 'demo/two'])
    })
    expect(told).toBeGreaterThan(0)
    const first = source.held()
    expect(source.held()).toBe(first)

    server.backend.happen('demo/two')
    await vi.waitFor(() => expect(source.held()[0]?.lines).toHaveLength(3))
    const machine = serverMachine(source.held()[0]!)
    expect(machine.projects.map((one) => one.agents.map((agent) => agent.id))).toEqual([
      ['demo/one', 'demo/two'],
    ])

    await source.close()
    await server.stop()
    up = false

    // Offline: what was read is drawn from the copy, and the link says it is not up.
    const again = linkedServers(home)
    stops.push(() => again.close())
    again.open(() => {})
    await vi.waitFor(() => expect(again.held()[0]?.lines).toHaveLength(3))
    await vi.waitFor(() => expect(again.held()[0]?.link).not.toBe('live'))
  })

  it('acts on a task there with the `was` its lines sent, and a passkey verb through the press', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    const source = linkedServers(home)
    stops.push(() => source.close())
    source.open(() => {})
    await vi.waitFor(() => expect(source.held()[0]?.link).toBe('live'))
    await vi.waitFor(() => expect(source.held()[0]?.lines).toHaveLength(2))
    const said: string[] = []
    const opened: string[] = []
    const deps = {
      source,
      say: (one: string) => said.push(one),
      // The person, at the page it opened, pressing their passkey there.
      openLink: async (url: string) => {
        opened.push(url)
        server.backend.press(url)
      },
    }
    const agent = () => {
      const machine = serverMachine(source.held()[0]!)
      const one = machine.projects[0]!.agents.find((a) => a.id === 'demo/one')!
      return { machine, one }
    }

    // Where it stands is what the server sent with its line: the scripted world's `r1`.
    const first = agent()
    expect(first.one.rev).toBe('r1')
    expect(first.one.cannot.map((one) => one.verb)).not.toContain('park')
    const parked = await actOnServer(deps, 'next', 'park', {
      task: 'demo/one',
      was: first.one.rev,
      key: 'press-one-park',
      rev: first.machine.rev,
      parked: true,
    })
    expect(parked).toBe('next: parked')
    expect(server.backend.tasks.get('demo/one')?.parked).toBe(true)
    // What it answered is the next press's `was`, until a newer line says where it stands.
    await vi.waitFor(() => expect(agent().one.rev).toBe('r2'))

    // A press against an old picture is the server's to refuse, in its words.
    await expect(
      actOnServer(deps, 'next', 'park', {
        task: 'demo/one',
        was: 'r1',
        key: 'press-two-park',
        rev: first.machine.rev,
        parked: false,
      }),
    ).rejects.toThrow('next: the task moved on since your screen showed it')

    // The verb that asks for the passkey on the very press: the page is said and
    // opened here, and the act is answered once the person pressed it there.
    const commented = await actOnServer(deps, 'next', 'comment', {
      task: 'demo/one',
      was: agent().one.rev,
      key: 'press-three-comment',
      words: 'looks right to me',
    })
    expect(commented).toBe('next: commented')
    expect(opened).toHaveLength(1)
    expect(opened[0]?.startsWith(SCRIPTED_PAGE)).toBe(true)
    expect(said.some((one) => one.includes('asks for your passkey for this comment'))).toBe(true)
  })

  it('acts on a real Tade Server with what its Tade says on every line: a park, and words put in a queue', async () => {
    const server = await Server.open({
      home: tmp('tade-linked-real-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    stops.push(() => server.close())
    // The user's own Tade, as the heart's acting half answers: every verb a
    // call, recorded, checked against where it says the task stands.
    const ran: Array<[string, Record<string, unknown>]> = []
    const standing = new Map([['pay/fix', 't1']])
    const yours = new Proxy({} as WebActing, {
      get: (_, verb: string) =>
        verb === 'unlocked'
          ? () => true
          : async (call: Record<string, unknown>) => {
              ran.push([verb, call])
              return { did: true, rev: 't2', said: `${verb} done by your Tade` }
            },
    })
    const unhold = server.holdActs(server.owner, yours, {
      task: (task) => standing.get(task) ?? null,
      project: (project) => (project === 'pay' ? 'p1' : null),
    })
    // This machine, linked to it as the person would approve it at the desk.
    const key = makeDeviceKey()
    const device = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'the laptop',
      kind: 'local',
    })
    const here = tmp('tade-linked-servers-')
    await keepLinked(join(here, 'servers', 'ipax'), {
      name: 'ipax',
      url: `http://127.0.0.1:${server.port}`,
      device: device.id,
      user: server.owner,
      key,
      linked: '2026-12-09T12:00:00.000Z',
    })
    await server.append({
      type: 'task_named',
      actor: 'agent:pay/fix',
      for: server.owner,
      task: 'pay/fix',
    })

    const source = linkedServers(here)
    stops.push(() => source.close())
    source.open(() => {})
    await vi.waitFor(() => expect(source.held()[0]?.link).toBe('live'))
    await vi.waitFor(() => expect(source.held()[0]?.lines).toHaveLength(1))
    const machine = serverMachine(source.held()[0]!)
    const [pay] = machine.projects
    const fix = pay?.agents[0]
    expect(fix?.rev).toBe('t1')
    expect(pay?.rev).toBe('p1')
    expect(pay?.cannot).toEqual([])

    const deps = { source, say: () => {} }
    const parked = await actOnServer(deps, 'ipax', 'park', {
      task: 'pay/fix',
      was: fix!.rev,
      key: 'press-one-park',
      rev: machine.rev,
      parked: true,
    })
    expect(parked).toBe('ipax: park done by your Tade')
    expect(ran[0]).toEqual(['park', { task: 'pay/fix', was: 't1', parked: true }])

    // The `+` there: the words into that project's queue, with the `was` it sent.
    const added = await addOnServer(
      deps,
      { here: 'this machine', remotes: [machine] },
      'ipax',
      'pay',
      'refund the double charge',
    )
    expect(added).toBe('ipax: add done by your Tade')
    expect(ran[1]?.[0]).toBe('add')
    expect(ran[1]?.[1]).toMatchObject({
      project: 'pay',
      was: 'p1',
      words: 'refund the double charge',
    })

    // New note on that project: the note verb, read by the server's own table and
    // kept by your Tade there, never a tool call over a link.
    const noted = await noteOnServer(
      deps,
      { here: 'this machine', remotes: [machine] },
      'ipax',
      'pay',
      'refunds go to finance',
    )
    expect(noted).toBe('ipax: note done by your Tade')
    expect(ran[2]).toEqual([
      'note',
      { was: 'new', change: 'add', note: '', words: 'refunds go to finance', scope: 'pay' },
    ])

    // A server no node is linked to has no terminals, and says why rather than a command.
    expect(source.terminal('ipax', 'pay/fix/agent')).toContain('no node is linked to this server')

    // With no Tade of yours holding it, a note is the server's to refuse, in words.
    unhold()
    await expect(
      noteOnServer(deps, { here: 'this machine', remotes: [machine] }, 'ipax', 'pay', 'again'),
    ).rejects.toThrow(`ipax: ${NOT_ON_THE_SERVER_YET}`)
    expect(ran).toHaveLength(3)
  })

  it('reads your conversation there and says into it, and hands over the command that takes a lane', async () => {
    const server = new ScriptedServer()
    await server.start()
    let up = true
    stops.push(async () => {
      if (up) await server.stop()
    })
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    const source = linkedServers(home, {
      self: { command: '/usr/bin/node', args: ['/opt/tade/bin.ts'] },
    })
    stops.push(() => source.close())
    source.open(() => {})
    await vi.waitFor(() => expect(source.held()[0]?.link).toBe('live'))
    expect(source.held()[0]?.talk).toEqual([])

    await source.say('next', 'what is running?', 'say-once-key-1')
    await source.say('next', 'what is running?', 'say-once-key-1')
    await vi.waitFor(() =>
      expect(source.held()[0]?.talk?.map((one) => one.message?.text)).toEqual([
        'what is running?',
        'heard: what is running?',
      ]),
    )
    // Only that conversation: the tasks stream's lines are not in it.
    const talk = serverMachine(source.held()[0]!).talk
    expect(talk?.lines.map((one) => one.kind)).toEqual(['asked', 'reply'])

    expect(source.terminal('next', 'demo/echo/agent')).toEqual({
      command: '/usr/bin/node',
      args: ['/opt/tade/bin.ts', 'server', 'attach', 'demo/echo/agent', '--server', 'next'],
      lost: LOST,
    })
    expect(source.terminal('elsewhere', 'demo/echo/agent')).toBe(
      'elsewhere is not a linked server here',
    )

    await source.close()
    await server.stop()
    up = false
    // What was said is drawn from the copy kept here while it is offline.
    const again = linkedServers(home)
    stops.push(() => again.close())
    again.open(() => {})
    await vi.waitFor(() => expect(again.held()[0]?.talk).toHaveLength(2))
    await vi.waitFor(() => expect(again.held()[0]?.link).not.toBe('live'))
    await expect(again.say('next', 'still there?', 'say-once-key-2')).rejects.toThrow(
      'next is not linked right now',
    )
    expect(again.terminal('next', 'demo/echo/agent')).toContain('next is not linked right now')
  })

  it('says it where the servers it is linked to cannot be read, rather than drawing none', async () => {
    const source = linkedServers(tmp('tade-linked-servers-'), {
      list: async () => {
        throw new Error('device.json does not say which server and device this is')
      },
    })
    stops.push(() => source.close())
    source.open(() => {})
    await vi.waitFor(() =>
      expect(source.held()[0]?.said).toContain('device.json does not say which server'),
    )
  })
})
