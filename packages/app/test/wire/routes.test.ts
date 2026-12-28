import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import type { HarnessModels } from '@tade/harnesses-core'
import { taskFilePath } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { AppState, TaskSnapshot } from '../../src/model.ts'
import type { ModelPanel } from '../../src/panels/models/state.ts'
import { choicesFor } from '../../src/panels/settings/state.ts'
import { emptyTranscript } from '../../src/transcript.ts'
import { ACCOUNT_FRESH_MS, Routes } from '../../src/wire/routes.ts'

// What each agent's harness lets a person ask of it, learned as the tasks
// refresh.
//
// A harness is the task file's word, else its project's route in the config, so
// what it offers can only move when one of those does. It was learned again
// for every task on every two-second beat all the same: two YAML files read and
// parsed per agent, to learn what was already known. Counted in beats, never
// over a sleep.

/** What a harness declares it can be asked, as far as the menus read it. */
const capabilities = {
  model: 'live' as const,
  thinking: 'live' as const,
  rename: 'live' as const,
  thinkingLevels: ['low' as const, 'high' as const],
  why: {},
}

function learning() {
  const home = tmp('tade-routes-')
  const task = 'app/refunds'
  const file = taskFilePath(home, task)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'id: app/refunds\nproject: app\n')
  let asked = 0
  let drawn = 0
  const wire = {
    opts: {
      home,
      config: ConfigSchema.parse({ projects: {} }),
      client: {
        agentHarness: async () => {
          asked++
          return { harness: 'durable', account: null, capabilities }
        },
      },
    },
    live: { worktreeOf: () => '/wt/refunds' },
    draw: () => {
      drawn++
    },
  }
  const routes = new Routes(wire as never, {} as never)
  const tasks = [{ task, state: 'working' }] as TaskSnapshot[]
  return {
    routes,
    wire,
    file,
    asked: () => asked,
    drawn: () => drawn,
    beat: () => routes.learnHarnesses(tasks),
  }
}

describe('what an agent’s harness offers, learned as the tasks refresh', () => {
  it('is read once, and not again on a beat where nothing it is read from moved', async () => {
    const { routes, asked, drawn, beat } = learning()
    await beat()
    expect(asked()).toBe(1)
    expect(drawn()).toBe(1)
    expect(routes.offersFor('app/refunds')?.harness).toBe('durable')
    for (let beats = 0; beats < 10; beats++) await beat()
    expect(asked(), 'the task file was read again for nothing').toBe(1)
    expect(drawn()).toBe(1)
  })

  it('is read again when its task file is written, or the config is', async () => {
    const { wire, file, asked, beat } = learning()
    await beat()
    // What choosing another harness for it writes.
    writeFileSync(file, 'id: app/refunds\nproject: app\nharness: durable\n')
    await beat()
    expect(asked()).toBe(2)
    await beat()
    expect(asked()).toBe(2)
    // Every config written is a new one, routes and all.
    wire.opts.config = ConfigSchema.parse({ projects: {} })
    await beat()
    expect(asked()).toBe(3)
  })
})

