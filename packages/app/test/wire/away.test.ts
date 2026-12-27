import { appendFile, mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema, LAN_IS_PLAINTEXT_SHORT, LOCAL, startOfToday } from '@tade/core'
import { readDevices, writeDevices } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import type { Live } from '../../src/live.ts'
import { type AppState, initialState, withTasks } from '../../src/model.ts'
import { ASKING_FIRST, awayPanel, BEHIND_THE_PANEL } from '../../src/panels/away/state.ts'
import { settingsPanel } from '../../src/panels/settings/state.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Away } from '../../src/wire/web.ts'
import { nothingHandedOver } from '../../src/wire/web-beat.ts'

// The window's end of the away view: its lifetime, what it costs when nobody
// is looking, and the keypress that is the whole of pairing's authorisation.
//
// **Loopback throughout, on a port the machine said was free.** A test that
// bound the LAN would be a listener on whoever's network ran it, and that is
// the one thing this slice must never leave behind. What a `lan` bind would
// bind is a table in `@tade/web` (`listenOn`), asked there without a socket.

const open: Away[] = []

afterEach(async () => {
  for (const one of open) await one.stop()
  open.length = 0
})

/** Everything `Away` reads of `Live`, counting every read. */
function heldState(over: { tasks?: number } = {}) {
  const reads: string[] = []
  const world = {
    generatedAt: new Date(1_000).toISOString(),
    projects: [
      {
        name: 'shop',
        root: '/Users/testperson/work/shop',
        brief: null,
        untracked: [],
        tasks: Array.from({ length: over.tasks ?? 1 }, (_, at) => ({
          id: `shop/task-${at}`,
          project: 'shop',
          intent_spoken: 'make the refunds work',
          branch: 'tade/refunds',
          worktree: '/Users/testperson/work/.worktrees/refunds',
          created: new Date(500).toISOString(),
          state: 'working' as const,
          reason: '4 files touched',
          stalled: false,
          git: null,
          agents: [],
          lanes: [],
        })),
      },
    ],
    elsewhere: [],
    warnings: [],
  }
  const live = {
    get world() {
      reads.push('world')
      return world
    },
    get events() {
      reads.push('events')
      return []
    },
    get rootLines() {
      reads.push('rootLines')
      return []
    },
    get overrideLines() {
      reads.push('overrideLines')
      return []
    },
    get pending() {
      reads.push('pending')
      return []
    },
    get queued() {
      reads.push('queued')
      return []
    },
    get tasks() {
      reads.push('tasks')
      return []
    },
    seenActions: () => {
      reads.push('seenActions')
      return null
    },
    spendToday: () => {
      reads.push('spendToday')
      return { byTask: {}, byModel: {} }
    },
    apiKeySpend: () => {
      reads.push('apiKeySpend')
      return []
    },
    queueFacts: () => {
      reads.push('queueFacts')
      return { tasks: new Map(), finished: new Map(), events: [], now: 1_000 }
    },
    notes: () => {
      reads.push('notes')
      return []
    },
  }
  return { live: live as unknown as Live, reads }
}

