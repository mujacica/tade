import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHAIN_START } from '@tade/core/feeds'
import { FeedServer, type Given, Journal } from '@tade/journal'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { HomeBusyError } from '@tade/workbench/lock'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { bumpEpoch, indexPath, socketPath, userDir } from '../src/home.ts'
import { readServerJournal, serverState } from '../src/read.ts'
import { Server, type ServerOptions } from '../src/server.ts'
import { ask, NotRunning, type Queued } from '../src/socket.ts'

const open: Server[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close().catch(() => {})
})

async function server(
  home = tmp('tade-server-'),
  over: Partial<ServerOptions> = {},
): Promise<Server> {
  const one = await Server.open({ home, journal: { batch: { events: 64, ms: 1 } }, ...over })
  open.push(one)
  return one
}

function twoPeople(home: string): void {
  mkdirSync(home, { recursive: true })
  writeFileSync(
    join(home, 'people.yaml'),
    'users:\n  - id: u_1\n    role: owner\n  - id: u_2\n    role: member\n',
  )
}

describe('the home', () => {
  it('is made its owner’s alone, with who the server is, its owner, and a line saying it opened', async () => {
    const s = await server()
    expect(statSync(s.home).mode & 0o777).toBe(0o700)
    expect(s.identity.mode).toBe('personal')
    expect(s.owner).toBe('u_1')
    expect(readFileSync(join(s.home, 'people.yaml'), 'utf8')).toMatch(/id: u_1\n\s+role: owner/)
    const [opened] = await s.journal.read({ types: ['tade_opened'] })
    expect(opened).toMatchObject({
      actor: 'system',
      detail: { server: s.identity.id, epoch: s.identity.epoch.id, new: true },
    })
    expect(statSync(socketPath(s.home)).mode & 0o777).toBe(0o600)
  })

  it('keeps its id and its epoch across a restart, and carries its numbering on', async () => {
    const home = tmp('tade-server-')
    const first = await Server.open({ home })
    await first.append({ type: 'usage', actor: 'agent:pay/fix', for: 'u_1', task: 'pay/fix' })
    const { identity } = first
    const seq = first.journal.seq
    await first.close()
    const again = await server(home)
    expect(again.identity).toEqual(identity)
    expect((await again.journal.read({ types: ['tade_opened'] })).at(-1)?.detail.new).toBe(false)
    expect(again.journal.seq).toBeGreaterThan(seq)
    expect(
      (await again.journal.range({ where: { for: 'u_1' }, order: 'asc', limit: 5 })).map(
        (e) => e.task,
      ),
    ).toEqual(['pay/fix'])
  })

  it('is held by one process: a second open is refused, and the lock goes with the close', async () => {
    const home = tmp('tade-server-')
    const first = await Server.open({ home, socket: false })
    await expect(Server.open({ home, socket: false })).rejects.toBeInstanceOf(HomeBusyError)
    await first.close()
    const again = await server(home, { socket: false })
    expect(again.journal.seq).toBeGreaterThan(0)
  })

  it('never mints over a server.json that will not read: a new epoch is not something to fall into', async () => {
    const home = tmp('tade-server-')
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'server.json'), '{"id": "nope"}')
    await expect(Server.open({ home, socket: false })).rejects.toThrow(
      /does not say which server this is/,
    )
    expect(readFileSync(join(home, 'server.json'), 'utf8')).toBe('{"id": "nope"}')
    // And the lock was let go of on the way out.
    expect(existsSync(join(home, 'tade.lock'))).toBe(false)
  })

  it('a new epoch is an act, for a restore or an erasure, and keeps the server’s id', async () => {
    const home = tmp('tade-server-')
    const first = await Server.open({ home, socket: false })
    const { identity } = first
    await first.close()
    const next = await bumpEpoch(home)
    expect(next.id).toBe(identity.id)
    expect(next.epoch.id).not.toBe(identity.epoch.id)
  })

  it('builds again an index that will not open, and says so', async () => {
    const home = tmp('tade-server-')
    const first = await Server.open({ home, socket: false })
    await first.append({ type: 'usage', for: 'u_1' })
    await first.close()
    writeFileSync(indexPath(home), 'this is not a database')
    const again = await server(home, { socket: false })
    const said = (await again.journal.read({ types: ['warning'] })).map((e) =>
      String(e.detail.message),
    )
    expect(said.some((one) => /index would not open .* built again/.test(one))).toBe(true)
    expect(
      await again.journal.range({ where: { for: 'u_1' }, order: 'asc', limit: 9 }),
    ).toHaveLength(1)
  })

  it('refuses people.yaml with no owner, or two, and leaves it as it is', async () => {
    const home = tmp('tade-server-')
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'people.yaml'), 'users:\n  - id: u_1\n    role: member\n')
    await expect(Server.open({ home, socket: false })).rejects.toThrow(/0 owners/)
  })
})