// Which account an agent runs as, said on the rule under its header: learned
// with its harness, named the way tade_limits names it, and for a harness on
// another's sign-ins the one it borrows.
describe('the account an agent runs as, as its header says it', () => {
  const NOW = Date.parse('2026-12-17T12:00:00Z')
  const HOUR = 3_600_000
  /** A row of the accounts list: what names a sign-in, and nothing about its plan. */
  const sign = (harness: string, name: string | null, ownName?: string) => ({
    harness,
    name,
    ...(ownName ? { ownName } : {}),
    status: { signedIn: true, who: null, plan: null, problem: null },
    limits: null,
  })
  /** A sign-in's plan as `planUsage` hands it over: its last reading, `ago` before now. */
  const plan = (
    harness: string,
    account: string | null,
    used: number | null,
    opts: { ago?: number; remembered?: boolean; resetsIn?: number } = {},
  ) => ({
    harness,
    account,
    can: 'while-working' as const,
    pays: 'plan' as const,
    why: null,
    said:
      used === null
        ? null
        : {
            at: NOW - (opts.ago ?? 0),
            windows: [
              { label: '5h', used, resetsAt: NOW + (opts.resetsIn ?? HOUR) },
              { label: '7d', used: 20, resetsAt: NOW + 48 * HOUR },
            ],
            ...(opts.remembered ? { remembered: true as const } : {}),
          },
  })
  function on(harness: string, account: string | null, accounts: unknown[], plans: unknown[] = []) {
    const home = tmp('tade-account-')
    const task = 'app/refunds'
    const file = taskFilePath(home, task)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'id: app/refunds\nproject: app\n')
    let asked = 0
    const wire = {
      opts: {
        home,
        config: ConfigSchema.parse({ projects: {} }),
        client: {
          agentHarness: async () => ({
            harness,
            account,
            capabilities: { ...capabilities, accounts: true },
          }),
          planUsage: () => {
            asked++
            return plans
          },
        },
      },
      live: { worktreeOf: () => '/wt/refunds' },
      now: () => NOW,
      draw: () => {},
    }
    const routes = new Routes(wire as never, { accounts: () => accounts } as never)
    return {
      routes,
      plans,
      asked: () => asked,
      learn: () => routes.learnHarnesses([{ task, state: 'working' }] as TaskSnapshot[]),
    }
  }

  it('says nothing until its harness has said which account it is on', () => {
    const { routes } = on('durable', 'personal', [])
    expect(routes.accountShown('app/refunds')).toBeNull()
  })

  it('names an added account, with what is left of its fullest window', async () => {
    const { routes, learn } = on(
      'durable',
      'personal',
      [sign('durable', 'personal')],
      [plan('durable', 'personal', 38)],
    )
    await learn()
    expect(routes.accountShown('app/refunds')).toEqual({
      label: '@personal',
      left: { percent: 62, window: '5h' },
      movable: true,
    })
  })

  it('calls its harness’s own sign-in by the name it was given, else default', async () => {
    const named = on('durable', null, [sign('durable', null, 'work')])
    await named.learn()
    expect(named.routes.accountShown('app/refunds')?.label).toBe('@work')
    const plain = on('durable', null, [sign('durable', null)])
    await plain.learn()
    expect(plain.routes.accountShown('app/refunds')?.label).toBe('default')
  })

  it('says an agent an older Tade filed under Claude Code is on the sign-in it borrows, by its name alone', async () => {
    // Claude Code's sign-ins are the one harness's now (`signsInAs`): an agent
    // whose harness was written down as claude-code is shown on that one, and
    // never with the harness's name.
    const { routes, learn } = on(
      'claude-code',
      'vrolta',
      [sign('durable', 'vrolta')],
      [plan('durable', 'vrolta', 90)],
    )
    await learn()
    expect(routes.accountShown('app/refunds')).toMatchObject({
      label: '@vrolta',
      left: { percent: 10, window: '5h' },
    })
  })

  it('moves as agents report, with the accounts list never read again', async () => {
    const { routes, learn, plans } = on(
      'durable',
      'personal',
      [sign('durable', 'personal')],
      [plan('durable', 'personal', 38)],
    )
    await learn()
    expect(routes.accountShown('app/refunds')?.left?.percent).toBe(62)
    // What an agent's turn ending writes (`plan_said`), and the workbench keeps.
    plans[0] = plan('durable', 'personal', 71)
    expect(routes.accountShown('app/refunds')?.left?.percent).toBe(29)
  })

  it('never draws a plan nobody has said as all of it left', async () => {
    const silent = on('durable', 'personal', [], [plan('durable', 'personal', null)])
    await silent.learn()
    expect(silent.routes.accountShown('app/refunds')?.left).toBeNull()
    // Every window started over since its reading: what is used of the new one is unknown.
    const reset = on(
      'durable',
      'personal',
      [],
      [
        {
          ...plan('durable', 'personal', 95),
          said: { at: NOW - 6 * HOUR, windows: [{ label: '5h', used: 95, resetsAt: NOW - HOUR }] },
        },
      ],
    )
    await reset.learn()
    expect(reset.routes.accountShown('app/refunds')?.left).toBeNull()
    // And no sign-in at all is nothing, not a full plan.
    const none = on('durable', 'personal', [])
    await none.learn()
    expect(none.routes.accountShown('app/refunds')?.left).toBeNull()
  })

  it('says how old a reading is once it is old, and a remembered one is at most that much left', async () => {
    const fresh = on('durable', 'personal', [], [plan('durable', 'personal', 40, { ago: 60_000 })])
    await fresh.learn()
    expect(fresh.routes.accountShown('app/refunds')?.left).toEqual({ percent: 60, window: '5h' })
    const old = on(
      'durable',
      'personal',
      [],
      [plan('durable', 'personal', 40, { ago: ACCOUNT_FRESH_MS })],
    )
    await old.learn()
    expect(old.routes.accountShown('app/refunds')?.left).toEqual({
      percent: 60,
      window: '5h',
      ago: ACCOUNT_FRESH_MS,
    })
    const kept = on(
      'durable',
      'personal',
      [],
      [plan('durable', 'personal', 40, { ago: 60_000, remembered: true })],
    )
    await kept.learn()
    expect(kept.routes.accountShown('app/refunds')?.left).toEqual({
      percent: 60,
      window: '5h',
      atMost: true,
      ago: 60_000,
    })
  })

  it('costs a frame next to nothing: no wait, and quick over many sign-ins', async () => {
    const many = Array.from({ length: 40 }, (_, at) => plan('durable', `a${at}`, at))
    const { routes, learn, asked } = on('durable', 'a39', [], many)
    await learn()
    // Synchronous by its type: a frame reads it and never waits on a harness.
    const said = routes.accountShown('app/refunds')
    expect(said).not.toBeInstanceOf(Promise)
    const was = asked()
    let best = Number.POSITIVE_INFINITY
    for (let round = 0; round < 20; round++) {
      const from = performance.now()
      for (let frame = 0; frame < 100; frame++) routes.accountShown('app/refunds')
      best = Math.min(best, (performance.now() - from) / 100)
    }
    // One read of what is held per frame, and nothing else asked.
    expect(asked() - was).toBe(2000)
    // A quarter of a millisecond: the window draws four frames a second, and
    // this is one fold over a list of a few sign-ins, held to forty here.
    expect(best, `${best.toFixed(3)}ms for the chip`).toBeLessThan(0.25)
  })

  it('says it again once it moves', async () => {
    let account: string | null = 'personal'
    const { routes } = on('durable', null, [])
    const wire = (routes as unknown as { wire: { opts: { client: Record<string, unknown> } } }).wire
    wire.opts.client.agentHarness = async () => ({ harness: 'durable', account, capabilities })
    const learn = () =>
      routes.learnHarnesses([{ task: 'app/refunds', state: 'working' }] as TaskSnapshot[])
    await learn()
    expect(routes.accountShown('app/refunds')?.label).toBe('@personal')
    account = 'vrolta'
    // What `chooseAccount` does after the move, so the next beat asks again.
    ;(routes as unknown as { learnedFrom: Map<string, unknown> }).learnedFrom.delete('app/refunds')
    await learn()
    expect(routes.accountShown('app/refunds')?.label).toBe('@vrolta')
  })
})

