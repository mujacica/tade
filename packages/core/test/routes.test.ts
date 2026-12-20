import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { accountFor, sizeAccount } from '../src/project.ts'
import {
  catalogModelLevels,
  clearedByHarness,
  fallbackIn,
  levelsForModel,
  modelChosen,
  orchestratorRoute,
  ownProviderMoved,
  providerBeside,
  providerInDoubt,
  resolveRoute,
  roleOfTask,
  routeIn,
  startingModel,
  UnknownRouteError,
} from '../src/routes.ts'

const config = (yaml: Record<string, unknown>) => ConfigSchema.parse(yaml)

const routed = config({
  workers: {
    default: 'cheap',
    routes: {
      cheap: { provider: 'openrouter', model: 'deepseek/deepseek-v3' },
      subscription: { provider: 'anthropic', model: 'claude-opus-5' },
      local: { provider: 'ollama', model: 'qwen2.5-coder', thinking: 'low' as const },
    },
  },
  projects: {
    checkout: { root: '~/src/checkout', worker: 'subscription' },
    search: { root: '~/src/search' },
  },
})

describe('resolveRoute', () => {
  it('falls back to the configured default', () => {
    expect(resolveRoute(routed)).toMatchObject({ name: 'cheap', provider: 'openrouter' })
  })

  it('prefers the project route over the default', () => {
    expect(resolveRoute(routed, { project: 'checkout' })).toMatchObject({
      name: 'subscription',
      model: 'claude-opus-5',
    })
  })

  it('uses the default for a project that names no route', () => {
    expect(resolveRoute(routed, { project: 'search' }).name).toBe('cheap')
  })

  it('an explicit override beats everything', () => {
    expect(resolveRoute(routed, { project: 'checkout', route: 'local' })).toMatchObject({
      name: 'local',
      model: 'qwen2.5-coder',
    })
  })

  it('carries the harness and how hard it thinks through', () => {
    expect(resolveRoute(routed, { route: 'local' })).toMatchObject({
      harness: 'durable',
      thinking: 'low',
    })
    expect(resolveRoute(routed, { route: 'cheap' }).thinking).toBeUndefined()
  })

  it('uses the only route there is, whatever it is named', () => {
    const single = config({ workers: { routes: { solo: { model: 'x' } } } })
    expect(resolveRoute(single).name).toBe('solo')
  })

  it('an empty config resolves to the built-in default route', () => {
    expect(resolveRoute(config({}))).toMatchObject({ name: 'default', harness: 'durable' })
  })

  it('runs a step on its role’s route, under the project’s own and over the default', () => {
    const roled = config({
      ...routed,
      workers: { ...routed.workers, roles: { act: 'subscription', plan: 'local' } },
    })
    expect(resolveRoute(roled, { project: 'search', role: 'act' }).name).toBe('subscription')
    expect(resolveRoute(roled, { project: 'search', role: 'plan' }).name).toBe('local')
    // A project that names its route keeps it, whatever the step.
    expect(resolveRoute(roled, { project: 'checkout', role: 'plan' }).name).toBe('subscription')
    // No role asked is the default, as it always was.
    expect(resolveRoute(roled, { project: 'search' }).name).toBe('cheap')
  })

  it.each([
    {
      name: 'an explicit route beats the project, size and role',
      query: { route: 'local', project: 'checkout', size: 'small', role: 'act' },
      want: 'local',
    },
    {
      name: 'the project route beats the size and role',
      query: { project: 'checkout', size: 'small', role: 'act' },
      want: 'subscription',
    },
    {
      name: 'the project route beats where the work came from',
      query: { project: 'checkout', source: 'slack', size: 'small', role: 'act' },
      want: 'subscription',
    },
    {
      name: 'where the work came from beats its size and its role',
      query: { project: 'search', source: 'slack', size: 'small', role: 'act' },
      want: 'cheap',
    },
    {
      name: 'a source with no route of its own is by kind of work',
      query: { project: 'search', source: 'linear', role: 'act' },
      want: 'subscription',
    },
    {
      name: 'the size route beats the role',
      query: { project: 'search', size: 'small', role: 'act' },
      want: 'local',
    },
    {
      name: 'the role route beats the default where no size is set',
      query: { project: 'search', role: 'act' },
      want: 'subscription',
    },
    {
      name: 'the default answers where nothing narrower names a route',
      query: { project: 'search', size: 'medium' },
      want: 'cheap',
    },
  ] as const)('resolution order: $name', ({ query, want }) => {
    const sized = config({
      ...routed,
      workers: {
        ...routed.workers,
        roles: { act: 'subscription', plan: 'local' },
        sizes: { small: 'local' },
        sources: { slack: 'cheap' },
      },
    })
    expect(resolveRoute(sized, query).name).toBe(want)
  })

  it('runs research and answers on routes of their own, each on the role it was before where it names none', () => {
    const before = config({
      ...routed,
      workers: { ...routed.workers, roles: { act: 'subscription', plan: 'local' } },
    })
    // An unchanged config runs exactly as it did: research as a plan, an answer as a change.
    expect(resolveRoute(before, { project: 'search', role: 'research' }).name).toBe('local')
    expect(resolveRoute(before, { project: 'search', role: 'answer' }).name).toBe('subscription')
    const own = config({
      ...routed,
      workers: {
        ...routed.workers,
        roles: { act: 'subscription', plan: 'local', research: 'subscription', answer: 'cheap' },
      },
    })
    expect(resolveRoute(own, { project: 'search', role: 'research' }).name).toBe('subscription')
    expect(resolveRoute(own, { project: 'search', role: 'answer' }).name).toBe('cheap')
  })

  it('reads a task’s role off what it is: research, a document, an answer, or a change', () => {
    expect(roleOfTask(undefined, 'research')).toBe('research')
    expect(roleOfTask(undefined, 'investigate')).toBe('research')
    // Research written up is still research.
    expect(roleOfTask('notes.md', 'research')).toBe('research')
    expect(roleOfTask('plan.md', 'change')).toBe('plan')
    expect(roleOfTask(undefined, 'answer')).toBe('answer')
    expect(roleOfTask(undefined, 'change')).toBe('act')
    expect(roleOfTask(undefined, undefined)).toBe('act')
  })

  it('refuses a role that names a route there is not', () => {
    const parsed = ConfigSchema.safeParse({
      workers: { routes: { cheap: {} }, default: 'cheap', roles: { act: 'gone' } },
    })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues[0]?.path).toEqual(['workers', 'roles', 'act'])
    expect(ConfigSchema.safeParse({ workers: { roles: { review: 'default' } } }).success).toBe(
      false,
    )
    expect(ConfigSchema.safeParse({ workers: { sizes: { tiny: 'default' } } }).success).toBe(false)
  })

  it('takes a model for a size, on the route the task would run on without one', () => {
    const sized = config({
      ...routed,
      workers: {
        ...routed.workers,
        roles: { plan: 'local' },
        sizes: { small: 'openrouter/mistralai/mistral-5-flash', large: 'subscription' },
      },
    })
    // The model, on the default route, with the route's kept provider not handed beside it.
    const small = resolveRoute(sized, { project: 'search', size: 'small', role: 'act' })
    expect(small).toMatchObject({ name: 'cheap', model: 'openrouter/mistralai/mistral-5-flash' })
    expect(small.provider).toBeUndefined()
    // On the role's route where the role names one, keeping its thinking.
    expect(resolveRoute(sized, { size: 'small', role: 'plan' })).toMatchObject({
      name: 'local',
      model: 'openrouter/mistralai/mistral-5-flash',
      thinking: 'low',
    })
    // A route's name still names the route, as a config written before did.
    expect(resolveRoute(sized, { size: 'large' })).toMatchObject({
      name: 'subscription',
      model: 'claude-opus-5',
    })
    // A project's own route stays ahead of the size's model.
    expect(resolveRoute(sized, { project: 'checkout', size: 'small' })).toMatchObject({
      name: 'subscription',
      model: 'claude-opus-5',
    })
    expect(resolveRoute(sized, { size: 'medium' }).model).toBe('deepseek/deepseek-v3')
  })

  it('resolves per-size model, thinking, provider and account with fallbacks, keeping large on the Anthropic sign-in', () => {
    const sized = config({
      accounts: { work: { harness: 'durable' } },
      workers: {
        accounts: { durable: 'work' },
        routes: {
          default: {
            harness: 'durable',
            model: 'claude-code/claude-opus-5-5',
            thinking: 'high',
          },
          plan: {
            harness: 'durable',
            model: 'claude-code/claude-sonnet-5',
          },
        },
        roles: { plan: 'plan' },
        sizes: {
          small: {
            model: 'openrouter/openai/gpt-6.2-sol',
            thinking: 'medium',
            provider: 'openrouter',
            account: 'default',
          },
          medium: 'openrouter/google/gemini-4-neon',
          // large unset: falls back to default route (Opus 5.5, high) and harness account
        },
      },
    })
    // All four fields set on small: OpenRouter model/provider, medium thinking, own sign-in.
    const small = resolveRoute(sized, { size: 'small', role: 'act' })
    expect(small).toMatchObject({
      name: 'default',
      model: 'openrouter/openai/gpt-6.2-sol',
      provider: 'openrouter',
      thinking: 'medium',
      account: 'default',
    })
    expect(accountFor(sized, null, 'durable', small.account)).toBeNull()
    expect(sizeAccount(sized, 'small', 'durable')).toBeNull()
    // String form on medium: provider comes from model name (unset), thinking falls back
    // to default route's high even when role route sets none, account falls back to harness row.
    const medium = resolveRoute(sized, { size: 'medium', role: 'plan' })
    expect(medium).toMatchObject({
      name: 'plan',
      model: 'openrouter/google/gemini-4-neon',
      thinking: 'high',
    })
    expect(medium.provider).toBeUndefined()
    expect(medium.account).toBeUndefined()
    expect(accountFor(sized, null, 'durable', medium.account)).toBe('work')
    expect(sizeAccount(sized, 'medium', 'durable')).toBeUndefined()
    // Unset large: stays on the default route (Opus 5.5, high) and harness account.
    const large = resolveRoute(sized, { size: 'large', role: 'act' })
    expect(large).toMatchObject({
      name: 'default',
      model: 'claude-code/claude-opus-5-5',
      thinking: 'high',
    })
    expect(large.account).toBeUndefined()
    // Size with only thinking and account set keeps the default route's model (Anthropic Opus).
    const largeTuned = config({
      accounts: { work: { harness: 'durable' } },
      workers: {
        routes: {
          default: {
            harness: 'durable',
            model: 'claude-code/claude-opus-5-5',
            thinking: 'high',
          },
        },
        sizes: {
          small: 'openrouter/openai/gpt-6.2-sol',
          large: { thinking: 'xhigh', account: 'work' },
        },
      },
    })
    const smallOpenRouter = resolveRoute(largeTuned, { size: 'small' })
    const largeAnthropic = resolveRoute(largeTuned, { size: 'large' })
    expect(smallOpenRouter).toMatchObject({
      model: 'openrouter/openai/gpt-6.2-sol',
      thinking: 'high',
    })
    expect(largeAnthropic).toMatchObject({
      model: 'claude-code/claude-opus-5-5',
      thinking: 'xhigh',
      account: 'work',
    })
    expect(accountFor(largeTuned, null, 'durable', largeAnthropic.account)).toBe('work')
    expect(accountFor(largeTuned, null, 'durable', smallOpenRouter.account)).toBeNull()
  })

  it('clears a disagreeing provider beside a size’s model, and reads catalog thinking levels per model', () => {
    const withProvider = config({
      workers: {
        sizes: { small: { model: 'openai/gpt-6.2-sol', provider: 'openrouter' } },
      },
    })
    expect(
      providerBeside(withProvider, 'workers.sizes.small.model', 'anthropic/claude-opus-5-5'),
    ).toEqual({ path: 'workers.sizes.small.provider', provider: 'openrouter' })
    expect(
      providerBeside(withProvider, 'workers.sizes.small.model', 'openrouter/google/gemini-4-neon'),
    ).toBeNull()
    const catalog = {
      'openrouter/google/gemini-4-neon': ['low', 'medium', 'high', 'xhigh'] as const,
      'claude-code/claude-opus-5-5': ['low', 'medium', 'high', 'xhigh', 'max'] as const,
    }
    expect(levelsForModel('openrouter/google/gemini-4-neon', undefined, ['high'], catalog)).toEqual(
      ['low', 'medium', 'high', 'xhigh'],
    )
    expect(levelsForModel('google/gemini-4-neon', 'openrouter', ['high'], catalog)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ])
    expect(catalogModelLevels('claude-opus-5-5', undefined, catalog)).toEqual({
      id: 'claude-code/claude-opus-5-5',
      levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    })
    expect(levelsForModel('unknown/model', undefined, ['off', 'high'], catalog)).toEqual([
      'off',
      'high',
    ])
  })

  it('throws a named error for an unknown override', () => {
    expect(() => resolveRoute(routed, { route: 'nope' })).toThrow(UnknownRouteError)
    expect(() => resolveRoute(routed, { route: 'nope' })).toThrow(/cheap, subscription, local/)
  })
})