async function wiring(
  over: {
    web?: Record<string, unknown>
    live?: Live
    now?: number
    clock?: () => number
    log?: string
    /** Why the desktop would not open a link, as `launch` says it: not installed, say. */
    unopened?: string
  } = {},
) {
  const home = await mkdtemp(join(tmpdir(), 'tade-away-'))
  let state: AppState = initialState()
  let draws = 0
  const news: string[] = []
  const decided: boolean[] = []
  const logged: { type: string; detail: Record<string, unknown> }[] = []
  // What the link's two buttons reached: never the machine's browser or clipboard.
  const desk = { opened: [] as { command: string; args: string[] }[], copied: [] as string[] }
  const wire = {
    opts: {
      home,
      open: async (opener: { command: string; args: string[] }) => {
        if (over.unopened !== undefined) throw new Error(over.unopened)
        desk.opened.push(opener)
      },
      // The home network's door is on by default, and it is a listener on every
      // interface: off here, so the view is the loopback one this file is about.
      config: ConfigSchema.parse({
        surfaces: { web: { port: await freePort(), network: false, ...(over.web ?? {}) } },
      }),
      client: {
        log: {
          append: async (line: { type: string; detail: Record<string, unknown> }) => {
            if (over.log !== undefined) throw new Error(over.log)
            logged.push(line)
          },
        },
        planUsage: () => [],
        // What `steeringFor` asks — which agent runs on a task and what its harness can do —
        // and which watches a project's row says look here: none, so every row says there is
        // nothing to tell, the honest answer a page's projection must not default past.
        runs: () => [],
        capabilitiesOf: () => null,
        schedules: () => [],
        // Every workbench has a driver, and the projection says whether its lanes outlive the window.
        driver: { capabilities: { detach: false } },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: over.live ?? null,
    now: over.clock ?? (() => over.now ?? 1_000),
    openedAt: 0,
    draw: () => {
      draws += 1
    },
    note: () => {},
  } as unknown as Wiring
  const away = new Away(wire, {
    decided: (allow) => {
      decided.push(allow)
    },
    news: (said) => news.push(said),
    // Nothing of the conversation: this harness is for the panel and the
    // beat, and a `null` transcript with nothing in flight is what a window
    // with talking turned off hands over.
    talk: {
      arm: () => LOCAL,
      busy: () => false,
      whose: () => '',
      askRemote: () => Promise.resolve(),
      stopTurn: () => Promise.resolve(false),
      remoteSaid: () => {},
      theirSaid: () => {},
    },
    factory: () => nothingHandedOver(),
    // No settings: a read lists nothing and a change from away throws, which is
    // the direction that makes a test reaching one fail.
    settings: {
      rows: () => [],
      reachable: () => [],
      write: () => Promise.reject(new Error('this harness writes no settings')),
      writeKey: () => Promise.resolve(),
      changed: () => [],
      history: () => Promise.resolve([]),
    },
    // No subjects: this harness is for the panel and the beat, and nothing
    // here stops an agent or closes a project. A call that reached one would
    // throw, which is the direction that makes such a test fail.
    lifecycle: {
      agents: () => {
        throw new Error('this harness has no agents subject')
      },
      projects: () => {
        throw new Error('this harness has no projects subject')
      },
    },
    copy: async (text) => {
      desk.copied.push(text)
      return true
    },
  })
  open.push(away)
  /** The config changed under it, as Settings hands one over (`Settings.use`), and followed. */
  const use = (web: Record<string, unknown>) => {
    ;(wire.opts as { config: unknown }).config = ConfigSchema.parse({
      surfaces: { web: { network: false, ...web } },
    })
    away.follow()
  }
  return { away, home, news, decided, logged, use, desk, at: () => state, drawn: () => draws }
}

describe('its lifetime', () => {
  it('constructs nothing at all while it is off', async () => {
    const { away, logged } = await wiring()
    await away.open()
    // Off is the default, so this is what every window that never turns it on
    // does: no listener, nothing bound, and nothing in the journal — because
    // nothing happened.
    expect(logged).toEqual([])
    expect(away.panel()).toEqual({})
  })

  it('listens on this machine alone when a person turns it on', async () => {
    const { away, logged } = await wiring({ web: { enabled: true } })
    await away.open()
    const line = logged.find((one) => one.type === 'web_enabled')
    expect(line?.detail.enabled).toBe(true)
    expect(line?.detail.bind).toBe('loopback')
    // Both spellings of this machine, and nothing else: `0.0.0.0` and `::`
    // would be the network, which is a second act nobody took.
    const bound = String(line?.detail.bound ?? '')
    expect(bound).toContain('127.0.0.1:')
    for (const address of ['0.0.0.0', '192.168']) expect(bound).not.toContain(address)
  })

  it('says so in the journal when it goes, and is safe to stop twice', async () => {
    const { away, logged } = await wiring({ web: { enabled: true } })
    await away.open()
    await away.stop()
    expect(logged.filter((one) => one.type === 'web_enabled')).toHaveLength(2)
    expect(logged.at(-1)?.detail.enabled).toBe(false)
    await expect(away.stop()).resolves.toBeUndefined()
  })

  it('says so in the strip when a line would not go in the journal', async () => {
    // Not swallowed: `web_paired` is the audit, and "every act one takes is in
    // the journal under its id" is half of what stands against a device
    // somebody else let in. A line that silently did not land would make that
    // sentence quietly untrue.
    const { away, news } = await wiring({ web: { enabled: true }, log: 'the disk is full' })
    await away.open()
    expect(news.join(' ')).toContain('could not write web_enabled down')
    expect(news.join(' ')).toContain('the disk is full')
  })

  it('is safe to stop before it was ever opened', async () => {
    const { away, logged } = await wiring({ web: { enabled: true } })
    await expect(away.stop()).resolves.toBeUndefined()
    expect(logged).toEqual([])
  })
})

describe('following the switch', () => {
  /** What a request to this machine at `port` answers, or null where nothing does. */
  async function status(port: number, path = '/'): Promise<number | null> {
    try {
      const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: path === '/' ? 'GET' : 'POST',
        signal: AbortSignal.timeout(2_000),
      })
      return answer.status
    } catch {
      return null
    }
  }

  async function until(what: string, done: () => Promise<boolean>): Promise<void> {
    const by = Date.now() + 5_000
    while (!(await done())) {
      if (Date.now() > by) throw new Error(`timed out waiting for ${what}`)
      await new Promise((settle) => setTimeout(settle, 20))
    }
  }

  it('comes up when it is turned on and goes when it is turned off, with no restart', async () => {
    const port = await freePort()
    const { away, use } = await wiring({ web: { port } })
    await away.open()
    expect(await status(port)).toBeNull()
    use({ enabled: true, port })
    await until('the listener', async () => (await status(port)) !== null)
    // The strip's chip says what is listening, not what the config wishes.
    expect(away.facts().remote).toEqual({ on: true, devices: 0 })
    use({ enabled: false, port })
    await until('the listener gone', async () => (await status(port)) === null)
    expect(away.facts().remote).toEqual({ on: false, devices: 0 })
  })

  it('is built again when what it was built from changes under it', async () => {
    // A port moved while it listens: the old one answers nothing and the new
    // one answers, rather than a listener left where it was under a config
    // that had moved on — which is a panel drawing one thing and a code for
    // an address nothing listens on.
    const first = await freePort()
    const { away, use, logged } = await wiring({ web: { enabled: true, port: first } })
    await away.open()
    expect(await status(first)).not.toBeNull()
    const second = await freePort()
    use({ enabled: true, port: second })
    await until('the new port', async () => (await status(second)) !== null)
    expect(await status(first)).toBeNull()
    const lines = logged.filter((one) => one.type === 'web_enabled').map((one) => one.detail)
    expect(lines.map((one) => one.enabled)).toEqual([true, false, true])
    expect(lines.at(-1)?.port).toBe(second)
  })

  it('has a capability’s routes the moment it is turned on, and none the moment it is off', async () => {
    // Acting's table is built with the listener, so this was *on restart*: a
    // crafted call to it is the `404` of a path nobody built until the
    // listener is built again with it.
    const port = await freePort()
    const { away, use } = await wiring({ web: { enabled: true, port, acting: false } })
    await away.open()
    expect(await status(port, '/api/act/park')).toBe(404)
    use({ enabled: true, port, acting: true })
    await until('the acting routes', async () => {
      const answered = await status(port, '/api/act/park')
      return answered !== null && answered !== 404
    })
    use({ enabled: true, port, acting: false })
    await until('no acting routes', async () => (await status(port, '/api/act/park')) === 404)
  })

  it('is left alone by a change it reads on the beat', async () => {
    // Work names in a notification are read off the config at every beat, so
    // changing them is not a reason to cut off every phone with a page open.
    const port = await freePort()
    const { away, use, logged } = await wiring({ web: { enabled: true, port } })
    await away.open()
    use({ enabled: true, port, push_details: false })
    use({ enabled: true, port, push_details: true })
    await new Promise((settle) => setTimeout(settle, 50))
    expect(logged.filter((one) => one.type === 'web_enabled')).toHaveLength(1)
  })

  it('answers a device at the door when the listener it came through goes', async () => {
    // Nobody answered, rather than a question left on the panel for a listener
    // that is not there — where a late *let it in* would write down a device
    // no phone holds the credential for.
    const port = await freePort()
    const { away, use } = await wiring({ web: { enabled: true, port } })
    await away.open()
    const answered = asking(away)
    use({ enabled: true, port: await freePort() })
    await expect(answered).resolves.toEqual({ let: false, why: 'nobody answered' })
    expect(away.panel()?.away?.asking ?? null).toBeNull()
  })

  it('says it could not start again rather than going quiet', async () => {
    const port = await freePort()
    const { away, use, news } = await wiring({ web: { enabled: true, port } })
    await away.open()
    // Somebody else on the port it is moving to, at both spellings of this
    // machine: said, and nothing of Tade's listens.
    const busy = await freePort()
    const taken = ['127.0.0.1', '::1'].map(() => createServer())
    await Promise.all(
      taken.map(
        (one, at) =>
          new Promise<void>((done) => one.listen(busy, at === 0 ? '127.0.0.1' : '::1', done)),
      ),
    )
    try {
      use({ enabled: true, port: busy })
      await until('the reason', async () => news.join(' ').includes(`port ${busy}`))
      expect(away.facts().remote?.on).toBe(false)
    } finally {
      await Promise.all(taken.map((one) => new Promise((done) => one.close(done))))
    }
  })
})