/** A model a harness offers, as its catalog names it. */
const offered = (id: string) => ({ id: `openai/${id}`, provider: 'openai', name: id })

/**
 * A picker for the orchestrator, which runs in Pi Durable: what it said the last
 * time it was asked, and the orchestrator's own answer, held until `answer`.
 */
function picking(lastSaid: readonly string[], inUse: string | null = null) {
  let answer: (models: HarnessModels) => void = () => {}
  let state = { panel: null, panes: [] } as unknown as AppState
  const wire = {
    opts: {
      config: ConfigSchema.parse({ projects: {}, orchestrator: { harness: 'durable' } }),
      models: async (harness: string) => ({ harness, models: lastSaid.map(offered), why: null }),
      orchestratorModels: () => new Promise<HarnessModels>((resolve) => (answer = resolve)),
    },
    live: null,
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
  }
  const routes = new Routes(wire as never, { thinkerModel: () => inUse } as never)
  return {
    routes,
    wire,
    answer: (ids: readonly string[]) =>
      answer({ harness: 'durable', models: ids.map(offered), why: null }),
  }
}

describe('the model picker, opened before its harness has answered', () => {
  it('opens at once on what the harness said last, says it is asking, and fills in', async () => {
    const { routes, wire, answer } = picking(['gpt-5'])
    await routes.refreshModels()
    const opening = routes.openModels('orchestrator')
    // Before the harness has said a word: the panel is there, on the list it gave last.
    expect(wire.state.panel).toMatchObject({ kind: 'model', for: 'orchestrator' })
    expect(routes.panel()).toMatchObject({ modelsFrom: { harness: 'durable', asking: true } })
    expect(routes.offeredModels().map((one) => one.id)).toEqual(['openai/gpt-5'])
    answer(['gpt-5', 'gpt-5.5'])
    await opening
    expect(routes.panel()?.modelsFrom?.asking).toBeUndefined()
    expect(routes.offeredModels().map((one) => one.id)).toEqual(['openai/gpt-5', 'openai/gpt-5.5'])
  })

  it('keeps the keyboard on the model it was on when the answer moves it', async () => {
    const { routes, wire, answer } = picking(['gpt-5', 'gpt-5.5'], 'gpt-5')
    await routes.refreshModels()
    const opening = routes.openModels('orchestrator')
    expect(wire.state.panel).toMatchObject({ index: 0 })
    // Walked to gpt-5.5 while it was asked, and the answer put another above it.
    wire.put({ ...wire.state, panel: { ...(wire.state.panel as ModelPanel), index: 1 } })
    answer(['o4', 'gpt-5', 'gpt-5.5'])
    await opening
    expect(wire.state.panel).toMatchObject({ index: 2 })
  })

  it('leaves alone a picker closed while it was asked', async () => {
    const { routes, wire, answer } = picking(['gpt-5'])
    await routes.refreshModels()
    const opening = routes.openModels('orchestrator')
    wire.put({ ...wire.state, panel: null })
    answer(['gpt-5', 'gpt-5.5'])
    await opening
    expect(wire.state.panel).toBeNull()
  })
})

