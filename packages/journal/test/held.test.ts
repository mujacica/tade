import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CHAIN_START } from '@tade/core/feeds'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FeedServer, type Given, HeldFeeds } from '../src/held.ts'
import { Journal } from '../src/journal.ts'

const EPOCH = { id: '0123456789abcdef', at: '2027-01-01T00:00:00.000Z' }
const LATER = { id: 'fedcba9876543210', at: '2027-02-01T00:00:00.000Z' }

const closing: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

/** A node with a journal of its own, and a master holding its copy in the master's index. */
async function pair() {
  const nodeJournal = await Journal.open({
    dir: join(tmp('tade-node-'), 'journal'),
    index: makeScriptedIndex(),
  })
  closing.push(() => nodeJournal.close())
  const home = tmp('tade-master-')
  const index = makeScriptedIndex()
  const feeds = new HeldFeeds({ root: join(home, 'machines'), index })
  const master = await Journal.open({
    dir: join(home, 'journal'),
    index,
    held: (origin) => feeds.filesOf(origin),
  })
  feeds.heardBy(master)
  closing.push(() => master.close())
  closing.push(() => feeds.close())
  return { node: nodeJournal, server: new FeedServer(nodeJournal), feeds, master, home }
}

it('holds a node’s journal line for line, and reads it through the master’s index by its origin', async () => {
  const { node, server, feeds, master } = await pair()
  await node.append({ type: 'run_started', task: 'pay/fix', actor: 'agent:pay/fix', for: 'u_1' })
  await node.append({ type: 'output', task: 'pay/fix', detail: { bytes: 900 } })
  await node.append({ type: 'usage', task: 'pay/fix', actor: 'agent:pay/fix', for: 'u_1' })
  const given = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: 0,
    h: CHAIN_START,
  })) as Given
  // The sample stays at the node.
  expect(given.lines).toHaveLength(2)
  const took = await feeds.take(given)
  expect(took).toMatchObject({ took: 2, held: { node: 'node-2', seq: 3, n: 2 } })
  const there = await master.range({
    where: { origin: 'node-2', task: 'pay/fix' },
    order: 'asc',
    limit: 10,
  })
  expect(there.map((e) => [e.seq, e.type])).toEqual([
    [1, 'run_started'],
    [3, 'usage'],
  ])
  // The master's own journal is a different order, untouched.
  expect(await master.range({ where: { task: 'pay/fix' }, order: 'asc', limit: 10 })).toEqual([])
  // Caught up: asking again gives nothing new, from the cursor the master holds.
  const held = (await feeds.summary('node-2'))!
  const again = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: held.seq,
    h: held.h,
  })) as Given
  expect(again.lines).toEqual([])
  expect((await feeds.take(again)) as { took: number }).toMatchObject({ took: 0 })
})

it('a follower of a node’s origin hears each line as it is held', async () => {
  const { node, server, feeds, master } = await pair()
  const heard: number[] = []
  const f = master.follow({
    after: 0,
    where: { origin: 'node-2' },
    deliver: (e) => void heard.push(e.seq),
  })
  await node.append({ type: 'usage' })
  await feeds.take(
    (await server.give({ node: 'node-2', epoch: EPOCH, after: 0, h: CHAIN_START })) as Given,
  )
  while (heard.length < 1) await new Promise((r) => setTimeout(r, 2))
  f.close()
  expect(heard).toEqual([1])
})

it('refuses a batch that does not follow the copy, and says where to send from', async () => {
  const { node, server, feeds } = await pair()
  for (let i = 0; i < 4; i++) await node.append({ type: 'usage' })
  await feeds.take(
    (await server.give({
      node: 'node-2',
      epoch: EPOCH,
      after: 0,
      h: CHAIN_START,
      limit: 2,
    })) as Given,
  )
  const held = (await feeds.summary('node-2'))!
  expect(held.seq).toBe(2)
  // A batch from further on than the copy has reached: a gap.
  const ahead = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: 3,
    h: await node.files.chainBefore(4),
  })) as Given
  const refused = await feeds.take(ahead)
  expect(refused).toMatchObject({ want: { seq: 2 } })
  expect('refused' in refused && refused.refused).toMatch(/holds up to 2/)
  // Sent again from where the master is, it is taken.
  const right = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: held.seq,
    h: held.h,
  })) as Given
  expect(await feeds.take(right)).toMatchObject({ took: 2, held: { seq: 4 } })
})

it('refuses lines whose chain is not the one the batch says, and writes none of them', async () => {
  const { node, server, feeds } = await pair()
  await node.append({ type: 'usage' })
  const given = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: 0,
    h: CHAIN_START,
  })) as Given
  const tampered: Given = { ...given, lines: [given.lines[0]!.replace('"usage"', '"task_done"')] }
  expect(await feeds.take(tampered)).toMatchObject({ refused: expect.stringMatching(/chain/) })
  expect(await feeds.summary('node-2')).toBeNull()
})

