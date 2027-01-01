import type { KeptWork } from '@tade/core'
import { NotOffered } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialState } from '../../src/model.ts'
import { agentMenuDoors, LISTS_MS } from '../../src/wire/agent-doors.ts'
import type { Wiring } from '../../src/wire/context.ts'

// The window's own doors for an agent's menu, asked by name: a model, an
// account, a harness or a machine is one the machine itself offers, asked
// again at the act, and a name that is the right shape and in no list reaches
// nothing — the workbench is never called with it.

const TASK = 'app/one'
const CAN = { thinkingLevels: ['low', 'high'] } as never

/** A window whose workbench writes down what it was asked, offering one model and one account. */
function windowOf(kept: KeptWork | null = null) {
  const called: string[] = []
  const wire = {
    opts: {
      config: { accounts: { work: { harness: 'pi' }, other: { harness: 'codex' } } },
      client: {
        agentModels: () =>
          Promise.resolve({
            harness: 'pi',
            models: [{ id: 'anthropic/claude-opus-5' }],
            why: null,
          }),
        agentHarness: () => Promise.resolve({ harness: 'pi', account: null, capabilities: CAN }),
        setAgentModel: (_task: string, model: string) => {
          called.push(`model ${model}`)
          return Promise.resolve({ provider: 'anthropic', id: `anthropic/${model}` })
        },
        setAgentThinking: (_task: string, level: string) => {
          called.push(`thinking ${level}`)
          return Promise.resolve({ level })
        },
        setAgentAccount: (req: { account: string | null }) => {
          called.push(`account ${req.account}`)
          return Promise.resolve({
            account: req.account,
            restarted: false,
            carried: true,
            ownName: null,
          })
        },
        raiseBudget: (_task: string, by: number) => {
          called.push(`budget +${by}`)
          return Promise.resolve({ budgetUsd: 20, running: true })
        },
      },
    },
    live: {
      worktreeOf: () => '/work',
      factsOf: () => ({ workspace: 'worktree' }),
      refresh: () => Promise.resolve(),
    },
    draw: () => {},
    note: () => {},
    put: () => {},
    now: () => 0,
    state: initialState(),
  } as unknown as Wiring
  const doors = agentMenuDoors(wire, { removeExactly: () => Promise.resolve(kept) })
  return { doors, called }
}

describe('an agent’s menu doors, asked by name', () => {
  it('says what a removal kept, and where it comes back from', async () => {
    const { doors } = windowOf({ files: 2, commits: 1, bytes: 40 })
    expect(await doors.remove(TASK, 'you')).toContain('bring it back from the to-do list')
  })

  it('switches to a model its harness offers, by its bare name or its whole id', async () => {
    const made = windowOf()
    await made.doors.model(TASK, 'claude-opus-5', 'device 00112233445566aa')
    expect(made.called).toEqual(['model claude-opus-5'])
  })

  it('sets how hard it thinks, at a level its harness has and no other', async () => {
    const made = windowOf()
    const by = 'device 00112233445566aa'
    expect(await made.doors.thinking(TASK, 'high', by)).toBe('high')
    await expect(made.doors.thinking(TASK, 'max', by)).rejects.toBeInstanceOf(NotOffered)
    expect(made.called).toEqual(['thinking high'])
  })

  it('refuses a model or an account the machine does not offer, calling nothing', async () => {
    const made = windowOf()
    const by = 'device 00112233445566aa'
    await expect(made.doors.model(TASK, 'gpt-9', by)).rejects.toBeInstanceOf(NotOffered)
    // Another harness's account is no account of this agent's.
    await expect(made.doors.account(TASK, 'other', by)).rejects.toBeInstanceOf(NotOffered)
    await expect(made.doors.account(TASK, 'nobody', by)).rejects.toBeInstanceOf(NotOffered)
    expect(made.called).toEqual([])
  })

  it('moves to an account of its own harness, or back to its own sign-in', async () => {
    const made = windowOf()
    await made.doors.account(TASK, 'work', 'device 00112233445566aa')
    await made.doors.account(TASK, '', 'device 00112233445566aa')
    expect(made.called).toEqual(['account work', 'account null'])
  })

  it('raises its budget by the one step, saying what it may spend now', async () => {
    const made = windowOf()
    const said = await made.doors.budget(TASK, 'device 00112233445566aa')
    expect(said).toBe('may spend $20.00 in all, its running agent from its next call')
    expect(made.called).toEqual(['budget +10'])
  })
})

