import { z } from 'zod'
import { NOTICE_HAPPENINGS } from './notices.ts'

// The few of a machine's settings a device draws (`place.ts`'s `settings`
// read): what a phone's own Settings shows of how that machine reaches it, each
// with its value as written and the revision `set` takes as its `was`, so the
// phone writes them through the one path the window's own Settings writes
// (`@tade/web`'s `SET`) and a stale screen is refused there, never applied.
//
// **A closed list, never a reach into the config.** Only the paths of
// `SETTINGS_READ_PATHS` are ever answered — none of them a key, a token or a
// path on the machine — and a machine leaves out one it does not have rather
// than saying anything else in its place. Nothing here pages or searches:
// the whole of Settings is the machine's own screen.

/**
 * The settings a device may read, in the order it draws them:
 * - `surfaces.web.push_details`: whether a notification names the work (`flag`);
 * - `surfaces.voice.attention.quiet`: the quiet hours, which a phone's pushes
 *   keep too (`@tade/core`'s `attentionFor('push', …)`), as `22:00-08:00` (`hours`).
 */
export const SETTINGS_READ_PATHS = [
  'surfaces.web.push_details',
  'surfaces.voice.attention.quiet',
] as const
export type SettingsReadPath = (typeof SETTINGS_READ_PATHS)[number]

/** How each is written: a flag is `true` or `false`, hours `HH:MM-HH:MM` or empty. */
export const SETTINGS_READ_KINDS: Readonly<Record<SettingsReadPath, 'flag' | 'hours'>> = {
  'surfaces.web.push_details': 'flag',
  'surfaces.voice.attention.quiet': 'hours',
}

/** One setting as the machine holds it. */
export const SettingSaid = z.strictObject({
  path: z.enum(SETTINGS_READ_PATHS),
  kind: z.enum(['flag', 'hours']),
  /** As written; empty where nobody wrote it, and `fallback` is what holds. */
  value: z.string().max(40),
  /** What the machine does where `value` is empty, in the same form. */
  fallback: z.string().max(40),
  /** Its revision: what `set` takes as `was`, compared and never read. */
  was: z.string().min(1).max(64),
})
export type SettingSaid = z.infer<typeof SettingSaid>

/** A `settings` read's answer: those of the list this machine has, or why none. */
export const SettingsSaid = z.strictObject({
  settings: z.array(SettingSaid).max(SETTINGS_READ_PATHS.length),
  /**
   * Which transitions **the device that asked** is told about, its own choice
   * (`push-tokens.ts`'s `happenings`), worst first: every one where it never
   * chose. A device's setting, never the machine's — so it is not on the list
   * and has no `was`. Absent where this machine keeps no such choice.
   */
  happenings: z.array(z.enum(NOTICE_HAPPENINGS)).max(NOTICE_HAPPENINGS.length).optional(),
  /** Why nothing could be said, in words; null where the list is the answer. */
  why: z.string().max(300).nullable(),
})
export type SettingsSaid = z.infer<typeof SettingsSaid>

/** What a `settings` read names as its task: the machine answering, and nothing else. */
export const SETTINGS_READ_TASK = 'here'

/** Whether a read asks for exactly the settings: its task the machine, nothing in its query. */
export const settingsAsked = (ask: { task: string; query: string; n: number | null }): boolean =>
  ask.task === SETTINGS_READ_TASK && ask.query === '' && ask.n === null

/**
 * An answer out of whatever rows a machine has, kept to the list: a row of a
 * path not on it is dropped, each path is said once and in the list's order.
 */
export function settingsSaid(
  rows: readonly { path: string; value: string; fallback: string; was: string }[],
  happenings?: readonly string[],
): SettingsSaid {
  const settings = SETTINGS_READ_PATHS.flatMap((path) => {
    const row = rows.find((one) => one.path === path)
    if (row === undefined) return []
    const one = {
      path,
      kind: SETTINGS_READ_KINDS[path],
      value: row.value.slice(0, 40),
      fallback: row.fallback.slice(0, 40),
      was: row.was.slice(0, 64),
    }
    return SettingSaid.safeParse(one).success ? [one] : []
  })
  if (happenings === undefined) return { settings, why: null }
  // In the protocol's order, each once, and nothing it does not know.
  const wants = NOTICE_HAPPENINGS.filter((what) => happenings.includes(what))
  return { settings, why: null, happenings: wants }
}
