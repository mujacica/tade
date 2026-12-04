import { createServer } from 'node:net'
import { ConfigSchema } from '@tade/core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { makeCollector, type StatusCollector } from '@tade/status'
import { mintOwner } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeAdapter } from '../../../workbench/test/workers-harness.ts'
import type { Live } from '../../src/live.ts'
import type { AppState } from '../../src/model.ts'
import { there } from '../../src/there.ts'
import type { FleetFeeds } from '../../src/wire/feeds.ts'
import type { Remotes } from '../../src/wire/remotes.ts'
import { until, windowUnderTest } from './harness.ts'
import { type SlowWire, slowWireTo } from './slow-wire.ts'

// How long until a window draws what happened on another machine, over a link
// with a round trip of 300 ms. Every figure is from the act to the first time
// the window's own rows say so, waited on and never slept for.
//
// Less one thing: how long each window's own looks at status took. A look runs
// git and reads the process table, so at load 18–25 one took 120 to 560 ms, and
// figures that counted them went red — 1.3–1.6 s against a second, 2.1 s
// against 1.8 — with every step taken as it should be. What is Tade's here —
// when a look begins (`look-soon.ts`), the frame on the stream, the exchange,
// the wire and the drawing — is what the ceilings hold; what a look costs is
// status's.

/** One way: a round trip is twice it. */
const ONE_WAY_MS = 150
/** A press is drawn within this. */
const PRESSED_MS = 300
/** And how a task there stands is drawn within this of it changing there. */
const STANDS_MS = 1_000

interface Reached {
  heart: { wire: { live: Live; state: AppState }; remotes: Remotes; feeds: FleetFeeds }
}

/** Start now, pressed on a row of queued work there. */
function press(here: Reached['heart'], task: string): Promise<void> {
  const { agents } = here.remotes as unknown as {
    agents: { fromTaskMenu(id: string, item: string): Promise<void> }
  }
  return agents.fromTaskMenu(there('vps', task), 'queue-start')
}

/** How much of `from`–`to` some look was under way in, counting time two looks shared once. */
function lookingIn(looks: readonly [number, number][], from: number, to: number): number {
  let total = 0
  let reached = from
  for (const [began, ended] of [...looks].sort((a, b) => a[0] - b[0])) {
    const start = Math.max(began, reached)
    const end = Math.min(ended, to)
    if (end > start) total += end - start
    reached = Math.max(reached, end)
  }
  return total
}

async function freePort(): Promise<number> {
  return new Promise((done) => {
    const look = createServer().listen(0, '127.0.0.1', () => {
      const at = look.address()
      const free = typeof at === 'object' && at !== null ? at.port : 0
      look.close(() => done(free))
    })
  })
}

