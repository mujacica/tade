import { describe, expect, it } from 'vitest'
import { ExtensionHost } from '../src/host.ts'
import type { Caller, ExtensionWorkbench, TadeExtension, ToolContext } from '../src/port.ts'
import { object, string } from '../src/schema.ts'
import { NO_SUCH_PROJECT, NO_SUCH_TASK, windowIn } from '../src/scope.ts'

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

describe('a command left running', () => {
  it('is for a task of the agent’s own project alone', async () => {
    const started: string[] = []
    const inner = {
      ...window,
      startJob: async (task: string) => {
        started.push(task)
        return { id: 'j-000001' }
      },
      stopJob: async () => true,
    }
    const held = windowIn('shop', inner)
    const job = { what: 'Rendering', command: 'true', cwd: '/src/shop' }
    expect(await held.startJob?.('shop/a', job)).toEqual({ id: 'j-000001' })
    expect(await held.stopJob?.('shop/a')).toBe(true)
    await expect(held.startJob?.('ledger/b', job)).rejects.toThrow(NO_SUCH_TASK)
    await expect(held.stopJob?.('ledger/b')).rejects.toThrow(NO_SUCH_TASK)
    expect(started).toEqual(['shop/a'])
    // A window that holds no jobs offers none.
    expect(windowIn('shop', window).startJob).toBeUndefined()
  })
})

describe('what a call knows of links', () => {
  async function linked(projects: Record<string, { root: string; links?: object[] }>) {
    let had: ToolContext['linked']
    const asking: TadeExtension = {
      name: 'asking',
      title: 'Asking',
      description: 'Says what it knows.',
      tools: [
        {
          name: 'asking_links',
          description: 'What it knows.',
          parameters: object({}),
          for: ['agent', 'orchestrator'],
          run: async (_input, ctx) => {
            had = ctx.linked
            return { text: 'asked' }
          },
        },
      ],
    }
    const host = await ExtensionHost.load({
      builtin: [asking],
      config: { extensions: {}, projects },
      home: '/home',
      env: {},
    })
    await host.call('asking_links', {}, { caller: byAgent })
    const agents = had
    await host.call('asking_links', {}, { caller: { kind: 'orchestrator' } })
    expect(had).toBeUndefined()
    return agents
  }

  it('is nothing where nobody has any, and otherwise whose it may be told of', async () => {
    const [shop, ledger] = [{ root: '/src/shop' }, { root: '/src/ledger' }]
    const links = [{ account: 'northwind' }]
    expect(await linked({ shop, ledger })).toBeUndefined()
    const own = await linked({ shop: { ...shop, links }, ledger })
    expect([own?.own, own?.knows('shop'), own?.knows('ledger')]).toEqual([true, true, false])
    expect(own?.connection('notion')).toBe(false)
    const other = await linked({ shop, ledger: { ...ledger, links } })
    expect([other?.own, other?.knows('ledger')]).toEqual([false, false])
    expect(other?.connection('notion')).toBe(true)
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

describe('whose sign-in a tool is told', () => {
  const asked: object[] = []
  const signing: TadeExtension = {
    name: 'signing',
    title: 'Signing',
    description: 'Acts as whoever asked.',
    connections: () => ['Tickets'],
    tools: [
      {
        name: 'signing_as',
        description: 'Who it is.',
        parameters: object({ about: string('whose') }),
        for: ['agent', 'orchestrator'],
        run: async (input, ctx) => {
          const [kind, name] = String(input.about ?? '').split(':')
          const as = await ctx.tade?.signIn?.(kind && name ? { [kind]: name } : {})
          return { text: String(as?.account) }
        },
      },
    ],
  }
  const signed: ExtensionWorkbench = {
    ...window,
    signIn: async (about) => {
      asked.push(about)
      return { account: 'team', folder: '/team' }
    },
  }
  const as = async (caller: Caller, about = '') => {
    const host = await ExtensionHost.load({
      builtin: [signing],
      config: { extensions: {}, projects: { shop: { root: '/src/shop' } } },
      home: '/home',
      env: {},
    })
    expect(host.connections()).toEqual(['Tickets'])
    asked.length = 0
    return (await host.call('signing_as', { about }, { caller, tade: signed })).text
  }

  it('is its own project’s for an agent, and never the orchestrator’s', async () => {
    expect(await as(byAgent)).toBe('team')
    expect(asked).toEqual([{ project: 'shop' }])
    await as(byAgent, 'task:shop/a')
    expect(asked).toEqual([{ project: 'shop', task: 'shop/a' }])
    await expect(as(byAgent, 'task:ledger/b')).rejects.toThrow(NO_SUCH_TASK)
    await expect(as(byAgent, 'project:ledger')).rejects.toThrow(NO_SUCH_PROJECT)
    await as({ kind: 'orchestrator' })
    expect(asked).toEqual([{}])
  })
})
