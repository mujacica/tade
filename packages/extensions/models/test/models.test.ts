import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adviceOf, BETTER_MODEL, betterThan, marginsOf, SUGGEST } from '../src/advice.ts'
import { DAY_MS, modelCatalog } from '../src/cache.ts'
import { catalogOf, OPENROUTER_MODELS } from '../src/catalog.ts'
import { modelAdvisor } from '../src/extension.ts'

// Trimmed public OpenRouter response, 2026-12-20. No test asks the network.
const snapshot = JSON.parse(await readFile(new URL('./openrouter.json', import.meta.url), 'utf8'))
const models = catalogOf(snapshot)
const config = ConfigSchema.parse({
  orchestrator: { provider: 'claude-code', model: 'claude-opus-5.5', thinking: 'high' },
  workers: {
    default: 'broad',
    routes: {
      broad: {
        model: 'anthropic/claude-opus-5.5',
        thinking: 'high',
        fallback: 'openrouter/openai/gpt-6.3-astra',
      },
      routine: { model: 'openrouter/openai/gpt-6.3-astra', thinking: 'high' },
    },
    roles: { act: 'routine' },
    sizes: { small: 'openrouter/meta/muse-ember-1.1', large: { model: 'broad', thinking: 'max' } },
  },
})

extensionConformance(modelAdvisor)

describe('Model Advisor ranking', () => {
  it('uses the actual inherited route, declared effort and the cache-heavy price formula', () => {
    const [small, medium, large, conductor, fallback] = adviceOf(models, config)
    expect(small?.suggestions.slice(0, 3).map((one) => one.model)).toEqual([
      'openrouter/google/gemini-4-neon',
      'openrouter/deepseek/deepseek-v4.1-flash-1214',
      'openrouter/anthropic/claude-opus-5.5',
    ])
    expect(small?.suggestions[0]).toMatchObject({ index: 59, usd: 0.1785 })
    expect(small?.suggestions[0]?.score).toBeCloseTo(59 - 40 * Math.log2(1.1785), 10)
    expect(medium?.current).toBe('openrouter/openai/gpt-6.3-astra')
    expect(large?.current).toBe('anthropic/claude-opus-5.5')
    expect(large?.suggestions.map((one) => one.model)).not.toContain(
      'openrouter/google/gemini-4-neon',
    )
    expect(large?.baseline?.usd).toBe(4.84)
    expect(conductor?.baseline?.index).toBe(56)
    expect(conductor?.suggestions[0]?.index).toBe(59)
    expect(fallback?.path).toBe('workers.routes.broad.fallback')
    expect(fallback?.suggestions.map((one) => one.model)).not.toContain(
      'openrouter/anthropic/claude-opus-5.5',
    )
  })

  it('does not treat missing benchmarks, tools, images or prices as comparable', () => {
    const [example] = snapshot.data
    const raw = [
      example,
      { ...example, id: 'x/no-tools', supported_parameters: ['reasoning'] },
      { ...example, id: 'x/no-image', architecture: { input_modalities: ['text'] } },
      { ...example, id: 'x/no-effort', reasoning: null },
      { ...example, id: 'x/no-cost', pricing: { prompt: '', completion: '0' } },
      { ...example, id: 'x/no-bench', benchmarks: null },
      {
        ...example,
        id: 'x/no-intelligence',
        benchmarks: { artificial_analysis: { coding_agent_index: 59 } },
      },
      { ...example, id: 'x/not-chat', endpoints: ['/api/v1/embeddings'] },
      { ...example, id: 'x/model:batch' },
      { ...example, id: 'bad\nsetting' },
    ]
    const found = adviceOf(catalogOf({ data: raw }), config)
    expect(found[0]?.suggestions.map((one) => one.model)).toEqual([
      'openrouter/google/gemini-4-neon',
      'openrouter/x/no-intelligence',
    ])
    expect(found[3]?.suggestions.map((one) => one.model)).toEqual([
      'openrouter/google/gemini-4-neon',
    ])
  })

  it('alerts on a clear gain or sufficient savings, never a loss of quality at a discount', () => {
    const medium = adviceOf(models, config)[1]!
    const base = medium.baseline!
    expect(betterThan(medium, marginsOf({}))?.model).toBe('openrouter/google/gemini-4-neon')
    expect(betterThan(medium, marginsOf({ places: ['large'] }))).toBeUndefined()
    const discounted = { ...base, index: base.index, usd: base.usd / 3, score: base.score + 1 }
    expect(betterThan({ ...medium, suggestions: [discounted] }, marginsOf({}))).toBe(discounted)
    expect(
      betterThan(
        { ...medium, suggestions: [{ ...discounted, index: base.index - 1 }] },
        marginsOf({}),
      ),
    ).toBeUndefined()
    expect(
      betterThan({ ...medium, suggestions: [{ ...discounted, usd: base.usd / 2 }] }, marginsOf({})),
    ).toBeUndefined()
    expect(() => marginsOf({ places: ['other'] })).toThrow(/places/)
    expect(() => marginsOf({ cost_ratio: 1.1 })).toThrow(/cost_ratio/)
    expect(() => marginsOf({ index_gain: '3' })).toThrow(/index_gain/)
  })
})

