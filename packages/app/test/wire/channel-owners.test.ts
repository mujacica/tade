import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { ConfigSchema, type EventInput, Owners, TADE, type TadeEvent } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import { actions, threadCommandsFor } from '../../src/commands.ts'
import { Heart } from '../../src/heart.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { ownerPicked, promptClick, promptKey, promptPanel } from '../../src/panels/small/state.ts'
import { PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { threadBox } from '../../src/view/thread-box.ts'
import { channelsInOrder, sideOrder, THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { ThreadMore } from '../../src/wire/thread-more.ts'
import { ThreadReads } from '../../src/wire/thread-reads.ts'
import { Threads } from '../../src/wire/threads.ts'
import { OWNERS, ownedFacts } from '../screens/scenarios/threads.ts'

// Whose a channel is, as the window and a device make and change it: asked where there are
// several orchestrators, one line each in the journal, and nothing asked with one. Who then
// answers in it is `thread-owners.test.ts`'s.

const NOW = Date.parse('2026-12-29T10:00:00.000Z')
const company = (title: string) => ({ title, company: true })

function windowWith(per_company = true) {
  let state: AppState = initialState()
  const appended: EventInput[] = []
  const owners = new Owners()
  const config = ConfigSchema.parse({
    orchestrator: { per_company },
    groups: { northwind: company('Northwind'), bluefin: company('Bluefin') },
  })
  let seq = 0
  const wire = {
    opts: {
      home: '/nowhere',
      config,
      client: {
        scope: null,
        owners,
        async *eventPages() {},
        schedules: () => [],
        log: {
          append: async (line: EventInput) => {
            appended.push(line)
            const event = {
              seq: ++seq,
              ts: new Date(NOW + seq).toISOString(),
              urgency: 'routine',
              lane: null,
              run: null,
              task: line.task ?? null,
              type: line.type,
              detail: line.detail ?? {},
            } as TadeEvent
            owners.add(event)
            return event
          },
        },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
    note: (err: unknown) => {
      throw err
    },
  } as unknown as Wiring
  const threads = new Threads(wire, { waiting: () => [], archiveWaiting: () => [] })
  const act = async (name: string, rest = '') => threads.actions()[name]?.(rest)
  return {
    config,
    threads,
    appended,
    act,
    get state() {
      return state
    },
    /** What the open prompt does when it is saved as it stands. */
    async save() {
      const { panel } = state
      if (panel?.kind !== 'prompt') throw new Error('no prompt is open')
      await threads.prompts()[panel.purpose]?.(panel, panel.text, undefined)
    },
    async channel(name: string, owner?: string) {
      await threads.told(
        'place_made',
        { place: `channel:${name}`, name, ...(owner ? { owner } : {}) },
        'you',
      )
    },
    last: () => appended.at(-1),
  }
}

describe('a channel made in the window', () => {
  it('asks whose it is, its name’s company picked already', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.act('/channel', 'northwind-refunds')
    expect(window.state.panel).toMatchObject({ kind: 'prompt', purpose: 'channel-new' })
    expect(window.appended).toEqual([])
    await window.save()
    expect(window.appended[0]).toMatchObject({
      type: 'place_made',
      detail: { place: 'channel:northwind-refunds', owner: 'northwind', by: 'you' },
    })
  })

  it('is its section’s company’s from that +, and Tade’s says no owner', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.act(THREADS_ACTIONS.newChannelFor, 'bluefin')
    const { panel } = window.state
    if (panel?.kind !== 'prompt') throw new Error('no prompt')
    expect(ownerPicked(panel)).toBe('bluefin')
    await window.threads.prompts()['channel-new']?.({ ...panel, owner: TADE }, 'ops', undefined)
    expect(window.appended[0]?.detail).toEqual({
      place: 'channel:ops',
      name: 'ops',
      said: 'ops',
      by: 'you',
    })
  })

  it('asks nothing and offers no /owner with one orchestrator', async () => {
    const window = windowWith(false)
    await window.threads.ready()
    await window.act('/channel', 'northwind')
    expect(window.appended[0]?.detail).not.toHaveProperty('owner')
    await window.act(THREADS_ACTIONS.newChannel)
    expect(window.state.panel).not.toHaveProperty('owners')
    const names = () => actions(window.state).map((one) => one.name)
    expect(names()).not.toContain('/owner')
    window.config.orchestrator.per_company = true
    await window.act(THREADS_ACTIONS.side)
    expect(names()).toContain('/owner')
  })
})

describe('whose a channel is, changed in the window', () => {
  it('is one line, by the company’s name or its menu, and Tade’s again as null', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.channel('desk')
    await window.act(THREADS_ACTIONS.place, 'channel:desk')
    await window.act('/owner', 'Northwind')
    expect(window.state.notice).toContain('from now on')
    expect(window.last()).toMatchObject({
      type: 'place_owned',
      detail: { place: 'channel:desk', owner: 'northwind' },
    })
    const menu = window.threads.menus()['channel-owner']
    const subject = { kind: 'channel-owner' as const, channel: 'channel:desk' }
    expect(menu?.items(subject).map((one) => [one.label, one.note])).toEqual([
      ['Tade', undefined],
      ['Northwind', '✓'],
      ['Bluefin', undefined],
    ])
    await menu?.choose(subject, TADE)
    expect(window.last()?.detail).toMatchObject({ place: 'channel:desk', owner: null })
    const before = window.appended.length
    await menu?.choose(subject, TADE)
    expect(window.appended).toHaveLength(before)
  })

  it('never gives #general away, nor a channel to nobody there is', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.act(THREADS_ACTIONS.place, 'channel:general')
    await window.act('/owner', 'northwind')
    expect(window.state.notice).toContain('#general is always Tade’s')
    await window.channel('desk')
    await window.act(THREADS_ACTIONS.place, 'channel:desk')
    const before = window.appended.length
    await window.act('/owner', 'harbor')
    expect(window.state.notice).toContain('Whose is it? Tade, Northwind, Bluefin.')
    expect(window.appended).toHaveLength(before)
  })
})