describe('another machine’s agents, over a link with a 300 ms round trip', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  /** A window's own collector, with every look it took from its start to its answer. */
  function timedLooks(): { status: StatusCollector; looks: [number, number][] } {
    const looks: [number, number][] = []
    const own = makeCollector('here')
    closing.push(() => own.close())
    const status: StatusCollector = {
      id: own.id,
      collect: async (ask) => {
        const began = performance.now()
        try {
          return await own.collect(ask)
        } finally {
          looks.push([began, performance.now()])
        }
      },
      close: async () => {},
    }
    return { status, looks }
  }

  /** Two windows, the Mac's linked to the server's over a slow wire, and an agent running there. */
  async function linked(how: { acting: boolean } = { acting: true }) {
    const port = await freePort()
    const session = await mintOwner(vps.home, { port, label: 'mac', from: '' }, Date.now())
    const app = { root: vps.repo.root }
    const farLooks = timedLooks()
    const nearLooks = timedLooks()
    const far = await vps.start({
      status: farLooks.status,
      // A beat nobody waits for: what is measured is what is said as it happens.
      beatMs: 600_000,
      frameMs: 1_000,
      checkLastFrame: false,
      config: ConfigSchema.parse({
        projects: { app },
        surfaces: { web: { enabled: true, port, acting: how.acting } },
      }),
    })
    const fake = new FakeAdapter()
    vps.client.workers.add('fake', fake)
    const wire: SlowWire = await slowWireTo(port, ONE_WAY_MS)
    closing.push(() => wire.close())
    const remote: ScriptedRemote = {
      port: wire.port,
      pair: () => Promise.reject(new Error('not in this test')),
      revoke: async () => {},
    }
    const near = await mac.start({
      status: nearLooks.status,
      beatMs: 1_000,
      frameMs: 1_000,
      checkLastFrame: false,
      config: ConfigSchema.parse({
        projects: { app: { root: mac.repo.root } },
        remotes: {
          vps: {
            ssh: 'vps',
            tade: 'tade',
            device: session.device,
            session: session.cookie,
            csrf: session.csrf,
            host: session.host,
          },
        },
      }),
      remoteLinks: {
        ssh: (options) => makeScriptedLink({ ...options, remotes: new Map([['vps', remote]]) }),
      },
    })
    const here = (near as unknown as Reached).heart
    const there_ = (far as unknown as Reached).heart
    await until('the link', () => here.remotes.reachFor('vps')?.live === true)
    const row = (id: string) =>
      here.remotes
        .machines()
        .remotes[0]?.projects.flatMap((project) => project.agents)
        .find((agent) => agent.id === id)
    await until('its rows', () => row('app/refunds') !== undefined)
    /** How long until `ok`, from the end of `act`. */
    const took = async (what: string, act: () => unknown, ok: () => boolean): Promise<number> => {
      await act()
      const from = performance.now()
      await until(what, ok)
      return performance.now() - from
    }
    /**
     * The same, less the time spent looking at status in it. `there`: what is
     * drawn here came over the wire, so only that machine's looks count, and
     * none still going a one-way trip before it was drawn. `both`: what is
     * read where a look lands, at either end.
     */
    const tookPastLooks = async (
      what: string,
      act: () => unknown,
      ok: () => boolean,
      whose: 'there' | 'both' = 'there',
    ): Promise<number> => {
      await act()
      const from = performance.now()
      await until(what, ok)
      const to = performance.now()
      const looked =
        whose === 'there'
          ? lookingIn(farLooks.looks, from, to - ONE_WAY_MS)
          : lookingIn([...farLooks.looks, ...nearLooks.looks], from, to)
      return to - from - looked
    }
    const run = 'app/refunds/agent' as never
    const queue = (slug: string) =>
      vps.client.createTask({
        project: 'app',
        slug,
        intent: slug,
        start: { after: [], prompt: slug, touches: [] },
      })
    return { here, there: there_, row, took, tookPastLooks, fake, run, queue, wire }
  }

  it('is drawn as it stands there within a second of it changing', async () => {
    const { row, tookPastLooks, fake, run, queue } = await linked()
    // Policy rather than bypass, so one of its calls waits for an answer.
    const gate = vps.client.workers as unknown as { approvals: { mode: string } }
    gate.approvals = { ...gate.approvals, mode: 'policy' }
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })

    const steps: [string, () => unknown, () => boolean][] = [
      ['queued', () => queue('q1'), () => row('app/q1')?.queued === true],
      [
        'started',
        () =>
          vps.client.workers.start({
            task: 'app/refunds',
            cwd: vps.repo.root,
            prompt: 'x',
            run,
            harness: 'fake',
          }),
        () => !/no agent/.test(row('app/refunds')?.reason ?? 'no agent'),
      ],
      [
        'its turn ending',
        () => {
          fake.emit(run, { type: 'turn_done', status: 'ok', at: Date.now() } as never)
          fake.emit(run, { type: 'idle' })
        },
        () => row('app/refunds')?.mark === 'idle',
      ],
      [
        'its turn starting',
        () => fake.emit(run, { type: 'turn_started', at: Date.now() } as never),
        () => row('app/refunds')?.mark === 'working',
      ],
      [
        'asking',
        () =>
          fake.askPermission(run, 'r1', 'bash', { command: 'rm -rf build' }, 'bash: rm -rf build'),
        () => row('app/refunds')?.mark === 'needs-you',
      ],
      [
        'parked',
        () => vps.client.parkTask('app/search', true, { by: 'you' }),
        () => row('app/search')?.parked === true,
      ],
      [
        'put back',
        () => vps.client.parkTask('app/search', false, { by: 'you' }),
        () => row('app/search')?.parked === false,
      ],
      [
        'done',
        () =>
          vps.client.log.append({ type: 'task_done', task: 'app/search', detail: { by: 'you' } }),
        () => row('app/search')?.mark === 'done',
      ],
    ]
    const figures: Record<string, number> = {}
    for (const [what, act, ok] of steps) figures[what] = await tookPastLooks(what, act, ok)
    for (const [what, ms] of Object.entries(figures)) expect(ms, what).toBeLessThan(STANDS_MS)
  })

  it('is drawn as starting at once where it is pressed, and as it stands there after', async () => {
    const { here, row, queue, took } = await linked()
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    await queue('q1')
    await until('it queued', () => row('app/q1')?.queued === true)

    let sent: Promise<void> | null = null
    const ms = await took(
      'starting',
      () => {
        sent = press(here, 'app/q1')
      },
      () => row('app/q1')?.starting === 'starting',
    )
    expect(ms).toBeLessThan(PRESSED_MS)
    // Said, and nothing more: what it is counted as and how it is marked are that machine's last word.
    expect(row('app/q1')).toMatchObject({ mark: 'stopped', lane: 'none', reason: 'starting' })
    await sent
    await until('its own word for it', () => row('app/q1')?.starting === undefined)
    // Its own journal says it was let go, so nothing here made it up.
    const said = await vps.client.events({ types: ['queue_changed'] })
    expect(said.map((one) => [one.task, one.detail.change])).toContainEqual(['app/q1', 'start'])
  })

  it('says brand-new work is starting before its machine reports it, and stops once it runs there', async () => {
    const { here, row, took } = await linked()
    const said = () => here.remotes.startingOn('vps')?.['app/new-one']
    const ms = await took(
      'starting',
      () => {
        here.remotes.startAsked('vps', 'app/new-one', 'starting')
      },
      () => said()?.how === 'asked',
    )
    expect(ms).toBeLessThan(PRESSED_MS)
    expect(row('app/new-one')).toMatchObject({ starting: 'starting', lane: 'none', can: [] })
    await vps.client.createTask({ project: 'app', slug: 'new-one', intent: 'new one' })
    await until('its own row', () => row('app/new-one')?.rev != null)
    await vps.client.workers.start({
      task: 'app/new-one',
      cwd: vps.repo.root,
      prompt: 'x',
      run: 'app/new-one/agent' as never,
      harness: 'fake',
    })
    await until('it running there', () => said() === undefined)
    expect(row('app/new-one')?.starting).toBeUndefined()
  })

  it('is taken back, and said, where that machine refuses', async () => {
    const { here, row, queue } = await linked({ acting: false })
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    await queue('q1')
    await until('it queued', () => row('app/q1')?.queued === true)
    const pressed = press(here, 'app/q1')
    expect(row('app/q1')?.starting).toBe('starting')
    await pressed
    expect(row('app/q1')?.starting).toBeUndefined()
    expect(row('app/q1')).toMatchObject({ queued: true, mark: 'stopped' })
    expect(JSON.stringify(here.wire.state)).toContain('vps takes no queue from another screen')
  })

  it('says nothing is starting on a machine that is not linked, and keeps what it last said', async () => {
    const { here, row, queue, wire } = await linked()
    await queue('q1')
    await until('it queued', () => row('app/q1') !== undefined)
    here.remotes.startAsked('vps', 'app/q1', 'starting')
    expect(row('app/q1')?.starting).toBe('starting')
    wire.cut()
    await until('the link down', () => here.remotes.machines().remotes[0]?.link !== 'live')
    expect(row('app/q1')?.starting).toBeUndefined()
    // Never emptied by trouble: what it last said is still drawn, and as of then.
    expect(row('app/q1')).toBeDefined()
    expect(row('app/refunds')).toBeDefined()
    wire.join()
    await until('the link back', () => here.remotes.reachFor('vps')?.live === true)
    expect(row('app/q1')).toBeDefined()
  })

  it('settles a wait on the other machine’s task soon after it is done there, and here', async () => {
    const { here, there: far, row, tookPastLooks } = await linked()
    const told = (one: typeof here, task: string) =>
      (one.wire.live.queueFacts().elsewhere?.machines ?? []).some((machine) =>
        machine.lines.some((line) => line.type === 'task_done' && line.task === task),
      )
    await until('a first share', () => here.feeds.syncedWith('vps') !== null)
    const done = (window: typeof vps, task: string) =>
      window.client.log.append({ type: 'task_done', task, detail: { by: 'you', summary: '' } })
    const there_ = await tookPastLooks(
      'there',
      () => done(vps, 'app/search'),
      () => told(here, 'app/search'),
      'both',
    )
    const back = await tookPastLooks(
      'here',
      () => done(mac, 'app/search'),
      () => told(far, 'app/search'),
      'both',
    )
    // One round trip for the state and one for the lines, past a look at each end.
    for (const ms of [there_, back]) expect(ms).toBeLessThan(1_800)
    expect(row('app/search')?.mark).toBe('done')
  })
})
