import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { IDLE_PAUSE_MS, NodeAgent } from '../src/node.ts'
import { fakeModel, type ModelFake } from './fakes/model.ts'
import { PausingBoxes } from './fakes/pausing.ts'

// A box nothing needs is paused where it is (design §17 phase 4, "idle
// pause"), and carried on the moment something does. Paced by a clock the
// test holds, never by waiting.

const KEY = 'sk-ant-api03-FAKE-idle'

// Its agent is Tade's own (`BOXED_HARNESSES.durable`), beside its box, on a
// scripted model reached through the box's way out (`fakes/model.ts`): asked
// to `run:` a line that waits for a file called `done` in its working folder,
// so a test holds its turn open as long as it likes. It stays running after,
// as an agent waiting for its next prompt does.
const MODEL = 'family/default'
const HOLD = 'run: until [ -e done ]; do sleep 0.05; done; echo held'
let model: ModelFake
beforeAll(async () => {
  model = await fakeModel({ key: KEY, reply: 'ok from the fake' })
})
afterAll(async () => {
  await model.close()
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

async function aNode(opts: { idlePauseMs?: number } = {}) {
  let clock = 1_000_000
  let boxes!: PausingBoxes
  const node = await NodeAgent.open({
    home: join(tmp('tade-idle-'), 'node'),
    name: 'idle-test',
    provider: (root) => {
      boxes = new PausingBoxes(root)
      return boxes
    },
    secret: (name) => (name === 'anthropic' ? KEY : undefined),
    routes: withUpstreams(ROUTES, { anthropic: model.url }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    now: () => clock,
    ...opts,
  })
  await node.start({
    id: 'box-idle',
    task: 'api/idle',
    person: null,
    harness: 'durable',
    route: { kind: 'anthropic' },
  })
  return {
    node,
    boxes,
    later: (ms: number) => {
      clock += ms
      return clock
    },
  }
}

/** Closing a node leaves its boxes running, as it should, so a test stops the ones it started: their relays outlive the test otherwise. */
async function stopAndClose(node: NodeAgent) {
  for (const one of node.held()) await node.stop(one.box).catch(() => {})
  await node.close()
}

/**
 * A wait with no deadline of its own (`linesOf`, the line that says it is up) is ended by the
 * test's timeout, which says only "Test timed out". So it is told the test's `signal`, which the
 * timeout aborts, and stops there rather than waiting on after the test; and while it is still
 * waiting, a failing test is told what it waited for (`onTestFailed`) — the timeout has already
 * settled the test by the time the wait could throw, so a throw alone would be heard by nobody.
 */
type Waiting = Pick<TestContext, 'signal' | 'onTestFailed'>

function awaiting(ctx: Waiting, what: () => string) {
  let pending = true
  ctx.onTestFailed(() => {
    if (pending) throw new Error(`the test's timeout ended it while it ${what()}`)
  })
  const stopped = () =>
    new Error(`stopped by the test's timeout: it ${what()}`, { cause: ctx.signal.reason })
  return {
    /** Throws, naming what it waited for, once the test's timeout has fired. */
    check() {
      if (ctx.signal.aborted) throw stopped()
    },
    /** `promise`, or the test's timeout, whichever comes first. */
    until<T>(promise: Promise<T>): Promise<T> {
      if (ctx.signal.aborted) return Promise.reject(stopped())
      return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(stopped())
        ctx.signal.addEventListener('abort', onAbort, { once: true })
        promise.then(
          (value) => {
            ctx.signal.removeEventListener('abort', onAbort)
            resolve(value)
          },
          (error: unknown) => {
            ctx.signal.removeEventListener('abort', onAbort)
            reject(error)
          },
        )
      })
    },
    /** Finished: unless the timeout is what finished it, which `onTestFailed` is still to name. */
    done() {
      if (!ctx.signal.aborted) pending = false
    },
  }
}

/**
 * The lines of a type once the journal has them: written as it happens, never awaited by what
 * caused them. Paced by the journal saying it took one (`onWritten`), never by a deadline of its
 * own: a wall-clock limit here failed whenever the machine was busy (load 24) and an agent's turn
 * took longer than it to start. The test's own timeout is what bounds a line that never comes, and
 * `awaiting` makes that failure say which lines, and how many it had seen.
 */
async function linesOf(
  ctx: Waiting,
  node: NodeAgent,
  type: 'box_paused' | 'box_resumed' | 'turn_started' | 'turn_done',
  count: number,
) {
  let seen = 0
  const wait = awaiting(
    ctx,
    () => `waited for ${count} ${type} line(s) in the journal and had seen ${seen}`,
  )
  let wrote!: () => void
  let written = new Promise<void>((resolve) => {
    wrote = resolve
  })
  // Listening before the first read, so a line written between the read and the wait is heard.
  const stop = node.onWritten((event) => {
    if (event.type === type) wrote()
  })
  try {
    for (;;) {
      const lines = await wait.until(node.read([type]))
      seen = lines.length
      if (lines.length >= count) return lines
      await wait.until(written)
      written = new Promise<void>((resolve) => {
        wrote = resolve
      })
    }
  } finally {
    stop()
    wait.done()
  }
}

describe('a box nothing needs', () => {
  it('is paused once it has been idle long enough, and not before', async (ctx) => {
    const { node, boxes, later } = await aNode()
    try {
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS - 1))).toEqual([])
      expect(await node.pauseIdle(later(1))).toEqual(['box-idle'])
      expect(boxes.pauses).toEqual(['box-idle'])
      expect(node.held().find((one) => one.box === 'box-idle')?.state).toBe('paused')
      // Paused once, not again while it stays paused.
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      const said = await linesOf(ctx, node, 'box_paused', 1)
      expect(said.map((one) => one.detail)).toEqual([{ box: 'box-idle', idleMs: IDLE_PAUSE_MS }])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is carried on before anything is run in it, and said', async (ctx) => {
    const { node, boxes, later } = await aNode()
    try {
      await node.pauseIdle(later(IDLE_PAUSE_MS))
      const ran = await node.run({ box: 'box-idle', line: 'echo awake', ms: 10_000 })
      expect(ran).toMatchObject({ code: 0, output: 'awake\n' })
      expect(boxes.resumes).toEqual(['box-idle'])
      expect((await linesOf(ctx, node, 'box_resumed', 1)).map((one) => one.detail)).toEqual([
        { box: 'box-idle', why: 'run' },
      ])
      expect(node.held().find((one) => one.box === 'box-idle')?.state).toBe('running')
      // Needed just now, so idle again from here.
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS - 1))).toEqual([])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while a line runs in it', async (ctx) => {
    const { node, boxes, later } = await aNode()
    try {
      const line = node.run({ box: 'box-idle', id: 'long', line: 'touch up; sleep 30', ms: 60_000 })
      // Paced by the line saying it is up, never by a sleep or a deadline of this test's own: the
      // test's timeout bounds a line that never comes up, however busy the machine, and says so.
      let asked = 0
      const up = awaiting(
        ctx,
        () => `waited for the line to say it was up, and asked ${asked} times`,
      )
      try {
        for (;;) {
          up.check()
          asked += 1
          if ((await node.run({ box: 'box-idle', line: 'test -e up', ms: 5_000 })).code === 0) break
        }
      } finally {
        up.done()
      }
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      expect(node.runStop({ box: 'box-idle', id: 'long' }).running).toBe(true)
      await line
      expect(boxes.pauses).toEqual([])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while its agent is in the middle of a turn', async (ctx) => {
    const { node, boxes, later } = await aNode()
    try {
      await node.launch({
        box: 'box-idle',
        lane: 'api/idle/agent',
        prompt: HOLD,
        model: MODEL,
        cols: 80,
        rows: 24,
      })
      expect(await linesOf(ctx, node, 'turn_started', 1)).toHaveLength(1)
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      expect(boxes.pauses).toEqual([])
      // Its turn ended, and nothing else needing it: paused.
      expect((await node.run({ box: 'box-idle', line: 'touch done', ms: 10_000 })).code).toBe(0)
      expect(await linesOf(ctx, node, 'turn_done', 1)).toHaveLength(1)
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual(['box-idle'])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while somebody has one of its lanes open', async (ctx) => {
    const { node, boxes, later } = await aNode()
    try {
      await node.launch({
        box: 'box-idle',
        lane: 'api/idle/agent',
        prompt: HOLD,
        model: MODEL,
        cols: 80,
        rows: 24,
      })
      expect((await node.run({ box: 'box-idle', line: 'touch done', ms: 10_000 })).code).toBe(0)
      expect(await linesOf(ctx, node, 'turn_done', 1)).toHaveLength(1)
      const open = await node.attach(
        'api/idle/agent',
        'watch',
        () => {},
        () => {},
      )
      if (typeof open === 'string') throw new Error(open)
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      expect(boxes.pauses).toEqual([])
      // Closed, and idle from then on: paused.
      open.close()
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual(['box-idle'])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is left running where idle pause is turned off', async () => {
    const { node, boxes, later } = await aNode({ idlePauseMs: 0 })
    try {
      expect(await node.pauseIdle(later(10 * IDLE_PAUSE_MS))).toEqual([])
      expect(boxes.pauses).toEqual([])
    } finally {
      await stopAndClose(node)
    }
  })
})