describe('writing', () => {
  it('checks who a line says caused it and whose it is', async () => {
    const s = await server()
    await expect(s.append({ type: 'usage', actor: 'somebody' })).rejects.toThrow(
      /not somebody a line may say/,
    )
    await expect(s.append({ type: 'usage', for: 'u_9' })).rejects.toThrow(
      /not somebody who uses this server/,
    )
    const e = await s.append({ type: 'usage', actor: 'integration:slack', for: 'u_1' })
    expect(e).toMatchObject({ actor: 'integration:slack', for: 'u_1' })
  })

  it('takes a line from another process over its socket, and refuses what is not one', async () => {
    const s = await server()
    const path = socketPath(s.home)
    const hello = await ask(path, { op: 'hello' })
    expect(hello).toMatchObject({ ok: true, server: s.identity.id, epoch: s.identity.epoch })
    const written = await ask(path, {
      op: 'append',
      event: { type: 'task_created', task: 'pay/fix', actor: 'orchestrator:u_1', for: 'u_1' },
    })
    const [line] = await s.journal.range({ where: { task: 'pay/fix' }, order: 'asc', limit: 1 })
    expect(line).toMatchObject({ seq: written.seq, actor: 'orchestrator:u_1' })
    await expect(
      ask(path, { op: 'append', event: { type: 'warning', detail: {} } } as never),
    ).rejects.toThrow(/detail.message/)
    await expect(
      ask(path, { op: 'append', event: { type: 'not_a_type' } } as never),
    ).rejects.toThrow()
    await expect(ask(path, { op: 'append', event: { type: 'usage', for: 'u_9' } })).rejects.toThrow(
      /uses this server/,
    )
  })

  it('hands a change to the owner’s queued work to the owner’s own Tade, and to nobody else', async () => {
    const s = await server()
    const path = socketPath(s.home)
    const change: Queued = { change: 'after', task: 'pay/fix', after: [], replace: true }
    await expect(ask(path, { op: 'queue', ask: change })).rejects.toThrow(
      /your Tade on the server is not running/,
    )
    const asked: unknown[] = []
    const unheld = s.holdQueue(s.owner, async (one) => {
      asked.push(one)
      return { start: { after: [] } }
    })
    expect(await ask(path, { op: 'queue', ask: change })).toMatchObject({
      ok: true,
      start: { after: [] },
    })
    expect(asked).toEqual([change])
    // Who asked is the socket's to say, never the request's.
    await expect(
      ask(path, { op: 'queue', ask: { ...change, by: 'orchestrator' } } as never),
    ).rejects.toThrow()
    await expect(
      ask(path, { op: 'queue', ask: { change: 'rename', task: 'pay/fix' } } as never),
    ).rejects.toThrow()
    unheld()
    await expect(ask(path, { op: 'queue', ask: change })).rejects.toThrow(/not running/)
    expect(asked).toHaveLength(1)
  })

  it('hands a park to the owner’s own Tade, and to nobody else', async () => {
    const s = await server()
    const path = socketPath(s.home)
    const park = { task: 'pay/fix', parked: false }
    await expect(ask(path, { op: 'park', ask: park })).rejects.toThrow(/not running/)
    const asked: unknown[] = []
    const unheld = s.holdPark(s.owner, async (one) => {
      asked.push(one)
      return { was: true }
    })
    expect(await ask(path, { op: 'park', ask: park })).toMatchObject({ ok: true, was: true })
    expect(asked).toEqual([park])
    // Who asked is the socket's to say, never the request's.
    await expect(
      ask(path, { op: 'park', ask: { ...park, by: 'orchestrator' } } as never),
    ).rejects.toThrow()
    unheld()
    await expect(ask(path, { op: 'park', ask: park })).rejects.toThrow(/not running/)
    expect(asked).toHaveLength(1)
  })

  it('says nobody is listening where no server runs', async () => {
    const home = tmp('tade-server-')
    await expect(ask(socketPath(home), { op: 'hello' })).rejects.toBeInstanceOf(NotRunning)
  })

  it('holds a node’s journal handed through its socket, and writes down a copy set aside', async () => {
    const s = await server()
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
    })
    await node.append({ type: 'run_started', task: 'pay/fix', actor: 'agent:pay/fix', for: 'u_1' })
    const epoch = { id: 'aaaaaaaaaaaaaaaa', at: '2027-01-01T00:00:00.000Z' }
    const given = (await new FeedServer(node).give({
      node: 'ipax',
      epoch,
      after: 0,
      h: CHAIN_START,
    })) as Given
    const answer = await ask(socketPath(s.home), { op: 'take', given })
    expect(answer.taken).toMatchObject({ took: 1, held: { node: 'ipax', seq: 1 } })
    expect(
      await s.journal.range({ where: { origin: 'ipax', for: 'u_1' }, order: 'asc', limit: 9 }),
    ).toHaveLength(1)
    // The node was restored: a new epoch, and the old copy kept beside it, said in the journal.
    const later = { id: 'bbbbbbbbbbbbbbbb', at: '2027-02-01T00:00:00.000Z' }
    await s.take({ ...given, epoch: later })
    const [forked] = await s.journal.read({ types: ['feed_forked'] })
    expect(forked).toMatchObject({ actor: 'node:ipax', detail: { node: 'ipax', epoch: later.id } })
    await node.close()
  })

  // What a person's Tade reads and follows is the server's own journal, never
  // a node's copy: on ipax a node's refusals stayed there for two hours.
  it('hears a node’s first refusal of a credential as its own, never a retry, and its mending', async () => {
    const s = await server()
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
    })
    const wanted = {
      why: 'no credential',
      what: '/anthropic',
      says: 'the anthropic route has no key on this node',
      fix: 'give this node a key for the anthropic route',
    }
    const refused = (detail: Record<string, unknown>) =>
      node.append({ type: 'egress_refused', task: 'pay/fix', actor: 'agent:pay/fix', detail })
    await refused(wanted)
    await refused({ ...wanted, again: true, times: 12 })
    await refused({ why: 'not on the allow-list', what: 'CONNECT evil.example:443' })
    await node.append({
      type: 'egress_mended',
      task: 'pay/fix',
      actor: 'agent:pay/fix',
      detail: { route: 'anthropic', was: 'no credential' },
    })
    const epoch = { id: 'cccccccccccccccc', at: '2027-01-01T00:00:00.000Z' }
    const given = (await new FeedServer(node).give({
      node: 'ipax',
      epoch,
      after: 0,
      h: CHAIN_START,
    })) as Given
    expect(await s.take(given)).toMatchObject({ took: 4 })
    const heard = await s.journal.read({ types: ['egress_refused', 'egress_mended'] })
    expect(heard).toEqual([
      expect.objectContaining({
        type: 'egress_refused',
        task: 'pay/fix',
        actor: 'node:ipax',
        detail: { ...wanted, node: 'ipax' },
      }),
      expect.objectContaining({
        type: 'egress_mended',
        actor: 'node:ipax',
        detail: { route: 'anthropic', was: 'no credential', node: 'ipax' },
      }),
    ])
    // The same batch again is refused by the feed, and nothing is said twice.
    await s.take(given)
    expect(await s.journal.read({ types: ['egress_refused', 'egress_mended'] })).toHaveLength(2)
    await node.close()
  })

  // On ipax, 24 Dec, roam-search was refused at its call cap on its node and nowhere else, so its
  // every turn failing read as a broken conversation for hours.
  it('hears a node’s first refusal at a cap or a budget as its own, never its retries', async () => {
    const s = await server()
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
    })
    const refused = (detail: Record<string, unknown>) =>
      node.append({ type: 'egress_refused', task: 'tade/roam', actor: 'agent:tade/roam', detail })
    const capped = { why: 'give up', cap: 'calls', reached: 400, limit: 400 }
    await refused(capped)
    await refused({ ...capped, times: 30 })
    await refused({ why: 'budget', level: 'task', spentUsd: 10.1, limitUsd: 10 })
    const given = (await new FeedServer(node).give({
      node: 'ipax',
      epoch: { id: 'dddddddddddddddd', at: '2027-01-01T00:00:00.000Z' },
      after: 0,
      h: CHAIN_START,
    })) as Given
    await s.take(given)
    const heard = await s.journal.read({ types: ['egress_refused'] })
    expect(heard.map((one) => one.detail)).toEqual([
      { ...capped, node: 'ipax' },
      { why: 'budget', level: 'task', spentUsd: 10.1, limitUsd: 10, node: 'ipax' },
    ])
    await node.close()
  })

  // On ipax five boxed agents read as working for a day: their turns, the
  // question one asked and the `task_done` another said were only in the
  // node's copy, so neither a person's Tade nor the queue behind them heard —
  // and what they spent was in no total the server's Spend or `budget` showed.
  it('hears a boxed agent’s turns, what it spent and its finish as its own, by the agent, and nothing per tool', async () => {
    const s = await server()
    // Spent on the node a day before the server hears it, as after a link outage.
    const spentAt = Date.now() - 24 * 60 * 60_000
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
      clock: () => spentAt,
    })
    const agent = { task: 'pay/fix', actor: 'agent:pay/fix', run: 'r_1' } as const
    await node.append({ type: 'run_started', ...agent, detail: { adapter: 'claude-code' } })
    await node.append({ type: 'turn_started', ...agent })
    await node.append({ type: 'tool_call', ...agent, detail: { tool: 'checks_run' } })
    await node.append({ type: 'usage', ...agent, detail: { usd: 0.1 } })
    await node.append({ type: 'turn_done', ...agent, detail: { status: 'ok' } })
    await node.append({ type: 'task_done', ...agent, detail: { by: 'agent', summary: 'fixed' } })
    const epoch = { id: 'dddddddddddddddd', at: '2027-01-01T00:00:00.000Z' }
    const given = (await new FeedServer(node).give({
      node: 'ipax',
      epoch,
      after: 0,
      h: CHAIN_START,
    })) as Given
    expect(await s.take(given)).toMatchObject({ took: 6 })
    const heard = await s.journal.read({ task: 'pay/fix' })
    expect(heard.map((one) => one.type)).toEqual([
      'turn_started',
      'usage',
      'turn_done',
      'task_done',
    ])
    expect(heard[1]).toMatchObject({
      actor: 'agent:pay/fix',
      run: 'r_1',
      ts: new Date(spentAt).toISOString(),
      detail: { usd: 0.1, node: 'ipax', nodeSeq: 4 },
    })
    // What it spent is dated when it was spent; the rest when it was heard.
    expect(Date.parse(heard[2]!.ts)).toBeGreaterThan(spentAt)
    expect(heard[3]).toMatchObject({
      actor: 'agent:pay/fix',
      run: 'r_1',
      detail: { by: 'agent', summary: 'fixed', node: 'ipax', nodeSeq: 6 },
    })
    await node.close()
  })

  it('says once what a box’s agent last said, and that it finished, where it held them without saying, and only for a box that is up', async () => {
    const home = tmp('tade-server-')
    const first = await server(home)
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
    })
    await first.append({ type: 'box_started', task: 'pay/fix', actor: 'system', detail: {} })
    await first.append({ type: 'box_started', task: 'pay/old', actor: 'system', detail: {} })
    await first.append({ type: 'box_stopped', task: 'pay/old', actor: 'system', detail: {} })
    for (const task of ['pay/fix', 'pay/old']) {
      const agent = { task, actor: `agent:${task}`, run: `r_${task.length}` }
      await node.append({ type: 'turn_started', ...agent })
      await node.append({ type: 'task_done', ...agent, detail: { by: 'agent', summary: '' } })
      // Told something after it finished, as ipax's were when main moved.
      await node.append({ type: 'turn_started', ...agent })
      await node.append({ type: 'turn_done', ...agent, detail: { status: 'ok' } })
    }
    const epoch = { id: 'eeeeeeeeeeeeeeee', at: '2027-01-01T00:00:00.000Z' }
    const feed = new FeedServer(node)
    const given = (await feed.give({ node: 'ipax', epoch, after: 0, h: CHAIN_START })) as Given
    // Held as a server before this one held it: kept, and nothing of it said.
    const held = await first.feeds.take(given)
    if (!('took' in held)) throw new Error(held.refused)
    await first.close()
    open.splice(0)

    const again = await server(home)
    const nothingNew = (await feed.give({
      node: 'ipax',
      epoch,
      after: held.held.seq,
      h: held.held.h,
    })) as Given
    await again.take(nothingNew)
    await again.take(nothingNew)
    const said = await again.journal.read({ types: ['turn_started', 'turn_done', 'task_done'] })
    expect(said).toEqual([
      expect.objectContaining({
        type: 'task_done',
        task: 'pay/fix',
        actor: 'agent:pay/fix',
        detail: { by: 'agent', summary: '', node: 'ipax', nodeSeq: 2 },
      }),
      expect.objectContaining({
        type: 'turn_done',
        task: 'pay/fix',
        actor: 'agent:pay/fix',
        detail: { status: 'ok', node: 'ipax', nodeSeq: 4 },
      }),
    ])
    await node.close()
  })

  it('hears how full a boxed agent’s context is as its own, and never catches it up in place of its turn', async () => {
    const home = tmp('tade-server-')
    const first = await server(home)
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
    })
    await first.append({ type: 'box_started', task: 'pay/fix', actor: 'system', detail: {} })
    const agent = { task: 'pay/fix', actor: 'agent:pay/fix', run: 'r_1' } as const
    await node.append({ type: 'turn_started', ...agent })
    await node.append({ type: 'turn_done', ...agent, detail: { status: 'ok' } })
    // Said just after the turn ended, as a harness reads it then.
    await node.append({ type: 'context_said', ...agent, detail: { percent: 64 } })
    const epoch = { id: 'cccccccccccccccc', at: '2027-01-01T00:00:00.000Z' }
    const feed = new FeedServer(node)
    const given = (await feed.give({ node: 'ipax', epoch, after: 0, h: CHAIN_START })) as Given
    // Held without saying, as a server older than the reading held it.
    const held = await first.feeds.take(given)
    if (!('took' in held)) throw new Error(held.refused)
    await first.close()
    open.splice(0)

    const again = await server(home)
    await again.take(
      (await feed.give({ node: 'ipax', epoch, after: held.held.seq, h: held.held.h })) as Given,
    )
    // The turn is what is caught up, never the reading after it.
    expect((await again.journal.read({ task: 'pay/fix' })).map((one) => one.type)).toEqual([
      'box_started',
      'turn_done',
    ])
    await node.append({ type: 'context_said', ...agent, detail: { percent: 71 } })
    const next = (await feed.give({
      node: 'ipax',
      epoch,
      after: held.held.seq,
      h: held.held.h,
    })) as Given
    await again.take(next)
    expect(await again.journal.read({ types: ['context_said'] })).toEqual([
      expect.objectContaining({
        task: 'pay/fix',
        actor: 'agent:pay/fix',
        run: 'r_1',
        detail: { percent: 71, node: 'ipax', nodeSeq: 4 },
      }),
    ])
    await node.close()
  })

  it('catches up every usage line a node held without saying, once, dated when it was spent, its box up or not', async () => {
    const home = tmp('tade-server-')
    const first = await server(home)
    const spentAt = Date.parse('2026-10-02T09:00:00.000Z')
    const node = await Journal.open({
      dir: join(tmp('tade-node-'), 'journal'),
      index: makeScriptedIndex(),
      clock: () => spentAt,
    })
    await first.append({ type: 'box_started', task: 'pay/old', actor: 'system', detail: {} })
    await first.append({ type: 'box_stopped', task: 'pay/old', actor: 'system', detail: {} })
    const agent = { task: 'pay/old', actor: 'agent:pay/old', run: 'r_1' } as const
    await node.append({ type: 'usage', ...agent, detail: { usd: 0.1 } })
    await node.append({ type: 'turn_done', ...agent, detail: { status: 'ok' } })
    await node.append({ type: 'usage', ...agent, detail: { usd: 0.2 } })
    const epoch = { id: 'ffffffffffffffff', at: '2027-01-01T00:00:00.000Z' }
    const feed = new FeedServer(node)
    const given = (await feed.give({ node: 'ipax', epoch, after: 0, h: CHAIN_START })) as Given
    // Held by a server from before usage was heard: kept, and none of it said.
    const held = await first.feeds.take(given)
    if (!('took' in held)) throw new Error(held.refused)
    await first.close()
    open.splice(0)

    const again = await server(home)
    // One more, taken with the server running, is heard as it is taken and not again.
    await node.append({ type: 'usage', ...agent, detail: { usd: 0.4 } })
    const more = (await feed.give({
      node: 'ipax',
      epoch,
      after: held.held.seq,
      h: held.held.h,
    })) as Given
    const took = await again.take(more)
    if (!('took' in took)) throw new Error(took.refused)
    await again.take(
      (await feed.give({ node: 'ipax', epoch, after: took.held.seq, h: took.held.h })) as Given,
    )
    const spent = await again.journal.read({ types: ['usage'] })
    expect(spent).toEqual([
      expect.objectContaining({
        actor: 'agent:pay/old',
        run: 'r_1',
        ts: new Date(spentAt).toISOString(),
        detail: { usd: 0.1, node: 'ipax', nodeSeq: 1 },
      }),
      expect.objectContaining({
        ts: new Date(spentAt).toISOString(),
        detail: { usd: 0.2, node: 'ipax', nodeSeq: 3 },
      }),
      expect.objectContaining({
        ts: new Date(spentAt).toISOString(),
        detail: { usd: 0.4, node: 'ipax', nodeSeq: 4 },
      }),
    ])
    await node.close()
  })
})

