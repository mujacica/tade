import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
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
// So Tade asks pi to refresh, through pi's own refresh (`ModelRuntime.refresh`), never by writing
// the file itself: each signed-in provider whose catalog is older than a day — OpenRouter's an
// hour (`HOURLY`) — when the harness starts, when its models are listed, and on a look every
// quarter of an hour while Tade runs (the window, `tade serve`, the agent host). The age is read from the file (`checkedAt`), so the window and the host
// looking at the same file refresh it once between them. A model asked for by a name the catalog
// does not have makes one refresh of its own before it is refused (`UNKNOWN_AGE_MS`).
//
// A refresh that fails keeps the catalog it had (pi publishes nothing it could not fetch) and is
// said once until it works again. `PI_OFFLINE`, pi's own switch for "no startup network", turns
// all of it off, which is how the suite keeps off the network.

/** How old a provider's catalog may be before it is refreshed. */
export const DAY_MS = 24 * 60 * 60_000
/**
 * The providers whose catalog is refreshed once it is an hour old rather than a day. OpenRouter's
 * carries the prices pi estimates a turn at where OpenRouter's response says no cost of its own,
 * and they move within a day: on 2026-12-20 a catalog refreshed that morning still priced Mistral
 * 5 Flash at $0.105 a million input tokens when OpenRouter charged $0.084. pi refreshes
 * OpenRouter's list from OpenRouter itself whenever asked, with no interval of its own.
 */
export const HOURLY: ReadonlySet<string> = new Set(['openrouter'])
/** How old an `HOURLY` provider's catalog may be. */
export const HOUR_MS = 60 * 60_000
/**
 * How often Tade looks at the catalog's age while it runs: well inside an hour, so an hourly
 * catalog is refreshed within a quarter of its turning an hour old rather than an hour after.
 * A look that finds nothing due reads one file.
 */
export const CATALOG_LOOK_MS = 15 * 60_000
/** How old a catalog may be and still refuse a model it does not have, without refreshing. */
export const UNKNOWN_AGE_MS = 60 * 60_000
/** How long a provider tried is not tried again, whatever came of it: a typo is not a refresh a call. */
export const RETRY_MS = 60 * 60_000
/** How long one refresh may take, its process included. */
export const REFRESH_MS = 60_000

/** What the refresh process is asked: `catalog-refresh.ts`. */
export interface RefreshAsk {
  auth: string
  models: string
  providers: string[]
  force: boolean
  withinMs: number
  /** Where pi's catalog is served from, when not pi.dev: for tests. */
  catalogBaseUrl?: string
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
  onWarning?: (message: string) => void
}

const SCRIPT = fileURLToPath(new URL('./catalog-refresh.ts', import.meta.url))

export class Catalog {
  private readonly dir: string
  private readonly opts: CatalogOptions
  private running: Promise<string[]> | null = null
  /** When each provider was last tried. */
  private readonly tried = new Map<string, number>()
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

  /**
   * The signed-in providers whose catalog is older than `maxAgeMs` — or an hour, for an `HOURLY`
   * one — and were not tried lately.
   */
  async due(maxAgeMs: number, only?: readonly string[]): Promise<string[]> {
    const [signedIn, checked] = await Promise.all([
      credentials(this.opts.home ?? homedir(), this.opts.env ?? process.env),
      this.checked(),
    ])
    const now = this.now()
    return Object.keys(signedIn).filter((provider) => {
      if (only && !only.includes(provider)) return false
      const at = checked[provider] ?? null
      const age = HOURLY.has(provider) ? Math.min(maxAgeMs, HOUR_MS) : maxAgeMs
      if (at !== null && now - at < age) return false
      const tried = this.tried.get(provider)
      return tried === undefined || now - tried >= RETRY_MS
    })
  }

  /**
   * Refresh every due provider (`due`), one refresh at a time: the providers that refreshed. Never
   * throws: what went wrong is said once (`onWarning`) and the catalog it had is kept.
   */
  async freshen(
    ask: { maxAgeMs?: number; providers?: readonly string[]; force?: boolean } = {},
  ): Promise<string[]> {
    if (this.offline()) return []
    // One refresh at a time; what the one before found is its own caller's to hear.
    while (this.running) await Promise.allSettled([this.running])
    const run = (async () => {
      const providers = await this.due(ask.maxAgeMs ?? DAY_MS, ask.providers)
      if (providers.length === 0) return []
      const now = this.now()
      for (const provider of providers) this.tried.set(provider, now)
      let errors: Record<string, string>
      try {
        errors = await (this.opts.refresh ?? refreshInChild(this.opts.env ?? process.env))({
          auth: this.opts.auth ?? join(this.dir, 'auth.json'),
          models: join(this.dir, 'models.json'),
          providers,
          force: ask.force ?? false,
          withinMs: REFRESH_MS,
          ...(this.opts.catalogBaseUrl ? { catalogBaseUrl: this.opts.catalogBaseUrl } : {}),
        })
      } catch (err) {
        // The refresh itself could not run: every provider's failure, said below as theirs.
        const why = (err as Error).message
        errors = Object.fromEntries(providers.map((one) => [one, why]))
      }
      const fresh: string[] = []
      for (const provider of providers) {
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

/**
 * A runtime that does not have `model` reads pi's catalog off disk again — the keeper may have
 * refreshed it since this process loaded it — and never the network: an agent's model is never
 * held back by a catalog. Answers whether it has the model now.
 */
export async function reread(
  runtime: {
    getModel(provider: string, id: string): unknown
    refresh(options: { providers?: readonly string[]; allowNetwork?: boolean }): Promise<unknown>
  },
  model: { provider: string; modelId: string },
): Promise<boolean> {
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
