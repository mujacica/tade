import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type EventInput,
  type PlanStanding,
  senderOfTask,
  swapHomesFrom,
  swapsFrom,
  type TadeEvent,
} from '@tade/core'
import type { AccountStatus } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { HARNESS_ADAPTERS } from '../src/harnesses.ts'
import { type Balancing, balanceAccounts, type RunningAgent } from '../src/swaps.ts'
import { Workbench } from '../src/workbench.ts'

// `workers.swap` in the workbench: one pass over a stand-in for everything it
// touches, so which agents move and when is read exactly; then the whole of it
// over a real workbench, where a start reads the swap and a reopen remembers it.

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

function standing(account: string | null, used: number): PlanStanding {
  return {
    harness: 'claude-code',
    account,
    pays: 'plan',
    windows: [{ label: '5h', used, resetsAt: NOW + HOUR }],
    at: NOW - 60_000,
    cannotTell: null,
  }
}

/** A pass's world, held in memory: the lines it writes fold back into what it reads. */
function world(opts: {
  standings: PlanStanding[]
  running?: RunningAgent[]
  lines?: TadeEvent[]
  now?: number
}) {
  const lines: TadeEvent[] = [...(opts.lines ?? [])]
  const moved: [string, string | null][] = []
  let seq = 100
  const b: Balancing = {
    rule: { at: 90, back: true },
    now: opts.now ?? NOW,
    standings: opts.standings,
    newAgents: [{ harness: 'claude-code', account: 'work' }],
    running: opts.running ?? [],
    current: () => ({ swaps: swapsFrom(lines), homes: swapHomesFrom(lines) }),
    exists: () => true,
    refused: () => null,
    mayMove: () => true,
    signedIn: async () => true,
    ownName: () => null,
    write: async (input: EventInput) => {
      seq += 1
      lines.push({
        ...input,
        seq,
        ts: new Date(opts.now ?? NOW).toISOString(),
        urgency: 'notable',
        task: input.task ?? null,
      } as unknown as TadeEvent)
    },
    move: async (agent, to) => {
      moved.push([agent.task, to])
      return { carried: true }
    },
  }
  return { b, lines, moved }
}

const agent = (task: string, account: string | null, idle: boolean): RunningAgent => ({
  task,
  worktree: `/w/${task}`,
  harness: 'claude-code',
  account,
  idle,
  sender: senderOfTask(task),
})

describe('balanceAccounts', () => {
  it('swaps a sign-in at its limit and moves only the agents between turns', async () => {
    const { b, lines, moved } = world({
      standings: [standing('work', 94), standing('personal', 20)],
      running: [agent('app/idle', 'work', true), agent('app/busy', 'work', false)],
    })
    await balanceAccounts(b)
    expect(moved).toEqual([['app/idle', 'personal']])
    expect(lines.map((one) => [one.task, one.detail.from, one.detail.to])).toEqual([
      [null, 'work', 'personal'],
      ['app/idle', 'work', 'personal'],
    ])
    expect(String(lines[1]?.detail.says)).toBe(
      'app/idle moved from @work to @personal between turns, its conversation carried.',
    )
    // The busy one finishes its turn: the next pass moves it, and swaps nothing again.
    const next = world({
      standings: [standing('work', 94), standing('personal', 20)],
      running: [agent('app/busy', 'work', true)],
      lines,
    })
    await balanceAccounts(next.b)
    expect(next.moved).toEqual([['app/busy', 'personal']])
    expect(next.lines.filter((one) => !one.task)).toHaveLength(1)
  })

  it('moves no work to a sign-in that may not carry it, and picks one that may', async () => {
    const { b, lines, moved } = world({
      standings: [standing('work', 94), standing('personal', 10), standing('second', 40)],
      running: [agent('app/a', 'work', true), agent('shop/b', 'work', true)],
    })
    // `app` links work and second; `shop` links work alone.
    b.newAgents = [
      { harness: 'claude-code', account: 'work', sender: { projects: ['app'], agentOf: 'app' } },
    ]
    b.refused = (sender, account) =>
      account === 'work' || (sender.agentOf === 'app' && account === 'second') ? null : 'not linked'
    await balanceAccounts(b)
    expect(moved).toEqual([['app/a', 'second']])
    expect(lines.filter((one) => !one.task).map((one) => one.detail.to)).toEqual(['second'])
  })

  it('swaps nothing where no other sign-in may carry it', async () => {
    const { b, lines, moved } = world({
      standings: [standing('work', 94), standing('personal', 10)],
      running: [agent('app/a', 'work', true)],
    })
    b.newAgents = []
    b.refused = (_sender, account) => (account === 'work' ? null : 'not linked')
    await balanceAccounts(b)
    expect(moved).toEqual([])
    expect(lines).toEqual([])
  })

  it('brings moved agents home once the swap is over, and leaves one somebody moved since', async () => {
    const before = world({
      standings: [standing('work', 94), standing('personal', 20)],
      running: [agent('app/a', 'work', true), agent('app/b', 'work', true)],
    })
    await balanceAccounts(before.b)
    // The window reset; app/b was put on the own sign-in by hand meanwhile.
    const after = world({
      standings: [{ ...standing('work', 0), windows: [], at: null, cannotTell: 'reset' }],
      running: [agent('app/a', 'personal', true), agent('app/b', null, true)],
      lines: before.lines,
      now: NOW + HOUR,
    })
    await balanceAccounts(after.b)
    expect(after.moved).toEqual([['app/a', 'work']])
    const ended = after.lines.find((one) => one.detail.back === true)
    expect(String(ended?.detail.says)).toContain('@work has room again')
  })

  it('leaves an agent whose model the other account lacks, and moves the rest', async () => {
    const { b, lines, moved } = world({
      standings: [standing('work', 97), standing('spare', 4)],
      running: [agent('app/a', 'work', true), agent('app/b', 'work', true)],
    })
    const { move } = b
    await balanceAccounts({
      ...b,
      move: async (one, to) => (one.task === 'app/a' ? null : move(one, to)),
    })
    expect(moved).toEqual([['app/b', 'spare']])
    expect(lines.map((line) => line.task)).toEqual([null, 'app/b'])
  })

  it('passes over a sign-in that is not signed in, and swaps nothing where none is', async () => {
    const { b, lines } = world({
      standings: [
        standing('work', 97),
        { ...standing('new', 0), windows: [], at: null, cannotTell: 'has not said' },
      ],
    })
    await balanceAccounts({ ...b, signedIn: async () => false })
    expect(lines).toEqual([])
  })
})