describe('an agent moved to another model or thinking level, from the window', () => {
  /** A window whose workbench switched the agent, and the config it was opened with. */
  function choosing() {
    let state = { panel: null, panes: [], transcript: emptyTranscript() } as unknown as AppState
    const config = ConfigSchema.parse({ projects: {} })
    const wire = {
      opts: {
        home: tmp('tade-routes-'),
        config,
        client: {
          setAgentModel: async () => ({ provider: 'openai', id: 'gpt-5' }),
          setAgentThinking: async () => ({ level: 'high' }),
        },
      },
      live: null,
      get state() {
        return state
      },
      put: (next: AppState) => {
        state = next
      },
      draw: () => {},
      now: () => 0,
    }
    let used = 0
    const routes = new Routes(wire as never, { useConfig: () => used++ } as never)
    const panel = { kind: 'model', for: 'app/refunds' } as ModelPanel
    return { routes, panel, wire, config, used: () => used, notice: () => wire.state.notice }
  }

  it('moves that agent alone, and says new agents keep the default in Settings', async () => {
    const { routes, panel, wire, config, used, notice } = choosing()
    await routes.chooseModel(panel, 'openai/gpt-5')
    expect(notice()).toBe(
      'app/refunds is switching to gpt-5; new agents keep the default, in Settings › Models',
    )
    await routes.chooseThinking('app/refunds', 'high')
    expect(notice()).toBe(
      'app/refunds thinks at high from its next turn; new agents keep the default, in Settings › Models',
    )
    // Nothing was written, so nothing is read back or handed round as new.
    expect(wire.opts.config).toBe(config)
    expect(used()).toBe(0)
  })

  it('says why, for the orchestrator, where the config it wrote will not load', async () => {
    const { routes, wire, used } = choosing()
    // Something else in the file is a value this Tade cannot take.
    writeFileSync(join(wire.opts.home, 'config.yaml'), 'workspace:\n  driver: screen\n')
    const said: string[] = []
    const put = wire.put
    Object.assign(wire, {
      put: (next: AppState) => {
        if (next.notice && next.notice !== wire.state.notice) said.push(next.notice)
        put(next)
      },
    })
    Object.assign(wire.opts.client, { log: { append: async () => {} } })
    await routes.chooseModel({ kind: 'model', for: 'orchestrator' } as ModelPanel, 'openai/gpt-5')
    expect(said[0]).toMatch(/^the config would not load \(workspace\.driver: .+\), so this window/)
    expect(used(), 'a config that did not load was handed round').toBe(0)
  })
})

