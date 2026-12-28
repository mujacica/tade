import { describe, expect, it } from 'vitest'
import { ExtensionHost } from '../src/host.ts'
import type { Caller, ExtensionWorkbench, TadeExtension, ToolContext } from '../src/port.ts'
import { object, string } from '../src/schema.ts'
import { NO_SUCH_PROJECT, NO_SUCH_TASK } from '../src/scope.ts'

// What the host hands a tool of the projects, by who called it: an agent its
// own project and nothing that says there is another, everybody else all of them.

const seen = (ctx: ToolContext) => ({
  projects: ctx.projects.map((one) => one.name),
  lanes: ctx.tade?.lanes().map((one) => one.task),
  agents: ctx.tade?.agents().map((one) => one.task),
  wrote: [...(ctx.tade?.wrote?.().keys() ?? [])],
})

const looking: TadeExtension = {
  name: 'looking',
  title: 'Looking',
  description: 'Says what it was handed.',
  tools: [
    {
      name: 'looking_round',
      description: 'What there is.',
      parameters: object({ project: string('which'), task: string('whose') }),
      for: ['orchestrator', 'agent'],
      run: async (_input, ctx) => ({ text: 'looked', data: seen(ctx) }),
    },
    {
      name: 'looking_named',
      description: 'A project by a name of its own.',
      parameters: object({ called: string('which') }),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => ({ text: ctx.project(String(input.called ?? '')).root }),
    },
    {
      name: 'looking_start',
      description: 'Starts work.',
      parameters: object({ into: string('which') }, ['into']),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const made = await ctx.tade?.startAgent({
          project: String(input.into),
          title: 'x',
          prompt: 'x',
        })
        return { text: made?.task ?? '' }
      },
    },
  ],
}

const lane = (task: string) => ({ id: `${task}/agent`, task, kind: 'agent', pid: 1, alive: true })
const agent = (task: string) => ({
  task,
  project: task.split('/')[0] ?? '',
  startedAt: 0,
  turn: 'idle' as const,
  did: [],
  ends: [],
})
const window: ExtensionWorkbench = {
  pid: 1,
  lanes: () => [lane('shop/a'), lane('ledger/b')],
  agents: () => [agent('shop/a'), agent('ledger/b')],
  wrote: () =>
    new Map([
      ['shop/a', []],
      ['ledger/b', []],
    ]),
  startAgent: async (request) => ({ task: `${request.project}/x`, worktree: '/w' }),
}

const byAgent: Caller = { kind: 'agent', task: 'shop/a', project: 'shop', cwd: '/src/shop' }

async function call(name: string, input: Record<string, unknown>, caller: Caller) {
  const host = await ExtensionHost.load({
    builtin: [looking],
    config: {
      extensions: {},
      projects: { shop: { root: '/src/shop' }, ledger: { root: '/src/ledger' } },
    },
    home: '/home',
    env: {},
  })
  return host.call(name, input, { caller, tade: window })
}

describe('what an agent’s call is handed', () => {
  it('is its own project, and a window with that project’s work in it', async () => {
    expect((await call('looking_round', {}, byAgent)).data).toEqual({
      projects: ['shop'],
      lanes: ['shop/a'],
      agents: ['shop/a'],
      wrote: ['shop/a'],
    })
  })

  it('refuses another project in the words of one that is not there', async () => {
    for (const project of ['ledger', 'nowhere']) {
      await expect(call('looking_round', { project }, byAgent)).rejects.toThrow(
        new Error(NO_SUCH_PROJECT),
      )
      await expect(call('looking_named', { called: project }, byAgent)).rejects.toThrow(
        new Error(NO_SUCH_PROJECT),
      )
      await expect(call('looking_start', { into: project }, byAgent)).rejects.toThrow(
        new Error(NO_SUCH_PROJECT),
      )
    }
    for (const task of ['ledger/b', 'nowhere/b']) {
      await expect(call('looking_round', { task }, byAgent)).rejects.toThrow(
        new Error(NO_SUCH_TASK),
      )
    }
  })

  it('takes its own project and tasks, by name or unsaid', async () => {
    await call('looking_round', { project: 'shop', task: 'shop/other' }, byAgent)
    expect((await call('looking_named', {}, byAgent)).text).toBe('/src/shop')
    expect((await call('looking_start', { into: 'shop' }, byAgent)).text).toBe('shop/x')
  })
})

describe('what everybody else’s call is handed', () => {
  it.each<[string, Caller]>([
    ['the orchestrator', { kind: 'orchestrator' }],
    ['a person', { kind: 'you' }],
    ['a person’s button on a task', { ...byAgent, pressed: true }],
  ])('is every project, for %s', async (_who, caller) => {
    const both = ['shop/a', 'ledger/b']
    expect((await call('looking_round', { project: 'ledger' }, caller)).data).toEqual({
      projects: ['shop', 'ledger'],
      lanes: both,
      agents: both,
      wrote: both,
    })
    expect((await call('looking_named', { called: 'ledger' }, caller)).text).toBe('/src/ledger')
    expect((await call('looking_start', { into: 'ledger' }, caller)).text).toBe('ledger/x')
  })
})
