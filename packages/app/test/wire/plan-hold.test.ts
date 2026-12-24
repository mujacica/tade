import { ConfigSchema, type PlanSource } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { AppOptions } from '../../src/app.ts'
import { SPAWNING_MS, until, windowUnderTest } from './harness.ts'

// Work a schedule or a watch made, on a plan window that is nearly gone: held
// at the moment it would start where `queue.hold_scheduled` says so, through
// the one hold path there is, and started as ever where it does not — or where
// the window is another sign-in's than the one the work would run as.

/** A sign-in on a plan whose session window has been seen 95% used. */
const nearlyFull = (): PlanSource => ({
  harness: 'durable',
  account: null,
  can: 'while-working',
  pays: 'plan',
  why: null,
  said: {
    at: Date.now(),
    windows: [{ label: '5h', used: 95, resetsAt: Date.now() + 3_600_000 }],
  },
})

describe('scheduled work on a full plan', () => {
  let client: Workbench
  const { start: openWindow } = windowUnderTest(({ client: workbench, repo }) => {
    client = workbench
    client.config = ConfigSchema.parse({
      projects: { app: { root: repo.root } },
      workers: {
        routes: { default: { harness: 'durable', model: 'claude-code/claude-opus-5-5' } },
      },
    })
    const adapter = client['adapterFor']('durable')
    // Exercise scheduled preflight and plan matching, without asking Claude
    // about a real sign-in or starting a model if the launch is allowed.
    adapter.startCredential = async (model) =>
      model.provider === 'claude-code'
        ? { kind: 'account-plan' }
        : { kind: 'blocked', because: 'the fixture only has a Claude Code subscription' }
    adapter.launchSpec = () => ({ command: '/bin/cat', args: [], env: {} })
  })

  const start = (over: Partial<AppOptions> = {}) => openWindow({ ...over, config: client.config })

  /** A watch, and one finding of it made into queued work — not proposed, so the rule is what starts it. */
  async function found(): Promise<string> {
    await client.setSchedule(
      {
        id: 'deps-app',
        name: 'deps.updates',
        project: 'app',
        said: 'keep the dependencies current',
        when: { every: '1d' },
        does: { kind: 'watch', watch: 'deps.updates', input: {}, found: 'agent', most: 2 },
        missed: 'once',
        by: 'you',
        created: '2026-10-17T02:00:00.000Z',
      },
      'you',
    )
    const made = await client.watchFound(
      'deps-app',
      { key: 'left-pad@1.3.1', title: 'left-pad 1.3.1' },
      { agent: { title: 'bump left-pad', prompt: 'Bump it.', alone: true } },
    )
    return made.task ?? ''
  }

  it('holds it, names the setting, and starts nothing', async () => {
    client.planUsage = () => [nearlyFull()]
    const task = await found()
    const told: string[] = []
    // A window someone opened a moment ago: they are here, so nothing says otherwise.
    await start({ thinker: { ask: async () => 'ok', tell: async (text) => void told.push(text) } })
    await until(
      'held on the plan',
      async () =>
        String(
          (await client.events({ types: ['queue_held'], task }))[0]?.detail.because ?? '',
        ).includes('queue.hold_scheduled is on'),
      SPAWNING_MS,
    )
    expect(client.runs().some((run) => run.task === task)).toBe(false)
    expect(await client.events({ types: ['run_started'], task })).toEqual([])
    await until('the orchestrator told', () => told.some((text) => text.includes(task)))
    const said = told.find((text) => text.includes(task)) ?? ''
    // The answer a plan hold has, never "start it anyway", which would only hold it again.
    expect(said).toContain('leave it until that window has started over')
    expect(said).not.toContain('start it anyway')
    expect(said).not.toContain('Nobody has been')
  })

  it('tells the orchestrator nobody is here, on a window a service manager keeps open', async () => {
    // The always-on box: systemd opened this window, nobody has typed since,
    // and no other screen of theirs has said a key was pressed.
    client.planUsage = () => [nearlyFull()]
    const task = await found()
    const told: string[] = []
    await start({
      keptBy: 'systemd',
      thinker: { ask: async () => 'ok', tell: async (text) => void told.push(text) },
    })
    await until(
      'the orchestrator told',
      () => told.some((text) => text.includes(task)),
      SPAWNING_MS,
    )
    const said = told.find((text) => text.includes(task)) ?? ''
    // A line of its own, not the message's first: news that waited goes above
    // it (`withNews`), and the watch's own look has some.
    expect(said.split('\n')).toContainEqual(
      expect.stringMatching(
        /^Nobody has been at a keyboard of theirs or said anything to you since systemd started this window/,
      ),
    )
    // Above Tade's own words, never mistaken for the person's.
    expect(said.indexOf('Nobody has been')).toBeLessThan(said.indexOf('Tade says:'))
  })

  it('starts work that runs on Claude Code where it is a Codex window that is nearly full', async () => {
    const codex: PlanSource = { ...nearlyFull(), harness: 'codex', can: 'anytime' }
    const roomy: PlanSource = {
      ...nearlyFull(),
      said: {
        at: Date.now(),
        windows: [{ label: '5h', used: 20, resetsAt: Date.now() + 3_600_000 }],
      },
    }
    client.planUsage = () => [codex, roomy]
    const task = await found()
    await start()
    await until('started', () => client.runs().some((run) => run.task === task), SPAWNING_MS)
    expect(await client.events({ types: ['queue_held'], task })).toEqual([])
  })

  it('starts it as ever where the setting is off', async () => {
    client.planUsage = () => [nearlyFull()]
    client.config.queue.hold_scheduled = false
    const task = await found()
    await start()
    await until('started', () => client.runs().some((run) => run.task === task), SPAWNING_MS)
    expect(await client.events({ types: ['queue_held'], task })).toEqual([])
  })
})
