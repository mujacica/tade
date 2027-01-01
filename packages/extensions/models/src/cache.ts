import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { rename } from '@tade/core/rename'
import type { ExtensionContext } from '@tade/extensions-core'
import { type CatalogModel, catalogOf, fetchCatalog } from './catalog.ts'

export const DAY_MS = 24 * 60 * 60_000
const RETRY_MS = 5 * 60_000

interface Snapshot {
  at: number
  models: CatalogModel[]
  warning: string | null
  /** Retain a failed request's kind for the watch's network handling. */
  problem?: unknown
}

/** One read/refresh in flight for all callers, and one last good snapshot per home. */
export function modelCatalog() {
  const homes = new Map<
    string,
    {
      kept: Snapshot | null
      read: boolean
      cacheIssue: string | null
      retry: { until: number; error: unknown } | null
      asking: Promise<Snapshot> | null
    }
  >()
  return (ctx: Pick<ExtensionContext, 'home' | 'fetch' | 'now'>): Promise<Snapshot> => {
    const entry = homes.get(ctx.home) ?? {
      kept: null,
      read: false,
      cacheIssue: null,
      retry: null,
      asking: null,
    }
    homes.set(ctx.home, entry)
    if (entry.asking) return entry.asking
    const path = join(ctx.home, 'cache', 'models', 'openrouter.json')
    entry.asking = (async () => {
      const now = ctx.now()
      if (!entry.read) {
        entry.read = true
        try {
          entry.kept = await readSnapshot(path, now)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
            entry.cacheIssue = cacheReason(error)
        }
      }
      const kept = entry.kept
      if (kept && now - kept.at < DAY_MS) return kept
      function offline(error: unknown): Snapshot {
        if (!kept) throw error
        const message =
          error instanceof Error ? error.message : 'OpenRouter’s catalog could not be read.'
        return { ...kept, problem: error, warning: `${message} Using the last cached snapshot.` }
      }
      if (entry.retry && now < entry.retry.until) return offline(entry.retry.error)
      let data: unknown
      let models: CatalogModel[]
      try {
        data = await fetchCatalog(ctx.fetch)
        models = catalogOf(data)
      } catch (error) {
        entry.retry = { until: now + RETRY_MS, error }
        return offline(error)
      }
      entry.retry = null
      const at = ctx.now()
      const warning = await keepSnapshot(path, at, data).then(
        () =>
          entry.cacheIssue
            ? `The previous OpenRouter snapshot could not be read (${entry.cacheIssue}); replaced it.`
            : null,
        (error: unknown) =>
          `OpenRouter answered, but its catalog could not be cached on disk (${cacheReason(error)}).`,
      )
      entry.cacheIssue = null
      entry.kept = { at, models, warning }
      return entry.kept
    })().finally(() => {
      entry.asking = null
    })
    return entry.asking
  }
}

async function readSnapshot(path: string, now: number): Promise<Snapshot> {
  const { at, data } = JSON.parse(await readFile(path, 'utf8')) as { at: number; data: unknown }
  if (!Number.isFinite(at) || at <= 0 || at > now) throw new Error('invalid snapshot date')
  return { at, models: catalogOf(data), warning: null }
}

/** Do not show a home path from a filesystem error on a surface. */
function cacheReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (typeof code === 'string' && /^[A-Z]{2,20}$/.test(code)) return code
  return error instanceof SyntaxError ? 'invalid JSON' : 'invalid snapshot'
}

async function keepSnapshot(path: string, at: number, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify({ at, data }), { mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}