describe('a thread’s commands, typed on a device in the thread', () => {
  const started = async (window: ReturnType<typeof windowWith>, home: string) => {
    await window.threads.ready()
    await window.threads.told(
      'thread_started',
      { thread: 'topic:k7f2', home, title: 'Refunds', said: 'refunds' },
      'you',
    )
  }

  it('gives the thread’s channel by /owner, as the window’s line does, as the device', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.channel('desk')
    await started(window, 'channel:desk')
    const done = await window.threads.commandFrom('topic:k7f2', '/owner northwind', 'ph1', 'k1')
    expect(done).toBe('Northwind answers in #desk from now on.')
    expect(window.last()).toMatchObject({
      type: 'place_owned',
      detail: { place: 'channel:desk', owner: 'northwind', by: 'device ph1' },
    })
    expect(await window.threads.commandFrom('topic:k7f2', '/owner Northwind', 'ph1', 'k2')).toBe(
      'It is Northwind’s already.',
    )
    await expect(
      window.threads.commandFrom('topic:k7f2', '/owner harbor', 'ph1', 'k3'),
    ).rejects.toThrow('Whose is it? Tade, Northwind, Bluefin.')
  })

  it('pins, renames and moves the thread it was typed in, whatever is open at the machine', async () => {
    const window = windowWith()
    await window.threads.ready()
    await window.channel('desk')
    await window.channel('ops')
    await started(window, 'channel:desk')
    await window.threads.commandFrom('topic:k7f2', '/pin', 'ph1', 'k1')
    await window.threads.commandFrom('topic:k7f2', '/rename Refund retries', 'ph1', 'k2')
    await window.threads.commandFrom('topic:k7f2', '/move #ops', 'ph1', 'k3')
    expect(window.appended.slice(-3).map((one) => [one.type, one.detail?.by])).toEqual([
      ['place_pinned', 'device ph1'],
      ['thread_renamed', 'device ph1'],
      ['thread_moved', 'device ph1'],
    ])
    expect(window.last()?.detail).toMatchObject({ from: 'channel:desk', into: 'channel:ops' })
  })

  it('is no command for words that are not one, and says how one goes where it needs more', async () => {
    const window = windowWith()
    await started(window, 'channel:general')
    expect(await window.threads.commandFrom('topic:k7f2', 'ship it', 'ph1', 'k1')).toBeNull()
    expect(await window.threads.commandFrom('topic:k7f2', '/deploy', 'ph1', 'k2')).toBeNull()
    await expect(window.threads.commandFrom('topic:k7f2', '/move', 'ph1', 'k3')).rejects.toThrow(
      '/move #releases',
    )
    // With one orchestrator, /owner says every channel is Tade's.
    const one = windowWith(false)
    await started(one, 'channel:general')
    await expect(
      one.threads.commandFrom('topic:k7f2', '/owner northwind', 'ph1', 'k4'),
    ).rejects.toThrow('one orchestrator')
  })

  it('lists, for the page’s slash, the commands that can be done in that thread', () => {
    const words = (thread: string, owned: boolean) =>
      threadCommandsFor(thread, owned).map((one) => one.word)
    expect(words('topic:k7f2', true)).toEqual(
      expect.arrayContaining(['agent', 'fresh', 'owner', 'move']),
    )
    expect(words('task:app/fix', false)).not.toContain('agent')
    expect(words('task:app/fix', false)).not.toContain('owner')
  })
})