describe('routeIn', () => {
  const config = ConfigSchema.parse({
    workers: {
      routes: {
        default: {
          harness: 'durable',
          provider: 'openrouter',
          model: 'anthropic/claude-opus-5',
          thinking: 'high',
          harnesses: { durable: { model: 'sonnet', thinking: 'max' } },
        },
      },
    },
  })
  const route = resolveRoute(config)

  it("is the route's own model in the route's own harness", () => {
    expect(routeIn(route, 'durable')).toEqual({
      provider: 'openrouter',
      model: 'anthropic/claude-opus-5',
      thinking: 'high',
    })
  })

  it('is nothing for a harness nobody chose for, so it starts on its own default', () => {
    // One harness is left, so another is only ever one a record names from before.
    const bare = resolveRoute(ConfigSchema.parse({}))
    expect(routeIn(bare, 'claude-code')).toEqual({})
  })

  it('refuses a harness that does not exist, as a typo would be', () => {
    expect(() =>
      ConfigSchema.parse({ workers: { routes: { default: { harnesses: { nope: {} } } } } }),
    ).toThrow()
  })
})

describe('modelChosen', () => {
  it('splits a provider off the front, and leaves a bare name as the model', () => {
    expect(modelChosen('openrouter/anthropic/claude-opus-4.5')).toEqual({
      provider: 'openrouter',
      model: 'anthropic/claude-opus-4.5',
    })
    // The bug this exists to stop: one of the two writers took the first
    // segment as the provider whatever it was, so a bare name put *itself* in
    // `provider` and left `model` empty — a route pointing at a provider
    // nobody can pay, with no model on it.
    expect(modelChosen('claude-opus-5')).toEqual({ provider: undefined, model: 'claude-opus-5' })
  })

  it('is both keys unset for nothing at all, which is the harness deciding', () => {
    for (const said of ['', '   ']) {
      expect(modelChosen(said)).toEqual({ provider: undefined, model: undefined })
    }
  })
})

