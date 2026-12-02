import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { ConfigSchema, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { Orchestrator } from '../src/orchestrator.ts'

// An orchestrator started again lets go of the one before it. It is started
// again many times a day, each start told the journals of every machine: on
// ipax each kept its predecessor and the half gigabyte that one was told, and
// 22 starts in 15 hours were 15 GB.

setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc') as () => void

function told(n: number): TadeEvent[] {
  return Array.from({ length: 100 }, (_, seq) => ({
    seq,
    ts: '2026-12-02T10:00:00.000Z',
    type: 'task_created',
    urgency: 'routine',
    task: `api/${n}-${seq}`,
    lane: null,
    run: null,
    detail: {},
  }))
}

describe('an orchestrator started again', () => {
  it('holds on to none of the ones before it, nor to what any of them was told', async () => {
    const runDir = tmp('tade-let-go-')
    const before: WeakRef<Orchestrator>[] = []
    const journals: WeakRef<TadeEvent[]>[] = []
    let last: Orchestrator | undefined
    // Started in a function of its own: what its variables hold goes with it.
    const start = async (n: number, after?: Orchestrator): Promise<Orchestrator> => {
      const adapter = new FakeAdapter()
      adapter.capabilities.mcp = true
      adapter.hasConversation = async () => true
      const events = told(n)
      journals.push(new WeakRef(events))
      return Orchestrator.start({
        home: runDir,
        socket: '/nowhere.sock',
        runDir,
        cwd: runDir,
        config: ConfigSchema.parse({}),
        adapter,
        fleet: [{ name: 'laptop', events }],
        ...(after ? { after } : {}),
      })
    }
    for (let n = 0; n < 5; n++) {
      await last?.stop()
      last = await start(n, last)
      before.push(new WeakRef(last))
    }
    // What a WeakRef was read for is kept until the turn after.
    await new Promise((resolve) => setTimeout(resolve, 10))
    gc()
    expect(before.map((one) => one.deref() !== undefined)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ])
    expect(journals.filter((one) => one.deref() !== undefined)).toEqual([])
    await last?.stop()
  })
})
