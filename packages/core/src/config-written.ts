import { createHash } from 'node:crypto'

// What the config's own change lines compare a setting by: the value at a
// dotted path of what was written, that value as text however its keys were
// ordered, a key's digest where the key itself must not be written down, and
// whether two paths are about one setting. Read by the change spool
// (`config-changes.ts`), the stamps every setting change carries
// (`setting-stamps.ts`) and the inventory's digests of what a harness has.

/** The value at a dotted path of what was written, or undefined. */
export function writtenAt(written: unknown, path: string): unknown {
  let at: unknown = written
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object' || Array.isArray(at)) return undefined
    at = (at as Record<string, unknown>)[part]
  }
  return at === null ? undefined : at
}

/**
 * A value as text, the same however its keys were ordered: what two writes are
 * compared by, and what `config_changed` says a setting was set to.
 */
export function textOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  return JSON.stringify(sorted(value))
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, sorted(inner)]),
  )
}

/** What a key is compared by, where the key itself must not be written down: its hash. */
export function keyDigest(value: unknown): string {
  return createHash('sha256').update(textOf(value)).digest('hex')
}

/**
 * Who a line says changed a setting when it was Tade writing down what a
 * harness started on because nothing was chosen (the orchestrator's model,
 * `keepModel`): never the person, and never a choice.
 */
export const PICKED_BY_HARNESS = 'harness'

/** Whether a line at one path is about a setting at the other: the same, inside it, or around it. */
export function pathsMeet(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

/** A journal line, as much of one as the folds over `config_changed` read. */
export interface CarryLine {
  type: string
  /** When it was written, as the journal stamps it. */
  ts?: string
  detail?: Readonly<Record<string, unknown>>
}