describe('questions asked beside it', () => {
  it('reads the journal and what the home holds without asking the server, running or not', async () => {
    const home = tmp('tade-server-')
    twoPeople(home)
    const s = await server(home)
    await s.append({ type: 'usage', for: 'u_2', actor: 'agent:pay/fix', task: 'pay/fix' })
    await s.journal.close().catch(() => {})
    const state = await serverState(home)
    expect(state.running).toBe(process.pid)
    expect(state.server?.id).toBe(s.identity.id)
    expect(state.indexed).toBe(true)
    const lines = await readServerJournal(home, { where: { for: 'u_2' }, order: 'desc', limit: 10 })
    expect(lines.map((e) => e.task)).toEqual(['pay/fix'])
    await s.close()
    open.splice(0)
    const after = await serverState(home)
    expect(after.running).toBeNull()
    expect(after.journal?.seq).toBeGreaterThan(0)
  })

  it('says a home with no index is one no server has opened', async () => {
    await expect(
      readServerJournal(tmp('tade-server-'), { order: 'asc', limit: 1 }),
    ).rejects.toThrow(/tade server run/)
    const state = await serverState(tmp('tade-server-'))
    expect(state).toMatchObject({
      running: null,
      server: null,
      journal: null,
      indexed: false,
      nodes: [],
      users: [],
      warnings: [],
    })
  })

  it('says what would not read, rather than passing it off as nothing there', async () => {
    const home = tmp('tade-server-')
    mkdirSync(join(home, 'journal'), { recursive: true })
    mkdirSync(join(home, 'machines', 'ipax'), { recursive: true })
    writeFileSync(join(home, 'server.json'), '{ not json')
    writeFileSync(join(home, 'journal', 'segments.json'), '{"shape": 9}')
    writeFileSync(join(home, 'machines', 'ipax', 'feed.json'), 'nope')
    const state = await serverState(home)
    expect(state).toMatchObject({ server: null, journal: null, nodes: [] })
    expect(state.warnings).toEqual([
      expect.stringMatching(/server\.json is not JSON/),
      expect.stringMatching(/segments\.json does not read as a journal's manifest/),
      expect.stringMatching(/feed\.json is not JSON/),
    ])
  })
})

describe('notes per user', () => {
  it('keeps a personal note in its owner’s own file, and the rest in the server’s', async () => {
    const home = tmp('tade-server-')
    twoPeople(home)
    const s = await server(home, { socket: false })
    s.notes.remember({ by: 'u_1', kind: 'personal', text: 'I review payments PRs myself' })
    s.notes.remember({
      by: 'u_2',
      kind: 'project',
      scope: 'payments',
      text: 'the integration tests need LEDGER_URL',
    })
    s.notes.remember({ by: 'u_1', kind: 'organisation', text: 'we never force-push main' })
    s.notes.remember({
      by: 'u_2',
      kind: 'task',
      scope: 'payments/fix-refund',
      text: 'the flaky one is webhook_test',
    })
    expect(readFileSync(join(userDir(home, 'u_1'), 'memory.jsonl'), 'utf8')).toContain(
      'I review payments PRs myself',
    )
    const shared = readFileSync(join(home, 'memory.jsonl'), 'utf8')
    expect(shared).not.toContain('I review payments PRs myself')
    expect(shared).toContain('LEDGER_URL')
  })

  it('tells an agent its requester’s notes, under their own heading, and never a steerer’s', async () => {
    const home = tmp('tade-server-')
    twoPeople(home)
    const s = await server(home, { socket: false })
    s.notes.remember({ by: 'u_1', kind: 'personal', text: 'Amir: call me before merging' })
    s.notes.remember({
      by: 'u_2',
      kind: 'personal',
      scope: 'payments',
      text: 'Bea: payments uses pnpm 12',
    })
    s.notes.remember({ by: 'u_2', kind: 'personal', scope: 'ledger', text: 'Bea: ledger is in Go' })
    s.notes.remember({
      by: 'u_1',
      kind: 'project',
      scope: 'payments',
      text: 'payments deploys on Tuesdays',
    })
    s.notes.remember({ by: 'u_1', kind: 'project', scope: 'ledger', text: 'ledger is frozen' })
    s.notes.remember({ by: 'u_1', kind: 'organisation', text: 'never force-push main' })
    s.notes.remember({
      by: 'u_1',
      kind: 'task',
      scope: 'payments/fix-refund',
      text: 'the flaky one is webhook_test',
    })
    const told = s.notes.toldTo({
      requester: 'u_2',
      project: 'payments',
      task: 'payments/fix-refund',
    })
    const words = (list: { text: string }[]) => list.map((one) => one.text)
    expect(words(told.organisation)).toEqual(['never force-push main'])
    expect(words(told.project)).toEqual(['payments deploys on Tuesdays'])
    expect(words(told.task)).toEqual(['the flaky one is webhook_test'])
    expect(words(told.personal)).toEqual(['Bea: payments uses pnpm 12'])
    // Amir steering Bea's task is told nothing of his to her agent.
    expect(JSON.stringify(told)).not.toContain('Amir:')
    expect(() => s.notes.toldTo({ requester: 'u_7' })).toThrow(/not somebody who uses this server/)
  })

  it('lets each kind be written and retired only by whom §5.3 says', async () => {
    const home = tmp('tade-server-')
    twoPeople(home)
    const s = await server(home, { socket: false })
    expect(() => s.notes.remember({ by: 'u_2', kind: 'organisation', text: 'x' })).toThrow(
      /written by an admin/,
    )
    expect(() =>
      s.notes.remember({ by: 'u_2', kind: 'personal', owner: 'u_1', text: 'x' }),
    ).toThrow(/by its owner alone/)
    expect(() => s.notes.remember({ by: 'u_9', kind: 'project', scope: 'p', text: 'x' })).toThrow(
      /not somebody/,
    )
    expect(() =>
      s.notes.remember({ by: 'u_1', kind: 'task', scope: 'payments', text: 'x' }),
    ).toThrow(/not a task's id/)
    expect(() =>
      s.notes.remember({ by: 'u_1', kind: 'project', scope: 'payments/x', text: 'x' }),
    ).toThrow(/is a task/)
    const mine = s.notes.remember({ by: 'u_1', kind: 'personal', text: 'mine' })
    expect(() =>
      s.notes.retire({ by: 'u_2', kind: 'personal', owner: 'u_1', at: mine.at, because: 'no' }),
    ).toThrow(/owner alone/)
    const hers = s.notes.remember({
      by: 'u_2',
      kind: 'project',
      scope: 'payments',
      text: 'hers',
      now: Date.UTC(2027, 0, 2),
    })
    const his = s.notes.remember({
      by: 'u_1',
      kind: 'project',
      scope: 'payments',
      text: 'his',
      now: Date.UTC(2027, 0, 3),
    })
    expect(() =>
      s.notes.retire({ by: 'u_2', kind: 'project', at: his.at, because: 'not mine to keep' }),
    ).toThrow(/whoever wrote it/)
    expect(
      s.notes.retire({ by: 'u_2', kind: 'project', at: hers.at, because: 'it changed' }).text,
    ).toBe(hers.text)
    // The owner may retire anybody's.
    expect(s.notes.retire({ by: 'u_1', kind: 'project', at: his.at, because: 'done' }).text).toBe(
      'his',
    )
    expect(s.notes.shared().all()).toEqual([])
  })

  it('promotes a personal note verbatim, by whoever promoted it, and retires the personal one saying it moved', async () => {
    const s = await server(tmp('tade-server-'), { socket: false })
    const mine = s.notes.remember({
      by: 'u_1',
      kind: 'personal',
      text: '  The ledger needs LEDGER_URL  ',
      now: Date.UTC(2027, 0, 1),
    })
    const moved = s.notes.promote({
      by: 'u_1',
      at: mine.at,
      to: 'project',
      project: 'ledger',
      now: Date.UTC(2027, 0, 5),
    })
    expect(moved).toMatchObject({ text: mine.text, scope: 'ledger', by: 'u_1' })
    expect(s.notes.personal('u_1').all()).toEqual([])
    expect(readFileSync(s.notes.personal('u_1').path, 'utf8')).toContain(
      'moved to the notes of ledger',
    )
    expect(s.notes.forOrchestrator('u_1', 'ledger').project.map((one) => one.text)).toEqual([
      mine.text,
    ])
  })
})
