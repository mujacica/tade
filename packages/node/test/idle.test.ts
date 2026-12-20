import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
 * The lines of a type once the journal has them: written as it happens, never awaited by what
 * caused them. Paced by the journal saying it took one (`onWritten`), never by a deadline of its
 * own: a wall-clock limit here failed whenever the machine was busy (load 24) and an agent's turn
 * took longer than it to start. The test's own timeout is what bounds a line that never comes.
 */
async function linesOf(
  node: NodeAgent,
  type: 'box_paused' | 'box_resumed' | 'turn_started' | 'turn_done',
  count: number,
) {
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
      const lines = await node.read([type])
      if (lines.length >= count) return lines
      await written
      written = new Promise<void>((resolve) => {
        wrote = resolve
      })
    }
  } finally {
    stop()
  }
}

describe('a box nothing needs', () => {
  it('is paused once it has been idle long enough, and not before', async () => {
    const { node, boxes, later } = await aNode()
    try {
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS - 1))).toEqual([])
      expect(await node.pauseIdle(later(1))).toEqual(['box-idle'])
      expect(boxes.pauses).toEqual(['box-idle'])
      expect(node.held().find((one) => one.box === 'box-idle')?.state).toBe('paused')
      // Paused once, not again while it stays paused.
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      const said = await linesOf(node, 'box_paused', 1)
      expect(said.map((one) => one.detail)).toEqual([{ box: 'box-idle', idleMs: IDLE_PAUSE_MS }])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is carried on before anything is run in it, and said', async () => {
    const { node, boxes, later } = await aNode()
    try {
      await node.pauseIdle(later(IDLE_PAUSE_MS))
      const ran = await node.run({ box: 'box-idle', line: 'echo awake', ms: 10_000 })
      expect(ran).toMatchObject({ code: 0, output: 'awake\n' })
      expect(boxes.resumes).toEqual(['box-idle'])
      expect((await linesOf(node, 'box_resumed', 1)).map((one) => one.detail)).toEqual([
        { box: 'box-idle', why: 'run' },
      ])
      expect(node.held().find((one) => one.box === 'box-idle')?.state).toBe('running')
      // Needed just now, so idle again from here.
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS - 1))).toEqual([])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while a line runs in it', async () => {
    const { node, boxes, later } = await aNode()
    try {
      const line = node.run({ box: 'box-idle', id: 'long', line: 'touch up; sleep 30', ms: 60_000 })
      // Paced by the line saying it is up, never by a sleep or a deadline of this test's own: the
      // test's timeout bounds a line that never comes up, however busy the machine.
      while ((await node.run({ box: 'box-idle', line: 'test -e up', ms: 5_000 })).code !== 0) {}
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      expect(node.runStop({ box: 'box-idle', id: 'long' }).running).toBe(true)
      await line
      expect(boxes.pauses).toEqual([])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while its agent is in the middle of a turn', async () => {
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
      expect(await linesOf(node, 'turn_started', 1)).toHaveLength(1)
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual([])
      expect(boxes.pauses).toEqual([])
      // Its turn ended, and nothing else needing it: paused.
      expect((await node.run({ box: 'box-idle', line: 'touch done', ms: 10_000 })).code).toBe(0)
      expect(await linesOf(node, 'turn_done', 1)).toHaveLength(1)
      expect(await node.pauseIdle(later(IDLE_PAUSE_MS))).toEqual(['box-idle'])
    } finally {
      await stopAndClose(node)
    }
  })

  it('is never paused while somebody has one of its lanes open', async () => {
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
      expect(await linesOf(node, 'turn_done', 1)).toHaveLength(1)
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
