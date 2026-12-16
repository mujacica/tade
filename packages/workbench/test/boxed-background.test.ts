import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BackgroundWork } from '@tade/core'
import { afterEach, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedDoing } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { livenessFrom } from '../src/lane-liveness.ts'
import { Workbench } from '../src/workbench.ts'

// A boxed agent is supervised on its node, so what it left running past its
// turn is what its node last told (`BoxedDoing.background`): an agent in a box
// between turns with its tests running in the background is working, as one on
// the host is, and one whose node said nothing of it is one nobody can say of.
// The boxes are scripted: what the node told is `told`.

const TASK = 'demo/fix'

let client: Workbench | null = null
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  client = null
  await journal?.close()
  journal = null
})

async function open(told: Partial<BoxedDoing>) {
  const repo = mkrepo()
  const home = tmp('tade-boxed-background-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  const agents: BoxedAgents = {
    start: async (agent) => ({ node: 'n', box: 'b', lane: `${agent.task}/agent` }),
    stop: async () => true,
    doingOf: (task) =>
      task === TASK
        ? { task, startedAt: 1, turn: 'idle', inLane: null, did: [], ends: [], ...told }
        : null,
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
  await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
  const run = client.runs().find((one) => one.task === TASK)?.run
  if (!run) throw new Error('no boxed run')
  return { client, run }
}

it('reads what a boxed agent left running as its node told it, on its signal', async () => {
  const left: BackgroundWork[] = [{ kind: 'command', id: 'b1', until: null }]
  const { client, run } = await open({ background: left })
  expect(client.backgroundOf(run)).toEqual(left)
  const agents = await livenessFrom(client).lanes(TASK)
  // On the signal `deriveState` reads as working between turns (`WAITING_ON`).
  expect(agents.map((one) => [one.turn, one.background])).toEqual([['idle', left]])
})

it('says nothing of one whose node did not say, which is not nothing running', async () => {
  const { client, run } = await open({})
  expect(client.backgroundOf(run)).toBeUndefined()
  const [agent] = await livenessFrom(client).lanes(TASK)
  expect(agent?.background).toBeUndefined()
})
