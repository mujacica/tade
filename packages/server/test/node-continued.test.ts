import { join } from 'node:path'
import { CHAIN_START } from '@tade/core/feeds'
import { FeedServer, type Given, Journal } from '@tade/journal'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'

// A node restarted under a boxed agent mid-turn tells it to carry on and
// writes `agent_continued` in its own journal (`supervised.ts`). Kept only
// there, nobody on the server would hear why the agent went quiet and started
// again: what a person's Tade and its orchestrator read is this journal's own.

const open: Server[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close().catch(() => {})
})

it('hears that a node told its boxed agent to carry on after it restarted', async () => {
  const s = await Server.open({
    home: tmp('tade-server-'),
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(s)
  const node = await Journal.open({
    dir: join(tmp('tade-node-'), 'journal'),
    index: makeScriptedIndex(),
  })
  await node.append({
    type: 'agent_continued',
    task: 'pay/fix',
    run: 'r_cut',
    actor: 'agent:pay/fix',
    detail: { restarted: 'node' },
  })
  const given = (await new FeedServer(node).give({
    node: 'ipax',
    epoch: { id: 'dddddddddddddddd', at: '2027-01-01T00:00:00.000Z' },
    after: 0,
    h: CHAIN_START,
  })) as Given
  expect(await s.take(given)).toMatchObject({ took: 1 })
  expect(await s.journal.read({ types: ['agent_continued'] })).toEqual([
    expect.objectContaining({
      type: 'agent_continued',
      task: 'pay/fix',
      actor: 'node:ipax',
      detail: { restarted: 'node', node: 'ipax' },
    }),
  ])
  await node.close()
})
