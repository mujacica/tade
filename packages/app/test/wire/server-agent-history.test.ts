import { describe, expect, it } from 'vitest'
import { goElsewhere, type Machine, NO_DETAIL } from '../../src/machines.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { PointerEvent } from '../../src/pointer.ts'
import { FULL_ROW, OLDER_ROW, type PlaceRead } from '../../src/servers.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Mouse, type MouseDeps } from '../../src/wire/mouse.ts'
import { HISTORY_EVERY_MS, ServerAgents } from '../../src/wire/server-agent.ts'

// An agent on a linked server with no terminal here scrolls back through its
// history there as a local agent's does: the wheel at the top reads the page
// before, until the start, and the newest page asked again every few seconds
// is put on after what is held — what the agent did past a page meanwhile
// read back, never skipped. The server is scripted: a record of numbered
// events it pages as `@tade/web`'s `work` read does.

const TASK = 'shop/refund'
const MACHINE = 'next'

/** A server holding `count` events of one record, answering `work` queries as a page of `limit`. */
function scripted(count: number, record = 'R') {
  const asked: string[] = []
  const server = {
    count,
    record,
    asked,
    /** What an older read answers instead of a page: refused, or thrown, as a server or link may. */
    older: 'page' as 'page' | 'refused' | 'thrown',
    /** The most events a page carries, as a page cut to the frame's bytes is (`fitPage`). */
    most: Number.POSITIVE_INFINITY,
    read(query: string): PlaceRead {
      asked.push(query)
      const ask = new URLSearchParams(query)
      if (ask.get('before') !== null && server.older === 'thrown') {
        throw new Error('next did not answer in time')
      }
      if (ask.get('before') !== null && server.older === 'refused') {
        return { body: null, refused: 'next is not linked right now' }
      }
      const limit = Math.min(Number(ask.get('limit') ?? 100), server.most)
      const before = ask.get('before')
      const wrong = ask.get('record') !== null && ask.get('record') !== server.record
      const end = wrong ? 0 : before === null ? server.count + 1 : Number(before)
      const from = Math.max(1, end - limit)
      const events = []
      for (let n = from; n < end; n++) {
        events.push({ n, at: null, kind: 'reply', text: { words: `said ${n}`, more: 0 } })
      }
      const body = { v: 1, record: server.record, events, earlier: from > 1 ? from : null }
      return { body: JSON.stringify(body), refused: null }
    },
  }
  return server
}

const machine: Machine = {
  name: MACHINE,
  link: 'live',
  rev: 1,
  said: null,
  asOf: 0,
  heard: true,
  projects: [{ name: 'shop', title: null, more: 0, rev: 'p', can: [], cannot: [], agents: [] }],
  talk: null,
  detail: NO_DETAIL,
}

function looking(server: ReturnType<typeof scripted>) {
  let state = goElsewhere(initialState(), { machine: MACHINE, project: 'shop', agent: TASK })
  let now = 0
  let drawn = 0
  const reads: PlaceRead[] = []
  const wire = {
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => now,
    draw: () => {
      drawn += 1
    },
  } as unknown as Wiring
  const agents = new ServerAgents(wire, {
    machines: () => ({ here: 'this Mac', remotes: [machine] }),
    serverScreen: (_machine, task, read) => {
      if (read !== null) reads.push(read)
      return { task, lines: [], at: null, above: 0, why: null }
    },
    serverHistory: async (_machine, _task, query = 'limit=100') => server.read(query),
    serverAct: async () => 'done',
    serverPress: async () => 'pressed',
    serverNote: async () => 'noted',
    serverTerminal: () => null,
  })
  /** One frame and every read it asked for, answered. */
  const look = async () => {
    agents.facts()
    for (let tries = 0; tries < 50; tries++) await Promise.resolve()
    await new Promise((done) => setTimeout(done, 0))
    agents.facts()
  }
  const earlier = async () => {
    await agents.actions()['remote-earlier']?.('')
    agents.facts()
  }
  /** The numbers of the events the pane is drawn from now. */
  const held = (): number[] => {
    const read = reads.at(-1)
    const page = JSON.parse(read?.body ?? '{}') as { events?: { n: number }[] }
    return (page.events ?? []).map((one) => one.n)
  }
  const later = (ms: number) => {
    now += ms
  }
  return { look, earlier, held, later, reads, drawn: () => drawn, state: () => state }
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at)

describe('an agent on a server, scrolled back through its history there', () => {
  it('reads page after page at the top until the start of its history', async () => {
    const server = scripted(350)
    const pane = looking(server)
    await pane.look()
    expect(pane.held()).toEqual(range(251, 350))
    await pane.earlier()
    expect(pane.held()).toEqual(range(151, 350))
    await pane.earlier()
    await pane.earlier()
    expect(pane.held()).toEqual(range(1, 350))
    expect(server.asked.slice(1)).toEqual([
      'limit=100&before=251&record=R',
      'limit=100&before=151&record=R',
      'limit=100&before=51&record=R',
    ])
    // At the start, the wheel asks for nothing more.
    await pane.earlier()
    expect(server.asked.length).toBe(4)
    expect(JSON.parse(pane.reads.at(-1)?.body ?? '{}').earlier).toBeNull()
  })

  it('puts the newest page on after what is held, and reads back what was past a page meanwhile', async () => {
    const server = scripted(120)
    const pane = looking(server)
    await pane.look()
    await pane.earlier()
    expect(pane.held()).toEqual(range(1, 120))
    // A little more said: the newest page overlaps, and is put on.
    server.count = 150
    pane.later(HISTORY_EVERY_MS)
    await pane.look()
    expect(pane.held()).toEqual(range(1, 150))
    // Far more than a page: what is between is read back, never skipped.
    server.count = 420
    pane.later(HISTORY_EVERY_MS)
    const asked = server.asked.length
    await pane.look()
    expect(pane.held()).toEqual(range(1, 420))
    expect(server.asked.slice(asked)).toEqual([
      'limit=100',
      'limit=100&before=321&record=R',
      'limit=100&before=221&record=R',
    ])
  })

  it('starts again from the newest page of another record', async () => {
    const server = scripted(150)
    const pane = looking(server)
    await pane.look()
    await pane.earlier()
    server.record = 'S'
    server.count = 30
    pane.later(HISTORY_EVERY_MS)
    await pane.look()
    expect(pane.held()).toEqual(range(1, 30))
  })
})

