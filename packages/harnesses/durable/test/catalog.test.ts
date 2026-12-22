import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { TaskId } from '@tade/core'
import type { RunId } from '@tade/harnesses-core'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import {
  Catalog,
  catalogFor,
  DAY_MS,
  HOUR_MS,
  type RefreshAsk,
  refreshInChild,
  reread,
} from '../src/catalog.ts'
import { registerOpenRouter } from '../src/openrouter-catalog.ts'
import { availableModels } from '../src/pi-models.ts'

// pi's model catalog kept fresh (`catalog.ts`): it stood still from the day it was last written
// while OpenRouter added Mistral 5 Flash, and nobody could pick it.

const NOW = Date.UTC(2026, 11, 20, 12)
const FLASH = {
  id: 'mistralai/mistral-5-flash',
  name: 'Mistral: Mistral 5 Flash',
  api: 'openai-completions',
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0.1, output: 0.3, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 8192,
}
const OLD = { ...FLASH, id: 'mistralai/mistral-medium-3-5', name: 'Mistral: Mistral Medium 3.5' }

/** A pi folder signed in to OpenRouter, its catalog last checked `checkedAt`. */
function piHome(checkedAt: number): { home: string; dir: string } {
  const home = tmp('tade-catalog-')
  const dir = join(home, '.pi', 'agent')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'auth.json'),
    JSON.stringify({ openrouter: { type: 'api_key', key: 'or-key' } }),
  )
  writeFileSync(
    join(dir, 'models-store.json'),
    JSON.stringify({ openrouter: { models: [OLD], checkedAt } }),
  )
  return { home, dir }
}

/** A fake refresh that writes what pi would: the provider's new list, checked now. */
function fakeRefresh(dir: string, asked: RefreshAsk[], fail?: string) {
  return async (ask: RefreshAsk) => {
    asked.push(ask)
    if (fail) return Object.fromEntries(ask.providers.map((one) => [one, fail]))
    const path = join(dir, 'models-store.json')
    const store = JSON.parse(readFileSync(path, 'utf8'))
    for (const provider of ask.providers) store[provider] = { models: [OLD, FLASH], checkedAt: NOW }
    writeFileSync(path, JSON.stringify(store))
    return {}
  }
}

