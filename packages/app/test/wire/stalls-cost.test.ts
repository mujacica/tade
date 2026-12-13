import { ConfigSchema, type EventInput, type QueueFacts, stallLine } from '@tade/core'
import { gitLoad, resetGitLoad } from '@tade/status'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import type { Live } from '../../src/live.ts'
import { initialState } from '../../src/model.ts'
import type { ServerHeld, ServerLine, ServerSource } from '../../src/servers.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Servers } from '../../src/wire/servers.ts'
import { STALLS_EVERY_MS, Stalls, UNPUSHED_EVERY_MS } from '../../src/wire/stalls.ts'

// "Tade stays light, and proves it": the look for work that stopped moving is
// on the heart's beat, every couple of seconds, on the thread that draws. So
// what it may cost is held here as counts with a ceiling, never a time: at
// most one look a minute, and git — real git, over a real repository — at most
// once an hour, one `for-each-ref` and one `rev-list` a branch, and none at all
// where no finished work could be said. And what a linked server found is told
// this machine's orchestrator once, reading each of its lines once.

const HOUR = 3_600_000
const BEAT_MS = 2_000
const T = Date.UTC(2026, 11, 13, 12)

/** The window as `Stalls` reads it: a look that has landed, a journal, and a clock. */
function windowOver(root: string, finished: Record<string, number>, branch: string) {
  const written: EventInput[] = []
  let looks = 0
  let now = T
  const queue: QueueFacts = {
    tasks: new Map(),
    finished: new Map(
      Object.entries(finished).map(([task, at]) => [
        task,
        { at: new Date(at).toISOString(), by: 'agent', summary: '' },
      ]),
    ),
    events: [],
    now: T,
  }
  const live = {
    hasLooked: true,
    queued: [],
    world: null,
    upstream: new Map(
      Object.keys(finished).map((task) => [
        task,
        { workspace: 'worktree' as const, branch, head: null, done: 'said' as const },
      ]),
    ),
    // Read once a look: what the count of looks is held to.
    get closesOwed() {
      looks++
      return new Map()
    },
    queueFacts: () => queue,
  } as unknown as Live
  let state = initialState()
  const wire = {
    get live() {
      return live
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => now,
    draw: () => {},
    opts: {
      config: ConfigSchema.parse({ projects: { shop: { root } } }),
      client: {
        runs: () => [],
        log: {
          append: async (line: EventInput) => {
            written.push(line)
            // Back into what the queue reads, as the journal's subscription would.
            const seq = queue.events.length + 1
            ;(queue.events as unknown[]).push({
              seq,
              ts: new Date(now).toISOString(),
              urgency: 'notable',
              lane: null,
              run: null,
              detail: {},
              ...line,
            })
          },
        },
      },
    },
  } as unknown as Wiring
  return {
    stalls: new Stalls(wire, { comingBack: () => [] }),
    written,
    looks: () => looks,
    at: (ms: number) => {
      now = ms
    },
  }
}

/** Hours of a two-second beat, each look let finish before the next beat. */
async function beatFor(window: ReturnType<typeof windowOver>, hours: number): Promise<void> {
  for (let at = T; at < T + hours * HOUR; at += BEAT_MS) {
    window.at(at)
    window.stalls.beat(at)
    await window.stalls.settled()
  }
}

describe('what looking for stalls costs', () => {
  it('looks at most once a minute, asks git at most once an hour, and writes a finding once', async () => {
    const repo = mkrepo({ remote: true })
    const tree = repo.addTask('refunds', { project: 'shop' })
    repo.commit('refunds, unpushed', { 'refunds.ts': 'refund once\n' }, tree)
    const window = windowOver(repo.root, { 'shop/refunds': T - 2 * 24 * HOUR }, 'tade/refunds')
    resetGitLoad()
    await beatFor(window, 3)
    // Three hours: 180 looks, and three of git's.
    expect(window.looks()).toBe((3 * HOUR) / STALLS_EVERY_MS)
    expect(gitLoad().commands).toEqual({
      'for-each-ref': (3 * HOUR) / UNPUSHED_EVERY_MS,
      'rev-list': (3 * HOUR) / UNPUSHED_EVERY_MS,
    })
    expect(window.written).toHaveLength(1)
    expect(window.written[0]).toMatchObject({
      type: 'stall_found',
      task: 'shop/refunds',
      detail: { kind: 'work_unpushed', key: 'work_unpushed:shop:tade/refunds' },
    })
    expect(String(window.written[0]?.detail?.says)).toContain('has 1 commit no remote has')
  })

  it('asks git nothing where no finished work is old enough to be said', async () => {
    const repo = mkrepo({ remote: true })
    const window = windowOver(repo.root, { 'shop/refunds': T - HOUR }, 'tade/refunds')
    resetGitLoad()
    await beatFor(window, 2)
    expect(gitLoad().started).toBe(0)
    expect(window.written).toEqual([])
  })

  it('never starts a second look while one is under way', async () => {
    const repo = mkrepo({ remote: true })
    const window = windowOver(repo.root, { 'shop/refunds': T - 2 * 24 * HOUR }, 'tade/gone')
    resetGitLoad()
    window.stalls.beat(T)
    window.stalls.beat(T + STALLS_EVERY_MS)
    window.stalls.beat(T + 2 * STALLS_EVERY_MS)
    await window.stalls.settled()
    expect(window.looks()).toBe(1)
    // The branch is gone: one look at the refs, and nothing counted on it.
    expect(gitLoad().commands).toEqual({ 'for-each-ref': 1 })
  })
})

describe('a linked server’s stalls, told here', () => {
  let seq = 0
  const at = (n: number) => new Date(T + n * 1000).toISOString()
  const stall = (key: string, gone = false): ServerLine => {
    const input = stallLine(
      {
        kind: 'waits_never_end',
        key,
        project: 'shop',
        tasks: ['shop/held', 'shop/a'],
        says: `12 queued tasks wait on ${key}`,
      },
      gone,
    )
    return {
      seq: ++seq,
      ts: at(seq),
      type: 'stall_found',
      task: input.task ?? null,
      detail: input.detail ?? {},
    }
  }
  const other = (): ServerLine => ({
    seq: ++seq,
    ts: at(seq),
    type: 'turn_done',
    task: 'shop/a',
    detail: {},
  })

  function linked(lines: ServerLine[]) {
    let held: ServerHeld[] = [{ name: 'ipax', link: 'live', said: null, asOf: T, lines }]
    const news: string[] = []
    const said: string[] = []
    const source = {
      open: () => {},
      held: () => held,
      close: async () => {},
    } as unknown as ServerSource
    const servers = new Servers({
      now: () => T,
      say: (words) => said.push(words),
      go: () => {},
      draw: () => {},
      linkedServers: source,
      news: (words) => news.push(words),
    })
    return {
      servers,
      news,
      said,
      add: (...more: ServerLine[]) => {
        const [one] = held
        if (one) held = [{ ...one, lines: [...one.lines, ...more] }]
      },
    }
  }

  it('tells what stands once, never what went, and each new one once', () => {
    const link = linked([stall('one'), other(), stall('two'), stall('two', true)])
    link.servers.beat()
    expect(link.news).toEqual(['On ipax, the Tade Server: 12 queued tasks wait on one'])
    expect(link.said).toEqual(['ipax: 12 queued tasks wait on one'])
    // The same lines, beat after beat: nothing.
    for (let i = 0; i < 10; i++) link.servers.beat()
    expect(link.news).toHaveLength(1)
    // A new one, and the second come back: each once.
    link.add(other(), stall('three'), stall('two'))
    link.servers.beat()
    link.servers.beat()
    expect(link.news.slice(1)).toEqual([
      'On ipax, the Tade Server: 12 queued tasks wait on two',
      'On ipax, the Tade Server: 12 queued tasks wait on three',
    ])
  })
})
