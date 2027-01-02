import { mkdirSync, writeFileSync } from 'node:fs'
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

describe('what a durable agent’s commands run under', () => {
  function given(yaml: string) {
    const home = tmp('tade-agent-given-')
    const write = (text: string) => writeFileSync(join(home, 'config.yaml'), text)
    write(yaml)
    const agent = new Agent({
      launch: DurableLaunch.parse({
        store: join(home, 'runs', 'durable', 'x.sqlite'),
        limits: join(home, 'limits.json'),
        model: null,
      }),
      cwd: home,
      env: { PATH: '/usr/bin', TIDES_KEY: 'k', TADE_TASK_ID: 'ledger/fix' },
      calls: join(home, 'calls'),
      lettingGo: () => false,
      log: () => {},
      onEnded: () => {},
    }) as unknown as {
      commandEnv(): Record<string, string>
      shellEnv(): NodeJS.ProcessEnv
    }
    return { agent, write }
  }
  const linked = (allow = '') =>
    `accounts:\n  northwind: { harness: durable }\nprojects:\n  ledger: { root: /src/ledger, links: [{ account: northwind }]${allow} }\n`

  it('is all the lane had where its project has no links', () => {
    const { agent } = given('projects:\n  ledger: { root: /src/ledger }\n')
    expect(agent.commandEnv().TIDES_KEY).toBe('k')
    expect(agent.shellEnv()).toEqual(agent.commandEnv())
  })

  it('is the fixed list where it has, with what is allowed there at the next command', () => {
    const { agent, write } = given(linked())
    expect(agent.commandEnv()).toEqual({ PATH: '/usr/bin', TADE_TASK_ID: 'ledger/fix' })
    // Laid over the host's own by Pi Durable, so what is not given is taken out by name.
    process.env.TADE_TEST_HOST_KEY = 'k'
    const shell = agent.shellEnv()
    delete process.env.TADE_TEST_HOST_KEY
    expect('TADE_TEST_HOST_KEY' in shell).toBe(true)
    expect(shell.TADE_TEST_HOST_KEY).toBeUndefined()
    expect(shell.PATH).toBe('/usr/bin')
    write(linked(', allow: { env: [TIDES_KEY] }'))
    expect(agent.commandEnv().TIDES_KEY).toBe('k')
    // A file that does not load now is taken as it last did.
    write('projects: [links')
    expect(agent.commandEnv().TIDES_KEY).toBe('k')
  })

  it('has its project’s own variables over them, linked or not, as the file is now', () => {
    const root = tmp('tade-agent-project-')
    mkdirSync(join(root, '.claude'))
    const sets = (text: string) => writeFileSync(join(root, '.claude', 'settings.local.json'), text)
    sets(JSON.stringify({ env: { TIDES_KEY: 'made-up', TADE_HOME: '/made-up' } }))
    for (const yaml of [linked(), 'projects:\n  ledger: { root: /src/ledger }\n']) {
      const { agent } = given(yaml.replace('/src/ledger', root))
      const said: HostToLane[] = []
      ;(agent as unknown as Agent).view = { send: (one) => said.push(one) }
      expect(agent.commandEnv().TIDES_KEY).toBe('made-up')
      expect(agent.shellEnv().TIDES_KEY).toBe('made-up')
      expect(agent.commandEnv().TADE_HOME).toBeUndefined()
      // What is not given is said by name, once however many commands run.
      expect(JSON.stringify(said).match(/sets TADE_HOME/g)).toHaveLength(1)
      expect(JSON.stringify(said)).not.toContain('made-up')
    }
    const { agent } = given(linked().replace('/src/ledger', root))
    sets(JSON.stringify({ env: { TIDES_KEY: 'edited' } }))
    expect(agent.commandEnv().TIDES_KEY).toBe('edited')
    sets('{ "env": made-up')
    expect('TIDES_KEY' in agent.commandEnv()).toBe(false)
  })

  it('has none of another project’s', () => {
    const other = tmp('tade-agent-other-')
    mkdirSync(join(other, '.claude'))
    writeFileSync(join(other, '.claude', 'settings.local.json'), '{"env":{"SHOP_KEY":"made-up"}}')
    const { agent } = given(
      `projects:\n  ledger: { root: /src/ledger }\n  shop: { root: ${other} }\n`,
    )
    expect('SHOP_KEY' in agent.commandEnv()).toBe(false)
  })
})

describe('the commands a durable agent obeys', () => {
  it('looks for a question the words may answer, and never for news that answers nothing', async () => {
    const { controls } = commandAgent()
    let asked = 0
    // Any reach into the harness here is the look for a waiting question.
    controls.harness = new Proxy({} as Harness, {
      get: () => {
        asked++
        throw new Error('no store here')
      },
    })
    controls.root = { id: 'root' } as unknown as Conversation
    controls.obey({ type: 'steer', message: 'HEAD moved', aside: true })
    expect(asked).toBe(0)
    controls.obey({ type: 'steer', message: 'B' })
    await until(() => asked > 0)
  })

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
