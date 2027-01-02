import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState, type TaskSnapshot, withTasks } from '../../src/model.ts'
import { closeDonePanel } from '../../src/panels/small/state.ts'
import { Agents, type AgentsDeps } from '../../src/wire/agents.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { hiding } from './hiding.ts'

// Closing agents: off the list the moment it is asked, removed behind it, and
// several at once. Removing 22 one after another took 75 s on 22 Dec, the list
// shrinking one row every few seconds. Now the list shrinks at once, `removing
// N…` stands beside AGENTS until the last has gone, a look taken while one is
// still going never puts it back, and one that could not go comes back with
// why.
//
// Over a stubbed workbench whose removals wait until the test lets them go, so
// what is on the list can be read while they are under way.

const DONE = { by: 'agent', summary: 'done' }

/** A promise and what settles it, as `Promise.withResolvers` gives one. */
function gated<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function windowWith(names: readonly string[]) {
  const tasks: TaskSnapshot[] = names.map((name) => ({
    task: `app/${name}`,
    state: 'review',
    branch: 'main',
    lane: null,
    finished: DONE,
  }))
  let state: AppState = withTasks(initialState(), tasks)
  // What a look at status still says: every task, until its removal lets it go.
  let looked = [...tasks]
  const held = new Map<string, ReturnType<typeof gated<string | null>>>()
  let running = 0
  let most = 0
  const client = {
    stopAgent: async () => {},
    offMainSaid: async () => null,
    removeTask: async (req: { task: string }) => {
      most = Math.max(most, ++running)
      const gate = gated<string | null>()
      held.set(req.task, gate)
      const failed = await gate.promise
      running--
      if (failed) return { removed: false, reason: failed }
      looked = looked.filter((one) => one.task !== req.task)
      return { removed: true, branchDeleted: false }
    },
  }
  const live = Object.assign(
    hiding(() => looked),
    {
      factsOf: () => ({
        project: 'app',
        branch: 'main',
        ahead: 0,
        workspace: 'checkout',
        links: [],
      }),
      worktreeOf: () => '/repos/app',
      changes: () => [],
      events: [],
      queueFacts: () => ({ finished: new Map() }),
      refresh: async () => {},
    },
  )
  const wire = {
    opts: { client, config: ConfigSchema.parse({ projects: { app: { root: '/repos/app' } } }) },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live,
    now: () => 0,
    openedAt: 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const agents = new Agents(wire, {
    closesWhenDone: () => false,
    there: () => null,
  } as unknown as AgentsDeps)
  /** A beat of the window: the look as it stands, through what `Live` shows. */
  const beat = () => {
    state = withTasks(state, live.tasks)
  }
  const listed = () => state.panes.map((pane) => pane.task)
  /** Let one removal go, as it went or with why it could not. */
  const finish = async (task: string, failed: string | null = null) => {
    while (!held.has(task)) await new Promise((go) => setImmediate(go))
    held.get(task)?.resolve(failed)
    held.delete(task)
    await new Promise((go) => setImmediate(go))
  }
  return {
    agents,
    beat,
    listed,
    finish,
    state: () => state,
    most: () => most,
    asked: () => [...held.keys()],
  }
}

describe('closing agents', () => {
  it('takes one off the list at once, and a look taken mid-removal never puts it back', async () => {
    const one = windowWith(['refunds', 'search'])
    const closing = one.agents.closeAgent('app/refunds')
    // The removal question reads the worktree before the removal starts.
    while (one.asked().length === 0) await new Promise((go) => setImmediate(go))
    // Asked, and not yet removed: already gone from the list, and said to be going.
    expect(one.listed()).toEqual(['app/search'])
    expect(one.state().removing).toBe(1)
    // The beat's look still lists it — its folder is still there.
    one.beat()
    expect(one.listed()).toEqual(['app/search'])
    await one.finish('app/refunds')
    await closing
    one.beat()
    expect(one.listed()).toEqual(['app/search'])
    expect(one.state().removing).toBe(0)
    expect(one.state().notice).toContain('removed app/refunds')
  })

  it('brings back one that could not be removed, saying why', async () => {
    const one = windowWith(['refunds', 'search'])
    const closing = one.agents.closeAgent('app/refunds')
    while (one.asked().length === 0) await new Promise((go) => setImmediate(go))
    expect(one.listed()).toEqual(['app/search'])
    await one.finish('app/refunds', 'its folder is busy')
    await closing
    expect(one.listed().sort()).toEqual(['app/refunds', 'app/search'])
    expect(one.state().removing).toBe(0)
    expect(one.state().notice).toContain('its folder is busy')
    one.beat()
    expect(one.listed().sort()).toEqual(['app/refunds', 'app/search'])
  })

  it('pools separate away requests and checks a waiting row only when its turn comes', async () => {
    const names = Array.from({ length: 5 }, (_, i) => `t${i}`)
    const one = windowWith(names)
    const tasks = names.map((name) => `app/${name}`)
    let checked = 0
    const closing = tasks.map((task, i) =>
      one.agents
        .removeExactly(
          task,
          'device',
          i === 4
            ? async () => {
                checked++
                throw new Error('it has moved on')
              }
            : undefined,
        )
        .catch((err: unknown) => err),
    )

    // Every separate request hides its row now; only four removals run.
    expect(one.listed()).toEqual([])
    expect(one.state().removing).toBe(5)
    while (one.asked().length < 4) await new Promise((go) => setImmediate(go))
    expect(one.asked()).toHaveLength(4)
    expect(checked).toBe(0)

    for (const task of tasks.slice(0, 4)) await one.finish(task)
    const results = await Promise.all(closing)
    expect(one.most()).toBe(4)
    expect(checked).toBe(1)
    expect(one.asked()).not.toContain('app/t4')
    expect(results[4]).toBeInstanceOf(Error)
    expect((results[4] as Error).message).toBe('it has moved on')
    expect(one.listed()).toEqual(['app/t4'])
    expect(one.state().removing).toBe(0)
  })

  it('closes every finished one at once, several at a time, and says which could not go', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `t${i}`)
    const one = windowWith(names)
    const tasks = names.map((name) => `app/${name}`)
    const closing = one.agents.closeDone(closeDonePanel(tasks))
    // All off the list before any has been removed.
    expect(one.listed()).toEqual([])
    expect(one.state().removing).toBe(10)
    expect(one.state().panel).toBeNull()
    // Several at a time, not one after another and not all ten at once.
    while (one.asked().length < 4) await new Promise((go) => setImmediate(go))
    expect(one.asked()).toHaveLength(4)
    for (const task of tasks) {
      await one.finish(task, task === 'app/t3' ? 'git said no' : null)
      one.beat()
      expect(one.listed().filter((each) => each !== 'app/t3')).toEqual([])
    }
    await closing
    expect(one.most()).toBe(4)
    expect(one.listed()).toEqual(['app/t3'])
    expect(one.state().removing).toBe(0)
    expect(one.state().notice).toContain('closed 9 of 10')
    expect(one.state().notice).toContain('t3: git said no')
  })
})