describe('what it costs when nobody is looking', () => {
  it('reads nothing of the window over a hundred beats', async () => {
    const held = heldState({ tasks: 40 })
    const { away } = await wiring({ web: { enabled: true }, live: held.live })
    await away.open()
    held.reads.length = 0
    for (let at = 0; at < 100; at++) away.beat()
    // Not "cheap": **nothing**. Building a projection means four folds over
    // the whole journal plus a row per task, and an enabled away view nobody
    // has paired a phone to must not pay for one of them every two seconds.
    expect(held.reads).toEqual([])
  })

  it('reads nothing of the window over a hundred beats with notifications on', async () => {
    // The same promise with the eighth capability turned on and nobody
    // subscribed: `WebPush.beat` returns on its second line, so a machine that
    // offers notifications to a phone that has not asked for any still pays
    // nothing — and in particular does not build a projection to compare.
    const held = heldState({ tasks: 40 })
    const { away } = await wiring({
      web: { enabled: true, install: true, push: true },
      live: held.live,
    })
    await away.open()
    held.reads.length = 0
    for (let at = 0; at < 100; at++) away.beat()
    expect(held.reads).toEqual([])
  })

  it('builds the projection when something actually asks', async () => {
    const held = heldState()
    const { away } = await wiring({ web: { enabled: true }, live: held.live })
    await away.open()
    await paired(away)
    held.reads.length = 0
    // A request is not idle: this is the one place the work belongs.
    const reading = readingOf(away)
    expect(reading.snapshot().tasks).toHaveLength(1)
    expect(held.reads).toContain('world')
  })

  it('builds it once for four tabs of one phone', async () => {
    const held = heldState()
    const { away } = await wiring({ web: { enabled: true }, live: held.live })
    await away.open()
    await paired(away)
    const reading = readingOf(away)
    reading.snapshot()
    held.reads.length = 0
    for (let at = 0; at < 4; at++) reading.snapshot()
    // Memoised until the next beat, so a page refresh storm is one build.
    expect(held.reads).toEqual([])
  })

  it('answers before the first look, and never as “nothing is running”', async () => {
    // `Live` with no `world` yet: `unknown`, which reaches the page as a
    // projection with no rows and its own freshness — never an empty
    // workspace, which everything above reads as *nothing is running*.
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    await paired(away)
    const snapshot = readingOf(away).snapshot()
    expect(snapshot.tasks).toEqual([])
    expect(snapshot.fresh.epoch).not.toBe('')
    // Nothing has been folded, so there is no period any money figure covers:
    // `unknown`, and never a date in 1970 that a page would draw as a time.
    expect(snapshot.fresh.spendSince).toBeNull()
  })

  it('says the period its money figures cover, as the fold it actually made', async () => {
    // **The label and the number have to be of the same day.** The window
    // hands over `spendToday`'s fold, which starts at its own midnight — so a
    // task that cost forty dollars yesterday and nothing since arrives with
    // no cost at all, and a page with no period on it draws that as *not
    // recorded*. Asserted against `startOfToday` of the window's own clock,
    // because a second rule for the same moment is how the two come to
    // disagree.
    const now = Date.parse('2026-10-08T14:30:00.000Z')
    const { live } = heldState()
    const { away } = await wiring({ web: { enabled: true }, live, now })
    await away.open()
    await paired(away)
    const snapshot = readingOf(away).snapshot()
    expect(snapshot.fresh.spendSince).toBe(new Date(startOfToday(now)).toISOString())
  })
})

