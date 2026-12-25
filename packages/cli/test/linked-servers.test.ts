import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { serverMachine } from '@tade/app/servers'
import { actOnServer, addOnServer, noteOnServer } from '@tade/app/wire/server-acts'
import { serverDir } from '@tade/core/home'
import type { Item } from '@tade/protocol/frames'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked, readLinked, StreamCopy } from '@tade/protocol/linked'
import { askToLink, pollOnce, waitToBeLinked } from '@tade/protocol/linking'
import { ScriptedServer } from '@tade/protocol/scripted'
import { Server } from '@tade/server'
import { NOT_ON_THE_SERVER_YET } from '@tade/server/acting'
import type { WebActing } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { linkedServers, MOST_LINES } from '../src/linked-servers.ts'
import { LOST } from '../src/server-attach.ts'

// The window's linked servers, read over `tade/1` from the protocol's scripted
// server — live, then from the copy kept here once the server has gone — and
// acted on, there and on a real Tade Server whose Tade says on every line it
// sends where each task and project stands; the person's orchestrator
// conversation read and said into, and a lane's terminal handed over as the
// command that takes it.

const stops: (() => Promise<void>)[] = []

// Every wait here is on a real socket or a copy on disk: about a tenth of a
// second on an idle machine, and several seconds beside a full suite, where
// vitest's own one-second deadline failed a different pair of these on most
// runs. What it bounds is liveness, not speed (see `testTimeout`).
const until = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 20_000 })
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
    await until(() => {
      const [one] = source.held()
      expect(one?.link).toBe('live')
      expect(one?.lines.map((line) => line.task)).toEqual(['demo/one', 'demo/two'])
    })
    expect(told).toBeGreaterThan(0)
    const first = source.held()
    expect(source.held()).toBe(first)

    server.backend.happen('demo/two')
    await until(() => expect(source.held()[0]?.lines).toHaveLength(3))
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
    await until(() => expect(again.held()[0]?.lines).toHaveLength(3))
    await until(() => expect(again.held()[0]?.link).not.toBe('live'))
  })

  it('still draws an agent whose box line is older than the lines it holds, from its copy', async () => {
    const server = new ScriptedServer()
    await server.start()
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    await server.stop()

    // A long-running agent: its box made at the start of the copy, then more
    // model calls than the window holds, which say nothing of whether it runs.
    const at = (seq: number) => new Date(Date.UTC(2026, 10, 24) + seq * 1000).toISOString()
    const item = (seq: number, type: string, task: string, detail = {}): Item => ({
      seq,
      ts: at(seq),
      type,
      urgency: 'routine',
      actor: null,
      for: null,
      task,
      detail,
    })
    const items = [
      item(1, 'task_created', 'tade/long', { title: 'A long one' }),
      item(2, 'box_started', 'tade/long', { node: 'n1', box: 'b1' }),
      ...Array.from({ length: MOST_LINES + 10 }, (_, i) => item(i + 3, 'usage', 'tade/long')),
    ]
    await new StreamCopy(serverDir(home, 'next'), 'tasks').compact(items)

    const source = linkedServers(home)
    stops.push(() => source.close())
    source.open(() => {})
    await until(() => expect(source.held()[0]?.lines).toHaveLength(MOST_LINES))
    const agent = serverMachine(source.held()[0]!).projects[0]?.agents[0]
    expect(agent?.id).toBe('tade/long')
    expect(agent?.mark).toBe('working')
    expect(agent?.title).toBe('A long one')
  })

  it('puts this machine’s shares on a server that keeps them, again as they move, and answers its readers', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    const source = linkedServers(home)
    stops.push(() => source.close())
    const share = (n: number) => ({
      id: n.toString(16).padStart(16, '0'),
      digest: 'a'.repeat(64),
      task: 'shop/cart',
      document: 'plan.md',
      changes: false,
      comments: true,
      at: '2026-12-16T09:00:00.000Z',
      until: '2026-12-23T09:00:00.000Z',
    })
    let held = [share(1)]
    let moved: () => void = () => {}
    const asked: { share: string; by: string }[] = []
    source.offer?.({
      report: () => null,
      act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
      tell: async () => ({ outcome: null, again: false, refused: 'no words here' }),
      view: async () => ({ agent: null, refused: 'no look here' }),
      read: async () => ({ body: null, refused: 'no read here' }),
      shares: () => held,
      onShares: (told) => {
        moved = told
        return () => {
          moved = () => {}
        }
      },
      share: async (_server, ask, by) => {
        asked.push({ share: ask.share, by })
        return { body: '{"words":"# Plan"}', refused: null }
      },
    })
    source.open(() => {})
    await until(() => expect(source.held()[0]?.link).toBe('live'))
    // On the link: what it shares, whole, and the server's welcome said it keeps them.
    expect(source.held()[0]?.keepsShares).toBe(true)
    const device = [...server.backend.places.keys()][0] as string
    await until(() => expect(server.backend.placeShareLists.get(device)).toEqual([share(1)]))
    // And again the moment one moves here.
    held = [share(1), share(2)]
    moved()
    await until(() => expect(server.backend.placeShareLists.get(device)).toHaveLength(2))
    // A reader's read, relayed down, is this machine's to answer.
    const session = server.backend.places.get(device)
    expect(
      await session?.share?.(
        { share: share(2).id, name: 'shared document', query: '', comment: null },
        'link',
      ),
    ).toEqual({ body: '{"words":"# Plan"}', refused: null })
    expect(asked).toEqual([{ share: share(2).id, by: 'link' }])
    // And its people, for a share of this machine's, asked for and one of them picked.
    expect(source.held()[0]?.takesPicks).toBe(true)
    server.backend.people.push({ id: 'u_2', name: 'Ana' })
    const name = source.held()[0]?.name ?? ''
    const look = await source.people?.(name, { share: share(2).id, to: null })
    expect(look?.people).toEqual([{ id: 'u_2', name: 'Ana' }])
    const picked = await source.people?.(name, { share: share(2).id, to: 'u_2' })
    expect(picked?.said).toBe('Shared with Ana.')
    expect(server.backend.picked).toEqual([
      { device, share: share(2).id, to: 'u_2', until: share(2).until },
    ])
    await expect(source.people?.('elsewhere', { share: share(2).id, to: null })).rejects.toThrow(
      /not a linked server/,
    )
  })

  it('acts on a task there with the `was` its lines sent', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    const source = linkedServers(home)
    stops.push(() => source.close())
    source.open(() => {})
    await until(() => expect(source.held()[0]?.link).toBe('live'))
    await until(() => expect(source.held()[0]?.lines).toHaveLength(2))
    const deps = { source }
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
    await until(() => expect(agent().one.rev).toBe('r2'))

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
    await until(() => expect(source.held()[0]?.link).toBe('live'))
    await until(() => expect(source.held()[0]?.lines).toHaveLength(1))
    const machine = serverMachine(source.held()[0]!)
    const [pay] = machine.projects
    const fix = pay?.agents[0]
    expect(fix?.rev).toBe('t1')
    expect(pay?.rev).toBe('p1')
    expect(pay?.cannot).toEqual([])

    const deps = { source }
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
    await until(() => expect(source.held()[0]?.link).toBe('live'))
    expect(source.held()[0]?.talk).toEqual([])

    await source.say('next', 'what is running?', 'say-once-key-1')
    await source.say('next', 'what is running?', 'say-once-key-1')
    await until(() =>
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
    await until(() => expect(again.held()[0]?.talk).toHaveLength(2))
    await until(() => expect(again.held()[0]?.link).not.toBe('live'))
    await expect(again.say('next', 'still there?', 'say-once-key-2')).rejects.toThrow(
      'next is not linked right now',
    )
    expect(again.terminal('next', 'demo/echo/agent')).toContain('next is not linked right now')
  })

  it('says where its orchestrator’s turn stands, stops the one it named, and keeps it in the copy', async () => {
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
    source.open(() => {})
    await until(() => expect(source.held()[0]?.link).toBe('live'))
    expect(source.held()[0]?.turn).toBeNull()

    server.backend.thinking = true
    await source.say('next', 'think about the refunds', 'turn-key-0001')
    await until(() => expect(source.held()[0]?.turn?.busy).toBe(true))
    const turn = source.held()[0]!.turn!
    // The tab draws it thinking, and names the turn a stop is for.
    expect(serverMachine(source.held()[0]!).talk).toMatchObject({ busy: true, rev: `${turn.seq}` })
    // Turn lines are not messages: the conversation is still only what was said.
    expect(source.held()[0]?.talk?.map((one) => one.message?.text)).toEqual([
      'think about the refunds',
    ])
    await expect(source.interrupt('next', turn.seq + 1)).rejects.toThrow(/another/)
    await source.interrupt('next', turn.seq)
    await until(() => expect(source.held()[0]?.turn?.busy).toBe(false))
    expect(serverMachine(source.held()[0]!).talk?.busy).toBe(false)
    await expect(source.interrupt('elsewhere', 1)).rejects.toThrow('not a linked server here')

    await source.close()
    await server.stop()
    up = false
    // Read back from the copy: where it stood, never drawn as thinking while it is not linked.
    const again = linkedServers(home)
    stops.push(() => again.close())
    again.open(() => {})
    await until(() => expect(again.held()[0]?.turn).toMatchObject({ busy: false }))
    await expect(again.interrupt('next', turn.seq)).rejects.toThrow('next is not linked right now')
  })

  it('asks where each project stands, draws its queued work and schedules, and asks again as it moves', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    server.backend.standings.set('demo', {
      project: 'demo',
      queued: [
        {
          task: 'demo/two',
          told: 'Look at the refunds.',
          cut: 0,
          after: [{ task: 'demo/one', why: 'it builds on it' }],
          parked: false,
          at: '2030-01-02T09:00:00.000Z',
          state: { kind: 'held', on: null, because: 'there is already a box called two' },
          rev: 'w1',
        },
      ],
      queuedMore: 0,
      schedules: [
        {
          id: 'nightly',
          name: 'nightly',
          kind: 'agent',
          when: 'every night at 2',
          paused: false,
          next: '2026-12-10T02:00:00.000Z',
          clock: 's0.n0',
          timer: 't1',
        },
      ],
      schedulesMore: 0,
      checks: null,
      checksSaid: 'there is no checkout of it there to check',
    })
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    const source = linkedServers(home)
    stops.push(() => source.close())
    source.open(() => {})
    await until(() => expect(source.held()[0]?.standing?.get('demo')?.queued).toHaveLength(1))
    const machine = serverMachine(source.held()[0]!)
    const two = machine.projects[0]?.agents.find((agent) => agent.id === 'demo/two')
    expect(two).toMatchObject({
      queued: true,
      counts: 'queued',
      told: {
        words: 'Look at the refunds.',
        after: [{ task: 'demo/one', why: 'it builds on it' }],
        at: Date.parse('2030-01-02T09:00:00Z'),
        // How it stands there, by that machine's own rule, crosses whole.
        state: { kind: 'held', on: null, because: 'there is already a box called two' },
      },
    })
    expect(machine.projects[0]?.agents.find((agent) => agent.id === 'demo/one')?.queued).toBe(false)
    expect(machine.detail.schedules).toMatchObject([
      { id: 'nightly', project: 'demo', paused: false, next: Date.parse('2026-12-10T02:00:00Z') },
    ])

    // A line about the project is looked at again: here, the schedule paused there.
    server.backend.standings.set('demo', {
      ...server.backend.standings.get('demo')!,
      schedules: [{ ...server.backend.standings.get('demo')!.schedules[0]!, paused: true }],
    })
    server.backend.happen('demo/one')
    await until(() =>
      expect(serverMachine(source.held()[0]!).detail.schedules?.[0]?.paused).toBe(true),
    )
    // Where it no longer says, nothing of it is drawn as standing.
    server.backend.standings.delete('demo')
    server.backend.happen('demo/one')
    await until(() => expect(source.held()[0]?.standing?.has('demo')).toBe(false))
    expect(serverMachine(source.held()[0]!).projects[0]?.agents.every((one) => !one.queued)).toBe(
      true,
    )
  })

  it('links a server asked for from a page: where to approve it, then opened here once it is', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    const home = tmp('tade-linked-servers-')
    const source = linkedServers(home, {
      linking: {
        ask: askToLink,
        wait: (url, given) =>
          waitToBeLinked(url, given, {
            wait: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 20))),
          }),
      },
    })
    stops.push(() => source.close())
    source.open(() => {})
    await expect(source.link?.('ftp://nowhere', 'laptop')).rejects.toThrow(/not a server/)
    const asked = await source.link?.(server.url, 'laptop')
    expect(asked).toMatchObject({
      server: '127',
      code: expect.stringMatching(/^[B-Z]{4}-[B-Z]{4}$/),
    })
    expect(asked?.approve).toContain(server.url.replace(/\/$/, ''))
    // Nothing is kept until the person approves it at the desk.
    expect(await readLinked(serverDir(home, '127'))).toBeNull()
    await server.link.claim(asked?.code ?? '')!.finish(true)
    await until(async () => expect(await readLinked(serverDir(home, '127'))).not.toBeNull())
    await until(() => expect(source.held().map((one) => one.name)).toContain('127'))
    // And asked again, it is linked already.
    await expect(source.link?.(server.url, 'laptop')).rejects.toThrow(
      /linked to a server called 127/,
    )
  })

  it('says it where the servers it is linked to cannot be read, rather than drawing none', async () => {
    const source = linkedServers(tmp('tade-linked-servers-'), {
      list: async () => {
        throw new Error('device.json does not say which server and device this is')
      },
    })
    stops.push(() => source.close())
    source.open(() => {})
    await until(() =>
      expect(source.held()[0]?.said).toContain('device.json does not say which server'),
    )
  })

  it('forgets one: off the list at once, let go there, and nothing of it kept here', async () => {
    const server = new ScriptedServer()
    await server.start()
    stops.push(() => server.stop())
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')
    await linkedTo(server, home, 'other')
    const source = linkedServers(home)
    stops.push(() => source.close())
    source.open(() => {})
    await until(() => expect(source.held().map((one) => one.link)).toEqual(['live', 'live']))
    const was = (await readLinked(join(home, 'servers', 'next')))!.device

    const forgot = await source.forget('next')
    expect(forgot).toEqual({ server: 'next', url: server.url, device: was, letGo: 'left' })
    expect(source.held().map((one) => one.name)).toEqual(['other'])
    expect(existsSync(join(home, 'servers', 'next'))).toBe(false)
    expect(server.link.devicesOf('u_1').find((one) => one.id === was)?.revoked).toBe(true)
    await expect(source.forget('next')).rejects.toThrow('next is not a linked server here')

    // One a terminal forgot is let go of here, its folder already gone.
    await source.forgotten('other')
    expect(source.held()).toEqual([])
  })
})