it('sets a copy aside as a fork when the node’s chain disagrees at a line both hold', async () => {
  const { node, server, feeds, home } = await pair()
  await node.append({ type: 'usage' })
  await feeds.take(
    (await server.give({ node: 'node-2', epoch: EPOCH, after: 0, h: CHAIN_START })) as Given,
  )
  const held = (await feeds.summary('node-2'))!
  const out = await feeds.take({
    node: 'node-2',
    epoch: EPOCH,
    after: held.seq,
    h: 'f'.repeat(64),
    lines: [],
    to: { seq: 1, h: 'f'.repeat(64) },
  })
  expect(out).toMatchObject({
    refused: expect.stringMatching(/fork/),
    setAside: expect.stringMatching(/fork/),
  })
  expect(
    readdirSync(join(home, 'machines', 'node-2')).some((name) => name.startsWith('set-aside-')),
  ).toBe(true)
  expect(await feeds.summary('node-2')).toBeNull()
})

it('keeps the old life of a restored node beside the new one', async () => {
  const { node, server, feeds, master } = await pair()
  await node.append({ type: 'usage' })
  await feeds.take(
    (await server.give({ node: 'node-2', epoch: EPOCH, after: 0, h: CHAIN_START })) as Given,
  )
  const given = (await server.give({
    node: 'node-2',
    epoch: LATER,
    after: 0,
    h: CHAIN_START,
  })) as Given
  const out = await feeds.take(given)
  expect(out).toMatchObject({
    took: 1,
    held: { epoch: LATER },
    setAside: expect.stringMatching(/epoch-0123456789abcdef/),
  })
  // And an older epoch than the one held is refused.
  expect(await feeds.take({ ...given, epoch: EPOCH })).toMatchObject({
    refused: expect.stringMatching(/older/),
  })
  expect((await master.range({ where: { origin: 'node-2' }, order: 'asc', limit: 9 })).length).toBe(
    1,
  )
})

it('answers a cursor whose chain is not the node’s with that, rather than lines', async () => {
  const { node, server } = await pair()
  await node.append({ type: 'usage' })
  await node.append({ type: 'usage' })
  expect(
    await server.give({ node: 'node-2', epoch: EPOCH, after: 1, h: CHAIN_START }),
  ).toMatchObject({
    forked: expect.stringMatching(/another history/),
  })
})

it('refuses what is not a batch, and a node name that is not a name', async () => {
  const { feeds } = await pair()
  expect(
    await feeds.take({
      node: '../etc',
      epoch: EPOCH,
      after: 0,
      h: CHAIN_START,
      lines: [],
      to: { seq: 0, h: CHAIN_START },
    }),
  ).toMatchObject({
    refused: expect.stringMatching(/not a batch/),
  })
  await expect(feeds.forget('../etc')).rejects.toThrow(/not a node's name/)
})

it('lists what it holds, opens it again after a restart, and forgets a node whole', async () => {
  const { node, server, feeds, home } = await pair()
  await node.append({ type: 'usage', task: 'p/t' })
  await feeds.take(
    (await server.give({ node: 'node-2', epoch: EPOCH, after: 0, h: CHAIN_START })) as Given,
  )
  await feeds.close()
  const index = makeScriptedIndex()
  const again = new HeldFeeds({ root: join(home, 'machines'), index })
  closing.push(() => again.close())
  await again.openAll()
  expect((await again.list()).map((one) => one.node)).toEqual(['node-2'])
  expect(again.filesOf('node-2')).not.toBeNull()
  await again.forget('node-2')
  expect(existsSync(join(home, 'machines', 'node-2'))).toBe(false)
  expect(await again.list()).toEqual([])
})

it('gives a frame’s worth at a time where it is told the bytes, and the first line whatever its size', async () => {
  const { node, server, feeds } = await pair()
  for (let i = 0; i < 6; i++)
    await node.append({ type: 'warning', detail: { message: 'x'.repeat(400) } })
  const one = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: 0,
    h: CHAIN_START,
    maxBytes: 1_200,
  })) as Given
  // Each line is over 400 bytes as the JSON string it travels as: two fit, a third does not.
  expect(one.lines).toHaveLength(2)
  expect(one.to.seq).toBe(2)
  expect(await feeds.take(one)).toMatchObject({ took: 2 })
  // The rest follows from where the master's copy ends, and is held whole.
  const held = (await feeds.summary('node-2'))!
  const rest = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: held.seq,
    h: held.h,
  })) as Given
  expect(await feeds.take(rest)).toMatchObject({ took: 4, held: { seq: 6, n: 6 } })
  // A budget smaller than any one line still gives that line, so nothing is stuck short of one.
  const tight = (await server.give({
    node: 'node-2',
    epoch: EPOCH,
    after: 0,
    h: CHAIN_START,
    maxBytes: 10,
  })) as Given
  expect(tight.lines).toHaveLength(1)
})