// A Tade Server's held Tade has its away view off, so no beat lets its
// collections go: before this, the world of its first answer was the world for
// ever, and work queued and started there since — ipax's boxed roam agents on
// 23 Dec — was "nothing here called …" to every act relayed to it.
describe('as a Tade Server’s held Tade, with no listener', () => {
  it('knows a task started after its first answer, so an act on it is answered', async () => {
    const held = heldState({ tasks: 1 })
    let now = 1_000
    const { away } = await wiring({ live: held.live, clock: () => now })
    expect(away.taskRevOf('shop/task-0')).not.toBeNull()
    expect(away.taskRevOf('shop/task-1')).toBeNull()
    // The queue starts one, boxed: the world has it from the next look.
    const world = (held.live as unknown as { world: { projects: { tasks: unknown[] }[] } }).world
    const first = world.projects[0]?.tasks[0] as Record<string, unknown>
    world.projects[0]?.tasks.push({ ...first, id: 'shop/task-1', branch: 'tade/task-1' })
    // Within the same moment, the same answer: built at most once a while.
    expect(away.taskRevOf('shop/task-1')).toBeNull()
    now += 1_000
    expect(away.taskRevOf('shop/task-1')).not.toBeNull()
  })
})

describe('letting a device in', () => {
  it('answers no agent from behind a panel while nothing is asking, and says why', async () => {
    const { away, at, decided } = await wiring({ web: { enabled: true } })
    await away.open()
    const put = (state: AppState) => (away as unknown as { wire: Wiring }).wire.put(state)
    // An agent waiting on an approval, focused: its card is what a/d answer.
    const waiting = withTasks(initialState(), [
      { task: 'app/refunds', state: 'blocked', lane: 'app/refunds/agent', waiting: true },
    ])
    // The away panel open over it: the card is behind the panel.
    put({ ...waiting, panel: awayPanel() })
    for (const allow of [true, false]) await away.decide(allow)
    expect(decided).toEqual([])
    expect(at().panel).toEqual({ ...awayPanel(), said: BEHIND_THE_PANEL })
    // Settings › Away, which has no foot of this panel's: said where a notice goes.
    put({ ...waiting, panel: settingsPanel('away') })
    await away.decide(true)
    expect(decided).toEqual([])
    expect(at().notice).toBe(BEHIND_THE_PANEL)
    // With nothing in front of the card, the key is the agent's.
    put(waiting)
    await away.decide(true)
    expect(decided).toEqual([true])
  })

  it('opens the panel on a device asking from the window’s keys, and answers nothing', async () => {
    const { away, at, decided } = await wiring({ web: { enabled: true } })
    await away.open()
    // Nothing asking: the agent in front is answered, as it always was.
    await away.keyed(true)
    expect(decided).toEqual([true])
    let said: unknown = null
    void asking(away).then((answer) => {
      said = answer
    })
    for (const allow of [true, false]) {
      await away.keyed(allow)
      expect(at().panel).toEqual({ ...awayPanel(), said: ASKING_FIRST })
      expect(away.inputs()).toMatchObject({ asking: true })
    }
    await Promise.resolve()
    expect(said).toBeNull()
    expect(decided).toEqual([true])
  })

  it('lets it in on a yes, with nothing to choose: every paired device is the person’s own', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    const asked = asking(away)
    await away.decide(true)
    const said = await asked
    expect(said).toEqual({ let: true })
  })

  it('refuses on a no, and says which it was', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    const asked = asking(away)
    await away.decide(false)
    expect(await asked).toEqual({ let: false, why: 'refused' })
  })

  it('opens the panel with the question on it, and says so in the strip', async () => {
    const { away, at, news } = await wiring({ web: { enabled: true } })
    await away.open()
    asking(away)
    expect(at().panel?.kind).toBe('away')
    expect(news.join(' ')).toContain('wants to pair')
    const drawn = away.panel()?.away
    expect(drawn?.asking?.label).toBe('iPhone')
    expect(drawn?.asking).toMatchObject({ from: 'your network', address: '192.168.1.42' })
  })

  it('tells the panel a device is asking, which is when its keys answer only the card in view', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    expect(away.inputs()).toMatchObject({ asking: false })
    asking(away)
    expect(away.inputs()).toMatchObject({ asking: true })
  })
})