describe('an agent’s history there, from a server that cuts, refuses and fails', () => {
  it('pages back through pages cut short by what a frame carries, to the start', async () => {
    const server = scripted(100)
    server.most = 30
    const pane = looking(server)
    await pane.look()
    expect(pane.held()).toEqual(range(71, 100))
    for (let pages = 0; pages < 3; pages++) await pane.earlier()
    expect(pane.held()).toEqual(range(1, 100))
    // A gap past a cut page is read back page by page all the same.
    server.count = 200
    pane.later(HISTORY_EVERY_MS)
    await pane.look()
    expect(pane.held()).toEqual(range(1, 200))
  })

  it('keeps what is held where an older page is refused or fails, and says a failure', async () => {
    const server = scripted(300)
    const pane = looking(server)
    await pane.look()
    server.older = 'refused'
    await pane.earlier()
    expect(pane.held()).toEqual(range(201, 300))
    server.older = 'thrown'
    await pane.earlier()
    expect(pane.held()).toEqual(range(201, 300))
    expect(JSON.stringify(pane.state())).toContain('its older history was not read')
    server.older = 'page'
    await pane.earlier()
    expect(pane.held()).toEqual(range(101, 300))
  })

  it('starts again from the newest where a gap cannot be read back, never drawn as if it touched', async () => {
    const server = scripted(120)
    const pane = looking(server)
    await pane.look()
    await pane.earlier()
    server.count = 400
    server.older = 'refused'
    pane.later(HISTORY_EVERY_MS)
    await pane.look()
    expect(pane.held()).toEqual(range(301, 400))
    // And a newest read that fails leaves what is held standing.
    server.older = 'page'
    pane.later(HISTORY_EVERY_MS)
    const read = server.read
    server.read = () => ({ body: null, refused: 'next is not linked right now' })
    await pane.look()
    expect(pane.held()).toEqual(range(301, 400))
    server.read = read
  })
})

describe('the row above a history there', () => {
  it('offers to read older history, and says when no more is read in', async () => {
    const { agentScreen } = await import('../../src/servers.ts')
    const held = { name: MACHINE, link: 'live' as const, said: null, asOf: 1, lines: [] }
    const event = { n: 9, at: null, kind: 'reply', text: { words: 'on it', more: 0 } }
    const body = (more: object) => JSON.stringify({ record: 'R', events: [event], ...more })
    const older = agentScreen(held, TASK, { body: body({ earlier: 9 }), refused: null })
    expect(older.lines[0]).toBe(OLDER_ROW)
    const full = agentScreen(held, TASK, { body: body({ earlier: 9, full: true }), refused: null })
    expect(full.lines[0]).toBe(FULL_ROW)
    const whole = agentScreen(held, TASK, { body: body({ earlier: null }), refused: null })
    expect(whole.lines[0]).toBe('it said')
  })
})

describe('the wheel over an agent’s history there', () => {
  /** The window's mouse, with one turn of the wheel over the pane answered. */
  async function turned(state: AppState, rows: number): Promise<string[]> {
    const ran: string[] = []
    const wire = {
      state,
      put(next: AppState) {
        wire.state = next
      },
      draw() {},
      now: () => 0,
    }
    const deps: Partial<MouseDeps> = {
      run: (name) => {
        ran.push(name)
      },
      stopped: () => false,
      borrowed: () => false,
      turnedInLane: () => false,
      reslice: () => true,
      soonTick: () => {},
    }
    const mouse = new Mouse(wire as never, deps as MouseDeps)
    const turn = mouse as unknown as { pointer(event: PointerEvent): boolean }
    turn.pointer({
      kind: 'wheel',
      area: 'pane',
      rows,
      shift: false,
      turnedSideways: false,
      reach: { total: 300, shown: 40 },
      sideways: { total: 0, shown: 0 },
      at: { column: 0, row: 0 },
    } as PointerEvent)
    mouse.settle()
    return ran
  }
  const there = goElsewhere(initialState(), { machine: MACHINE, project: 'shop', agent: TASK })

  it('reads the page before at the top, and only there', async () => {
    expect(await turned({ ...there, paneScroll: 250 }, -20)).toEqual(['remote-earlier'])
    expect(await turned({ ...there, paneScroll: 0 }, -20)).toEqual([])
    expect(await turned({ ...there, paneScroll: 250 }, 20)).toEqual([])
  })

  it('reads nothing where a terminal here is the agent', async () => {
    const terminal = goElsewhere(initialState(), {
      machine: MACHINE,
      project: 'shop',
      agent: TASK,
      lane: 'remotes/next/1',
    })
    expect(await turned({ ...terminal, paneScroll: 250 }, -20)).toEqual([])
  })
})