describe('fallbackIn', () => {
  const withFallback = resolveRoute(
    config({
      workers: {
        routes: {
          default: {
            harness: 'durable',
            model: 'anthropic/claude-opus-5',
            fallback: 'openrouter/anthropic/claude-haiku-4.5',
            harnesses: { durable: { fallback: 'claude-haiku-4.5' } },
          },
        },
      },
    }),
  )

  it("is the route's own fallback in the route's own harness, spelled as a model is", () => {
    // Left whole, as `routeIn` leaves a model: `startingModel` reads it the
    // same way either reads the other.
    expect(fallbackIn(withFallback, 'durable')).toEqual({
      model: 'openrouter/anthropic/claude-haiku-4.5',
    })
  })

  it('is a bare model name with no provider beside it, which is the harness deciding', () => {
    const bare = resolveRoute(
      config({ workers: { routes: { default: { fallback: 'claude-haiku-4.5' } } } }),
    )
    expect(fallbackIn(bare, 'durable')).toEqual({ model: 'claude-haiku-4.5' })
  })

  it('reads the route’s own row in its own harness, not the row under it', () => {
    // One harness today, so the row under it is the same harness's: the
    // route's own fallback wins, as `routeIn` reads its own model.
    expect(fallbackIn(withFallback, 'durable')?.model).toBe('openrouter/anthropic/claude-haiku-4.5')
  })

  it('is undefined where the route names none, or names nothing', () => {
    expect(fallbackIn(resolveRoute(routed), 'durable')).toBeUndefined()
    const empty = resolveRoute(config({ workers: { routes: { default: { fallback: '  ' } } } }))
    expect(fallbackIn(empty, 'durable')).toBeUndefined()
  })
})