describe('disconnecting', () => {
  it('disconnects everything with no network, and says how many', async () => {
    const { away, home, news } = await wiring({ web: { enabled: true } })
    await away.open()
    await twoPaired(home)
    await away.reread()
    await carry(away, 'away-revoke-all')
    expect(news.join(' ')).toContain('2 device(s) disconnected')
    const read = await readDevices(home)
    expect(read.devices.filter((one) => one.revoked === null)).toEqual([])
  })

  it('disconnects one, by its id, and leaves the others', async () => {
    const { away, home } = await wiring({ web: { enabled: true } })
    await away.open()
    await twoPaired(home)
    await away.reread()
    await carry(away, 'away-revoke:00112233445566aa')
    const read = await readDevices(home)
    const live = read.devices.filter((one) => one.revoked === null).map((one) => one.id)
    expect(live).toEqual(['00112233445566bb'])
  })

  it('says why a control could not be carried out, rather than doing nothing', async () => {
    const { away, home } = await wiring({ web: { enabled: true } })
    await away.open()
    await twoPaired(home)
    await away.reread()
    // An id that is not one: the device list refuses the line rather than
    // writing a revocation for something that does not exist.
    await carry(away, 'away-revoke:not-an-id')
    expect(away.panel()?.away?.problem).not.toBeNull()
  })
})