/** What the own sign-in says it is in these tests: signed out, so nothing about its kind. */
let ownSaid: AccountStatus = {
  signedIn: false,
  who: null,
  plan: null,
  method: null,
  problem: 'not signed in yet',
}

describe('workers.swap over a real workbench', () => {
  let client: Workbench | null = null
  afterEach(async () => {
    await client?.close().catch(() => {})
    client = null
    ownSaid = { signedIn: false, who: null, plan: null, method: null, problem: 'not signed in yet' }
  })

  it('starts new agents on the account with room, remembers it across a reopen, and comes back after the reset', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-')
    writeFileSync(
      join(home, 'config.yaml'),
      `accounts:\n  work: { harness: durable }\n  personal: { harness: durable }\nprojects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: true\n    to: [personal]\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const now = Date.now()
    // What each sign-in's adapter last heard about its plan.
    const heard: Record<string, { minutes: number; used: number; resetsAt: number } | null> = {
      work: { minutes: 300, used: 95, resetsAt: now + HOUR },
      personal: { minutes: 300, used: 12, resetsAt: now + 2 * HOUR },
    }
    const open = () =>
      Workbench.open({
        home,
        harnessHome: tmp('tade-own-home-'),
        harnesses: {
          durable: (opts) => {
            const adapter = make(opts)
            const reading = heard[opts.account?.name ?? '']
            adapter.limits = () => (reading ? { at: now - 1_000, windows: [reading] } : null)
            adapter.account = async () => ownSaid
            return adapter
          },
        },
      })
    client = await open()
    await client.useAccount('durable', 'work')
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    expect((await client.agentHarness(task.id)).account).toBe('work')

    await client.balanceAccounts(now)
    expect((await client.agentHarness(task.id)).account).toBe('personal')
    const swapped = (await client.log.read({ types: ['account_swapped'] })) as AccountLine[]
    expect(swapped.map((one) => [one.detail.from, one.detail.to])).toEqual([['work', 'personal']])
    expect(String(swapped[0]?.detail.says)).toContain('@work has used 95%')
    // A task made after the swap goes where the work went.
    const later = await client.createTask({ project: 'app', slug: 'later', intent: 'fix it' })
    expect(await client.agentHarness(later.id)).toMatchObject({
      harness: 'durable',
      account: 'personal',
    })
    // The setting still says what the person wrote.
    expect((client.config.workers.accounts as Record<string, string>).durable).toBe('work')

    // A Tade opened again redirects as the last one did.
    await client.close()
    client = await open()
    expect((await client.agentHarness(task.id)).account).toBe('personal')

    // Past the reset, the work comes back.
    await client.balanceAccounts(now + HOUR + 1_000)
    expect((await client.agentHarness(task.id)).account).toBe('work')
    expect((await client.agentHarness(later.id)).account).toBe('work')
    const ended = (await client.log.read({ types: ['account_swapped'] })) as AccountLine[]
    expect(ended.at(-1)?.detail.back).toBe(true)
  })

  it('moves the orchestrator off a plan only it runs low on, and back after the reset', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-thinker-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: true\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const now = Date.now()
    const heard: Record<string, { minutes: number; used: number; resetsAt: number } | null> = {
      work: { minutes: 300, used: 95, resetsAt: now + HOUR },
      personal: { minutes: 300, used: 12, resetsAt: now + 2 * HOUR },
    }
    client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          adapter.limits = () => {
            const reading = heard[opts.account?.name ?? '']
            return reading ? { at: Date.now(), windows: [reading] } : null
          }
          adapter.account = async () => ownSaid
          return adapter
        },
      },
    })
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.addAccount({ name: 'personal', harness: 'durable' })
    // New agents run as the own sign-in; the orchestrator alone runs as work.
    client.config = {
      ...client.config,
      orchestrator: {
        ...client.config.orchestrator,
        harness: 'durable',
        account: 'work',
      },
    }
    expect(client.orchestratorSignIn()).toBe('work')
    // Nothing says where it may go on, so it stays, whatever `workers.swap` says of agents.
    await client.balanceAccounts(now)
    expect(client.orchestratorSignIn()).toBe('work')

    client.config = {
      ...client.config,
      orchestrator: { ...client.config.orchestrator, when_full: ['personal'] },
    }
    expect(client.orchestratorSignIn()).toBe('personal')
    // The setting still says what the person wrote.
    expect(client.config.orchestrator.account).toBe('work')

    // Its plan has room again.
    heard.work = { minutes: 300, used: 3, resetsAt: now + 5 * HOUR }
    expect(client.orchestratorSignIn()).toBe('work')
  })

  // 2026-12-29: `@personal` at 91% of its week, `workers.swap` on, and the own
  // sign-in a fresh Claude subscription whose last week had reset with nothing
  // said since. It moved nothing: the own sign-in was read as paid per token off
  // Pi Durable's money declaration, and `swapsDue` never sends work to one.
  it('moves work off a named account onto the own sign-in on a subscription whose window reset', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-own-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: true\n    to: [default]\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const now = Date.now()
    ownSaid = {
      signedIn: true,
      who: 'amir@example.com',
      plan: 'max',
      method: 'claude.ai',
      problem: null,
    }
    client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          adapter.limits = () =>
            opts.account?.name === 'personal'
              ? { at: now - 1_000, windows: [{ minutes: 10_080, used: 91, resetsAt: now + HOUR }] }
              : // The own sign-in's week started over yesterday, and nothing has said since.
                {
                  at: now - 6 * 24 * HOUR,
                  windows: [{ minutes: 10_080, used: 40, resetsAt: now - 24 * HOUR }],
                }
          adapter.account = async () => ownSaid
          return adapter
        },
      },
    })
    await client.addAccount({ name: 'personal', harness: 'durable' })
    await client.useAccount('durable', 'personal')
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    expect((await client.agentHarness(task.id)).account).toBe('personal')

    await client.balanceAccounts(now)
    // A plan, with room unknown: never per token, never full.
    const own = client.planUsage().find((one) => one.account === null)
    expect(own?.pays).toBe('plan')
    const swapped = (await client.log.read({ types: ['account_swapped'] })) as AccountLine[]
    expect(swapped.map((one) => [one.detail.from, one.detail.to])).toEqual([['personal', null]])
    expect(String(swapped[0]?.detail.says)).toContain('has not said how full its plan is')
    expect((await client.agentHarness(task.id)).account ?? null).toBeNull()
  })

  it('never moves work onto an own sign-in that says it is paid by API key', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-own-key-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: true\n    to: [default]\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const now = Date.now()
    ownSaid = { signedIn: true, who: null, plan: null, method: 'api-key', problem: null }
    client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          adapter.limits = () =>
            opts.account?.name === 'personal'
              ? { at: now - 1_000, windows: [{ minutes: 10_080, used: 91, resetsAt: now + HOUR }] }
              : null
          adapter.account = async () => ownSaid
          return adapter
        },
      },
    })
    await client.addAccount({ name: 'personal', harness: 'durable' })
    await client.useAccount('durable', 'personal')
    await client.balanceAccounts(now)
    expect(client.planUsage().find((one) => one.account === null)?.pays).toBe('per-token')
    expect(await client.log.read({ types: ['account_swapped'] })).toEqual([])
  })

  it('says when the own sign-in’s kind could not be asked', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-own-warning-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: true\n    to: [default]\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          adapter.account = async () => {
            throw new Error('the sign-in could not be read')
          }
          return adapter
        },
      },
    })
    await client.balanceAccounts(NOW)
    const warnings = await client.log.read({ types: ['warning'] })
    expect(warnings.map((one) => one.detail.message)).toContain(
      "could not ask what durable's own sign-in is: the sign-in could not be read",
    )
  })

  it('does nothing while the setting is off', async () => {
    const repo = mkrepo()
    const home = tmp('tade-swap-off-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  swap:\n    enabled: false\n`,
    )
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          const used = opts.account?.name === 'work' ? 99 : 1
          adapter.limits = () => ({
            at: Date.now(),
            windows: [{ minutes: 300, used, resetsAt: Date.now() + HOUR }],
          })
          return adapter
        },
      },
    })
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.addAccount({ name: 'personal', harness: 'durable' })
    await client.useAccount('durable', 'work')
    await client.balanceAccounts()
    expect(await client.log.read({ types: ['account_swapped'] })).toEqual([])
  })
})

type AccountLine = TadeEvent & { detail: Record<string, unknown> }