describe('the prompt', () => {
  const asked = (text = '') => ({
    ...promptPanel('channel-new', 'New channel', 'NAME', text),
    owners: OWNERS.filter((one) => !one.gone),
  })

  it('follows the name until somebody chooses, by tab or by a press', () => {
    expect(ownerPicked(asked())).toBe(TADE)
    expect(ownerPicked(asked('Northwind Refunds'))).toBe('northwind')
    const tabbed = promptKey(asked('northwind'), 'tab', '\t').panel
    if (tabbed?.kind !== 'prompt') throw new Error('it closed')
    expect(ownerPicked(tabbed)).toBe('bluefin')
    expect(ownerPicked({ ...tabbed, text: 'northwind' })).toBe('bluefin')
    const pressed = promptClick(asked('northwind'), `owner:${TADE}`).panel
    if (pressed?.kind !== 'prompt') throw new Error('it closed')
    expect(ownerPicked(pressed)).toBe(TADE)
  })
})

describe('what is drawn of it', () => {
  it('walks the threads in the order the owners’ sections draw them', () => {
    const facts = ownedFacts()
    const names = channelsInOrder(facts).map((one) => one.name)
    expect(names.slice(-2)).toEqual(['northwind', 'harbor'])
    expect(names).toHaveLength(facts.area.channels.length)
    expect(sideOrder(initialState(), facts).at(-1)?.key).toBe('topic:1ive')
  })

  it('says nobody answers in a thread whose company is gone', () => {
    const facts = ownedFacts()
    const of = new Map(facts.owners?.of).set('topic:1ive', 'harbor')
    const state: AppState = {
      ...initialState(),
      side: 'threads',
      threads: { place: null, thread: 'topic:1ive' },
      dictation: null,
    }
    const drawn = threadBox(
      'topic:1ive',
      state,
      { width: 120, height: 34, screen: '', threads: { ...facts, owners: { all: OWNERS, of } } },
      120,
      20,
      PLAIN,
      NO_POINTER,
    )
    expect(drawn.rows.map((row) => stripTerminalSequences(row)).join()).toContain(
      'Nobody answers here: /owner says whose the channel is',
    )
  })
})