describe('how it is opened at all', () => {
  it('answers the command a person types, and nothing else', () => {
    // A wire always has its options: the constructor offers this machine to
    // whatever linked servers they name, and these name none.
    const names = Object.keys(new Away({ opts: {} } as never, {} as never).actions())
    expect(names).toEqual(['/away'])
  })
})

describe('what the panel is told', () => {
  it('says what is listening and the clause about this machine’s agents', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    const view = await viewOf(away)
    expect(view.listening).toBe(true)
    expect(view.bind).toBe('loopback')
    expect(view.agents.toLowerCase()).toContain('agent on this machine could pair itself')
  })

  it('carries the LAN clause, whichever bind it is on', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    const view = await viewOf(away)
    // Carried always and drawn only on a `lan` bind, in the domain's words
    // (`LAN_IS_PLAINTEXT_SHORT`); the whole sentence is the bind row's `means`.
    expect(view.lan).toBe(LAN_IS_PLAINTEXT_SHORT)
    expect(view.lan).toContain('same wifi')
  })

  it('mints a code whose URL is for this machine, with the ticket in its fragment', async () => {
    const { away } = await wiring({ web: { enabled: true } })
    await away.open()
    const view = await viewOf(away)
    expect(view.ticket?.url).toMatch(/^http:\/\/localhost:\d+\/pair#t=/)
    expect(view.code.length).toBeGreaterThan(8)
    expect(view.ticket?.secondsLeft).toBeGreaterThan(0)
  })

  it('draws a code the moment the Away page of Settings is shown, and another when it runs out', async () => {
    // Nobody presses `New code` to see the first one: the page showing with the
    // view on is the ask. Opened through Settings and not `/away`, which mints
    // a code of its own.
    let at = 1_000
    const { away, logged, use } = await wiring({ web: { enabled: true }, clock: () => at })
    await away.open()
    expect(away.panel()).toEqual({})
    ;(away as unknown as { wire: Wiring }).wire.put({
      ...initialState(),
      panel: settingsPanel('away'),
    })
    const first = away.panel()?.away?.ticket
    expect(first?.url).toMatch(/^http:\/\/localhost:\d+\/pair#t=/)
    // The same code while it is good: a frame is not a reason for a new one.
    at += 30_000
    expect(away.panel()?.away?.ticket?.url).toBe(first?.url)
    // And past its lifetime, a fresh one rather than an empty space with a button.
    at += 61_000
    const second = away.panel()?.away?.ticket
    expect(second?.url).toMatch(/\/pair#t=/)
    expect(second?.url).not.toBe(first?.url)
    // A ticket is a credential: nothing of it reaches the journal.
    expect(JSON.stringify(logged)).not.toContain('#t=')
    // With nothing listening there is no code to draw, and none is minted.
    use({ enabled: false })
    await (away as unknown as { turning: Promise<void> }).turning
    expect(away.panel()?.away?.ticket).toBeNull()
  })

  it('shows every device there is even with nothing listening', async () => {
    // The list *is* the mitigation: a window with the away view off still has
    // to be able to show what was paired and disconnect it, and saying "no
    // device is paired" over a file holding two is the one lie this panel
    // exists to prevent.
    const { away, home } = await wiring()
    await twoPaired(home)
    const view = await viewOf(away)
    expect(view.listening).toBe(false)
    expect(view.devices).toHaveLength(2)
  })

  it('says a damaged device list was skipped rather than showing a short one', async () => {
    const { away, home } = await wiring()
    await twoPaired(home)
    await appendFile(join(home, 'web-devices.jsonl'), '{"kind":"pai\n')
    const view = await viewOf(away)
    expect(view.devices).toHaveLength(2)
    expect(view.problem).toContain('could not be read')
  })

  it('shows every device there is, by name', async () => {
    const { away, home } = await wiring({ web: { enabled: true } })
    await away.open()
    await twoPaired(home)
    await away.reread()
    const view = await viewOf(away)
    expect(view.devices.map((one) => one.label)).toEqual(['iPhone', 'MacBook'])
    expect(view.devices.map((one) => one.from)).toEqual(['your network', 'your network'])
  })
})

describe('the link the code carries', () => {
  it('opens the link drawn now in the browser, and says so without the ticket', async () => {
    const machine = await wiring({ web: { enabled: true } })
    await machine.away.open()
    const url = (await viewOf(machine.away)).ticket?.url ?? ''
    await carry(machine.away, 'away-open')
    // Handed to the desktop the way every link is, and nowhere else.
    expect(machine.desk.opened).toHaveLength(1)
    expect(machine.desk.opened[0]?.args).toContain(url)
    expect(machine.at().flash?.text).toBe('opened the pairing link')
    expect(machine.desk.copied).toEqual([])
    ticketNowhere(machine)
  })

  it('copies it, and says so without the ticket', async () => {
    const machine = await wiring({ web: { enabled: true } })
    await machine.away.open()
    const url = (await viewOf(machine.away)).ticket?.url ?? ''
    await carry(machine.away, 'away-copy')
    expect(machine.desk.copied).toEqual([url])
    expect(machine.at().flash?.text).toBe('copied the pairing link')
    expect(machine.desk.opened).toEqual([])
    ticketNowhere(machine)
  })

  it('says why the desktop would not open it, and not that it did', async () => {
    const why = 'xdg-open is not installed, or not on PATH'
    const machine = await wiring({ web: { enabled: true }, unopened: why })
    await machine.away.open()
    await viewOf(machine.away)
    await carry(machine.away, 'away-open')
    expect(machine.away.panel()?.away?.problem).toBe(why)
    expect(machine.at().flash).toBeNull()
    ticketNowhere(machine)
  })

  it('says the code ran out rather than opening or copying nothing', async () => {
    let at = 1_000
    const machine = await wiring({ web: { enabled: true }, clock: () => at })
    await machine.away.open()
    await viewOf(machine.away)
    for (const control of ['away-open', 'away-copy']) {
      // Run out between the frame that drew it and the press — a frame mints
      // the next one, so this is the one moment a press can find none.
      at += 91_000
      await carry(machine.away, control)
      expect(machine.away.panel()?.away?.problem, control).toContain('run out')
    }
    expect(machine.desk.opened).toEqual([])
    expect(machine.desk.copied).toEqual([])
  })
})

describe('the laptop’s own link', () => {
  it('opens the localhost URL and port the listener actually bound, with no pairing ticket', async () => {
    const machine = await wiring({ web: { enabled: true } })
    await machine.away.open()
    const view = await viewOf(machine.away)
    const url = view.local?.url
    if (url === undefined) throw new Error('the listener has a localhost URL')
    expect(url).toBe(`http://localhost:${view.bound[0]?.split(':').pop()}`)
    await carry(machine.away, 'away-local-open')
    expect(machine.desk.opened).toHaveLength(1)
    expect(machine.desk.opened[0]?.args).toContain(url)
    expect(machine.at().flash?.text).toBe('opened Away on this laptop')
    expect(machine.desk.copied).toEqual([])
    ticketNowhere(machine)
  })

  it('copies that localhost URL, not the pairing link', async () => {
    const machine = await wiring({ web: { enabled: true } })
    await machine.away.open()
    const view = await viewOf(machine.away)
    const url = view.local?.url
    if (url === undefined) throw new Error('the listener has a localhost URL')
    await carry(machine.away, 'away-local-copy')
    expect(machine.desk.copied).toEqual([url])
    expect(url).not.toBe(view.ticket?.url)
    expect(machine.at().flash?.text).toBe('copied the localhost address')
    expect(machine.desk.opened).toEqual([])
    ticketNowhere(machine)
  })
})

/** A ticket is a credential: nothing of one in the journal, the strip or a flash. */
function ticketNowhere(machine: Awaited<ReturnType<typeof wiring>>): void {
  for (const said of [machine.logged, machine.news, machine.at().flash, machine.at().notice]) {
    expect(JSON.stringify(said ?? null)).not.toContain('#t=')
  }
}

/**
 * A port nothing is on, found by letting the machine pick one and giving it
 * back.
 *
 * `surfaces.web.port` is at least 1 by schema — a person's bookmark has to
 * keep working across restarts, so "whatever is free" is not a setting — and a
 * fixed number in a test is a test that fails on whoever's laptop already has
 * something there.
 */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((done) => server.close(() => done()))
  return port
}