describe('keeping pi’s catalog fresh', () => {
  it('refreshes a signed-in provider whose catalog is a day old, and leaves a fresh one', async () => {
    const stale = piHome(NOW - DAY_MS - 1)
    const asked: RefreshAsk[] = []
    const catalog = new Catalog({
      home: stale.home,
      env: {},
      now: () => NOW,
      offline: false,
      refresh: fakeRefresh(stale.dir, asked),
    })
    expect(await catalog.freshen()).toEqual(['openrouter'])
    expect(asked.map((one) => one.providers)).toEqual([['openrouter']])
    expect(asked[0]?.auth).toBe(join(stale.dir, 'auth.json'))
    expect((await availableModels(stale.home, {})).map((one) => one.id)).toContain(
      'openrouter/mistralai/mistral-5-flash',
    )
    // Fresh now, so asking again does nothing.
    expect(await catalog.freshen()).toEqual([])
    expect(asked).toHaveLength(1)

    const fresh = piHome(NOW - 60_000)
    const none: RefreshAsk[] = []
    const kept = new Catalog({
      home: fresh.home,
      env: {},
      now: () => NOW,
      offline: false,
      refresh: fakeRefresh(fresh.dir, none),
    })
    expect(await kept.freshen()).toEqual([])
    expect(none).toEqual([])
  })

  it('refreshes OpenRouter before the next look would make it more than an hour old', async () => {
    const checkedAt = NOW - HOUR_MS + 10 * 60_000
    const { home, dir } = piHome(checkedAt)
    writeFileSync(
      join(dir, 'auth.json'),
      JSON.stringify({
        openrouter: { type: 'api_key', key: 'or-key' },
        anthropic: { type: 'api_key', key: 'an-key' },
      }),
    )
    const store = JSON.parse(readFileSync(join(dir, 'models-store.json'), 'utf8'))
    store.anthropic = { models: [], checkedAt }
    writeFileSync(join(dir, 'models-store.json'), JSON.stringify(store))
    const asked: RefreshAsk[] = []
    const catalog = new Catalog({
      home,
      env: {},
      now: () => NOW,
      offline: false,
      refresh: fakeRefresh(dir, asked),
    })
    expect(await catalog.freshen()).toEqual(['openrouter'])
    expect(asked.map((one) => one.providers)).toEqual([['openrouter']])
  })

  it('keeps the catalog it had when a refresh fails, and says so once', async () => {
    const { home, dir } = piHome(NOW - 2 * DAY_MS)
    const before = readFileSync(join(dir, 'models-store.json'), 'utf8')
    const said: string[] = []
    let now = NOW
    const catalog = new Catalog({
      home,
      env: {},
      now: () => now,
      offline: false,
      refresh: fakeRefresh(dir, [], 'pi.dev answered 503'),
      onWarning: (message) => said.push(message),
    })
    expect(await catalog.freshen()).toEqual([])
    expect(readFileSync(join(dir, 'models-store.json'), 'utf8')).toBe(before)
    // Tried again only after a while, and the same failure is not said twice.
    expect(await catalog.freshen()).toEqual([])
    now += 2 * 60 * 60_000
    expect(await catalog.freshen()).toEqual([])
    expect(said).toEqual([
      "could not refresh openrouter's model list, so it keeps the one it had: pi.dev answered 503",
    ])
  })

  it('reaches for nothing where pi is told to stay offline', async () => {
    const { home, dir } = piHome(0)
    const asked: RefreshAsk[] = []
    const catalog = new Catalog({
      home,
      env: { PI_OFFLINE: '1' },
      refresh: fakeRefresh(dir, asked),
    })
    expect(await catalog.freshen()).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('a model asked for by a name the catalog does not have', () => {
  it('refreshes once on a miss even if the catalog was just checked', async () => {
    const { home, dir } = piHome(NOW - 60_000)
    const asked: RefreshAsk[] = []
    // The adapter's keeper is the one for its pi folder, made here first with a fake refresh.
    catalogFor({ home, env: {}, now: () => NOW, offline: false, refresh: fakeRefresh(dir, asked) })
    const adapter = new DurableAdapter({ runDir: tmp('tade-catalog-run-'), home, env: {} })
    expect(await adapter.resolveModel('openrouter/mistralai/mistral-5-flash')).toEqual({
      ok: true,
      provider: 'openrouter',
      id: 'mistralai/mistral-5-flash',
    })
    // And in words, as tade_run_start and the picker are asked.
    expect(await adapter.resolveModel('mistral 5 flash')).toEqual({
      ok: true,
      provider: 'openrouter',
      id: 'mistralai/mistral-5-flash',
    })
    expect(asked.map((one) => one.providers)).toEqual([['openrouter']])
    expect(asked[0]?.force).toBe(true)
    // A name nobody offers is still refused, and does not refresh again.
    expect((await adapter.resolveModel('openrouter/surely-nobody/offers-this')).ok).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it('waits for a refresh already in flight rather than asking the provider twice', async () => {
    const { home, dir } = piHome(NOW - HOUR_MS)
    let enter = () => {}
    let finish = () => {}
    const entered = new Promise<void>((resolve) => {
      enter = resolve
    })
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    const asked: RefreshAsk[] = []
    const catalog = new Catalog({
      home,
      env: {},
      now: () => NOW,
      offline: false,
      refresh: async (ask) => {
        enter()
        await finished
        return fakeRefresh(dir, asked)(ask)
      },
    })
    const background = catalog.freshen()
    await entered
    const early = catalog.freshen({ missing: true, providers: ['openrouter'] })
    finish()
    expect(await background).toEqual(['openrouter'])
    expect(await early).toEqual([])
    expect(asked).toHaveLength(1)
  })

  it('freshens a configured model before the worker’s lane can start', async () => {
    const { home, dir } = piHome(NOW - 60_000)
    const asked: RefreshAsk[] = []
    const keeper = catalogFor({
      home,
      env: {},
      now: () => NOW,
      offline: false,
      refresh: fakeRefresh(dir, asked),
    })
    const adapter = new DurableAdapter({ runDir: tmp('tade-catalog-run-'), home, env: {} })
    try {
      await adapter.supervise({
        task: 'app/small' as TaskId,
        run: 'app/small/agent' as RunId,
        cwd: home,
        prompt: '',
        model: { id: `openrouter/${FLASH.id}` },
      })
      expect(asked.map((one) => one.providers)).toEqual([['openrouter']])
      expect((await availableModels(home, {})).map((one) => one.id)).toContain(
        `openrouter/${FLASH.id}`,
      )
    } finally {
      keeper.stop()
      await adapter.detach()
    }
  })
})

describe('OpenRouter’s live catalog, against a remote of the test’s own', () => {
  it('keeps tool models missing from the Pi snapshot or from OpenRouter’s account list', async () => {
    const ember = {
      id: 'meta/muse-ember-1.1',
      name: 'Meta: Muse Ember 1.1',
      supported_parameters: ['tools', 'reasoning'],
      reasoning: { supported_efforts: ['low', 'medium', 'high', 'xhigh'] },
      architecture: { input_modalities: ['text', 'image', 'audio'] },
      pricing: { prompt: '0.00000007', completion: '0.00000035', input_cache_read: '0.000000002' },
      context_length: 1048576,
      top_provider: { max_completion_tokens: 943718 },
    }
    const glimmer = { ...ember, id: 'meta/muse-glimmer-1.5', name: 'Meta: Muse Glimmer 1.5' }
    const opus = ['anthropic/claude-opus-5.5', '~anthropic/claude-opus-latest']
    const hits: { path: string; authenticated: boolean }[] = []
    const server = createServer((req, res) => {
      hits.push({ path: req.url ?? '', authenticated: Boolean(req.headers.authorization) })
      res.setHeader('content-type', 'application/json')
      if (req.url?.startsWith('/api/models/providers/openrouter')) {
        res.setHeader('last-modified', 'Thu, 01 Jan 2099 00:00:00 GMT')
        // Pi has Ember, but not Glimmer. The key's listing has Glimmer, but not Ember: Pi's
        // intersection lost both on this machine, even though the public API had both.
        res.end(JSON.stringify({ models: [OLD, { ...FLASH, id: ember.id, name: ember.name }] }))
      } else if (req.url === '/api/v1/models/user') {
        res.end(
          JSON.stringify({ data: [{ id: OLD.id }, { id: glimmer.id, context_length: 65536 }] }),
        )
      } else if (req.url === '/api/v1/models') {
        res.end(
          JSON.stringify({
            data: [
              ember,
              glimmer,
              ...opus.map((id) => ({ id, supported_parameters: ['tools'] })),
              { id: 'new/no-price-yet', supported_parameters: ['tools'] },
              { id: 'new/no-tools', supported_parameters: ['temperature'] },
            ],
          }),
        )
      } else {
        res.statusCode = 404
        res.end('{}')
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const { home, dir } = piHome(NOW - 2 * DAY_MS)
      // OpenRouter itself answered from here too, as a proxy in models.json would be.
      writeFileSync(
        join(dir, 'models.json'),
        JSON.stringify({ providers: { openrouter: { baseUrl: `${base}/api/v1` } } }),
      )
      const env = { ...process.env, HOME: home, PI_CODING_AGENT_DIR: dir }
      const catalog = new Catalog({
        home,
        env,
        offline: false,
        catalogBaseUrl: base,
        openRouterBaseUrl: `${base}/api/v1`,
        refresh: refreshInChild(env),
      })
      expect(await catalog.freshen()).toEqual(['openrouter'])
      const models = await availableModels(home, env)
      expect(models.find((model) => model.id === `openrouter/${ember.id}`)).toMatchObject({
        name: ember.name,
        contextWindow: 1048576,
        price: { input: 0.07, output: 0.35, cacheRead: 0.002, cacheWrite: 0 },
        thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
      })
      expect(
        models.find((model) => model.id === 'openrouter/new/no-price-yet')?.thinkingLevels,
      ).toEqual(['off'])
      expect(models.find((model) => model.id === `openrouter/${glimmer.id}`)?.contextWindow).toBe(
        65536,
      )
      expect(models.map((model) => model.id)).toContain('openrouter/new/no-price-yet')
      expect(models.map((model) => model.id)).not.toContain('openrouter/new/no-tools')
      expect(hits).toEqual([
        { path: '/api/v1/models', authenticated: false },
        { path: '/api/v1/models/user', authenticated: true },
      ])
      const store = JSON.parse(readFileSync(join(dir, 'models-store.json'), 'utf8'))
      expect(store.openrouter.checkedAt).toBeGreaterThan(NOW - DAY_MS)
      for (const id of opus) {
        expect(store.openrouter.models).toContainEqual(
          expect.objectContaining({
            id,
            api: 'anthropic-messages',
            baseUrl: 'https://openrouter.ai/api',
          }),
        )
      }
      expect(store.openrouter.models).toContainEqual(
        expect.objectContaining({
          id: ember.id,
          api: 'openai-completions',
          baseUrl: FLASH.baseUrl,
        }),
      )
      const runtime = await ModelRuntime.create({
        authPath: join(dir, 'auth.json'),
        modelsPath: join(dir, 'models.json'),
        allowModelNetwork: false,
      })
      expect(await reread(runtime, { provider: 'openrouter', modelId: ember.id })).toBe(true)
      expect(runtime.getModel('openrouter', ember.id)).toMatchObject({
        baseUrl: `${base}/api/v1`,
        reasoning: true,
        input: ['text', 'image'],
        maxTokens: 943718,
      })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('loads the cached catalog after pi clears an abandoned lock', async () => {
    const { dir } = piHome(NOW)
    writeFileSync(join(dir, 'models.json'), '{}')
    mkdirSync(join(dir, 'models-store.json.lock'))
    const runtime = await ModelRuntime.create({
      authPath: join(dir, 'auth.json'),
      modelsPath: join(dir, 'models.json'),
      allowModelNetwork: false,
      refreshOnCreate: false,
    })
    vi.useFakeTimers({ now: Date.now() })
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), ms)
      return controller.signal
    })
    try {
      const registration = registerOpenRouter(runtime).then(
        () => 'loaded' as const,
        () => 'timed out' as const,
      )
      // Pi's lock becomes stale at 30s. Its retry uses timers/promises, which stays real here;
      // only the registration deadline and the clock the stale check reads are advanced.
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await registration).toBe('loaded')
      expect(runtime.getModel('openrouter', OLD.id)).toMatchObject({ id: OLD.id })
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })
})
