import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { lastingNode } from '@tade/core'
import { agentDir } from './agent-dir.ts'
import { credentials } from './pi-models.ts'

// Keeping pi's model catalog (`~/.pi/agent/models-store.json`) fresh.
//
// Every model list Tade offers is read out of that file (`availableModels`), and pi writes it
// only when something asks pi to refresh over the network, which nothing Tade runs did: every
// runtime is made with `allowModelNetwork: false` so an agent's first word is never held back by
// a catalog. So the file stood still while providers moved on: OpenRouter's Mistral 5 Flash was
// out a day after the last refresh, and nobody could pick it.
//
// Tade asks Pi to refresh (`ModelRuntime.refresh`) when the harness starts or lists models, and
// every quarter of an hour while Tade runs. Pi still owns writes and its lock, but for OpenRouter
// Tade reads the live catalog (`openrouter-catalog.ts`), not Pi's snapshot. Age is read from the
// shared file. A missing name gets one early refresh before it is refused, even if a recent
// background look said the list was fresh.
//
// A refresh that fails keeps the catalog it had (pi publishes nothing it could not fetch) and is
// said once until it works again. `PI_OFFLINE`, pi's own switch for "no startup network", turns
// all of it off, which is how the suite keeps off the network.

/** How old a provider's catalog may be before it is refreshed. */
export const DAY_MS = 24 * 60 * 60_000
/**
 * The providers whose catalog is refreshed hourly rather than daily. OpenRouter's also carries
 * prices Pi uses where the response says no cost of its own, and they move within a day.
 */
export const HOURLY: ReadonlySet<string> = new Set(['openrouter'])
/** How old an `HOURLY` provider's catalog may be. */
export const HOUR_MS = 60 * 60_000
/** How often Tade looks at the catalog's age while it runs. */
export const CATALOG_LOOK_MS = 15 * 60_000
// Leave a poll's worth of room, so a list does not turn an hour old just after a look.
const HOURLY_AGE_MS = HOUR_MS - CATALOG_LOOK_MS
/** How long to back off on retries and repeated misses: a typo is not a refresh per call. */
export const RETRY_MS = HOUR_MS
/** How long one refresh may take, its process included. */
export const REFRESH_MS = 60_000

/** What the refresh process is asked: `catalog-refresh.ts`. */
export interface RefreshAsk {
  auth: string
  models: string
  providers: string[]
  force: boolean
  withinMs: number
  /** Catalog roots when not pi.dev and OpenRouter's public API: for tests. */
  catalogBaseUrl?: string
  openRouterBaseUrl?: string
}

/** A refresh: what went wrong, by provider; nothing where it worked. */
export type Refresher = (ask: RefreshAsk) => Promise<Record<string, string>>

export interface CatalogOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  /** pi's sign-ins, when not the agent directory's `auth.json`. */
  auth?: string
  now?: () => number
  /** How a refresh is done: pi's own, in a process of its own, unless a test says otherwise. */
  refresh?: Refresher
  /** Whether nothing may reach the network; `PI_OFFLINE` unless said. */
  offline?: boolean
  catalogBaseUrl?: string
  openRouterBaseUrl?: string
  onWarning?: (message: string) => void
}

const SCRIPT = fileURLToPath(new URL('./catalog-refresh.ts', import.meta.url))

export class Catalog {
  private readonly dir: string
  private readonly opts: CatalogOptions
  private running: Promise<string[]> | null = null
  /** When each provider was last tried. */
  private readonly tried = new Map<string, number>()
  /** Early refreshes have their own backoff, so a fresh background look does not block one. */
  private readonly missed = new Map<string, number>()
  /** Providers whose failure was said, so it is said once until one works. */
  private readonly failing = new Set<string>()
  private timer: NodeJS.Timeout | null = null