/** Open the panel, then read what it would be told. */
async function viewOf(away: Away) {
  await run(away, OPEN)
  const view = away.panel()?.away
  if (view === null || view === undefined) throw new Error('the panel was told nothing')
  return view
}

function run(away: Away, action: string): Promise<void> | void {
  return away.actions()[action]?.('')
}

function carry(away: Away, control: string): Promise<void> | void {
  return away.submits().away?.(awayPanel(), control)
}

/** The command a person types, which is the one way the panel is opened. */
const OPEN = '/away'

/** A pairing question, asked as the server would ask it. */
function asking(away: Away) {
  const confirm = (away as unknown as { confirm: (ask: unknown) => Promise<unknown> }).confirm
  return confirm.call(away, { label: 'iPhone', from: '192.168.1.42', host: '127.0.0.1:7654' })
}

/** One paired device in the file, and the away view told about it. */
async function paired(away: Away): Promise<void> {
  const home = (away as unknown as { wire: { opts: { home: string } } }).wire.opts.home
  await writeDevices(home, [device('00112233445566aa', 'iPhone')])
  await away.reread()
}

async function twoPaired(home: string): Promise<void> {
  await writeDevices(home, [
    device('00112233445566aa', 'iPhone'),
    device('00112233445566bb', 'MacBook'),
  ])
}

function device(id: string, label: string) {
  return {
    kind: 'paired' as const,
    device: id,
    at: new Date(500).toISOString(),
    label,
    digest: 'a'.repeat(64),
    host: '127.0.0.1:7654',
    csrf: 'x'.repeat(43),
    until: new Date(1_000 + 86_400_000).toISOString(),
    from: '192.168.1.42',
  }
}

/** The reading the server would be handed for the one paired device. */
function readingOf(away: Away) {
  const made = (
    away as unknown as {
      readingFor: (reach: unknown) => {
        snapshot: () => { tasks: unknown[]; fresh: { epoch: string; spendSince: string | null } }
      }
    }
  ).readingFor
  return made.call(away, { device: '00112233445566aa' })
}