describe('clearedByHarness', () => {
  it("clears a route's own model, provider, thinking level and fallback", () => {
    // `routeIn` reads a route's own model as its own harness's, so leaving it
    // there would hand the harness just chosen the model of the one before it;
    // the fallback is a model name too, and just as much another harness's.
    expect(clearedByHarness('workers.routes.cheap.harness')).toEqual([
      'workers.routes.cheap.provider',
      'workers.routes.cheap.model',
      'workers.routes.cheap.thinking',
      'workers.routes.cheap.fallback',
    ])
  })

  it("clears the orchestrator's own, which are chosen the same way", () => {
    // Its account too: an account belongs to one harness, and one left naming
    // another harness's would be a config that does not load.
    expect(clearedByHarness('orchestrator.harness')).toEqual([
      'orchestrator.provider',
      'orchestrator.model',
      'orchestrator.thinking',
      'orchestrator.account',
    ])
  })

  it('clears nothing for anything that is not a harness', () => {
    for (const path of [
      'workers.routes.cheap.model',
      'workers.routes.cheap.harnesses.codex.model',
      'orchestrator.model',
      'workers.default',
      '',
    ]) {
      expect(clearedByHarness(path)).toEqual([])
    }
  })
})

describe('providerBeside', () => {
  const kept = config({
    workers: {
      routes: {
        default: {
          provider: 'anthropic',
          model: 'claude-opus-5',
          harnesses: { durable: { provider: 'openai', model: 'gpt-5' } },
        },
        fast: { model: 'openrouter/moonshotai/kimi-k2.6' },
      },
    },
  })

  it('names the provider a model of another provider’s would leave beside it', () => {
    // As the row offers it, `provider/id`: pi given `--provider anthropic` with
    // this would make an anthropic model of that name up.
    expect(
      providerBeside(kept, 'workers.routes.default.model', 'openrouter/anthropic/claude-opus-4.5'),
    ).toEqual({ path: 'workers.routes.default.provider', provider: 'anthropic' })
    expect(
      providerBeside(kept, 'workers.routes.default.harnesses.durable.model', 'anthropic/x'),
    ).toEqual({ path: 'workers.routes.default.harnesses.durable.provider', provider: 'openai' })
  })

  it('leaves the provider where the model is its own, names none, or there is none kept', () => {
    const at = 'workers.routes.default.model'
    expect(providerBeside(kept, at, 'anthropic/claude-sonnet-5')).toBeNull()
    expect(providerBeside(kept, at, 'Anthropic/claude-sonnet-5')).toBeNull()
    expect(providerBeside(kept, at, 'claude-sonnet-5')).toBeNull()
    expect(providerBeside(kept, at, '')).toBeNull()
    expect(providerBeside(kept, 'workers.routes.fast.model', 'anthropic/claude-opus-5')).toBeNull()
    expect(providerBeside(kept, 'workers.routes.default.thinking', 'openrouter/x')).toBeNull()
    expect(providerBeside(kept, 'workers.routes.constructor.model', 'openrouter/x')).toBeNull()
    expect(providerBeside(kept, 'orchestrator.model', 'openrouter/x')).toBeNull()
  })
})