describe('daily catalog and watch', () => {
  let home: string
  let now: number
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'tade-advisor-'))
    now = Date.parse('2026-12-20T12:00:00Z')
  })
  afterEach(async () => rm(home, { recursive: true, force: true }))

  const hostOf = async (fetch: typeof globalThis.fetch) =>
    ExtensionHost.load({
      builtin: [modelAdvisor()],
      home,
      env: {},
      now: () => now,
      fetch,
      config: {
        extensions: { models: { places: ['medium'] } },
        projects: { here: { root: home } },
      },
      routing: config,
    })
  const suggest = (host: ExtensionHost) =>
    host.call(SUGGEST, {}, { caller: { kind: 'orchestrator' } })

  it('shares a keyless read, caches it across restarts, and says when using yesterday’s snapshot', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(snapshot))
    const host = await hostOf(fetch)
    expect(fetch).not.toHaveBeenCalled()
    const [first, second] = await Promise.all([suggest(host), suggest(host)])
    expect(second.data).toEqual(first.data)
    expect(first.data).toMatchObject({ at: now, warning: null, places: expect.any(Array) })
    expect(first.text).toContain('API USD/task, not subscription cost')
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0]?.[0]).toBe(OPENROUTER_MODELS)
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).has('authorization')).toBe(false)
    const offline = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error('offline')
    })
    const restarted = await hostOf(offline)
    expect((await suggest(restarted)).data).toEqual(first.data)
    expect(offline).not.toHaveBeenCalled()
    now += DAY_MS
    expect((await suggest(restarted)).text).toContain('Using the last cached snapshot')
    expect(offline).toHaveBeenCalledOnce()
    await expect(
      restarted.look(BETTER_MODEL, {
        project: 'here',
        input: {},
        since: null,
        turnedOn: new Date(now).toISOString(),
      }),
    ).rejects.toMatchObject({ name: 'Unreachable', host: 'openrouter.ai' })
    expect(offline).toHaveBeenCalledOnce()
  })

  it('leaves a good cache in place after an invalid refresh and recovers from a corrupt file', async () => {
    const load = modelCatalog()
    const file = join(home, 'cache', 'models', 'openrouter.json')
    const ctx = { home, now: () => now, fetch: async () => Response.json(snapshot) }
    await load(ctx)
    const kept = await readFile(file, 'utf8')
    now += DAY_MS
    const read = await load({
      ...ctx,
      fetch: async () => Response.json({ data: [{ id: 'only/a-slug' }] }),
    })
    expect(read.warning).toContain('did not include coding-agent benchmarks')
    expect(await readFile(file, 'utf8')).toBe(kept)
    await writeFile(file, '{')
    await expect(
      modelCatalog()({ ...ctx, fetch: async () => new Response('no', { status: 503 }) }),
    ).rejects.toThrow(/503/)
    expect((await modelCatalog()(ctx)).at).toBe(now)
  })

  it('offers only the chosen place, and gives an unchanged comparison the same key on a later refresh', async () => {
    let read = snapshot
    const host = await hostOf(async () => Response.json(read))
    const look = (since: string | null = null) =>
      host.look(BETTER_MODEL, {
        project: 'here',
        input: {},
        since,
        turnedOn: new Date(now).toISOString(),
      })
    expect(host.watches().find((one) => one.id === BETTER_MODEL)).toMatchObject({
      every: '1d',
      network: true,
      standing: false,
    })
    const first = await look()
    expect(first.found).toHaveLength(1)
    expect(first.found[0]?.title).toContain(
      'Medium tasks: openrouter/openai/gpt-6.3-astra (55 index, $1.94/task) → openrouter/google/gemini-4-neon (59 index, $0.71/task)',
    )
    expect((await look(first.since)).found).toEqual([])
    now += DAY_MS
    expect((await look(first.since)).found).toEqual(first.found)
    read = {
      data: [
        {
          ...snapshot.data[0],
          benchmarks: { artificial_analysis: { coding_agent_index: 60, intelligence_index: 59 } },
        },
        ...snapshot.data.slice(1),
      ],
    }
    now += DAY_MS
    expect((await look(first.since)).found[0]?.key).not.toBe(first.found[0]?.key)
  })
})
