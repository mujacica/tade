import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import {
  CATALOG_LOOK_MS,
  Catalog,
  catalogFor,
  DAY_MS,
  HOUR_MS,
  type RefreshAsk,
  refreshInChild,
} from '../src/catalog.ts'
import { resolveSaid } from '../src/models.ts'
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

  it('refreshes OpenRouter’s catalog, which carries its prices, once it is an hour old', async () => {
    // Two providers checked 61 minutes ago: OpenRouter's is due, Anthropic's not for a day.
    const { home, dir } = piHome(NOW - HOUR_MS - 60_000)
    writeFileSync(
      join(dir, 'auth.json'),
      JSON.stringify({
        openrouter: { type: 'api_key', key: 'or-key' },
        anthropic: { type: 'api_key', key: 'an-key' },
      }),
    )
    const store = JSON.parse(readFileSync(join(dir, 'models-store.json'), 'utf8'))
    store.anthropic = { models: [], checkedAt: NOW - HOUR_MS - 60_000 }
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
    // A look every quarter hour, so an hour-old price is not left for another hour.
    expect(CATALOG_LOOK_MS).toBeLessThanOrEqual(HOUR_MS / 4)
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
  it('refreshes the stale catalog once, then finds it', async () => {
    const { home, dir } = piHome(NOW - 3 * 60 * 60_000)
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
    // A name nobody offers is still refused, and does not refresh again.
    expect((await adapter.resolveModel('openrouter/surely-nobody/offers-this')).ok).toBe(false)
    expect(asked).toHaveLength(1)
  })
})

describe('pi’s own refresh, against a remote of the test’s own', () => {
  it('writes the new model into the store, where Tade’s lists then find it', async () => {
    const hits: string[] = []
    const server = createServer((req, res) => {
      hits.push(req.url ?? '')
      res.setHeader('content-type', 'application/json')
      if (req.url?.startsWith('/api/models/providers/openrouter')) {
        res.setHeader('last-modified', new Date().toUTCString())
        res.end(JSON.stringify({ models: [OLD, FLASH] }))
      } else if (req.url?.startsWith('/api/v1/models/user')) {
        // OpenRouter's own list of what the key may use.
        res.end(JSON.stringify({ data: [{ id: OLD.id }, { id: FLASH.id }] }))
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
        refresh: refreshInChild(env),
      })
      expect(await catalog.freshen()).toEqual(['openrouter'])
      expect(hits.some((one) => one.startsWith('/api/models/providers/openrouter'))).toBe(true)
      const offered = (await availableModels(home, env)).map((one) => ({
        provider: one.provider,
        id: one.id.slice(one.provider.length + 1),
        name: one.name,
      }))
      expect(resolveSaid('mistral 5 flash', offered)).toEqual({
        ok: true,
        provider: 'openrouter',
        id: 'mistralai/mistral-5-flash',
      })
      const store = JSON.parse(readFileSync(join(dir, 'models-store.json'), 'utf8'))
      expect(store.openrouter.checkedAt).toBeGreaterThan(NOW - DAY_MS)
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