describe('ownProviderMoved', () => {
  const kept = config({ orchestrator: { provider: 'anthropic', model: 'claude-opus-5' } })

  it('names the provider the orchestrator keeps where a model would move it', () => {
    // Another provider's, written over it; and a bare name, which writes none
    // and so clears it.
    const moved = { path: 'orchestrator.provider', provider: 'anthropic' }
    expect(ownProviderMoved(kept, 'openrouter')).toEqual(moved)
    expect(ownProviderMoved(kept, undefined)).toEqual(moved)
    expect(ownProviderMoved(kept, '')).toEqual(moved)
  })

  it('leaves it where the model is its own, or none is kept yet', () => {
    expect(ownProviderMoved(kept, 'anthropic')).toBeNull()
    expect(ownProviderMoved(kept, 'Anthropic')).toBeNull()
    expect(ownProviderMoved(config({}), 'openrouter')).toBeNull()
    expect(ownProviderMoved(config({}), undefined)).toBeNull()
  })
})

describe('startingModel', () => {
  const offered = [
    { id: 'anthropic/claude-opus-5', provider: 'anthropic' },
    { id: 'openrouter/anthropic/claude-opus-4.5', provider: 'openrouter' },
  ]

  it('starts on the model alone where the provider kept beside it has nothing of that name', () => {
    // What the old route-keeping left, with the model row written over it.
    const at = { provider: 'anthropic', model: 'openrouter/anthropic/claude-opus-4.5' }
    expect(providerInDoubt(at)).toBe(true)
    expect(startingModel(at, offered)).toEqual({
      model: { id: 'openrouter/anthropic/claude-opus-4.5' },
      disagrees: true,
    })
  })

  it('keeps a pair that is one of the provider’s own, and one it cannot speak to', () => {
    // The same shape is an OpenRouter model, which is why it takes the catalog.
    const own = { provider: 'openrouter', model: 'anthropic/claude-opus-4.5' }
    expect(startingModel(own, offered)).toEqual({
      model: { id: own.model, provider: 'openrouter' },
      disagrees: false,
    })
    const unknown = { provider: 'ollama', model: 'library/qwen' }
    expect(startingModel(unknown, offered)).toEqual({
      model: { id: 'library/qwen', provider: 'ollama' },
      disagrees: false,
    })
    // Nothing offered says nothing either way.
    const at = { provider: 'anthropic', model: 'openrouter/anthropic/claude-opus-4.5' }
    expect(startingModel(at, [])).toEqual({
      model: { id: at.model, provider: 'anthropic' },
      disagrees: false,
    })
  })

  it('asks nothing of the catalog for a pair that reads one way only', () => {
    for (const at of [
      { provider: 'anthropic', model: 'claude-opus-5' },
      { provider: 'anthropic', model: 'anthropic/claude-opus-5' },
      { model: 'openrouter/anthropic/claude-opus-4.5' },
      {},
    ]) {
      expect(providerInDoubt(at), JSON.stringify(at)).toBe(false)
    }
    expect(startingModel({}, offered)).toEqual({ model: undefined, disagrees: false })
    expect(startingModel({ model: 'openrouter/anthropic/claude-opus-4.5' }, offered)).toEqual({
      model: { id: 'openrouter/anthropic/claude-opus-4.5' },
      disagrees: false,
    })
  })
})

