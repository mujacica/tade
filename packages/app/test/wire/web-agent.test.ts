import { Moved, NotThere, noFacts, type TaskFacts, taskRev } from '@tade/web'
import { describe, expect, it } from 'vitest'
import type { AgentMenuDoors } from '../../src/wire/agent-doors.ts'
import type { ActingDeps } from '../../src/wire/web-acting.ts'
import { agentActing } from '../../src/wire/web-agent.ts'

// The window's end of the rest of an agent's menu from away: each verb reaches
// the door a press on the window's row goes through, with the device as who
// asked, and re-reads what it assumes at the act — the lane, the count of
// starts — so a press from a screen that has moved does nothing.

const TASK = 'app/one'
const DEVICE = { how: 'remote' as const, device: '00112233445566aa' }

/** A window holding one task, its lane as `lane` says, and doors that write down every call. */
function windowOf(lane: 'none' | 'running' | 'stopped', starts = 1, queue = '') {
  const calls: { door: string; args: unknown[] }[] = []
  let alive = lane === 'running'
  let facts: TaskFacts = { ...noFacts(), lane, starts, queue, agents: lane === 'none' ? 0 : 1 }
  const door =
    (name: string, answer: unknown) =>
    (...args: unknown[]) => {
      calls.push({ door: name, args })
      return Promise.resolve(answer)
    }
  const menus: AgentMenuDoors = {
    remove: door('remove', 'Removed.') as AgentMenuDoors['remove'],
    rename: door('rename', 'the migration') as AgentMenuDoors['rename'],
    model: door('model', 'anthropic/claude-opus-5') as AgentMenuDoors['model'],
    thinking: door('thinking', 'high') as AgentMenuDoors['thinking'],
    account: door('account', 'runs as work') as AgentMenuDoors['account'],
    budget: door('budget', 'may spend $20.00 in all') as AgentMenuDoors['budget'],
    calls: door('calls', 'may make 800 model calls in all') as AgentMenuDoors['calls'],
    fresh: door('fresh', 'started in a fresh conversation') as AgentMenuDoors['fresh'],
    menu: () => Promise.resolve(null),
  }
  const deps = {
    seen: (task: string) => (task === TASK ? facts : null),
    tade: {
      lanes: () => (lane === 'none' && !alive ? [] : [{ id: `${TASK}/agent`, alive }]),
      events: () =>
        Promise.resolve(Array.from({ length: starts + (alive && lane !== 'running' ? 1 : 0) })),
    },
    lifecycle: {
      agents: () => ({
        stopExactly: door('stop', undefined),
        reopenExactly: (task: string, by: string) => {
          calls.push({ door: 'start', args: [task, by] })
          alive = true
          return Promise.resolve('opened' as const)
        },
      }),
    },
    menus: () => menus,
  } as unknown as ActingDeps & { menus: () => AgentMenuDoors }
  return {
    acting: agentActing(deps),
    calls,
    menus,
    was: taskRev(facts),
    move: (over: Partial<TaskFacts>) => {
      facts = { ...facts, ...over }
    },
  }
}