describe('a Settings list of a harness nobody has asked yet', () => {
  /** Settings open on the Models page, a list open on `path`, and the harnesses asked. */
  function listing(path: string) {
    const asked: string[] = []
    let drawn = 0
    const wire = {
      opts: {
        config: ConfigSchema.parse({ projects: {} }),
        models: async (harness: string) => {
          asked.push(harness)
          return { harness, models: [offered('gpt-5')], why: null }
        },
      },
      state: { panel: { kind: 'settings', dropdown: { path, query: '', index: 0 } }, panes: [] },
      draw: () => {
        drawn++
      },
    }
    const routes = new Routes(wire as never, {} as never)
    return { routes, asked, drawn: () => drawn }
  }

  it('asks that harness once when its list opens, and draws what it said', async () => {
    const { routes, asked, drawn } = listing('workers.routes.default.harnesses.codex.model')
    routes.panel()
    routes.panel()
    expect(asked).toEqual(['codex'])
    await until(() => drawn() === 1)
    const choices = routes.panel()?.choices ?? []
    expect(choices.map((one) => [one.harness, one.value])).toEqual([['codex', 'openai/gpt-5']])
    routes.panel()
    expect(asked, 'asked again once it had answered').toEqual(['codex'])
  })

  it('keeps two accounts’ models apart, and says of one that it was never read', async () => {
    const path = 'workers.sizes.large.model'
    const config = ConfigSchema.parse({
      accounts: { team: { harness: 'durable' }, solo: { harness: 'durable' } },
      workers: { accounts: { durable: 'team' }, sizes: { large: { account: 'solo' } } },
    })
    const wire = {
      opts: {
        config,
        models: async (harness: string, account?: string | null) => ({
          harness,
          account,
          models: account === 'solo' ? [] : [offered('gpt-5')],
          why: null,
          ...(account === 'solo' ? { trouble: 'solo: models never read' } : {}),
        }),
      },
      state: { panel: { kind: 'settings', dropdown: { path, query: '', index: 0 } }, panes: [] },
      draw: () => {},
    }
    const routes = new Routes(wire as never, {} as never)
    await routes.refreshModels()
    const panel = routes.panel()
    const row = (account?: string) =>
      ({ type: { kind: 'model', harness: 'durable', ...(account ? { account } : {}) } }) as never
    expect(choicesFor(row(), panel?.choices ?? [])).toHaveLength(1)
    expect(choicesFor(row('solo'), panel?.choices ?? [])).toEqual([])
    expect(panel?.modelTroubles).toEqual([
      { harness: 'durable', account: 'solo', said: 'solo: models never read' },
    ])
  })

  it('asks nothing for a list that is not a model', () => {
    const { routes, asked } = listing('workers.routes.default.harnesses.codex.thinking')
    routes.panel()
    expect(asked).toEqual([])
  })
})

/** Until `ready` holds, a microtask at a time: a promise nobody can await is paced by what it does. */
async function until(ready: () => boolean): Promise<void> {
  for (let turns = 0; turns < 100 && !ready(); turns++) await Promise.resolve()
  expect(ready()).toBe(true)
}