describe('an agent’s menu, asked while its lists are slow', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A window with one agent, not running, whose sign-ins are never answered. */
  function slowAccounts() {
    const wire = {
      opts: {
        config: { accounts: {} },
        client: {
          lane: () => null,
          // Not known, so it offers what the window's row does before it knows.
          agentHarness: () => Promise.reject(new Error('not asked here')),
          // A harness asked who it is signed in as that never says.
          accounts: () => new Promise(() => {}),
          // Not boxed: nothing holds it to a budget.
          budgetOf: () => Promise.resolve(null),
        },
      },
      live: {
        factsOf: () => ({}),
        queueFacts: () => ({ finished: new Map() }),
        changes: () => [],
        vitals: () => null,
      },
      note: () => {},
      state: initialState(),
    } as unknown as Wiring
    return agentMenuDoors(wire, { removeExactly: () => Promise.resolve(null) })
  }

  it('answers with every item by its own deadline, saying on the account item why it has no list', async () => {
    vi.useFakeTimers()
    let answered: Awaited<ReturnType<ReturnType<typeof slowAccounts>['menu']>> | undefined
    void slowAccounts()
      .menu(TASK)
      .then((menu) => {
        answered = menu
      })
    await vi.advanceTimersByTimeAsync(LISTS_MS - 1)
    expect(answered).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    const ids = (answered?.items ?? []).map((one) => one.id)
    for (const id of [
      'open',
      'start',
      'rename',
      'model',
      'thinking',
      'account',
      'park',
      'remove',
    ]) {
      expect(ids, id).toContain(id)
    }
    const account = answered?.items.find((one) => one.id === 'account')
    expect(account?.act).toMatchObject({ why: 'the accounts could not be read now' })
  })
})

describe('the models an agent of a linked project is offered', () => {
  it('are its project’s links by account, and only its own account’s can be chosen', async () => {
    const ID = 'claude-code/claude-opus-5-6'
    const one = (account: string, use: string, here: boolean) => ({
      id: ID,
      provider: 'claude-code',
      name: 'Claude Opus 5.6',
      link: { account, use, here, ...(here ? {} : { off: 'on another account' }) },
    })
    const wire = {
      opts: {
        config: { accounts: {} },
        client: {
          scope: null,
          lane: () => ({ id: `${TASK}/agent`, alive: true }),
          agentHarness: () => Promise.reject(new Error('not asked here')),
          accounts: () => Promise.resolve([]),
          budgetOf: () => Promise.resolve(null),
          agentModels: () =>
            Promise.resolve({
              harness: 'durable',
              linked: true,
              why: null,
              models: [one('bluefin-team', 'heavy', true), one('bluefin-pro', 'normal', false)],
            }),
        },
      },
      live: {
        factsOf: () => ({}),
        queueFacts: () => ({ finished: new Map() }),
        changes: () => [],
        vitals: () => ({ model: ID }),
      },
      note: () => {},
      state: initialState(),
    } as unknown as Wiring
    const menu = await agentMenuDoors(wire, { removeExactly: () => Promise.resolve(null) }).menu(
      TASK,
    )
    const act = menu?.items.find((item) => item.id === 'model')?.act
    if (act?.kind !== 'choose') throw new Error('no list of models')
    expect(act.choices.map(({ id, group, current, off }) => [id, group, current, off])).toEqual([
      [ID, 'bluefin-team', true, null],
      [`${ID}@bluefin-pro`, 'bluefin-pro', false, 'on another account'],
    ])
    expect(act.choices[0]?.note).toContain('heavy')
  })
})