describe('each verb of an agent’s menu, at the window', () => {
  it('reaches its own door with the device as who asked', async () => {
    const cases = [
      ['rename', { title: 'the migration' }, ['the migration']],
      ['model', { model: 'claude-opus-5' }, ['claude-opus-5']],
      ['thinking', { level: 'high' }, ['high']],
      ['account', { account: 'work' }, ['work']],
      ['budget', {}, []],
    ] as const
    for (const [verb, call, args] of cases) {
      const made = windowOf('running')
      const said = await (
        made.acting[verb] as (call: unknown, from: typeof DEVICE) => Promise<{ did: boolean }>
      )({ task: TASK, was: made.was, ...call }, DEVICE)
      expect(said.did, verb).toBe(true)
      expect(made.calls, verb).toEqual([
        { door: verb, args: [TASK, ...args, 'device 00112233445566aa'] },
      ])
    }
  })

  it('raises its call cap through its own door, never its budget, when the device asks for calls', async () => {
    const made = windowOf('running')
    const said = await made.acting.budget({ task: TASK, was: made.was, calls: true }, DEVICE)
    expect(said.said).toBe('it may make 800 model calls in all')
    expect(made.calls).toEqual([{ door: 'calls', args: [TASK, 'device 00112233445566aa'] }])
  })

  it('starts it fresh through its own door, running or not: a stuck agent may still be running', async () => {
    for (const lane of ['running', 'stopped'] as const) {
      const made = windowOf(lane)
      const said = await made.acting.start({ task: TASK, was: made.was, fresh: true }, DEVICE)
      expect(said.did, lane).toBe(true)
      expect(made.calls, lane).toEqual([{ door: 'fresh', args: [TASK, 'device 00112233445566aa'] }])
    }
  })

  it.each([false, true])(
    'removes through the right door (queued: %s) and reports the task gone',
    async (queued) => {
      const made = queued ? windowOf('none', 0, 'ready') : windowOf('running')
      await expect(
        made.acting.remove({ task: TASK, was: made.was, confirm: true }, DEVICE),
      ).resolves.toEqual({ did: true, rev: 'gone', said: 'Removed.' })
      expect(made.calls).toEqual([
        {
          door: 'remove',
          args: queued
            ? [TASK, 'device 00112233445566aa', true]
            : [TASK, 'device 00112233445566aa', false, expect.any(Function)],
        },
      ])
    },
  )

  it('checks the revision again when the removal door reaches its pooled turn', async () => {
    for (const moved of [false, true]) {
      const made = windowOf('stopped')
      made.menus.remove = async (...args: unknown[]) => {
        if (moved) made.move({ lane: 'running' })
        await (args[3] as () => void | Promise<void>)()
        return 'Removed.'
      }
      const said = await made.acting.remove({ task: TASK, was: made.was, confirm: true }, DEVICE)
      expect(said.did, `moved: ${moved}`).toBe(!moved)
      if (moved) expect(said.said).toContain(`${TASK} has moved on since that screen was drawn`)
    }
  })

  it('answers a failed removal with its reason and the row still there', async () => {
    const made = windowOf('stopped')
    // Any failure of the window's own door; one about git would be a failure git never gave.
    made.menus.remove = () => Promise.reject(new Error('the agent host did not answer'))
    await expect(
      made.acting.remove({ task: TASK, was: made.was, confirm: true }, DEVICE),
    ).resolves.toEqual({
      did: false,
      rev: made.was,
      said: `could not remove ${TASK}: the agent host did not answer`,
    })
  })

  it('refuses to remove on the previous revision and reports the current one', async () => {
    const before = windowOf('stopped')
    const made = windowOf('running', 2)
    await expect(
      made.acting.remove({ task: TASK, was: before.was, confirm: true }, DEVICE),
    ).rejects.toMatchObject({ name: 'Moved', rev: made.was })
    expect(made.calls).toEqual([])
  })

  it('starts one that never ran, and one that stopped, saying nothing to either', async () => {
    for (const lane of ['none', 'stopped'] as const) {
      const made = windowOf(lane)
      const said = await made.acting.start({ task: TASK, was: made.was }, DEVICE)
      expect(said.did, lane).toBe(true)
      expect(said.said, lane).toContain('nothing said to it')
      expect(made.calls).toEqual([{ door: 'start', args: [TASK, 'device 00112233445566aa'] }])
    }
  })

  it('refuses a start where its agent is running, and reaches no door', async () => {
    const made = windowOf('running')
    await expect(made.acting.start({ task: TASK, was: made.was }, DEVICE)).rejects.toBeInstanceOf(
      Moved,
    )
    expect(made.calls).toEqual([])
  })

  it('refuses a model and a level where nothing is running', async () => {
    for (const [verb, call] of [
      ['model', { model: 'claude-opus-5' }],
      ['thinking', { level: 'high' }],
    ] as const) {
      const made = windowOf('stopped')
      await expect(
        (made.acting[verb] as (call: unknown, from: typeof DEVICE) => Promise<unknown>)(
          { task: TASK, was: made.was, ...call },
          DEVICE,
        ),
        verb,
      ).rejects.toBeInstanceOf(Moved)
      expect(made.calls, verb).toEqual([])
    }
  })

  it('refuses a screen that has moved, and a task it does not have', async () => {
    const made = windowOf('running')
    await expect(
      made.acting.rename({ task: TASK, was: 'p0.old', title: 'x' }, DEVICE),
    ).rejects.toBeInstanceOf(Moved)
    await expect(
      made.acting.rename({ task: 'app/nobody', was: made.was, title: 'x' }, DEVICE),
    ).rejects.toBeInstanceOf(NotThere)
    expect(made.calls).toEqual([])
  })

  it('runs one act per task at a time', async () => {
    const made = windowOf('running')
    const first = made.acting.rename({ task: TASK, was: made.was, title: 'one' }, DEVICE)
    const second = made.acting.rename({ task: TASK, was: made.was, title: 'two' }, DEVICE)
    await expect(second).rejects.toBeInstanceOf(Moved)
    await first
    expect(made.calls).toHaveLength(1)
  })
})