describe('a device', () => {
  const from = { device: 'd1', by: 'phone' } as never
  function device(per_company = true) {
    const window = windowWith(per_company)
    const more = new ThreadMore({
      config: () => window.config,
      whose: (thread: string) => window.threads.whose(thread),
      channelMuted: () => false,
      told: () => undefined,
      pending: () => false,
      thinksAt: () => [],
    } as never)
    const stopped: string[] = []
    const reads = new ThreadReads({
      threads: window.threads,
      waiting: () => [],
      schedules: () => [],
      known: () => [],
      agents: async () => new Map(),
      words: () => [],
      start: async () => {
        throw new Error('nothing starts here')
      },
      startAgent: async () => ({ agent: 'here/x', back: false }),
      stopAgent: async () => {},
      stopAnswer: async (thread) => {
        stopped.push(thread)
        return true
      },
      now: () => NOW,
      more,
    })
    const channel = (call: Record<string, unknown>) =>
      reads.acting().channel?.({ channel: '', name: '', was: 'new', ...call } as never, from)
    const places = async () => JSON.parse((await reads.read('places', '')) ?? '{}')
    return { window, channel, places, reads, stopped }
  }

  it('makes one for a company, reads whose each is, and gives it to another against its rev', async () => {
    const { window, channel, places } = device()
    expect(await channel({ change: 'make', name: 'refunds', owner: 'northwind' })).toMatchObject({
      said: 'made #refunds, Northwind’s',
    })
    const read = await places()
    expect(read.owners.map((one: { id: string }) => one.id)).toEqual([TADE, 'northwind', 'bluefin'])
    const made = read.channels.find((one: { name: string }) => one.name === 'refunds')
    expect(made.owner).toBe('northwind')
    expect(
      await channel({
        change: 'owner',
        channel: 'channel:refunds',
        owner: 'bluefin',
        was: made.rev,
      }),
    ).toMatchObject({ did: true, said: 'Bluefin answers in #refunds from now on' })
    expect(window.last()?.detail).toMatchObject({ owner: 'bluefin' })
    await expect(
      channel({ change: 'owner', channel: 'channel:refunds', owner: TADE, was: made.rev }),
    ).rejects.toThrow('changed since')
  })

  it('stops the orchestrator answering in a thread, its agent or none', async () => {
    const { window, reads, stopped } = device()
    await window.threads.ready()
    await window.threads.told(
      'thread_started',
      { thread: 'topic:q1', home: 'channel:general', title: 'a question', said: 'a question' },
      'you',
    )
    const read = JSON.parse((await reads.read('thread', 'thread=topic:q1')) ?? '{}')
    const call = { change: 'stop', thread: 'topic:q1', was: read.thread.rev }
    expect(await reads.acting().threadagent?.(call as never, from)).toMatchObject({
      did: true,
      said: 'stopped the answer; the thread and its conversation stay',
    })
    expect(stopped).toEqual(['topic:q1'])
  })

  it('is refused #general, and an owner there is not', async () => {
    const { window, channel, places } = device()
    const general = (await places()).channels[0]
    await expect(
      channel({ change: 'owner', channel: general.key, owner: 'northwind', was: general.rev }),
    ).rejects.toThrow('#general is always Tade’s')
    await expect(channel({ change: 'make', name: 'x', owner: 'harbor' })).rejects.toThrow(
      'no orchestrator harbor here',
    )
    expect(window.appended).toEqual([])
  })

  it('is told of no owner with one orchestrator', async () => {
    const { places, channel } = device(false)
    await channel({ change: 'make', name: 'refunds' })
    const read = await places()
    expect(read).not.toHaveProperty('owners')
    for (const one of read.channels) expect(one).not.toHaveProperty('owner')
  })
})

describe('a file said in a thread, pressed', () => {
  it('is opened by its id, and says so where it is not kept any more', async () => {
    const window = windowWith()
    await window.threads.ready()
    const opened: string[] = []
    window.threads.opensFile = async (id) => {
      if (id === 'gone') throw new Error('That file is not kept here any more.')
      opened.push(id)
    }
    await window.act(THREADS_ACTIONS.file, 'a1')
    expect(opened).toEqual(['a1'])
    await window.act(THREADS_ACTIONS.file, 'gone')
    await vi.waitUntil(() => window.state.notice?.includes('not kept here any more'))
  })
})

describe('escape in a thread whose agent is at work', () => {
  const stopIn = (turn: string) => {
    const wrote: string[][] = []
    const heart = {
      wire: {
        opts: {
          client: {
            turnOf: () => turn,
            write: async (lane: string, bytes: string) => {
              wrote.push([lane, bytes])
            },
          },
        },
        put: () => {},
        now: () => NOW,
        state: initialState(),
      },
      threads: { shown: () => null },
      answeringIn: () => null,
    }
    const did = (thread: string) => Heart.prototype.stopTurnIn.call(heart as never, thread)
    return { did, wrote }
  }

  it('stops its turn as its own lane would, and nothing where it is on none', () => {
    const busy = stopIn('running')
    expect(busy.did('task:shop/refunds')).toBe(true)
    expect(busy.wrote).toEqual([['shop/refunds/agent', '\x1b']])
    expect(busy.did('topic:no-agent')).toBe(false)
    const idle = stopIn('idle')
    expect(idle.did('task:shop/refunds')).toBe(false)
    expect(idle.wrote).toEqual([])
  })
})
