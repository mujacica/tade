import type { Setting } from './settings.ts'

// Whether a setting is somebody's — changed from what Tade does on its own —
// and what was done to it, folded out of the journal's `config_changed` lines
// (settings redesign §4: the ● mark, the Changed filter and a row's history).
// Nothing is kept: a change is a line the journal already has, and "changed"
// is the row as it is now beside its fallback. Its own file, with no `node:`
// import, because a browser draws both (`pure.ts`).

/**
 * Whether a setting is not what Tade does when nothing is set: a value, and
 * one that is not the fallback.
 *
 * A number's fallback is written for a person — `30 days`, `10,000 lines`,
 * `5%` — so a number is compared by the figure its fallback leads with, and a
 * fallback with none (`no budget`) is a value nobody set. Everything else is
 * compared as text, which is how a row draws both.
 */
export function isChanged(setting: Pick<Setting, 'value' | 'fallback' | 'type'>): boolean {
  if (setting.value === '') return false
  if (setting.value === setting.fallback) return false
  if (setting.type.kind !== 'number') return true
  const figure = /^-?\d[\d,]*(?:\.\d+)?/.exec(setting.fallback.trim())?.[0]
  if (figure === undefined) return true
  return Number(setting.value) !== Number(figure.replace(/,/g, ''))
}

/** A journal line, as much of one as `historyOf` reads: a `TadeEvent` is one. */
export interface SettingLine {
  type: string
  ts: string
  /** Who caused it on a server's journal (`u_…`); absent on a local one. */
  actor?: string | null
  detail?: Readonly<Record<string, unknown>>
}

/** One change to a setting, as the line that wrote it down says it. */
export interface SettingChange {
  /** When, as the journal stamped it. */
  at: string
  /** The path the line is about: the setting's own, or one around or inside it (`workers.sizes.medium`). */
  path: string
  /** Who, as the line says: `window`, `orchestrator`, `cli`, `desk`, `machine ipax`. */
  by: string
  /** Who on a server's journal, where the line names somebody (`u_…`). */
  actor?: string
  /** What it was and what it became — a credential only ever as `set` or `not set`. */
  was: string
  now: string
  /** The person's own words that allowed it, where it was done on their say-so. */
  said?: string
}

/**
 * Every change to the setting at `path`, newest first, out of `lines` in the
 * order the journal holds them. A line about a path around this one (the
 * whole of `workers.sizes.medium`) or inside it changed it too, so it counts,
 * with its own path said.
 */
export function historyOf(path: string, lines: readonly SettingLine[]): SettingChange[] {
  const changes: SettingChange[] = []
  for (const line of lines) {
    if (line.type !== 'config_changed') continue
    const detail = line.detail ?? {}
    const at = detail.path
    if (typeof at !== 'string' || !meets(at, path)) continue
    const said = text(detail.said)
    changes.push({
      at: line.ts,
      path: at,
      by: text(detail.by) || 'unknown',
      ...(line.actor ? { actor: line.actor } : {}),
      was: text(detail.was),
      now: text(detail.now),
      ...(said ? { said } : {}),
    })
  }
  return changes.reverse()
}

/** The same, around or inside: `pathsMeet`, said again here because that file reaches Node. */
function meets(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

function text(value: unknown): string {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : String(value)
}