describe('orchestratorRoute', () => {
  it('defaults to pi with no model pinned', () => {
    expect(orchestratorRoute(config({}))).toMatchObject({
      name: 'orchestrator',
      harness: 'durable',
    })
  })

  it('carries provider and model when set', () => {
    const c = config({ orchestrator: { provider: 'anthropic', model: 'claude-opus-5' } })
    expect(orchestratorRoute(c)).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5' })
  })

  it('carries how hard it was told to think, like an agent route does', () => {
    const c = config({ orchestrator: { thinking: 'xhigh' } })
    expect(orchestratorRoute(c)).toMatchObject({ thinking: 'xhigh' })
    // Unset is the harness's own default, not a level of our choosing.
    expect(orchestratorRoute(config({})).thinking).toBeUndefined()
  })
})

describe('route validation', () => {
  it('rejects a project pointing at a route that does not exist', () => {
    const result = ConfigSchema.safeParse({
      workers: { default: 'cheap', routes: { cheap: {} } },
      projects: { checkout: { root: '~/x', worker: 'typo' } },
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path.join('.')).toBe('projects.checkout.worker')
    expect(result.error?.issues[0]?.message).toMatch(/unknown route "typo"/)
  })

  it('rejects a default naming a route that does not exist', () => {
    const result = ConfigSchema.safeParse({
      workers: { default: 'nope', routes: { a: {}, b: {} } },
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path.join('.')).toBe('workers.default')
  })

  it('accepts a single route that is not called default', () => {
    expect(ConfigSchema.safeParse({ workers: { routes: { solo: {} } } }).success).toBe(true)
  })
})
