import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'

// A boxed agent that ends by itself leaves its box up, keeping its
// conversation, so nothing but a line in the journal says it is not running:
// the window's fold of a server's lines, and the server's own status, read
// `box_started` as running until a `run_exited` or `box_stopped` comes after
// it. The boxes are scripted: their node's word that an agent ended is
// `ended`, as `onEnded` is told it.

const TASK = 'demo/fix'

let client: Workbench | null = null
/** Held by the test, as a server holds it: the workbench leaves a held journal open, so this closes it. */
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  client = null
  await journal?.close()
  journal = null
})

async function open() {
  const repo = mkrepo()
  const home = tmp('tade-boxed-ended-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  let ended: ((task: string) => void) | null = null
  // What the node says while a box is being stopped, as a node may.
  let whileStopping: (() => void) | null = null
  const agents: BoxedAgents = {
    start: async (agent) => ({ node: 'n', box: 'b', lane: `${agent.task}/agent` }),
    stop: async () => {
      whileStopping?.()
      return true
    },
    onEnded: (listener) => {
      ended = listener
      return () => {}
    },
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
  await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
  return {
    client,
    end: (task = TASK) => ended?.(task),
    onStop: (fn: () => void) => {
      whileStopping = fn
    },
    // The end is written without whoever told it waiting, so a line after it
    // is written first: the journal writes in the order lines were begun.
    exits: async () => {
      await (journal as EventLog).append({ type: 'warning', detail: { message: 'fence' } })
      return (await (client as Workbench).events({ types: ['run_exited'] })).map((one) => ({
        task: one.task,
        run: one.run,
        detail: one.detail,
      }))
    },
  }
}

describe('a boxed agent that ends by itself', () => {
  it('ends its run in the journal, and is no longer counted as running', async () => {
    const { client, end, exits } = await open()
    expect(client.runs().map((one) => one.task)).toEqual([TASK])
    end()
    expect(await exits()).toEqual([{ task: TASK, run: `${TASK}/agent`, detail: { code: null } }])
    expect(client.runs()).toEqual([])
    // Said again by its node, it is not a second end.
    end()
    expect(await exits()).toHaveLength(1)
  })

  it('writes nothing for an agent this workbench did not start', async () => {
    const { end, exits } = await open()
    end('demo/elsewhere')
    expect(await exits()).toEqual([])
  })

  it('writes nothing for one being stopped, whose end is the stop’s', async () => {
    const { client, end, onStop, exits } = await open()
    onStop(() => end())
    await client.stopAgent(TASK)
    // And told again after the stop, it is still not its own end.
    end()
    expect(await exits()).toEqual([])
    expect(client.runs()).toEqual([])
  })
})
