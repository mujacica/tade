import { describe, expect, it } from 'vitest'
import { type AppState, initialState, showThreadTab } from '../../src/model.ts'
import { Router } from '../../src/wire/actions.ts'
import { Agents, type AgentsDeps } from '../../src/wire/agents.ts'
import type { Wiring } from '../../src/wire/context.ts'

// THREADS-FLOW.md row B.3: /agent and /stop are the person's commands, and
// both go through the same workbench operations as tade_thread agent/stop.

const NOW = Date.parse('2026-12-27T09:45:00.000Z')

type Call = { op: 'agent' | 'stop'; thread: string; prompt?: string }

function commandWindow(state: AppState, opts: { back?: boolean; stopFails?: boolean } = {}) {
  let current = state
  const calls: Call[] = []
  const stoppedTasks: string[] = []
  let refreshed = 0
  const wire = {
    opts: {
      config: { projects: {} },
      client: {
        stopAgent: async (task: string) => {
          stoppedTasks.push(task)
        },
      },
    },
    get state() {
      return current
    },
    put: (next: AppState) => {
      current = next
    },
    live: {
      refresh: async () => {
        refreshed++
      },
    },
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const agents = new Agents(wire, {
    startThreadAgent: async (thread: string, req: { prompt: string }) => {
      calls.push({ op: 'agent', thread, prompt: req.prompt })
      return {
        agent: 'here/t1',
        harness: 'pi',
        cwd: '~',
        back: opts.back === true,
        ...(opts.back ? { said: 'what was running in the background ended' } : {}),
      }
    },
    stopThreadAgent: async (thread: string) => {
      calls.push({ op: 'stop', thread })
      if (opts.stopFails) throw new Error('topic:t1 has no agent running')
    },
  } as unknown as AgentsDeps)
  const router = new Router(wire, { subjects: () => [agents] } as never)
  return {
    router,
    calls,
    stoppedTasks,
    state: () => current,
    refreshed: () => refreshed,
  }
}

const inTopic = (): AppState => ({
  ...initialState(),
  side: 'threads',
  threads: { place: 'channel:tade-here', thread: 'topic:t1' },
})

describe('the thread agent slash commands', () => {
  it('starts the open topic’s agent with the words, then stops that agent, through tade_thread’s ops', async () => {
    const window = commandWindow(inTopic())
    await window.router.act('/agent look at ~/Downloads')
    await window.router.act('/stop')
    expect(window.calls).toEqual([
      { op: 'agent', thread: 'topic:t1', prompt: 'look at ~/Downloads' },
      { op: 'stop', thread: 'topic:t1' },
    ])
    // The topic's operation, not the generic task stop, owned both acts.
    expect(window.stoppedTasks).toEqual([])
    expect(window.refreshed()).toBe(2)
    expect(window.state().notice).toContain('here/t1 stopped')
    expect(window.state().notice).toContain('thread and its conversation stay')
  })

  it('uses the topic open in the lower pane too, and says when an old conversation comes back', async () => {
    const window = commandWindow(showThreadTab(initialState(), 'topic:t1'), { back: true })
    await window.router.act('/agent carry on')
    expect(window.calls).toEqual([{ op: 'agent', thread: 'topic:t1', prompt: 'carry on' }])
    expect(window.state().notice).toContain('what was running in the background ended')
  })

  it('starts nothing without words or outside a topic', async () => {
    const missing = commandWindow(inTopic())
    await missing.router.act('/agent   ')
    expect(missing.calls).toEqual([])
    expect(missing.state().notice).toContain('/agent what it should do')

    const onTask = commandWindow({
      ...inTopic(),
      threads: { place: 'project:tade', thread: 'task:tade/apns-push-sender' },
    })
    await onTask.router.act('/agent look at the logs')
    expect(onTask.calls).toEqual([])
    expect(onTask.state().notice).toContain('open a topic')
  })

  it('says why stopping refused, and leaves the ordinary /stop outside a topic unchanged', async () => {
    const refused = commandWindow(inTopic(), { stopFails: true })
    await refused.router.act('/stop')
    expect(refused.state().notice).toContain('has no agent running')

    const ordinary = commandWindow({
      ...initialState(),
      focused: 'app/refunds',
      panes: [{ task: 'app/refunds', name: 'refunds', lane: 'app/refunds/agent' }],
    } as unknown as AppState)
    await ordinary.router.act('/stop')
    expect(ordinary.stoppedTasks).toEqual(['app/refunds'])
    expect(ordinary.calls).toEqual([])
  })
})