  constructor(opts: CatalogOptions = {}) {
    this.opts = opts
    this.dir = agentDir(opts.env ?? process.env, opts.home ?? homedir())
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  private offline(): boolean {
    return this.opts.offline ?? Boolean(process.env.PI_OFFLINE || this.opts.env?.PI_OFFLINE)
  }

  /** When each provider's catalog was last checked, as pi wrote it; null where it never was. */
  async checked(): Promise<Record<string, number | null>> {
    let raw: unknown = null
    try {
      raw = JSON.parse(await readFile(join(this.dir, 'models-store.json'), 'utf8'))
    } catch (err) {
      // No catalog yet is every provider due; one that could not be read is said, and refreshed.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.opts.onWarning?.(`could not read pi's model list: ${(err as Error).message}`)
      }
    }
    const out: Record<string, number | null> = {}
    if (!raw || typeof raw !== 'object') return out
    for (const [provider, entry] of Object.entries(raw as Record<string, unknown>)) {
      const at = (entry as { checkedAt?: unknown } | null)?.checkedAt
      out[provider] = typeof at === 'number' && Number.isFinite(at) ? at : null
    }
    return out
  }

  private async due(ask: { missing?: boolean; providers?: readonly string[] }): Promise<string[]> {
    const [signedIn, checked] = await Promise.all([
      credentials(this.opts.home ?? homedir(), this.opts.env ?? process.env),
      this.checked(),
    ])
    const now = this.now()
    return Object.keys(signedIn).filter((provider) => {
      if (ask.providers && !ask.providers.includes(provider)) return false
      if (ask.missing) {
        const missed = this.missed.get(provider)
        return missed === undefined || now - missed >= RETRY_MS
      }
      const at = checked[provider] ?? null
      const hourly = HOURLY.has(provider)
      if (at !== null && now - at < (hourly ? HOURLY_AGE_MS : DAY_MS)) return false
      const tried = this.tried.get(provider)
      return tried === undefined || now - tried >= (hourly ? HOURLY_AGE_MS : RETRY_MS)
    })
  }

  /**
   * Refresh every due provider (`due`), one refresh at a time: the providers that refreshed. Never
   * throws: what went wrong is said once (`onWarning`) and the catalog it had is kept.
   */
  async freshen(ask: { missing?: boolean; providers?: readonly string[] } = {}): Promise<string[]> {
    if (this.offline()) return []
    // If a refresh was already in flight when this name missed, use its result instead of
    // asking the same provider twice. A refresh that finished before the miss does not count.
    const before = ask.missing ? new Map(this.tried) : null
    while (this.running) await Promise.allSettled([this.running])
    const run = (async () => {
      const providers = (await this.due(ask)).filter(
        (provider) => !before || before.get(provider) === this.tried.get(provider),
      )
      if (providers.length === 0) return []
      const now = this.now()
      let errors: Record<string, string>
      try {
        errors = await (this.opts.refresh ?? refreshInChild(this.opts.env ?? process.env))({
          auth: this.opts.auth ?? join(this.dir, 'auth.json'),
          models: join(this.dir, 'models.json'),
          providers,
          force: ask.missing ?? false,
          withinMs: REFRESH_MS,
          ...(this.opts.catalogBaseUrl ? { catalogBaseUrl: this.opts.catalogBaseUrl } : {}),
          ...(this.opts.openRouterBaseUrl
            ? { openRouterBaseUrl: this.opts.openRouterBaseUrl }
            : {}),
        })
      } catch (err) {
        // The refresh itself could not run: every provider's failure, said below as theirs.
        const why = (err as Error).message
        errors = Object.fromEntries(providers.map((one) => [one, why]))
      }
      const fresh: string[] = []
      for (const provider of providers) {
        this.tried.set(provider, now)
        if (ask.missing) this.missed.set(provider, now)
        const error = errors[provider]
        if (error === undefined) {
          this.failing.delete(provider)
          fresh.push(provider)
        } else if (!this.failing.has(provider)) {
          this.failing.add(provider)
          this.opts.onWarning?.(
            `could not refresh ${provider}'s model list, so it keeps the one it had: ${error}`,
          )
        }
      }
      return fresh
    })()
    this.running = run
    try {
      return await run
    } finally {
      if (this.running === run) this.running = null
    }
  }

