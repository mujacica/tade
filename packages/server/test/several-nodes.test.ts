import type { TadeEvent } from '@tade/core'
import { NodeRefused, type NodeReport } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { agentLane, boxFor, Nodes } from '../src/nodes.ts'

// Phase 5 (design §11): a server with more than one node places each box by
// the router over what its nodes last reported, takes a node silent for a
// minute as lost and starts its tasks again on another, puts right what a
// lost node still holds when it comes back, drains a node, bursts to a hosted
// one only when the owner allows it, and hands each node what the others spent.

const MINUTE = 60_000

interface Fake {
  name: string
  asked: { verb: string; body: Record<string, unknown> }[]
  boxes: Map<string, string>
  session: NodeSession
  link(): void
  report(over?: Partial<NodeReport>): Promise<void>
}

function world() {
  let now = Date.parse('2026-12-13T12:00:00Z')
  const lines: { type: string; task?: string | null; detail?: Record<string, unknown> }[] = []
  let usage: TadeEvent[] = []
  const nodes = new Nodes({
    append: async (input) => lines.push(input),
    clock: () => now,
    machine: null,
    usage: async (after) => usage.filter((event) => event.seq > after),
  })
  const fake = (name: string, base: Partial<NodeReport> = {}): Fake => {
    const asked: Fake['asked'] = []
    const boxes = new Map<string, string>()
    const session: NodeSession = {
      device: `d_${name}`,
      ask: (async (verb: string, body: Record<string, unknown>) => {
        asked.push({ verb, body })
        if (verb === 'boxes')
          return {
            boxes: [...boxes].map(([box, task]) => ({
              box,
              task,
              state: 'running',
              lanes: [{ lane: agentLane(task), alive: true }],
            })),
          }
        if (verb === 'start') {
          boxes.set(body.box as string, body.task as string)
          return { box: body.box, provider: 'gvisor', boundary: 'userspace-kernel' }
        }
        if (verb === 'stop') {
          boxes.delete(body.box as string)
          return { box: body.box }
        }
        if (verb === 'launch') return { lane: body.lane }
        if (verb === 'drain') return { draining: body.draining }
        if (verb === 'limits' && name === 'old')
          throw new NodeRefused('this node does not do limits yet')
        if (verb === 'limits' && name === 'broken') throw new Error('socket closed')
        return {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    }
    const one: Fake = {
      name,
      asked,
      boxes,
      session,
      link: () => {
        nodes.join({} as never, session)
      },
      report: (over = {}) =>
        nodes.reported(session.device, name, {
          provider: { name: 'gvisor', boundary: 'userspace-kernel', billing: 'own-hardware' },
          labels: [],
          boxes: [...boxes].map(([box, task]) => ({ box, task, working: true })),
          maxBoxes: 4,
          load: 0,
          cpus: 8,
          memoryFree: 16 * 1024 ** 3,
          diskFree: 100 * 1024 ** 3,
          environments: [],
          mirrors: [],
          machine: null,
          version: '0.5.0',
          draining: false,
          ...base,
          ...over,
        }),
    }
    return one
  }
  return {
    nodes,
    lines,
    fake,
    tick: (ms: number) => {
      now += ms
    },
    spend: (events: TadeEvent[]) => {
      usage = [...usage, ...events]
    },
  }
}

const start = (task: string, prompt = 'fix it') => ({
  task,
  person: null,
  harness: 'pi',
  route: 'anthropic' as const,
  prompt,
})

describe('a server with several nodes', () => {
  it('places a box on the least busy node that fits, and says why', async () => {
    const w = world()
    const a = w.fake('a', { load: 7 })
    const b = w.fake('b')
    a.link()
    b.link()
    await a.report()
    await b.report()
    const where = await w.nodes.start(start('shop/one'))
    expect(where.node).toBe('d_b')
    const started = w.lines.find((line) => line.type === 'box_started')
    expect(started?.detail).toMatchObject({ node: 'd_b', placed: 'b is the least busy that fits' })
  })

  it('says what each node last said it is labelled with, linked or not', async () => {
    const w = world()
    const mac = w.fake('mac', { labels: ['os-macos', 'arch-arm64', 'xcode'] })
    const box = w.fake('box', { labels: ['os-linux', 'arch-x64', 'docker'] })
    mac.link()
    box.link()
    await mac.report()
    await box.report()
    expect(w.nodes.labelled().map(({ name, labels }) => ({ name, labels }))).toEqual([
      { name: 'mac', labels: ['os-macos', 'arch-arm64', 'xcode'] },
      { name: 'box', labels: ['os-linux', 'arch-x64', 'docker'] },
    ])
    expect(w.nodes.labelled().every((one) => typeof one.heardAt === 'string')).toBe(true)
  })

  it('places work that needs a label only on a node labelled with it, and says why none can take it', async () => {
    const w = world()
    const mac = w.fake('mac', { labels: ['os-macos', 'xcode'], load: 7 })
    const box = w.fake('box', { labels: ['os-linux', 'docker'] })
    mac.link()
    box.link()
    await mac.report()
    await box.report()
    // The less busy node is passed over: it has no Xcode.
    expect((await w.nodes.start({ ...start('app/ios'), needs: ['xcode'] })).node).toBe('d_mac')
    expect(w.nodes.unmet(['xcode'])).toBeNull()
    expect(w.nodes.unmet([])).toBeNull()
    const why = w.nodes.unmet(['gpu'])
    expect(why).toMatch(/^it needs gpu, and no node can take it: /)
    expect(why).toContain('mac is not labelled gpu')
    expect(why).toContain('box is not labelled gpu')
    await expect(w.nodes.start({ ...start('app/train'), needs: ['gpu'] })).rejects.toThrow(
      'box is not labelled gpu',
    )
  })

  it('places nothing on a drained node, and says so where nothing fits', async () => {
    const w = world()
    const a = w.fake('a')
    a.link()
    await a.report()
    await w.nodes.drain('a', true)
    expect(a.asked.map((one) => one.verb)).toContain('drain')
    expect(w.lines.map((line) => line.type)).toContain('node_drained')
    expect(w.nodes.nowhere()).toMatch(
      /waiting for room on a node — no node can take it: a is draining/,
    )
    await expect(w.nodes.start(start('shop/two'))).rejects.toThrow('a is draining')
    await w.nodes.drain('a', false)
    expect(w.nodes.nowhere()).toBeNull()
  })

  it('takes a node silent for a minute as lost, starts its task on another, and stops it there when it comes back', async () => {
    const w = world()
    const a = w.fake('a')
    const b = w.fake('b', { load: 7 })
    a.link()
    b.link()
    await a.report()
    await b.report()
    expect((await w.nodes.start(start('shop/fix', 'make the refund test pass'))).node).toBe('d_a')
    await a.report()
    // a goes quiet; b keeps reporting.
    w.tick(30_000)
    await b.report()
    expect(await w.nodes.sweepLost()).toEqual([])
    w.tick(31_000)
    await b.report()
    expect(await w.nodes.sweepLost()).toEqual(['shop/fix'])

    const lost = w.lines.find((line) => line.type === 'node_lost')
    expect(lost?.detail).toMatchObject({ node: 'a', tasks: ['shop/fix'] })
    const moved = w.lines.filter((line) => line.type === 'box_started').at(-1)
    expect(moved?.detail).toMatchObject({ node: 'd_b', movedFrom: 'a' })
    const launched = b.asked.find((one) => one.verb === 'launch')
    expect(launched?.body.prompt).toMatch(/^The node your box was on, a, went silent/)
    expect(launched?.body.prompt).toContain('make the refund test pass')
    // Lost once: a second look finds nothing new.
    expect(await w.nodes.sweepLost()).toEqual([])

    // a comes back, still holding the box: stopped there, so the task has one agent.
    await a.report()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(w.lines.map((line) => line.type)).toContain('node_back')
    expect(a.asked).toContainEqual({ verb: 'stop', body: { box: boxFor('shop/fix') } })
    expect(a.boxes.size).toBe(0)
    expect(b.boxes.has(boxFor('shop/fix'))).toBe(true)
  })

  it('says, rather than guesses, where a lost node held a task this server did not start', async () => {
    const w = world()
    const a = w.fake('a')
    const b = w.fake('b')
    a.link()
    b.link()
    a.boxes.set(boxFor('shop/old'), 'shop/old')
    await a.report()
    w.tick(MINUTE)
    await b.report()
    expect(await w.nodes.sweepLost()).toEqual([])
    const warned = w.lines.find((line) => line.type === 'warning')
    expect(String(warned?.detail?.message)).toMatch(/shop\/old's box was on a, which is lost/)
  })

  it('says of a lost node which boxes moved where and which wait and why, as the Inbox reads it', async () => {
    const w = world()
    const a = w.fake('a')
    const b = w.fake('b', { load: 7 })
    a.link()
    b.link()
    await a.report()
    await b.report()
    await w.nodes.start(start('shop/fix'))
    // One this server did not start in its life: nothing to start it again with.
    a.boxes.set(boxFor('shop/old'), 'shop/old')
    await a.report()
    expect(w.nodes.lost()).toEqual([])
    w.tick(MINUTE + 1_000)
    await b.report()
    expect(await w.nodes.sweepLost()).toEqual(['shop/fix'])

    // Started again on b, but b has not reported it yet: moved, and where is not said until it is.
    expect(w.nodes.lost()).toEqual([
      {
        name: 'a',
        lostAt: new Date(Date.parse('2026-12-13T12:00:00Z') + MINUTE + 1_000).toISOString(),
        provider: 'gvisor',
        boxes: [
          { task: 'shop/fix', state: 'moved', to: null, why: null },
          {
            task: 'shop/old',
            state: 'waits',
            to: null,
            why: 'this server did not start it in this run, so it is not started again by itself',
          },
        ],
      },
    ])
    await b.report()
    expect(w.nodes.lost()[0]?.boxes[0]).toEqual({
      task: 'shop/fix',
      state: 'moved',
      to: 'b',
      why: null,
    })

    // A person starts the one that waited (the Inbox's Start it again): placed on b, never a,
    // and moved from a, so a's box is stopped if it comes back.
    expect((await w.nodes.start(start('shop/old'))).node).toBe('d_b')
    const moved = w.lines.filter((line) => line.type === 'box_started').at(-1)
    expect(moved?.detail).toMatchObject({ node: 'd_b', movedFrom: 'a' })
    expect(w.nodes.lost()[0]?.boxes.map((box) => box.state)).toEqual(['moved', 'moved'])
    await a.report()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(a.asked).toContainEqual({ verb: 'stop', body: { box: boxFor('shop/old') } })
    expect(w.nodes.lost()).toEqual([])
  })

  it('says why a box that could not be started again elsewhere waits, in the start’s own words', async () => {
    const w = world()
    const a = w.fake('a')
    a.link()
    await a.report()
    await w.nodes.start(start('shop/fix'))
    await a.report()
    w.tick(MINUTE + 1_000)
    // No other node: nowhere to start it again.
    expect(await w.nodes.sweepLost()).toEqual([])
    const [box] = w.nodes.lost()[0]?.boxes ?? []
    expect(box?.state).toBe('waits')
    expect(box?.why).toBeTruthy()
    expect(box?.why).not.toMatch(/did not start it in this run/)
  })

  it('bursts to a hosted node only when the owner allows it and its month has money left', async () => {
    const w = world()
    const home = w.fake('home', { maxBoxes: 1 })
    const cloud = w.fake('cloud', {
      provider: { name: 'hosted', boundary: 'vm', billing: 'active-cpu' },
    })
    home.link()
    cloud.link()
    await home.report()
    await cloud.report()
    await w.nodes.start(start('shop/a'))
    await home.report()
    await expect(w.nodes.start(start('shop/b'))).rejects.toThrow(/nodes.burst.allowed/)
    w.nodes.burstFrom(() => ({ allowed: true, monthUsd: 20 }))
    expect((await w.nodes.start(start('shop/b'))).node).toBe('d_cloud')
  })

  it('hands each node what every other node spent, so a person’s day holds across them', async () => {
    const w = world()
    const a = w.fake('a')
    const b = w.fake('b')
    a.link()
    b.link()
    const at = '2026-12-13T11:00:00Z'
    const line = (seq: number, node: string, usd: number) =>
      ({
        seq,
        ts: at,
        type: 'usage',
        urgency: 'routine',
        task: 'shop/x',
        lane: null,
        run: null,
        actor: 'agent:shop/x',
        for: 'u_bea',
        detail: { node, model: 'unpriced/model', input: 1, output: 1, providerUsd: usd },
      }) as unknown as TadeEvent
    w.spend([line(1, 'a', 35), line(2, 'b', 3)])
    await b.report()
    const ledger = b.asked.find((one) => one.verb === 'ledger')
    expect(ledger?.body).toMatchObject({ persons: { u_bea: { usd: 35 } }, org: { usd: 35 } })
    await a.report()
    expect(a.asked.find((one) => one.verb === 'ledger')?.body).toMatchObject({
      persons: { u_bea: { usd: 3 } },
    })
  })
  it('says the fleet as Boxes & nodes draws it: whose each box is, its agent, the month, a drain by whom, and a lost node whose boxes all moved', async () => {
    const w = world()
    const a = w.fake('a')
    const b = w.fake('b', { load: 7 })
    a.link()
    b.link()
    await a.report()
    await b.report()
    await w.nodes.start(start('shop/fix'))
    // Mia's Tade says the task is hers; the owner's knows nothing of it.
    w.nodes.claim((task) => (task === 'shop/fix' ? true : null), 'u_mia')
    w.nodes.claim(() => null)
    w.nodes.told('d_a', agentLane('shop/fix'), {
      task: 'shop/fix',
      run: 'r_1',
      startedAt: 1,
      turn: 'running',
      inLane: null,
      did: [{ at: 2, tool: 'Edit', about: 'Editing refund.ts', ok: true }],
      ends: [],
    })
    w.spend([
      {
        seq: 1,
        ts: '2026-12-13T11:00:00Z',
        type: 'usage',
        urgency: 'routine',
        task: 'shop/fix',
        lane: null,
        run: null,
        actor: 'agent:shop/fix',
        for: 'u_mia',
        detail: { node: 'a', model: 'unpriced/model', input: 1, output: 1, providerUsd: 2.5 },
      } as unknown as TadeEvent,
    ])
    await a.report()
    const [first, second] = await w.nodes.fleetNow()
    expect(first).toMatchObject({
      name: 'a',
      linked: true,
      lostAt: null,
      local: null,
      draining: false,
      spent: { usd: 2.5 },
      lost: null,
      boxes: [
        {
          box: boxFor('shop/fix'),
          task: 'shop/fix',
          working: true,
          claimed: true,
          person: 'u_mia',
          doing: { turn: 'running', last: 'Editing refund.ts' },
          movedFrom: null,
        },
      ],
    })
    expect(second).toMatchObject({ name: 'b', boxes: [], spent: { usd: 0 } })

    // Drained from the desk: written as whoever pressed, and said at once.
    await w.nodes.drain('a', true, 'u_ada')
    expect(w.lines.filter((line) => line.type === 'node_drained').at(-1)).toMatchObject({
      actor: 'u_ada',
      detail: { node: 'a', draining: true },
    })
    expect((await w.nodes.fleetNow())[0]?.draining).toBe(true)

    // a goes silent and its one box moves to b: the Inbox has nothing to ask, and the fleet still says it.
    w.tick(MINUTE + 1_000)
    await b.report()
    expect(await w.nodes.sweepLost()).toEqual(['shop/fix'])
    await b.report()
    const [lost, moved] = await w.nodes.fleetNow()
    expect(lost?.lostAt).not.toBeNull()
    // Last seen at its last report, a minute and more before it was taken as lost.
    expect(lost?.heardAt).toBe('2026-12-13T12:00:00.000Z')
    expect(lost?.lost).toEqual([{ task: 'shop/fix', state: 'moved', to: 'b', why: null }])
    expect(moved?.boxes).toMatchObject([{ task: 'shop/fix', person: 'u_mia', movedFrom: 'a' }])
    // Its agent's last word was the lost node's, so nothing is said of what it does on b yet.
    expect(moved?.boxes[0]?.doing).toBeNull()
  })
})

describe('the server’s budgets', () => {
  it('hands every node a person’s day, the month and a turn as the owner’s config says them, on each report', async () => {
    const w = world()
    const a = w.fake('a')
    a.link()
    await a.report()
    // Nothing says yet: the node holds its own.
    expect(a.asked.some((one) => one.verb === 'limits')).toBe(false)
    let said: { personDayUsd: number; orgMonthUsd: number; turnUsd: number | null } = {
      personDayUsd: 25,
      orgMonthUsd: 300,
      turnUsd: null,
    }
    const stop = w.nodes.limitsFrom(async () => said)
    await a.report()
    expect(a.asked.filter((one) => one.verb === 'limits').map((one) => one.body)).toEqual([
      { personDayUsd: 25, orgMonthUsd: 300, turnUsd: null },
    ])
    // Changed in the config: the next report carries it.
    said = { personDayUsd: 60, orgMonthUsd: 900, turnUsd: 2.5 }
    await a.report()
    expect(a.asked.filter((one) => one.verb === 'limits').at(-1)?.body).toEqual(said)
    stop()
    const before = a.asked.length
    await a.report()
    expect(a.asked.slice(before).some((one) => one.verb === 'limits')).toBe(false)
  })

  it('lets a node older than the verb hold its own in silence, and says once of one that could not be told', async () => {
    const w = world()
    const old = w.fake('old')
    const broken = w.fake('broken')
    old.link()
    broken.link()
    w.nodes.limitsFrom(async () => ({ personDayUsd: 25, orgMonthUsd: 300 }))
    await old.report()
    await broken.report()
    await broken.report()
    const said = w.lines
      .filter((one) => one.type === 'warning')
      .map((one) => String(one.detail?.message))
    expect(said).toEqual([
      "broken could not be told this server's budgets, so it holds its own for now: socket closed",
    ])
  })
})

describe('a team’s server', () => {
  it('places no box on a node with no walls, and names it as what keeps the server from being a team’s', async () => {
    const w = world()
    const bare = w.fake('bare', {
      provider: { name: 'none', boundary: 'none', billing: 'own-hardware' },
    })
    const walled = w.fake('walled', { load: 7 })
    bare.link()
    walled.link()
    await bare.report()
    await walled.report()
    expect(w.nodes.unbounded()).toEqual(['bare'])
    // Personal: the least busy, walls or none.
    expect((await w.nodes.start(start('shop/one'))).node).toBe('d_bare')
    w.nodes.boundaryFrom(() => 'userspace-kernel')
    expect((await w.nodes.start(start('shop/two'))).node).toBe('d_walled')
  })

  it('answers a boxed agent’s tools by the Tade whose task it is, and the owner’s any other', async () => {
    const w = world()
    const a = w.fake('a')
    a.link()
    const doing = (task: string) => ({
      task,
      run: `r-${task.split('/')[1]}`,
      startedAt: 0,
      turn: 'running' as const,
      inLane: null,
      did: [],
      ends: [],
    })
    w.nodes.told('d_a', agentLane('shop/beas'), doing('shop/beas'))
    w.nodes.told('d_a', agentLane('shop/owners'), doing('shop/owners'))
    w.nodes.answerCalls(async () => 'the owner’s Tade')
    w.nodes.answerCalls(
      async () => 'Bea’s Tade',
      (task) => task === 'shop/beas',
    )
    const call = (task: string) =>
      w.nodes.call('d_a', {
        lane: agentLane(task),
        task,
        run: `r-${task.split('/')[1]}`,
        cwd: '/w',
        tool: 'tade_status',
        input: {},
        callId: 'c1',
      })
    expect(await call('shop/beas')).toEqual({ ok: true, text: 'Bea’s Tade' })
    expect(await call('shop/owners')).toEqual({ ok: true, text: 'the owner’s Tade' })
  })
})
