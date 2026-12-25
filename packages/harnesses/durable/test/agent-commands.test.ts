import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { Conversation, Harness, TaskId } from '@earendil-works/pi-durable'
import type { WorkerCommand } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { Agent } from '../src/agent.ts'
import { Decision } from '../src/gate.ts'
import type { HostToLane } from '../src/host-wire.ts'
import { DurableLaunch } from '../src/launch.ts'
import type { ModelRef } from '../src/models.ts'

// Drive the same handler the supervision Link calls, with only its Harness boundary doubled.
// No lane or agent host is started.
interface CommandControls {
  obey(command: WorkerCommand): void
  parked: Map<string, TaskId>
  harness: Harness | null
  root: Conversation | null
  configure(model: ModelRef, thinking: string | null): Promise<void>
}

function commandAgent() {
  const cwd = tmp('tade-agent-commands-')
  const logs: string[] = []
  const viewed: HostToLane[] = []
  const agent = new Agent({
    launch: DurableLaunch.parse({
      store: join(cwd, 'store.sqlite'),
      limits: join(cwd, 'limits.json'),
      model: null,
    }),
    cwd,
    env: {},
    calls: join(cwd, 'calls'),
    lettingGo: () => false,
    log: (text) => logs.push(text),
    onEnded: () => {},
  })
  agent.view = { send: (message) => viewed.push(message) }
  return { controls: agent as unknown as CommandControls, logs, viewed }
}

async function until(what: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('the commands a durable agent obeys', () => {
  it('hands a decision to the call parked under its request id', async () => {
    const { controls, viewed } = commandAgent()
    const taskId = 1 as TaskId
    const signals: unknown[][] = []
    controls.parked.set('call-1', taskId)
    controls.harness = {
      signal: async (...args: unknown[]) => {
        signals.push(args)
      },
    } as unknown as Harness

    controls.obey({ type: 'decision', requestId: 'call-1', allow: false, reason: 'not now' })

    expect(controls.parked.has('call-1')).toBe(false)
    await until(() =>
      viewed.some((one) => one.type === 'said' && one.said.type === 'permission_resolved'),
    )
    expect(signals).toEqual([
      [taskId, Decision, 'call-1', { allow: false, reason: 'not now' }, BACKGROUND_CONTEXT],
    ])
    expect(viewed).toContainEqual({
      type: 'said',
      said: {
        type: 'permission_resolved',
        requestId: 'call-1',
        allowed: false,
        reason: 'not now',
      },
    })
  })

  it('logs and drops a decision for a call it does not hold', () => {
    const { controls, logs, viewed } = commandAgent()

    controls.obey({ type: 'decision', requestId: 'missing-call', allow: true, reason: '' })

    expect(logs).toEqual([
      'dropped decision for call missing-call: the call is not held by this agent',
    ])
    expect(viewed).toEqual([])
  })

  it('logs and leaves parked a decision that arrives before its harness opens', () => {
    const { controls, logs, viewed } = commandAgent()
    const taskId = 1 as TaskId
    controls.parked.set('early-call', taskId)

    controls.obey({ type: 'decision', requestId: 'early-call', allow: true, reason: '' })

    expect(logs).toEqual(['dropped decision for call early-call: the harness is not open'])
    expect(controls.parked.get('early-call')).toBe(taskId)
    expect(viewed).toEqual([])
  })

  it('configures the model a model command chooses, for this agent only', () => {
    const { controls } = commandAgent()
    const configured: { model: ModelRef; thinking: string | null }[] = []
    controls.configure = async (model, thinking) => {
      configured.push({ model, thinking })
    }

    controls.obey({ type: 'model', provider: 'faux', id: 'm' })

    expect(configured).toEqual([{ model: { provider: 'faux', modelId: 'm' }, thinking: null }])
  })

  it('configures the thinking level and says the new status', async () => {
    const { controls, viewed } = commandAgent()
    const changes: unknown[] = []
    controls.root = {
      id: 'root-1',
      configure: async (change: unknown) => {
        changes.push(change)
      },
    } as unknown as Conversation

    controls.obey({ type: 'thinking', level: 'high' })

    await until(
      () =>
        changes.length === 1 &&
        viewed.some((one) => one.type === 'status' && one.status.thinking === 'high'),
    )
    expect(changes).toEqual([{ thinkingLevel: 'high' }])
    expect(viewed).toContainEqual({
      type: 'status',
      status: { model: null, thinking: 'high', fallback: null },
    })
  })
})