  /** Freshen now and on every `CATALOG_LOOK_MS` from here, in the background; once however often asked. */
  start(): void {
    if (this.timer || this.offline()) return
    this.timer = setInterval(() => void this.freshen(), CATALOG_LOOK_MS)
    this.timer.unref()
    void this.freshen()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

/** One keeper per pi agent directory in a process, however many adapters read it. */
const keepers = new Map<string, Catalog>()

export function catalogFor(opts: CatalogOptions = {}): Catalog {
  const dir = agentDir(opts.env ?? process.env, opts.home ?? homedir())
  let keeper = keepers.get(dir)
  if (!keeper) {
    keeper = new Catalog(opts)
    keepers.set(dir, keeper)
  }
  return keeper
}

/**
 * pi's own refresh in a process of its own (`catalog-refresh.ts`), ended at `withinMs` and a
 * little: what went wrong, by provider.
 */
export function refreshInChild(env: NodeJS.ProcessEnv): Refresher {
  return (ask) =>
    new Promise((resolve, reject) => {
      const own: Record<string, string> = {}
      for (const [key, value] of Object.entries(env))
        if (typeof value === 'string') own[key] = value
      // Asked to reach the network, so pi's own switch for not is not handed down.
      delete own.PI_OFFLINE
      const child = spawn(lastingNode(), [SCRIPT, JSON.stringify(ask)], {
        env: own,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8')
      })
      child.stderr.on('data', (chunk: Buffer) => {
        err += chunk.toString('utf8')
      })
      const late = setTimeout(() => child.kill('SIGKILL'), ask.withinMs + 15_000)
      child.on('error', (error) => {
        clearTimeout(late)
        reject(error)
      })
      child.on('close', (code, signal) => {
        clearTimeout(late)
        let answer: Record<string, string> | null
        try {
          answer = answerOf(out)
        } catch (problem) {
          // A last line that is not the answer: the refresh failed, and why is what it said.
          return reject(problem)
        }
        if (answer) return resolve(answer)
        const last = err.trim().split('\n').pop() ?? ''
        reject(
          new Error(
            `pi's refresh ended (${signal ?? code}) without an answer${last ? `: ${last}` : ''}`,
          ),
        )
      })
    })
}

const openRouterReady = new WeakMap<object, Promise<void>>()

/**
 * Prepare the requested provider and read pi's catalog off disk again if `model` is missing —
 * the keeper may have refreshed it since this process loaded it. Never asks the network.
 */
export async function reread(
  runtime: Pick<ModelRuntime, 'getModel' | 'refresh'> &
    Partial<Pick<ModelRuntime, 'registerNativeProvider'>>,
  model: { provider: string; modelId: string },
): Promise<boolean> {
  const registerNativeProvider = runtime.registerNativeProvider?.bind(runtime)
  if (model.provider === 'openrouter' && registerNativeProvider) {
    // Use our catalog reader before the first request, even on a cache hit: a hit can have the
    // old Messages base URL. Other providers need neither this import nor this cache-only refresh.
    let ready = openRouterReady.get(runtime)
    if (!ready) {
      ready = import('./openrouter-catalog.ts')
        .then(({ registerOpenRouter }) => registerOpenRouter({ registerNativeProvider }))
        .catch((err: unknown) => {
          openRouterReady.delete(runtime)
          throw err
        })
      openRouterReady.set(runtime, ready)
    }
    await ready
  }
  if (runtime.getModel(model.provider, model.modelId)) return true
  // A read that failed leaves the catalog as it was, and the model unfound is said where it is used.
  await Promise.allSettled([runtime.refresh({ providers: [model.provider], allowNetwork: false })])
  return Boolean(runtime.getModel(model.provider, model.modelId))
}

/** The refresh process's last line, `{ errors }`; null for anything else. */
function answerOf(out: string): Record<string, string> | null {
  const last = out.trim().split('\n').pop() ?? ''
  if (!last.startsWith('{')) return null
  const said = JSON.parse(last) as { errors?: unknown }
  return said.errors && typeof said.errors === 'object'
    ? (said.errors as Record<string, string>)
    : null
}
